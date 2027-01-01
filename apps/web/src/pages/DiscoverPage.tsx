import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { BookDTO, MetadataSearchResult } from '@bookdrop/shared';
import { BookOpen, Check, ChevronDown, ChevronRight, Compass, Filter, Plus, Search } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { FormatStatusBadge } from '../components/StatusBadge';
import { useToast } from '../components/ToastProvider';

function normalizeText(s: string | null | undefined): string {
  return (s ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function authorLastName(s: string | null | undefined): string {
  const parts = normalizeText(s).split(' ').filter(Boolean);
  return parts[parts.length - 1] ?? '';
}

function findExistingBook(item: MetadataSearchResult, library: BookDTO[]): BookDTO | null {
  for (const book of library) {
    if (item.provider === 'hardcover' && item.externalId && book.hardcoverId === item.externalId) {
      return book;
    }
    if (item.provider === 'openlibrary' && item.externalId && book.openlibraryId === item.externalId) {
      return book;
    }
    if (item.isbn13 && book.isbn13 && item.isbn13 === book.isbn13) {
      return book;
    }
    if (item.isbn10 && book.isbn10 && item.isbn10 === book.isbn10) {
      return book;
    }
  }

  // Fallback match by normalized title + author last name (catches backloaded books without Hardcover ID)
  const itemTitle = normalizeText(item.title);
  const itemAuthorLast = authorLastName(item.authors[0]);
  if (!itemTitle) return null;

  for (const book of library) {
    if (normalizeText(book.title) !== itemTitle) continue;
    const bookAuthorLast = authorLastName(book.authorName);
    if (!itemAuthorLast || !bookAuthorLast || itemAuthorLast === bookAuthorLast) {
      return book;
    }
  }

  return null;
}

export function DiscoverPage() {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [input, setInput] = useState('');
  const [query, setQuery] = useState('');
  const [provider, setProvider] = useState<'auto' | 'hardcover' | 'openlibrary'>('auto');
  const [monEbook, setMonEbook] = useState(true);
  const [monAudio, setMonAudio] = useState(false);
  const [hideUnidentifiable, setHideUnidentifiable] = useState(true);
  const [requireCoverArt, setRequireCoverArt] = useState(false);
  const [showHiddenStubs, setShowHiddenStubs] = useState(false);

  const { data: libraryBooks = [] } = useQuery({
    queryKey: ['books'],
    queryFn: () => api.listBooks(),
  });

  const { data, isFetching, error } = useQuery({
    queryKey: ['metadata-search', query, provider],
    queryFn: () => api.searchMetadata(query, provider),
    enabled: query.trim().length > 0,
  });

  const addMutation = useMutation({
    mutationFn: (item: MetadataSearchResult) =>
      api.addBook({
        authorName: item.authors[0] || 'Unknown Author',
        title: item.title,
        subtitle: item.subtitle,
        seriesName: item.seriesName,
        seriesPosition: item.seriesPosition,
        description: item.description,
        publishedYear: item.publishedYear,
        publisher: item.publisher,
        isbn10: item.isbn10,
        isbn13: item.isbn13,
        asin: item.asin,
        hardcoverId: item.provider === 'hardcover' ? item.externalId : null,
        openlibraryId: item.provider === 'openlibrary' ? item.externalId : null,
        coverUrl: item.coverUrl,
        genres: item.genres ?? [],
        monitoredEbook: monEbook,
        monitoredAudiobook: monAudio,
      }),
    onSuccess: (_created, item) => {
      queryClient.invalidateQueries({ queryKey: ['books'] });
      queryClient.invalidateQueries({ queryKey: ['stats'] });
      toast({ title: `Added "${item.title}" to library` });
    },
  });

  const { visibleResults, hiddenResults } = useMemo(() => {
    const visible: Array<{ item: MetadataSearchResult; existing: BookDTO | null }> = [];
    const hidden: Array<{ item: MetadataSearchResult; existing: BookDTO | null }> = [];

    for (const item of data?.results ?? []) {
      const existing = findExistingBook(item, libraryBooks);
      const isUnknownAuthor =
        item.authors.length === 0 ||
        item.authors.every((a) => !a.trim() || a.trim().toLowerCase() === 'unknown author');
      const missingCover = !item.coverUrl;

      const shouldHide =
        !existing &&
        ((hideUnidentifiable && isUnknownAuthor && missingCover) ||
          (requireCoverArt && missingCover));

      if (shouldHide) hidden.push({ item, existing });
      else visible.push({ item, existing });
    }

    return { visibleResults: visible, hiddenResults: hidden };
  }, [data?.results, libraryBooks, hideUnidentifiable, requireCoverArt]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight flex items-center gap-2">
          <Compass className="w-6 h-6 text-indigo-400" /> Discover & Add Books
        </h1>
        <p className="text-sm text-slate-400 mt-1">
          Search Hardcover (primary) or Open Library (fallback) and choose which formats to monitor.
        </p>
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          setQuery(input.trim());
        }}
        className="flex flex-wrap gap-3 items-center"
      >
        <div className="relative flex-1 min-w-[260px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Search by book title, author, series, or ISBN..."
            className="w-full bg-slate-900 border border-slate-700 rounded-lg pl-9 pr-3 py-2.5 text-sm focus:outline-none focus:border-indigo-500"
          />
        </div>
        <select
          value={provider}
          onChange={(e) => setProvider(e.target.value as any)}
          className="bg-slate-900 border border-slate-700 rounded-lg px-3 py-2.5 text-sm"
        >
          <option value="auto">Auto (Hardcover → Open Library)</option>
          <option value="hardcover">Hardcover Only</option>
          <option value="openlibrary">Open Library Only</option>
        </select>
        <button
          type="submit"
          disabled={isFetching}
          className="px-5 py-2.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-sm font-medium"
        >
          {isFetching ? 'Searching...' : 'Search'}
        </button>
      </form>

      <div className="flex flex-wrap items-center justify-between gap-4 text-sm bg-slate-900/60 border border-slate-800 rounded-lg px-4 py-3">
        <div className="flex flex-wrap items-center gap-4">
          <span className="text-slate-400 text-xs uppercase font-semibold">Monitor on Add:</span>
          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={monEbook}
              onChange={(e) => setMonEbook(e.target.checked)}
              className="rounded border-slate-700 bg-slate-950 text-indigo-500"
            />
            <span>Ebook</span>
          </label>
          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={monAudio}
              onChange={(e) => setMonAudio(e.target.checked)}
              className="rounded border-slate-700 bg-slate-950 text-indigo-500"
            />
            <span>Audiobook</span>
          </label>
        </div>

        <div className="flex flex-wrap items-center gap-4 text-xs text-slate-300">
          <span className="text-slate-500 inline-flex items-center gap-1">
            <Filter className="w-3.5 h-3.5" /> Results:
          </span>
          <label className="inline-flex items-center gap-1.5 cursor-pointer">
            <input
              type="checkbox"
              checked={hideUnidentifiable}
              onChange={(e) => setHideUnidentifiable(e.target.checked)}
            />
            <span>Hide no-author &amp; no-art stubs</span>
          </label>
          <label className="inline-flex items-center gap-1.5 cursor-pointer">
            <input
              type="checkbox"
              checked={requireCoverArt}
              onChange={(e) => setRequireCoverArt(e.target.checked)}
            />
            <span>Require cover art</span>
          </label>
        </div>
      </div>

      {data?.warning && (
        <div className="px-4 py-2.5 rounded-lg bg-amber-500/10 border border-amber-500/30 text-amber-300 text-xs">
          {data.warning}
        </div>
      )}

      {error && (
        <div className="px-4 py-3 rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-300 text-sm">
          {(error as Error).message}
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {visibleResults.map(({ item, existing }) => {
          const key = `${item.provider}:${item.externalId}`;
          return (
            <div
              key={key}
              className={`rounded-xl border p-4 flex gap-4 ${
                existing
                  ? 'border-emerald-500/30 bg-slate-900/80'
                  : 'border-slate-800 bg-slate-900/60'
              }`}
            >
              {item.coverUrl ? (
                <img
                  src={item.coverUrl}
                  alt={item.title}
                  className="w-20 h-28 object-cover rounded-md border border-slate-700 shrink-0"
                />
              ) : (
                <div className="w-20 h-28 rounded-md bg-slate-800 border border-slate-700 flex items-center justify-center text-slate-500 shrink-0">
                  <BookOpen className="w-7 h-7" />
                </div>
              )}

              <div className="flex-1 min-w-0 flex flex-col justify-between gap-2">
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <h3 className="font-semibold text-slate-100 leading-snug">{item.title}</h3>
                    <span className="text-[11px] px-1.5 py-0.5 rounded bg-slate-800 text-slate-400 uppercase shrink-0">
                      {item.provider}
                    </span>
                  </div>
                  <p className="text-xs text-indigo-300 mt-0.5">{item.authors.join(', ')}</p>
                  <div className="text-xs text-slate-400 mt-1 flex flex-wrap gap-2">
                    {item.seriesName && (
                      <span>
                        {item.seriesName}
                        {item.seriesPosition ? ` #${item.seriesPosition}` : ''}
                      </span>
                    )}
                    {item.publishedYear && <span>{item.publishedYear}</span>}
                    {item.isbn13 && <span className="font-mono">{item.isbn13}</span>}
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  {existing ? (
                    <>
                      <div className="flex flex-wrap gap-1">
                        <FormatStatusBadge
                          mediaType="ebook"
                          status={existing.ebookStatus}
                          compact
                        />
                        <FormatStatusBadge
                          mediaType="audiobook"
                          status={existing.audiobookStatus}
                          compact
                        />
                      </div>
                      <Link
                        to={`/books/${existing.id}`}
                        className="px-3 py-1.5 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 border border-emerald-500/30 text-xs font-medium inline-flex items-center gap-1.5"
                      >
                        <Check className="w-3.5 h-3.5" /> In Library — View
                      </Link>
                    </>
                  ) : (
                    <div className="w-full flex justify-end">
                      <button
                        disabled={addMutation.isPending}
                        onClick={() => addMutation.mutate(item)}
                        className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-xs font-medium inline-flex items-center gap-1.5"
                      >
                        <Plus className="w-3.5 h-3.5" /> Add to Library
                      </button>
                    </div>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {hiddenResults.length > 0 && (
        <div className="rounded-xl border border-slate-800 bg-slate-900/40 overflow-hidden">
          <button
            type="button"
            onClick={() => setShowHiddenStubs((v) => !v)}
            className="w-full px-4 py-2.5 flex items-center justify-between text-xs text-slate-400 hover:text-slate-200 hover:bg-slate-900/70"
          >
            <span className="inline-flex items-center gap-1.5 font-medium">
              {showHiddenStubs ? (
                <ChevronDown className="w-4 h-4" />
              ) : (
                <ChevronRight className="w-4 h-4" />
              )}
              {showHiddenStubs ? 'Hide' : 'Show'} {hiddenResults.length} incomplete / stub result
              {hiddenResults.length === 1 ? '' : 's'} (missing author or cover art)
            </span>
          </button>

          {showHiddenStubs && (
            <div className="p-4 pt-2 grid grid-cols-1 md:grid-cols-2 gap-3 border-t border-slate-800/80">
              {hiddenResults.map(({ item }) => {
                const key = `${item.provider}:${item.externalId}`;
                return (
                  <div
                    key={key}
                    className="rounded-lg border border-slate-800/80 bg-slate-950/60 p-3 flex items-center justify-between gap-3 opacity-75"
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-slate-200 truncate">{item.title}</div>
                      <div className="text-xs text-slate-400 truncate">
                        {item.authors.join(', ')}
                        {item.publishedYear ? ` · ${item.publishedYear}` : ''}
                      </div>
                    </div>
                    <button
                      disabled={addMutation.isPending}
                      onClick={() => addMutation.mutate(item)}
                      className="px-2.5 py-1 rounded-md bg-slate-800 hover:bg-indigo-600 text-xs font-medium shrink-0"
                    >
                      + Add
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
