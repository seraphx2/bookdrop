import type { SettingsService } from '../services/settingsService.js';

export interface AbsLibrarySummary {
  id: string;
  name: string;
  mediaType: string;
  folders: Array<{ id: string; fullPath: string }>;
}

export interface AbsLibraryItemSummary {
  id: string;
  path: string;
  relPath: string;
  title: string;
  authorName: string | null;
  isbn: string | null;
  isMissing: boolean;
}

export class AbsClient {
  constructor(private readonly settings: SettingsService) {}

  private normalizeBaseUrl(url: string): string {
    return url.trim().replace(/\/+$/, '');
  }

  public async testConnection(
    urlOverride?: string,
    apiKeyOverride?: string
  ): Promise<{ ok: boolean; message: string; libraries?: AbsLibrarySummary[] }> {
    const cfg = this.settings.get();
    const baseUrl = this.normalizeBaseUrl(urlOverride ?? cfg.absUrl);
    const apiKey = (apiKeyOverride ?? cfg.absApiKey).trim();

    if (!baseUrl || !apiKey) {
      return { ok: false, message: 'Audiobookshelf URL and API key are required.' };
    }

    try {
      const libraries = await this.listLibraries(baseUrl, apiKey);
      return {
        ok: true,
        message: `Connected to Audiobookshelf (${libraries.length} librar${libraries.length === 1 ? 'y' : 'ies'})`,
        libraries,
      };
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : String(err) };
    }
  }

  public async listLibraries(urlOverride?: string, apiKeyOverride?: string): Promise<AbsLibrarySummary[]> {
    const cfg = this.settings.get();
    const baseUrl = this.normalizeBaseUrl(urlOverride ?? cfg.absUrl);
    const apiKey = (apiKeyOverride ?? cfg.absApiKey).trim();
    if (!baseUrl || !apiKey) return [];

    const res = await fetch(`${baseUrl}/api/libraries`, {
      headers: { Authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(10_000),
    });

    if (!res.ok) {
      throw new Error(`Audiobookshelf HTTP ${res.status}: ${res.statusText}`);
    }

    const payload = (await res.json()) as {
      libraries?: Array<{
        id: string;
        name: string;
        mediaType?: string;
        folders?: Array<{ id: string; fullPath: string }>;
      }>;
    };

    return (payload.libraries ?? []).map((lib) => ({
      id: lib.id,
      name: lib.name,
      mediaType: lib.mediaType ?? 'book',
      folders: lib.folders ?? [],
    }));
  }

  public async scanLibrary(libraryId: string): Promise<boolean> {
    const cfg = this.settings.get();
    const baseUrl = this.normalizeBaseUrl(cfg.absUrl);
    const apiKey = cfg.absApiKey.trim();
    if (!baseUrl || !apiKey || !libraryId.trim()) return false;

    const res = await fetch(`${baseUrl}/api/libraries/${encodeURIComponent(libraryId)}/scan`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(15_000),
    });

    if (!res.ok) {
      throw new Error(`ABS scan failed for library ${libraryId}: HTTP ${res.status}`);
    }
    return true;
  }

  public async listLibraryItems(libraryId: string): Promise<AbsLibraryItemSummary[]> {
    const cfg = this.settings.get();
    const baseUrl = this.normalizeBaseUrl(cfg.absUrl);
    const apiKey = cfg.absApiKey.trim();
    if (!baseUrl || !apiKey || !libraryId.trim()) return [];

    const res = await fetch(
      `${baseUrl}/api/libraries/${encodeURIComponent(libraryId)}/items?limit=1000`,
      {
        headers: { Authorization: `Bearer ${apiKey}` },
        signal: AbortSignal.timeout(20_000),
      }
    );

    if (!res.ok) {
      throw new Error(`ABS list items failed: HTTP ${res.status}`);
    }

    const payload = (await res.json()) as {
      results?: Array<{
        id: string;
        path?: string;
        relPath?: string;
        isMissing?: boolean;
        media?: {
          metadata?: {
            title?: string;
            authorName?: string;
            isbn?: string;
          };
        };
      }>;
    };

    return (payload.results ?? []).map((item) => ({
      id: item.id,
      path: item.path ?? '',
      relPath: item.relPath ?? '',
      title: item.media?.metadata?.title ?? '',
      authorName: item.media?.metadata?.authorName ?? null,
      isbn: item.media?.metadata?.isbn ?? null,
      isMissing: Boolean(item.isMissing),
    }));
  }
}
