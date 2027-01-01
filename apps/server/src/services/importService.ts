import fs from 'node:fs/promises';
import path from 'node:path';
import type { BookDTO, MediaType } from '@bookdrop/shared';
import type { AbsClient } from '../clients/absClient.js';
import type { BookdropDatabase } from '../db/database.js';
import type { ConverterService } from './converterService.js';
import { AUDIO_EXTS, EBOOK_EXTS } from './libraryScanner.js';
import type { SettingsService } from './settingsService.js';

const EBOOK_PRIORITY = ['.epub', '.azw3', '.kf8', '.mobi', '.fb2', '.lit', '.prc', '.pdf', '.cbz', '.cbr'];

const WINDOWS_RESERVED_NAME = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

export function sanitizePathSegment(input: string): string {
  const cleaned =
    input
      .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
      .replace(/\s+/g, ' ')
      .replace(/[. ]+$/, '')
      .trim() || 'Unknown';
  return WINDOWS_RESERVED_NAME.test(cleaned) ? `${cleaned}_` : cleaned;
}

export function renderFolderTemplate(
  template: string,
  book: { authorName: string; title: string; seriesName?: string | null; seriesPosition?: string | null; publishedYear?: number | null }
): string {
  const author = sanitizePathSegment(book.authorName || 'Unknown Author');
  const title = sanitizePathSegment(book.title || 'Untitled');
  const series = book.seriesName ? sanitizePathSegment(book.seriesName) : '';
  const seriesPos = book.seriesPosition ? sanitizePathSegment(book.seriesPosition) : '';
  const year = book.publishedYear ? String(book.publishedYear) : '';

  const rendered = template
    .replace(/\{Author\}/gi, author)
    .replace(/\{Title\}/gi, title)
    .replace(/\{Series\}/gi, series)
    .replace(/\{SeriesPosition\}/gi, seriesPos)
    .replace(/\{Year\}/gi, year);

  return rendered
    .split(/[\\/]+/)
    .map((seg) =>
      seg
        .replace(/\(\s*\)/g, '')
        .replace(/\[\s*\]/g, '')
        .replace(/\s+/g, ' ')
        .replace(/[. -]+$/, '')
        .trim()
    )
    .filter(Boolean)
    .map(sanitizePathSegment)
    .join(path.sep);
}

export function renderFileTemplate(
  template: string,
  book: {
    authorName: string;
    title: string;
    seriesName?: string | null;
    seriesPosition?: string | null;
    publishedYear?: number | null;
    part?: string | null;
    partTotal?: string | null;
    originalName?: string | null;
  }
): string {
  const author = sanitizePathSegment(book.authorName || 'Unknown Author');
  const title = sanitizePathSegment(book.title || 'Untitled');
  const series = book.seriesName ? sanitizePathSegment(book.seriesName) : '';
  const seriesPos = book.seriesPosition ? sanitizePathSegment(book.seriesPosition) : '';
  const year = book.publishedYear ? String(book.publishedYear) : '';
  const part = book.part ? sanitizePathSegment(book.part) : '';
  const partTotal = book.partTotal ? sanitizePathSegment(book.partTotal) : '';
  const originalName = book.originalName ? sanitizePathSegment(book.originalName) : '';

  const rendered = template
    .replace(/\.\{ext\}$/i, '')
    .replace(/\{Author\}/gi, author)
    .replace(/\{Title\}/gi, title)
    .replace(/\{Series\}/gi, series)
    .replace(/\{SeriesPosition\}/gi, seriesPos)
    .replace(/\{Year\}/gi, year)
    .replace(/\{Part\}/gi, part)
    .replace(/\{PartTotal\}/gi, partTotal)
    .replace(/\{OriginalName\}/gi, originalName)
    .replace(/[\\/]+/g, ' - ')
    .replace(/\(\s*\)/g, '')
    .replace(/\[\s*\]/g, '')
    .replace(/\s+/g, ' ')
    .replace(/[. -]+$/, '')
    .trim();

  return sanitizePathSegment(rendered || title);
}

