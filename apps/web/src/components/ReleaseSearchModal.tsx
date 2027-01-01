import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { MediaType, ReleaseSearchResult } from '@bookdrop/shared';
import {
  ChevronDown,
  ChevronRight,
  Download,
  Filter,
  FolderInput,
  HardDriveDownload,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { api, formatBytes } from '../api';
import { useToast } from './ToastProvider';

function getAuthorLastName(authorName: string): string {
  const parts = authorName.replace(/[.,]/g, ' ').trim().split(/\s+/).filter(Boolean);
  return parts[parts.length - 1] ?? '';
}

export function ReleaseSearchModal({
  bookId,
  bookTitle,
  authorName,
  initialMediaType,
  onClose,
}: {
  bookId?: number;
  bookTitle: string;
  authorName: string;
  initialMediaType: MediaType;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const authorLastName = getAuthorLastName(authorName);
  const initialQuery = authorLastName ? `${bookTitle.trim()} ${authorLastName}` : bookTitle.trim();

  const [mediaType, setMediaType] = useState<MediaType>(initialMediaType);
  const [customQuery, setCustomQuery] = useState(initialQuery);
  const [submittedQuery, setSubmittedQuery] = useState(initialQuery);
  const [matchAuthorOnly, setMatchAuthorOnly] = useState(Boolean(authorLastName));
  const [englishOnly, setEnglishOnly] = useState(true);
  const [freeleechOnly, setFreeleechOnly] = useState(false);
  const [formatFilter, setFormatFilter] = useState<string>('all');
  const [showFilteredOut, setShowFilteredOut] = useState(false);
  const [bypassCache, setBypassCache] = useState(false);
  const [grabbedGuid, setGrabbedGuid] = useState<string | null>(null);

  const { data, isLoading, isFetching, error, refetch } = useQuery({
    queryKey: ['releases', bookId, mediaType, submittedQuery, bypassCache],
    queryFn: () =>
      api.searchReleases({
        bookId,
        mediaType,
        query: submittedQuery,
        bypassCache,
      }),
  });

  // Quietly check local qBittorrent for an already-seeding copy so we don't re-download it
  const { data: qbitData } = useQuery({
    queryKey: ['qbit-matches-banner', bookId, mediaType],
    queryFn: () => api.getQbitMatches(bookId!, { mediaType, allCategories: true }),
    enabled: Boolean(bookId),
    retry: false,
  });

  const seedingMatch = useMemo(
    () =>
      (qbitData?.matches ?? []).find(
        (m) => m.isCompleted && (m.previouslyGrabbed || m.score >= 45)
      ) ?? null,
    [qbitData?.matches]
  );

  const localImportMutation = useMutation({
    mutationFn: (hash: string) => api.importFromQbit(bookId!, { hash, mediaType }),
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ['book', bookId] });
      queryClient.invalidateQueries({ queryKey: ['books'] });
      queryClient.invalidateQueries({ queryKey: ['stats'] });
      queryClient.invalidateQueries({ queryKey: ['downloads'] });
      toast({
        title: 'Imported directly from download client',
        description: `Imported to ${res.destDir} without re-downloading.`,
        tone: 'success',
        durationMs: 6000,
      });
      onClose();
    },
    onError: (err) => {
      toast({
        title: 'Local import failed',
        description: err instanceof Error ? err.message : String(err),
        tone: 'error',
      });
    },
  });

  const { matchedReleases, filteredOutReleases } = useMemo(() => {
    const all = data?.releases ?? [];
    const matched: ReleaseSearchResult[] = [];
    const hidden: Array<{ rel: ReleaseSearchResult; reason: string }> = [];

    for (const rel of all) {
      const reasons: string[] = [];
      if (matchAuthorOnly && !rel.authorMatches) reasons.push('Different author');
      if (englishOnly && rel.language && rel.language !== 'ENG') {
        reasons.push(`Language: ${rel.language}`);
      }
      if (freeleechOnly && !rel.isFreeleech) reasons.push('Not Freeleech');
      if (formatFilter !== 'all' && rel.detectedFormat !== formatFilter) {
        reasons.push(`Format: ${rel.detectedFormat ?? 'unknown'}`);
      }

      if (reasons.length === 0) {
        matched.push(rel);
      } else {
        hidden.push({ rel, reason: reasons.join(', ') });
      }
    }

    return { matchedReleases: matched, filteredOutReleases: hidden };
  }, [data?.releases, matchAuthorOnly, englishOnly, freeleechOnly, formatFilter]);

  const grabMutation = useMutation({
    mutationFn: (rel: ReleaseSearchResult) =>
      api.grabRelease({
        bookId: bookId ?? null,
        mediaType,
        releaseTitle: rel.title,
        indexerName: rel.indexer,
        downloadUrl: rel.downloadUrl,
        magnetUrl: rel.magnetUrl,
        infoHash: rel.infoHash,
      }),
    onSuccess: (_res, rel) => {
      setGrabbedGuid(rel.guid);
      toast({
        title: 'Sent to qBittorrent',
        description: `${rel.title} (seeding files are never moved or deleted).`,
      });
      queryClient.invalidateQueries({ queryKey: ['books'] });
      queryClient.invalidateQueries({ queryKey: ['downloads'] });
      queryClient.invalidateQueries({ queryKey: ['stats'] });
    },
    onError: (err) => {
      toast({
        title: 'Failed to grab release',
        description: err instanceof Error ? err.message : String(err),
        tone: 'error',
      });
    },
  });

  const formatOptions =
    mediaType === 'ebook'
      ? ['all', 'epub', 'azw3', 'mobi', 'pdf']
      : ['all', 'm4b', 'mp3', 'm4a', 'flac'];

  const renderRow = (rel: ReleaseSearchResult, mutedReason?: string) => (
    <tr
      key={rel.guid}
      className={`hover:bg-slate-800/40 transition-colors ${mutedReason ? 'opacity-65' : ''}`}
    >
      <td className="py-3 px-3 first:rounded-l-lg">
        <div className="font-medium text-slate-100 break-words max-w-md">{rel.title}</div>
        <div className="text-xs text-slate-500 mt-0.5 flex flex-wrap gap-x-2">
          {rel.parsedAuthor && (
            <span className={rel.authorMatches ? 'text-slate-300' : 'text-amber-400/80'}>
              Author: {rel.parsedAuthor}
            </span>
          )}
          {mutedReason && <span className="text-amber-300/90">Filtered: {mutedReason}</span>}
          {!mutedReason && <span>{rel.scoreReasons.join(' · ')}</span>}
        </div>
      </td>
      <td className="py-3 px-2 text-xs text-slate-300 whitespace-nowrap">{rel.indexer}</td>
      <td className="py-3 px-2 whitespace-nowrap">
        <div className="flex flex-wrap gap-1">
          {rel.language && (
            <span className="px-1.5 py-0.5 text-xs rounded bg-slate-800 text-slate-300 font-mono">
              {rel.language}
            </span>
          )}
          {rel.detectedFormat && (
            <span className="px-1.5 py-0.5 text-xs rounded bg-slate-800 text-slate-200 uppercase font-mono">
              {rel.detectedFormat}
            </span>
          )}
          {rel.isFreeleech && (
            <span className="px-1.5 py-0.5 text-xs rounded bg-emerald-500/20 text-emerald-300 font-semibold">
              FL
            </span>
          )}
          {rel.isVip && (
            <span className="px-1.5 py-0.5 text-xs rounded bg-amber-500/20 text-amber-300 font-semibold">
              VIP
            </span>
          )}
        </div>
      </td>
      <td className="py-3 px-2 text-right text-xs text-slate-300 whitespace-nowrap">
        {formatBytes(rel.size)}
      </td>
      <td className="py-3 px-2 text-right text-xs whitespace-nowrap">
        <span className={rel.seeders > 0 ? 'text-emerald-400 font-medium' : 'text-rose-400'}>
          {rel.seeders}
        </span>
        <span className="text-slate-500"> / {rel.leechers}</span>
      </td>
      <td className="py-3 px-2 text-right font-mono text-xs text-indigo-300">{rel.score}</td>
      <td className="py-3 px-3 text-right whitespace-nowrap last:rounded-r-lg">
        <button
          disabled={grabMutation.isPending || grabbedGuid === rel.guid}
          onClick={() => grabMutation.mutate(rel)}
          className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:bg-slate-800 disabled:text-slate-500 text-xs font-medium inline-flex items-center gap-1.5"
        >
          <Download className="w-3.5 h-3.5" />
          {grabbedGuid === rel.guid ? 'Grabbed' : 'Grab'}
        </button>
      </td>
    </tr>
  );

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-slate-900 border border-slate-700/80 rounded-xl w-full max-w-5xl max-h-[88vh] flex flex-col shadow-2xl">
        <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold">Interactive Release Search</h2>
            <p className="text-xs text-slate-400">
              {bookTitle} — {authorName}
            </p>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-4 border-b border-slate-800 space-y-3">
          {seedingMatch && (
            <div className="rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="flex items-center gap-2 min-w-0 flex-1">
                <HardDriveDownload className="w-4 h-4 text-emerald-400 shrink-0" />
                <div className="min-w-0">
                  <span className="font-semibold text-emerald-300">
                    Already in download client:
                  </span>{' '}
                  <span className="text-slate-100 break-words">{seedingMatch.name}</span>
                  <span className="text-slate-400 ml-1.5">
                    ({formatBytes(seedingMatch.size)})
                  </span>
                </div>
              </div>
              <button
                disabled={localImportMutation.isPending}
                onClick={() => localImportMutation.mutate(seedingMatch.hash)}
                className="shrink-0 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:bg-slate-800 disabled:text-slate-500 text-xs font-medium text-white inline-flex items-center gap-1.5"
              >
                <FolderInput className="w-3.5 h-3.5" />
                {localImportMutation.isPending ? 'Importing...' : '1-Click Import'}
              </button>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-3">
            <div className="inline-flex rounded-lg bg-slate-950 p-1 border border-slate-800">
              <button
                onClick={() => {
                  setMediaType('ebook');
                  setFormatFilter('all');
                }}
                className={`px-3 py-1 rounded-md text-xs font-medium ${
                  mediaType === 'ebook'
                    ? 'bg-indigo-600 text-white'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                Ebooks (7020)
              </button>
              <button
                onClick={() => {
                  setMediaType('audiobook');
                  setFormatFilter('all');
                }}
                className={`px-3 py-1 rounded-md text-xs font-medium ${
                  mediaType === 'audiobook'
                    ? 'bg-indigo-600 text-white'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                Audiobooks (3030)
              </button>
            </div>

            <form
              className="flex-1 flex gap-2 min-w-[260px]"
              onSubmit={(e) => {
                e.preventDefault();
                setBypassCache(false);
                setSubmittedQuery(customQuery);
              }}
            >
              <input
                value={customQuery}
                onChange={(e) => setCustomQuery(e.target.value)}
                className="flex-1 bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-sm focus:outline-none focus:border-indigo-500"
                placeholder="Search query..."
              />
              <button
                type="submit"
                className="px-3.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-sm font-medium inline-flex items-center gap-1.5"
              >
                <Search className="w-4 h-4" /> Search
              </button>
              <button
                type="button"
                onClick={() => {
                  setBypassCache(true);
                  void refetch();
                }}
                className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-sm text-slate-200 inline-flex items-center gap-1.5"
                title="Force fresh Prowlarr query"
              >
                <RefreshCw className={`w-4 h-4 ${isFetching ? 'animate-spin' : ''}`} />
              </button>
            </form>
          </div>

          {/* Intentional filter bar */}
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-3">
              <span className="text-slate-500 inline-flex items-center gap-1">
                <Filter className="w-3.5 h-3.5" /> Filters:
              </span>
              {authorLastName && (
                <label className="inline-flex items-center gap-1.5 cursor-pointer text-slate-200">
                  <input
                    type="checkbox"
                    checked={matchAuthorOnly}
                    onChange={(e) => setMatchAuthorOnly(e.target.checked)}
                  />
                  <span>Match author ({authorLastName})</span>
                </label>
              )}
              <label className="inline-flex items-center gap-1.5 cursor-pointer text-slate-200">
                <input
                  type="checkbox"
                  checked={englishOnly}
                  onChange={(e) => setEnglishOnly(e.target.checked)}
                />
                <span>English only</span>
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer text-emerald-300">
                <input
                  type="checkbox"
                  checked={freeleechOnly}
                  onChange={(e) => setFreeleechOnly(e.target.checked)}
                />
                <span>Freeleech only</span>
              </label>
              <div className="inline-flex items-center gap-1 bg-slate-950 border border-slate-800 rounded-md p-0.5">
                {formatOptions.map((fmt) => (
                  <button
                    key={fmt}
                    type="button"
                    onClick={() => setFormatFilter(fmt)}
                    className={`px-2 py-0.5 rounded text-[11px] uppercase ${
                      formatFilter === fmt
                        ? 'bg-indigo-600 text-white font-semibold'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    {fmt}
                  </button>
                ))}
              </div>
              {customQuery !== bookTitle.trim() && (
                <button
                  type="button"
                  onClick={() => {
                    setCustomQuery(bookTitle.trim());
                    setSubmittedQuery(bookTitle.trim());
                  }}
                  className="text-indigo-400 hover:underline"
                >
                  Search title only
                </button>
              )}
            </div>

            {data?.releases && (
              <div className="text-slate-400">
                Showing <strong className="text-slate-200">{matchedReleases.length}</strong> of{' '}
                {data.releases.length}
                {filteredOutReleases.length > 0 && (
                  <span className="text-slate-500">
                    {' '}
                    ({filteredOutReleases.length} tucked away)
                  </span>
                )}
              </div>
            )}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {isLoading ? (
            <div className="py-12 text-center text-slate-400 text-sm">
              Querying Prowlarr indexers...
            </div>
          ) : error ? (
            <div className="p-4 rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-300 text-sm">
              {(error as Error).message}
            </div>
          ) : (
            <>
              {matchedReleases.length === 0 ? (
                <div className="py-10 text-center text-slate-400 text-sm space-y-2">
                  <p>
                    No releases match your active filters for &quot;{submittedQuery}&quot;.
                  </p>
                  {filteredOutReleases.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setShowFilteredOut(true)}
                      className="text-xs text-indigo-400 hover:underline"
                    >
                      Expand {filteredOutReleases.length} filtered-out result(s) below
                    </button>
                  )}
                </div>
              ) : (
                <table className="w-full text-left text-sm">
                  <thead className="text-xs uppercase text-slate-400 border-b border-slate-800">
                    <tr>
                      <th className="py-2 px-3">Release</th>
                      <th className="py-2 px-2">Indexer</th>
                      <th className="py-2 px-2">Format / Flags</th>
                      <th className="py-2 px-2 text-right">Size</th>
                      <th className="py-2 px-2 text-right">Seeds</th>
                      <th className="py-2 px-2 text-right">Score</th>
                      <th className="py-2 px-3 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70">
                    {matchedReleases.map((rel) => renderRow(rel))}
                  </tbody>
                </table>
              )}

              {/* Collapsible drawer for filtered-out results — never discards data */}
              {filteredOutReleases.length > 0 && (
                <div className="rounded-lg border border-slate-800 bg-slate-950/60 overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setShowFilteredOut((v) => !v)}
                    className="w-full px-4 py-2.5 flex items-center justify-between text-xs text-slate-400 hover:text-slate-200 hover:bg-slate-900/60"
                  >
                    <span className="inline-flex items-center gap-1.5 font-medium">
                      {showFilteredOut ? (
                        <ChevronDown className="w-4 h-4" />
                      ) : (
                        <ChevronRight className="w-4 h-4" />
                      )}
                      {showFilteredOut ? 'Hide' : 'Show'} {filteredOutReleases.length} filtered-out
                      result{filteredOutReleases.length === 1 ? '' : 's'} (different author,
                      language, or format)
                    </span>
                    <span className="text-[11px] text-slate-500">Still available to grab</span>
                  </button>

                  {showFilteredOut && (
                    <div className="px-4 pb-3 border-t border-slate-800/80">
                      <table className="w-full text-left text-sm">
                        <tbody className="divide-y divide-slate-800/60">
                          {filteredOutReleases.map(({ rel, reason }) => renderRow(rel, reason))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
