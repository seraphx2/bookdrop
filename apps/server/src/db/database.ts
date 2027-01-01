import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type {
  ActivityLogDTO,
  AuthorDTO,
  BookDTO,
  BookFileDTO,
  DownloadDTO,
  FormatStatus,
  LibraryStatsDTO,
  MediaType,
  UnmatchedItemDTO,
} from '@bookdrop/shared';

export class BookdropDatabase {
  public readonly db: DatabaseSync;
  public readonly dbPath: string;

  constructor(dbPath: string) {
    this.dbPath = dbPath;
    if (dbPath !== ':memory:') {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.db.exec('PRAGMA busy_timeout = 5000;');
    this.migrate();
  }

  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value_json TEXT NOT NULL,
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS authors (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        sort_name TEXT NOT NULL,
        hardcover_id TEXT,
        openlibrary_id TEXT,
        image_url TEXT,
        monitored INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_authors_name_nocase ON authors(name COLLATE NOCASE);

      CREATE TABLE IF NOT EXISTS books (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        author_id INTEGER NOT NULL REFERENCES authors(id) ON DELETE CASCADE,
        series_name TEXT,
        series_position TEXT,
        title TEXT NOT NULL,
        subtitle TEXT,
        description TEXT,
        published_year INTEGER,
        publisher TEXT,
        isbn10 TEXT,
        isbn13 TEXT,
        asin TEXT,
        hardcover_id TEXT,
        openlibrary_id TEXT,
        cover_url TEXT,
        genres_json TEXT NOT NULL DEFAULT '[]',
        monitored_ebook INTEGER NOT NULL DEFAULT 0,
        monitored_audiobook INTEGER NOT NULL DEFAULT 0,
        ebook_status TEXT NOT NULL DEFAULT 'unmonitored',
        audiobook_status TEXT NOT NULL DEFAULT 'unmonitored',
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_books_author ON books(author_id);
      CREATE INDEX IF NOT EXISTS idx_books_isbn13 ON books(isbn13);
      CREATE INDEX IF NOT EXISTS idx_books_hardcover ON books(hardcover_id);
      CREATE INDEX IF NOT EXISTS idx_books_openlibrary ON books(openlibrary_id);

      CREATE TABLE IF NOT EXISTS book_files (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        book_id INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
        media_type TEXT NOT NULL CHECK(media_type IN ('ebook', 'audiobook')),
        root_path TEXT NOT NULL,
        relative_path TEXT NOT NULL,
        format TEXT NOT NULL,
        file_count INTEGER NOT NULL DEFAULT 1,
        size_bytes INTEGER NOT NULL DEFAULT 0,
        converted_from TEXT,
        abs_item_id TEXT,
        file_status TEXT NOT NULL DEFAULT 'present',
        last_verified_at TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE(media_type, root_path, relative_path)
      );
      CREATE INDEX IF NOT EXISTS idx_book_files_book ON book_files(book_id);

      CREATE TABLE IF NOT EXISTS downloads (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        book_id INTEGER REFERENCES books(id) ON DELETE SET NULL,
        media_type TEXT NOT NULL CHECK(media_type IN ('ebook', 'audiobook')),
        indexer_name TEXT,
        release_title TEXT NOT NULL,
        download_url TEXT,
        info_hash TEXT,
        qbit_hash TEXT,
        qbit_category TEXT,
        status TEXT NOT NULL DEFAULT 'queued',
        progress REAL NOT NULL DEFAULT 0,
        source_path TEXT,
        dest_path TEXT,
        error_message TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_downloads_status ON downloads(status);
      CREATE INDEX IF NOT EXISTS idx_downloads_qbit_hash ON downloads(qbit_hash);

      CREATE TABLE IF NOT EXISTS unmatched_items (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        media_type TEXT NOT NULL CHECK(media_type IN ('ebook', 'audiobook')),
        root_path TEXT NOT NULL,
        folder_path TEXT NOT NULL,
        detected_title TEXT,
        detected_author TEXT,
        detected_isbn TEXT,
        detected_series TEXT,
        detected_format TEXT,
        file_count INTEGER NOT NULL DEFAULT 1,
        size_bytes INTEGER NOT NULL DEFAULT 0,
        candidates_json TEXT NOT NULL DEFAULT '[]',
        status TEXT NOT NULL DEFAULT 'pending',
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE(media_type, folder_path)
      );

      CREATE TABLE IF NOT EXISTS activity_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        level TEXT NOT NULL DEFAULT 'info',
        event_type TEXT NOT NULL,
        book_id INTEGER REFERENCES books(id) ON DELETE SET NULL,
        download_id INTEGER REFERENCES downloads(id) ON DELETE SET NULL,
        message TEXT NOT NULL,
        details_json TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_activity_created ON activity_log(created_at DESC);
    `);
  }

  public close(): void {
    this.db.close();
  }

  public getSettingRaw(key: string): string | null {
    const row = this.db
      .prepare('SELECT value_json FROM settings WHERE key = ?')
      .get(key) as { value_json: string } | undefined;
    return row?.value_json ?? null;
  }

  public setSettingRaw(key: string, valueJson: string): void {
    this.db
      .prepare(
        `INSERT INTO settings (key, value_json, updated_at)
         VALUES (?, ?, datetime('now'))
         ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = datetime('now')`
      )
      .run(key, valueJson);
  }

  public logActivity(params: {
    level?: 'info' | 'warn' | 'error';
    eventType: string;
    message: string;
    bookId?: number | null;
    downloadId?: number | null;
    details?: Record<string, unknown> | null;
  }): void {
    this.db
      .prepare(
        `INSERT INTO activity_log (level, event_type, book_id, download_id, message, details_json)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(
        params.level ?? 'info',
        params.eventType,
        params.bookId ?? null,
        params.downloadId ?? null,
        params.message,
        params.details ? JSON.stringify(params.details) : null
      );
  }

  public listActivity(limit = 100): ActivityLogDTO[] {
    const rows = this.db
      .prepare(
        `SELECT id, level, event_type, book_id, download_id, message, details_json, created_at
         FROM activity_log ORDER BY id DESC LIMIT ?`
      )
      .all(limit) as Array<Record<string, unknown>>;

    return rows.map((r) => ({
      id: Number(r.id),
      level: String(r.level) as ActivityLogDTO['level'],
      eventType: String(r.event_type),
      bookId: r.book_id == null ? null : Number(r.book_id),
      downloadId: r.download_id == null ? null : Number(r.download_id),
      message: String(r.message),
      details: r.details_json ? JSON.parse(String(r.details_json)) : null,
      createdAt: String(r.created_at),
    }));
  }

  public upsertAuthor(input: {
    name: string;
    hardcoverId?: string | null;
    openlibraryId?: string | null;
    imageUrl?: string | null;
  }): number {
    const cleanName = input.name.trim() || 'Unknown Author';
    const existing = this.db
      .prepare('SELECT id, hardcover_id, openlibrary_id, image_url FROM authors WHERE name = ? COLLATE NOCASE')
      .get(cleanName) as Record<string, unknown> | undefined;

    if (existing) {
      const id = Number(existing.id);
      this.db
        .prepare(
          `UPDATE authors
           SET hardcover_id = COALESCE(hardcover_id, ?),
               openlibrary_id = COALESCE(openlibrary_id, ?),
               image_url = COALESCE(image_url, ?),
               updated_at = datetime('now')
           WHERE id = ?`
        )
        .run(input.hardcoverId ?? null, input.openlibraryId ?? null, input.imageUrl ?? null, id);
      return id;
    }

    const parts = cleanName.split(/\s+/);
    const sortName =
      parts.length > 1 ? `${parts[parts.length - 1]}, ${parts.slice(0, -1).join(' ')}` : cleanName;

    const result = this.db
      .prepare(
        `INSERT INTO authors (name, sort_name, hardcover_id, openlibrary_id, image_url)
         VALUES (?, ?, ?, ?, ?)`
      )
      .run(
        cleanName,
        sortName,
        input.hardcoverId ?? null,
        input.openlibraryId ?? null,
        input.imageUrl ?? null
      );

    return Number(result.lastInsertRowid);
  }

  public listAuthors(): AuthorDTO[] {
    const rows = this.db
      .prepare(
        `SELECT a.id, a.name, a.sort_name, a.hardcover_id, a.openlibrary_id, a.image_url, a.monitored,
                COUNT(b.id) AS book_count
         FROM authors a
         LEFT JOIN books b ON b.author_id = a.id
         GROUP BY a.id
         ORDER BY a.sort_name COLLATE NOCASE ASC`
      )
      .all() as Array<Record<string, unknown>>;

    return rows.map((r) => ({
      id: Number(r.id),
      name: String(r.name),
      sortName: String(r.sort_name),
      hardcoverId: r.hardcover_id == null ? null : String(r.hardcover_id),
      openlibraryId: r.openlibrary_id == null ? null : String(r.openlibrary_id),
      imageUrl: r.image_url == null ? null : String(r.image_url),
      monitored: Number(r.monitored) === 1,
      bookCount: Number(r.book_count),
    }));
  }

  public findBookMatch(criteria: {
    hardcoverId?: string | null;
    openlibraryId?: string | null;
    isbn13?: string | null;
    isbn10?: string | null;
    authorId?: number;
    title?: string;
  }): number | null {
    if (criteria.hardcoverId) {
      const row = this.db
        .prepare('SELECT id FROM books WHERE hardcover_id = ?')
        .get(criteria.hardcoverId) as { id: number } | undefined;
      if (row) return Number(row.id);
    }
    if (criteria.openlibraryId) {
      const row = this.db
        .prepare('SELECT id FROM books WHERE openlibrary_id = ?')
        .get(criteria.openlibraryId) as { id: number } | undefined;
      if (row) return Number(row.id);
    }
    if (criteria.isbn13) {
      const row = this.db
        .prepare('SELECT id FROM books WHERE isbn13 = ?')
        .get(criteria.isbn13) as { id: number } | undefined;
      if (row) return Number(row.id);
    }
    if (criteria.isbn10) {
      const row = this.db
        .prepare('SELECT id FROM books WHERE isbn10 = ?')
        .get(criteria.isbn10) as { id: number } | undefined;
      if (row) return Number(row.id);
    }
    if (criteria.authorId && criteria.title) {
      const row = this.db
        .prepare('SELECT id FROM books WHERE author_id = ? AND title = ? COLLATE NOCASE')
        .get(criteria.authorId, criteria.title.trim()) as { id: number } | undefined;
      if (row) return Number(row.id);
    }
    return null;
  }

  public createOrUpdateBook(input: {
    authorName: string;
    title: string;
    subtitle?: string | null;
    seriesName?: string | null;
    seriesPosition?: string | null;
    description?: string | null;
    publishedYear?: number | null;
    publisher?: string | null;
    isbn10?: string | null;
    isbn13?: string | null;
    asin?: string | null;
    hardcoverId?: string | null;
    openlibraryId?: string | null;
    coverUrl?: string | null;
    genres?: string[];
    monitoredEbook?: boolean;
    monitoredAudiobook?: boolean;
    ebookStatus?: FormatStatus;
    audiobookStatus?: FormatStatus;
  }): number {
    const authorId = this.upsertAuthor({ name: input.authorName });
    const existingId = this.findBookMatch({
      hardcoverId: input.hardcoverId,
      openlibraryId: input.openlibraryId,
      isbn13: input.isbn13,
      isbn10: input.isbn10,
      authorId,
      title: input.title,
    });

    if (existingId) {
      const cur = this.getBookById(existingId)!;
      const nextMonEbook = input.monitoredEbook ?? cur.monitoredEbook;
      const nextMonAudio = input.monitoredAudiobook ?? cur.monitoredAudiobook;
      const nextEbookStatus =
        input.ebookStatus ??
        (cur.ebookStatus === 'unmonitored' && nextMonEbook ? 'missing' : cur.ebookStatus);
      const nextAudioStatus =
        input.audiobookStatus ??
        (cur.audiobookStatus === 'unmonitored' && nextMonAudio ? 'missing' : cur.audiobookStatus);

      this.db
        .prepare(
          `UPDATE books SET
             series_name = COALESCE(?, series_name),
             series_position = COALESCE(?, series_position),
             subtitle = COALESCE(?, subtitle),
             description = COALESCE(?, description),
             published_year = COALESCE(?, published_year),
             publisher = COALESCE(?, publisher),
             isbn10 = COALESCE(?, isbn10),
             isbn13 = COALESCE(?, isbn13),
             asin = COALESCE(?, asin),
             hardcover_id = COALESCE(?, hardcover_id),
             openlibrary_id = COALESCE(?, openlibrary_id),
             cover_url = COALESCE(?, cover_url),
             genres_json = ?,
             monitored_ebook = ?,
             monitored_audiobook = ?,
             ebook_status = ?,
             audiobook_status = ?,
             updated_at = datetime('now')
           WHERE id = ?`
        )
        .run(
          input.seriesName ?? null,
          input.seriesPosition ?? null,
          input.subtitle ?? null,
          input.description ?? null,
          input.publishedYear ?? null,
          input.publisher ?? null,
          input.isbn10 ?? null,
          input.isbn13 ?? null,
          input.asin ?? null,
          input.hardcoverId ?? null,
          input.openlibraryId ?? null,
          input.coverUrl ?? null,
          JSON.stringify(input.genres?.length ? input.genres : cur.genres),
          nextMonEbook ? 1 : 0,
          nextMonAudio ? 1 : 0,
          nextEbookStatus,
          nextAudioStatus,
          existingId
        );
      return existingId;
    }

    const monEbook = input.monitoredEbook ?? false;
    const monAudio = input.monitoredAudiobook ?? false;
    const ebookStatus = input.ebookStatus ?? (monEbook ? 'missing' : 'unmonitored');
    const audioStatus = input.audiobookStatus ?? (monAudio ? 'missing' : 'unmonitored');

    const result = this.db
      .prepare(
        `INSERT INTO books (
          author_id, series_name, series_position, title, subtitle, description,
          published_year, publisher, isbn10, isbn13, asin, hardcover_id, openlibrary_id,
          cover_url, genres_json, monitored_ebook, monitored_audiobook, ebook_status, audiobook_status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        authorId,
        input.seriesName ?? null,
        input.seriesPosition ?? null,
        input.title.trim(),
        input.subtitle ?? null,
        input.description ?? null,
        input.publishedYear ?? null,
        input.publisher ?? null,
        input.isbn10 ?? null,
        input.isbn13 ?? null,
        input.asin ?? null,
        input.hardcoverId ?? null,
        input.openlibraryId ?? null,
        input.coverUrl ?? null,
        JSON.stringify(input.genres ?? []),
        monEbook ? 1 : 0,
        monAudio ? 1 : 0,
        ebookStatus,
        audioStatus
      );

    return Number(result.lastInsertRowid);
  }

  public updateBookMonitoring(
    bookId: number,
    patch: {
      monitoredEbook?: boolean;
      monitoredAudiobook?: boolean;
      ebookStatus?: FormatStatus;
      audiobookStatus?: FormatStatus;
      seriesName?: string | null;
      seriesPosition?: string | null;
    }
  ): BookDTO | null {
    const cur = this.getBookById(bookId);
    if (!cur) return null;

    const monEbook = patch.monitoredEbook ?? cur.monitoredEbook;
    const monAudio = patch.monitoredAudiobook ?? cur.monitoredAudiobook;
    const hasEbookFile = cur.files.some((f) => f.mediaType === 'ebook' && f.fileStatus !== 'missing_on_disk');
    const hasAudioFile = cur.files.some((f) => f.mediaType === 'audiobook' && f.fileStatus !== 'missing_on_disk');

    let ebookStatus = patch.ebookStatus ?? cur.ebookStatus;
    if (patch.monitoredEbook !== undefined && patch.ebookStatus === undefined) {
      if (hasEbookFile) ebookStatus = 'available';
      else ebookStatus = monEbook ? 'missing' : 'unmonitored';
    }

    let audiobookStatus = patch.audiobookStatus ?? cur.audiobookStatus;
    if (patch.monitoredAudiobook !== undefined && patch.audiobookStatus === undefined) {
      if (hasAudioFile) audiobookStatus = 'available';
      else audiobookStatus = monAudio ? 'missing' : 'unmonitored';
    }

    this.db
      .prepare(
        `UPDATE books SET
           monitored_ebook = ?,
           monitored_audiobook = ?,
           ebook_status = ?,
           audiobook_status = ?,
           series_name = ?,
           series_position = ?,
           updated_at = datetime('now')
         WHERE id = ?`
      )
      .run(
        monEbook ? 1 : 0,
        monAudio ? 1 : 0,
        ebookStatus,
        audiobookStatus,
        patch.seriesName !== undefined ? patch.seriesName : cur.seriesName,
        patch.seriesPosition !== undefined ? patch.seriesPosition : cur.seriesPosition,
        bookId
      );

    return this.getBookById(bookId);
  }

  public deleteBook(bookId: number): boolean {
    const res = this.db.prepare('DELETE FROM books WHERE id = ?').run(bookId);
    return Number(res.changes) > 0;
  }

  public upsertBookFile(input: {
    bookId: number;
    mediaType: MediaType;
    rootPath: string;
    relativePath: string;
    format: string;
    fileCount: number;
    sizeBytes: number;
    convertedFrom?: string | null;
    absItemId?: string | null;
    fileStatus?: 'present' | 'missing_on_disk' | 'needs_conversion';
  }): void {
    const status = input.fileStatus ?? 'present';
    this.db
      .prepare(
        `INSERT INTO book_files (
          book_id, media_type, root_path, relative_path, format, file_count, size_bytes,
          converted_from, abs_item_id, file_status, last_verified_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
        ON CONFLICT(media_type, root_path, relative_path) DO UPDATE SET
          book_id = excluded.book_id,
          format = excluded.format,
          file_count = excluded.file_count,
          size_bytes = excluded.size_bytes,
          converted_from = COALESCE(excluded.converted_from, book_files.converted_from),
          abs_item_id = COALESCE(excluded.abs_item_id, book_files.abs_item_id),
          file_status = excluded.file_status,
          last_verified_at = datetime('now')`
      )
      .run(
        input.bookId,
        input.mediaType,
        input.rootPath,
        input.relativePath,
        input.format,
        input.fileCount,
        input.sizeBytes,
        input.convertedFrom ?? null,
        input.absItemId ?? null,
        status
      );

    const statusCol = input.mediaType === 'ebook' ? 'ebook_status' : 'audiobook_status';
    const monCol = input.mediaType === 'ebook' ? 'monitored_ebook' : 'monitored_audiobook';
    if (status !== 'missing_on_disk') {
      this.db
        .prepare(
          `UPDATE books SET ${statusCol} = 'available', ${monCol} = 1, updated_at = datetime('now') WHERE id = ?`
        )
        .run(input.bookId);
    }
  }

  public getFilesForBooks(bookIds: number[]): Map<number, BookFileDTO[]> {
    const map = new Map<number, BookFileDTO[]>();
    if (bookIds.length === 0) return map;

    const placeholders = bookIds.map(() => '?').join(',');
    const rows = this.db
      .prepare(
        `SELECT id, book_id, media_type, root_path, relative_path, format, file_count,
                size_bytes, converted_from, abs_item_id, file_status, last_verified_at
         FROM book_files WHERE book_id IN (${placeholders}) ORDER BY media_type, id`
      )
      .all(...bookIds) as Array<Record<string, unknown>>;

    for (const r of rows) {
      const bookId = Number(r.book_id);
      const list = map.get(bookId) ?? [];
      list.push({
        id: Number(r.id),
        bookId,
        mediaType: String(r.media_type) as MediaType,
        rootPath: String(r.root_path),
        relativePath: String(r.relative_path),
        format: String(r.format),
        fileCount: Number(r.file_count),
        sizeBytes: Number(r.size_bytes),
        convertedFrom: r.converted_from == null ? null : String(r.converted_from),
        absItemId: r.abs_item_id == null ? null : String(r.abs_item_id),
        fileStatus: String(r.file_status) as BookFileDTO['fileStatus'],
        lastVerifiedAt: r.last_verified_at == null ? null : String(r.last_verified_at),
      });
      map.set(bookId, list);
    }
    return map;
  }

  private mapBookRow(r: Record<string, unknown>, files: BookFileDTO[]): BookDTO {
    return {
      id: Number(r.id),
      authorId: Number(r.author_id),
      authorName: String(r.author_name),
      seriesName: r.series_name == null ? null : String(r.series_name),
      seriesPosition: r.series_position == null ? null : String(r.series_position),
      title: String(r.title),
      subtitle: r.subtitle == null ? null : String(r.subtitle),
      description: r.description == null ? null : String(r.description),
      publishedYear: r.published_year == null ? null : Number(r.published_year),
      publisher: r.publisher == null ? null : String(r.publisher),
      isbn10: r.isbn10 == null ? null : String(r.isbn10),
      isbn13: r.isbn13 == null ? null : String(r.isbn13),
      asin: r.asin == null ? null : String(r.asin),
      hardcoverId: r.hardcover_id == null ? null : String(r.hardcover_id),
      openlibraryId: r.openlibrary_id == null ? null : String(r.openlibrary_id),
      coverUrl: r.cover_url == null ? null : String(r.cover_url),
      genres: r.genres_json ? JSON.parse(String(r.genres_json)) : [],
      monitoredEbook: Number(r.monitored_ebook) === 1,
      monitoredAudiobook: Number(r.monitored_audiobook) === 1,
      ebookStatus: String(r.ebook_status) as FormatStatus,
      audiobookStatus: String(r.audiobook_status) as FormatStatus,
      files,
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    };
  }

  public getBookById(bookId: number): BookDTO | null {
    const row = this.db
      .prepare(
        `SELECT b.*, a.name AS author_name
         FROM books b JOIN authors a ON a.id = b.author_id
         WHERE b.id = ?`
      )
      .get(bookId) as Record<string, unknown> | undefined;
    if (!row) return null;
    const files = this.getFilesForBooks([bookId]).get(bookId) ?? [];
    return this.mapBookRow(row, files);
  }

  public listBooks(filters?: {
    search?: string;
    mediaType?: MediaType;
    status?: FormatStatus;
    authorId?: number;
  }): BookDTO[] {
    const clauses: string[] = [];
    const params: Array<string | number> = [];

    if (filters?.search?.trim()) {
      const q = `%${filters.search.trim()}%`;
      clauses.push('(b.title LIKE ? OR a.name LIKE ? OR b.series_name LIKE ? OR b.isbn13 LIKE ?)');
      params.push(q, q, q, q);
    }
    if (filters?.authorId) {
      clauses.push('b.author_id = ?');
      params.push(filters.authorId);
    }
    if (filters?.mediaType && filters?.status) {
      const col = filters.mediaType === 'ebook' ? 'b.ebook_status' : 'b.audiobook_status';
      clauses.push(`${col} = ?`);
      params.push(filters.status);
    } else if (filters?.status) {
      clauses.push('(b.ebook_status = ? OR b.audiobook_status = ?)');
      params.push(filters.status, filters.status);
    }

    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const rows = this.db
      .prepare(
        `SELECT b.*, a.name AS author_name
         FROM books b JOIN authors a ON a.id = b.author_id
         ${where}
         ORDER BY a.sort_name COLLATE NOCASE ASC, b.series_name COLLATE NOCASE ASC, CAST(COALESCE(b.series_position, '9999') AS REAL) ASC, b.title COLLATE NOCASE ASC`
      )
      .all(...params) as Array<Record<string, unknown>>;

    const ids = rows.map((r) => Number(r.id));
    const filesMap = this.getFilesForBooks(ids);
    return rows.map((r) => this.mapBookRow(r, filesMap.get(Number(r.id)) ?? []));
  }

  public createDownload(input: {
    bookId: number | null;
    mediaType: MediaType;
    indexerName?: string | null;
    releaseTitle: string;
    downloadUrl?: string | null;
    infoHash?: string | null;
    qbitHash?: string | null;
    qbitCategory?: string | null;
    status?: DownloadDTO['status'];
  }): number {
    const res = this.db
      .prepare(
        `INSERT INTO downloads (
          book_id, media_type, indexer_name, release_title, download_url, info_hash,
          qbit_hash, qbit_category, status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        input.bookId,
        input.mediaType,
        input.indexerName ?? null,
        input.releaseTitle,
        input.downloadUrl ?? null,
        input.infoHash ?? null,
        input.qbitHash ?? null,
        input.qbitCategory ?? null,
        input.status ?? 'queued'
      );

    if (input.bookId) {
      const statusCol = input.mediaType === 'ebook' ? 'ebook_status' : 'audiobook_status';
      this.db
        .prepare(`UPDATE books SET ${statusCol} = 'queued', updated_at = datetime('now') WHERE id = ?`)
        .run(input.bookId);
    }

    return Number(res.lastInsertRowid);
  }

  public updateDownload(
    id: number,
    patch: Partial<{
      qbitHash: string | null;
      status: DownloadDTO['status'];
      progress: number;
      sourcePath: string | null;
      destPath: string | null;
      errorMessage: string | null;
    }>
  ): void {
    const sets: string[] = ["updated_at = datetime('now')"];
    const params: Array<string | number | null> = [];

    if (patch.qbitHash !== undefined) {
      sets.push('qbit_hash = ?');
      params.push(patch.qbitHash);
    }
    if (patch.status !== undefined) {
      sets.push('status = ?');
      params.push(patch.status);
    }
    if (patch.progress !== undefined) {
      sets.push('progress = ?');
      params.push(patch.progress);
    }
    if (patch.sourcePath !== undefined) {
      sets.push('source_path = ?');
      params.push(patch.sourcePath);
    }
    if (patch.destPath !== undefined) {
      sets.push('dest_path = ?');
      params.push(patch.destPath);
    }
    if (patch.errorMessage !== undefined) {
      sets.push('error_message = ?');
      params.push(patch.errorMessage);
    }

    params.push(id);
    this.db.prepare(`UPDATE downloads SET ${sets.join(', ')} WHERE id = ?`).run(...params);
  }

  public listDownloads(activeOnly = false): DownloadDTO[] {
    const where = activeOnly
      ? "WHERE d.status NOT IN ('imported', 'failed')"
      : '';
    const rows = this.db
      .prepare(
        `SELECT d.*, b.title AS book_title, a.name AS author_name
         FROM downloads d
         LEFT JOIN books b ON b.id = d.book_id
         LEFT JOIN authors a ON a.id = b.author_id
         ${where}
         ORDER BY d.id DESC
         LIMIT 200`
      )
      .all() as Array<Record<string, unknown>>;

    return rows.map((r) => ({
      id: Number(r.id),
      bookId: r.book_id == null ? null : Number(r.book_id),
      bookTitle: r.book_title == null ? null : String(r.book_title),
      authorName: r.author_name == null ? null : String(r.author_name),
      mediaType: String(r.media_type) as MediaType,
      indexerName: r.indexer_name == null ? null : String(r.indexer_name),
      releaseTitle: String(r.release_title),
      downloadUrl: r.download_url == null ? null : String(r.download_url),
      infoHash: r.info_hash == null ? null : String(r.info_hash),
      qbitHash: r.qbit_hash == null ? null : String(r.qbit_hash),
      qbitCategory: r.qbit_category == null ? null : String(r.qbit_category),
      status: String(r.status) as DownloadDTO['status'],
      progress: Number(r.progress),
      sourcePath: r.source_path == null ? null : String(r.source_path),
      destPath: r.dest_path == null ? null : String(r.dest_path),
      errorMessage: r.error_message == null ? null : String(r.error_message),
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    }));
  }

  public getDownloadById(id: number): DownloadDTO | null {
    const row = this.db
      .prepare(
        `SELECT d.*, b.title AS book_title, a.name AS author_name
         FROM downloads d
         LEFT JOIN books b ON b.id = d.book_id
         LEFT JOIN authors a ON a.id = b.author_id
         WHERE d.id = ?`
      )
      .get(id) as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      id: Number(row.id),
      bookId: row.book_id == null ? null : Number(row.book_id),
      bookTitle: row.book_title == null ? null : String(row.book_title),
      authorName: row.author_name == null ? null : String(row.author_name),
      mediaType: String(row.media_type) as MediaType,
      indexerName: row.indexer_name == null ? null : String(row.indexer_name),
      releaseTitle: String(row.release_title),
      downloadUrl: row.download_url == null ? null : String(row.download_url),
      infoHash: row.info_hash == null ? null : String(row.info_hash),
      qbitHash: row.qbit_hash == null ? null : String(row.qbit_hash),
      qbitCategory: row.qbit_category == null ? null : String(row.qbit_category),
      status: String(row.status) as DownloadDTO['status'],
      progress: Number(row.progress),
      sourcePath: row.source_path == null ? null : String(row.source_path),
      destPath: row.dest_path == null ? null : String(row.dest_path),
      errorMessage: row.error_message == null ? null : String(row.error_message),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  public upsertUnmatchedItem(input: {
    mediaType: MediaType;
    rootPath: string;
    folderPath: string;
    detectedTitle?: string | null;
    detectedAuthor?: string | null;
    detectedIsbn?: string | null;
    detectedSeries?: string | null;
    detectedFormat?: string | null;
    fileCount: number;
    sizeBytes: number;
    candidates?: unknown[];
  }): void {
    this.db
      .prepare(
        `INSERT INTO unmatched_items (
          media_type, root_path, folder_path, detected_title, detected_author,
          detected_isbn, detected_series, detected_format, file_count, size_bytes, candidates_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(media_type, folder_path) DO UPDATE SET
          detected_title = excluded.detected_title,
          detected_author = excluded.detected_author,
          detected_isbn = excluded.detected_isbn,
          detected_series = excluded.detected_series,
          detected_format = excluded.detected_format,
          file_count = excluded.file_count,
          size_bytes = excluded.size_bytes,
          candidates_json = excluded.candidates_json`
      )
      .run(
        input.mediaType,
        input.rootPath,
        input.folderPath,
        input.detectedTitle ?? null,
        input.detectedAuthor ?? null,
        input.detectedIsbn ?? null,
        input.detectedSeries ?? null,
        input.detectedFormat ?? null,
        input.fileCount,
        input.sizeBytes,
        JSON.stringify(input.candidates ?? [])
      );
  }

  public listUnmatchedItems(status: 'pending' | 'matched' | 'ignored' | 'all' = 'pending'): UnmatchedItemDTO[] {
    const where = status === 'all' ? '' : 'WHERE status = ?';
    const rows = (
      status === 'all'
        ? this.db.prepare(`SELECT * FROM unmatched_items ${where} ORDER BY id DESC`).all()
        : this.db.prepare(`SELECT * FROM unmatched_items ${where} ORDER BY id DESC`).all(status)
    ) as Array<Record<string, unknown>>;

    return rows.map((r) => ({
      id: Number(r.id),
      mediaType: String(r.media_type) as MediaType,
      rootPath: String(r.root_path),
      folderPath: String(r.folder_path),
      detectedTitle: r.detected_title == null ? null : String(r.detected_title),
      detectedAuthor: r.detected_author == null ? null : String(r.detected_author),
      detectedIsbn: r.detected_isbn == null ? null : String(r.detected_isbn),
      detectedSeries: r.detected_series == null ? null : String(r.detected_series),
      detectedFormat: r.detected_format == null ? null : String(r.detected_format),
      fileCount: Number(r.file_count),
      sizeBytes: Number(r.size_bytes),
      candidates: r.candidates_json ? JSON.parse(String(r.candidates_json)) : [],
      status: String(r.status) as UnmatchedItemDTO['status'],
      createdAt: String(r.created_at),
    }));
  }

  public updateUnmatchedStatus(id: number, status: 'pending' | 'matched' | 'ignored'): void {
    this.db.prepare('UPDATE unmatched_items SET status = ? WHERE id = ?').run(status, id);
  }

  public getStats(): LibraryStatsDTO {
    const row = this.db
      .prepare(
        `SELECT
          (SELECT COUNT(*) FROM books) AS total_books,
          (SELECT COUNT(*) FROM authors) AS total_authors,
          (SELECT COUNT(*) FROM books WHERE ebook_status = 'available') AS ebooks_available,
          (SELECT COUNT(*) FROM books WHERE ebook_status = 'missing') AS ebooks_missing,
          (SELECT COUNT(*) FROM books WHERE ebook_status = 'converting') AS ebooks_converting,
          (SELECT COUNT(*) FROM books WHERE audiobook_status = 'available') AS audiobooks_available,
          (SELECT COUNT(*) FROM books WHERE audiobook_status = 'missing') AS audiobooks_missing,
          (SELECT COUNT(*) FROM downloads WHERE status NOT IN ('imported', 'failed')) AS active_downloads,
          (SELECT COUNT(*) FROM unmatched_items WHERE status = 'pending') AS unmatched_pending`
      )
      .get() as Record<string, unknown>;

    return {
      totalBooks: Number(row.total_books),
      totalAuthors: Number(row.total_authors),
      ebooksAvailable: Number(row.ebooks_available),
      ebooksMissing: Number(row.ebooks_missing),
      ebooksConverting: Number(row.ebooks_converting),
      audiobooksAvailable: Number(row.audiobooks_available),
      audiobooksMissing: Number(row.audiobooks_missing),
      activeDownloads: Number(row.active_downloads),
      unmatchedPending: Number(row.unmatched_pending),
    };
  }
}