/**
 * MAM H&R-safe transfer: hardlinks when on the same filesystem, falls back to copy.
 * Never moves or deletes the original file in qBittorrent's seeding folder.
 */
export async function linkOrCopyFile(src: string, dest: string): Promise<'hardlink' | 'copy'> {
  await fs.mkdir(path.dirname(dest), { recursive: true });
  await fs.rm(dest, { force: true }).catch(() => undefined);
  try {
    await fs.link(src, dest);
    return 'hardlink';
  } catch {
    await fs.copyFile(src, dest);
    return 'copy';
  }
}

async function collectFiles(targetPath: string): Promise<string[]> {
  const stat = await fs.stat(targetPath);
  if (stat.isFile()) return [targetPath];

  const results: string[] = [];
  const walk = async (dir: string): Promise<void> => {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    for (const e of entries) {
      if (e.name.startsWith('.')) continue;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) {
        await walk(full);
      } else if (e.isFile()) {
        results.push(full);
      }
    }
  };
  await walk(targetPath);
  return results;
}

export class ImportService {
  constructor(
    private readonly db: BookdropDatabase,
    private readonly settings: SettingsService,
    private readonly converter: ConverterService,
    private readonly abs: AbsClient
  ) {}

  public async writeAbsSidecar(destDir: string, book: BookDTO): Promise<string | null> {
    const metadataPath = path.join(destDir, 'metadata.json');
    const coverPath = path.join(destDir, 'cover.jpg');

    const seriesEntry = book.seriesName
      ? [book.seriesPosition ? `${book.seriesName} #${book.seriesPosition}` : book.seriesName]
      : [];

    const absMeta = {
      tags: [],
      chapters: [],
      title: book.title,
      subtitle: book.subtitle ?? null,
      authors: [book.authorName],
      narrators: [],
      series: seriesEntry,
      genres: book.genres ?? [],
      publishedYear: book.publishedYear ? String(book.publishedYear) : null,
      publishedDate: null,
      publisher: book.publisher ?? null,
      description: book.description ?? null,
      isbn: book.isbn13 ?? book.isbn10 ?? null,
      asin: book.asin ?? null,
      language: null,
      explicit: false,
      abridged: false,
    };

    await fs.writeFile(metadataPath, JSON.stringify(absMeta, null, 2), 'utf8');

    let savedCover: string | null = null;
    try {
      await fs.access(coverPath);
      savedCover = coverPath;
    } catch {
      if (book.coverUrl) {
        try {
          const res = await fetch(book.coverUrl, { signal: AbortSignal.timeout(15_000) });
          if (res.ok) {
            const bytes = new Uint8Array(await res.arrayBuffer());
            await fs.writeFile(coverPath, bytes);
            savedCover = coverPath;
          }
        } catch {
          // non-fatal cover download error
        }
      }
    }
    return savedCover;
  }

