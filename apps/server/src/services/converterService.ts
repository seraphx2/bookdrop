import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type { ConversionMode } from '@bookdrop/shared';

const execFileAsync = promisify(execFile);

export interface EbookConvertStatus {
  available: boolean;
  path: string | null;
  version: string | null;
}

export interface ConvertEbookOptions {
  inputPath: string;
  outputPath: string;
  customBinaryPath?: string;
  metadata?: {
    title?: string | null;
    authors?: string[];
    seriesName?: string | null;
    seriesPosition?: string | null;
    isbn?: string | null;
    publisher?: string | null;
    coverPath?: string | null;
  };
}

export class ConverterService {
  private cachedStatus: EbookConvertStatus | null = null;
  private cachedBinaryOverride: string | undefined;

  public async detect(customBinaryPath?: string): Promise<EbookConvertStatus> {
    if (this.cachedStatus && this.cachedBinaryOverride === customBinaryPath) {
      return this.cachedStatus;
    }

    const candidates = [
      customBinaryPath?.trim(),
      'ebook-convert',
      '/usr/bin/ebook-convert',
      'C:\\Program Files\\Calibre2\\ebook-convert.exe',
      'C:\\Program Files (x86)\\Calibre2\\ebook-convert.exe',
    ].filter((c): c is string => Boolean(c));

    for (const candidate of candidates) {
      try {
        const { stdout } = await execFileAsync(candidate, ['--version'], {
          timeout: 10_000,
          env: { ...process.env, QT_QPA_PLATFORM: 'offscreen' },
        });
        const version = stdout.trim().split(/\r?\n/)[0] || 'unknown';
        this.cachedBinaryOverride = customBinaryPath;
        this.cachedStatus = { available: true, path: candidate, version };
        return this.cachedStatus;
      } catch {
        // try next candidate
      }
    }

    this.cachedBinaryOverride = customBinaryPath;
    this.cachedStatus = { available: false, path: null, version: null };
    return this.cachedStatus;
  }

  public clearCache(): void {
    this.cachedStatus = null;
  }

  public shouldConvert(inputExt: string, mode: ConversionMode): boolean {
    const ext = inputExt.toLowerCase();
    if (mode === 'disabled') return false;
    if (mode === 'always_normalize') {
      // Run all convertible ebook formats, including .epub -> .epub normalization
      return ['.epub', '.mobi', '.azw', '.azw3', '.kf8', '.fb2', '.lit', '.lrf', '.prc', '.rtf', '.docx', '.html', '.htm'].includes(ext);
    }
    // non_epub_only
    return ['.mobi', '.azw', '.azw3', '.kf8', '.fb2', '.lit', '.lrf', '.prc', '.rtf', '.docx'].includes(ext);
  }

  public async convertToEpub(options: ConvertEbookOptions): Promise<{ outputPath: string; stdout: string }> {
    const status = await this.detect(options.customBinaryPath);
    if (!status.available || !status.path) {
      throw new Error(
        'ebook-convert is not installed or not found. Configure its path in Settings or run Bookdrop via Docker.'
      );
    }

    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'bookdrop-conv-'));
    const tempOut = path.join(tmpDir, 'output.epub');

    try {
      const args: string[] = [options.inputPath, tempOut, '--epub-version', '3'];

      if (options.metadata?.title) {
        args.push('--title', options.metadata.title);
      }
      if (options.metadata?.authors?.length) {
        args.push('--authors', options.metadata.authors.join(' & '));
      }
      if (options.metadata?.seriesName) {
        args.push('--series', options.metadata.seriesName);
      }
      if (options.metadata?.seriesPosition) {
        args.push('--series-index', options.metadata.seriesPosition);
      }
      if (options.metadata?.isbn) {
        args.push('--isbn', options.metadata.isbn);
      }
      if (options.metadata?.publisher) {
        args.push('--publisher', options.metadata.publisher);
      }
      if (options.metadata?.coverPath) {
        args.push('--cover', options.metadata.coverPath);
      }

      const { stdout } = await execFileAsync(status.path, args, {
        timeout: 180_000,
        maxBuffer: 10 * 1024 * 1024,
        env: { ...process.env, QT_QPA_PLATFORM: 'offscreen' },
      });

      await fs.mkdir(path.dirname(options.outputPath), { recursive: true });
      await fs.copyFile(tempOut, options.outputPath);

      return { outputPath: options.outputPath, stdout };
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => undefined);
    }
  }
}
