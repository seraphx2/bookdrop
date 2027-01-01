import type { MetadataSearchResult } from '@bookdrop/shared';

export class OpenLibraryProvider {
  public async search(query: string, limit = 15): Promise<MetadataSearchResult[]> {
    if (!query.trim()) return [];

    const url = new URL('https://openlibrary.org/search.json');
    url.searchParams.set('q', query.trim());
    url.searchParams.set('limit', String(limit));
    url.searchParams.set(
      'fields',
      'key,title,subtitle,author_name,first_publish_year,isbn,cover_i,publisher,subject,ratings_average'
    );

    const res = await fetch(url.toString(), {
      headers: {
        'User-Agent': 'Bookdrop/0.1.0 (self-hosted library manager)',
      },
      signal: AbortSignal.timeout(15_000),
    });

    if (!res.ok) {
      throw new Error(`Open Library error: HTTP ${res.status}`);
    }

    const payload = (await res.json()) as {
      docs?: Array<Record<string, unknown>>;
    };

    const docs = payload.docs ?? [];
    return docs
      .filter((d) => typeof d.title === 'string' && d.title.trim().length > 0)
      .map((doc) => {
        const isbns = Array.isArray(doc.isbn) ? doc.isbn.map(String) : [];
        const isbn13 = isbns.find((i) => i.replace(/[^0-9X]/gi, '').length === 13) ?? null;
        const isbn10 = isbns.find((i) => i.replace(/[^0-9X]/gi, '').length === 10) ?? null;
        const authors = Array.isArray(doc.author_name)
          ? doc.author_name.map(String).filter(Boolean)
          : ['Unknown Author'];
        const coverId = typeof doc.cover_i === 'number' ? doc.cover_i : null;
        const publishers = Array.isArray(doc.publisher) ? doc.publisher.map(String) : [];
        const subjects = Array.isArray(doc.subject) ? doc.subject.map(String).slice(0, 8) : [];

        return {
          provider: 'openlibrary',
          externalId: String(doc.key ?? '').replace(/^\/works\//, ''),
          title: String(doc.title),
          subtitle: typeof doc.subtitle === 'string' ? doc.subtitle : null,
          authors,
          seriesName: null,
          seriesPosition: null,
          publishedYear:
            typeof doc.first_publish_year === 'number' ? doc.first_publish_year : null,
          isbn10,
          isbn13,
          asin: null,
          description: null,
          coverUrl: coverId ? `https://covers.openlibrary.org/b/id/${coverId}-L.jpg` : null,
          genres: subjects,
          publisher: publishers[0] ?? null,
          rating:
            typeof doc.ratings_average === 'number'
              ? Math.round(doc.ratings_average * 100) / 100
              : null,
        } satisfies MetadataSearchResult;
      });
  }
}
