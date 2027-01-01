import type { MediaType, ReleaseSearchResult } from '@bookdrop/shared';
import type { SettingsService } from '../services/settingsService.js';

interface CacheEntry {
  expiresAt: number;
  results: ReleaseSearchResult[];
}

interface RawProwlarrRelease {
  guid?: string;
  title?: string;
  indexer?: string;
  indexerId?: number;
  size?: number;
  seeders?: number;
  leechers?: number;
  downloadUrl?: string;
  magnetUrl?: string;
  infoHash?: string;
  infoUrl?: string;
  publishDate?: string;
  categories?: Array<{ id?: number } | number>;
  indexerFlags?: string[];
}

export function parseMamTitleMeta(title: string): {
  parsedAuthor: string | null;
  language: string | null;
} {
  // Prowlarr formats MAM titles as: "<Title> by <Author(s)> [<LANG> / <FORMATS>] [VIP]"
  const authorMatch = title.match(/\s+by\s+([^\[\]]+?)(?=\s*\[|$)/i);
  const parsedAuthor = authorMatch ? authorMatch[1].trim() : null;

  const langMatch = title.match(/\[\s*([A-Z]{2,3})\s*(?:\/|\])/i);
  const language = langMatch ? langMatch[1].toUpperCase() : null;

  return { parsedAuthor, language };
}

export function extractAuthorLastName(author: string): string {
  const cleaned = author.replace(/[.,]/g, ' ').trim();
  const parts = cleaned.split(/\s+/).filter(Boolean);
  return parts[parts.length - 1] ?? '';
}

export function detectReleaseFormat(title: string, mediaType: MediaType): string | null {
  const lower = title.toLowerCase();
  if (mediaType === 'ebook') {
    if (/\bepub\b/.test(lower)) return 'epub';
    if (/\bazw3\b|\bkf8\b/.test(lower)) return 'azw3';
    if (/\bmobi\b|\bprc\b/.test(lower)) return 'mobi';
    if (/\bfb2\b/.test(lower)) return 'fb2';
    if (/\bpdf\b/.test(lower)) return 'pdf';
    if (/\bcbz\b|\bcbr\b/.test(lower)) return 'cbz';
    return null;
  }
  if (/\bm4b\b/.test(lower)) return 'm4b';
  if (/\bmp3\b/.test(lower)) return 'mp3';
  if (/\bflac\b/.test(lower)) return 'flac';
  if (/\bopus\b/.test(lower)) return 'opus';
  if (/\bm4a\b/.test(lower)) return 'm4a';
  return null;
}

export function scoreRelease(params: {
  title: string;
  mediaType: MediaType;
  seeders: number;
  size: number;
  isFreeleech: boolean;
  isVip: boolean;
  detectedFormat: string | null;
  expectedTitle?: string;
  expectedAuthor?: string;
  preferFreeleech: boolean;
  excludeVip: boolean;
}): { score: number; reasons: string[] } {
  let score = 0;
  const reasons: string[] = [];

  // Format preference
  if (params.mediaType === 'ebook') {
    if (params.detectedFormat === 'epub') {
      score += 35;
      reasons.push('+35 EPUB');
    } else if (params.detectedFormat === 'azw3' || params.detectedFormat === 'mobi') {
      score += 20;
      reasons.push(`+20 ${params.detectedFormat.toUpperCase()} (convertible)`);
    } else if (params.detectedFormat === 'pdf') {
      score += 5;
      reasons.push('+5 PDF');
    }
  } else {
    if (params.detectedFormat === 'm4b') {
      score += 35;
      reasons.push('+35 M4B');
    } else if (params.detectedFormat === 'mp3' || params.detectedFormat === 'm4a') {
      score += 22;
      reasons.push(`+22 ${params.detectedFormat.toUpperCase()}`);
    } else if (params.detectedFormat === 'flac' || params.detectedFormat === 'opus') {
      score += 18;
      reasons.push(`+18 ${params.detectedFormat.toUpperCase()}`);
    }
  }

  // MAM Freeleech / VIP handling
  if (params.isFreeleech && params.preferFreeleech) {
    score += 25;
    reasons.push('+25 Freeleech');
  }
  if (params.isVip && params.excludeVip) {
    score -= 100;
    reasons.push('-100 VIP excluded');
  }

  // Seeders
  if (params.seeders <= 0) {
    score -= 40;
    reasons.push('-40 No seeders');
  } else {
    const seedBonus = Math.min(20, Math.round(Math.log2(params.seeders + 1) * 5));
    score += seedBonus;
    reasons.push(`+${seedBonus} Seeders (${params.seeders})`);
  }

  // Title & author token match
  const normRelease = params.title.toLowerCase();
  if (params.expectedTitle) {
    const tokens = params.expectedTitle
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((t) => t.length >= 3);
    if (tokens.length > 0) {
      const matched = tokens.filter((t) => normRelease.includes(t)).length;
      const ratio = matched / tokens.length;
      const titleBonus = Math.round(ratio * 25);
      score += titleBonus;
      if (titleBonus > 0) reasons.push(`+${titleBonus} Title match`);
    }
  }
  if (params.expectedAuthor) {
    const lastName = params.expectedAuthor.trim().split(/\s+/).pop()?.toLowerCase() ?? '';
    if (lastName.length >= 3 && normRelease.includes(lastName)) {
      score += 15;
      reasons.push('+15 Author match');
    }
  }

  // Size sanity check
  if (params.mediaType === 'ebook' && params.size > 200 * 1024 * 1024) {
    score -= 15;
    reasons.push('-15 Very large ebook');
  }
  if (params.mediaType === 'audiobook' && params.size > 0 && params.size < 10 * 1024 * 1024) {
    score -= 20;
    reasons.push('-20 Suspiciously small audiobook');
  }

  // MAM language tag preference ([ENG / ...] vs non-English tags like [GER / ...])
  if (/\[\s*eng\b/i.test(params.title)) {
    score += 15;
    reasons.push('+15 ENG');
  } else if (/\[\s*(ger|deu|fre|fra|spa|ita|rus|pol|dut|nld|por|jpn|chi|kor)\b/i.test(params.title)) {
    score -= 25;
    reasons.push('-25 Non-English');
  }

  return { score, reasons };
}

export class ProwlarrClient {
  private readonly cache = new Map<string, CacheEntry>();
  private discoveredIndexersCache: { expiresAt: number; ebookIds: number[]; audioIds: number[] } | null = null;
  private lastRequestAt = 0;

  constructor(private readonly settings: SettingsService) {}

  private normalizeBaseUrl(url: string): string {
    return url.trim().replace(/\/+$/, '');
  }

  /**
   * Prowlarr requires explicit indexerIds when filtering by categories (otherwise /api/v1/search
   * can return empty results). When the user hasn't manually pinned indexers, auto-discover all
   * enabled Prowlarr indexers that advertise Books (7020/7000) or Audio/Audiobook (3030/3000).
   */
  private async resolveIndexerIds(
    baseUrl: string,
    apiKey: string,
    mediaType: MediaType,
    pinnedIds: number[]
  ): Promise<number[]> {
    if (pinnedIds.length > 0) return pinnedIds;

    if (this.discoveredIndexersCache && this.discoveredIndexersCache.expiresAt > Date.now()) {
      return mediaType === 'ebook'
        ? this.discoveredIndexersCache.ebookIds
        : this.discoveredIndexersCache.audioIds;
    }

    const res = await fetch(`${baseUrl}/api/v1/indexer`, {
      headers: { 'X-Api-Key': apiKey },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return [];

    const list = (await res.json()) as Array<{
      id?: number;
      enable?: boolean;
      capabilities?: {
        categories?: Array<{ id?: number; subCategories?: Array<{ id?: number }> }>;
      };
    }>;

    const ebookIds: number[] = [];
    const audioIds: number[] = [];

    for (const idx of list) {
      if (idx.enable === false || typeof idx.id !== 'number') continue;
      const allCatIds = new Set<number>();
      for (const c of idx.capabilities?.categories ?? []) {
        if (typeof c.id === 'number') allCatIds.add(c.id);
        for (const sub of c.subCategories ?? []) {
          if (typeof sub.id === 'number') allCatIds.add(sub.id);
        }
      }
      if (allCatIds.has(7020) || allCatIds.has(7000)) {
        ebookIds.push(idx.id);
      }
      if (allCatIds.has(3030)) {
        audioIds.push(idx.id);
      }
    }

    this.discoveredIndexersCache = {
      expiresAt: Date.now() + 10 * 60 * 1000,
      ebookIds,
      audioIds,
    };

    return mediaType === 'ebook' ? ebookIds : audioIds;
  }

  public async testConnection(
    urlOverride?: string,
    apiKeyOverride?: string
  ): Promise<{ ok: boolean; message: string; indexers?: Array<{ id: number; name: string }> }> {
    const cfg = this.settings.get();
    const baseUrl = this.normalizeBaseUrl(urlOverride ?? cfg.prowlarrUrl);
    const apiKey = (apiKeyOverride ?? cfg.prowlarrApiKey).trim();

    if (!baseUrl || !apiKey) {
      return { ok: false, message: 'Prowlarr URL and API key are required.' };
    }

    try {
      const statusRes = await fetch(`${baseUrl}/api/v1/system/status`, {
        headers: { 'X-Api-Key': apiKey },
        signal: AbortSignal.timeout(10_000),
      });
      if (!statusRes.ok) {
        return { ok: false, message: `HTTP ${statusRes.status}: ${statusRes.statusText}` };
      }
      const statusData = (await statusRes.json()) as { version?: string };

      const idxRes = await fetch(`${baseUrl}/api/v1/indexer`, {
        headers: { 'X-Api-Key': apiKey },
        signal: AbortSignal.timeout(10_000),
      });
      let indexers: Array<{ id: number; name: string }> = [];
      if (idxRes.ok) {
        const list = (await idxRes.json()) as Array<{ id?: number; name?: string; enable?: boolean }>;
        indexers = list
          .filter((i) => i.enable !== false && typeof i.id === 'number')
          .map((i) => ({ id: i.id!, name: i.name || 'Unnamed' }));
      }

      return {
        ok: true,
        message: `Connected to Prowlarr v${statusData.version ?? '?'} (${indexers.length} enabled indexer${indexers.length === 1 ? '' : 's'})`,
        indexers,
      };
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : String(err) };
    }
  }

  public async search(params: {
    query: string;
    mediaType: MediaType;
    expectedTitle?: string;
    expectedAuthor?: string;
    bypassCache?: boolean;
  }): Promise<ReleaseSearchResult[]> {
    const cfg = this.settings.get();
    const baseUrl = this.normalizeBaseUrl(cfg.prowlarrUrl);
    const apiKey = cfg.prowlarrApiKey.trim();
    if (!baseUrl || !apiKey) {
      throw new Error('Prowlarr is not configured. Add your Prowlarr URL and API key in Settings.');
    }

    const categories =
      params.mediaType === 'ebook'
        ? cfg.prowlarrEbookCategories.filter((c) => c !== 7000 || cfg.prowlarrEbookCategories.length === 1)
        : cfg.prowlarrAudiobookCategories;

    const indexerIds = await this.resolveIndexerIds(
      baseUrl,
      apiKey,
      params.mediaType,
      cfg.prowlarrIndexerIds ?? []
    );

    const cacheKey = `${params.mediaType}:${indexerIds.join(',')}:${categories.join(',')}:${params.query.trim().toLowerCase()}`;
    const cached = this.cache.get(cacheKey);
    if (!params.bypassCache && cached && cached.expiresAt > Date.now()) {
      return cached.results;
    }

    // Polite throttling for MyAnonaMouse / private trackers (min 1200ms between live calls)
    const elapsed = Date.now() - this.lastRequestAt;
    if (elapsed < 1200) {
      await new Promise((r) => setTimeout(r, 1200 - elapsed));
    }
    this.lastRequestAt = Date.now();

    const searchUrl = new URL(`${baseUrl}/api/v1/search`);
    searchUrl.searchParams.set('query', params.query.trim());
    searchUrl.searchParams.set('type', 'search');
    for (const id of indexerIds) {
      searchUrl.searchParams.append('indexerIds', String(id));
    }
    for (const cat of categories) {
      searchUrl.searchParams.append('categories', String(cat));
    }

    const res = await fetch(searchUrl.toString(), {
      headers: { 'X-Api-Key': apiKey },
      signal: AbortSignal.timeout(30_000),
    });

    if (!res.ok) {
      throw new Error(`Prowlarr search failed: HTTP ${res.status} ${res.statusText}`);
    }

    const rawList = (await res.json()) as RawProwlarrRelease[];

    const scored: ReleaseSearchResult[] = rawList
      .filter((r) => r.title)
      .map((r) => {
        const title = String(r.title);
        const flags = Array.isArray(r.indexerFlags) ? r.indexerFlags.map(String) : [];
        const flagsLower = flags.map((f) => f.toLowerCase());
        const isFreeleech =
          flagsLower.some((f) => f.includes('freeleech') || f === 'fl') ||
          /\bfreeleech\b|\[\s*fl\s*\]/i.test(title);
        const isVip =
          flagsLower.some((f) => f.includes('vip')) || /\[\s*vip\s*\]/i.test(title);
        const detectedFormat = detectReleaseFormat(title, params.mediaType);
        const { parsedAuthor, language } = parseMamTitleMeta(title);
        const expectedLast = params.expectedAuthor
          ? extractAuthorLastName(params.expectedAuthor).toLowerCase()
          : '';
        const authorMatches = !expectedLast
          ? true
          : (parsedAuthor?.toLowerCase().includes(expectedLast) ?? false) ||
            title.toLowerCase().includes(expectedLast);
        const seeders = Number(r.seeders ?? 0);
        const leechers = Number(r.leechers ?? 0);
        const size = Number(r.size ?? 0);

        const { score, reasons } = scoreRelease({
          title,
          mediaType: params.mediaType,
          seeders,
          size,
          isFreeleech,
          isVip,
          detectedFormat,
          expectedTitle: params.expectedTitle,
          expectedAuthor: params.expectedAuthor,
          preferFreeleech: cfg.preferFreeleech,
          excludeVip: cfg.excludeVip,
        });

        const cats = Array.isArray(r.categories)
          ? r.categories
              .map((c) => (typeof c === 'number' ? c : Number(c?.id ?? 0)))
              .filter((n) => n > 0)
          : [];

        return {
          guid: String(r.guid ?? `${r.indexerId ?? 0}:${title}`),
          title,
          indexer: String(r.indexer ?? 'Unknown'),
          indexerId: Number(r.indexerId ?? 0),
          size,
          seeders,
          leechers,
          downloadUrl: r.downloadUrl ? String(r.downloadUrl) : null,
          magnetUrl: r.magnetUrl ? String(r.magnetUrl) : null,
          infoHash: r.infoHash ? String(r.infoHash).toLowerCase() : null,
          infoUrl: r.infoUrl ? String(r.infoUrl) : null,
          publishDate: r.publishDate ? String(r.publishDate) : null,
          categories: cats,
          indexerFlags: flags,
          isFreeleech,
          isVip,
          detectedFormat,
          language,
          parsedAuthor,
          authorMatches,
          score,
          scoreReasons: reasons,
        };
      })
      .sort((a, b) => b.score - a.score || b.seeders - a.seeders);

    // Cache for 5 minutes
    this.cache.set(cacheKey, { expiresAt: Date.now() + 5 * 60 * 1000, results: scored });
    return scored;
  }

  public async fetchTorrentFile(downloadUrl: string): Promise<{ bytes: Uint8Array; filename: string } | null> {
    const cfg = this.settings.get();
    const apiKey = cfg.prowlarrApiKey.trim();
    const headers: Record<string, string> = {};
    if (apiKey && cfg.prowlarrUrl && downloadUrl.startsWith(this.normalizeBaseUrl(cfg.prowlarrUrl))) {
      headers['X-Api-Key'] = apiKey;
    }

    const res = await fetch(downloadUrl, {
      headers,
      redirect: 'follow',
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) {
      throw new Error(`Failed to fetch .torrent from indexer: HTTP ${res.status}`);
    }
    const contentType = res.headers.get('content-type') || '';
    if (contentType.includes('text/html')) {
      throw new Error('Indexer returned HTML instead of a .torrent file (check Prowlarr/MAM session).');
    }
    const buf = new Uint8Array(await res.arrayBuffer());
    return { bytes: buf, filename: 'release.torrent' };
  }
}