  public async importDownload(downloadId: number, rawSourcePath: string): Promise<{ destDir: string }> {
    const dl = this.db.getDownloadById(downloadId);
    if (!dl) throw new Error(`Download #${downloadId} not found`);

    const cfg = this.settings.get();
    const mappedSource = this.settings.mapRemotePath(rawSourcePath);

    const book = dl.bookId ? this.db.getBookById(dl.bookId) : null;
    const targetBook: BookDTO = book ?? {
      id: 0,
      authorId: 0,
      authorName: dl.authorName || 'Unknown Author',
      seriesName: null,
      seriesPosition: null,
      title: dl.bookTitle || dl.releaseTitle,
      subtitle: null,
      description: null,
      publishedYear: null,
      publisher: null,
      isbn10: null,
      isbn13: null,
      asin: null,
      hardcoverId: null,
      openlibraryId: null,
      coverUrl: null,
      genres: [],
      monitoredEbook: dl.mediaType === 'ebook',
      monitoredAudiobook: dl.mediaType === 'audiobook',
      ebookStatus: 'importing',
      audiobookStatus: 'importing',
      files: [],
      createdAt: '',
      updatedAt: '',
    };

    const destRoot = dl.mediaType === 'ebook' ? cfg.ebooksDir : cfg.audiobooksDir;
    if (!destRoot) {
      throw new Error(
        `Destination root for ${dl.mediaType} is not configured. Set it in Settings.`
      );
    }

    const template =
      dl.mediaType === 'ebook' ? cfg.ebookFolderTemplate : cfg.audiobookFolderTemplate;
    const relFolder = renderFolderTemplate(template, targetBook);
    const destDir = path.join(destRoot, relFolder);

    this.db.updateDownload(downloadId, {
      status: 'importing',
      sourcePath: mappedSource,
      destPath: destDir,
      errorMessage: null,
    });

    if (book) {
      const col = dl.mediaType === 'ebook' ? 'ebookStatus' : 'audiobookStatus';
      this.db.updateBookMonitoring(book.id, { [col]: 'importing' });
    }

    try {
      await fs.access(mappedSource);
      const allFiles = await collectFiles(mappedSource);
      await fs.mkdir(destDir, { recursive: true });

      let coverPath: string | null = null;
      if (cfg.writeAbsMetadata && book) {
        coverPath = await this.writeAbsSidecar(destDir, book);
      }

      if (dl.mediaType === 'ebook') {
        await this.importEbookFiles({
          downloadId,
          book,
          targetBook,
          allFiles,
          destRoot,
          destDir,
          relFolder,
          coverPath,
        });
      } else {
        await this.importAudiobookFiles({
          book,
          targetBook,
          allFiles,
          sourceBase: mappedSource,
          destRoot,
          destDir,
          relFolder,
        });
      }

      this.db.updateDownload(downloadId, {
        status: 'imported',
        progress: 1,
        destPath: destDir,
        errorMessage: null,
      });

      // Trigger Audiobookshelf library scan if configured
      if (cfg.absAutoScan && cfg.absUrl && cfg.absApiKey) {
        const libId =
          dl.mediaType === 'ebook' ? cfg.absEbookLibraryId : cfg.absAudiobookLibraryId;
        if (libId) {
          await this.abs.scanLibrary(libId).catch((err) => {
            this.db.logActivity({
              level: 'warn',
              eventType: 'abs_scan_failed',
              bookId: book?.id ?? null,
              downloadId,
              message: `Imported book, but ABS scan failed: ${err instanceof Error ? err.message : String(err)}`,
            });
          });
        }
      }

      this.db.logActivity({
        eventType: 'import_complete',
        bookId: book?.id ?? null,
        downloadId,
        message: `Imported ${dl.mediaType}: ${targetBook.title} -> ${destDir}`,
      });

      return { destDir };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.db.updateDownload(downloadId, { status: 'failed', errorMessage: msg });
      if (book) {
        const col = dl.mediaType === 'ebook' ? 'ebookStatus' : 'audiobookStatus';
        this.db.updateBookMonitoring(book.id, { [col]: 'failed' });
      }
      this.db.logActivity({
        level: 'error',
        eventType: 'import_failed',
        bookId: book?.id ?? null,
        downloadId,
        message: `Failed importing ${targetBook.title}: ${msg}`,
      });
      throw err;
    }
  }

