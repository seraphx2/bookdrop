import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { BookdropSettings } from '@bookdrop/shared';
import {
  BookMarked,
  CheckCircle2,
  Download,
  Eye,
  EyeOff,
  FileText,
  FolderOpen,
  Plus,
  Radio,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Server,
  Settings,
  Trash2,
  Wrench,
  XCircle,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { api } from '../api';
import { useToast } from '../components/ToastProvider';

type SectionId =
  | 'paths'
  | 'naming'
  | 'conversion'
  | 'opds'
  | 'hardcover'
  | 'prowlarr'
  | 'qbit'
  | 'abs';

const SECTION_KEYS: Record<SectionId, Array<keyof BookdropSettings>> = {
  paths: ['ebooksDir', 'audiobooksDir'],
  naming: [
    'ebookFolderTemplate',
    'ebookFileTemplate',
    'audiobookFolderTemplate',
    'audiobookFileTemplate',
    'audiobookMultiFileTemplate',
  ],
  conversion: ['conversionMode', 'keepOriginalEpubBackup', 'ebookConvertPath'],
  opds: ['opdsEnabled', 'opdsUsername', 'opdsPassword'],
  hardcover: ['hardcoverApiToken'],
  prowlarr: [
    'prowlarrUrl',
    'prowlarrApiKey',
    'prowlarrIndexerIds',
    'prowlarrEbookCategories',
    'prowlarrAudiobookCategories',
    'preferFreeleech',
    'excludeVip',
  ],
  qbit: [
    'qbitUrl',
    'qbitUsername',
    'qbitPassword',
    'qbitEbookCategory',
    'qbitAudiobookCategory',
    'pollIntervalSeconds',
    'remotePathMappings',
  ],
  abs: [
    'absUrl',
    'absApiKey',
    'absEbookLibraryId',
    'absAudiobookLibraryId',
    'absAutoScan',
    'writeAbsMetadata',
  ],
};

function isSectionDirty(
  section: SectionId,
  saved: BookdropSettings | undefined,
  draft: BookdropSettings | null
): boolean {
  if (!saved || !draft) return false;
  return SECTION_KEYS[section].some(
    (key) => JSON.stringify(saved[key]) !== JSON.stringify(draft[key])
  );
}

const VALID_SECTIONS = new Set<SectionId>(Object.keys(SECTION_KEYS) as SectionId[]);

export function SettingsPage() {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const location = useLocation();
  const navigate = useNavigate();
  const { data: savedSettings, isLoading } = useQuery({
    queryKey: ['settings'],
    queryFn: api.getSettings,
  });
  const { data: health } = useQuery({
    queryKey: ['health'],
    queryFn: api.getHealth,
    refetchInterval: 60_000,
  });

  const [form, setForm] = useState<BookdropSettings | null>(null);
  const hashSection = location.hash.replace(/^#/, '') as SectionId;
  const activeSection: SectionId = VALID_SECTIONS.has(hashSection) ? hashSection : 'paths';
  const setActiveSection = (sec: SectionId) => {
    navigate({ pathname: location.pathname, hash: `#${sec}` }, { replace: false });
  };

  // Auto-load readable Prowlarr indexer names and ABS library names when those sections are open
  const { data: prowlarrMeta } = useQuery({
    queryKey: ['prowlarr-indexers', savedSettings?.prowlarrUrl],
    queryFn: () => api.testService('prowlarr', {}),
    enabled:
      activeSection === 'prowlarr' &&
      Boolean(savedSettings?.prowlarrUrl && savedSettings?.prowlarrApiKey),
    staleTime: 60_000,
  });

  const { data: absMeta } = useQuery({
    queryKey: ['abs-libraries', savedSettings?.absUrl],
    queryFn: () => api.testService('abs', {}),
    enabled:
      activeSection === 'abs' &&
      Boolean(savedSettings?.absUrl && savedSettings?.absApiKey),
    staleTime: 60_000,
  });
  const [testResults, setTestResults] = useState<
    Record<
      string,
      {
        ok: boolean;
        message: string;
        indexers?: Array<{ id: number; name: string }>;
        libraries?: Array<{ id: string; name: string }>;
      }
    >
  >({});

  useEffect(() => {
    if (savedSettings && !form) setForm(savedSettings);
  }, [savedSettings, form]);

  const dirtySections = useMemo(() => {
    const set = new Set<SectionId>();
    (Object.keys(SECTION_KEYS) as SectionId[]).forEach((sec) => {
      if (isSectionDirty(sec, savedSettings, form)) set.add(sec);
    });
    return set;
  }, [savedSettings, form]);

  const hasUnsavedChanges = dirtySections.size > 0;

  // Warn on tab close / refresh when there are unsaved changes
  useEffect(() => {
    if (!hasUnsavedChanges) return;
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [hasUnsavedChanges]);

  const saveMutation = useMutation({
    mutationFn: (next: BookdropSettings) => api.updateSettings(next),
    onSuccess: (updated) => {
      setForm(updated);
      toast({ title: 'Settings saved' });
      queryClient.setQueryData(['settings'], updated);
      queryClient.invalidateQueries({ queryKey: ['health'] });
    },
    onError: (err) => {
      toast({
        title: 'Failed to save settings',
        description: err instanceof Error ? err.message : String(err),
        tone: 'error',
      });
    },
  });

  const runTest = async (service: string, body: Record<string, unknown>) => {
    setTestResults((p) => ({ ...p, [service]: { ok: true, message: 'Testing...' } }));
    try {
      const res = await api.testService(service, body);
      setTestResults((p) => ({ ...p, [service]: res }));
    } catch (err) {
      setTestResults((p) => ({
        ...p,
        [service]: { ok: false, message: err instanceof Error ? err.message : String(err) },
      }));
    }
  };

  if (isLoading || !form) return <div className="text-slate-400 py-12">Loading settings...</div>;

  const setField = <K extends keyof BookdropSettings>(key: K, value: BookdropSettings[K]) => {
    setForm((prev) => (prev ? { ...prev, [key]: value } : prev));
  };

  const renderPathsSection = () => (
    <Section title="Library Paths">
      <div className="space-y-3">
        <Field
          label="Ebooks Root Folder"
          value={form.ebooksDir}
          onChange={(v) => setField('ebooksDir', v)}
          placeholder="/ebooks"
        />
        <Field
          label="Audiobooks Root Folder"
          value={form.audiobooksDir}
          onChange={(v) => setField('audiobooksDir', v)}
          placeholder="/audiobooks"
        />
      </div>
    </Section>
  );

  const previewPath = (folderTpl: string, fileTpl: string, ext: string) => {
    const sample = (tpl: string) =>
      tpl
        .replace(/\.\{ext\}$/i, '')
        .replace(/\{Author\}/gi, 'Jim Butcher')
        .replace(/\{Title\}/gi, 'Twelve Months')
        .replace(/\{Year\}/gi, '2026')
        .replace(/\{Series\}/gi, 'The Dresden Files')
        .replace(/\{SeriesPosition\}/gi, '18')
        .replace(/\{Part\}/gi, '01')
        .replace(/\{PartTotal\}/gi, '12')
        .replace(/\{OriginalName\}/gi, 'Chapter 01')
        .replace(/\(\s*\)/g, '')
        .replace(/\[\s*\]/g, '')
        .replace(/\s+/g, ' ')
        .trim();
    return `${sample(folderTpl)}/${sample(fileTpl)}.${ext}`;
  };

  const renderNamingSection = () => (
    <Section title="Naming Templates">
      <div className="space-y-4">
        <div className="space-y-2.5 p-3.5 rounded-lg bg-slate-950/50 border border-slate-800/80">
          <div className="text-xs font-semibold text-fuchsia-300 uppercase tracking-wider">
            Ebooks
          </div>
          <Field
            label="Ebook Folder Template"
            value={form.ebookFolderTemplate}
            onChange={(v) => setField('ebookFolderTemplate', v)}
            placeholder="{Author}/{Title} ({Year})"
          />
          <Field
            label="Ebook Filename Template (extension added automatically)"
            value={form.ebookFileTemplate}
            onChange={(v) => setField('ebookFileTemplate', v)}
            placeholder="{Author} - {Title} ({Year})"
          />
          <div className="text-[11px] text-slate-400 font-mono truncate">
            Preview:{' '}
            <span className="text-slate-200">
              {previewPath(form.ebookFolderTemplate, form.ebookFileTemplate, 'epub')}
            </span>
          </div>
        </div>

        <div className="space-y-2.5 p-3.5 rounded-lg bg-slate-950/50 border border-slate-800/80">
          <div className="text-xs font-semibold text-sky-300 uppercase tracking-wider">
            Audiobooks
          </div>
          <Field
            label="Audiobook Folder Template"
            value={form.audiobookFolderTemplate}
            onChange={(v) => setField('audiobookFolderTemplate', v)}
            placeholder="{Author}/{Title} ({Year})"
          />
          <Field
            label="Audiobook Filename Template (single-file .m4b)"
            value={form.audiobookFileTemplate}
            onChange={(v) => setField('audiobookFileTemplate', v)}
            placeholder="{Author} - {Title} ({Year})"
          />
          <div className="text-[11px] text-slate-400 font-mono truncate">
            Single-file:{' '}
            <span className="text-slate-200">
              {previewPath(form.audiobookFolderTemplate, form.audiobookFileTemplate, 'm4b')}
            </span>
          </div>
          <Field
            label="Audiobook Multi-Part Filename Template (multi-file .mp3; leave blank to keep original names)"
            value={form.audiobookMultiFileTemplate}
            onChange={(v) => setField('audiobookMultiFileTemplate', v)}
            placeholder="{Author} - {Title} ({Year}) - Part {Part}"
          />
          {form.audiobookMultiFileTemplate.trim() && (
            <div className="text-[11px] text-slate-400 font-mono truncate">
              Multi-part:{' '}
              <span className="text-slate-200">
                {previewPath(form.audiobookFolderTemplate, form.audiobookMultiFileTemplate, 'mp3')}
              </span>
            </div>
          )}
        </div>
      </div>
      <div className="text-[11px] text-slate-500">
        Tokens: <code className="text-slate-400">{'{Author}'}</code>,{' '}
        <code className="text-slate-400">{'{Title}'}</code>,{' '}
        <code className="text-slate-400">{'{Year}'}</code>,{' '}
        <code className="text-slate-400">{'{Series}'}</code>,{' '}
        <code className="text-slate-400">{'{SeriesPosition}'}</code>. Multi-part audiobooks also
        support <code className="text-slate-400">{'{Part}'}</code> (zero-padded),{' '}
        <code className="text-slate-400">{'{PartTotal}'}</code>, and{' '}
        <code className="text-slate-400">{'{OriginalName}'}</code>. Empty{' '}
        <code className="text-slate-400">()</code> are stripped automatically when Year is unknown.
        Calibre Migration uses both the Ebook Folder and Filename templates.
      </div>
    </Section>
  );

  const renderConversionSection = () => (
    <Section
      title="Ebook Conversion (Bundled ebook-convert)"
      action={
        <TestButton
          onClick={() => runTest('converter', {})}
          result={testResults.converter}
        />
      }
    >
      <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-slate-950/70 border border-slate-800 text-xs">
        <span className="text-slate-400">Converter Status</span>
        {health?.ebookConvert.available ? (
          <span className="inline-flex items-center gap-1.5 text-emerald-400 font-medium">
            <CheckCircle2 className="w-3.5 h-3.5" />
            Ready{health.ebookConvert.version ? ` (${health.ebookConvert.version})` : ''}
          </span>
        ) : (
          <span className="inline-flex items-center gap-1.5 text-amber-400 font-medium">
            <XCircle className="w-3.5 h-3.5" />
            Unavailable (bundled in Docker)
          </span>
        )}
      </div>
      <div>
        <label className="block text-xs font-medium text-slate-400 mb-1">Conversion Mode</label>
        <select
          value={form.conversionMode}
          onChange={(e) => setField('conversionMode', e.target.value as any)}
          className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-sm"
        >
          <option value="always_normalize">
            Always Normalize (All ebooks including EPUB → EPUB)
          </option>
          <option value="non_epub_only">
            Non-EPUB Only (Convert .mobi/.azw3/.fb2; keep .epub)
          </option>
          <option value="disabled">Disabled (Import as-is)</option>
        </select>
      </div>
      <label className="inline-flex items-start gap-2 text-xs text-slate-300 cursor-pointer pt-1">
        <input
          type="checkbox"
          className="mt-0.5"
          checked={form.keepOriginalEpubBackup}
          onChange={(e) => setField('keepOriginalEpubBackup', e.target.checked)}
        />
        <span>
          Keep unconverted backup as <code className="text-slate-200">*.original_epub</code> when
          normalizing EPUB → EPUB
        </span>
      </label>
    </Section>
  );

  const renderOpdsSection = () => (
    <Section title="Built-in OPDS 1.2 Server">
      <div className="space-y-2 text-xs bg-slate-950/70 border border-slate-800 rounded-lg px-3 py-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="truncate">
            <span className="text-slate-400">OPDS-Only Port (for Nginx / HTTPS proxy): </span>
            <code className="text-emerald-300 font-mono">
              {typeof window !== 'undefined'
                ? `${window.location.protocol}//${window.location.hostname}:8586/opds`
                : ':8586/opds'}
            </code>
          </div>
          <a
            href="/opds"
            target="_blank"
            rel="noreferrer"
            className="text-indigo-400 hover:underline font-medium shrink-0"
          >
            Open XML ↗
          </a>
        </div>
        <div className="text-[11px] text-slate-500">
          Port <code className="text-slate-400">8586</code> serves only{' '}
          <code className="text-slate-400">/opds/*</code> (catalog, covers, downloads) with zero UI
          or API routes exposed. Always put HTTPS (TLS) in front when exposing Basic Auth externally.
        </div>
      </div>
      <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
        <input
          type="checkbox"
          checked={form.opdsEnabled}
          onChange={(e) => setField('opdsEnabled', e.target.checked)}
        />
        <span>Enable OPDS 1.2 catalog for compatible e-reader apps</span>
      </label>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <Field
          label="Basic Auth Username (optional)"
          value={form.opdsUsername}
          onChange={(v) => setField('opdsUsername', v)}
          placeholder="Blank = open LAN"
        />
        <Field
          label="Basic Auth Password (optional)"
          type="password"
          value={form.opdsPassword}
          onChange={(v) => setField('opdsPassword', v)}
        />
      </div>
    </Section>
  );

  const renderHardcoverSection = () => (
    <Section
      title="Metadata — Hardcover"
      action={
        <TestButton
          onClick={() => runTest('hardcover', { hardcoverApiToken: form.hardcoverApiToken })}
          result={testResults.hardcover}
        />
      }
    >
      <Field
        label="Hardcover Personal API Token (Open Library fallback built-in)"
        type="password"
        value={form.hardcoverApiToken}
        onChange={(v) => setField('hardcoverApiToken', v)}
        placeholder="Token from hardcover.app/account/api"
      />
    </Section>
  );

  const renderProwlarrSection = () => (
    <Section
      title="Indexers — Prowlarr"
      action={
        <TestButton
          onClick={() =>
            runTest('prowlarr', {
              prowlarrUrl: form.prowlarrUrl,
              prowlarrApiKey: form.prowlarrApiKey,
            })
          }
          result={testResults.prowlarr}
        />
      }
    >
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <Field
          label="Prowlarr URL"
          value={form.prowlarrUrl}
          onChange={(v) => setField('prowlarrUrl', v)}
          placeholder="http://192.168.1.10:9696"
        />
        <Field
          label="Prowlarr API Key"
          type="password"
          value={form.prowlarrApiKey}
          onChange={(v) => setField('prowlarrApiKey', v)}
        />
      </div>
      <div className="flex flex-wrap gap-4 pt-1 text-xs text-slate-300">
        <label className="inline-flex items-center gap-2 cursor-pointer">
          <input
            type="checkbox"
            checked={form.preferFreeleech}
            onChange={(e) => setField('preferFreeleech', e.target.checked)}
          />
          <span>Boost Freeleech releases</span>
        </label>
        <label className="inline-flex items-center gap-2 cursor-pointer">
          <input
            type="checkbox"
            checked={form.excludeVip}
            onChange={(e) => setField('excludeVip', e.target.checked)}
          />
          <span>Deprioritize VIP-only</span>
        </label>
      </div>

      <div className="pt-2.5 border-t border-slate-800 space-y-1.5">
        <div className="text-xs font-medium text-slate-300">
          Pin Specific Indexers (optional)
        </div>
        {((testResults.prowlarr?.indexers ?? prowlarrMeta?.indexers)?.length ?? 0) > 0 ? (
          <div className="flex flex-wrap gap-1.5 pt-1">
            {(testResults.prowlarr?.indexers ?? prowlarrMeta?.indexers ?? []).map((idx) => {
              const checked = form.prowlarrIndexerIds.includes(idx.id);
              return (
                <label
                  key={idx.id}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-xs cursor-pointer ${
                    checked
                      ? 'bg-indigo-600/20 border-indigo-500/40 text-indigo-200'
                      : 'bg-slate-950 border-slate-800 text-slate-300'
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={(e) => {
                      const next = e.target.checked
                        ? [...form.prowlarrIndexerIds, idx.id]
                        : form.prowlarrIndexerIds.filter((id) => id !== idx.id);
                      setField('prowlarrIndexerIds', next);
                    }}
                  />
                  <span>{idx.name}</span>
                </label>
              );
            })}
          </div>
        ) : form.prowlarrIndexerIds.length > 0 ? (
          <div className="text-xs text-indigo-300 font-mono">
            Pinned IDs: {form.prowlarrIndexerIds.join(', ')}
          </div>
        ) : (
          <div className="text-[11px] text-slate-500">
            Auto-discovers enabled book &amp; audiobook indexers when none are pinned.
          </div>
        )}
      </div>
    </Section>
  );

  const renderQbitSection = () => (
    <Section
      title="Download Client — qBittorrent"
      action={
        <TestButton
          onClick={() =>
            runTest('qbit', {
              qbitUrl: form.qbitUrl,
              qbitUsername: form.qbitUsername,
              qbitPassword: form.qbitPassword,
            })
          }
          result={testResults.qbit}
        />
      }
    >
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div className="sm:col-span-2">
          <Field
            label="qBittorrent Web UI URL"
            value={form.qbitUrl}
            onChange={(v) => setField('qbitUrl', v)}
            placeholder="http://192.168.1.10:8080"
          />
        </div>
        <Field
          label="Username"
          value={form.qbitUsername}
          onChange={(v) => setField('qbitUsername', v)}
        />
        <Field
          label="Password"
          type="password"
          value={form.qbitPassword}
          onChange={(v) => setField('qbitPassword', v)}
        />
        <Field
          label="Ebooks Category"
          value={form.qbitEbookCategory}
          onChange={(v) => setField('qbitEbookCategory', v)}
        />
        <Field
          label="Audiobooks Category"
          value={form.qbitAudiobookCategory}
          onChange={(v) => setField('qbitAudiobookCategory', v)}
        />
        <Field
          label="Poll Interval (sec)"
          value={String(form.pollIntervalSeconds)}
          onChange={(v) =>
            setField('pollIntervalSeconds', Math.max(5, Number.parseInt(v, 10) || 20))
          }
        />
      </div>

      <div className="pt-3 border-t border-slate-800 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div>
            <div className="text-xs font-semibold text-slate-300">Remote Path Mappings</div>
            <div className="text-[11px] text-slate-500">
              Map qBittorrent&apos;s reported save path → Bookdrop&apos;s mounted path.
            </div>
          </div>
          <button
            type="button"
            onClick={() =>
              setField('remotePathMappings', [
                ...form.remotePathMappings,
                { remotePrefix: '/media/staging', localPrefix: '/downloads' },
              ])
            }
            className="px-2.5 py-1 rounded-md bg-slate-800 hover:bg-slate-700 text-xs inline-flex items-center gap-1 shrink-0"
          >
            <Plus className="w-3.5 h-3.5" /> Add
          </button>
        </div>
        {form.remotePathMappings.map((m, idx) => (
          <div key={idx} className="flex gap-2 items-center">
            <input
              value={m.remotePrefix}
              onChange={(e) => {
                const copy = [...form.remotePathMappings];
                copy[idx] = { ...copy[idx], remotePrefix: e.target.value };
                setField('remotePathMappings', copy);
              }}
              placeholder="qBit Remote Prefix"
              className="flex-1 min-w-0 bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs font-mono"
            />
            <span className="text-slate-500 text-xs">→</span>
            <input
              value={m.localPrefix}
              onChange={(e) => {
                const copy = [...form.remotePathMappings];
                copy[idx] = { ...copy[idx], localPrefix: e.target.value };
                setField('remotePathMappings', copy);
              }}
              placeholder="Bookdrop Local Prefix"
              className="flex-1 min-w-0 bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs font-mono"
            />
            <button
              type="button"
              onClick={() =>
                setField(
                  'remotePathMappings',
                  form.remotePathMappings.filter((_, i) => i !== idx)
                )
              }
              className="p-1.5 text-slate-400 hover:text-rose-400"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        ))}
      </div>
    </Section>
  );

  const renderAbsSection = () => (
    <Section
      title="Media Server — Audiobookshelf"
      action={
        <TestButton
          onClick={() =>
            runTest('abs', { absUrl: form.absUrl, absApiKey: form.absApiKey })
          }
          result={testResults.abs}
        />
      }
    >
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <Field
          label="Audiobookshelf URL"
          value={form.absUrl}
          onChange={(v) => setField('absUrl', v)}
          placeholder="http://192.168.1.10:13378"
        />
        <Field
          label="Audiobookshelf API Token"
          type="password"
          value={form.absApiKey}
          onChange={(v) => setField('absApiKey', v)}
        />

        {((testResults.abs?.libraries ?? absMeta?.libraries)?.length ?? 0) > 0 ? (
          <>
            <div>
              <label className="block text-xs font-medium text-slate-400 mb-1">
                ABS Ebooks Library
              </label>
              <select
                value={form.absEbookLibraryId}
                onChange={(e) => setField('absEbookLibraryId', e.target.value)}
                className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-sm"
              >
                <option value="">— Select Library —</option>
                {(testResults.abs?.libraries ?? absMeta?.libraries ?? []).map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-400 mb-1">
                ABS Audiobooks Library
              </label>
              <select
                value={form.absAudiobookLibraryId}
                onChange={(e) => setField('absAudiobookLibraryId', e.target.value)}
                className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-sm"
              >
                <option value="">— Select Library —</option>
                {(testResults.abs?.libraries ?? absMeta?.libraries ?? []).map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </select>
            </div>
          </>
        ) : (
          <>
            <Field
              label="Ebooks Library ID (click Test to pick)"
              value={form.absEbookLibraryId}
              onChange={(v) => setField('absEbookLibraryId', v)}
            />
            <Field
              label="Audiobooks Library ID (click Test to pick)"
              value={form.absAudiobookLibraryId}
              onChange={(v) => setField('absAudiobookLibraryId', v)}
            />
          </>
        )}
      </div>

      <div className="flex flex-col gap-2 pt-1 text-xs text-slate-300">
        <label className="inline-flex items-center gap-2 cursor-pointer">
          <input
            type="checkbox"
            checked={form.absAutoScan}
            onChange={(e) => setField('absAutoScan', e.target.checked)}
          />
          <span>Trigger ABS library scan automatically after import</span>
        </label>
        <label className="inline-flex items-center gap-2 cursor-pointer">
          <input
            type="checkbox"
            checked={form.writeAbsMetadata}
            onChange={(e) => setField('writeAbsMetadata', e.target.checked)}
          />
          <span>Write ABS metadata.json &amp; cover.jpg alongside new imports</span>
        </label>
      </div>
    </Section>
  );

  const subNavGroups: Array<{
    group: string;
    items: Array<{
      id: SectionId;
      label: string;
      icon: React.ComponentType<{ className?: string }>;
      configured: boolean;
    }>;
  }> = [
    {
      group: 'Library & Files',
      items: [
        {
          id: 'paths',
          label: 'Paths',
          icon: FolderOpen,
          configured: Boolean(form.ebooksDir || form.audiobooksDir),
        },
        {
          id: 'naming',
          label: 'Naming Templates',
          icon: FileText,
          configured: Boolean(form.ebookFolderTemplate && form.audiobookFolderTemplate),
        },
        { id: 'conversion', label: 'Ebook Conversion', icon: RefreshCw, configured: true },
      ],
    },
    {
      group: 'Services',
      items: [
        {
          id: 'prowlarr',
          label: 'Prowlarr',
          icon: Search,
          configured: Boolean(form.prowlarrUrl && form.prowlarrApiKey),
        },
        {
          id: 'qbit',
          label: 'qBittorrent',
          icon: Download,
          configured: Boolean(form.qbitUrl),
        },
        {
          id: 'abs',
          label: 'Audiobookshelf',
          icon: Server,
          configured: Boolean(form.absUrl && form.absApiKey),
        },
        {
          id: 'hardcover',
          label: 'Hardcover',
          icon: BookMarked,
          configured: Boolean(form.hardcoverApiToken),
        },
      ],
    },
    {
      group: 'Sharing',
      items: [
        { id: 'opds', label: 'OPDS 1.2 Server', icon: Radio, configured: form.opdsEnabled },
      ],
    },
  ];

  const sectionRenderers: Record<SectionId, () => React.ReactNode> = {
    paths: renderPathsSection,
    naming: renderNamingSection,
    conversion: renderConversionSection,
    opds: renderOpdsSection,
    hardcover: renderHardcoverSection,
    prowlarr: renderProwlarrSection,
    qbit: renderQbitSection,
    abs: renderAbsSection,
  };

  return (
    <div className="space-y-5 pb-12">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight flex items-center gap-2">
            <Settings className="w-6 h-6 text-indigo-400" /> Settings
          </h1>
          <p className="text-sm text-slate-400 mt-1">
            Configure library roots, conversion, OPDS, and connected services.
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          {hasUnsavedChanges && (
            <>
              <span className="text-xs px-2.5 py-1 rounded-full bg-amber-500/15 text-amber-300 border border-amber-500/30 font-medium">
                Unsaved changes ({dirtySections.size} section{dirtySections.size === 1 ? '' : 's'})
              </span>
              <button
                type="button"
                onClick={() => savedSettings && setForm(savedSettings)}
                className="px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-medium text-slate-300 inline-flex items-center gap-1.5"
              >
                <RotateCcw className="w-3.5 h-3.5" /> Discard
              </button>
            </>
          )}

          <button
            onClick={() => saveMutation.mutate(form)}
            disabled={!hasUnsavedChanges || saveMutation.isPending}
            className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:bg-slate-800 disabled:text-slate-500 text-sm font-medium inline-flex items-center gap-2"
          >
            <Save className="w-4 h-4" />
            {saveMutation.isPending ? 'Saving...' : 'Save Settings'}
          </button>
        </div>
      </div>

      <div className="flex flex-col md:flex-row gap-6 items-start">
        <nav className="w-full md:w-56 shrink-0 rounded-xl border border-slate-800/80 bg-slate-900/50 p-2.5 space-y-3">
          {subNavGroups.map((group) => (
            <div key={group.group} className="space-y-1">
              <div className="px-2.5 pt-1 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                {group.group}
              </div>
              {group.items.map((item) => {
                const Icon = item.icon;
                const active = activeSection === item.id;
                const dirty = dirtySections.has(item.id);
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setActiveSection(item.id)}
                    className={`w-full flex items-center justify-between px-3 py-2 rounded-lg text-sm font-medium transition-colors border ${
                      active
                        ? 'bg-indigo-600/20 text-indigo-300 border-indigo-500/30'
                        : 'text-slate-300 hover:bg-slate-800/70 hover:text-white border-transparent'
                    }`}
                  >
                    <span className="inline-flex items-center gap-2.5">
                      <Icon className="w-4 h-4 shrink-0" />
                      <span>{item.label}</span>
                    </span>
                    <span
                      className={`h-2 w-2 rounded-full ${
                        dirty
                          ? 'bg-amber-400 ring-2 ring-amber-400/30'
                          : item.configured
                            ? 'bg-emerald-400'
                            : 'bg-slate-700'
                      }`}
                      title={
                        dirty
                          ? 'Unsaved changes in this section'
                          : item.configured
                            ? 'Configured'
                            : 'Not configured'
                      }
                    />
                  </button>
                );
              })}
            </div>
          ))}
        </nav>

        <div className="flex-1 min-w-0 max-w-2xl w-full">
          {sectionRenderers[activeSection]()}
        </div>
      </div>
    </div>
  );
}

function Section({
  title,
  action,
  children,
}: {
  title: string;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-slate-800">
        <h2 className="font-semibold text-sm text-slate-100">{title}</h2>
        {action}
      </div>
      {children}
    </div>
  );
}

function Field({
  label,
  value,
  onChange,
  placeholder,
  type = 'text',
}: {
  label: string;
  value: string;
  onChange: (val: string) => void;
  placeholder?: string;
  type?: string;
}) {
  const [revealed, setRevealed] = useState(false);
  const isSecret = type === 'password';
  const effectiveType = isSecret ? (revealed ? 'text' : 'password') : type;

  return (
    <div>
      <label className="block text-xs font-medium text-slate-400 mb-1">{label}</label>
      <div className="relative">
        <input
          type={effectiveType}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          className={`w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-sm focus:outline-none focus:border-indigo-500 ${
            isSecret ? 'pr-9' : ''
          }`}
        />
        {isSecret && (
          <button
            type="button"
            onClick={() => setRevealed((v) => !v)}
            aria-label={revealed ? 'Hide value' : 'Show value'}
            title={revealed ? 'Hide' : 'Show'}
            className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-200"
          >
            {revealed ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
          </button>
        )}
      </div>
    </div>
  );
}

function TestButton({
  onClick,
  result,
}: {
  onClick: () => void;
  result?: { ok: boolean; message: string };
}) {
  return (
    <div className="flex items-center gap-2.5 flex-wrap justify-end">
      {result && (
        <span
          className={`text-xs inline-flex items-center gap-1 ${
            result.ok ? 'text-emerald-400' : 'text-rose-400'
          }`}
        >
          {result.ok ? (
            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
          ) : (
            <XCircle className="w-3.5 h-3.5 shrink-0" />
          )}
          <span>{result.message}</span>
        </span>
      )}
      <button
        type="button"
        onClick={onClick}
        className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-medium inline-flex items-center gap-1.5 shrink-0"
      >
        <Wrench className="w-3.5 h-3.5" /> Test
      </button>
    </div>
  );
}
