import type { MetadataSearchResult } from '@bookdrop/shared';

const HARDCOVER_ENDPOINT = 'https://api.hardcover.app/v1/graphql';

function formatAuthHeader(token: string): string {
  const trimmed = token.trim();
  return trimmed.toLowerCase().startsWith('bearer ') ? trimmed : `Bearer ${trimmed}`;
}

export class HardcoverProvider {
  public async testConnection(token: string): Promise<{ ok: boolean; message: string }> {
    if (!token.trim()) {
      return { ok: false, message: 'Hardcover API token is empty' };
    }
    try {
      // Test with a lightweight public book search so read-only / public-scoped PATs work
      // without needing private account ("me") scopes.
      const res = await fetch(HARDCOVER_ENDPOINT, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: formatAuthHeader(token),
        },
        body: JSON.stringify({
          query: `query TestSearch { search(query: "Dune", query_type: "Book", per_page: 1, page: 1) { results } }`,
        }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) {
        return { ok: false, message: `HTTP ${res.status}: ${res.statusText}` };
      }
      const json = (await res.json()) as {
        data?: { search?: { results?: unknown } };
        errors?: Array<{ message: string }>;
      };
      if (json.errors?.length) {
        return { ok: false, message: json.errors[0].message };
      }
      const rawResults = json.data?.search?.results;
      const parsed =
        typeof rawResults === 'string'
          ? (JSON.parse(rawResults) as { hits?: unknown[] })
          : (rawResults as { hits?: unknown[] } | undefined);
      const hitCount = Array.isArray(parsed?.hits) ? parsed.hits.length : 0;
      return {
        ok: true,
        message:
          hitCount > 0
            ? 'Connected to Hardcover API (public book search verified)'
            : 'Connected to Hardcover API',
      };
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : String(err) };
    }
  }

  public async search(query: string, token: string, limit = 15): Promise<MetadataSearchResult[]> {
    if (!token.trim() || !query.trim()) return [];

    const gql = `
      query SearchBooks($query: String!, $perPage: Int!) {
        search(query: $query, query_type: "Book", per_page: $perPage, page: 1) {
          results
        }
      }
    `;

    const res = await fetch(HARDCOVER_ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: formatAuthHeader(token),
      },
      body: JSON.stringify({
        query: gql,
        variables: { query: query.trim(), perPage: limit },
      }),
      signal: AbortSignal.timeout(15_000),
    });

    if (!res.ok) {
      throw new Error(`Hardcover API error: HTTP ${res.status}`);
    }

    const payload = (await res.json()) as {
      data?: { search?: { results?: string | { hits?: Array<{ document?: Record<string, unknown> }> } } };
      errors?: Array<{ message: string }>;
    };

    if (payload.errors?.length) {
      throw new Error(`Hardcover GraphQL error: ${payload.errors[0].message}`);
    }

    const rawResults = payload.data?.search?.results;
    const parsedResults =
      typeof rawResults === 'string'
        ? (JSON.parse(rawResults) as { hits?: Array<{ document?: Record<string, unknown> }> })
        : rawResults;
    const hits = parsedResults?.hits ?? [];
    const results: MetadataSearchResult[] = [];

    for (const hit of hits) {
      const doc = hit.document;
      if (!doc || !doc.title) continue;

      const isbns = Array.isArray(doc.isbns) ? doc.isbns.map(String) : [];
      const isbn13 = isbns.find((i) => i.replace(/[^0-9X]/gi, '').length === 13) ?? null;
      const isbn10 = isbns.find((i) => i.replace(/[^0-9X]/gi, '').length === 10) ?? null;

      const authors = Array.isArray(doc.author_names)
        ? doc.author_names.map(String).filter(Boolean)
        : [];

      const image = doc.image as { url?: string } | string | undefined;
      const coverUrl =
        typeof image === 'string'
          ? image
          : image && typeof image === 'object' && typeof image.url === 'string'
            ? image.url
            : null;

      const featuredSeries = doc.featured_series as
        | { series?: { name?: string }; position?: number | string }
        | undefined;
      const seriesNames = Array.isArray(doc.series_names) ? doc.series_names.map(String) : [];
      const seriesName = featuredSeries?.series?.name ?? seriesNames[0] ?? null;
      const seriesPosition =
        featuredSeries?.position != null ? String(featuredSeries.position) : null;

      const genres = Array.isArray(doc.genres)
        ? doc.genres.map(String)
        : Array.isArray(doc.tags)
          ? doc.tags.map(String).slice(0, 8)
          : [];

      results.push({
        provider: 'hardcover',
        externalId: String(doc.id ?? ''),
        title: String(doc.title),
        subtitle: typeof doc.subtitle === 'string' ? doc.subtitle : null,
        authors: authors.length ? authors : ['Unknown Author'],
        seriesName,
        seriesPosition,
        publishedYear:
          typeof doc.release_year === 'number'
            ? doc.release_year
            : typeof doc.release_year === 'string' && /^\d{4}/.test(doc.release_year)
              ? Number.parseInt(doc.release_year.slice(0, 4), 10)
              : null,
        isbn10,
        isbn13,
        asin: null,
        description: typeof doc.description === 'string' ? doc.description : null,
        coverUrl,
        genres,
        publisher: null,
        rating: typeof doc.rating === 'number' ? Math.round(doc.rating * 100) / 100 : null,
      });
    }

    return results;
  }
}
