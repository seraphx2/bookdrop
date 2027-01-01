import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import {
  detectReleaseFormat,
  extractAuthorLastName,
  parseMamTitleMeta,
  scoreRelease,
} from '../clients/prowlarrClient.js';
import { renderFileTemplate, renderFolderTemplate, sanitizePathSegment } from '../services/importService.js';
import {
  normalizeIsbn,
  parseAbsMetadataJson,
  parseOpfXml,
  parseSeriesString,
  stripCalibreId,
} from '../services/libraryScanner.js';

const tmpDirs: string[] = [];

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  tmpDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tmpDirs.length > 0) {
    const dir = tmpDirs.pop()!;
    await fs.rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
});

describe('Metadata & naming parsers', () => {
  it('strips Calibre (n) suffixes cleanly without touching regular titles', () => {
    expect(stripCalibreId('Children of Time (106)')).toEqual({
      cleanName: 'Children of Time',
      calibreId: '106',
    });
    expect(stripCalibreId('Children of Memory (2023)')).toEqual({
      cleanName: 'Children of Memory',
      calibreId: null,
    });
    expect(stripCalibreId('False Gods (The Horus Heresy)')).toEqual({
      cleanName: 'False Gods (The Horus Heresy)',
      calibreId: null,
    });
  });

  it('parses ABS series strings and ISBNs', () => {
    expect(parseSeriesString('The Horus Heresy #3')).toEqual({
      seriesName: 'The Horus Heresy',
      seriesPosition: '3',
    });
    expect(parseSeriesString('Dune #1.5')).toEqual({
      seriesName: 'Dune',
      seriesPosition: '1.5',
    });
    expect(normalizeIsbn('978-1-4472-7331-8')).toEqual({
      isbn10: null,
      isbn13: '9781447273318',
    });
    expect(normalizeIsbn('0-441-17271-7')).toEqual({
      isbn10: '0441172717',
      isbn13: null,
    });
  });

  it('renders single-file and multi-part filename templates cleanly', () => {
    expect(
      renderFileTemplate('{Author} - {Title} ({Year})', {
        authorName: 'Jim Butcher',
        title: 'Twelve Months',
        publishedYear: 2026,
      })
    ).toBe('Jim Butcher - Twelve Months (2026)');
    expect(
      renderFileTemplate('{Author} - {Title} ({Year}) - Part {Part}', {
        authorName: 'Jim Butcher',
        title: 'Twelve Months',
        publishedYear: 2026,
        part: '01',
      })
    ).toBe('Jim Butcher - Twelve Months (2026) - Part 01');
    expect(
      renderFileTemplate('{Author} - {Title} ({Year}).{ext}', {
        authorName: 'Dan Abnett',
        title: 'Horus Rising',
        publishedYear: null,
      })
    ).toBe('Dan Abnett - Horus Rising');
  });

  it('parses Calibre metadata.opf XML', () => {
    const xml = `<?xml version="1.0" encoding="utf-8"?>
      <package xmlns="http://www.idpf.org/2007/opf">
        <metadata xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:opf="http://www.idpf.org/2007/opf">
          <dc:title>Children of Ruin</dc:title>
          <dc:creator>Adrian Tchaikovsky</dc:creator>
          <dc:identifier opf:scheme="ISBN">9781509865857</dc:identifier>
          <dc:date>2019-05-14</dc:date>
          <meta name="calibre:series" content="Children of Time"/>
          <meta name="calibre:series_index" content="2"/>
        </metadata>
      </package>`;
    const parsed = parseOpfXml(xml, 'calibre_opf');
    expect(parsed).not.toBeNull();
    expect(parsed?.title).toBe('Children of Ruin');
    expect(parsed?.authors).toEqual(['Adrian Tchaikovsky']);
    expect(parsed?.isbn13).toBe('9781509865857');
    expect(parsed?.seriesName).toBe('Children of Time');
    expect(parsed?.seriesPosition).toBe('2');
    expect(parsed?.publishedYear).toBe(2019);
  });

  it('sanitizes and renders folder templates including Year fallback and reserved names', () => {
    expect(sanitizePathSegment('2001: A Space Odyssey?')).toBe('2001_ A Space Odyssey_');
    expect(sanitizePathSegment('CON')).toBe('CON_');
    expect(
      renderFolderTemplate('{Author}/{Title} ({Year})', {
        authorName: 'Arthur C. Clarke',
        title: '2001: A Space Odyssey',
        publishedYear: 1968,
      })
    ).toBe(path.join('Arthur C. Clarke', '2001_ A Space Odyssey (1968)'));
    expect(
      renderFolderTemplate('{Author}/{Title} ({Year})', {
        authorName: 'Arthur C. Clarke',
        title: '2001: A Space Odyssey',
        publishedYear: null,
      })
    ).toBe(path.join('Arthur C. Clarke', '2001_ A Space Odyssey'));
  });
});

