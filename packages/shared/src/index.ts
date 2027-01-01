import { z } from 'zod';

export const MediaTypeSchema = z.enum(['ebook', 'audiobook']);
export type MediaType = z.infer<typeof MediaTypeSchema>;

export const FormatStatusSchema = z.enum([
  'unmonitored',
  'missing',
  'searching',
  'queued',
  'downloading',
  'converting',
  'importing',
  'available',
  'failed',
]);
export type FormatStatus = z.infer<typeof FormatStatusSchema>;

export const FileStatusSchema = z.enum(['present', 'missing_on_disk', 'needs_conversion']);
export type FileStatus = z.infer<typeof FileStatusSchema>;

export const DownloadStatusSchema = z.enum([
  'queued',
  'downloading',
  'completed',
  'converting',
  'importing',
  'imported',
  'failed',
]);
export type DownloadStatus = z.infer<typeof DownloadStatusSchema>;

export const ConversionModeSchema = z.enum([
  'always_normalize',
  'non_epub_only',
  'disabled',
]);
export type ConversionMode = z.infer<typeof ConversionModeSchema>;

export const RemotePathMappingSchema = z.object({
  remotePrefix: z.string().min(1),
  localPrefix: z.string().min(1),
});
export type RemotePathMapping = z.infer<typeof RemotePathMappingSchema>;

export const BookdropSettingsSchema = z.object({
  // Library & download roots
  ebooksDir: z.string().default(''),
  audiobooksDir: z.string().default(''),
  downloadsDir: z.string().default(''),
  remotePathMappings: z.array(RemotePathMappingSchema).default([]),

  // Metadata providers
  hardcoverApiToken: z.string().default(''),

  // Prowlarr (MyAnonaMouse & other indexers)
  prowlarrUrl: z.string().default(''),
  prowlarrApiKey: z.string().default(''),
  prowlarrIndexerIds: z.array(z.number().int()).default([]),
  prowlarrEbookCategories: z.array(z.number().int()).default([7020]),
  prowlarrAudiobookCategories: z.array(z.number().int()).default([3030]),
  preferFreeleech: z.boolean().default(true),
  excludeVip: z.boolean().default(false),

  // qBittorrent
  qbitUrl: z.string().default(''),
  qbitUsername: z.string().default(''),
  qbitPassword: z.string().default(''),
  qbitEbookCategory: z.string().default('bookdrop-ebooks'),
  qbitAudiobookCategory: z.string().default('bookdrop-audiobooks'),

  // Audiobookshelf
  absUrl: z.string().default(''),
  absApiKey: z.string().default(''),
  absEbookLibraryId: z.string().default(''),
  absAudiobookLibraryId: z.string().default(''),
  absAutoScan: z.boolean().default(true),
  writeAbsMetadata: z.boolean().default(true),

  // Ebook conversion & naming
  conversionMode: ConversionModeSchema.default('always_normalize'),
  keepOriginalEpubBackup: z.boolean().default(true),
  ebookConvertPath: z.string().default(''),
  ebookFolderTemplate: z.string().default('{Author}/{Title} ({Year})'),
  ebookFileTemplate: z.string().default('{Author} - {Title} ({Year})'),
  audiobookFolderTemplate: z.string().default('{Author}/{Title} ({Year})'),
  audiobookFileTemplate: z.string().default('{Author} - {Title} ({Year})'),
  audiobookMultiFileTemplate: z.string().default('{Author} - {Title} ({Year}) - Part {Part}'),
  pollIntervalSeconds: z.number().int().min(5).max(300).default(20),

  // Built-in OPDS 1.2 feed (for KOReader / PocketBook)
  opdsEnabled: z.boolean().default(true),
  opdsUsername: z.string().default(''),
  opdsPassword: z.string().default(''),
});
export type BookdropSettings = z.infer<typeof BookdropSettingsSchema>;

export const PartialSettingsSchema = BookdropSettingsSchema.partial();
export type PartialBookdropSettings = z.infer<typeof PartialSettingsSchema>;

export interface MetadataSearchResult {
  provider: 'hardcover' | 'openlibrary';
  externalId: string;
  title: string;
  subtitle?: string | null;
  authors: string[];
  seriesName?: string | null;
  seriesPosition?: string | null;
  publishedYear?: number | null;
  isbn10?: string | null;
  isbn13?: string | null;
  asin?: string | null;
  description?: string | null;
  coverUrl?: string | null;
  genres?: string[];
  publisher?: string | null;
  rating?: number | null;
}

export interface BookFileDTO {
  id: number;
  bookId: number;
  mediaType: MediaType;
  rootPath: string;
  relativePath: string;
  format: string;
  fileCount: number;
  sizeBytes: number;
  convertedFrom: string | null;
  absItemId: string | null;
  fileStatus: FileStatus;
  lastVerifiedAt: string | null;
}

