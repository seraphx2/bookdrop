import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Activity, RefreshCw, RotateCcw } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { useToast } from '../components/ToastProvider';

export function ActivityPage() {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [tab, setTab] = useState<'downloads' | 'events'>('downloads');

  const { data: downloads = [] } = useQuery({
    queryKey: ['downloads'],
    queryFn: () => api.listDownloads(false),
    refetchInterval: 10_000,
  });

  const { data: events = [] } = useQuery({
    queryKey: ['activity'],
    queryFn: () => api.getActivity(150),
    refetchInterval: 15_000,
  });

  const pollMutation = useMutation({
    mutationFn: api.pollDownloads,
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ['downloads'] });
      queryClient.invalidateQueries({ queryKey: ['books'] });
      queryClient.invalidateQueries({ queryKey: ['stats'] });
      queryClient.invalidateQueries({ queryKey: ['activity'] });
      toast({
        title: 'Polled qBittorrent',
        description: `Checked ${res.checked} active download(s), imported ${res.imported}.`,
        tone: 'info',
      });
    },
  });

  const retryMutation = useMutation({
    mutationFn: (id: number) => api.retryDownload(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['downloads'] });
      queryClient.invalidateQueries({ queryKey: ['books'] });
      toast({ title: 'Import succeeded' });
    },
    onError: (err) => {
      toast({
        title: 'Retry failed',
        description: err instanceof Error ? err.message : String(err),
        tone: 'error',
      });
    },
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight flex items-center gap-2">
            <Activity className="w-6 h-6 text-indigo-400" /> Activity & Queue
          </h1>
          <p className="text-sm text-slate-400 mt-1">
            Monitor qBittorrent transfers, ebook-convert runs, and ABS imports.
          </p>
        </div>
        <button
          onClick={() => pollMutation.mutate()}
          disabled={pollMutation.isPending}
          className="px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-sm font-medium inline-flex items-center gap-2"
        >
          <RefreshCw className={`w-4 h-4 ${pollMutation.isPending ? 'animate-spin' : ''}`} />
          Poll qBittorrent Now
        </button>
      </div>

      <div className="inline-flex rounded-lg bg-slate-900 p-1 border border-slate-800">
        <button
          onClick={() => setTab('downloads')}
          className={`px-4 py-1.5 rounded-md text-sm font-medium ${
            tab === 'downloads' ? 'bg-indigo-600 text-white' : 'text-slate-400 hover:text-white'
          }`}
        >
          Downloads ({downloads.length})
        </button>
        <button
          onClick={() => setTab('events')}
          className={`px-4 py-1.5 rounded-md text-sm font-medium ${
            tab === 'events' ? 'bg-indigo-600 text-white' : 'text-slate-400 hover:text-white'
          }`}
        >
          Event Log ({events.length})
        </button>
      </div>

      {tab === 'downloads' ? (
        <div className="rounded-xl border border-slate-800 bg-slate-900/50 overflow-hidden">
          {downloads.length === 0 ? (
            <div className="p-12 text-center text-slate-400 text-sm">
              No downloads tracked yet. Grab a release from any book to start!
            </div>
          ) : (
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-900 text-xs uppercase text-slate-400 border-b border-slate-800">
                <tr>
                  <th className="py-3 px-4">Book / Release</th>
                  <th className="py-3 px-3">Type / Category</th>
                  <th className="py-3 px-3">Progress</th>
                  <th className="py-3 px-3">Status</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {downloads.map((dl) => (
                  <tr key={dl.id} className="hover:bg-slate-800/35">
                    <td className="py-3 px-4">
                      {dl.bookId ? (
                        <Link
                          to={`/books/${dl.bookId}`}
                          className="font-medium text-indigo-300 hover:underline"
                        >
                          {dl.bookTitle ?? dl.releaseTitle}
                        </Link>
                      ) : (
                        <div className="font-medium text-slate-200">{dl.releaseTitle}</div>
                      )}
                      <div className="text-xs text-slate-400 break-all">{dl.releaseTitle}</div>
                      {dl.errorMessage && (
                        <div className="text-xs text-rose-400 mt-1">{dl.errorMessage}</div>
                      )}
                      {dl.destPath && (
                        <div className="text-xs text-emerald-400/80 font-mono mt-0.5">
                          → {dl.destPath}
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-3 text-xs whitespace-nowrap">
                      <span className="uppercase font-semibold text-slate-200">{dl.mediaType}</span>
                      {dl.qbitCategory && (
                        <div className="text-slate-500 font-mono">{dl.qbitCategory}</div>
                      )}
                    </td>
                    <td className="py-3 px-3 w-40">
                      <div className="w-full h-2 rounded-full bg-slate-800 overflow-hidden">
                        <div
                          className="h-full bg-indigo-500"
                          style={{ width: `${Math.round(dl.progress * 100)}%` }}
                        />
                      </div>
                      <div className="text-xs text-slate-400 mt-1">
                        {Math.round(dl.progress * 100)}%
                      </div>
                    </td>
                    <td className="py-3 px-3 text-xs uppercase font-semibold">
                      <span
                        className={
                          dl.status === 'imported'
                            ? 'text-emerald-400'
                            : dl.status === 'failed'
                              ? 'text-rose-400'
                              : 'text-indigo-300'
                        }
                      >
                        {dl.status}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-right">
                      {dl.status === 'failed' && dl.sourcePath && (
                        <button
                          onClick={() => retryMutation.mutate(dl.id)}
                          disabled={retryMutation.isPending}
                          className="px-2.5 py-1 rounded-md bg-slate-800 hover:bg-indigo-600 text-xs inline-flex items-center gap-1"
                        >
                          <RotateCcw className="w-3.5 h-3.5" /> Retry Import
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      ) : (
        <div className="rounded-xl border border-slate-800 bg-slate-900/50 divide-y divide-slate-800/70">
          {events.map((ev) => (
            <div key={ev.id} className="px-4 py-3 text-sm flex items-start justify-between gap-4">
              <div>
                <span
                  className={`inline-block mr-2 px-1.5 py-0.5 rounded text-[11px] uppercase font-semibold ${
                    ev.level === 'error'
                      ? 'bg-rose-500/20 text-rose-300'
                      : ev.level === 'warn'
                        ? 'bg-amber-500/20 text-amber-300'
                        : 'bg-slate-800 text-slate-300'
                  }`}
                >
                  {ev.eventType}
                </span>
                <span className="text-slate-200">{ev.message}</span>
              </div>
              <span className="text-xs text-slate-500 whitespace-nowrap">{ev.createdAt}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
