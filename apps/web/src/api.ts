import type {
  ActivityLogDTO,
  AuthorDTO,
  BookDTO,
  BookdropSettings,
  DownloadDTO,
  HealthDTO,
  LibraryStatsDTO,
  MediaType,
  MetadataSearchResult,
  MigrationExecuteResultDTO,
  MigrationPlanDTO,
  PartialBookdropSettings,
  QbitMatchDTO,
  ReleaseSearchResult,
  UnmatchedItemDTO,
} from '@bookdrop/shared';

async function apiRequest<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  if (!res.ok) {
    throw new Error(data?.error || data?.message || `HTTP ${res.status}: ${res.statusText}`);
  }
  return data as T;
}

export const api = {
  getHealth: () => apiRequest<HealthDTO>('/api/health'),
  getStats: () => apiRequest<LibraryStatsDTO>('/api/stats'),
  getActivity: (limit = 100) => apiRequest<ActivityLogDTO[]>(`/api/activity?limit=${limit}`),

  getSettings: () => apiRequest<BookdropSettings>('/api/settings'),
  updateSettings: (patch: PartialBookdropSettings) =>
    apiRequest<BookdropSettings>('/api/settings', {
      method: 'PUT',
      body: JSON.stringify(patch),
    }),
  testService: (service: string, body: Record<string, unknown> = {}) =>
    apiRequest<{
      ok: boolean;
      message: string;
      indexers?: Array<{ id: number; name: string }>;
      libraries?: Array<{ id: string; name: string; mediaType: string }>;
    }>(
      `/api/settings/test/${service}`,
      { method: 'POST', body: JSON.stringify(body) }
    ),

  searchMetadata: (q: string, provider: 'auto' | 'hardcover' | 'openlibrary' = 'auto') =>
    apiRequest<{ results: MetadataSearchResult[]; providerUsed: string; warning?: string }>(
      `/api/metadata/search?q=${encodeURIComponent(q)}&provider=${provider}`
    ),

  listAuthors: () => apiRequest<AuthorDTO[]>('/api/authors'),
  listBooks: (params?: { search?: string; mediaType?: MediaType; status?: string }) => {
    const qs = new URLSearchParams();
    if (params?.search) qs.set('search', params.search);
    if (params?.mediaType) qs.set('mediaType', params.mediaType);
    if (params?.status) qs.set('status', params.status);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiRequest<BookDTO[]>(`/api/books${suffix}`);
  },
  getBook: (id: number) => apiRequest<BookDTO>(`/api/books/${id}`),
  addBook: (payload: Record<string, unknown>) =>
    apiRequest<BookDTO>('/api/books', { method: 'POST', body: JSON.stringify(payload) }),
  updateBook: (id: number, patch: Record<string, unknown>) =>
    apiRequest<BookDTO>(`/api/books/${id}`, { method: 'PATCH', body: JSON.stringify(patch) }),
  deleteBook: (id: number) =>
    apiRequest<{ ok: boolean }>(`/api/books/${id}`, { method: 'DELETE' }),

  scanLibrary: (mediaType: 'all' | 'ebook' | 'audiobook' = 'all', enrichOnline = false) =>
    apiRequest<{
      mediaType: string;
      scannedFolders: number;
      importedOrUpdated: number;
      unmatchedQueued: number;
      looseFilesFlagged: number;
      errors: string[];
    }>('/api/library/scan', {
      method: 'POST',
      body: JSON.stringify({ mediaType, enrichOnline }),
    }),
  verifyLibrary: () =>
    apiRequest<{ checked: number; present: number; missing: number }>('/api/library/verify', {
      method: 'POST',
      body: JSON.stringify({}),
    }),
  enrichBook: (id: number, provider: 'auto' | 'hardcover' | 'openlibrary' = 'auto') =>
    apiRequest<{ matched: boolean; providerUsed: string; book: BookDTO }>(`/api/books/${id}/enrich`, {
      method: 'POST',
      body: JSON.stringify({ provider }),
    }),
  applyBookMetadata: (id: number, patch: Record<string, unknown>) =>
    apiRequest<BookDTO>(`/api/books/${id}/apply-metadata`, {
      method: 'POST',
      body: JSON.stringify(patch),
    }),
  getQbitMatches: (
    bookId: number,
    params?: { mediaType?: MediaType; q?: string; allCategories?: boolean; showAll?: boolean }
  ) => {
    const qs = new URLSearchParams();
    if (params?.mediaType) qs.set('mediaType', params.mediaType);
    if (params?.q) qs.set('q', params.q);
    if (params?.allCategories !== undefined) qs.set('allCategories', String(params.allCategories));
    if (params?.showAll) qs.set('showAll', 'true');
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiRequest<{ totalInQbit: number; matches: QbitMatchDTO[] }>(
      `/api/books/${bookId}/qbit-matches${suffix}`
    );
  },
  importFromQbit: (bookId: number, body: { hash: string; mediaType: MediaType }) =>
    apiRequest<{ ok: boolean; downloadId: number; destDir: string; book: BookDTO }>(
      `/api/books/${bookId}/import-from-qbit`,
      { method: 'POST', body: JSON.stringify(body) }
    ),
  startBulkEnrich: (onlyUnlinked = true) =>
    apiRequest<{
      running: boolean;
      total: number;
      processed: number;
      matched: number;
      failed: number;
      currentTitle: string | null;
      lastError: string | null;
    }>('/api/library/enrich', {
      method: 'POST',
      body: JSON.stringify({ onlyUnlinked }),
    }),
  getEnrichStatus: () =>
    apiRequest<{
      running: boolean;
      total: number;
      processed: number;
      matched: number;
      failed: number;
      currentTitle: string | null;
      lastError: string | null;
    }>('/api/library/enrich/status'),

  listUnmatched: (status: 'pending' | 'matched' | 'ignored' | 'all' = 'pending') =>
    apiRequest<UnmatchedItemDTO[]>(`/api/unmatched?status=${status}`),
  linkUnmatched: (id: number, payload: Record<string, unknown>) =>
    apiRequest<BookDTO>(`/api/unmatched/${id}/link`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  ignoreUnmatched: (id: number) =>
    apiRequest<{ ok: boolean }>(`/api/unmatched/${id}/ignore`, {
      method: 'POST',
      body: JSON.stringify({}),
    }),

  searchReleases: (params: {
    bookId?: number;
    mediaType: MediaType;
    query?: string;
    bypassCache?: boolean;
  }) => {
    const qs = new URLSearchParams();
    qs.set('mediaType', params.mediaType);
    if (params.bookId) qs.set('bookId', String(params.bookId));
    if (params.query) qs.set('query', params.query);
    if (params.bypassCache) qs.set('bypassCache', 'true');
    return apiRequest<{ query: string; mediaType: MediaType; releases: ReleaseSearchResult[] }>(
      `/api/releases/search?${qs.toString()}`
    );
  },
  grabRelease: (payload: {
    bookId?: number | null;
    mediaType: MediaType;
    releaseTitle: string;
    indexerName?: string | null;
    downloadUrl?: string | null;
    magnetUrl?: string | null;
    infoHash?: string | null;
  }) =>
    apiRequest<DownloadDTO>('/api/releases/grab', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  listDownloads: (activeOnly = false) =>
    apiRequest<DownloadDTO[]>(`/api/downloads?active=${activeOnly}`),
  pollDownloads: () =>
    apiRequest<{ checked: number; imported: number }>('/api/downloads/poll', {
      method: 'POST',
      body: JSON.stringify({}),
    }),
  retryDownload: (id: number) =>
    apiRequest<{ ok: boolean; destDir: string }>(`/api/downloads/${id}/retry`, {
      method: 'POST',
      body: JSON.stringify({}),
    }),

  getMigrationPlan: () => apiRequest<MigrationPlanDTO>('/api/migration/plan'),
  executeMigration: (actionIds: string[], triggerAbsScan = true) =>
    apiRequest<MigrationExecuteResultDTO>('/api/migration/execute', {
      method: 'POST',
      body: JSON.stringify({ actionIds, triggerAbsScan }),
    }),

  triggerAbsScan: (libraryId?: string) =>
    apiRequest<{ ok: boolean; scanned: string[] }>('/api/abs/scan', {
      method: 'POST',
      body: JSON.stringify(libraryId ? { libraryId } : {}),
    }),
};

export function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const exp = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const val = bytes / Math.pow(1024, exp);
  return `${val >= 10 ? val.toFixed(1) : val.toFixed(2)} ${units[exp]}`;
}
