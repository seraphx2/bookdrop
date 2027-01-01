import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { BookDTO } from '@bookdrop/shared';
import type { BookdropDatabase } from '../db/database.js';
import { EBOOK_EXTS } from '../services/libraryScanner.js';
import type { SettingsService } from '../services/settingsService.js';

const MIME_BY_EXT: Record<string, string> = {
  '.epub': 'application/epub+zip',
  '.pdf': 'application/pdf',
  '.mobi': 'application/x-mobipocket-ebook',
  '.azw3': 'application/vnd.amazon.ebook',
  '.azw': 'application/vnd.amazon.ebook',
  '.fb2': 'application/x-fictionbook+xml',
  '.cbz': 'application/vnd.comicbook+zip',
  '.cbr': 'application/vnd.comicbook-rar',
};

const FORMAT_PRIORITY = ['.epub', '.azw3', '.mobi', '.pdf', '.fb2', '.cbz', '.cbr'];

function xmlEscape(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function toIsoDate(raw: string | null | undefined): string {
  if (!raw) return new Date().toISOString();
  const d = new Date(raw.includes('T') ? raw : `${raw.replace(' ', 'T')}Z`);
  return Number.isNaN(d.getTime()) ? new Date().toISOString() : d.toISOString();
}

export async function findPrimaryEbookFile(book: BookDTO): Promise<{ fullPath: string; ext: string; fileName: string } | null> {
  const ebookRecords = book.files.filter(
    (f) => f.mediaType === 'ebook' && f.fileStatus !== 'missing_on_disk'
  );
  for (const rec of ebookRecords) {
    const dir = path.join(rec.rootPath, rec.relativePath);
    let stat;
    try {
      stat = await fsp.stat(dir);
    } catch {
      continue;
    }
    if (stat.isFile()) {
      const ext = path.extname(dir).toLowerCase();
      return { fullPath: dir, ext, fileName: path.basename(dir) };
    }
    const entries = await fsp.readdir(dir, { withFileTypes: true }).catch(() => []);
    const candidates = entries
      .filter((e) => e.isFile() && EBOOK_EXTS.has(path.extname(e.name).toLowerCase()))
      .map((e) => ({
        fullPath: path.join(dir, e.name),
        ext: path.extname(e.name).toLowerCase(),
        fileName: e.name,
      }))
      .sort((a, b) => {
        const ia = FORMAT_PRIORITY.indexOf(a.ext);
        const ib = FORMAT_PRIORITY.indexOf(b.ext);
        return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
      });
    if (candidates.length > 0) return candidates[0];
  }
  return null;
}

function renderFeedShell(params: {
  id: string;
  title: string;
  selfHref: string;
  updated?: string;
  entriesXml: string;
}): string {
  const updated = params.updated ?? new Date().toISOString();
  return `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom"
      xmlns:dc="http://purl.org/dc/terms/"
      xmlns:opds="http://opds-spec.org/2010/catalog">
  <id>${xmlEscape(params.id)}</id>
  <title>${xmlEscape(params.title)}</title>
  <updated>${xmlEscape(updated)}</updated>
  <author>
    <name>Bookdrop</name>
  </author>
  <link rel="self" href="${xmlEscape(params.selfHref)}" type="application/atom+xml;profile=opds-catalog;kind=acquisition"/>
  <link rel="start" href="/opds" type="application/atom+xml;profile=opds-catalog;kind=navigation"/>
  <link rel="search" href="/opds/search.xml" type="application/opensearchdescription+xml"/>
${params.entriesXml}
</feed>`;
}

function renderBookEntry(book: BookDTO): string {
  const primaryFile = book.files.find((f) => f.mediaType === 'ebook' && f.fileStatus !== 'missing_on_disk');
  const ext = primaryFile ? `.${primaryFile.format.toLowerCase()}` : '.epub';
  const mime = MIME_BY_EXT[ext] ?? 'application/epub+zip';
  const summary = (book.description ?? '').replace(/<[^>]+>/g, '').trim();
  const seriesLine = book.seriesName
    ? `${book.seriesName}${book.seriesPosition ? ` #${book.seriesPosition}` : ''}`
    : '';
  const displaySummary = [seriesLine ? `Series: ${seriesLine}` : '', summary]
    .filter(Boolean)
    .join('\n\n');

  const coverHref = `/opds/cover/${book.id}?v=${encodeURIComponent(book.updatedAt)}`;
  const downloadHref = `/opds/download/${book.id}`;

  return `  <entry>
    <title>${xmlEscape(book.title)}</title>
    <id>urn:bookdrop:book:${book.id}</id>
    <updated>${xmlEscape(toIsoDate(book.updatedAt))}</updated>
    <author>
      <name>${xmlEscape(book.authorName)}</name>
    </author>${book.publishedYear ? `\n    <dc:issued>${book.publishedYear}</dc:issued>` : ''}${
      book.publisher ? `\n    <dc:publisher>${xmlEscape(book.publisher)}</dc:publisher>` : ''
    }${
      book.isbn13 ? `\n    <dc:identifier>urn:isbn:${xmlEscape(book.isbn13)}</dc:identifier>` : ''
    }${
      displaySummary ? `\n    <summary type="text">${xmlEscape(displaySummary)}</summary>` : ''
    }
    <link rel="http://opds-spec.org/image" href="${xmlEscape(coverHref)}" type="image/jpeg"/>
    <link rel="http://opds-spec.org/image/thumbnail" href="${xmlEscape(coverHref)}" type="image/jpeg"/>
    <link rel="http://opds-spec.org/acquisition" href="${xmlEscape(downloadHref)}" type="${xmlEscape(mime)}"/>
  </entry>`;
}

export function registerOpdsRoutes(
  app: FastifyInstance,
  db: BookdropDatabase,
  settings: SettingsService
): void {
  const checkAuth = async (req: FastifyRequest, reply: FastifyReply): Promise<boolean> => {
    const cfg = settings.get();
    if (!cfg.opdsEnabled) {
      reply.code(404).send('OPDS feed is disabled in Bookdrop Settings.');
      return false;
    }
    if (cfg.opdsUsername && cfg.opdsPassword) {
      const header = req.headers.authorization || '';
      const expected = `Basic ${Buffer.from(`${cfg.opdsUsername}:${cfg.opdsPassword}`).toString('base64')}`;
      if (header !== expected) {
        reply
          .code(401)
          .header('WWW-Authenticate', 'Basic realm="Bookdrop OPDS"')
          .send('Authentication required');
        return false;
      }
    }
    return true;
  };

  const getAvailableEbooks = (search?: string, authorId?: number): BookDTO[] => {
    return db
      .listBooks({ search, authorId, mediaType: 'ebook', status: 'available' })
      .filter((b) => b.files.some((f) => f.mediaType === 'ebook' && f.fileStatus !== 'missing_on_disk'));
  };

  // OpenSearch descriptor (enables native search inside KOReader / PocketBook OPDS)
  app.get('/opds/search.xml', async (req, reply) => {
    if (!(await checkAuth(req, reply))) return;
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<OpenSearchDescription xmlns="http://a9.com/-/spec/opensearch/1.1/">
  <ShortName>Bookdrop</ShortName>
  <Description>Search Bookdrop Ebook Library</Description>
  <InputEncoding>UTF-8</InputEncoding>
  <OutputEncoding>UTF-8</OutputEncoding>
  <Url type="application/atom+xml;profile=opds-catalog;kind=acquisition" template="/opds/search?q={searchTerms}"/>
</OpenSearchDescription>`;
    return reply.type('application/opensearchdescription+xml; charset=utf-8').send(xml);
  });

  // Root navigation catalog
  app.get('/opds', async (req, reply) => {
    if (!(await checkAuth(req, reply))) return;
    const ebooks = getAvailableEbooks();
    const authorCount = new Set(ebooks.map((b) => b.authorId)).size;
    const seriesCount = new Set(ebooks.map((b) => b.seriesName).filter(Boolean)).size;
    const now = new Date().toISOString();

    const entriesXml = `  <entry>
    <title>All Ebooks (${ebooks.length})</title>
    <id>urn:bookdrop:nav:all</id>
    <updated>${now}</updated>
    <content type="text">Browse all available ebooks alphabetically</content>
    <link rel="subsection" href="/opds/books" type="application/atom+xml;profile=opds-catalog;kind=acquisition"/>
  </entry>
  <entry>
    <title>Recently Added</title>
    <id>urn:bookdrop:nav:recent</id>
    <updated>${now}</updated>
    <content type="text">Newest ebooks added to Bookdrop</content>
    <link rel="subsection" href="/opds/recent" type="application/atom+xml;profile=opds-catalog;kind=acquisition"/>
  </entry>
  <entry>
    <title>By Author (${authorCount})</title>
    <id>urn:bookdrop:nav:authors</id>
    <updated>${now}</updated>
    <content type="text">Browse ebooks grouped by author</content>
    <link rel="subsection" href="/opds/authors" type="application/atom+xml;profile=opds-catalog;kind=navigation"/>
  </entry>
  <entry>
    <title>By Series (${seriesCount})</title>
    <id>urn:bookdrop:nav:series</id>
    <updated>${now}</updated>
    <content type="text">Browse ebooks grouped by series</content>
    <link rel="subsection" href="/opds/series" type="application/atom+xml;profile=opds-catalog;kind=navigation"/>
  </entry>`;

    const xml = renderFeedShell({
      id: 'urn:bookdrop:root',
      title: 'Bookdrop Catalog',
      selfHref: '/opds',
      updated: now,
      entriesXml,
    });
    return reply.type('application/atom+xml;profile=opds-catalog;kind=navigation; charset=utf-8').send(xml);
  });

  // All ebooks
  app.get('/opds/books', async (req, reply) => {
    if (!(await checkAuth(req, reply))) return;
    const ebooks = getAvailableEbooks().sort((a, b) => a.title.localeCompare(b.title));
    const xml = renderFeedShell({
      id: 'urn:bookdrop:books',
      title: 'All Ebooks',
      selfHref: '/opds/books',
      entriesXml: ebooks.map(renderBookEntry).join('\n'),
    });
    return reply.type('application/atom+xml;profile=opds-catalog;kind=acquisition; charset=utf-8').send(xml);
  });

  // Recently added
  app.get('/opds/recent', async (req, reply) => {
    if (!(await checkAuth(req, reply))) return;
    const ebooks = getAvailableEbooks()
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, 50);
    const xml = renderFeedShell({
      id: 'urn:bookdrop:recent',
      title: 'Recently Added Ebooks',
      selfHref: '/opds/recent',
      entriesXml: ebooks.map(renderBookEntry).join('\n'),
    });
    return reply.type('application/atom+xml;profile=opds-catalog;kind=acquisition; charset=utf-8').send(xml);
  });

  // Authors index
  app.get('/opds/authors', async (req, reply) => {
    if (!(await checkAuth(req, reply))) return;
    const ebooks = getAvailableEbooks();
    const counts = new Map<number, { name: string; count: number }>();
    for (const b of ebooks) {
      const cur = counts.get(b.authorId) ?? { name: b.authorName, count: 0 };
      cur.count += 1;
      counts.set(b.authorId, cur);
    }
    const now = new Date().toISOString();
    const entriesXml = [...counts.entries()]
      .sort((a, b) => a[1].name.localeCompare(b[1].name))
      .map(
        ([authorId, info]) => `  <entry>
    <title>${xmlEscape(info.name)} (${info.count})</title>
    <id>urn:bookdrop:author:${authorId}</id>
    <updated>${now}</updated>
    <link rel="subsection" href="/opds/authors/${authorId}" type="application/atom+xml;profile=opds-catalog;kind=acquisition"/>
  </entry>`
      )
      .join('\n');

    const xml = renderFeedShell({
      id: 'urn:bookdrop:authors',
      title: 'Authors',
      selfHref: '/opds/authors',
      updated: now,
      entriesXml,
    });
    return reply.type('application/atom+xml;profile=opds-catalog;kind=navigation; charset=utf-8').send(xml);
  });

  // Books by author
  app.get('/opds/authors/:id', async (req, reply) => {
    if (!(await checkAuth(req, reply))) return;
    const authorId = Number.parseInt((req.params as { id: string }).id, 10);
    const ebooks = getAvailableEbooks(undefined, authorId);
    const authorName = ebooks[0]?.authorName ?? 'Author';
    const xml = renderFeedShell({
      id: `urn:bookdrop:author:${authorId}`,
      title: authorName,
      selfHref: `/opds/authors/${authorId}`,
      entriesXml: ebooks.map(renderBookEntry).join('\n'),
    });
    return reply.type('application/atom+xml;profile=opds-catalog;kind=acquisition; charset=utf-8').send(xml);
  });

  // Series index
  app.get('/opds/series', async (req, reply) => {
    if (!(await checkAuth(req, reply))) return;
    const ebooks = getAvailableEbooks().filter((b) => b.seriesName);
    const counts = new Map<string, number>();
    for (const b of ebooks) {
      const s = b.seriesName!;
      counts.set(s, (counts.get(s) ?? 0) + 1);
    }
    const now = new Date().toISOString();
    const entriesXml = [...counts.entries()]
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(
        ([name, count]) => `  <entry>
    <title>${xmlEscape(name)} (${count})</title>
    <id>urn:bookdrop:series:${xmlEscape(name)}</id>
    <updated>${now}</updated>
    <link rel="subsection" href="/opds/series/${encodeURIComponent(name)}" type="application/atom+xml;profile=opds-catalog;kind=acquisition"/>
  </entry>`
      )
      .join('\n');

    const xml = renderFeedShell({
      id: 'urn:bookdrop:series',
      title: 'Series',
      selfHref: '/opds/series',
      updated: now,
      entriesXml,
    });
    return reply.type('application/atom+xml;profile=opds-catalog;kind=navigation; charset=utf-8').send(xml);
  });

  // Books in a series
  app.get('/opds/series/:name', async (req, reply) => {
    if (!(await checkAuth(req, reply))) return;
    const seriesName = decodeURIComponent((req.params as { name: string }).name);
    const ebooks = getAvailableEbooks()
      .filter((b) => b.seriesName?.toLowerCase() === seriesName.toLowerCase())
      .sort(
        (a, b) =>
          (Number.parseFloat(a.seriesPosition ?? '9999') || 9999) -
          (Number.parseFloat(b.seriesPosition ?? '9999') || 9999)
      );
    const xml = renderFeedShell({
      id: `urn:bookdrop:series:${seriesName}`,
      title: seriesName,
      selfHref: `/opds/series/${encodeURIComponent(seriesName)}`,
      entriesXml: ebooks.map(renderBookEntry).join('\n'),
    });
    return reply.type('application/atom+xml;profile=opds-catalog;kind=acquisition; charset=utf-8').send(xml);
  });

  // Search feed
  app.get('/opds/search', async (req, reply) => {
    if (!(await checkAuth(req, reply))) return;
    const q = ((req.query as { q?: string }).q ?? '').trim();
    const ebooks = q ? getAvailableEbooks(q) : [];
    const xml = renderFeedShell({
      id: `urn:bookdrop:search:${q}`,
      title: `Search: ${q}`,
      selfHref: `/opds/search?q=${encodeURIComponent(q)}`,
      entriesXml: ebooks.map(renderBookEntry).join('\n'),
    });
    return reply.type('application/atom+xml;profile=opds-catalog;kind=acquisition; charset=utf-8').send(xml);
  });

  // Self-contained OPDS cover endpoint (so reverse proxies exposing only /opds/* still serve covers)
  app.get('/opds/cover/:bookId', async (req, reply) => {
    if (!(await checkAuth(req, reply))) return;
    const bookId = Number.parseInt((req.params as { bookId: string }).bookId, 10);
    const book = db.getBookById(bookId);
    if (!book) return reply.code(404).send('Book not found');

    if (book.coverUrl) {
      return reply.redirect(book.coverUrl);
    }

    const coverNames = [
      { file: 'cover.jpg', mime: 'image/jpeg' },
      { file: 'cover.jpeg', mime: 'image/jpeg' },
      { file: 'cover.png', mime: 'image/png' },
      { file: 'cover.webp', mime: 'image/webp' },
    ];
    for (const f of book.files) {
      const dir = path.join(f.rootPath, f.relativePath);
      for (const c of coverNames) {
        const full = path.join(dir, c.file);
        if (fs.existsSync(full)) {
          const bytes = fs.readFileSync(full);
          return reply
            .header('Content-Type', c.mime)
            .header('Cache-Control', 'public, max-age=3600')
            .send(bytes);
        }
      }
    }

    return reply.code(404).send('No cover available');
  });

  // Ebook acquisition / download endpoint
  app.get('/opds/download/:bookId', async (req, reply) => {
    if (!(await checkAuth(req, reply))) return;
    const bookId = Number.parseInt((req.params as { bookId: string }).bookId, 10);
    const book = db.getBookById(bookId);
    if (!book) return reply.code(404).send('Book not found');

    const file = await findPrimaryEbookFile(book);
    if (!file) return reply.code(404).send('Ebook file not found on disk');

    const mime = MIME_BY_EXT[file.ext] ?? 'application/octet-stream';
    const safeDownloadName = file.fileName.replace(/["\\/\r\n]/g, '_');
    const stream = fs.createReadStream(file.fullPath);

    return reply
      .header('Content-Type', mime)
      .header('Content-Disposition', `attachment; filename="${safeDownloadName}"`)
      .send(stream);
  });
}