describe('Prowlarr / MyAnonaMouse release scoring', () => {
  it('boosts EPUB and Freeleech releases over non-EPUB or VIP', () => {
    const flEpub = scoreRelease({
      title: 'Children of Time - Adrian Tchaikovsky [EPUB]',
      mediaType: 'ebook',
      seeders: 42,
      size: 2 * 1024 * 1024,
      isFreeleech: true,
      isVip: false,
      detectedFormat: detectReleaseFormat('Children of Time - Adrian Tchaikovsky [EPUB]', 'ebook'),
      expectedTitle: 'Children of Time',
      expectedAuthor: 'Adrian Tchaikovsky',
      preferFreeleech: true,
      excludeVip: false,
    });
    const mobi = scoreRelease({
      title: 'Children of Time [MOBI]',
      mediaType: 'ebook',
      seeders: 5,
      size: 2 * 1024 * 1024,
      isFreeleech: false,
      isVip: false,
      detectedFormat: detectReleaseFormat('Children of Time [MOBI]', 'ebook'),
      expectedTitle: 'Children of Time',
      expectedAuthor: 'Adrian Tchaikovsky',
      preferFreeleech: true,
      excludeVip: false,
    });
    expect(flEpub.score).toBeGreaterThan(mobi.score);
    expect(flEpub.reasons).toContain('+25 Freeleech');
    expect(flEpub.reasons).toContain('+35 EPUB');
  });

  it('parses author and language from MAM-formatted Prowlarr titles', () => {
    expect(parseMamTitleMeta('Storm Front by Jim Butcher [ENG / EPUB] [VIP]')).toEqual({
      parsedAuthor: 'Jim Butcher',
      language: 'ENG',
    });
    expect(parseMamTitleMeta('Dune: Der Wüstenplanet by Frank Herbert [GER / M4B]')).toEqual({
      parsedAuthor: 'Frank Herbert',
      language: 'GER',
    });
    expect(extractAuthorLastName('Robert A. Heinlein')).toBe('Heinlein');
  });
});

