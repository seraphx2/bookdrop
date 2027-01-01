import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { MediaType, QbitMatchDTO } from '@bookdrop/shared';
import {
  CheckCircle2,
  FolderInput,
  HardDriveDownload,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';
import { useState } from 'react';
import { api, formatBytes } from '../api';
import { useToast } from './ToastProvider';

export function QbitImportModal({
  bookId,
  bookTitle,
  authorName,
  initialMediaType,
  onClose,
}: {
  bookId: number;
  bookTitle: string;
  authorName: string;
  initialMediaType: MediaType;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [mediaType, setMediaType] = useState<MediaType>(initialMediaType);
  const [filterInput, setFilterInput] = useState('');
  const [submittedFilter, setSubmittedFilter] = useState('');
  const [allCategories, setAllCategories] = useState(true);
  const [showAll, setShowAll] = useState(false);
  const [importingHash, setImportingHash] = useState<string | null>(null);

  const { data, isLoading, isFetching, error, refetch } = useQuery({
    queryKey: ['qbit-matches', bookId, mediaType, submittedFilter, allCategories, showAll],
    queryFn: () =>
      api.getQbitMatches(bookId, {
        mediaType,
        q: submittedFilter || undefined,
        allCategories,
        showAll,
      }),
  });

  const importMutation = useMutation({
    mutationFn: (torrent: QbitMatchDTO) => {
      setImportingHash(torrent.hash);
      return api.importFromQbit(bookId, { hash: torrent.hash, mediaType });
    },
    onSuccess: (res, torrent) => {
      queryClient.invalidateQueries({ queryKey: ['book', bookId] });
      queryClient.invalidateQueries({ queryKey: ['books'] });
      queryClient.invalidateQueries({ queryKey: ['stats'] });
      queryClient.invalidateQueries({ queryKey: ['downloads'] });
      queryClient.invalidateQueries({ queryKey: ['activity'] });
      toast({
        title: `Imported ${mediaType === 'ebook' ? 'Ebook' : 'Audiobook'} from download client`,
        description: `${torrent.name} → ${res.destDir}`,
        tone: 'success',
        durationMs: 6000,
      });
      onClose();
    },
    onError: (err) => {
      setImportingHash(null);
      toast({
        title: 'Local import failed',
        description: err instanceof Error ? err.message : String(err),
        tone: 'error',
        durationMs: 7000,
      });
    },
  });

  const matches = data?.matches ?? [];

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-slate-900 border border-slate-700/80 rounded-xl w-full max-w-4xl max-h-[88vh] flex flex-col shadow-2xl">
        <div className="px-5 py-4 border-b border-slate-800 flex items-start justify-between gap-4">
          <div className="min-w-0 space-y-1.5">
            <h2 className="text-lg font-semibold flex items-center gap-2">
              <HardDriveDownload className="w-5 h-5 text-emerald-400 shrink-0" />
              Import from Download Client
            </h2>
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span className="px-2 py-0.5 rounded-md bg-indigo-500/15 border border-indigo-500/30 text-indigo-200 font-semibold">
                {bookTitle}
              </span>
              <span className="text-slate-300 font-medium">by {authorName}</span>
            </div>
            <p className="text-[11px] text-slate-500">
              Searches your local download client only (zero indexer traffic; seeding files are
              never moved or deleted).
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
          <div className="flex flex-wrap items-center gap-3">
            <div className="inline-flex rounded-lg bg-slate-950 p-1 border border-slate-800">
              <button
                onClick={() => setMediaType('ebook')}
                className={`px-3 py-1 rounded-md text-xs font-medium ${
                  mediaType === 'ebook'
                    ? 'bg-fuchsia-600 text-white'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                Import as Ebook
              </button>
              <button
                onClick={() => setMediaType('audiobook')}
                className={`px-3 py-1 rounded-md text-xs font-medium ${
                  mediaType === 'audiobook'
                    ? 'bg-sky-600 text-white'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                Import as Audiobook
              </button>
            </div>

            <form
              className="flex-1 flex gap-2 min-w-[240px]"
              onSubmit={(e) => {
                e.preventDefault();
                setSubmittedFilter(filterInput.trim());
              }}
            >
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  value={filterInput}
                  onChange={(e) => setFilterInput(e.target.value)}
                  placeholder="Optional filter (leave blank for auto-matched downloads)..."
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg pl-9 pr-3 py-1.5 text-sm focus:outline-none focus:border-indigo-500"
                />
              </div>
              <button
                type="submit"
                className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-xs font-medium"
              >
                Filter
              </button>
              {submittedFilter && (
                <button
                  type="button"
                  onClick={() => {
                    setFilterInput('');
                    setSubmittedFilter('');
                  }}
                  className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-slate-300"
                >
                  Clear
                </button>
              )}
              <button
                type="button"
                onClick={() => void refetch()}
                className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-300"
                title="Refresh download client list"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isFetching ? 'animate-spin' : ''}`} />
              </button>
            </form>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-slate-400">
            <div className="flex flex-wrap items-center gap-4">
              <label className="inline-flex items-center gap-1.5 cursor-pointer text-slate-300">
                <input
                  type="checkbox"
                  checked={allCategories}
                  onChange={(e) => setAllCategories(e.target.checked)}
                />
                Include all categories (find pre-Bookdrop downloads)
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer text-slate-300">
                <input
                  type="checkbox"
                  checked={showAll}
                  onChange={(e) => setShowAll(e.target.checked)}
                />
                Browse all downloads
              </label>
            </div>
            {data && (
              <span>
                Showing <strong className="text-slate-200">{matches.length}</strong> of{' '}
                {data.totalInQbit} item{data.totalInQbit === 1 ? '' : 's'} in download client
              </span>
            )}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-4">
          {isLoading ? (
            <div className="py-12 text-center text-slate-400 text-sm">
              Checking local download client...
            </div>
          ) : error ? (
            <div className="p-4 rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-300 text-sm">
              {(error as Error).message}
            </div>
          ) : matches.length === 0 ? (
            <div className="py-12 text-center space-y-3">
              <p className="text-slate-400 text-sm">
                No title-matched {mediaType === 'ebook' ? 'ebook' : 'audiobook'} downloads found
                for &ldquo;{bookTitle}&rdquo;.
              </p>
              <div className="flex flex-wrap items-center justify-center gap-2">
                {authorName && !submittedFilter && (
                  <button
                    onClick={() => {
                      setFilterInput(authorName);
                      setSubmittedFilter(authorName);
                    }}
                    className="px-3.5 py-1.5 rounded-lg bg-indigo-600/20 hover:bg-indigo-600/30 border border-indigo-500/30 text-xs font-medium text-indigo-200"
                  >
                    Search all by {authorName}
                  </button>
                )}
                {!showAll && (
                  <button
                    onClick={() => setShowAll(true)}
                    className="px-3.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-medium text-slate-200"
                  >
                    Browse all {data?.totalInQbit ?? ''} items in download client
                  </button>
                )}
              </div>
            </div>
          ) : (
            <div className="space-y-2.5">
              {matches.map((t) => {
                const isThisImporting = importMutation.isPending && importingHash === t.hash;
                return (
                  <div
                    key={t.hash}
                    className={`rounded-xl border p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                      t.previouslyGrabbed
                        ? 'border-emerald-500/40 bg-emerald-500/5'
                        : 'border-slate-800 bg-slate-950/60'
                    }`}
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium text-sm text-slate-100 break-words">
                          {t.name}
                        </span>
                        {t.previouslyGrabbed && (
                          <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold uppercase bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 inline-flex items-center gap-1">
                            <CheckCircle2 className="w-3 h-3" /> Previously Grabbed
                          </span>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
                        {t.category && (
                          <span className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 font-mono">
                            {t.category}
                          </span>
                        )}
                        <span
                          className={
                            t.isCompleted ? 'text-emerald-400 font-medium' : 'text-amber-400'
                          }
                        >
                          {t.isCompleted
                            ? `Ready (${t.state})`
                            : `${Math.round(t.progress * 100)}% (${t.state})`}
                        </span>
                        <span>· {formatBytes(t.size)}</span>
                        {t.matchReasons.length > 0 && (
                          <span className="text-indigo-300/90">
                            · {t.matchReasons.join(' · ')}
                          </span>
                        )}
                      </div>

                      <div
                        className="text-[11px] font-mono text-slate-500 truncate"
                        title={t.mappedPath}
                      >
                        {t.mappedPath}
                      </div>
                    </div>

                    <button
                      disabled={!t.isCompleted || importMutation.isPending}
                      onClick={() => importMutation.mutate(t)}
                      className="shrink-0 px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:bg-slate-800 disabled:text-slate-500 text-xs font-medium inline-flex items-center gap-1.5"
                    >
                      <FolderInput className="w-3.5 h-3.5" />
                      {isThisImporting
                        ? 'Importing...'
                        : `Import ${mediaType === 'ebook' ? 'Ebook' : 'Audiobook'}`}
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
