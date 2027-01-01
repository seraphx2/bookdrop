import fs from 'node:fs/promises';
import path from 'node:path';
import AdmZip from 'adm-zip';
import { XMLParser } from 'fast-xml-parser';
import type { MediaType } from '@bookdrop/shared';
import type { BookdropDatabase } from '../db/database.js';
import type { MetadataService } from '../providers/metadataService.js';
import type { SettingsService } from './settingsService.js';

export const EBOOK_EXTS = new Set(['.epub', '.mobi', '.azw3', '.azw', '.kf8', '.fb2', '.lit', '.pdf', '.cbz', '.cbr']);
export const AUDIO_EXTS = new Set(['.m4b', '.mp3', '.m4a', '.flac', '.ogg', '.opus', '.aac', '.wma']);

export interface ParsedLocalMetadata {
  title: string | null;
  subtitle: string | null;
  authors: string[];
  seriesName: string | null;
  seriesPosition: string | null;
  publishedYear: number | null;
  publisher: string | null;
  isbn10: string | null;
  isbn13: string | null;
  asin: string | null;
  description: string | null;
  genres: string[];
  source: 'abs_json' | 'calibre_opf' | 'epub_opf' | 'folder_name';
}

export interface ScanSummary {
  mediaType: MediaType | 'all';
  scannedFolders: number;
  importedOrUpdated: number;
  unmatchedQueued: number;
  looseFilesFlagged: number;
  errors: string[];
}

const xmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  removeNSPrefix: true,
});

export function stripCalibreId(folderName: string): { cleanName: string; calibreId: string | null } {
  const match = folderName.match(/^(.*?)\s*\((\d+)\)\s*$/);
  if (match && match[1].trim().length > 0) {
    const num = Number.parseInt(match[2], 10);
    // Do not treat 4-digit publication years like (2023) as a Calibre database ID
    if (match[2].length === 4 && num >= 1800 && num <= 2099) {
      return { cleanName: match[1].trim(), calibreId: null };
    }
    return { cleanName: match[1].trim(), calibreId: match[2] };
  }
  return { cleanName: folderName.trim(), calibreId: null };
}

