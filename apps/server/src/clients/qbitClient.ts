import type { SettingsService } from '../services/settingsService.js';

export interface QbitTorrentInfo {
  hash: string;
  name: string;
  category: string;
  state: string;
  progress: number;
  size: number;
  content_path: string;
  save_path: string;
  added_on: number;
  completion_on: number;
  tags: string;
}

const COMPLETED_STATES = new Set([
  'uploading',
  'stalledUP',
  'pausedUP',
  'stoppedUP',
  'forcedUP',
  'queuedUP',
  'checkingUP',
]);

export function isQbitTorrentCompleted(t: QbitTorrentInfo): boolean {
  return t.progress >= 0.999 || COMPLETED_STATES.has(t.state);
}

export class QbitClient {
  private cookie: string | null = null;

  constructor(private readonly settings: SettingsService) {}

  private normalizeBaseUrl(url: string): string {
    return url.trim().replace(/\/+$/, '');
  }

  private async login(
    urlOverride?: string,
    userOverride?: string,
    passOverride?: string
  ): Promise<{ baseUrl: string; cookie: string | null }> {
    const cfg = this.settings.get();
    const baseUrl = this.normalizeBaseUrl(urlOverride ?? cfg.qbitUrl);
    const username = userOverride ?? cfg.qbitUsername;
    const password = passOverride ?? cfg.qbitPassword;

    if (!baseUrl) {
      throw new Error('qBittorrent URL is not configured.');
    }

    const body = new URLSearchParams();
    body.set('username', username);
    body.set('password', password);

    const res = await fetch(`${baseUrl}/api/v2/auth/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Origin: baseUrl,
        Referer: baseUrl,
      },
      body: body.toString(),
      signal: AbortSignal.timeout(10_000),
    });

    const text = (await res.text()).trim();
    if (!res.ok || text.toLowerCase().includes('fails')) {
      const hint =
        res.status === 403
          ? ' (qBittorrent may have temporarily IP-banned this container after failed logins, or rejected the Origin/Host header — check creds/subnet whitelist and restart qBit to clear bans)'
          : '';
      throw new Error(`qBittorrent login failed (${res.status}): ${text || res.statusText}${hint}`);
    }

    const setCookie = res.headers.get('set-cookie');
    const sidMatch = setCookie?.match(/SID=[^;]+/);
    this.cookie = sidMatch ? sidMatch[0] : null;
    return { baseUrl, cookie: this.cookie };
  }

  private async authedFetch(endpoint: string, init?: RequestInit, retry = true): Promise<Response> {
    const cfg = this.settings.get();
    const baseUrl = this.normalizeBaseUrl(cfg.qbitUrl);
    if (!baseUrl) throw new Error('qBittorrent URL is not configured.');

    if (!this.cookie) {
      await this.login();
    }

    const headers = new Headers(init?.headers ?? {});
    if (this.cookie) headers.set('Cookie', this.cookie);
    headers.set('Origin', baseUrl);
    headers.set('Referer', baseUrl);

    const res = await fetch(`${baseUrl}${endpoint}`, {
      ...init,
      headers,
      signal: init?.signal ?? AbortSignal.timeout(15_000),
    });

    if (res.status === 403 && retry) {
      this.cookie = null;
      await this.login();
      return this.authedFetch(endpoint, init, false);
    }

    return res;
  }

  public async testConnection(
    urlOverride?: string,
    userOverride?: string,
    passOverride?: string
  ): Promise<{ ok: boolean; message: string }> {
    try {
      const { baseUrl, cookie } = await this.login(urlOverride, userOverride, passOverride);
      const res = await fetch(`${baseUrl}/api/v2/app/version`, {
        headers: cookie ? { Cookie: cookie, Referer: baseUrl } : { Referer: baseUrl },
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) {
        return { ok: false, message: `HTTP ${res.status}: ${res.statusText}` };
      }
      const version = (await res.text()).trim();
      return { ok: true, message: `Connected to qBittorrent ${version}` };
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : String(err) };
    }
  }

  public async ensureCategory(category: string): Promise<void> {
    if (!category.trim()) return;
    const body = new URLSearchParams();
    body.set('category', category.trim());
    body.set('savePath', '');
    await this.authedFetch('/api/v2/torrents/createCategory', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    }).catch(() => undefined);
  }

  public async addTorrent(params: {
    magnetOrUrl?: string | null;
    torrentBytes?: Uint8Array | null;
    category: string;
    tag?: string;
  }): Promise<void> {
    await this.ensureCategory(params.category);

    const form = new FormData();
    form.set('category', params.category);
    if (params.tag) form.set('tags', params.tag);

    if (params.torrentBytes) {
      const blob = new Blob([Buffer.from(params.torrentBytes)], { type: 'application/x-bittorrent' });
      form.set('torrents', blob, 'bookdrop.torrent');
    } else if (params.magnetOrUrl) {
      form.set('urls', params.magnetOrUrl);
    } else {
      throw new Error('No torrent URL, magnet link, or torrent file provided.');
    }

    const res = await this.authedFetch('/api/v2/torrents/add', {
      method: 'POST',
      body: form,
    });

    const text = (await res.text()).trim();
    if (!res.ok || text.toLowerCase().includes('fails')) {
      throw new Error(`qBittorrent rejected torrent: ${text || res.statusText}`);
    }
  }

  public async listTorrents(category?: string): Promise<QbitTorrentInfo[]> {
    const query = category ? `?category=${encodeURIComponent(category)}` : '';
    const res = await this.authedFetch(`/api/v2/torrents/info${query}`);
    if (!res.ok) {
      throw new Error(`Failed to list qBittorrent torrents: HTTP ${res.status}`);
    }
    return (await res.json()) as QbitTorrentInfo[];
  }

  public async getTorrentByHash(hash: string): Promise<QbitTorrentInfo | null> {
    const res = await this.authedFetch(
      `/api/v2/torrents/info?hashes=${encodeURIComponent(hash.trim())}`
    );
    if (!res.ok) {
      throw new Error(`Failed to fetch qBittorrent torrent: HTTP ${res.status}`);
    }
    const list = (await res.json()) as QbitTorrentInfo[];
    return list[0] ?? null;
  }
}
