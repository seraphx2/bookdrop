import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { MediaType } from '@bookdrop/shared';
import { ArrowLeft, BookOpen, HardDriveDownload, Headphones, Search, Sparkles, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, formatBytes } from '../api';
import { BookCover } from '../components/BookCover';
import { ConfirmModal } from '../components/ConfirmModal';
import { MetadataEnrichModal } from '../components/MetadataEnrichModal';
import { QbitImportModal } from '../components/QbitImportModal';
import { ReleaseSearchModal } from '../components/ReleaseSearchModal';
import { FormatStatusBadge } from '../components/StatusBadge';
import { useToast } from '../components/ToastProvider';

export function BookDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const bookId = Number(id);
  const [searchType, setSearchType] = useState<MediaType | null>(null);
  const [qbitImportType, setQbitImportType] = useState<MediaType | null>(null);
  const [showEnrichModal, setShowEnrichModal] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);

  const { data: book, isLoading } = useQuery({
    queryKey: ['book', bookId],
    queryFn: () => api.getBook(bookId),
    enabled: Number.isFinite(bookId),
  });

  const toggleMutation = useMutation({
    mutationFn: (patch: Record<string, unknown>) => api.updateBook(bookId, patch),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['book', bookId] });
      queryClient.invalidateQueries({ queryKey: ['books'] });
      queryClient.invalidateQueries({ queryKey: ['stats'] });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: () => api.deleteBook(bookId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['books'] });
      queryClient.invalidateQueries({ queryKey: ['stats'] });
      toast({
        tone: 'info',
        title: book ? `Removed "${book.title}"` : 'Book removed',
        description: 'Removed from Bookdrop database (files on disk untouched).',
      });
      navigate('/');
    },
    onError: (err) => {
      toast({
        tone: 'error',
        title: 'Failed to remove book',
        description: String(err),
      });
    },
  });

  if (isLoading) return <div className="text-slate-400 py-12">Loading book...</div>;
  if (!book) return <div className="text-rose-400 py-12">Book not found.</div>;

  const ebookFiles = book.files.filter((f) => f.mediaType === 'ebook');
  const audioFiles = book.files.filter((f) => f.mediaType === 'audiobook');

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link
          to="/"
          className="text-sm text-slate-400 hover:text-white inline-flex items-center gap-1.5"
        >
          <ArrowLeft className="w-4 h-4" /> Back to Library
        </Link>
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() =>
              setQbitImportType(
                book.ebookStatus !== 'available'
                  ? 'ebook'
                  : book.audiobookStatus !== 'available'
                    ? 'audiobook'
                    : 'ebook'
              )
            }
            className="px-3 py-1.5 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/30 text-emerald-200 border border-emerald-500/30 text-xs font-medium inline-flex items-center gap-1.5"
            title="Find & import directly from an existing download in your download client"
          >
            <HardDriveDownload className="w-3.5 h-3.5" />
            Local Import
          </button>
          <button
            onClick={() => setShowEnrichModal(true)}
            className="px-3 py-1.5 rounded-lg bg-violet-600/20 hover:bg-violet-600/30 text-violet-200 border border-violet-500/30 text-xs font-medium inline-flex items-center gap-1.5"
          >
            <Sparkles className="w-3.5 h-3.5" />
            Enrich via Hardcover
          </button>
          <button
            onClick={() => setShowDeleteConfirm(true)}
            className="px-3 py-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 border border-rose-500/30 text-xs font-medium inline-flex items-center gap-1.5"
          >
            <Trash2 className="w-3.5 h-3.5" /> Remove from DB
          </button>
        </div>
      </div>

      <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-6 flex flex-col md:flex-row gap-6">
        <BookCover bookId={book.id} title={book.title} version={book.updatedAt} className="w-36 h-52" />

        <div className="space-y-3 flex-1 min-w-0">
          <div>
            <h1 className="text-2xl font-bold">{book.title}</h1>
            {book.subtitle && <p className="text-slate-400 text-sm">{book.subtitle}</p>}
            <p className="text-indigo-300 font-medium mt-1">{book.authorName}</p>
          </div>

          <div className="flex flex-wrap gap-2 text-xs text-slate-300">
            {book.seriesName && (
              <span className="px-2.5 py-1 rounded-md bg-slate-800 border border-slate-700">
                Series: {book.seriesName}
                {book.seriesPosition ? ` #${book.seriesPosition}` : ''}
              </span>
            )}
            {book.publishedYear && (
              <span className="px-2.5 py-1 rounded-md bg-slate-800 border border-slate-700">
                Published: {book.publishedYear}
              </span>
            )}
            {book.isbn13 && (
              <span className="px-2.5 py-1 rounded-md bg-slate-800 border border-slate-700 font-mono">
                ISBN-13: {book.isbn13}
              </span>
            )}
            {book.hardcoverId && (
              <span className="px-2.5 py-1 rounded-md bg-indigo-500/15 text-indigo-300 border border-indigo-500/30">
                Hardcover #{book.hardcoverId}
              </span>
            )}
          </div>

          {book.description && (
            <p className="text-sm text-slate-300 leading-relaxed whitespace-pre-line max-h-40 overflow-y-auto">
              {book.description.replace(/<[^>]+>/g, '')}
            </p>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <FormatPanel
          mediaType="ebook"
          title="Ebook"
          icon={<BookOpen className="w-5 h-5 text-fuchsia-400" />}
          status={book.ebookStatus}
          monitored={book.monitoredEbook}
          files={ebookFiles}
          onToggleMonitor={() =>
            toggleMutation.mutate({ monitoredEbook: !book.monitoredEbook })
          }
          onSearch={() => setSearchType('ebook')}
        />
        <FormatPanel
          mediaType="audiobook"
          title="Audiobook"
          icon={<Headphones className="w-5 h-5 text-sky-400" />}
          status={book.audiobookStatus}
          monitored={book.monitoredAudiobook}
          files={audioFiles}
          onToggleMonitor={() =>
            toggleMutation.mutate({ monitoredAudiobook: !book.monitoredAudiobook })
          }
          onSearch={() => setSearchType('audiobook')}
        />
      </div>

      {searchType && (
        <ReleaseSearchModal
          bookId={book.id}
          bookTitle={book.title}
          authorName={book.authorName}
          initialMediaType={searchType}
          onClose={() => setSearchType(null)}
        />
      )}

      {qbitImportType && (
        <QbitImportModal
          bookId={book.id}
          bookTitle={book.title}
          authorName={book.authorName}
          initialMediaType={qbitImportType}
          onClose={() => setQbitImportType(null)}
        />
      )}

      {showEnrichModal && (
        <MetadataEnrichModal
          book={book}
          onClose={() => setShowEnrichModal(false)}
        />
      )}

      {showDeleteConfirm && (
        <ConfirmModal
          title="Remove Book from Bookdrop"
          description={`Remove "${book.title}" by ${book.authorName} from Bookdrop's database?`}
          details="Your ebook and audiobook files on disk will NOT be deleted."
          confirmLabel="Remove from DB"
          tone="danger"
          isPending={deleteMutation.isPending}
          onCancel={() => setShowDeleteConfirm(false)}
          onConfirm={() => deleteMutation.mutate()}
        />
      )}
    </div>
  );
}

