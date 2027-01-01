import fs from 'node:fs';
import path from 'node:path';
import cors from '@fastify/cors';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  MediaTypeSchema,
  PartialSettingsSchema,
  type HealthDTO,
  type QbitMatchDTO,
} from '@bookdrop/shared';
import { AbsClient } from './clients/absClient.js';
import { ProwlarrClient } from './clients/prowlarrClient.js';
import { isQbitTorrentCompleted, QbitClient } from './clients/qbitClient.js';
import { envConfig } from './config.js';
import { BookdropDatabase } from './db/database.js';
import { DownloadMonitor } from './jobs/downloadMonitor.js';
import { MetadataService } from './providers/metadataService.js';
import { registerOpdsRoutes } from './routes/opdsRoutes.js';
import { ConverterService } from './services/converterService.js';
import { ImportService } from './services/importService.js';
import { LibraryScannerService } from './services/libraryScanner.js';
import { MigrationService } from './services/migrationService.js';
import { SettingsService } from './services/settingsService.js';

export interface AppContext {
  app: FastifyInstance;
  opdsApp: FastifyInstance;
  db: BookdropDatabase;
  settings: SettingsService;
  converter: ConverterService;
  metadata: MetadataService;
  prowlarr: ProwlarrClient;
  qbit: QbitClient;
  abs: AbsClient;
  scanner: LibraryScannerService;
  importer: ImportService;
  migration: MigrationService;
  monitor: DownloadMonitor;
}

