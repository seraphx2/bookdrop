import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type {
  MediaType,
  MigrationActionDTO,
  MigrationExecuteResultDTO,
  MigrationPlanDTO,
} from '@bookdrop/shared';
import type { AbsClient } from '../clients/absClient.js';
import type { BookdropDatabase } from '../db/database.js';
import type { ConverterService } from './converterService.js';
import { renderFileTemplate, renderFolderTemplate, sanitizePathSegment } from './importService.js';
import { AUDIO_EXTS, EBOOK_EXTS, parseAbsMetadataJson, parseOpfXml, stripCalibreId } from './libraryScanner.js';
import type { SettingsService } from './settingsService.js';

const CALIBRE_ROOT_ARTIFACTS = new Set([
  'metadata.db',
  'metadata_db_prefs_backup.json',
  '.calnotes',
  '.caltrash',
]);

function makeActionId(kind: string, sourcePath: string): string {
  return crypto.createHash('sha1').update(`${kind}:${sourcePath}`).digest('hex').slice(0, 12);
}

async function pathExists(p: string): Promise<boolean> {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

export class MigrationService {
  constructor(
    private readonly db: BookdropDatabase,
    private readonly settings: SettingsService,
    private readonly converter: ConverterService,
    private readonly abs: AbsClient
  ) {}

  public async generatePlan(): Promise<MigrationPlanDTO> {
    const cfg = this.settings.get();
    const actions: MigrationActionDTO[] = [];

    if (cfg.ebooksDir && (await pathExists(cfg.ebooksDir))) {
      await this.analyzeRoot('ebook', cfg.ebooksDir, actions);
    }
    if (cfg.audiobooksDir && (await pathExists(cfg.audiobooksDir))) {
      await this.analyzeRoot('audiobook', cfg.audiobooksDir, actions);
    }

    const summary = {
      stripCalibreId: actions.filter((a) => a.kind === 'strip_calibre_id').length,
      renameFolder: actions.filter((a) => a.kind === 'rename_folder').length,
      renameFile: actions.filter((a) => a.kind === 'rename_file').length,
      mergeAuthorCase: actions.filter((a) => a.kind === 'merge_author_case').length,
      organizeLooseFile: actions.filter((a) => a.kind === 'organize_loose_file').length,
      cleanupCalibreArtifact: actions.filter((a) => a.kind === 'cleanup_calibre_artifact').length,
      convertToEpub: actions.filter((a) => a.kind === 'convert_to_epub').length,
      flagStrayFile: actions.filter((a) => a.kind === 'flag_stray_file').length,
    };

    return {
      generatedAt: new Date().toISOString(),
      ebooksDir: cfg.ebooksDir,
      audiobooksDir: cfg.audiobooksDir,
      summary,
      actions,
    };
  }

  private async analyzeRoot(
    mediaType: MediaType,
    rootDir: string,
    actions: MigrationActionDTO[]
  ): Promise<void> {
    const topEntries = await fs.readdir(rootDir, { withFileTypes: true });

    // 1. Check root Calibre artifacts & loose files
    const authorDirs: string[] = [];
    for (const entry of topEntries) {
      const fullPath = path.join(rootDir, entry.name);
      if (entry.name === '_calibre_backup') continue;

      if (mediaType === 'ebook' && CALIBRE_ROOT_ARTIFACTS.has(entry.name)) {
        actions.push({
          id: makeActionId('cleanup_calibre_artifact', fullPath),
          category: 'calibre',
          kind: 'cleanup_calibre_artifact',
          mediaType,
          sourcePath: fullPath,
          targetPath: null,
          description: `Archive Calibre root artifact "${entry.name}" to _calibre_backup/`,
          safeByDefault: false,
        });
        continue;
      }

      if (entry.isDirectory() && !entry.name.startsWith('.')) {
        authorDirs.push(entry.name);
      } else if (entry.isFile()) {
        const ext = path.extname(entry.name).toLowerCase();
        if (mediaType === 'ebook' && EBOOK_EXTS.has(ext)) {
          const base = path.basename(entry.name, ext);
          const dashSplit = base.split(' - ');
          const title = sanitizePathSegment(dashSplit[0] || base);
          const author = sanitizePathSegment(dashSplit[1] || 'Unknown Author');
          const targetPath = path.join(rootDir, author, title, entry.name);
          actions.push({
            id: makeActionId('organize_loose_file', fullPath),
            category: 'organize',
            kind: 'organize_loose_file',
            mediaType,
            sourcePath: fullPath,
            targetPath,
            description: `Move loose root file "${entry.name}" into ${author}/${title}/`,
            safeByDefault: true,
          });
        }
      }
    }

    // 2. Detect case-duplicate author folders (e.g. Graham Mcneill vs Graham McNeill)
    const byLower = new Map<string, string[]>();
    for (const name of authorDirs) {
      const key = name.toLowerCase();
      const list = byLower.get(key) ?? [];
      list.push(name);
      byLower.set(key, list);
    }

    for (const [, variants] of byLower.entries()) {
      if (variants.length > 1) {
        // Prefer the variant with more uppercase letters (e.g. "Graham McNeill" over "Graham Mcneill")
        const sorted = [...variants].sort((a, b) => {
          const upperA = (a.match(/[A-Z]/g) ?? []).length;
          const upperB = (b.match(/[A-Z]/g) ?? []).length;
          return upperB - upperA || a.localeCompare(b);
        });
        const canonical = sorted[0];
        for (const dup of sorted.slice(1)) {
          const src = path.join(rootDir, dup);
          const dst = path.join(rootDir, canonical);
          actions.push({
            id: makeActionId('merge_author_case', src),
            category: 'organize',
            kind: 'merge_author_case',
            mediaType,
            sourcePath: src,
            targetPath: dst,
            description: `Merge duplicate author folder "${dup}" into "${canonical}"`,
            safeByDefault: true,
          });
        }
      }
    }

    // 3. Walk author subdirectories for book folders
    for (const authorName of authorDirs) {
      const authorDir = path.join(rootDir, authorName);
      const bookEntries = await fs.readdir(authorDir, { withFileTypes: true }).catch(() => []);

      for (const bookEntry of bookEntries) {
        if (!bookEntry.isDirectory() || bookEntry.name.startsWith('.')) continue;
        const bookDir = path.join(authorDir, bookEntry.name);

        // Read folder metadata (ABS metadata.json -> Calibre metadata.opf -> folder name)
        const { cleanName, calibreId } = stripCalibreId(bookEntry.name);
        let meta = await parseAbsMetadataJson(path.join(bookDir, 'metadata.json'));
        if (mediaType === 'ebook' && !meta) {
          try {
            const opfXml = await fs.readFile(path.join(bookDir, 'metadata.opf'), 'utf8');
            meta = parseOpfXml(opfXml, 'calibre_opf');
          } catch {
            // fallback to folder name
          }
        }

        const bookTemplateVars = {
          authorName: meta?.authors[0] || authorName,
          title: meta?.title || cleanName,
          seriesName: meta?.seriesName ?? null,
          seriesPosition: meta?.seriesPosition ?? null,
          publishedYear: meta?.publishedYear ?? null,
        };

        const cfg = this.settings.get();
        const folderTemplate =
          mediaType === 'ebook'
            ? cfg.ebookFolderTemplate || '{Author}/{Title} ({Year})'
            : cfg.audiobookFolderTemplate || '{Author}/{Title} ({Year})';
        const renderedRel = renderFolderTemplate(folderTemplate, bookTemplateVars);
        const targetDir = path.join(rootDir, renderedRel);

        if (targetDir.toLowerCase() !== bookDir.toLowerCase()) {
          const isCalibreStrip = mediaType === 'ebook' && Boolean(calibreId);
          const kind = isCalibreStrip ? 'strip_calibre_id' : 'rename_folder';
          const category = isCalibreStrip ? 'calibre' : 'organize';
          const displayTarget = renderedRel.replace(/\\/g, '/');
          const collision = await pathExists(targetDir);
          actions.push({
            id: makeActionId(kind, bookDir),
            category,
            kind,
            mediaType,
            sourcePath: bookDir,
            targetPath: targetDir,
            description: `Rename ${mediaType} folder "${authorName}/${bookEntry.name}" → "${displayTarget}"`,
            safeByDefault: !collision,
            warning: collision
              ? `Target folder "${displayTarget}" already exists; review before merging.`
              : undefined,
          });
        }

        // Inspect files inside the book folder
        const files = await fs.readdir(bookDir, { withFileTypes: true }).catch(() => []);
        const fileNames = files.filter((f) => f.isFile()).map((f) => f.name);
        const hasEpub = fileNames.some((n) => n.toLowerCase().endsWith('.epub'));
        const hasAbsJson = fileNames.includes('metadata.json');

        // Normalize ebook filename(s) inside the folder to match ebookFileTemplate
        if (mediaType === 'ebook') {
          const fileTemplate = cfg.ebookFileTemplate || '{Author} - {Title} ({Year})';
          const expectedStem = renderFileTemplate(fileTemplate, bookTemplateVars);

          const epubFiles = fileNames.filter((n) => n.toLowerCase().endsWith('.epub'));
          if (epubFiles.length === 1) {
            const currentName = epubFiles[0];
            const targetName = `${expectedStem}.epub`;
            if (currentName !== targetName) {
              const srcFile = path.join(bookDir, currentName);
              const dstFile = path.join(bookDir, targetName);
              const collision =
                currentName.toLowerCase() !== targetName.toLowerCase() && (await pathExists(dstFile));
              actions.push({
                id: makeActionId('rename_file', srcFile),
                category: 'organize',
                kind: 'rename_file',
                mediaType,
                sourcePath: srcFile,
                targetPath: dstFile,
                description: `Rename ebook "${currentName}" → "${targetName}"`,
                safeByDefault: !collision,
                warning: collision
                  ? `Target file "${targetName}" already exists in this folder.`
                  : undefined,
              });
            }
          }

          if (cfg.keepOriginalEpubBackup) {
            const backupFiles = fileNames.filter((n) => n.toLowerCase().endsWith('.original_epub'));
            if (backupFiles.length === 1) {
              const currentBackup = backupFiles[0];
              const targetBackup = `${expectedStem}.original_epub`;
              if (currentBackup !== targetBackup) {
                const srcBackup = path.join(bookDir, currentBackup);
                const dstBackup = path.join(bookDir, targetBackup);
                const collision =
                  currentBackup.toLowerCase() !== targetBackup.toLowerCase() &&
                  (await pathExists(dstBackup));
                actions.push({
                  id: makeActionId('rename_file', srcBackup),
                  category: 'organize',
                  kind: 'rename_file',
                  mediaType,
                  sourcePath: srcBackup,
                  targetPath: dstBackup,
                  description: `Rename backup "${currentBackup}" → "${targetBackup}"`,
                  safeByDefault: !collision,
                  warning: collision
                    ? `Target backup "${targetBackup}" already exists in this folder.`
                    : undefined,
                });
              }
            }
          }
        } else if (mediaType === 'audiobook') {
          const audioFiles = fileNames
            .filter((n) => AUDIO_EXTS.has(path.extname(n).toLowerCase()))
            .sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }));

          if (audioFiles.length === 1) {
            const currentName = audioFiles[0];
            const ext = path.extname(currentName).toLowerCase();
            const expectedStem = renderFileTemplate(
              cfg.audiobookFileTemplate || '{Author} - {Title} ({Year})',
              bookTemplateVars
            );
            const targetName = `${expectedStem}${ext}`;
            if (currentName !== targetName) {
              const srcFile = path.join(bookDir, currentName);
              const dstFile = path.join(bookDir, targetName);
              const collision =
                currentName.toLowerCase() !== targetName.toLowerCase() && (await pathExists(dstFile));
              actions.push({
                id: makeActionId('rename_file', srcFile),
                category: 'organize',
                kind: 'rename_file',
                mediaType,
                sourcePath: srcFile,
                targetPath: dstFile,
                description: `Rename audiobook "${currentName}" → "${targetName}"`,
                safeByDefault: !collision,
                warning: collision
                  ? `Target file "${targetName}" already exists in this folder.`
                  : undefined,
              });
            }
          } else if (audioFiles.length > 1 && (cfg.audiobookMultiFileTemplate ?? '').trim()) {
            const multiTemplate = cfg.audiobookMultiFileTemplate.trim();
            const padWidth = Math.max(2, String(audioFiles.length).length);
            const partTotal = String(audioFiles.length).padStart(padWidth, '0');

            for (let i = 0; i < audioFiles.length; i++) {
              const currentName = audioFiles[i];
              const ext = path.extname(currentName).toLowerCase();
              const part = String(i + 1).padStart(padWidth, '0');
              const expectedStem = renderFileTemplate(multiTemplate, {
                ...bookTemplateVars,
                part,
                partTotal,
                originalName: path.basename(currentName, ext),
              });
              const targetName = `${expectedStem}${ext}`;
              if (currentName !== targetName) {
                const srcFile = path.join(bookDir, currentName);
                const dstFile = path.join(bookDir, targetName);
                const collision =
                  currentName.toLowerCase() !== targetName.toLowerCase() &&
                  (await pathExists(dstFile));
                actions.push({
                  id: makeActionId('rename_file', srcFile),
                  category: 'organize',
                  kind: 'rename_file',
                  mediaType,
                  sourcePath: srcFile,
                  targetPath: dstFile,
                  description: `Rename audiobook part "${currentName}" → "${targetName}"`,
                  safeByDefault: !collision,
                  warning: collision
                    ? `Target file "${targetName}" already exists in this folder.`
                    : undefined,
                });
              }
            }
          }
        }

        for (const fileName of fileNames) {
          const fullFile = path.join(bookDir, fileName);
          const lower = fileName.toLowerCase();
          const ext = path.extname(lower);

          if (mediaType === 'ebook') {
            if (lower.endsWith('.original_epub') && !cfg.keepOriginalEpubBackup) {
              actions.push({
                id: makeActionId('cleanup_calibre_artifact', fullFile),
                category: 'calibre',
                kind: 'cleanup_calibre_artifact',
                mediaType,
                sourcePath: fullFile,
                targetPath: null,
                description: `Archive Calibre backup "${authorName}/${bookEntry.name}/${fileName}"`,
                safeByDefault: false,
              });
            } else if (lower === 'metadata.opf' && hasAbsJson) {
              actions.push({
                id: makeActionId('cleanup_calibre_artifact', fullFile),
                category: 'calibre',
                kind: 'cleanup_calibre_artifact',
                mediaType,
                sourcePath: fullFile,
                targetPath: null,
                description: `Archive Calibre metadata.opf in "${authorName}/${bookEntry.name}" (ABS metadata.json present)`,
                safeByDefault: false,
              });
            } else if (AUDIO_EXTS.has(ext)) {
              actions.push({
                id: makeActionId('flag_stray_file', fullFile),
                category: 'organize',
                kind: 'flag_stray_file',
                mediaType,
                sourcePath: fullFile,
                targetPath: null,
                description: `Stray audio file "${fileName}" inside ebooks folder "${authorName}/${bookEntry.name}"`,
                safeByDefault: false,
                warning: 'Review manually and move to audiobooks if needed.',
              });
            }
          }
        }

        // Check if ebook folder lacks .epub but has convertible format
        if (mediaType === 'ebook' && !hasEpub) {
          const convertible = fileNames.find((n) =>
            ['.azw3', '.mobi', '.kf8', '.fb2', '.lit'].includes(path.extname(n).toLowerCase())
          );
          if (convertible) {
            const srcFile = path.join(bookDir, convertible);
            const targetFile = path.join(
              bookDir,
              `${path.basename(convertible, path.extname(convertible))}.epub`
            );
            actions.push({
              id: makeActionId('convert_to_epub', srcFile),
              category: 'organize',
              kind: 'convert_to_epub',
              mediaType,
              sourcePath: srcFile,
              targetPath: targetFile,
              description: `Convert "${authorName}/${bookEntry.name}/${convertible}" → .epub`,
              safeByDefault: true,
            });
          }
        }
      }
    }
  }

  public async executePlan(params: {
    actionIds: string[];
    triggerAbsScan?: boolean;
  }): Promise<MigrationExecuteResultDTO> {
    const plan = await this.generatePlan();
    const selectedSet = new Set(params.actionIds);
    const chosen = plan.actions.filter((a) => selectedSet.has(a.id));

    // Execute in safe dependency order:
    // 1. convert_to_epub & cleanup_calibre_artifact (while paths match current disk paths)
    // 2. organize_loose_file
    // 3. strip_calibre_id
    // 4. merge_author_case
    const order: Record<MigrationActionDTO['kind'], number> = {
      convert_to_epub: 1,
      cleanup_calibre_artifact: 2,
      rename_file: 2,
      strip_calibre_id: 3,
      rename_folder: 3,
      organize_loose_file: 4,
      merge_author_case: 5,
      flag_stray_file: 99,
    };
    chosen.sort((a, b) => order[a.kind] - order[b.kind]);

    const cfg = this.settings.get();
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    let backupDir: string | null = null;
    const results: MigrationExecuteResultDTO['results'] = [];

    for (const action of chosen) {
      try {
        if (action.kind === 'flag_stray_file') {
          results.push({
            actionId: action.id,
            ok: true,
            message: 'Informational flag skipped (handle manually).',
          });
          continue;
        }

        if (action.kind === 'cleanup_calibre_artifact') {
          const root = action.mediaType === 'ebook' ? cfg.ebooksDir : cfg.audiobooksDir;
          backupDir = path.join(root, '_calibre_backup', timestamp);
          const rel = path.relative(root, action.sourcePath);
          const backupDest = path.join(backupDir, rel);
          await fs.mkdir(path.dirname(backupDest), { recursive: true });
          await fs.rename(action.sourcePath, backupDest);
          results.push({
            actionId: action.id,
            ok: true,
            message: `Archived to ${backupDest}`,
          });
        } else if (action.kind === 'convert_to_epub' && action.targetPath) {
          await this.converter.convertToEpub({
            inputPath: action.sourcePath,
            outputPath: action.targetPath,
            customBinaryPath: cfg.ebookConvertPath,
          });
          results.push({
            actionId: action.id,
            ok: true,
            message: `Converted to ${path.basename(action.targetPath)}`,
          });
        } else if (action.kind === 'organize_loose_file' && action.targetPath) {
          await fs.mkdir(path.dirname(action.targetPath), { recursive: true });
          await fs.rename(action.sourcePath, action.targetPath);
          results.push({
            actionId: action.id,
            ok: true,
            message: `Moved to ${action.targetPath}`,
          });
        } else if (action.kind === 'rename_file' && action.targetPath) {
          const sameCaseInsensitive =
            action.sourcePath.toLowerCase() === action.targetPath.toLowerCase();
          if (!sameCaseInsensitive && (await pathExists(action.targetPath))) {
            throw new Error(`Target file already exists: ${action.targetPath}`);
          }
          await fs.rename(action.sourcePath, action.targetPath);
          results.push({
            actionId: action.id,
            ok: true,
            message: `Renamed to ${path.basename(action.targetPath)}`,
          });
        } else if (
          (action.kind === 'strip_calibre_id' || action.kind === 'rename_folder') &&
          action.targetPath
        ) {
          if (await pathExists(action.targetPath)) {
            throw new Error(`Target already exists: ${action.targetPath}`);
          }
          await fs.mkdir(path.dirname(action.targetPath), { recursive: true });
          await fs.rename(action.sourcePath, action.targetPath);

          // Update tracked book_files relative_path if present in DB
          const root = action.mediaType === 'ebook' ? cfg.ebooksDir : cfg.audiobooksDir;
          const oldRel = path.relative(root, action.sourcePath).replace(/\\/g, '/');
          const newRel = path.relative(root, action.targetPath).replace(/\\/g, '/');
          this.db.db
            .prepare(
              `UPDATE book_files SET relative_path = ?, last_verified_at = datetime('now')
               WHERE media_type = ? AND relative_path = ?`
            )
            .run(newRel, action.mediaType, oldRel);

          results.push({
            actionId: action.id,
            ok: true,
            message: `Renamed to ${action.targetPath}`,
          });
        } else if (action.kind === 'merge_author_case' && action.targetPath) {
          await fs.mkdir(action.targetPath, { recursive: true });
          const children = await fs.readdir(action.sourcePath, { withFileTypes: true });
          for (const child of children) {
            const srcChild = path.join(action.sourcePath, child.name);
            const dstChild = path.join(action.targetPath, child.name);
            if (!(await pathExists(dstChild))) {
              await fs.rename(srcChild, dstChild);
            }
          }
          const remaining = await fs.readdir(action.sourcePath);
          if (remaining.length === 0) {
            await fs.rmdir(action.sourcePath);
          }
          results.push({
            actionId: action.id,
            ok: true,
            message: `Merged into ${action.targetPath}`,
          });
        }
      } catch (err) {
        results.push({
          actionId: action.id,
          ok: false,
          message: err instanceof Error ? err.message : String(err),
        });
      }
    }

    let absScanTriggered = false;
    if (params.triggerAbsScan !== false && cfg.absUrl && cfg.absApiKey) {
      const ids = [cfg.absEbookLibraryId, cfg.absAudiobookLibraryId].filter(Boolean);
      for (const libId of ids) {
        await this.abs.scanLibrary(libId).catch(() => undefined);
        absScanTriggered = true;
      }
    }

    const succeeded = results.filter((r) => r.ok).length;
    const failed = results.length - succeeded;

    this.db.logActivity({
      level: failed > 0 ? 'warn' : 'info',
      eventType: 'migration_executed',
      message: `Migration completed: ${succeeded}/${results.length} succeeded${failed ? `, ${failed} failed` : ''}`,
      details: { succeeded, failed, backupDir, absScanTriggered },
    });

    return {
      executed: results.length,
      succeeded,
      failed,
      backupDir,
      absScanTriggered,
      results,
    };
  }
}