describe('End-to-end API, Scanner & Migration tool', () => {
  it('scans existing Calibre ebooks + ABS audiobooks and builds/executes a safe migration plan', async () => {
    const root = await makeTempDir('bookdrop-e2e-');
    const ebooksDir = path.join(root, 'ebooks');
    const audiobooksDir = path.join(root, 'audiobooks');

    // Simulate Calibre ebook folder with ABS metadata.json + .original_epub
    const ebBookDir = path.join(ebooksDir, 'Adrian Tchaikovsky', 'Children of Time (106)');
    await fs.mkdir(ebBookDir, { recursive: true });
    await fs.writeFile(path.join(ebBookDir, 'Children of Time - Adrian Tchaikovsky.epub'), 'fake epub');
    await fs.writeFile(path.join(ebBookDir, 'Children of Time - Adrian Tchaikovsky.original_epub'), 'backup');
    await fs.writeFile(
      path.join(ebBookDir, 'metadata.json'),
      JSON.stringify({
        title: 'Children of Time',
        authors: ['Adrian Tchaikovsky'],
        series: ['Children of Time #1'],
        isbn: '9781447273318',
        publishedYear: '2015',
      })
    );
    await fs.writeFile(path.join(ebooksDir, 'Horus Rising - Dan Abnett.epub'), 'loose');
    await fs.writeFile(path.join(ebooksDir, 'metadata.db'), 'calibre db');

    // Simulate ABS audiobook folder
    const abBookDir = path.join(audiobooksDir, 'Dan Abnett', 'Horus Rising');
    await fs.mkdir(abBookDir, { recursive: true });
    await fs.writeFile(path.join(abBookDir, 'Horus Rising.m4b'), 'fake audio');
    await fs.writeFile(
      path.join(abBookDir, 'metadata.json'),
      JSON.stringify({
        title: 'Horus Rising',
        authors: ['Dan Abnett'],
        series: ['The Horus Heresy #1'],
      })
    );

    const parsedJson = await parseAbsMetadataJson(path.join(ebBookDir, 'metadata.json'));
    expect(parsedJson?.isbn13).toBe('9781447273318');

    const ctx = await createApp({ dbPath: ':memory:', startMonitor: false });
    try {
      // Configure roots via API
      const putRes = await ctx.app.inject({
        method: 'PUT',
        url: '/api/settings',
        payload: { ebooksDir, audiobooksDir },
      });
      expect(putRes.statusCode).toBe(200);

      // Run library scan via API
      const scanRes = await ctx.app.inject({
        method: 'POST',
        url: '/api/library/scan',
        payload: { mediaType: 'all', enrichOnline: false },
      });
      expect(scanRes.statusCode).toBe(200);
      const scanBody = scanRes.json();
      expect(scanBody.importedOrUpdated).toBe(2);
      expect(scanBody.looseFilesFlagged).toBe(1);

      // Check books endpoint
      const booksRes = await ctx.app.inject({ method: 'GET', url: '/api/books' });
      const books = booksRes.json();
      expect(books).toHaveLength(2);
      const cot = books.find((b: any) => b.title === 'Children of Time');
      expect(cot.ebookStatus).toBe('available');
      expect(cot.audiobookStatus).toBe('unmonitored');
      expect(cot.seriesName).toBe('Children of Time');

      // Generate dry-run migration plan
      const planRes = await ctx.app.inject({ method: 'GET', url: '/api/migration/plan' });
      expect(planRes.statusCode).toBe(200);
      const plan = planRes.json();
      expect(plan.summary.stripCalibreId).toBe(1);
      // .epub, .original_epub, and single-file .m4b audiobook are proposed for filename normalization
      expect(plan.summary.renameFile).toBe(3);
      expect(plan.summary.organizeLooseFile).toBe(1);
      // keepOriginalEpubBackup defaults to true, so .original_epub is preserved and only metadata.db is flagged
      expect(plan.summary.cleanupCalibreArtifact).toBe(1);

      // Execute folder rename + filename normalization + cleanup_calibre_artifact
      const idsToRun = plan.actions
        .filter(
          (a: any) =>
            a.kind === 'strip_calibre_id' ||
            a.kind === 'rename_file' ||
            a.kind === 'cleanup_calibre_artifact'
        )
        .map((a: any) => a.id);

      const execRes = await ctx.app.inject({
        method: 'POST',
        url: '/api/migration/execute',
        payload: { actionIds: idsToRun, triggerAbsScan: false },
      });
      expect(execRes.statusCode).toBe(200);
      const execBody = execRes.json();
      expect(execBody.failed).toBe(0);
      expect(execBody.succeeded).toBe(idsToRun.length);
      expect(execBody.backupDir).toBeTruthy();

      // Verify clean folder & normalized filenames follow default templates and metadata.json was preserved!
      const cleanFolder = path.join(ebooksDir, 'Adrian Tchaikovsky', 'Children of Time (2015)');
      const existsMeta = await fs
        .access(path.join(cleanFolder, 'metadata.json'))
        .then(() => true)
        .catch(() => false);
      const existsEpub = await fs
        .access(path.join(cleanFolder, 'Adrian Tchaikovsky - Children of Time (2015).epub'))
        .then(() => true)
        .catch(() => false);
      const existsBackup = await fs
        .access(path.join(cleanFolder, 'Adrian Tchaikovsky - Children of Time (2015).original_epub'))
        .then(() => true)
        .catch(() => false);
      expect(existsMeta).toBe(true);
      expect(existsEpub).toBe(true);
      expect(existsBackup).toBe(true);

      // Re-running migration plan must NOT propose re-renaming folder or files
      const planAfterRes = await ctx.app.inject({ method: 'GET', url: '/api/migration/plan' });
      expect(planAfterRes.json().summary.stripCalibreId).toBe(0);
      expect(planAfterRes.json().summary.renameFolder).toBe(0);
      expect(planAfterRes.json().summary.renameFile).toBe(0);

      // Verify built-in OPDS 1.2 catalog, search, and ebook download
      const opdsRoot = await ctx.app.inject({ method: 'GET', url: '/opds' });
      expect(opdsRoot.statusCode).toBe(200);
      expect(opdsRoot.body).toContain('Bookdrop Catalog');
      expect(opdsRoot.body).toContain('/opds/search.xml');

      const opdsSearch = await ctx.app.inject({ method: 'GET', url: '/opds/search?q=Children' });
      expect(opdsSearch.statusCode).toBe(200);
      expect(opdsSearch.body).toContain('Children of Time');
      expect(opdsSearch.body).toContain(`/opds/download/${cot.id}`);

      const opdsDownload = await ctx.app.inject({ method: 'GET', url: `/opds/download/${cot.id}` });
      expect(opdsDownload.statusCode).toBe(200);
      expect(opdsDownload.headers['content-type']).toContain('application/epub+zip');
      expect(opdsDownload.body).toBe('fake epub');

      // Verify dedicated OPDS-only app serves /opds but blocks UI/API routes
      const opdsOnlyFeed = await ctx.opdsApp.inject({ method: 'GET', url: '/opds' });
      expect(opdsOnlyFeed.statusCode).toBe(200);
      expect(opdsOnlyFeed.body).toContain('Bookdrop Catalog');
      const opdsBlockedApi = await ctx.opdsApp.inject({ method: 'GET', url: '/api/settings' });
      expect(opdsBlockedApi.statusCode).toBe(404);
    } finally {
      await Promise.all([ctx.app.close(), ctx.opdsApp.close()]);
      ctx.db.close();
    }
  });
});
