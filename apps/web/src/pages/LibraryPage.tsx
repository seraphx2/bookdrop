import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { BookDTO, MediaType } from '@bookdrop/shared';
import {
  BookOpen,
  Headphones,
  LayoutGrid,
  List,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
} from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { BookCover } from '../components/BookCover';
import { ReleaseSearchModal } from '../components/ReleaseSearchModal';
import { FormatStatusBadge } from '../components/StatusBadge';
import { useToast } from '../components/ToastProvider';

export function LibraryPage() {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('');
  const [mediaFilter, setMediaFilter] = useState<'' | MediaType>('');
  const [viewMode, setViewMode] = useState<'grid' | 'table'>('grid');
  const [releaseModal, setReleaseModal] = useState<{
    book: BookDTO;
    mediaType: MediaType;
  } | null>(null);

  const { data: stats } = useQuery({
    queryKey: ['stats'],
    queryFn: api.getStats,
    refetchInterval: 15_000,
  });

  const { data: enrichStatus } = useQuery({
    queryKey: ['enrich-status'],
    queryFn: api.getEnrichStatus,
    refetchInterval: (q) => (q.state.data?.running ? 2000 : 30_000),
  });

  const { data: books = [], isLoading } = useQuery({
    queryKey: ['books', search, mediaFilter, statusFilter],
    queryFn: () =>
      api.listBooks({
        search: search || undefined,
        mediaType: mediaFilter || undefined,
        status: statusFilter || undefined,
      }),
  });

  const scanMutation = useMutation({
    mutationFn: () => api.scanLibrary('all', false),
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ['books'] });
      queryClient.invalidateQueries({ queryKey: ['stats'] });
      queryClient.invalidateQueries({ queryKey: ['unmatched'] });
      toast({
        title: 'Library scan complete',
        description: `${res.importedOrUpdated} indexed across ${res.scannedFolders} folders (${res.unmatchedQueued} unmatched).`,
      });
    },
    onError: (err) => {
      toast({
        title: 'Library scan failed',
        description: err instanceof Error ? err.message : String(err),
        tone: 'error',
      });
    },
  });

  const enrichMutation = useMutation({
    mutationFn: () => api.startBulkEnrich(true),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['enrich-status'] });
    },
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Library</h1>
          <p className="text-sm text-slate-400">
            Track ebook and audiobook availability independently across your ABS roots.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            onClick={() => enrichMutation.mutate()}
            disabled={enrichMutation.isPending || enrichStatus?.running}
            className="px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-sm font-medium inline-flex items-center gap-2 border border-slate-700"
            title="Match unlinked books against Hardcover / Open Library"
          >
            <Sparkles className={`w-4 h-4 text-violet-400 ${enrichStatus?.running ? 'animate-pulse' : ''}`} />
            {enrichStatus?.running
              ? `Enriching ${enrichStatus.processed}/${enrichStatus.total}`
              : 'Enrich Metadata'}
          </button>
          <button
            onClick={() => scanMutation.mutate()}
            disabled={scanMutation.isPending}
            className="px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-sm font-medium inline-flex items-center gap-2 border border-slate-700"
          >
            <RefreshCw className={`w-4 h-4 ${scanMutation.isPending ? 'animate-spin' : ''}`} />
            {scanMutation.isPending ? 'Scanning...' : 'Scan Disk'}
          </button>
          <Link
            to="/discover"
            className="px-3.5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-sm font-medium inline-flex items-center gap-2"
          >
            <Plus className="w-4 h-4" /> Add Book
          </Link>
        </div>
      </div>

      {enrichStatus?.running && (
        <div className="px-4 py-3 rounded-lg bg-violet-500/10 border border-violet-500/30 text-sm text-violet-200 space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span>
              Matching against Hardcover / Open Library: <strong>{enrichStatus.currentTitle}</strong>
            </span>
            <span>
              {enrichStatus.processed} / {enrichStatus.total} ({enrichStatus.matched} matched)
            </span>
          </div>
          <div className="w-full h-1.5 rounded-full bg-slate-800 overflow-hidden">
            <div
              className="h-full bg-violet-500 transition-all"
              style={{
                width: `${enrichStatus.total ? Math.round((enrichStatus.processed / enrichStatus.total) * 100) : 0}%`,
              }}
            />
          </div>
        </div>
      )}

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <StatCard label="Total Books" value={stats?.totalBooks ?? 0} sub={`${stats?.totalAuthors ?? 0} authors`} />
        <StatCard
          label="Ebooks Available"
          value={stats?.ebooksAvailable ?? 0}
          sub={`${stats?.ebooksMissing ?? 0} wanted/missing`}
          accent="text-fuchsia-400"
        />
        <StatCard
          label="Audiobooks Available"
          value={stats?.audiobooksAvailable ?? 0}
          sub={`${stats?.audiobooksMissing ?? 0} wanted/missing`}
          accent="text-sky-400"
        />
        <StatCard
          label="Active Queue"
          value={stats?.activeDownloads ?? 0}
          sub={`${stats?.unmatchedPending ?? 0} unmatched review`}
          accent="text-indigo-400"
        />
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[240px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter by title, author, series, or ISBN..."
            className="w-full bg-slate-900 border border-slate-800 rounded-lg pl-9 pr-3 py-2 text-sm focus:outline-none focus:border-indigo-500"
          />
        </div>
        <select
          value={mediaFilter}
          onChange={(e) => setMediaFilter(e.target.value as '' | MediaType)}
          className="bg-slate-900 border border-slate-800 rounded-lg px-3 py-2 text-sm"
        >
          <option value="">All Formats</option>
          <option value="ebook">Ebooks</option>
          <option value="audiobook">Audiobooks</option>
        </select>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="bg-slate-900 border border-slate-800 rounded-lg px-3 py-2 text-sm"
        >
          <option value="">All Statuses</option>
          <option value="available">Available</option>
          <option value="missing">Missing / Wanted</option>
          <option value="downloading">Downloading</option>
          <option value="converting">Converting</option>
          <option value="failed">Failed</option>
        </select>
        <div className="inline-flex rounded-lg bg-slate-900 p-1 border border-slate-800">
          <button
            onClick={() => setViewMode('grid')}
            className={`p-1.5 rounded-md ${viewMode === 'grid' ? 'bg-indigo-600 text-white' : 'text-slate-400 hover:text-white'}`}
            title="Cover Grid View"
          >
            <LayoutGrid className="w-4 h-4" />
          </button>
          <button
            onClick={() => setViewMode('table')}
            className={`p-1.5 rounded-md ${viewMode === 'table' ? 'bg-indigo-600 text-white' : 'text-slate-400 hover:text-white'}`}
            title="Table View"
          >
            <List className="w-4 h-4" />
          </button>
        </div>
      </div>

      {isLoading ? (
        <div className="p-12 text-center text-slate-400 text-sm">Loading library...</div>
      ) : books.length === 0 ? (
        <div className="rounded-xl border border-slate-800/80 bg-slate-900/50 p-12 text-center space-y-3">
          <p className="text-slate-300 font-medium">No books in Bookdrop yet.</p>
          <p className="text-sm text-slate-400">
            Configure your folders in Settings, then run{' '}
            <Link to="/settings/import" className="text-indigo-400 hover:underline">
              Import &amp; Review
            </Link>{' '}
            or{' '}
            <Link to="/discover" className="text-indigo-400 hover:underline">
              Discover & Add
            </Link>{' '}
            books from Hardcover / Open Library.
          </p>
        </div>
      ) : viewMode === 'grid' ? (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-4">
          {books.map((book) => (
            <div
              key={book.id}
              className="rounded-xl border border-slate-800/80 bg-slate-900/60 overflow-hidden flex flex-col hover:border-slate-700 transition-colors"
            >
              <Link to={`/books/${book.id}`} className="relative block aspect-[2/3] bg-slate-950">
                <BookCover bookId={book.id} title={book.title} className="w-full h-full rounded-none border-0" />
                <div className="absolute top-2 right-2">
                  <MetadataPill hardcoverId={book.hardcoverId} openlibraryId={book.openlibraryId} />
                </div>
              </Link>
              <div className="p-3 flex-1 flex flex-col justify-between gap-2">
                <div>
                  <Link
                    to={`/books/${book.id}`}
                    className="font-semibold text-sm text-slate-100 hover:text-indigo-300 line-clamp-2 leading-snug"
                  >
                    {book.title}
                  </Link>
                  <div className="text-xs text-slate-400 truncate mt-0.5">{book.authorName}</div>
                  {book.seriesName && (
                    <div className="text-[11px] text-slate-500 truncate mt-0.5">
                      {book.seriesName}
                      {book.seriesPosition ? ` #${book.seriesPosition}` : ''}
                    </div>
                  )}
                </div>

                <div className="space-y-2 pt-1">
                  <div className="flex flex-wrap gap-1">
                    <FormatStatusBadge mediaType="ebook" status={book.ebookStatus} compact />
                    <FormatStatusBadge mediaType="audiobook" status={book.audiobookStatus} compact />
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      onClick={() => setReleaseModal({ book, mediaType: 'ebook' })}
                      className="py-1 rounded-md bg-slate-800 hover:bg-indigo-600/80 text-[11px] inline-flex items-center justify-center gap-1"
                    >
                      <BookOpen className="w-3 h-3 text-fuchsia-400" /> Ebook
                    </button>
                    <button
                      onClick={() => setReleaseModal({ book, mediaType: 'audiobook' })}
                      className="py-1 rounded-md bg-slate-800 hover:bg-indigo-600/80 text-[11px] inline-flex items-center justify-center gap-1"
                    >
                      <Headphones className="w-3 h-3 text-sky-400" /> Audio
                    </button>
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="rounded-xl border border-slate-800/80 bg-slate-900/50 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-900/90 text-xs uppercase text-slate-400 border-b border-slate-800">
                <tr>
                  <th className="py-3 px-4">Book</th>
                  <th className="py-3 px-3">Author</th>
                  <th className="py-3 px-3">Series</th>
                  <th className="py-3 px-3">Metadata</th>
                  <th className="py-3 px-3">Ebook</th>
                  <th className="py-3 px-3">Audiobook</th>
                  <th className="py-3 px-4 text-right">Search Releases</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {books.map((book) => (
                  <tr key={book.id} className="hover:bg-slate-800/35">
                    <td className="py-2.5 px-4 max-w-sm">
                      <div className="flex items-center gap-3 min-w-0">
                        <BookCover bookId={book.id} title={book.title} className="w-9 h-13" />
                        <div className="min-w-0">
                          <Link
                            to={`/books/${book.id}`}
                            className="font-medium text-slate-100 hover:text-indigo-300 leading-snug block break-words"
                          >
                            {book.title}
                          </Link>
                          {book.publishedYear && (
                            <div className="text-xs text-slate-500">{book.publishedYear}</div>
                          )}
                        </div>
                      </div>
                    </td>
                    <td className="py-3 px-3 text-slate-300">{book.authorName}</td>
                    <td className="py-3 px-3 text-slate-400 text-xs max-w-[180px]">
                      {book.seriesName
                        ? `${book.seriesName}${book.seriesPosition ? ` #${book.seriesPosition}` : ''}`
                        : '—'}
                    </td>
                    <td className="py-3 px-3 whitespace-nowrap">
                      <MetadataPill hardcoverId={book.hardcoverId} openlibraryId={book.openlibraryId} />
                    </td>
                    <td className="py-3 px-3 whitespace-nowrap">
                      <FormatStatusBadge mediaType="ebook" status={book.ebookStatus} compact />
                    </td>
                    <td className="py-3 px-3 whitespace-nowrap">
                      <FormatStatusBadge mediaType="audiobook" status={book.audiobookStatus} compact />
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap space-x-1.5">
                      <button
                        onClick={() => setReleaseModal({ book, mediaType: 'ebook' })}
                        className="px-2.5 py-1 rounded-md bg-slate-800 hover:bg-indigo-600/80 text-xs inline-flex items-center gap-1"
                        title="Search Prowlarr for Ebook"
                      >
                        <BookOpen className="w-3.5 h-3.5 text-fuchsia-400" /> Ebook
                      </button>
                      <button
                        onClick={() => setReleaseModal({ book, mediaType: 'audiobook' })}
                        className="px-2.5 py-1 rounded-md bg-slate-800 hover:bg-indigo-600/80 text-xs inline-flex items-center gap-1"
                        title="Search Prowlarr for Audiobook"
                      >
                        <Headphones className="w-3.5 h-3.5 text-sky-400" /> Audio
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {releaseModal && (
        <ReleaseSearchModal
          bookId={releaseModal.book.id}
          bookTitle={releaseModal.book.title}
          authorName={releaseModal.book.authorName}
          initialMediaType={releaseModal.mediaType}
          onClose={() => setReleaseModal(null)}
        />
      )}
    </div>
  );
}

function MetadataPill({
  hardcoverId,
  openlibraryId,
}: {
  hardcoverId: string | null;
  openlibraryId: string | null;
}) {
  if (hardcoverId) {
    return (
      <span className="px-1.5 py-0.5 rounded bg-violet-600/90 text-white text-[10px] font-semibold shadow">
        Hardcover
      </span>
    );
  }
  if (openlibraryId) {
    return (
      <span className="px-1.5 py-0.5 rounded bg-sky-600/90 text-white text-[10px] font-semibold shadow">
        OpenLib
      </span>
    );
  }
  return (
    <span className="px-1.5 py-0.5 rounded bg-slate-800/90 text-slate-400 text-[10px] font-medium border border-slate-700/80">
      Local
    </span>
  );
}

function StatCard({
  label,
  value,
  sub,
  accent = 'text-white',
}: {
  label: string;
  value: number;
  sub: string;
  accent?: string;
}) {
  return (
    <div className="rounded-xl bg-slate-900/70 border border-slate-800/80 p-4">
      <div className="text-xs font-medium text-slate-400">{label}</div>
      <div className={`text-2xl font-bold mt-1 ${accent}`}>{value}</div>
      <div className="text-xs text-slate-500 mt-0.5">{sub}</div>
    </div>
  );
}
