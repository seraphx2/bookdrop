import path from 'node:path';
import {
  BookdropSettingsSchema,
  PartialSettingsSchema,
  type BookdropSettings,
  type PartialBookdropSettings,
} from '@bookdrop/shared';
import { envConfig } from '../config.js';
import type { BookdropDatabase } from '../db/database.js';

const SETTINGS_KEY = 'app_settings';

export class SettingsService {
  constructor(private readonly db: BookdropDatabase) {}

  public get(): BookdropSettings {
    const raw = this.db.getSettingRaw(SETTINGS_KEY);
    const stored = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};

    // Seed empty fields from environment defaults if not explicitly set
    const merged: Record<string, unknown> = {
      ...envConfig.defaults,
      ...stored,
    };

    // Strip empty strings in stored ONLY if we want env defaults on first boot;
    // once saved by user, stored values take precedence.
    return BookdropSettingsSchema.parse(merged);
  }

  public update(patch: PartialBookdropSettings): BookdropSettings {
    const validatedPatch = PartialSettingsSchema.parse(patch);
    const current = this.get();
    const next = BookdropSettingsSchema.parse({
      ...current,
      ...validatedPatch,
    });
    this.db.setSettingRaw(SETTINGS_KEY, JSON.stringify(next));
    return next;
  }

  public mapRemotePath(remotePath: string): string {
    const settings = this.get();
    const normalizedRemote = remotePath.replace(/\\/g, '/');
    for (const mapping of settings.remotePathMappings) {
      const from = mapping.remotePrefix.replace(/\\/g, '/').replace(/\/+$/, '');
      const to = mapping.localPrefix.replace(/[\\/]+$/, '');
      if (normalizedRemote.toLowerCase().startsWith(from.toLowerCase())) {
        const suffix = normalizedRemote.slice(from.length);
        return path.normalize(`${to}${suffix}`);
      }
    }
    return remotePath;
  }
}