function FormatPanel({
  mediaType,
  title,
  icon,
  status,
  monitored,
  files,
  onToggleMonitor,
  onSearch,
}: {
  mediaType: MediaType;
  title: string;
  icon: React.ReactNode;
  status: any;
  monitored: boolean;
  files: any[];
  onToggleMonitor: () => void;
  onSearch: () => void;
}) {
  return (
    <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          {icon}
          <h2 className="font-semibold text-base">{title}</h2>
          <FormatStatusBadge mediaType={mediaType} status={status} compact />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={onToggleMonitor}
            className={`px-2.5 py-1 rounded-md text-xs font-medium border ${
              monitored
                ? 'bg-indigo-600/20 text-indigo-300 border-indigo-500/30'
                : 'bg-slate-800 text-slate-400 border-slate-700'
            }`}
          >
            {monitored ? 'Monitored' : 'Unmonitored'}
          </button>
          <button
            onClick={onSearch}
            className="px-3 py-1 rounded-md bg-indigo-600 hover:bg-indigo-500 text-xs font-medium inline-flex items-center gap-1.5"
          >
            <Search className="w-3.5 h-3.5" /> Interactive Search
          </button>
        </div>
      </div>

      {files.length === 0 ? (
        <p className="text-xs text-slate-500">No tracked files on disk for this format.</p>
      ) : (
        <div className="space-y-2">
          {files.map((f) => (
            <div
              key={f.id}
              className="p-3 rounded-lg bg-slate-950/70 border border-slate-800 text-xs space-y-1"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-slate-200 break-all">{f.relativePath}</span>
                <span className="px-1.5 py-0.5 rounded bg-slate-800 uppercase font-mono shrink-0">
                  {f.format}
                </span>
              </div>
              <div className="flex flex-wrap gap-3 text-slate-400">
                <span>Root: {f.rootPath}</span>
                <span>{f.fileCount} file(s)</span>
                <span>{formatBytes(f.sizeBytes)}</span>
                {f.convertedFrom && (
                  <span className="text-violet-300">Converted from .{f.convertedFrom}</span>
                )}
                <span
                  className={
                    f.fileStatus === 'present'
                      ? 'text-emerald-400'
                      : f.fileStatus === 'needs_conversion'
                        ? 'text-amber-400'
                        : 'text-rose-400'
                  }
                >
                  Status: {f.fileStatus}
                </span>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