  private async importEbookFiles(params: {
    downloadId: number;
    book: BookDTO | null;
    targetBook: BookDTO;
    allFiles: string[];
    destRoot: string;
    destDir: string;
    relFolder: string;
    coverPath: string | null;
  }): Promise<void> {
    const cfg = this.settings.get();
    const ebookFiles = params.allFiles.filter((f) =>
      EBOOK_EXTS.has(path.extname(f).toLowerCase())
    );
    if (ebookFiles.length === 0) {
      throw new Error('No supported ebook files found in download directory.');
    }

    // Pick best format (common on MAM multi-format torrents: prefer .epub -> .azw3 -> .mobi ...)
    ebookFiles.sort((a, b) => {
      const ia = EBOOK_PRIORITY.indexOf(path.extname(a).toLowerCase());
      const ib = EBOOK_PRIORITY.indexOf(path.extname(b).toLowerCase());
      return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
    });

    const chosen = ebookFiles[0];
    const srcExt = path.extname(chosen).toLowerCase();
    const fileStem = renderFileTemplate(
      cfg.ebookFileTemplate || '{Author} - {Title} ({Year})',
      params.targetBook
    );
    const shouldConvert = this.converter.shouldConvert(srcExt, cfg.conversionMode);

    let finalFilePath: string;
    let finalFormat: string;
    let convertedFrom: string | null = null;

    if (shouldConvert) {
      const convStatus = await this.converter.detect(cfg.ebookConvertPath);
      if (convStatus.available) {
        this.db.updateDownload(params.downloadId, { status: 'converting' });
        if (params.book) {
          this.db.updateBookMonitoring(params.book.id, { ebookStatus: 'converting' });
        }

        // Preserve unconverted backup (just like Calibre's *.original_epub) when normalizing EPUB -> EPUB
        if (srcExt === '.epub' && cfg.keepOriginalEpubBackup) {
          const backupPath = path.join(params.destDir, `${fileStem}.original_epub`);
          await linkOrCopyFile(chosen, backupPath);
        }

        finalFilePath = path.join(params.destDir, `${fileStem}.epub`);
        await this.converter.convertToEpub({
          inputPath: chosen,
          outputPath: finalFilePath,
          customBinaryPath: cfg.ebookConvertPath,
          metadata: {
            title: params.targetBook.title,
            authors: [params.targetBook.authorName],
            seriesName: params.targetBook.seriesName,
            seriesPosition: params.targetBook.seriesPosition,
            isbn: params.targetBook.isbn13 ?? params.targetBook.isbn10,
            publisher: params.targetBook.publisher,
            coverPath: params.coverPath,
          },
        });
        finalFormat = 'epub';
        convertedFrom = srcExt.slice(1);
      } else if (srcExt === '.epub') {
        // Graceful fallback when developing on Windows without ebook-convert installed
        finalFilePath = path.join(params.destDir, `${fileStem}.epub`);
        await linkOrCopyFile(chosen, finalFilePath);
        finalFormat = 'epub';
        this.db.logActivity({
          level: 'warn',
          eventType: 'convert_skipped',
          bookId: params.book?.id ?? null,
          downloadId: params.downloadId,
          message: 'ebook-convert not available; imported .epub directly without normalization.',
        });
      } else {
        throw new Error(
          `Cannot convert ${srcExt} to .epub because ebook-convert is not installed.`
        );
      }
    } else {
      finalFilePath = path.join(params.destDir, `${fileStem}${srcExt}`);
      await linkOrCopyFile(chosen, finalFilePath);
      finalFormat = srcExt.slice(1);
    }

    const stat = await fs.stat(finalFilePath);
    if (params.book) {
      this.db.upsertBookFile({
        bookId: params.book.id,
        mediaType: 'ebook',
        rootPath: params.destRoot,
        relativePath: params.relFolder.replace(/\\/g, '/'),
        format: finalFormat,
        fileCount: 1,
        sizeBytes: stat.size,
        convertedFrom,
        fileStatus: 'present',
      });
    }
  }

