import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { MigrationActionDTO } from '@bookdrop/shared';
import { AlertTriangle, CheckCircle2, FolderSync, Play, RefreshCw } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api } from '../api';
import { ConfirmModal } from '../components/ConfirmModal';

const KIND_LABELS: Record<MigrationActionDTO['kind'], string> = {
  strip_calibre_id: 'Strip Calibre (n) Folder IDs',
  merge_author_case: 'Merge Duplicate Author Casing',
  organize_loose_file: 'Organize Loose Root Files',
  convert_to_epub: 'Convert Non-EPUB to EPUB',
  cleanup_calibre_artifact: 'Archive Calibre Artifacts (_calibre_backup/)',
  flag_stray_file: 'Flagged Stray Files (Manual Review)',
};

export function MigrationPage() {
  const queryClient = useQueryClient();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [triggerAbsScan, setTriggerAbsScan] = useState(true);
  const [showConfirm, setShowConfirm] = useState(false);

  const { data: plan, isFetching, refetch, error } = useQuery({
    queryKey: ['migration-plan'],
    queryFn: api.getMigrationPlan,
  });

  useEffect(() => {
    if (plan) {
      setSelected(new Set(plan.actions.filter((a) => a.safeByDefault).map((a) => a.id)));
    }
  }, [plan]);

  const execMutation = useMutation({
    mutationFn: () => api.executeMigration([...selected], triggerAbsScan),
    onSuccess: () => {
      void refetch();
      queryClient.invalidateQueries({ queryKey: ['books'] });
      queryClient.invalidateQueries({ queryKey: ['activity'] });
    },
  });

  const toggle = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const selectKind = (kind: MigrationActionDTO['kind'], on: boolean) => {
    if (!plan) return;
    setSelected((prev) => {
      const next = new Set(prev);
      for (const a of plan.actions) {
        if (a.kind === kind) {
          if (on) next.add(a.id);
          else next.delete(a.id);
        }
      }
      return next;
    });
  };

  const grouped = new Map<MigrationActionDTO['kind'], MigrationActionDTO[]>();
  for (const a of plan?.actions ?? []) {
    const list = grouped.get(a.kind) ?? [];
    list.push(a);
    grouped.set(a.kind, list);
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight flex items-center gap-2">
            <FolderSync className="w-6 h-6 text-indigo-400" /> Calibre → Clean ABS Migration
          </h1>
          <p className="text-sm text-slate-400 mt-1">
            Dry-run preview before touching any files. Strips Calibre <code className="text-slate-300">(n)</code>{' '}
            suffixes, merges case-duplicate author folders, and safely archives Calibre leftovers into{' '}
            <code className="text-slate-300">_calibre_backup/</code> while keeping ABS{' '}
            <code className="text-slate-300">metadata.json</code> intact.
          </p>
        </div>

        <button
          onClick={() => void refetch()}
          disabled={isFetching}
          className="px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-sm font-medium inline-flex items-center gap-2"
        >
          <RefreshCw className={`w-4 h-4 ${isFetching ? 'animate-spin' : ''}`} />
          Refresh Dry-Run Plan
        </button>
      </div>

      {error && (
        <div className="p-4 rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-300 text-sm">
          {(error as Error).message}
        </div>
      )}

      {plan && (
        <>
          <div className="grid grid-cols-2 md:grid-cols-6 gap-2.5 text-center">
            <MiniCount label="Strip (n)" count={plan.summary.stripCalibreId} />
            <MiniCount label="Author Case" count={plan.summary.mergeAuthorCase} />
            <MiniCount label="Loose Files" count={plan.summary.organizeLooseFile} />
            <MiniCount label="Convert EPUB" count={plan.summary.convertToEpub} />
            <MiniCount label="Calibre Cruft" count={plan.summary.cleanupCalibreArtifact} />
            <MiniCount label="Stray Files" count={plan.summary.flagStrayFile} />
          </div>

          <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4 flex flex-wrap items-center justify-between gap-4">
            <div className="flex flex-wrap items-center gap-4 text-sm">
              <span className="font-medium text-slate-200">
                Selected: <strong className="text-indigo-300">{selected.size}</strong> /{' '}
                {plan.actions.length} actions
              </span>
              <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={triggerAbsScan}
                  onChange={(e) => setTriggerAbsScan(e.target.checked)}
                />
                Trigger Audiobookshelf library scan after execution
              </label>
            </div>

            <button
              disabled={selected.size === 0 || execMutation.isPending}
              onClick={() => setShowConfirm(true)}
              className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:bg-slate-800 disabled:text-slate-500 text-sm font-medium inline-flex items-center gap-2"
            >
              <Play className="w-4 h-4" />
              {execMutation.isPending ? 'Executing...' : `Execute ${selected.size} Actions`}
            </button>
          </div>

          {execMutation.data && (
            <div className="p-4 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-sm text-emerald-200 space-y-1">
              <div className="font-semibold flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                Executed {execMutation.data.executed} actions: {execMutation.data.succeeded}{' '}
                succeeded, {execMutation.data.failed} failed.
              </div>
              {execMutation.data.backupDir && (
                <div className="text-xs font-mono text-emerald-300/90">
                  Backup folder: {execMutation.data.backupDir}
                </div>
              )}
              {execMutation.data.absScanTriggered && (
                <div className="text-xs text-emerald-300">Audiobookshelf scan triggered.</div>
              )}
            </div>
          )}

          {plan.actions.length === 0 ? (
            <div className="rounded-xl border border-slate-800 bg-slate-900/40 p-10 text-center text-slate-400 text-sm">
              Your folders look completely clean! No Calibre IDs, case duplicates, or loose files found.
            </div>
          ) : (
            <div className="space-y-4">
              {Array.from(grouped.entries()).map(([kind, items]) => (
                <div
                  key={kind}
                  className="rounded-xl border border-slate-800 bg-slate-900/50 overflow-hidden"
                >
                  <div className="px-4 py-3 bg-slate-900 border-b border-slate-800 flex items-center justify-between">
                    <h2 className="font-semibold text-sm">
                      {KIND_LABELS[kind]} ({items.length})
                    </h2>
                    {kind !== 'flag_stray_file' && (
                      <div className="flex items-center gap-2 text-xs">
                        <button
                          onClick={() => selectKind(kind, true)}
                          className="text-indigo-400 hover:underline"
                        >
                          Select all
                        </button>
                        <span className="text-slate-600">|</span>
                        <button
                          onClick={() => selectKind(kind, false)}
                          className="text-slate-400 hover:underline"
                        >
                          None
                        </button>
                      </div>
                    )}
                  </div>

                  <div className="divide-y divide-slate-800/60 max-h-80 overflow-y-auto">
                    {items.map((action) => (
                      <label
                        key={action.id}
                        className="px-4 py-2.5 flex items-start gap-3 hover:bg-slate-800/30 cursor-pointer text-xs"
                      >
                        <input
                          type="checkbox"
                          disabled={action.kind === 'flag_stray_file'}
                          checked={selected.has(action.id)}
                          onChange={() => toggle(action.id)}
                          className="mt-0.5"
                        />
                        <div className="flex-1 min-w-0">
                          <div className="text-slate-200 font-medium">{action.description}</div>
                          <div className="text-slate-500 font-mono truncate">
                            {action.sourcePath}
                            {action.targetPath ? ` → ${action.targetPath}` : ''}
                          </div>
                          {action.warning && (
                            <div className="text-amber-300 mt-0.5 flex items-center gap-1">
                              <AlertTriangle className="w-3.5 h-3.5" /> {action.warning}
                            </div>
                          )}
                        </div>
                      </label>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </>
      )}

      {showConfirm && (
        <ConfirmModal
          title="Execute Migration Actions"
          description={`Run ${selected.size} selected migration action${selected.size === 1 ? '' : 's'} against your library folders?`}
          details="Calibre artifacts are archived to _calibre_backup/ (never permanently deleted), and existing ABS metadata.json & cover.jpg files are kept inside renamed folders."
          confirmLabel={`Execute ${selected.size} Action${selected.size === 1 ? '' : 's'}`}
          tone="success"
          isPending={execMutation.isPending}
          onCancel={() => setShowConfirm(false)}
          onConfirm={() => {
            execMutation.mutate(undefined, {
              onSettled: () => setShowConfirm(false),
            });
          }}
        />
      )}
    </div>
  );
}

function MiniCount({ label, count }: { label: string; count: number }) {
  return (
    <div className="rounded-lg bg-slate-900/70 border border-slate-800 py-2.5 px-3">
      <div className="text-lg font-bold text-slate-100">{count}</div>
      <div className="text-[11px] text-slate-400">{label}</div>
    </div>
  );
}
