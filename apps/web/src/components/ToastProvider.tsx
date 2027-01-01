import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react';
import { createContext, useCallback, useContext, useState, type ReactNode } from 'react';

export type ToastTone = 'success' | 'error' | 'info' | 'warning';

export interface ToastInput {
  title: string;
  description?: string;
  tone?: ToastTone;
  durationMs?: number;
}

interface ToastItem extends ToastInput {
  id: number;
  tone: ToastTone;
}

interface ToastContextValue {
  toast: (input: ToastInput) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

let nextId = 1;

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);

  const dismiss = useCallback((id: number) => {
    setItems((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const toast = useCallback(
    (input: ToastInput) => {
      const id = nextId++;
      const tone = input.tone ?? 'success';
      const durationMs = input.durationMs ?? (tone === 'error' ? 6000 : 4000);
      setItems((prev) => [...prev.slice(-4), { ...input, id, tone }]);
      window.setTimeout(() => dismiss(id), durationMs);
    },
    [dismiss]
  );

  return (
    <ToastContext.Provider value={{ toast }}>
      {children}
      <div className="fixed bottom-5 right-5 z-[60] flex flex-col gap-2.5 w-full max-w-sm pointer-events-none px-4 sm:px-0">
        {items.map((item) => {
          const styles =
            item.tone === 'success'
              ? 'border-emerald-500/40 bg-slate-900/95 text-emerald-200'
              : item.tone === 'error'
                ? 'border-rose-500/40 bg-slate-900/95 text-rose-200'
                : item.tone === 'warning'
                  ? 'border-amber-500/40 bg-slate-900/95 text-amber-200'
                  : 'border-sky-500/40 bg-slate-900/95 text-sky-200';

          const Icon =
            item.tone === 'success'
              ? CheckCircle2
              : item.tone === 'error'
                ? XCircle
                : item.tone === 'warning'
                  ? AlertTriangle
                  : Info;

          const iconColor =
            item.tone === 'success'
              ? 'text-emerald-400'
              : item.tone === 'error'
                ? 'text-rose-400'
                : item.tone === 'warning'
                  ? 'text-amber-400'
                  : 'text-sky-400';

          return (
            <div
              key={item.id}
              className={`pointer-events-auto rounded-xl border px-4 py-3 shadow-2xl backdrop-blur-md flex items-start gap-3 ${styles}`}
            >
              <Icon className={`w-4 h-4 shrink-0 mt-0.5 ${iconColor}`} />
              <div className="flex-1 min-w-0">
                <div className="text-sm font-medium text-slate-100">{item.title}</div>
                {item.description && (
                  <div className="text-xs text-slate-400 mt-0.5 break-words">
                    {item.description}
                  </div>
                )}
              </div>
              <button
                type="button"
                onClick={() => dismiss(item.id)}
                className="p-0.5 rounded text-slate-400 hover:text-white shrink-0"
                aria-label="Dismiss notification"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          );
        })}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error('useToast must be used within ToastProvider');
  return ctx;
}