  private async importAudiobookFiles(params: {
    book: BookDTO | null;
    targetBook: BookDTO;
    allFiles: string[];
    sourceBase: string;
    destRoot: string;
    destDir: string;
    relFolder: string;
  }): Promise<void> {
    const cfg = this.settings.get();
    const audioFiles = params.allFiles.filter((f) =>
      AUDIO_EXTS.has(path.extname(f).toLowerCase())
    );
    if (audioFiles.length === 0) {
      throw new Error('No supported audiobook files (.m4b/.mp3/.m4a/.flac/.opus) found in download.');
    }

    const sourceStat = await fs.stat(params.sourceBase);
    let totalBytes = 0;

    if (audioFiles.length === 1) {
      const single = audioFiles[0];
      const ext = path.extname(single).toLowerCase();
      const fileStem = renderFileTemplate(
        cfg.audiobookFileTemplate || '{Author} - {Title} ({Year})',
        params.targetBook
      );
      const destFile = path.join(params.destDir, `${fileStem}${ext}`);
      await linkOrCopyFile(single, destFile);
      const st = await fs.stat(destFile);
      totalBytes += st.size;
    } else {
      // Natural-sort multi-part audio files (handles Disc 1/01.mp3, Part 2.mp3 vs Part 10.mp3, etc.)
      const sortedFiles = [...audioFiles].sort((a, b) => {
        const relA = sourceStat.isDirectory() ? path.relative(params.sourceBase, a) : path.basename(a);
        const relB = sourceStat.isDirectory() ? path.relative(params.sourceBase, b) : path.basename(b);
        return relA.localeCompare(relB, undefined, { numeric: true, sensitivity: 'base' });
      });

      const multiTemplate = (cfg.audiobookMultiFileTemplate ?? '').trim();
      const padWidth = Math.max(2, String(sortedFiles.length).length);
      const partTotal = String(sortedFiles.length).padStart(padWidth, '0');
      const usedDestNames = new Set<string>();

      for (let i = 0; i < sortedFiles.length; i++) {
        const file = sortedFiles[i];
        const ext = path.extname(file).toLowerCase();
        const part = String(i + 1).padStart(padWidth, '0');

        let destFile: string;
        if (multiTemplate) {
          let stem = renderFileTemplate(multiTemplate, {
            ...params.targetBook,
            part,
            partTotal,
            originalName: path.basename(file, ext),
          });
          // Guard against templates missing {Part}/{OriginalName} colliding across tracks
          if (usedDestNames.has(`${stem}${ext}`.toLowerCase())) {
            stem = `${stem} - ${part}`;
          }
          usedDestNames.add(`${stem}${ext}`.toLowerCase());
          destFile = path.join(params.destDir, `${stem}${ext}`);
        } else {
          const rel = sourceStat.isDirectory()
            ? path.relative(params.sourceBase, file)
            : path.basename(file);
          destFile = path.join(params.destDir, rel);
        }

        await linkOrCopyFile(file, destFile);
        const st = await fs.stat(destFile);
        totalBytes += st.size;
      }
    }

    // Also bring over embedded cover image if present and we don't have one yet
    const coverImg = params.allFiles.find((f) =>
      /^cover\.(jpe?g|png|webp)$/i.test(path.basename(f))
    );
    if (coverImg) {
      const destCover = path.join(params.destDir, `cover${path.extname(coverImg).toLowerCase()}`);
      try {
        await fs.access(destCover);
      } catch {
        await linkOrCopyFile(coverImg, destCover);
      }
    }

    const exts = audioFiles.map((f) => path.extname(f).toLowerCase().slice(1));
    const format = exts.includes('m4b')
      ? 'm4b'
      : audioFiles.length > 1
        ? `${exts[0] ?? 'mp3'}_multi`
        : exts[0] ?? 'audio';

    if (params.book) {
      this.db.upsertBookFile({
        bookId: params.book.id,
        mediaType: 'audiobook',
        rootPath: params.destRoot,
        relativePath: params.relFolder.replace(/\\/g, '/'),
        format,
        fileCount: audioFiles.length,
        sizeBytes: totalBytes,
        fileStatus: 'present',
      });
    }
  }
}