export interface BookDTO {
  id: number;
  authorId: number;
  authorName: string;
  seriesName: string | null;
  seriesPosition: string | null;
  title: string;
  subtitle: string | null;
  description: string | null;
  publishedYear: number | null;
  publisher: string | null;
  isbn10: string | null;
  isbn13: string | null;
  asin: string | null;
  hardcoverId: string | null;
  openlibraryId: string | null;
  coverUrl: string | null;
  genres: string[];
  monitoredEbook: boolean;
  monitoredAudiobook: boolean;
  ebookStatus: FormatStatus;
  audiobookStatus: FormatStatus;
  files: BookFileDTO[];
  createdAt: string;
  updatedAt: string;
}

export interface AuthorDTO {
  id: number;
  name: string;
  sortName: string;
  hardcoverId: string | null;
  openlibraryId: string | null;
  imageUrl: string | null;
  monitored: boolean;
  bookCount: number;
}

export interface DownloadDTO {
  id: number;
  bookId: number | null;
  bookTitle: string | null;
  authorName: string | null;
  mediaType: MediaType;
  indexerName: string | null;
  releaseTitle: string;
  downloadUrl: string | null;
  infoHash: string | null;
  qbitHash: string | null;
  qbitCategory: string | null;
  status: DownloadStatus;
  progress: number;
  sourcePath: string | null;
  destPath: string | null;
  errorMessage: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ReleaseSearchResult {
  guid: string;
  title: string;
  indexer: string;
  indexerId: number;
  size: number;
  seeders: number;
  leechers: number;
  downloadUrl: string | null;
  magnetUrl: string | null;
  infoHash: string | null;
  infoUrl: string | null;
  publishDate: string | null;
  categories: number[];
  indexerFlags: string[];
  isFreeleech: boolean;
  isVip: boolean;
  detectedFormat: string | null;
  language: string | null;
  parsedAuthor: string | null;
  authorMatches: boolean;
  score: number;
  scoreReasons: string[];
}

export interface QbitMatchDTO {
  hash: string;
  name: string;
  category: string;
  state: string;
  progress: number;
  isCompleted: boolean;
  size: number;
  contentPath: string;
  mappedPath: string;
  addedOn: number;
  previouslyGrabbed: boolean;
  score: number;
  matchReasons: string[];
}

export interface UnmatchedItemDTO {
  id: number;
  mediaType: MediaType;
  rootPath: string;
  folderPath: string;
  detectedTitle: string | null;
  detectedAuthor: string | null;
  detectedIsbn: string | null;
  detectedSeries: string | null;
  detectedFormat: string | null;
  fileCount: number;
  sizeBytes: number;
  candidates: MetadataSearchResult[];
  status: 'pending' | 'matched' | 'ignored';
  createdAt: string;
}

export interface ActivityLogDTO {
  id: number;
  level: 'info' | 'warn' | 'error';
  eventType: string;
  bookId: number | null;
  downloadId: number | null;
  message: string;
  details: Record<string, unknown> | null;
  createdAt: string;
}

export type MigrationActionCategory = 'organize' | 'calibre';

export type MigrationActionKind =
  | 'strip_calibre_id'
  | 'rename_folder'
  | 'rename_file'
  | 'merge_author_case'
  | 'organize_loose_file'
  | 'cleanup_calibre_artifact'
  | 'convert_to_epub'
  | 'flag_stray_file';

export interface MigrationActionDTO {
  id: string;
  category: MigrationActionCategory;
  kind: MigrationActionKind;
  mediaType: MediaType;
  sourcePath: string;
  targetPath: string | null;
  description: string;
  safeByDefault: boolean;
  warning?: string;
}

export interface MigrationPlanDTO {
  generatedAt: string;
  ebooksDir: string;
  audiobooksDir: string;
  summary: {
    stripCalibreId: number;
    renameFolder: number;
    renameFile: number;
    mergeAuthorCase: number;
    organizeLooseFile: number;
    cleanupCalibreArtifact: number;
    convertToEpub: number;
    flagStrayFile: number;
  };
  actions: MigrationActionDTO[];
}

export interface MigrationExecuteResultDTO {
  executed: number;
  succeeded: number;
  failed: number;
  backupDir: string | null;
  absScanTriggered: boolean;
  results: Array<{
    actionId: string;
    ok: boolean;
    message: string;
  }>;
}

export interface LibraryStatsDTO {
  totalBooks: number;
  totalAuthors: number;
  ebooksAvailable: number;
  ebooksMissing: number;
  ebooksConverting: number;
  audiobooksAvailable: number;
  audiobooksMissing: number;
  activeDownloads: number;
  unmatchedPending: number;
}

export interface HealthDTO {
  status: 'ok';
  version: string;
  uptimeSeconds: number;
  ebookConvert: {
    available: boolean;
    path: string | null;
    version: string | null;
  };
  database: {
    path: string;
    ok: boolean;
  };
}
