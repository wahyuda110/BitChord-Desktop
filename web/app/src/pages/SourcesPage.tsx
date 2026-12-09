import {
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Download,
  Loader2,
  Pencil,
  Play,
  Plus,
  Radio,
  RefreshCw,
  Search,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { PageHeader } from '@/components/PageHeader';
import { Select } from '@/components/Select';
import { Artwork } from '@/components/music/Artwork';
import { formatDuration } from '@/components/music/links';
import { identifySource, type IdentifiedSource } from '@/data/addons/client';
import { searchAllAddons, type AddonSearchBundle } from '@/data/addons/resolver';
import { useAddons } from '@/data/addons/store';
import type { AudioQualityTier, SourceConfig } from '@/data/addons/types';
import { useDownloadModal } from '@/state/downloadModal';
import { usePlayer } from '@/state/player';
import { useDraggablePopup } from '@/lib/useDraggablePopup';
import { Toggle } from './IntegrationSettings';
import { settingsUi } from './settingsStyles';

const QUALITY_OPTIONS: { value: AudioQualityTier; label: string }[] = [
  { value: 'LOSSLESS', label: 'Lossless (FLAC / Hi-Res)' },
  { value: 'HIGH', label: 'High (320 kbps)' },
  { value: 'LOW', label: 'Data Saver (128 kbps)' },
];

const SLACK_OPTIONS = [
  { value: 3, label: '±3 seconds (Strict)' },
  { value: 5, label: '±5 seconds' },
  { value: 8, label: '±8 seconds (Default)' },
  { value: 12, label: '±12 seconds' },
  { value: 15, label: '±15 seconds (Relaxed)' },
];

interface EditorModalProps {
  editing: SourceConfig | null;
  onClose: () => void;
}

function SourceEditorModal({ editing, onClose }: EditorModalProps) {
  const addSource = useAddons((s) => s.addSource);
  const updateSource = useAddons((s) => s.updateSource);
  const checkHealth = useAddons((s) => s.checkHealth);

  const [url, setUrl] = useState(editing?.baseUrl ?? '');
  const [label, setLabel] = useState(editing?.label ?? '');
  const [authToken, setAuthToken] = useState(editing?.authToken ?? '');
  const [pickedQuality, setPickedQuality] = useState<string>(editing?.pickedQuality ?? '');
  const [testing, setTesting] = useState(false);
  const [detected, setDetected] = useState<IdentifiedSource | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { cardRef, onDragPointerDown } = useDraggablePopup(true);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const qualityOptions =
    detected?.kind === 'addon' ? detected.manifest.qualityOptions : (editing?.qualityOptions ?? []);

  const runProbe = async (): Promise<IdentifiedSource | null> => {
    setTesting(true);
    setError(null);
    try {
      const info = await identifySource(url, authToken.trim() || null);
      setDetected(info);
      if (!label.trim()) setLabel(info.suggestedName);
      return info;
    } catch (err) {
      setDetected(null);
      setError(err instanceof Error ? err.message : String(err));
      return null;
    } finally {
      setTesting(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    let info = detected;
    if (!info || info.baseUrl !== url.trim()) {
      info = await runProbe();
      if (!info) return;
    }

    const finalLabel = label.trim() || info.suggestedName;
    if (info.kind === 'addon') {
      const payload = {
        kind: 'addon' as const,
        label: finalLabel,
        baseUrl: info.baseUrl,
        enabled: editing?.enabled ?? true,
        pickedQuality: pickedQuality || null,
        qualityOptions: info.manifest.qualityOptions,
        requiresLosslessOutput: info.manifest.requiresLosslessOutput,
        bitchordAuth: info.manifest.requiresBitChordAuth,
        authToken: authToken.trim() || null,
        version: info.manifest.version || undefined,
      };
      if (editing) {
        updateSource(editing.id, payload);
        void checkHealth(editing.id);
      } else {
        const created = addSource(payload);
        void checkHealth(created.id);
      }
    } else {
      const payload = {
        kind: 'module' as const,
        label: finalLabel,
        baseUrl: info.baseUrl,
        enabled: editing?.enabled ?? true,
        pickedQuality: null,
        qualityOptions: [],
        requiresLosslessOutput: false,
        bitchordAuth: false,
        moduleCount: info.moduleCount,
      };
      if (editing) {
        updateSource(editing.id, payload);
        void checkHealth(editing.id);
      } else {
        const created = addSource(payload);
        void checkHealth(created.id);
      }
    }
    onClose();
  };

  return createPortal(
    <div
      className="fixed inset-0 z-(--z-modal) grid animate-fade place-items-center bg-scrim"
      onPointerDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <form
        ref={cardRef as unknown as React.RefObject<HTMLFormElement>}
        onPointerDown={onDragPointerDown}
        onSubmit={(e) => void handleSave(e)}
        className="liquid-glass-modal flex max-h-[min(680px,calc(100vh-48px))] w-[min(520px,calc(100vw-32px))] animate-zoom cursor-grab flex-col rounded-[18px] active:cursor-grabbing"
        role="dialog"
        aria-modal="true"
        aria-label={editing ? 'Edit audio source' : 'Add audio source'}
      >
        <header className="flex items-center justify-between px-5 pt-[18px] pb-2">
          <h2 className="type-title-2-emphasized">{editing ? 'Edit Source' : 'Add Addon or Module'}</h2>
          <button
            type="button"
            className="grid size-[30px] place-items-center rounded-full bg-quaternary text-secondary transition-transform duration-150 hover:text-primary active:scale-90"
            aria-label="Close"
            onClick={onClose}
          >
            <X size={16} />
          </button>
        </header>

        <div className="flex flex-col gap-3.5 overflow-y-auto px-5 pt-2 pb-5">
          <label className="flex flex-col gap-1.5">
            <span className="type-subhead-emphasized uppercase text-secondary">Addon or Module Index URL</span>
            <input
              type="url"
              required
              autoFocus
              value={url}
              onChange={(e) => {
                setUrl(e.target.value);
                setDetected(null);
                setError(null);
              }}
              placeholder="https://addon.example.com/manifest.json or index.json"
              className="w-full rounded-[9px] border border-divider bg-quinary px-3 py-2 type-body text-primary placeholder:text-tertiary focus:border-key"
            />
            <span className="type-callout text-secondary">
              Supports BitChord HTTP Addons (base URL or <code>/manifest.json</code>), Android Spine JS Module indexes (
              <code>index.json</code>), and direct single <code>.js</code> Spine modules.
            </span>
          </label>

          <label className="flex flex-col gap-1.5">
            <span className="type-subhead-emphasized uppercase text-secondary">Display Name (optional)</span>
            <input
              type="text"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="Auto-detected from manifest"
              className="w-full rounded-[9px] border border-divider bg-quinary px-3 py-2 type-body text-primary placeholder:text-tertiary focus:border-key"
            />
          </label>

          <label className="flex flex-col gap-1.5">
            <span className="type-subhead-emphasized uppercase text-secondary">API Key / Bearer Token (optional)</span>
            <input
              type="password"
              value={authToken}
              onChange={(e) => {
                setAuthToken(e.target.value);
                setDetected(null);
              }}
              placeholder="For private or self-hosted HTTP addons"
              autoComplete="off"
              className="w-full rounded-[9px] border border-divider bg-quinary px-3 py-2 type-body text-primary placeholder:text-tertiary focus:border-key"
            />
          </label>

          {qualityOptions.length > 1 && (
            <div className="flex flex-col gap-1.5">
              <span className="type-subhead-emphasized uppercase text-secondary">Addon Quality Override</span>
              <Select
                label="Addon Quality"
                value={pickedQuality}
                options={[{ value: '', label: 'Follow Global Stream Quality' }, ...qualityOptions]}
                onChange={setPickedQuality}
                className="w-full max-w-none justify-between rounded-[9px] border border-divider bg-quinary px-3 py-2"
              />
            </div>
          )}

          {detected && (
            <div className="flex items-start gap-2.5 rounded-[10px] border border-[color-mix(in_srgb,var(--systemGreen)_35%,transparent)] bg-[color-mix(in_srgb,var(--systemGreen)_12%,transparent)] px-3 py-2.5 type-callout text-primary">
              <CheckCircle2 size={16} className="mt-0.5 shrink-0 text-green" />
              <div className="flex min-w-0 flex-col gap-0.5">
                <span className="type-callout-emphasized">
                  {detected.kind === 'addon'
                    ? `HTTP Addon · ${detected.suggestedName}${detected.manifest.version ? ` v${detected.manifest.version}` : ''}`
                    : `Android JS Module Index · ${detected.moduleCount} module${detected.moduleCount === 1 ? '' : 's'}`}
                </span>
                <span className="text-secondary">
                  {detected.kind === 'addon'
                    ? `Reachable in ${detected.latencyMs}ms${detected.manifest.qualityOptions.length ? ` · ${detected.manifest.qualityOptions.length} quality tiers` : ''}`
                    : `${detected.moduleNames.slice(0, 4).join(', ')} (${detected.latencyMs}ms)`}
                </span>
              </div>
            </div>
          )}

          {error && (
            <div className="flex items-start gap-2.5 rounded-[10px] border border-[color-mix(in_srgb,var(--systemRed)_35%,transparent)] bg-[color-mix(in_srgb,var(--systemRed)_12%,transparent)] px-3 py-2.5 type-callout text-primary">
              <XCircle size={16} className="mt-0.5 shrink-0 text-red" />
              <span>{error}</span>
            </div>
          )}

          <div className="mt-2 flex items-center justify-end gap-2">
            <button
              type="button"
              disabled={testing || !url.trim()}
              onClick={() => void runProbe()}
              className="inline-flex items-center gap-1.5 rounded-pill bg-quinary px-4 py-2 type-callout-emphasized text-primary transition-[background-color,transform] duration-150 hover:bg-quaternary active:scale-95 disabled:opacity-45"
            >
              {testing ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}
              <span>Test Source</span>
            </button>
            <button
              type="submit"
              disabled={testing || !url.trim()}
              className="inline-flex items-center gap-1.5 rounded-pill bg-key px-4 py-2 type-callout-emphasized text-white transition-[filter,transform] duration-150 hover:brightness-110 active:scale-95 disabled:opacity-45"
            >
              {testing ? <Loader2 size={14} className="animate-spin" /> : null}
              <span>{editing ? 'Save Changes' : 'Add Source'}</span>
            </button>
          </div>
        </div>
      </form>
    </div>,
    document.body,
  );
}

const iconAction =
  'grid size-7 place-items-center rounded-[7px] text-secondary transition-[background-color,color,transform] duration-150 enabled:hover:bg-quaternary enabled:hover:text-primary enabled:active:scale-90 disabled:opacity-30';

/**
 * Audio Sources & Addons (port of Android SourcesScreen.kt):
 * Manage HTTP Addons and Android JS Module indexes, priority order, quality tier, and quick playback testing.
 */
export default function SourcesPage({ embedded = false }: { embedded?: boolean } = {}) {
  const sources = useAddons((s) => s.sources);
  const health = useAddons((s) => s.health);
  const audioQuality = useAddons((s) => s.audioQuality);
  const losslessOutput = useAddons((s) => s.losslessOutput);
  const lengthSlackSec = useAddons((s) => s.lengthSlackSec);
  const useForPlayback = useAddons((s) => s.useForPlayback);
  const {
    setEnabled,
    moveSource,
    removeSource,
    setAudioQuality,
    setLosslessOutput,
    setLengthSlackSec,
    setUseForPlayback,
    checkHealth,
    checkAllHealth,
  } = useAddons.getState();
  const playTrack = usePlayer((s) => s.playTrack);
  const openDownload = useDownloadModal((s) => s.openFor);

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<SourceConfig | null>(null);
  const [testQuery, setTestQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [testResults, setTestResults] = useState<AddonSearchBundle | null>(null);

  useEffect(() => {
    if (sources.length > 0) void checkAllHealth();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const runQuickSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!testQuery.trim()) return;
    setSearching(true);
    try {
      setTestResults(await searchAllAddons(testQuery.trim(), 8));
    } finally {
      setSearching(false);
    }
  };

  return (
    <div className={embedded ? '' : settingsUi.centered}>
      {!embedded && <PageHeader title="BitChord Addons" />}

      <div className={embedded ? 'flex flex-col' : settingsUi.body}>
        <div className="mb-3 flex items-center justify-between px-1">
          <p className="type-body text-secondary">
            Add Android-compatible HTTP Addons or Spine JS Module indexes. Enabled sources power both Lossless / Hi-Res streaming and Library downloads.
          </p>
          <button
            type="button"
            onClick={() => {
              setEditing(null);
              setModalOpen(true);
            }}
            className="ml-4 inline-flex shrink-0 items-center gap-1.5 rounded-pill bg-key px-3.5 py-1.5 type-callout-emphasized text-white shadow-[0_4px_14px_rgba(250,35,59,0.3)] transition-[filter,transform] duration-150 hover:brightness-110 active:scale-95"
          >
            <Plus size={15} strokeWidth={2.5} />
            <span>Add Addon</span>
          </button>
        </div>

        <h2 className={settingsUi.sectionHeader}>Installed Sources</h2>
        {sources.length === 0 ? (
          <section className={`${settingsUi.group} flex flex-col items-center gap-2.5 px-6 py-8 text-center`}>
            <span className="grid size-11 place-items-center rounded-full bg-quaternary text-key">
              <Radio size={20} />
            </span>
            <p className="type-title-3-emphasized text-primary">No Addons Configured Yet</p>
            <p className="max-w-[420px] type-callout text-secondary">
              Paste any BitChord HTTP Addon URL (<code>/manifest.json</code> or base URL) or Android JS Module Index URL (
              <code>index.json</code>) to unlock Lossless FLAC / Hi-Res streaming just like Android BitChord.
            </p>
            <button
              type="button"
              onClick={() => {
                setEditing(null);
                setModalOpen(true);
              }}
              className="mt-1 inline-flex items-center gap-1.5 rounded-pill bg-quaternary px-4 py-1.5 type-callout-emphasized text-primary transition-[background-color,transform] duration-150 hover:bg-tertiary/30 active:scale-95"
            >
              <Plus size={14} strokeWidth={2.5} />
              <span>Add Your First Source</span>
            </button>
          </section>
        ) : (
          <section className={settingsUi.group}>
            {sources.map((src, index) => {
              const h = health[src.id];
              const dotColor =
                h?.state === 'ok'
                  ? 'bg-green'
                  : h?.state === 'error'
                    ? 'bg-red'
                    : h?.state === 'checking'
                      ? 'bg-key animate-pulse'
                      : 'bg-tertiary';
              return (
                <div key={src.id} className={`${settingsUi.row} gap-3`}>
                  <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <div className="flex items-center gap-2">
                      <span className={`size-2 shrink-0 rounded-full ${dotColor}`} />
                      <span className="truncate type-body-emphasized text-primary">{src.label}</span>
                      <span className="shrink-0 rounded-[5px] bg-quaternary px-1.5 py-[1px] type-[600_10px/13px] uppercase text-secondary">
                        {src.kind === 'module' ? 'Module' : src.kind === 'jiosaavn' ? 'Android Built-in' : 'Addon'}
                      </span>
                      {src.pickedQuality && (
                        <span className="shrink-0 rounded-[5px] bg-[color-mix(in_srgb,var(--keyColor)_18%,transparent)] px-1.5 py-[1px] type-[600_10px/13px] text-key">
                          {src.pickedQuality}
                        </span>
                      )}
                    </div>
                    <span className="truncate type-callout text-secondary">{src.baseUrl}</span>
                    {h?.detail && (
                      <span className={`truncate type-callout ${h.state === 'error' ? 'text-red' : 'text-tertiary'}`}>
                        {h.detail}
                      </span>
                    )}
                  </div>

                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      className={iconAction}
                      aria-label={`Move ${src.label} up`}
                      disabled={index === 0}
                      onClick={() => moveSource(src.id, -1)}
                    >
                      <ArrowUp size={14} />
                    </button>
                    <button
                      type="button"
                      className={iconAction}
                      aria-label={`Move ${src.label} down`}
                      disabled={index === sources.length - 1}
                      onClick={() => moveSource(src.id, 1)}
                    >
                      <ArrowDown size={14} />
                    </button>
                    <button
                      type="button"
                      className={iconAction}
                      aria-label={`Check ${src.label}`}
                      onClick={() => void checkHealth(src.id)}
                    >
                      <RefreshCw size={14} className={h?.state === 'checking' ? 'animate-spin' : undefined} />
                    </button>
                    <button
                      type="button"
                      className={iconAction}
                      aria-label={`Edit ${src.label}`}
                      onClick={() => {
                        setEditing(src);
                        setModalOpen(true);
                      }}
                    >
                      <Pencil size={14} />
                    </button>
                    <button
                      type="button"
                      className={`${iconAction} hover:!text-red`}
                      aria-label={`Remove ${src.label}`}
                      onClick={() => removeSource(src.id)}
                    >
                      <Trash2 size={14} />
                    </button>
                    <input
                      type="checkbox"
                      role="switch"
                      aria-label={`Enable ${src.label}`}
                      className={`${settingsUi.switch} ml-1`}
                      checked={src.enabled}
                      onChange={(e) => setEnabled(src.id, e.currentTarget.checked)}
                    />
                  </div>
                </div>
              );
            })}
          </section>
        )}

        <h2 className={settingsUi.sectionHeader}>Quality &amp; Matching</h2>
        <section className={settingsUi.group}>
          <label className={settingsUi.controlRow}>
            <span>Stream Quality</span>
            <Select
              label="Stream Quality"
              value={audioQuality}
              options={QUALITY_OPTIONS}
              onChange={setAudioQuality}
            />
          </label>
          <Toggle
            label="Use Addons for All Playback"
            detail="Automatically match and upgrade YouTube Music & Spotify tracks through your enabled sources first."
            checked={useForPlayback}
            onChange={setUseForPlayback}
          />
          <Toggle
            label="Lossless Output Capable"
            detail="Allow addons that require lossless-capable audio hardware (checkValidLossless)."
            checked={losslessOutput}
            onChange={setLosslessOutput}
          />
          <label className={settingsUi.controlRow}>
            <span>Duration Match Tolerance</span>
            <Select
              label="Duration Match Tolerance"
              value={lengthSlackSec}
              options={SLACK_OPTIONS}
              onChange={setLengthSlackSec}
            />
          </label>
        </section>

        {sources.some((s) => s.enabled) && (
          <>
            <h2 className={settingsUi.sectionHeader}>Quick Test Search</h2>
            <section className={`${settingsUi.group} p-3`}>
              <form onSubmit={(e) => void runQuickSearch(e)} className="flex gap-2">
                <div className="relative flex-1">
                  <Search size={15} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-secondary" />
                  <input
                    type="search"
                    value={testQuery}
                    onChange={(e) => setTestQuery(e.target.value)}
                    placeholder="Test search across enabled addons (e.g. Daft Punk Get Lucky)..."
                    className="w-full rounded-[9px] border border-divider bg-page py-1.5 pr-3 pl-8.5 type-body text-primary placeholder:text-tertiary focus:border-key"
                  />
                </div>
                <button
                  type="submit"
                  disabled={searching || !testQuery.trim()}
                  className="inline-flex items-center gap-1.5 rounded-[9px] bg-key px-3.5 py-1.5 type-callout-emphasized text-white transition-[filter,transform] duration-150 hover:brightness-110 active:scale-95 disabled:opacity-45"
                >
                  {searching ? <Loader2 size={14} className="animate-spin" /> : null}
                  <span>Search</span>
                </button>
              </form>

              {testResults && (
                <div className="mt-3 flex flex-col divide-y divide-divider">
                  {testResults.tracks.length === 0 ? (
                    <p className="py-3 text-center type-callout text-secondary">No tracks returned by enabled sources.</p>
                  ) : (
                    testResults.tracks.map((track) => {
                      const info = testResults.meta[track.videoId];
                      return (
                        <div
                          key={track.videoId}
                          className="group flex items-center gap-2 rounded-[8px] px-2 py-2 transition-colors duration-150 hover:bg-quaternary"
                        >
                          <button
                            type="button"
                            onClick={() => playTrack(track, { title: info?.source ?? 'Addons', type: 'other' })}
                            className="flex min-w-0 flex-1 items-center gap-3 text-left"
                          >
                            <div className="relative size-10 shrink-0">
                              <Artwork src={track.thumbnail} displayWidth={40} radius="var(--radius-artwork-small)" />
                              <span className="absolute inset-0 grid place-items-center rounded-artwork-sm bg-lockup-hover text-white opacity-0 transition-opacity duration-150 group-hover:opacity-100">
                                <Play size={14} fill="currentColor" />
                              </span>
                            </div>
                            <div className="flex min-w-0 flex-1 flex-col">
                              <span className="truncate type-body-emphasized text-primary">{track.title}</span>
                              <span className="truncate type-callout text-secondary">
                                {[track.artists.map((a) => a.name).join(', '), info?.source].filter(Boolean).join(' · ')}
                              </span>
                            </div>
                          </button>
                          {info?.quality && (
                            <span className="shrink-0 rounded-[5px] bg-quaternary px-1.5 py-0.5 type-[600_10px/13px] text-secondary">
                              {info.quality}
                            </span>
                          )}
                          <span className="shrink-0 type-callout tabular-nums text-tertiary">
                            {formatDuration(track.durationSec)}
                          </span>
                          <button
                            type="button"
                            onClick={() => openDownload(track)}
                            title="Download Lossless / Offline"
                            aria-label={`Download ${track.title}`}
                            className={iconAction}
                          >
                            <Download size={14} />
                          </button>
                        </div>
                      );
                    })
                  )}
                </div>
              )}
            </section>
          </>
        )}
      </div>

      {modalOpen && <SourceEditorModal editing={editing} onClose={() => setModalOpen(false)} />}
    </div>
  );
}