export function parseSeriesString(raw: string): { seriesName: string; seriesPosition: string | null } {
  const trimmed = raw.trim();
  const match = trimmed.match(/^(.*?)\s*#\s*([0-9]+(?:\.[0-9]+)?)\s*$/);
  if (match) {
    return { seriesName: match[1].trim(), seriesPosition: match[2].trim() };
  }
  return { seriesName: trimmed, seriesPosition: null };
}

export function normalizeIsbn(raw: string | null | undefined): { isbn10: string | null; isbn13: string | null } {
  if (!raw) return { isbn10: null, isbn13: null };
  const cleaned = raw.replace(/[^0-9X]/gi, '').toUpperCase();
  if (cleaned.length === 13) return { isbn10: null, isbn13: cleaned };
  if (cleaned.length === 10) return { isbn10: cleaned, isbn13: null };
  return { isbn10: null, isbn13: null };
}

export async function parseAbsMetadataJson(jsonPath: string): Promise<ParsedLocalMetadata | null> {
  try {
    const raw = await fs.readFile(jsonPath, 'utf8');
    const data = JSON.parse(raw) as Record<string, unknown>;
    const title = typeof data.title === 'string' && data.title.trim() ? data.title.trim() : null;
    if (!title) return null;

    const authors = Array.isArray(data.authors)
      ? data.authors.map(String).map((s) => s.trim()).filter(Boolean)
      : [];

    let seriesName: string | null = null;
    let seriesPosition: string | null = null;
    if (Array.isArray(data.series) && data.series.length > 0) {
      const parsed = parseSeriesString(String(data.series[0]));
      seriesName = parsed.seriesName;
      seriesPosition = parsed.seriesPosition;
    }

    const { isbn10, isbn13 } = normalizeIsbn(typeof data.isbn === 'string' ? data.isbn : null);
    const yearStr = data.publishedYear != null ? String(data.publishedYear) : '';
    const publishedYear = /^\d{4}/.test(yearStr) ? Number.parseInt(yearStr.slice(0, 4), 10) : null;

    return {
      title,
      subtitle: typeof data.subtitle === 'string' ? data.subtitle : null,
      authors,
      seriesName,
      seriesPosition,
      publishedYear,
      publisher: typeof data.publisher === 'string' ? data.publisher : null,
      isbn10,
      isbn13,
      asin: typeof data.asin === 'string' ? data.asin : null,
      description: typeof data.description === 'string' ? data.description : null,
      genres: Array.isArray(data.genres) ? data.genres.map(String) : [],
      source: 'abs_json',
    };
  } catch {
    return null;
  }
}

export function parseOpfXml(xmlContent: string, source: 'calibre_opf' | 'epub_opf'): ParsedLocalMetadata | null {
  try {
    const parsed = xmlParser.parse(xmlContent) as Record<string, unknown>;
    const pkg = (parsed.package ?? parsed) as Record<string, unknown>;
    const meta = (pkg.metadata ?? {}) as Record<string, unknown>;

    const extractText = (v: unknown): string | null => {
      if (typeof v === 'string') return v.trim() || null;
      if (typeof v === 'number') return String(v);
      if (v && typeof v === 'object' && '#text' in (v as Record<string, unknown>)) {
        return String((v as Record<string, unknown>)['#text']).trim() || null;
      }
      return null;
    };

    const titleRaw = Array.isArray(meta.title) ? meta.title[0] : meta.title;
    const title = extractText(titleRaw);
    if (!title) return null;

    const creatorRaw = meta.creator ? (Array.isArray(meta.creator) ? meta.creator : [meta.creator]) : [];
    const authors = creatorRaw.map(extractText).filter((a): a is string => Boolean(a));

    const identifiers = meta.identifier
      ? Array.isArray(meta.identifier)
        ? meta.identifier
        : [meta.identifier]
      : [];

    let isbn10: string | null = null;
    let isbn13: string | null = null;
    let asin: string | null = null;

    for (const idObj of identifiers) {
      const val = extractText(idObj);
      if (!val) continue;
      const scheme =
        idObj && typeof idObj === 'object'
          ? String((idObj as Record<string, unknown>)['@_scheme'] ?? '').toLowerCase()
          : '';
      if (scheme === 'asin' || scheme === 'amazon') {
        asin = val;
      } else {
        const norm = normalizeIsbn(val);
        if (norm.isbn13) isbn13 = norm.isbn13;
        if (norm.isbn10) isbn10 = norm.isbn10;
      }
    }

    let seriesName: string | null = null;
    let seriesPosition: string | null = null;
    const metaTags = meta.meta ? (Array.isArray(meta.meta) ? meta.meta : [meta.meta]) : [];
    for (const tag of metaTags) {
      if (!tag || typeof tag !== 'object') continue;
      const rec = tag as Record<string, unknown>;
      if (rec['@_name'] === 'calibre:series' && typeof rec['@_content'] === 'string') {
        seriesName = rec['@_content'].trim();
      }
      if (rec['@_name'] === 'calibre:series_index' && rec['@_content'] != null) {
        seriesPosition = String(rec['@_content']).trim();
      }
    }

    const dateStr = extractText(Array.isArray(meta.date) ? meta.date[0] : meta.date);
    const publishedYear = dateStr && /^\d{4}/.test(dateStr) ? Number.parseInt(dateStr.slice(0, 4), 10) : null;

    return {
      title,
      subtitle: null,
      authors,
      seriesName,
      seriesPosition,
      publishedYear,
      publisher: extractText(Array.isArray(meta.publisher) ? meta.publisher[0] : meta.publisher),
      isbn10,
      isbn13,
      asin,
      description: extractText(Array.isArray(meta.description) ? meta.description[0] : meta.description),
      genres: [],
      source,
    };
  } catch {
    return null;
  }
}

export async function parseEpubInternalMetadata(epubPath: string): Promise<ParsedLocalMetadata | null> {
  try {
    const zip = new AdmZip(epubPath);
    const containerEntry = zip.getEntry('META-INF/container.xml');
    if (!containerEntry) return null;
    const containerXml = containerEntry.getData().toString('utf8');
    const container = xmlParser.parse(containerXml) as Record<string, unknown>;
    const rootfiles = (container.container as Record<string, unknown> | undefined)?.rootfiles as
      | Record<string, unknown>
      | undefined;
    const rootfile = Array.isArray(rootfiles?.rootfile) ? rootfiles?.rootfile[0] : rootfiles?.rootfile;
    const fullPath =
      rootfile && typeof rootfile === 'object'
        ? String((rootfile as Record<string, unknown>)['@_full-path'] ?? '')
        : '';
    if (!fullPath) return null;

    const opfEntry = zip.getEntry(fullPath);
    if (!opfEntry) return null;
    return parseOpfXml(opfEntry.getData().toString('utf8'), 'epub_opf');
  } catch {
    return null;
  }
}

export interface EnrichProgress {
  running: boolean;
  total: number;
  processed: number;
  matched: number;
  failed: number;
  currentTitle: string | null;
  lastError: string | null;
}

export class LibraryScannerService {
  private enrichState: EnrichProgress = {
    running: false,
    total: 0,
    processed: 0,
    matched: 0,
    failed: 0,
    currentTitle: null,
    lastError: null,
  };

  constructor(
    private readonly db: BookdropDatabase,
    private readonly settings: SettingsService,
    private readonly metadata: MetadataService
  ) {}

  public getEnrichProgress(): EnrichProgress {
    return { ...this.enrichState };
  }

  public async enrichBook(
    bookId: number,
    options?: { queryOverride?: string; provider?: 'auto' | 'hardcover' | 'openlibrary' }
  ): Promise<{ matched: boolean; providerUsed: string; book: ReturnType<BookdropDatabase['getBookById']> }> {
    const book = this.db.getBookById(bookId);
    if (!book) throw new Error(`Book #${bookId} not found`);

    const queries = options?.queryOverride?.trim()
      ? [options.queryOverride.trim()]
      : [
          book.isbn13,
          book.isbn10,
          `${book.title} ${book.authorName}`,
          book.title,
        ].filter((q): q is string => Boolean(q && q.trim()));

    let bestMatch = null;
    let providerUsed = 'none';

    for (const q of queries) {
      const { results, providerUsed: used } = await this.metadata.searchBooks(q, {
        provider: options?.provider ?? 'auto',
        limit: 5,
      });
      providerUsed = used;
      if (results.length > 0) {
        // Prefer match whose author last name matches when searching by title
        const lastName = book.authorName.trim().split(/\s+/).pop()?.toLowerCase() ?? '';
        bestMatch =
          results.find(
            (r) =>
              lastName.length >= 3 &&
              r.authors.some((a) => a.toLowerCase().includes(lastName))
          ) ?? results[0];
        break;
      }
    }

    if (!bestMatch) {
      return { matched: false, providerUsed, book };
    }

    this.db.db
      .prepare(
        `UPDATE books SET
           hardcover_id = COALESCE(?, hardcover_id),
           openlibrary_id = COALESCE(?, openlibrary_id),
           cover_url = COALESCE(?, cover_url),
           description = COALESCE(description, ?),
           published_year = COALESCE(published_year, ?),
           publisher = COALESCE(publisher, ?),
           series_name = COALESCE(series_name, ?),
           series_position = COALESCE(series_position, ?),
           isbn10 = COALESCE(isbn10, ?),
           isbn13 = COALESCE(isbn13, ?),
           updated_at = datetime('now')
         WHERE id = ?`
      )
      .run(
        bestMatch.provider === 'hardcover' ? bestMatch.externalId : null,
        bestMatch.provider === 'openlibrary' ? bestMatch.externalId : null,
        bestMatch.coverUrl ?? null,
        bestMatch.description ?? null,
        bestMatch.publishedYear ?? null,
        bestMatch.publisher ?? null,
        bestMatch.seriesName ?? null,
        bestMatch.seriesPosition ?? null,
        bestMatch.isbn10 ?? null,
        bestMatch.isbn13 ?? null,
        bookId
      );

    return { matched: true, providerUsed, book: this.db.getBookById(bookId) };
  }

  public startBulkEnrich(options?: { onlyUnlinked?: boolean }): EnrichProgress {
    if (this.enrichState.running) {
      return this.getEnrichProgress();
    }

    const onlyUnlinked = options?.onlyUnlinked ?? true;
    const allBooks = this.db.listBooks();
    const targets = onlyUnlinked
      ? allBooks.filter((b) => !b.hardcoverId && !b.openlibraryId)
      : allBooks;

    this.enrichState = {
      running: true,
      total: targets.length,
      processed: 0,
      matched: 0,
      failed: 0,
      currentTitle: null,
      lastError: null,
    };

    void (async () => {
      try {
        for (const book of targets) {
          this.enrichState.currentTitle = `${book.title} — ${book.authorName}`;
          try {
            const res = await this.enrichBook(book.id);
            if (res.matched) this.enrichState.matched += 1;
          } catch (err) {
            this.enrichState.failed += 1;
            this.enrichState.lastError = err instanceof Error ? err.message : String(err);
          }
          this.enrichState.processed += 1;
          // Polite pacing (~1.1s) to stay well within Hardcover's 60 req/min API limit
          if (this.enrichState.processed < targets.length) {
            await new Promise((r) => setTimeout(r, 1100));
          }
        }
        this.db.logActivity({
          eventType: 'metadata_enrich',
          message: `Metadata enrichment finished: ${this.enrichState.matched}/${this.enrichState.total} matched (${this.enrichState.failed} errors)`,
        });
      } finally {
        this.enrichState.running = false;
        this.enrichState.currentTitle = null;
      }
    })();

    return this.getEnrichProgress();
  }

  public async scan(options?: { mediaType?: MediaType | 'all'; enrichOnline?: boolean }): Promise<ScanSummary> {
    const target = options?.mediaType ?? 'all';
    const enrichOnline = options?.enrichOnline ?? false;
    const cfg = this.settings.get();

    const summary: ScanSummary = {
      mediaType: target,
      scannedFolders: 0,
      importedOrUpdated: 0,
      unmatchedQueued: 0,
      looseFilesFlagged: 0,
      errors: [],
    };

    if ((target === 'all' || target === 'ebook') && cfg.ebooksDir) {
      await this.scanRoot('ebook', cfg.ebooksDir, enrichOnline, summary);
    }
    if ((target === 'all' || target === 'audiobook') && cfg.audiobooksDir) {
      await this.scanRoot('audiobook', cfg.audiobooksDir, enrichOnline, summary);
    }

    this.db.logActivity({
      eventType: 'library_scan',
      message: `Library scan (${target}) complete: ${summary.importedOrUpdated} indexed, ${summary.unmatchedQueued} unmatched`,
      details: summary as unknown as Record<string, unknown>,
    });

    return summary;
  }

  private async scanRoot(
    mediaType: MediaType,
    rootDir: string,
    enrichOnline: boolean,
    summary: ScanSummary
  ): Promise<void> {
    try {
      await fs.access(rootDir);
    } catch {
      summary.errors.push(`Root directory not accessible: ${rootDir}`);
      return;
    }

    const validExts = mediaType === 'ebook' ? EBOOK_EXTS : AUDIO_EXTS;
    const topEntries = await fs.readdir(rootDir, { withFileTypes: true });

    // Check for loose media files directly in root
    for (const entry of topEntries) {
      if (entry.isFile()) {
        const ext = path.extname(entry.name).toLowerCase();
        if (validExts.has(ext)) {
          summary.looseFilesFlagged += 1;
          const fullPath = path.join(rootDir, entry.name);
          const stat = await fs.stat(fullPath).catch(() => null);
          this.db.upsertUnmatchedItem({
            mediaType,
            rootPath: rootDir,
            folderPath: fullPath,
            detectedTitle: path.basename(entry.name, ext),
            detectedAuthor: null,
            detectedFormat: ext.slice(1),
            fileCount: 1,
            sizeBytes: stat?.size ?? 0,
          });
          summary.unmatchedQueued += 1;
        }
      }
    }

    // Walk folders recursively to locate leaf book directories (dirs containing media files)
    const bookDirs: Array<{ dirPath: string; mediaFiles: string[] }> = [];
    const walk = async (dir: string, depth: number): Promise<void> => {
      if (depth > 4) return;
      const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
      const mediaFiles: string[] = [];
      const subDirs: string[] = [];

      for (const e of entries) {
        if (e.name.startsWith('.') || e.name === '_calibre_backup') continue;
        const full = path.join(dir, e.name);
        if (e.isDirectory()) {
          subDirs.push(full);
        } else if (e.isFile()) {
          const ext = path.extname(e.name).toLowerCase();
          if (validExts.has(ext)) {
            mediaFiles.push(full);
          }
        }
      }

      if (mediaFiles.length > 0 && dir !== rootDir) {
        bookDirs.push({ dirPath: dir, mediaFiles });
        // For audiobooks, audio files can sometimes live in Disc 1/Disc 2 subfolders,
        // so only stop recursing when media files are found directly here.
        return;
      }

      for (const sub of subDirs) {
        await walk(sub, depth + 1);
      }
    };

    await walk(rootDir, 0);

    const seenRelPaths = new Set<string>();
    for (const item of bookDirs) {
      summary.scannedFolders += 1;
      try {
        seenRelPaths.add(path.relative(rootDir, item.dirPath).replace(/\\/g, '/'));
        await this.indexBookFolder(mediaType, rootDir, item.dirPath, item.mediaFiles, enrichOnline, summary);
      } catch (err) {
        summary.errors.push(
          `Failed to scan ${item.dirPath}: ${err instanceof Error ? err.message : String(err)}`
        );
      }
    }

    // Prune stale book_files & unmatched_items from old/unconfigured roots (e.g. B:\ebooks -> /medianas/ebooks)
    this.db.db
      .prepare('DELETE FROM book_files WHERE media_type = ? AND root_path != ?')
      .run(mediaType, rootDir);
    this.db.db
      .prepare('DELETE FROM unmatched_items WHERE media_type = ? AND root_path != ?')
      .run(mediaType, rootDir);

    // Also prune book_files in the current root that no longer exist on disk
    const trackedInRoot = this.db.db
      .prepare('SELECT id, book_id, relative_path FROM book_files WHERE media_type = ? AND root_path = ?')
      .all(mediaType, rootDir) as Array<{ id: number; book_id: number; relative_path: string }>;

    for (const row of trackedInRoot) {
      if (!seenRelPaths.has(row.relative_path)) {
        this.db.db.prepare('DELETE FROM book_files WHERE id = ?').run(row.id);
      }
    }
  }

  private async indexBookFolder(
    mediaType: MediaType,
    rootDir: string,
    bookDir: string,
    mediaFiles: string[],
    enrichOnline: boolean,
    summary: ScanSummary
  ): Promise<void> {
    const relPath = path.relative(rootDir, bookDir);
    const segments = relPath.split(path.sep).filter(Boolean);
    const folderAuthor = segments.length >= 2 ? segments[0] : null;
    const rawFolderTitle = segments[segments.length - 1] ?? path.basename(bookDir);
    const { cleanName: folderTitle } = stripCalibreId(rawFolderTitle);

    // Priority 1: ABS metadata.json
    let parsed: ParsedLocalMetadata | null = await parseAbsMetadataJson(
      path.join(bookDir, 'metadata.json')
    );

    // Priority 2: Calibre metadata.opf
    if (!parsed) {
      const opfPath = path.join(bookDir, 'metadata.opf');
      try {
        const xml = await fs.readFile(opfPath, 'utf8');
        parsed = parseOpfXml(xml, 'calibre_opf');
      } catch {
        // no metadata.opf
      }
    }

    // Priority 3: Embedded EPUB OPF
    if (!parsed && mediaType === 'ebook') {
      const epubFile = mediaFiles.find((f) => f.toLowerCase().endsWith('.epub'));
      if (epubFile) {
        parsed = await parseEpubInternalMetadata(epubFile);
      }
    }

    // Priority 4: Folder structure fallback
    if (!parsed) {
      parsed = {
        title: folderTitle || null,
        subtitle: null,
        authors: folderAuthor ? [folderAuthor] : [],
        seriesName: null,
        seriesPosition: null,
        publishedYear: null,
        publisher: null,
        isbn10: null,
        isbn13: null,
        asin: null,
        description: null,
        genres: [],
        source: 'folder_name',
      };
    }

    const title = parsed.title?.trim() || folderTitle;
    const authorName = parsed.authors[0]?.trim() || folderAuthor || '';

    // Pick primary format & calculate total bytes
    let totalBytes = 0;
    for (const f of mediaFiles) {
      const st = await fs.stat(f).catch(() => null);
      if (st) totalBytes += st.size;
    }

    let format = 'unknown';
    let fileStatus: 'present' | 'needs_conversion' = 'present';
    if (mediaType === 'ebook') {
      const exts = mediaFiles.map((f) => path.extname(f).toLowerCase().slice(1));
      if (exts.includes('epub')) {
        format = 'epub';
      } else {
        format = exts[0] ?? 'unknown';
        if (['mobi', 'azw3', 'azw', 'fb2', 'lit'].includes(format)) {
          fileStatus = 'needs_conversion';
        }
      }
    } else {
      const exts = mediaFiles.map((f) => path.extname(f).toLowerCase().slice(1));
      if (exts.includes('m4b')) {
        format = 'm4b';
      } else if (mediaFiles.length > 1) {
        format = `${exts[0] ?? 'audio'}_multi`;
      } else {
        format = exts[0] ?? 'audio';
      }
    }

    if (!title || !authorName) {
      this.db.upsertUnmatchedItem({
        mediaType,
        rootPath: rootDir,
        folderPath: bookDir,
        detectedTitle: title || null,
        detectedAuthor: authorName || null,
        detectedIsbn: parsed.isbn13 ?? parsed.isbn10,
        detectedSeries: parsed.seriesName,
        detectedFormat: format,
        fileCount: mediaFiles.length,
        sizeBytes: totalBytes,
      });
      summary.unmatchedQueued += 1;
      return;
    }

    // Optional online enrichment (Hardcover / Open Library)
    let hardcoverId: string | null = null;
    let openlibraryId: string | null = null;
    let coverUrl: string | null = null;

    if (enrichOnline) {
      try {
        const searchQuery = parsed.isbn13 ?? parsed.isbn10 ?? `${title} ${authorName}`;
        const { results } = await this.metadata.searchBooks(searchQuery, { limit: 3 });
        const best = results[0];
        if (best) {
          if (best.provider === 'hardcover') hardcoverId = best.externalId;
          if (best.provider === 'openlibrary') openlibraryId = best.externalId;
          coverUrl = best.coverUrl ?? null;
          parsed.isbn13 = parsed.isbn13 ?? best.isbn13 ?? null;
          parsed.isbn10 = parsed.isbn10 ?? best.isbn10 ?? null;
          parsed.seriesName = parsed.seriesName ?? best.seriesName ?? null;
          parsed.seriesPosition = parsed.seriesPosition ?? best.seriesPosition ?? null;
          parsed.publishedYear = parsed.publishedYear ?? best.publishedYear ?? null;
          parsed.description = parsed.description ?? best.description ?? null;
        }
      } catch {
        // non-fatal during bulk scan
      }
    }

    const bookId = this.db.createOrUpdateBook({
      authorName,
      title,
      subtitle: parsed.subtitle,
      seriesName: parsed.seriesName,
      seriesPosition: parsed.seriesPosition,
      description: parsed.description,
      publishedYear: parsed.publishedYear,
      publisher: parsed.publisher,
      isbn10: parsed.isbn10,
      isbn13: parsed.isbn13,
      asin: parsed.asin,
      hardcoverId,
      openlibraryId,
      coverUrl,
      genres: parsed.genres,
      monitoredEbook: mediaType === 'ebook' ? true : undefined,
      monitoredAudiobook: mediaType === 'audiobook' ? true : undefined,
      ebookStatus: mediaType === 'ebook' ? 'available' : undefined,
      audiobookStatus: mediaType === 'audiobook' ? 'available' : undefined,
    });

    this.db.upsertBookFile({
      bookId,
      mediaType,
      rootPath: rootDir,
      relativePath: relPath.replace(/\\/g, '/'),
      format,
      fileCount: mediaFiles.length,
      sizeBytes: totalBytes,
      fileStatus,
    });

    summary.importedOrUpdated += 1;
  }

  public async verifyBookFiles(bookId: number): Promise<{ checked: number; present: number; missing: number }> {
    const book = this.db.getBookById(bookId);
    if (!book) return { checked: 0, present: 0, missing: 0 };

    let checked = 0;
    let present = 0;
    let missing = 0;
    const presentByType: Record<MediaType, boolean> = { ebook: false, audiobook: false };
    const seenType: Record<MediaType, boolean> = { ebook: false, audiobook: false };

    for (const file of book.files) {
      checked += 1;
      seenType[file.mediaType] = true;
      const fullPath = path.join(file.rootPath, file.relativePath);
      let exists = false;
      try {
        await fs.access(fullPath);
        exists = true;
      } catch {
        exists = false;
      }

      if (exists) {
        present += 1;
        presentByType[file.mediaType] = true;
        const nextStatus = file.fileStatus === 'missing_on_disk' ? 'present' : file.fileStatus;
        this.db.db
          .prepare(
            `UPDATE book_files SET file_status = ?, last_verified_at = datetime('now') WHERE id = ?`
          )
          .run(nextStatus, file.id);
      } else {
        missing += 1;
        this.db.db
          .prepare(
            `UPDATE book_files SET file_status = 'missing_on_disk', last_verified_at = datetime('now') WHERE id = ?`
          )
          .run(file.id);
      }
    }

    // Update book's format status only if tracked files exist for that format
    for (const mt of ['ebook', 'audiobook'] as const) {
      if (!seenType[mt]) continue;
      const col = mt === 'ebook' ? 'ebook_status' : 'audiobook_status';
      const currentStatus = mt === 'ebook' ? book.ebookStatus : book.audiobookStatus;
      if (presentByType[mt] && currentStatus !== 'available') {
        this.db.db
          .prepare(`UPDATE books SET ${col} = 'available', updated_at = datetime('now') WHERE id = ?`)
          .run(bookId);
      } else if (!presentByType[mt] && currentStatus === 'available') {
        this.db.db
          .prepare(`UPDATE books SET ${col} = 'missing', updated_at = datetime('now') WHERE id = ?`)
          .run(bookId);
      }
    }

    return { checked, present, missing };
  }

  public async verifyTrackedFiles(): Promise<{ checked: number; present: number; missing: number }> {
    const books = this.db.listBooks();
    let checked = 0;
    let present = 0;
    let missing = 0;

    for (const book of books) {
      if (book.files.length === 0) continue;
      const res = await this.verifyBookFiles(book.id);
      checked += res.checked;
      present += res.present;
      missing += res.missing;
    }

    return { checked, present, missing };
  }
}
