import type { MetadataSearchResult } from '@bookdrop/shared';
import { HardcoverProvider } from './hardcoverProvider.js';
import { OpenLibraryProvider } from './openLibraryProvider.js';
import type { SettingsService } from '../services/settingsService.js';

export class MetadataService {
  private readonly hardcover = new HardcoverProvider();
  private readonly openLibrary = new OpenLibraryProvider();

  constructor(private readonly settings: SettingsService) {}

  public async testHardcover(tokenOverride?: string): Promise<{ ok: boolean; message: string }> {
    const token = tokenOverride ?? this.settings.get().hardcoverApiToken;
    return this.hardcover.testConnection(token);
  }

  public async searchBooks(
    query: string,
    options?: { provider?: 'auto' | 'hardcover' | 'openlibrary'; limit?: number }
  ): Promise<{ results: MetadataSearchResult[]; providerUsed: string; warning?: string }> {
    const provider = options?.provider ?? 'auto';
    const limit = options?.limit ?? 15;
    const token = this.settings.get().hardcoverApiToken;

    if (provider === 'hardcover') {
      if (!token) {
        return {
          results: [],
          providerUsed: 'hardcover',
          warning: 'Hardcover API token is not configured in Settings.',
        };
      }
      const results = await this.hardcover.search(query, token, limit);
      return { results, providerUsed: 'hardcover' };
    }

    if (provider === 'openlibrary') {
      const results = await this.openLibrary.search(query, limit);
      return { results, providerUsed: 'openlibrary' };
    }

    // Auto: Hardcover primary -> Open Library fallback
    if (token) {
      try {
        const hcResults = await this.hardcover.search(query, token, limit);
        if (hcResults.length > 0) {
          return { results: hcResults, providerUsed: 'hardcover' };
        }
      } catch (err) {
        const olResults = await this.openLibrary.search(query, limit);
        return {
          results: olResults,
          providerUsed: 'openlibrary',
          warning: `Hardcover search failed (${err instanceof Error ? err.message : String(err)}); fell back to Open Library.`,
        };
      }
    }

    const olResults = await this.openLibrary.search(query, limit);
    return {
      results: olResults,
      providerUsed: 'openlibrary',
      warning: token ? undefined : 'Hardcover API token not set; using Open Library fallback.',
    };
  }
}
