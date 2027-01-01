import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, HardDriveDownload, Link2, RefreshCw, ShieldCheck, Sparkles, XCircle } from 'lucide-react';
import { useState } from 'react';
import { api, formatBytes } from '../api';

export function BackloadPage() {
  const queryClient = useQueryClient();
  const [enrichOnline, setEnrichOnline] = useState(false);
  const [linkingId, setLinkingId] = useState<number | null>(null);
  const [linkTitle, setLinkTitle] = useState('');
  const [linkAuthor, setLinkAuthor] = useState('');

  const { data: unmatched = [] } = useQuery({
    queryKey: ['unmatched'],
    queryFn: () => api.listUnmatched('pending'),
  });

  const { data: enrichStatus } = useQuery({
    queryKey: ['enrich-status'],
    queryFn: api.getEnrichStatus,
    refetchInterval: (q) => (q.state.data?.running ? 2000 : 15_000),
  });

  const bulkEnrichMutation = useMutation({
    mutationFn: (onlyUnlinked: boolean) => api.startBulkEnrich(onlyUnlinked),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['enrich-status'] });
    },
  });

  const scanMutation = useMutation({
    mutationFn: (mediaType: 'all' | 'ebook' | 'audiobook') =>
      api.scanLibrary(mediaType, enrichOnline),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['books'] });
      queryClient.invalidateQueries({ queryKey: ['stats'] });
      queryClient.invalidateQueries({ queryKey: ['unmatched'] });
    },
  });

  const verifyMutation = useMutation({
    mutationFn: api.verifyLibrary,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['books'] });
      queryClient.invalidateQueries({ queryKey: ['stats'] });
    },
  });

  const linkMutation = useMutation({
    mutationFn: ({ id, title, authorName }: { id: number; title: string; authorName: string }) =>
      api.linkUnmatched(id, { title, authorName }),
    onSuccess: () => {
      setLinkingId(null);
      queryClient.invalidateQueries({ queryKey: ['unmatched'] });
      queryClient.invalidateQueries({ queryKey: ['books'] });
      queryClient.invalidateQueries({ queryKey: ['stats'] });
    },
  });

  const ignoreMutation = useMutation({
    mutationFn: (id: number) => api.ignoreUnmatched(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['unmatched'] });
      queryClient.invalidateQueries({ queryKey: ['stats'] });
    },
  });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight flex items-center gap-2">
          <HardDriveDownload className="w-6 h-6 text-indigo-400" /> Backload & Disk Verification
        </h1>
        <p className="text-sm text-slate-400 mt-1">
          Non-destructively index your existing Ebooks and Audiobooks folders (reads ABS{' '}
          <code className="text-slate-300">metadata.json</code>, Calibre{' '}
          <code className="text-slate-300">metadata.opf</code>, and embedded EPUB OPF).
        </p>
      </div>

      <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <label className="inline-flex items-center gap-2 text-sm text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={enrichOnline}
              onChange={(e) => setEnrichOnline(e.target.checked)}
              className="rounded border-slate-700 bg-slate-950 text-indigo-500"
            />
            <span>Enrich metadata via Hardcover / Open Library during scan (slower, adds covers & IDs)</span>
          </label>
        </div>

        <div className="flex flex-wrap gap-3">
          <button
            onClick={() => scanMutation.mutate('all')}
            disabled={scanMutation.isPending}
            className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-sm font-medium inline-flex items-center gap-2"
          >
            <RefreshCw className={`w-4 h-4 ${scanMutation.isPending ? 'animate-spin' : ''}`} />
            Scan All Roots
          </button>
          <button
            onClick={() => scanMutation.mutate('ebook')}
            disabled={scanMutation.isPending}
            className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-sm font-medium"
          >
            Scan Ebooks Only
          </button>
          <button
            onClick={() => scanMutation.mutate('audiobook')}
            disabled={scanMutation.isPending}
            className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-sm font-medium"
          >
            Scan Audiobooks Only
          </button>
          <button
            onClick={() => verifyMutation.mutate()}
            disabled={verifyMutation.isPending}
            className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-sm font-medium inline-flex items-center gap-2"
          >
            <ShieldCheck className="w-4 h-4 text-emerald-400" />
            Verify Files on Disk
          </button>
        </div>

        {scanMutation.data && (
          <div className="p-4 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-sm text-emerald-300 space-y-1">
            <div className="font-medium flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4" /> Scan Complete
            </div>
            <div className="text-xs text-emerald-200/90">
              Scanned {scanMutation.data.scannedFolders} folders · Indexed/Updated{' '}
              {scanMutation.data.importedOrUpdated} · Queued Unmatched{' '}
              {scanMutation.data.unmatchedQueued} · Loose Root Files{' '}
              {scanMutation.data.looseFilesFlagged}
            </div>
            {scanMutation.data.errors.length > 0 && (
              <div className="text-xs text-rose-300 mt-1">
                Errors: {scanMutation.data.errors.join('; ')}
              </div>
            )}
          </div>
        )}

        {verifyMutation.data && (
          <div className="p-3 rounded-lg bg-sky-500/10 border border-sky-500/30 text-xs text-sky-300">
            Verified {verifyMutation.data.checked} tracked files: {verifyMutation.data.present}{' '}
            present, {verifyMutation.data.missing} missing on disk.
          </div>
        )}
      </div>

      <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-semibold text-base flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-violet-400" /> Metadata Enrichment (Hardcover → Open Library)
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Links your already-scanned books to Hardcover IDs, series data, descriptions, and remote covers (politely paced at ~1 req/sec to respect Hardcover API limits).
            </p>
          </div>
          <button
            onClick={() => bulkEnrichMutation.mutate(true)}
            disabled={bulkEnrichMutation.isPending || enrichStatus?.running}
            className="px-4 py-2 rounded-lg bg-violet-600 hover:bg-violet-500 disabled:bg-slate-800 disabled:text-slate-500 text-sm font-medium inline-flex items-center gap-2"
          >
            <Sparkles className="w-4 h-4" />
            {enrichStatus?.running ? 'Enriching...' : 'Enrich Unlinked Books'}
          </button>
        </div>

        {enrichStatus && (enrichStatus.running || enrichStatus.total > 0) && (
          <div className="space-y-1.5 text-xs text-slate-300">
            <div className="flex justify-between">
              <span>
                {enrichStatus.running
                  ? `Matching: ${enrichStatus.currentTitle ?? '...'}`
                  : 'Last enrichment run complete'}
              </span>
              <span>
                {enrichStatus.processed} / {enrichStatus.total} processed ·{' '}
                <strong className="text-emerald-400">{enrichStatus.matched} matched</strong>
                {enrichStatus.failed > 0 && (
                  <span className="text-rose-400"> · {enrichStatus.failed} failed</span>
                )}
              </span>
            </div>
            <div className="w-full h-2 rounded-full bg-slate-800 overflow-hidden">
              <div
                className="h-full bg-violet-500 transition-all"
                style={{
                  width: `${enrichStatus.total ? Math.round((enrichStatus.processed / enrichStatus.total) * 100) : 0}%`,
                }}
              />
            </div>
            {enrichStatus.lastError && (
              <div className="text-rose-400">Last error: {enrichStatus.lastError}</div>
            )}
          </div>
        )}
      </div>

      <div className="space-y-3">
        <h2 className="text-lg font-semibold">Unmatched Review Queue ({unmatched.length})</h2>
        {unmatched.length === 0 ? (
          <div className="rounded-xl border border-slate-800 bg-slate-900/40 p-8 text-center text-sm text-slate-400">
            No unmatched folders or loose files waiting for review.
          </div>
        ) : (
          <div className="space-y-3">
            {unmatched.map((item) => (
              <div
                key={item.id}
                className="rounded-xl border border-slate-800 bg-slate-900/60 p-4 space-y-3"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="px-2 py-0.5 rounded bg-amber-500/15 text-amber-300 text-xs uppercase font-semibold">
                        {item.mediaType}
                      </span>
                      <span className="font-mono text-xs text-slate-300 break-all">
                        {item.folderPath}
                      </span>
                    </div>
                    <div className="text-xs text-slate-400 mt-1">
                      Detected: <strong>{item.detectedTitle || 'Unknown title'}</strong> by{' '}
                      <strong>{item.detectedAuthor || 'Unknown author'}</strong> ·{' '}
                      {item.detectedFormat} · {formatBytes(item.sizeBytes)}
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => {
                        setLinkingId(item.id);
                        setLinkTitle(item.detectedTitle || '');
                        setLinkAuthor(item.detectedAuthor || '');
                      }}
                      className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-xs font-medium inline-flex items-center gap-1"
                    >
                      <Link2 className="w-3.5 h-3.5" /> Link Manually
                    </button>
                    <button
                      onClick={() => ignoreMutation.mutate(item.id)}
                      className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-slate-300 inline-flex items-center gap-1"
                    >
                      <XCircle className="w-3.5 h-3.5" /> Ignore
                    </button>
                  </div>
                </div>

                {linkingId === item.id && (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      linkMutation.mutate({
                        id: item.id,
                        title: linkTitle,
                        authorName: linkAuthor,
                      });
                    }}
                    className="flex flex-wrap gap-2 pt-2 border-t border-slate-800"
                  >
                    <input
                      required
                      value={linkTitle}
                      onChange={(e) => setLinkTitle(e.target.value)}
                      placeholder="Book Title"
                      className="flex-1 min-w-[180px] bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-sm"
                    />
                    <input
                      required
                      value={linkAuthor}
                      onChange={(e) => setLinkAuthor(e.target.value)}
                      placeholder="Author Name"
                      className="flex-1 min-w-[180px] bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-sm"
                    />
                    <button
                      type="submit"
                      className="px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-sm font-medium"
                    >
                      Save Link
                    </button>
                  </form>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
