import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { BookDTO, MetadataSearchResult } from '@bookdrop/shared';
import { BookOpen, Check, Info, Search, Sparkles, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api } from '../api';
import { BookCover } from './BookCover';
import { useToast } from './ToastProvider';

type FieldKey =
  | 'externalId'
  | 'coverUrl'
  | 'title'
  | 'subtitle'
  | 'authorName'
  | 'series'
  | 'publishedYear'
  | 'publisher'
  | 'isbn13'
  | 'isbn10'
  | 'description'
  | 'genres';

interface FieldRow {
  key: FieldKey;
  label: string;
  currentDisplay: string;
  candidateDisplay: string;
  hasCandidate: boolean;
  isCurrentEmpty: boolean;
}

function stripHtml(text: string | null | undefined): string {
  if (!text) return '';
  return text.replace(/<[^>]+>/g, '').trim();
}

export function MetadataEnrichModal({
  book,
  onClose,
}: {
  book: BookDTO;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [queryInput, setQueryInput] = useState(book.isbn13 || book.title);
  const [submittedQuery, setSubmittedQuery] = useState(book.isbn13 || book.title);
  const [provider, setProvider] = useState<'auto' | 'hardcover' | 'openlibrary'>('auto');
  const [selectedCandidate, setSelectedCandidate] = useState<MetadataSearchResult | null>(null);
  const [checkedFields, setCheckedFields] = useState<Set<FieldKey>>(new Set());
  const [showStubs, setShowStubs] = useState(false);

  const { data, isFetching, error } = useQuery({
    queryKey: ['enrich-candidates', submittedQuery, provider],
    queryFn: () => api.searchMetadata(submittedQuery, provider),
    enabled: submittedQuery.trim().length > 0,
  });

  const allCandidates = data?.results ?? [];
  const cleanCandidates = allCandidates.filter((c) => {
    const unknownAuthor =
      c.authors.length === 0 ||
      c.authors.every((a) => !a.trim() || a.trim().toLowerCase() === 'unknown author');
    return !(unknownAuthor && !c.coverUrl);
  });
  const stubCount = allCandidates.length - cleanCandidates.length;
  const displayedCandidates =
    showStubs || cleanCandidates.length === 0 ? allCandidates : cleanCandidates;

  // Auto-select first clean candidate when results arrive
  useEffect(() => {
    const first = cleanCandidates[0] ?? allCandidates[0] ?? null;
    setSelectedCandidate(first);
  }, [data]);

  const buildRows = (cand: MetadataSearchResult): FieldRow[] => {
    const candSeries = cand.seriesName
      ? `${cand.seriesName}${cand.seriesPosition ? ` #${cand.seriesPosition}` : ''}`
      : '';
    const curSeries = book.seriesName
      ? `${book.seriesName}${book.seriesPosition ? ` #${book.seriesPosition}` : ''}`
      : '';

    const curDesc = stripHtml(book.description);
    const candDesc = stripHtml(cand.description);

    return [
      {
        key: 'externalId',
        label: cand.provider === 'hardcover' ? 'Hardcover ID' : 'Open Library ID',
        currentDisplay:
          cand.provider === 'hardcover' ? book.hardcoverId || '—' : book.openlibraryId || '—',
        candidateDisplay: cand.externalId || '—',
        hasCandidate: Boolean(cand.externalId),
        isCurrentEmpty:
          cand.provider === 'hardcover' ? !book.hardcoverId : !book.openlibraryId,
      },
      {
        key: 'coverUrl',
        label: 'Cover Image (Bookdrop UI)',
        currentDisplay: book.coverUrl ? 'Remote URL set' : 'Local cover.jpg (if present)',
        candidateDisplay: cand.coverUrl ? 'Remote cover available' : '—',
        hasCandidate: Boolean(cand.coverUrl),
        isCurrentEmpty: !book.coverUrl,
      },
      {
        key: 'title',
        label: 'Title',
        currentDisplay: book.title || '—',
        candidateDisplay: cand.title || '—',
        hasCandidate: Boolean(cand.title),
        isCurrentEmpty: !book.title,
      },
      {
        key: 'subtitle',
        label: 'Subtitle',
        currentDisplay: book.subtitle || '—',
        candidateDisplay: cand.subtitle || '—',
        hasCandidate: Boolean(cand.subtitle),
        isCurrentEmpty: !book.subtitle,
      },
      {
        key: 'authorName',
        label: 'Author',
        currentDisplay: book.authorName || '—',
        candidateDisplay: cand.authors[0] || '—',
        hasCandidate: Boolean(cand.authors[0]),
        isCurrentEmpty: !book.authorName,
      },
      {
        key: 'series',
        label: 'Series & Position',
        currentDisplay: curSeries || '—',
        candidateDisplay: candSeries || '—',
        hasCandidate: Boolean(cand.seriesName),
        isCurrentEmpty: !book.seriesName,
      },
      {
        key: 'publishedYear',
        label: 'Published Year',
        currentDisplay: book.publishedYear ? String(book.publishedYear) : '—',
        candidateDisplay: cand.publishedYear ? String(cand.publishedYear) : '—',
        hasCandidate: Boolean(cand.publishedYear),
        isCurrentEmpty: !book.publishedYear,
      },
      {
        key: 'publisher',
        label: 'Publisher',
        currentDisplay: book.publisher || '—',
        candidateDisplay: cand.publisher || '—',
        hasCandidate: Boolean(cand.publisher),
        isCurrentEmpty: !book.publisher,
      },
      {
        key: 'isbn13',
        label: 'ISBN-13',
        currentDisplay: book.isbn13 || '—',
        candidateDisplay: cand.isbn13 || '—',
        hasCandidate: Boolean(cand.isbn13),
        isCurrentEmpty: !book.isbn13,
      },
      {
        key: 'isbn10',
        label: 'ISBN-10',
        currentDisplay: book.isbn10 || '—',
        candidateDisplay: cand.isbn10 || '—',
        hasCandidate: Boolean(cand.isbn10),
        isCurrentEmpty: !book.isbn10,
      },
      {
        key: 'genres',
        label: 'Genres / Tags',
        currentDisplay: book.genres.length ? book.genres.slice(0, 6).join(', ') : '—',
        candidateDisplay: cand.genres?.length ? cand.genres.slice(0, 6).join(', ') : '—',
        hasCandidate: Boolean(cand.genres?.length),
        isCurrentEmpty: book.genres.length === 0,
      },
      {
        key: 'description',
        label: 'Description',
        currentDisplay: curDesc ? `${curDesc.slice(0, 140)}${curDesc.length > 140 ? '…' : ''}` : '—',
        candidateDisplay: candDesc
          ? `${candDesc.slice(0, 140)}${candDesc.length > 140 ? '…' : ''}`
          : '—',
        hasCandidate: Boolean(candDesc),
        isCurrentEmpty: !curDesc,
      },
    ];
  };

  // Pre-check only missing fields + external ID whenever candidate changes (never clobbering existing fields by default)
  useEffect(() => {
    if (!selectedCandidate) {
      setCheckedFields(new Set());
      return;
    }
    const rows = buildRows(selectedCandidate);
    const defaults = new Set<FieldKey>();
    for (const r of rows) {
      if (r.hasCandidate && (r.key === 'externalId' || (r.isCurrentEmpty && r.key !== 'coverUrl'))) {
        defaults.add(r.key);
      }
    }
    setCheckedFields(defaults);
  }, [selectedCandidate]);

  const applyMutation = useMutation({
    mutationFn: () => {
      if (!selectedCandidate) throw new Error('No candidate selected');
      const patch: Record<string, unknown> = {};
      if (checkedFields.has('externalId')) {
        if (selectedCandidate.provider === 'hardcover') {
          patch.hardcoverId = selectedCandidate.externalId;
        } else {
          patch.openlibraryId = selectedCandidate.externalId;
        }
      }
      if (checkedFields.has('coverUrl') && selectedCandidate.coverUrl) {
        patch.coverUrl = selectedCandidate.coverUrl;
      }
      if (checkedFields.has('title') && selectedCandidate.title) {
        patch.title = selectedCandidate.title;
      }
      if (checkedFields.has('subtitle')) {
        patch.subtitle = selectedCandidate.subtitle ?? null;
      }
      if (checkedFields.has('authorName') && selectedCandidate.authors[0]) {
        patch.authorName = selectedCandidate.authors[0];
      }
      if (checkedFields.has('series')) {
        patch.seriesName = selectedCandidate.seriesName ?? null;
        patch.seriesPosition = selectedCandidate.seriesPosition ?? null;
      }
      if (checkedFields.has('publishedYear')) {
        patch.publishedYear = selectedCandidate.publishedYear ?? null;
      }
      if (checkedFields.has('publisher')) {
        patch.publisher = selectedCandidate.publisher ?? null;
      }
      if (checkedFields.has('isbn13')) {
        patch.isbn13 = selectedCandidate.isbn13 ?? null;
      }
      if (checkedFields.has('isbn10')) {
        patch.isbn10 = selectedCandidate.isbn10 ?? null;
      }
      if (checkedFields.has('genres') && selectedCandidate.genres) {
        patch.genres = selectedCandidate.genres;
      }
      if (checkedFields.has('description')) {
        patch.description = selectedCandidate.description ?? null;
      }
      return api.applyBookMetadata(book.id, patch);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['book', book.id] });
      queryClient.invalidateQueries({ queryKey: ['books'] });
      toast({
        title: 'Metadata updated',
        description: `Loaded ${checkedFields.size} field(s) into "${book.title}".`,
      });
      onClose();
    },
  });

  const rows = selectedCandidate ? buildRows(selectedCandidate) : [];

  const toggleField = (k: FieldKey) => {
    setCheckedFields((prev) => {
      const next = new Set(prev);
      if (next.has(k)) next.delete(k);
      else next.add(k);
      return next;
    });
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-slate-900 border border-slate-700/80 rounded-xl w-full max-w-6xl max-h-[90vh] flex flex-col shadow-2xl">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold flex items-center gap-2">
              <Sparkles className="w-5 h-5 text-violet-400" /> Enrich Metadata (Hardcover / Open Library)
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Pick a match and choose which individual fields to load into Bookdrop.
            </p>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Search bar */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setSubmittedQuery(queryInput.trim());
          }}
          className="px-5 py-3 border-b border-slate-800 flex flex-wrap items-center gap-2.5 bg-slate-900/90"
        >
          <input
            value={queryInput}
            onChange={(e) => setQueryInput(e.target.value)}
            placeholder="Search by title, author, or ISBN..."
            className="flex-1 min-w-[240px] bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-sm focus:outline-none focus:border-violet-500"
          />
          <select
            value={provider}
            onChange={(e) => setProvider(e.target.value as any)}
            className="bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-sm"
          >
            <option value="auto">Auto (Hardcover → Open Library)</option>
            <option value="hardcover">Hardcover Only</option>
            <option value="openlibrary">Open Library Only</option>
          </select>
          <button
            type="submit"
            disabled={isFetching}
            className="px-3.5 py-1.5 rounded-lg bg-violet-600 hover:bg-violet-500 text-sm font-medium inline-flex items-center gap-1.5"
          >
            <Search className="w-4 h-4" />
            {isFetching ? 'Searching...' : 'Search'}
          </button>
          {book.isbn13 && queryInput !== book.title && (
            <button
              type="button"
              onClick={() => {
                setQueryInput(book.title);
                setSubmittedQuery(book.title);
              }}
              className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-slate-300"
            >
              Search Title Instead
            </button>
          )}
        </form>

        {/* Storage clarity callout */}
        <div className="mx-5 mt-3 px-3.5 py-2 rounded-lg bg-slate-950/80 border border-slate-800 text-xs text-slate-400 flex items-center gap-2">
          <Info className="w-4 h-4 text-sky-400 shrink-0" />
          <span>
            Saved <strong className="text-slate-200">only in Bookdrop&apos;s SQLite database</strong> — your existing Audiobookshelf{' '}
            <code className="text-slate-300">metadata.json</code> and <code className="text-slate-300">cover.jpg</code> files on disk are never modified.
          </span>
        </div>

        {/* Main split body */}
        <div className="flex-1 min-h-0 grid grid-cols-1 md:grid-cols-12 gap-0 overflow-hidden mt-3 border-t border-slate-800">
          {/* Left: Candidates list */}
          <div className="md:col-span-4 border-r border-slate-800 overflow-y-auto p-3 space-y-2">
            <div className="text-[11px] uppercase font-semibold text-slate-400 px-1 flex items-center justify-between">
              <span>
                Matches ({displayedCandidates.length})
                {data?.providerUsed ? ` · ${data.providerUsed}` : ''}
              </span>
              {stubCount > 0 && cleanCandidates.length > 0 && (
                <button
                  type="button"
                  onClick={() => setShowStubs((v) => !v)}
                  className="normal-case font-normal text-indigo-400 hover:underline"
                >
                  {showStubs ? 'Hide stubs' : `+${stubCount} stubs`}
                </button>
              )}
            </div>

            {error && (
              <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/30 text-xs text-rose-300">
                {(error as Error).message}
              </div>
            )}

            {isFetching ? (
              <div className="py-10 text-center text-xs text-slate-400">Searching metadata...</div>
            ) : !displayedCandidates.length ? (
              <div className="py-10 text-center text-xs text-slate-500">
                No matches found. Try searching by title only.
              </div>
            ) : (
              displayedCandidates.map((cand) => {
                const active =
                  selectedCandidate?.provider === cand.provider &&
                  selectedCandidate?.externalId === cand.externalId;
                return (
                  <button
                    key={`${cand.provider}:${cand.externalId}`}
                    type="button"
                    onClick={() => setSelectedCandidate(cand)}
                    className={`w-full text-left p-2.5 rounded-lg border flex gap-3 transition-colors ${
                      active
                        ? 'bg-violet-600/20 border-violet-500/50'
                        : 'bg-slate-950/60 border-slate-800 hover:border-slate-700'
                    }`}
                  >
                    {cand.coverUrl ? (
                      <img
                        src={cand.coverUrl}
                        alt={cand.title}
                        className="w-11 h-16 object-cover rounded border border-slate-700 shrink-0"
                      />
                    ) : (
                      <div className="w-11 h-16 rounded bg-slate-800 flex items-center justify-center text-slate-500 shrink-0">
                        <BookOpen className="w-4 h-4" />
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-semibold text-slate-100 line-clamp-2">
                        {cand.title}
                      </div>
                      <div className="text-[11px] text-indigo-300 truncate mt-0.5">
                        {cand.authors.join(', ')}
                      </div>
                      <div className="text-[11px] text-slate-500 mt-0.5 flex flex-wrap gap-1.5">
                        {cand.publishedYear && <span>{cand.publishedYear}</span>}
                        {cand.seriesName && (
                          <span className="truncate">
                            · {cand.seriesName}
                            {cand.seriesPosition ? ` #${cand.seriesPosition}` : ''}
                          </span>
                        )}
                      </div>
                    </div>
                  </button>
                );
              })
            )}
          </div>

          {/* Right: Field-by-field picker */}
          <div className="md:col-span-8 overflow-y-auto p-4 space-y-4">
            {!selectedCandidate ? (
              <div className="py-16 text-center text-sm text-slate-500">
                Select a search match on the left to compare fields.
              </div>
            ) : (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-3">
                    <div className="flex items-center gap-2 text-xs text-slate-400">
                      <div className="text-center">
                        <BookCover bookId={book.id} title={book.title} className="w-12 h-18" />
                        <div className="text-[10px] mt-1">Current</div>
                      </div>
                      <span className="text-slate-600">→</span>
                      <div className="text-center">
                        {selectedCandidate.coverUrl ? (
                          <img
                            src={selectedCandidate.coverUrl}
                            alt={selectedCandidate.title}
                            className="w-12 h-18 object-cover rounded-md border border-violet-500/40"
                          />
                        ) : (
                          <div className="w-12 h-18 rounded-md bg-slate-800 border border-slate-700 flex items-center justify-center text-slate-500">
                            <BookOpen className="w-4 h-4" />
                          </div>
                        )}
                        <div className="text-[10px] mt-1 text-violet-300">Candidate</div>
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 text-xs">
                    <button
                      type="button"
                      onClick={() => {
                        const next = new Set<FieldKey>();
                        for (const r of rows) {
                          if (r.hasCandidate && (r.key === 'externalId' || (r.isCurrentEmpty && r.key !== 'coverUrl'))) {
                            next.add(r.key);
                          }
                        }
                        setCheckedFields(next);
                      }}
                      className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200"
                    >
                      Only Missing
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setCheckedFields(new Set(rows.filter((r) => r.hasCandidate).map((r) => r.key)))
                      }
                      className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200"
                    >
                      Select All Available
                    </button>
                    <button
                      type="button"
                      onClick={() => setCheckedFields(new Set())}
                      className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-400"
                    >
                      None
                    </button>
                  </div>
                </div>

                <table className="w-full text-left text-xs border border-slate-800 rounded-lg overflow-hidden">
                  <thead className="bg-slate-950 text-slate-400 uppercase text-[11px]">
                    <tr>
                      <th className="py-2 px-3 w-8">Load</th>
                      <th className="py-2 px-3 w-36">Field</th>
                      <th className="py-2 px-3">Current (Bookdrop)</th>
                      <th className="py-2 px-3">Candidate ({selectedCandidate.provider})</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70">
                    {rows.map((r) => (
                      <tr
                        key={r.key}
                        onClick={() => r.hasCandidate && toggleField(r.key)}
                        className={`${
                          r.hasCandidate ? 'cursor-pointer hover:bg-slate-800/40' : 'opacity-45'
                        } ${checkedFields.has(r.key) ? 'bg-violet-500/10' : ''}`}
                      >
                        <td className="py-2.5 px-3">
                          <input
                            type="checkbox"
                            disabled={!r.hasCandidate}
                            checked={checkedFields.has(r.key)}
                            onChange={() => toggleField(r.key)}
                            onClick={(e) => e.stopPropagation()}
                          />
                        </td>
                        <td className="py-2.5 px-3 font-medium text-slate-200">{r.label}</td>
                        <td className="py-2.5 px-3 text-slate-400 break-words max-w-[200px]">
                          {r.currentDisplay}
                        </td>
                        <td className="py-2.5 px-3 text-slate-100 break-words max-w-[240px]">
                          {r.candidateDisplay}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-slate-800 flex items-center justify-between gap-4">
          <div className="text-xs text-slate-400">
            {applyMutation.error ? (
              <span className="text-rose-400">{(applyMutation.error as Error).message}</span>
            ) : (
              <span>{checkedFields.size} field(s) selected to load into Bookdrop</span>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-sm text-slate-200"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={!selectedCandidate || checkedFields.size === 0 || applyMutation.isPending}
              onClick={() => applyMutation.mutate()}
              className="px-4 py-2 rounded-lg bg-violet-600 hover:bg-violet-500 disabled:bg-slate-800 disabled:text-slate-500 text-sm font-medium inline-flex items-center gap-1.5"
            >
              <Check className="w-4 h-4" />
              {applyMutation.isPending
                ? 'Applying...'
                : `Load ${checkedFields.size} Selected Field${checkedFields.size === 1 ? '' : 's'}`}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
