import { BookOpen } from 'lucide-react';
import { useState } from 'react';

export function BookCover({
  bookId,
  title,
  version,
  className = 'w-10 h-14',
}: {
  bookId: number;
  title: string;
  version?: string;
  className?: string;
}) {
  const [failed, setFailed] = useState(false);

  if (failed) {
    return (
      <div
        className={`${className} rounded-md bg-slate-800 border border-slate-700/80 flex items-center justify-center text-slate-500 shrink-0`}
      >
        <BookOpen className="w-1/3 h-1/3" />
      </div>
    );
  }

  const src = version
    ? `/api/books/${bookId}/cover?v=${encodeURIComponent(version)}`
    : `/api/books/${bookId}/cover`;

  return (
    <img
      src={src}
      alt={title}
      loading="lazy"
      onError={() => setFailed(true)}
      className={`${className} object-cover rounded-md border border-slate-700/80 bg-slate-800 shrink-0`}
    />
  );
}
