import { AlertTriangle, X } from 'lucide-react';
import { useEffect } from 'react';

export function ConfirmModal({
  title,
  description,
  details,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  tone = 'primary',
  isPending = false,
  onConfirm,
  onCancel,
}: {
  title: string;
  description: string;
  details?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: 'primary' | 'danger' | 'success';
  isPending?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isPending) onCancel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isPending, onCancel]);

  const confirmStyles =
    tone === 'danger'
      ? 'bg-rose-600 hover:bg-rose-500 text-white'
      : tone === 'success'
        ? 'bg-emerald-600 hover:bg-emerald-500 text-white'
        : 'bg-indigo-600 hover:bg-indigo-500 text-white';

  const iconStyles =
    tone === 'danger'
      ? 'bg-rose-500/15 text-rose-400 border-rose-500/30'
      : tone === 'success'
        ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30'
        : 'bg-indigo-500/15 text-indigo-400 border-indigo-500/30';

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={() => !isPending && onCancel()}
    >
      <div
        className="bg-slate-900 border border-slate-700/80 rounded-xl w-full max-w-md shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className={`p-2 rounded-lg border ${iconStyles}`}>
              <AlertTriangle className="w-4 h-4" />
            </div>
            <h2 className="text-base font-semibold text-slate-100">{title}</h2>
          </div>
          <button
            type="button"
            disabled={isPending}
            onClick={onCancel}
            className="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-5 py-4 space-y-2.5 text-sm">
          <p className="text-slate-200 leading-relaxed">{description}</p>
          {details && (
            <p className="text-xs text-slate-400 bg-slate-950/80 border border-slate-800 rounded-lg px-3 py-2 leading-relaxed">
              {details}
            </p>
          )}
        </div>

        <div className="px-5 py-3.5 bg-slate-950/50 border-t border-slate-800 flex items-center justify-end gap-2.5">
          <button
            type="button"
            disabled={isPending}
            onClick={onCancel}
            className="px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-sm text-slate-200 font-medium"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            disabled={isPending}
            onClick={onConfirm}
            className={`px-4 py-2 rounded-lg text-sm font-medium disabled:opacity-50 ${confirmStyles}`}
          >
            {isPending ? 'Working...' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