export async function createApp(options?: { dbPath?: string; startMonitor?: boolean }): Promise<AppContext> {
  const startedAt = Date.now();
  const dbPath = options?.dbPath ?? path.join(envConfig.configDir, 'bookdrop.db');
  const db = new BookdropDatabase(dbPath);
  const settings = new SettingsService(db);
  const converter = new ConverterService();
  const metadata = new MetadataService(settings);
  const prowlarr = new ProwlarrClient(settings);
  const qbit = new QbitClient(settings);
  const abs = new AbsClient(settings);
  const scanner = new LibraryScannerService(db, settings, metadata);
  const importer = new ImportService(db, settings, converter, abs);
  const migration = new MigrationService(db, settings, converter, abs);
  const monitor = new DownloadMonitor(db, settings, qbit, importer);

  const app = Fastify({ logger: false });
  await app.register(cors, { origin: true });

  // Health & Stats
  app.get('/api/health', async (): Promise<HealthDTO> => {
    const cfg = settings.get();
    const conv = await converter.detect(cfg.ebookConvertPath);
    return {
      status: 'ok',
      version: envConfig.version,
      uptimeSeconds: Math.floor((Date.now() - startedAt) / 1000),
      ebookConvert: conv,
      database: { path: db.dbPath, ok: true },
    };
  });

  app.get('/api/stats', async () => db.getStats());
  app.get('/api/activity', async (req) => {
    const query = req.query as { limit?: string };
    const limit = Math.min(500, Math.max(10, Number.parseInt(query.limit || '100', 10) || 100));
    return db.listActivity(limit);
  });

  // Settings & Connection Tests
  app.get('/api/settings', async () => settings.get());
  app.put('/api/settings', async (req) => {
    const parsed = PartialSettingsSchema.parse(req.body);
    const updated = settings.update(parsed);
    converter.clearCache();
    if (options?.startMonitor !== false) {
      monitor.start();
    }
    db.logActivity({ eventType: 'settings_updated', message: 'Application settings updated.' });
    return updated;
  });

  app.post('/api/settings/test/:service', async (req, reply) => {
    const { service } = req.params as { service: string };
    const body = (req.body ?? {}) as Record<string, string | undefined>;
    switch (service) {
      case 'hardcover':
        return metadata.testHardcover(body.hardcoverApiToken);
      case 'prowlarr':
        return prowlarr.testConnection(body.prowlarrUrl, body.prowlarrApiKey);
      case 'qbit':
        return qbit.testConnection(body.qbitUrl, body.qbitUsername, body.qbitPassword);
      case 'abs':
        return abs.testConnection(body.absUrl, body.absApiKey);
      case 'converter': {
        converter.clearCache();
        const status = await converter.detect(body.ebookConvertPath || settings.get().ebookConvertPath);
        return {
          ok: status.available,
          message: status.available
            ? `Found ${status.version}`
            : 'ebook-convert is unavailable in this environment (it is bundled automatically in the Docker container).',
          ...status,
        };
      }
      default:
        return reply.code(400).send({ ok: false, message: `Unknown service: ${service}` });
    }
  });

  // Metadata Search
  app.get('/api/metadata/search', async (req, reply) => {
    const q = (req.query as { q?: string; provider?: 'auto' | 'hardcover' | 'openlibrary' }).q ?? '';
    const provider = (req.query as { provider?: 'auto' | 'hardcover' | 'openlibrary' }).provider ?? 'auto';
    if (!q.trim()) {
      return reply.code(400).send({ error: 'Query parameter "q" is required.' });
    }
    return metadata.searchBooks(q, { provider });
  });

  // Authors & Books
  app.get('/api/authors', async () => db.listAuthors());

  app.get('/api/books', async (req) => {
    const q = req.query as {
      search?: string;
      mediaType?: 'ebook' | 'audiobook';
      status?: string;
      authorId?: string;
    };
    return db.listBooks({
      search: q.search,
      mediaType: q.mediaType,
      status: q.status as never,
      authorId: q.authorId ? Number.parseInt(q.authorId, 10) : undefined,
    });
  });

  app.get('/api/books/:id', async (req, reply) => {
    const id = Number.parseInt((req.params as { id: string }).id, 10);
    const existing = db.getBookById(id);
    if (!existing) return reply.code(404).send({ error: 'Book not found' });
    // Live single-book disk check so file_status stays accurate on view
    if (existing.files.length > 0) {
      await scanner.verifyBookFiles(id).catch(() => undefined);
    }
    return db.getBookById(id);
  });

  app.get('/api/books/:id/cover', async (req, reply) => {
    const id = Number.parseInt((req.params as { id: string }).id, 10);
    const book = db.getBookById(id);
    if (!book) return reply.code(404).send({ error: 'Book not found' });

    // If a cover URL was explicitly loaded into Bookdrop (Discover or Enrich dialog), use it
    if (book.coverUrl) {
      return reply.redirect(book.coverUrl);
    }

    // Otherwise serve the local cover image stored inside the book folder (ABS / Calibre cover.jpg)
    const coverNames = [
      { file: 'cover.jpg', mime: 'image/jpeg' },
      { file: 'cover.jpeg', mime: 'image/jpeg' },
      { file: 'cover.png', mime: 'image/png' },
      { file: 'cover.webp', mime: 'image/webp' },
    ];
    for (const f of book.files) {
      const dir = path.join(f.rootPath, f.relativePath);
      for (const c of coverNames) {
        const full = path.join(dir, c.file);
        if (fs.existsSync(full)) {
          const bytes = fs.readFileSync(full);
          return reply
            .header('Content-Type', c.mime)
            .header('Cache-Control', 'public, max-age=3600')
            .send(bytes);
        }
      }
    }

    return reply.code(404).send({ error: 'No cover available' });
  });

  const ApplyMetadataSchema = z.object({
    title: z.string().min(1).optional(),
    subtitle: z.string().nullable().optional(),
    authorName: z.string().min(1).optional(),
    seriesName: z.string().nullable().optional(),
    seriesPosition: z.string().nullable().optional(),
    publishedYear: z.number().int().nullable().optional(),
    publisher: z.string().nullable().optional(),
    isbn10: z.string().nullable().optional(),
    isbn13: z.string().nullable().optional(),
    description: z.string().nullable().optional(),
    coverUrl: z.string().nullable().optional(),
    genres: z.array(z.string()).optional(),
    hardcoverId: z.string().nullable().optional(),
    openlibraryId: z.string().nullable().optional(),
  });

  app.post('/api/books/:id/apply-metadata', async (req, reply) => {
    const id = Number.parseInt((req.params as { id: string }).id, 10);
    const existing = db.getBookById(id);
    if (!existing) return reply.code(404).send({ error: 'Book not found' });

    const patch = ApplyMetadataSchema.parse(req.body);
    const sets: string[] = ["updated_at = datetime('now')"];
    const params: Array<string | number | null> = [];

    if (patch.authorName !== undefined) {
      const authorId = db.upsertAuthor({ name: patch.authorName });
      sets.push('author_id = ?');
      params.push(authorId);
    }
    if (patch.title !== undefined) {
      sets.push('title = ?');
      params.push(patch.title.trim());
    }
    if (patch.subtitle !== undefined) {
      sets.push('subtitle = ?');
      params.push(patch.subtitle);
    }
    if (patch.seriesName !== undefined) {
      sets.push('series_name = ?');
      params.push(patch.seriesName);
    }
    if (patch.seriesPosition !== undefined) {
      sets.push('series_position = ?');
      params.push(patch.seriesPosition);
    }
    if (patch.publishedYear !== undefined) {
      sets.push('published_year = ?');
      params.push(patch.publishedYear);
    }
    if (patch.publisher !== undefined) {
      sets.push('publisher = ?');
      params.push(patch.publisher);
    }
    if (patch.isbn10 !== undefined) {
      sets.push('isbn10 = ?');
      params.push(patch.isbn10);
    }
    if (patch.isbn13 !== undefined) {
      sets.push('isbn13 = ?');
      params.push(patch.isbn13);
    }
    if (patch.description !== undefined) {
      sets.push('description = ?');
      params.push(patch.description);
    }
    if (patch.coverUrl !== undefined) {
      sets.push('cover_url = ?');
      params.push(patch.coverUrl);
    }
    if (patch.genres !== undefined) {
      sets.push('genres_json = ?');
      params.push(JSON.stringify(patch.genres));
    }
    if (patch.hardcoverId !== undefined) {
      sets.push('hardcover_id = ?');
      params.push(patch.hardcoverId);
    }
    if (patch.openlibraryId !== undefined) {
      sets.push('openlibrary_id = ?');
      params.push(patch.openlibraryId);
    }

    params.push(id);
    db.db.prepare(`UPDATE books SET ${sets.join(', ')} WHERE id = ?`).run(...params);

    const updated = db.getBookById(id);
    db.logActivity({
      eventType: 'metadata_applied',
      bookId: id,
      message: `Updated Bookdrop metadata for "${updated?.title ?? existing.title}" (${Object.keys(patch).join(', ')})`,
    });
    return updated;
  });

  app.post('/api/books/:id/enrich', async (req, reply) => {
    const id = Number.parseInt((req.params as { id: string }).id, 10);
    const body = (req.body ?? {}) as {
      queryOverride?: string;
      provider?: 'auto' | 'hardcover' | 'openlibrary';
    };
    try {
      return await scanner.enrichBook(id, body);
    } catch (err) {
      return reply.code(404).send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // Local qBittorrent Search & 1-Click Re-import (zero indexer traffic)
  app.get('/api/books/:id/qbit-matches', async (req, reply) => {
    const id = Number.parseInt((req.params as { id: string }).id, 10);
    const book = db.getBookById(id);
    if (!book) return reply.code(404).send({ error: 'Book not found' });

    const cfg = settings.get();
    if (!cfg.qbitUrl) {
      return reply.code(400).send({ error: 'qBittorrent is not configured in Settings.' });
    }

    const query = req.query as {
      mediaType?: string;
      q?: string;
      allCategories?: string;
      showAll?: string;
    };
    const mediaType = query.mediaType ? MediaTypeSchema.parse(query.mediaType) : undefined;
    const filterQ = (query.q ?? '').trim();
    const allCategories = query.allCategories !== 'false';
    const showAll = query.showAll === 'true';

    const categoryFilter =
      !allCategories && mediaType
        ? mediaType === 'ebook'
          ? cfg.qbitEbookCategory
          : cfg.qbitAudiobookCategory
        : undefined;

    const torrents = await qbit.listTorrents(categoryFilter);

    const knownRows = db.db
      .prepare(
        `SELECT DISTINCT LOWER(qbit_hash) AS h FROM downloads WHERE book_id = ? AND qbit_hash IS NOT NULL`
      )
      .all(id) as Array<{ h: string }>;
    const knownHashes = new Set(knownRows.map((r) => r.h));

    const STOP_WORDS = new Set(['the', 'of', 'and', 'a', 'an', 'to', 'in', 'on', 'for', 'by', 'at']);
    const normalizeTokens = (text: string) =>
      text
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, ' ')
        .trim()
        .split(/\s+/)
        .filter((w) => w.length >= 2 && !STOP_WORDS.has(w));

    const normTitle = book.title.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    const titleTokens = normalizeTokens(book.title);
    const authorLast =
      book.authorName
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, ' ')
        .trim()
        .split(/\s+/)
        .pop() ?? '';
    const filterTokens = filterQ ? normalizeTokens(filterQ) : [];

    const EBOOK_NAME_RE = /\.(epub|azw3|mobi|pdf|cbz|cbr|kf8|fb2|lit)$/i;
    const AUDIO_NAME_RE = /\.(m4b|mp3|m4a|flac|opus|ogg|aac)$/i;
    const EBOOK_CAT_RE = /^(ebooks?|books?)$/i;
    const AUDIO_CAT_RE = /^(audiobooks?|audio)$/i;

    const matches: QbitMatchDTO[] = [];

    for (const t of torrents) {
      const hay = `${t.name} ${t.category} ${t.tags}`.toLowerCase();
      const hayNorm = hay.replace(/[^a-z0-9]+/g, ' ');

      if (filterTokens.length > 0 && !filterTokens.every((tok) => hayNorm.includes(tok))) {
        continue;
      }

      const previouslyGrabbed = knownHashes.has(t.hash.toLowerCase());

      // Filter out obvious opposite-media-type torrents unless user explicitly clicked "Browse all"
      if (!showAll && mediaType && !previouslyGrabbed) {
        const catLower = t.category.trim().toLowerCase();
        const isObviousEbook =
          EBOOK_NAME_RE.test(t.name) ||
          (cfg.qbitEbookCategory && catLower === cfg.qbitEbookCategory.toLowerCase()) ||
          EBOOK_CAT_RE.test(catLower);
        const isObviousAudio =
          AUDIO_NAME_RE.test(t.name) ||
          (cfg.qbitAudiobookCategory && catLower === cfg.qbitAudiobookCategory.toLowerCase()) ||
          AUDIO_CAT_RE.test(catLower);

        if (mediaType === 'audiobook' && isObviousEbook && !isObviousAudio) continue;
        if (mediaType === 'ebook' && isObviousAudio && !isObviousEbook) continue;
      }

      let score = 0;
      let hasTitleMatch = false;
      const matchReasons: string[] = [];

      if (previouslyGrabbed) {
        score += 100;
        matchReasons.push('Previously grabbed by Bookdrop');
      }

      if (normTitle.length >= 3 && hayNorm.includes(normTitle)) {
        score += 45;
        hasTitleMatch = true;
        matchReasons.push('Exact title match');
      } else if (titleTokens.length > 0) {
        const hitCount = titleTokens.filter((tok) => hayNorm.includes(tok)).length;
        const ratio = hitCount / titleTokens.length;
        if (ratio >= 0.6) {
          score += Math.round(30 * ratio);
          hasTitleMatch = true;
          matchReasons.push(`Title match (${hitCount}/${titleTokens.length})`);
        }
      }

      if (authorLast.length >= 3 && hayNorm.includes(authorLast)) {
        score += 20;
        matchReasons.push('Author match');
      }

      const preferredCategory =
        mediaType === 'ebook'
          ? cfg.qbitEbookCategory
          : mediaType === 'audiobook'
            ? cfg.qbitAudiobookCategory
            : '';
      if (preferredCategory && t.category.toLowerCase() === preferredCategory.toLowerCase()) {
        score += 10;
        matchReasons.push(`Category: ${t.category}`);
      } else if (
        (mediaType === 'ebook' && (EBOOK_NAME_RE.test(t.name) || EBOOK_CAT_RE.test(t.category.trim()))) ||
        (mediaType === 'audiobook' && (AUDIO_NAME_RE.test(t.name) || AUDIO_CAT_RE.test(t.category.trim())))
      ) {
        score += 8;
      }

      const completed = isQbitTorrentCompleted(t);
      if (completed) score += 5;

      // By default (no manual filter & not browsing all), require a title match or previously grabbed hash
      if (!showAll && filterTokens.length === 0 && !previouslyGrabbed && !hasTitleMatch) {
        continue;
      }

      const rawPath = t.content_path || t.save_path;
      matches.push({
        hash: t.hash,
        name: t.name,
        category: t.category,
        state: t.state,
        progress: t.progress,
        isCompleted: completed,
        size: t.size,
        contentPath: rawPath,
        mappedPath: settings.mapRemotePath(rawPath),
        addedOn: t.added_on,
        previouslyGrabbed,
        score,
        matchReasons,
      });
    }

    matches.sort((a, b) => b.score - a.score || b.addedOn - a.addedOn);

    return {
      totalInQbit: torrents.length,
      matches: matches.slice(0, 75),
    };
  });

  const ImportFromQbitSchema = z.object({
    hash: z.string().min(1),
    mediaType: MediaTypeSchema,
  });

  app.post('/api/books/:id/import-from-qbit', async (req, reply) => {
    const id = Number.parseInt((req.params as { id: string }).id, 10);
    const book = db.getBookById(id);
    if (!book) return reply.code(404).send({ error: 'Book not found' });

    const body = ImportFromQbitSchema.parse(req.body);
    const torrent = await qbit.getTorrentByHash(body.hash);
    if (!torrent) {
      return reply.code(404).send({ error: 'Torrent not found in qBittorrent.' });
    }
    if (!isQbitTorrentCompleted(torrent)) {
      return reply
        .code(400)
        .send({ error: `Torrent is not finished downloading yet (${Math.round(torrent.progress * 100)}%).` });
    }

    const rawPath = torrent.content_path || torrent.save_path;
    const downloadId = db.createDownload({
      bookId: book.id,
      mediaType: body.mediaType,
      indexerName: 'qBittorrent (Local)',
      releaseTitle: torrent.name,
      infoHash: torrent.hash,
      qbitHash: torrent.hash,
      qbitCategory: torrent.category || null,
      status: 'completed',
    });

    db.updateDownload(downloadId, {
      progress: 1,
      sourcePath: rawPath,
    });

    const result = await importer.importDownload(downloadId, rawPath);
    return {
      ok: true,
      downloadId,
      destDir: result.destDir,
      book: db.getBookById(book.id),
    };
  });

  const CreateBookSchema = z.object({
    authorName: z.string().min(1),
    title: z.string().min(1),
    subtitle: z.string().nullable().optional(),
    seriesName: z.string().nullable().optional(),
    seriesPosition: z.string().nullable().optional(),
    description: z.string().nullable().optional(),
    publishedYear: z.number().int().nullable().optional(),
    publisher: z.string().nullable().optional(),
    isbn10: z.string().nullable().optional(),
    isbn13: z.string().nullable().optional(),
    asin: z.string().nullable().optional(),
    hardcoverId: z.string().nullable().optional(),
    openlibraryId: z.string().nullable().optional(),
    coverUrl: z.string().nullable().optional(),
    genres: z.array(z.string()).optional(),
    monitoredEbook: z.boolean().default(true),
    monitoredAudiobook: z.boolean().default(false),
  });

  app.post('/api/books', async (req, reply) => {
    const parsed = CreateBookSchema.parse(req.body);
    const bookId = db.createOrUpdateBook(parsed);
    const book = db.getBookById(bookId);
    db.logActivity({
      eventType: 'book_added',
      bookId,
      message: `Added "${parsed.title}" by ${parsed.authorName}`,
    });
    return reply.code(201).send(book);
  });

  const UpdateBookSchema = z.object({
    monitoredEbook: z.boolean().optional(),
    monitoredAudiobook: z.boolean().optional(),
    seriesName: z.string().nullable().optional(),
    seriesPosition: z.string().nullable().optional(),
  });

  app.patch('/api/books/:id', async (req, reply) => {
    const id = Number.parseInt((req.params as { id: string }).id, 10);
    const parsed = UpdateBookSchema.parse(req.body);
    const updated = db.updateBookMonitoring(id, parsed);
    if (!updated) return reply.code(404).send({ error: 'Book not found' });
    return updated;
  });

  app.delete('/api/books/:id', async (req, reply) => {
    const id = Number.parseInt((req.params as { id: string }).id, 10);
    const ok = db.deleteBook(id);
    if (!ok) return reply.code(404).send({ error: 'Book not found' });
    return { ok: true };
  });

  // Library Backload Scanner & Verification
  app.post('/api/library/scan', async (req) => {
    const body = (req.body ?? {}) as { mediaType?: 'ebook' | 'audiobook' | 'all'; enrichOnline?: boolean };
    return scanner.scan({
      mediaType: body.mediaType ?? 'all',
      enrichOnline: Boolean(body.enrichOnline),
    });
  });

  app.post('/api/library/verify', async () => scanner.verifyTrackedFiles());

  app.post('/api/library/enrich', async (req) => {
    const body = (req.body ?? {}) as { onlyUnlinked?: boolean };
    return scanner.startBulkEnrich({ onlyUnlinked: body.onlyUnlinked ?? true });
  });

  app.get('/api/library/enrich/status', async () => scanner.getEnrichProgress());

  // Unmatched Review Queue
  app.get('/api/unmatched', async (req) => {
    const status = ((req.query as { status?: string }).status ?? 'pending') as
      | 'pending'
      | 'matched'
      | 'ignored'
      | 'all';
    return db.listUnmatchedItems(status);
  });

  app.post('/api/unmatched/:id/link', async (req, reply) => {
    const id = Number.parseInt((req.params as { id: string }).id, 10);
    const body = z
      .object({
        authorName: z.string().min(1),
        title: z.string().min(1),
        seriesName: z.string().nullable().optional(),
        seriesPosition: z.string().nullable().optional(),
        isbn13: z.string().nullable().optional(),
        hardcoverId: z.string().nullable().optional(),
        openlibraryId: z.string().nullable().optional(),
        coverUrl: z.string().nullable().optional(),
      })
      .parse(req.body);

    const item = db.listUnmatchedItems('all').find((u) => u.id === id);
    if (!item) return reply.code(404).send({ error: 'Unmatched item not found' });

    const bookId = db.createOrUpdateBook({
      ...body,
      monitoredEbook: item.mediaType === 'ebook' ? true : undefined,
      monitoredAudiobook: item.mediaType === 'audiobook' ? true : undefined,
      ebookStatus: item.mediaType === 'ebook' ? 'available' : undefined,
      audiobookStatus: item.mediaType === 'audiobook' ? 'available' : undefined,
    });

    const relPath = path.relative(item.rootPath, item.folderPath).replace(/\\/g, '/');
    db.upsertBookFile({
      bookId,
      mediaType: item.mediaType,
      rootPath: item.rootPath,
      relativePath: relPath,
      format: item.detectedFormat ?? 'unknown',
      fileCount: item.fileCount,
      sizeBytes: item.sizeBytes,
      fileStatus: 'present',
    });

    db.updateUnmatchedStatus(id, 'matched');
    return db.getBookById(bookId);
  });

  app.post('/api/unmatched/:id/ignore', async (req) => {
    const id = Number.parseInt((req.params as { id: string }).id, 10);
    db.updateUnmatchedStatus(id, 'ignored');
    return { ok: true };
  });

  // Prowlarr / MAM Interactive Release Search & Grab
  app.get('/api/releases/search', async (req, reply) => {
    const q = req.query as {
      bookId?: string;
      mediaType?: string;
      query?: string;
      bypassCache?: string;
    };
    const mediaType = MediaTypeSchema.parse(q.mediaType ?? 'ebook');
    let searchQuery = q.query?.trim() ?? '';
    let expectedTitle: string | undefined;
    let expectedAuthor: string | undefined;

    if (q.bookId) {
      const book = db.getBookById(Number.parseInt(q.bookId, 10));
      if (!book) return reply.code(404).send({ error: 'Book not found' });
      expectedTitle = book.title;
      expectedAuthor = book.authorName;
      if (!searchQuery) {
        const lastName = book.authorName.replace(/[.,]/g, ' ').trim().split(/\s+/).pop() ?? '';
        searchQuery = lastName ? `${book.title} ${lastName}` : book.title;
      }
    }

    if (!searchQuery) {
      return reply.code(400).send({ error: 'Either bookId or query is required.' });
    }

    const releases = await prowlarr.search({
      query: searchQuery,
      mediaType,
      expectedTitle,
      expectedAuthor,
      bypassCache: q.bypassCache === 'true',
    });

    return { query: searchQuery, mediaType, releases };
  });

  const GrabSchema = z.object({
    bookId: z.number().int().nullable().optional(),
    mediaType: MediaTypeSchema,
    releaseTitle: z.string().min(1),
    indexerName: z.string().nullable().optional(),
    downloadUrl: z.string().nullable().optional(),
    magnetUrl: z.string().nullable().optional(),
    infoHash: z.string().nullable().optional(),
  });

  app.post('/api/releases/grab', async (req, reply) => {
    const body = GrabSchema.parse(req.body);
    const cfg = settings.get();
    const category =
      body.mediaType === 'ebook' ? cfg.qbitEbookCategory : cfg.qbitAudiobookCategory;

    if (!cfg.qbitUrl) {
      return reply.code(400).send({ error: 'qBittorrent is not configured in Settings.' });
    }

    const downloadId = db.createDownload({
      bookId: body.bookId ?? null,
      mediaType: body.mediaType,
      indexerName: body.indexerName ?? null,
      releaseTitle: body.releaseTitle,
      downloadUrl: body.downloadUrl ?? body.magnetUrl ?? null,
      infoHash: body.infoHash ?? null,
      qbitCategory: category,
      status: 'queued',
    });

    try {
      let torrentBytes: Uint8Array | null = null;
      let magnetOrUrl = body.magnetUrl ?? body.downloadUrl ?? null;

      // If we have an HTTP downloadUrl (e.g. Prowlarr proxy link for MAM), fetch the .torrent bytes directly
      // so qBittorrent doesn't need Prowlarr API credentials.
      if (body.downloadUrl && /^https?:\/\//i.test(body.downloadUrl)) {
        const fetched = await prowlarr.fetchTorrentFile(body.downloadUrl);
        if (fetched) {
          torrentBytes = fetched.bytes;
          magnetOrUrl = null;
        }
      }

      await qbit.addTorrent({
        magnetOrUrl,
        torrentBytes,
        category,
        tag: `bookdrop-dl-${downloadId}`,
      });

      db.logActivity({
        eventType: 'release_grabbed',
        bookId: body.bookId ?? null,
        downloadId,
        message: `Grabbed ${body.mediaType}: "${body.releaseTitle}" -> qBittorrent (${category})`,
      });

      return reply.code(201).send(db.getDownloadById(downloadId));
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      db.updateDownload(downloadId, { status: 'failed', errorMessage: msg });
      if (body.bookId) {
        const col = body.mediaType === 'ebook' ? 'ebookStatus' : 'audiobookStatus';
        db.updateBookMonitoring(body.bookId, { [col]: 'failed' });
      }
      db.logActivity({
        level: 'error',
        eventType: 'grab_failed',
        bookId: body.bookId ?? null,
        downloadId,
        message: `Failed grabbing "${body.releaseTitle}": ${msg}`,
      });
      return reply.code(502).send({ error: msg, download: db.getDownloadById(downloadId) });
    }
  });

  // Downloads Queue & Manual Actions
  app.get('/api/downloads', async (req) => {
    const activeOnly = (req.query as { active?: string }).active === 'true';
    return db.listDownloads(activeOnly);
  });

  app.post('/api/downloads/poll', async () => monitor.tick());

  app.post('/api/downloads/:id/retry', async (req, reply) => {
    const id = Number.parseInt((req.params as { id: string }).id, 10);
    const dl = db.getDownloadById(id);
    if (!dl) return reply.code(404).send({ error: 'Download not found' });
    if (!dl.sourcePath) {
      return reply.code(400).send({ error: 'Download has no recorded source path yet.' });
    }
    const result = await importer.importDownload(id, dl.sourcePath);
    return { ok: true, ...result, download: db.getDownloadById(id) };
  });

  // Calibre Migration & Cleanup Tool
  app.get('/api/migration/plan', async () => migration.generatePlan());

  app.post('/api/migration/execute', async (req) => {
    const body = z
      .object({
        actionIds: z.array(z.string()).min(1),
        triggerAbsScan: z.boolean().optional(),
      })
      .parse(req.body);
    return migration.executePlan(body);
  });

  // Audiobookshelf Helpers
  app.get('/api/abs/libraries', async () => abs.listLibraries());
  app.post('/api/abs/scan', async (req) => {
    const body = (req.body ?? {}) as { libraryId?: string };
    const cfg = settings.get();
    const ids = body.libraryId
      ? [body.libraryId]
      : [cfg.absEbookLibraryId, cfg.absAudiobookLibraryId].filter(Boolean);
    const scanned: string[] = [];
    for (const id of ids) {
      if (await abs.scanLibrary(id)) scanned.push(id);
    }
    return { ok: true, scanned };
  });

  // Built-in OPDS 1.2 feed (also mounted on dedicated OPDS-only listener so UI/API stay LAN-only)
  registerOpdsRoutes(app, db, settings);

  const opdsApp = Fastify({ logger: false });
  registerOpdsRoutes(opdsApp, db, settings);
  opdsApp.get('/', async (_req, reply) => reply.redirect('/opds'));
  opdsApp.setNotFoundHandler((_req, reply) => reply.code(404).send('Not found'));

  // Serve built React SPA when present (production / Docker)
  if (fs.existsSync(envConfig.webDistDir)) {
    await app.register(fastifyStatic, {
      root: envConfig.webDistDir,
      prefix: '/',
    });
    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith('/api/') || req.url.startsWith('/opds')) {
        return reply.code(404).send({ error: 'Route not found' });
      }
      return reply.sendFile('index.html');
    });
  }

  if (options?.startMonitor !== false) {
    monitor.start();
    // Run periodic background disk verification (30 min interval, plus 10s after boot)
    const startupTimer = setTimeout(() => {
      void scanner.verifyTrackedFiles().catch(() => undefined);
    }, 10_000);
    const verifyInterval = setInterval(() => {
      void scanner.verifyTrackedFiles().catch(() => undefined);
    }, 30 * 60 * 1000);
    app.addHook('onClose', async () => {
      clearTimeout(startupTimer);
      clearInterval(verifyInterval);
    });
  }

  return {
    app,
    opdsApp,
    db,
    settings,
    converter,
    metadata,
    prowlarr,
    qbit,
    abs,
    scanner,
    importer,
    migration,
    monitor,
  };
}
