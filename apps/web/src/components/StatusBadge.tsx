import type { FormatStatus, MediaType } from '@bookdrop/shared';
import { BookOpen, Headphones } from 'lucide-react';

const STATUS_STYLES: Record<FormatStatus, string> = {
  available: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  missing: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  searching: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
  queued: 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30',
  downloading: 'bg-blue-500/15 text-blue-300 border-blue-500/30',
  converting: 'bg-violet-500/15 text-violet-300 border-violet-500/30',
  importing: 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30',
  failed: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
  unmonitored: 'bg-slate-800/80 text-slate-500 border-slate-700/60',
};

const LABELS: Record<FormatStatus, string> = {
  available: 'Available',
  missing: 'Missing',
  searching: 'Searching',
  queued: 'Queued',
  downloading: 'Downloading',
  converting: 'Converting',
  importing: 'Importing',
  failed: 'Failed',
  unmonitored: 'Not Tracked',
};

export function FormatStatusBadge({
  mediaType,
  status,
  compact = false,
}: {
  mediaType: MediaType;
  status: FormatStatus;
  compact?: boolean;
}) {
  const Icon = mediaType === 'ebook' ? BookOpen : Headphones;
  const iconColor =
    status === 'unmonitored'
      ? 'text-slate-500'
      : mediaType === 'ebook'
        ? 'text-fuchsia-400'
        : 'text-sky-400';
  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border text-xs font-medium whitespace-nowrap shrink-0 ${STATUS_STYLES[status]}`}
      title={`${mediaType === 'ebook' ? 'Ebook' : 'Audiobook'}: ${LABELS[status]}`}
    >
      <Icon className={`w-3.5 h-3.5 shrink-0 ${iconColor}`} />
      {!compact && <span>{mediaType === 'ebook' ? 'Ebook' : 'Audio'}:</span>}
      <span>{LABELS[status]}</span>
    </span>
  );
}
