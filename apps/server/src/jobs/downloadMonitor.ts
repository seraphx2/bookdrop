import type { BookdropDatabase } from '../db/database.js';
import { isQbitTorrentCompleted, type QbitClient } from '../clients/qbitClient.js';
import type { ImportService } from '../services/importService.js';
import type { SettingsService } from '../services/settingsService.js';

export class DownloadMonitor {
  private timer: NodeJS.Timeout | null = null;
  private isTicking = false;

  constructor(
    private readonly db: BookdropDatabase,
    private readonly settings: SettingsService,
    private readonly qbit: QbitClient,
    private readonly importer: ImportService
  ) {}

  public start(): void {
    this.stop();
    const intervalMs = Math.max(5, this.settings.get().pollIntervalSeconds) * 1000;
    this.timer = setInterval(() => {
      void this.tick();
    }, intervalMs);
  }

  public stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  public async tick(): Promise<{ checked: number; imported: number }> {
    if (this.isTicking) return { checked: 0, imported: 0 };
    const cfg = this.settings.get();
    if (!cfg.qbitUrl) return { checked: 0, imported: 0 };

    const active = this.db
      .listDownloads(true)
      .filter((d) => d.status === 'queued' || d.status === 'downloading' || d.status === 'completed');

    if (active.length === 0) return { checked: 0, imported: 0 };

    this.isTicking = true;
    let imported = 0;

    try {
      const [ebookTorrents, audioTorrents] = await Promise.all([
        this.qbit.listTorrents(cfg.qbitEbookCategory).catch(() => []),
        this.qbit.listTorrents(cfg.qbitAudiobookCategory).catch(() => []),
      ]);
      const allTorrents = [...ebookTorrents, ...audioTorrents];

      for (const dl of active) {
        // Match by qbitHash, infoHash, tag `bookdrop-dl-{id}`, or release title
        const tag = `bookdrop-dl-${dl.id}`;
        const match = allTorrents.find(
          (t) =>
            (dl.qbitHash && t.hash.toLowerCase() === dl.qbitHash.toLowerCase()) ||
            (dl.infoHash && t.hash.toLowerCase() === dl.infoHash.toLowerCase()) ||
            t.tags
              .split(',')
              .map((s) => s.trim())
              .includes(tag) ||
            t.name.toLowerCase() === dl.releaseTitle.toLowerCase()
        );

        if (!match) continue;

        const completed = isQbitTorrentCompleted(match);
        this.db.updateDownload(dl.id, {
          qbitHash: match.hash.toLowerCase(),
          progress: Math.round(match.progress * 1000) / 1000,
          status: completed ? 'completed' : 'downloading',
          sourcePath: match.content_path || match.save_path,
        });

        if (dl.bookId && !completed) {
          const col = dl.mediaType === 'ebook' ? 'ebookStatus' : 'audiobookStatus';
          this.db.updateBookMonitoring(dl.bookId, { [col]: 'downloading' });
        }

        if (completed && (match.content_path || match.save_path)) {
          try {
            await this.importer.importDownload(dl.id, match.content_path || match.save_path);
            imported += 1;
          } catch {
            // already logged & marked failed by importer
          }
        }
      }

      return { checked: active.length, imported };
    } finally {
      this.isTicking = false;
    }
  }
}
