import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { MigrationActionCategory, MigrationActionDTO } from '@bookdrop/shared';
import { AlertTriangle, Archive, FolderSync, Play, RefreshCw } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { ConfirmModal } from '../components/ConfirmModal';
import { useToast } from '../components/ToastProvider';

const KIND_LABELS: Record<MigrationActionDTO['kind'], string> = {
  rename_folder: 'Normalize Book Folders (Template)',
  rename_file: 'Normalize Book & Audiobook Filenames',
  merge_author_case: 'Merge Duplicate Author Casing',
  organize_loose_file: 'Organize Loose Root Files',
  convert_to_epub: 'Convert Non-EPUB to EPUB',
  flag_stray_file: 'Flagged Stray Files (Manual Review)',
  strip_calibre_id: 'Strip Calibre (n) Folder IDs',
  cleanup_calibre_artifact: 'Archive Calibre Artifacts (_calibre_backup/)',
};

export function MigrationPage({ mode }: { mode: MigrationActionCategory }) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [triggerAbsScan, setTriggerAbsScan] = useState(true);
  const [showConfirm, setShowConfirm] = useState(false);

  const isCalibre = mode === 'calibre';

  const { data: plan, isFetching, refetch, error } = useQuery({
    queryKey: ['migration-plan'],
    queryFn: api.getMigrationPlan,
  });

  const visibleActions = useMemo(
    () => (plan?.actions ?? []).filter((a) => a.category === mode),
    [plan?.actions, mode]
  );

  useEffect(() => {
    setSelected(new Set(visibleActions.filter((a) => a.safeByDefault).map((a) => a.id)));
  }, [visibleActions]);

  const execMutation = useMutation({
    mutationFn: () => api.executeMigration([...selected], triggerAbsScan),
    onSuccess: (res) => {
      void refetch();
      queryClient.invalidateQueries({ queryKey: ['books'] });
      queryClient.invalidateQueries({ queryKey: ['activity'] });
      toast({
        title: `${isCalibre ? 'Calibre migration' : 'Organize & Rename'} complete (${res.succeeded}/${res.executed} succeeded)`,
        description: [
          res.failed > 0 ? `${res.failed} failed` : null,
          res.backupDir ? `Backup: ${res.backupDir}` : null,
          res.absScanTriggered ? 'ABS scan triggered' : null,
        ]
          .filter(Boolean)
          .join(' · '),
        tone: res.failed > 0 ? 'warning' : 'success',
        durationMs: 6000,
      });
    },
    onError: (err) => {
      toast({
        title: `${isCalibre ? 'Calibre migration' : 'Organize & Rename'} failed`,
        description: err instanceof Error ? err.message : String(err),
        tone: 'error',
      });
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
    setSelected((prev) => {
      const next = new Set(prev);
      for (const a of visibleActions) {
        if (a.kind === kind) {
          if (on) next.add(a.id);
          else next.delete(a.id);
        }
      }
      return next;
    });
  };

  const grouped = new Map<MigrationActionDTO['kind'], MigrationActionDTO[]>();
  for (const a of visibleActions) {
    const list = grouped.get(a.kind) ?? [];
    list.push(a);
    grouped.set(a.kind, list);
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight flex items-center gap-2">
            {isCalibre ? (
              <>
                <Archive className="w-6 h-6 text-amber-400" /> Calibre Migration (One-Time Cleanup)
              </>
            ) : (
              <>
                <FolderSync className="w-6 h-6 text-indigo-400" /> Organize &amp; Rename
              </>
            )}
          </h1>
          <p className="text-sm text-slate-400 mt-1">
            {isCalibre ? (
              <>
                Optional one-time cleanup — <strong className="text-slate-300">not required</strong>.
                Bookdrop is designed so you don&apos;t have to rely on Calibre (EPUB conversion and
                normalization are already built in under{' '}
                <Link to="/settings#conversion" className="text-indigo-400 hover:underline">
                  Settings → Ebook Conversion
                </Link>
                ), and this tool helps you migrate off it by stripping Calibre{' '}
                <code className="text-slate-300">(n)</code> folder IDs into your naming template and
                safely archiving Calibre leftovers (<code className="text-slate-300">metadata.db</code>
                , <code className="text-slate-300">metadata.opf</code>) into{' '}
                <code className="text-slate-300">_calibre_backup/</code>.
              </>
            ) : (
              <>
                Dry-run preview comparing your Ebooks &amp; Audiobooks on disk against your
                configured Naming Templates. Normalizes folder and file names, merges case-duplicate
                author folders, organizes loose root files, and converts non-EPUBs.
              </>
            )}
          </p>
        </div>

        <button
          onClick={() => void refetch()}
          disabled={isFetching}
          className="px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-sm font-medium inline-flex items-center gap-2"
        >
          <RefreshCw className={`w-4 h-4 ${isFetching ? 'animate-spin' : ''}`} />
          Refresh Preview
        </button>
      </div>

      {error && (
        <div className="p-4 rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-300 text-sm">
          {(error as Error).message}
        </div>
      )}

      {plan && (
        <>
          {isCalibre ? (
            <div className="grid grid-cols-2 md:grid-cols-2 gap-2.5 text-center max-w-md">
              <MiniCount label="Calibre (n) Folders" count={plan.summary.stripCalibreId} />
              <MiniCount label="Calibre Artifacts" count={plan.summary.cleanupCalibreArtifact} />
            </div>
          ) : (
            <div className="grid grid-cols-2 md:grid-cols-6 gap-2.5 text-center">
              <MiniCount label="Folders" count={plan.summary.renameFolder} />
              <MiniCount label="Filenames" count={plan.summary.renameFile} />
              <MiniCount label="Author Case" count={plan.summary.mergeAuthorCase} />
              <MiniCount label="Loose Files" count={plan.summary.organizeLooseFile} />
              <MiniCount label="Convert EPUB" count={plan.summary.convertToEpub} />
              <MiniCount label="Stray Files" count={plan.summary.flagStrayFile} />
            </div>
          )}

          <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4 flex flex-wrap items-center justify-between gap-4">
            <div className="flex flex-wrap items-center gap-4 text-sm">
              <span className="font-medium text-slate-200">
                Selected: <strong className="text-indigo-300">{selected.size}</strong> /{' '}
                {visibleActions.length} actions
              </span>
              <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={triggerAbsScan}
                  onChange={(e) => setTriggerAbsScan(e.target.checked)}
                />
                Trigger media server scan after execution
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

          {visibleActions.length === 0 ? (
            <div className="rounded-xl border border-slate-800 bg-slate-900/40 p-10 text-center text-slate-400 text-sm">
              {isCalibre
                ? 'All Calibre leftovers are cleared! No Calibre (n) folder IDs or artifacts remain.'
                : 'Your library matches your Naming Templates! No folder/file renames, case duplicates, or loose files found.'}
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
          title={isCalibre ? 'Execute Calibre Migration' : 'Execute Organize & Rename'}
          description={`Run ${selected.size} selected ${isCalibre ? 'Calibre migration' : 'organize & rename'} action${selected.size === 1 ? '' : 's'} against your library?`}
          details={
            isCalibre
              ? 'Calibre artifacts are archived to _calibre_backup/ (never permanently deleted), and existing metadata.json & cover.jpg files are kept inside renamed folders.'
              : 'Existing metadata.json, cover.jpg, and .original_epub backups are preserved inside renamed folders.'
          }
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
