import {
  CheckCircle2,
  Download,
  FilePlus2,
  Folder,
  FolderOpen,
  FolderPlus,
  FolderSearch,
  HardDrive,
  Loader2,
  Music2,
  Play,
  RefreshCw,
  Search,
  Shuffle,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useLocation } from 'react-router';
import { PageHeader } from '@/components/PageHeader';
import { Select } from '@/components/Select';
import { AudioCertBadges } from '@/components/music/AudioCertBadges';
import { TrackMenu } from '@/components/music/TrackMenu';
import { formatDuration } from '@/components/music/links';
import { useMornye, vaultTrackToPlayerTrack } from '@/data/mornye/store';
import { usePlayer } from '@/state/player';

type FilterTab = 'all' | 'hires' | 'lossless' | 'download' | 'scan';
type LocalSort = 'date_added' | 'title_asc' | 'title_desc';

const SORT_OPTIONS: { value: LocalSort; label: string }[] = [
  { value: 'date_added', label: 'Date added' },
  { value: 'title_asc', label: 'Title (A–Z)' },
  { value: 'title_desc', label: 'Title (Z–A)' },
];

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '—';
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

/**
 * Android-parity LocalFolder screen for:
 * - `/library/downloads` (Downloads: downloaded songs, active queue, save location)
 * - `/library/local` (Local Music: device audio folders, scanner, imported/downloaded tracks)
 */
export default function VaultPage() {
  const { pathname } = useLocation();
  const isDownloadsView = pathname.startsWith('/library/downloads');

  const vault = useMornye((s) => s.vault);
  const vaultDir = useMornye((s) => s.vaultDir);
  const scanDirs = useMornye((s) => s.scanDirs);
  const jobs = useMornye((s) => s.jobs);
  const syncing = useMornye((s) => s.syncing);
  const {
    refresh,
    pickVaultDir,
    openVaultDir,
    addScanDir,
    removeScanDir,
    rescanDirs,
    importFiles,
    deleteVaultTrack,
  } = useMornye.getState();

  const playTracks = usePlayer((s) => s.playTracks);
  const activeVideoId = usePlayer((s) => s.nowPlaying?.videoId ?? null);

  const [filterText, setFilterText] = useState('');
  const [filterTab, setFilterTab] = useState<FilterTab>(() => (isDownloadsView ? 'download' : 'all'));
  const [sortBy, setSortBy] = useState<LocalSort>('date_added');

  useEffect(() => {
    setFilterTab(isDownloadsView ? 'download' : 'all');
  }, [isDownloadsView]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const filteredVault = useMemo(() => {
    const q = filterText.trim().toLowerCase();
    const list = vault.filter((t) => {
      if (filterTab === 'hires' && !t.isHiRes) return false;
      if (filterTab === 'lossless' && !t.isLossless) return false;
      if (filterTab === 'download' && t.origin !== 'download') return false;
      if (filterTab === 'scan' && t.origin === 'download') return false;
      if (!q) return true;
      return (
        t.title.toLowerCase().includes(q) ||
        t.artist.toLowerCase().includes(q) ||
        t.album.toLowerCase().includes(q) ||
        t.codec.toLowerCase().includes(q) ||
        t.sourceAddonName.toLowerCase().includes(q)
      );
    });

    if (sortBy === 'title_asc') {
      return [...list].sort((a, b) => a.title.localeCompare(b.title));
    }
    if (sortBy === 'title_desc') {
      return [...list].sort((a, b) => b.title.localeCompare(a.title));
    }
    return [...list].sort((a, b) => (Date.parse(b.downloadedAt) || 0) - (Date.parse(a.downloadedAt) || 0));
  }, [vault, filterText, filterTab, sortBy]);

  const downloadedCount = useMemo(() => vault.filter((t) => t.origin === 'download').length, [vault]);
  const pageTitle = isDownloadsView ? 'Downloads' : 'Local Music';

  const playFromList = (index: number, shuffleFirst = false) => {
    if (!filteredVault.length) return;
    const tracks = filteredVault.map(vaultTrackToPlayerTrack);
    if (shuffleFirst) {
      const shuffled = [...tracks].sort(() => Math.random() - 0.5);
      playTracks(shuffled, 0, { title: `${pageTitle} (Shuffle)`, type: 'library' });
      return;
    }
    playTracks(tracks, index, { title: pageTitle, type: 'library' });
  };

  const visibleJobs = jobs.filter(
    (j) => j.status === 'queued' || j.status === 'downloading' || j.status === 'probing' || j.status === 'error',
  );

  const tabs: ReadonlyArray<readonly [FilterTab, string]> = isDownloadsView
    ? [
        ['download', `Downloaded (${downloadedCount})`],
        ['lossless', 'FLAC / Lossless'],
        ['hires', 'Hi-Res'],
        ['all', `All on device (${vault.length})`],
      ]
    : [
        ['all', `All (${vault.length})`],
        ['lossless', 'FLAC / Lossless'],
        ['hires', 'Hi-Res'],
        ['scan', 'Scanned Folders'],
        ['download', 'Downloaded'],
      ];

  return (
    <div className="mx-auto max-w-[1040px] px-(--body-gutter) pb-10">
      <PageHeader title={pageTitle} />

      {/* Compact storage / folder management panel matching the active view */}
      {isDownloadsView ? (
        <section className="card-glass mb-6 flex flex-wrap items-center justify-between gap-3 rounded-2xl p-4">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <HardDrive size={15} className="text-key" />
              <h2 className="type-body-emphasized text-primary">Download Location</h2>
            </div>
            <p className="mt-1 truncate font-mono text-[11.5px] text-secondary" title={vaultDir}>
              {vaultDir || 'Default Music Folder'}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={() => void pickVaultDir()} className="btn-primary h-8 px-3.5 text-[11.5px]">
              <FolderOpen size={13} />
              <span>Change Folder</span>
            </button>
            <button type="button" onClick={() => void openVaultDir()} className="btn-glass h-8 px-3 text-[11.5px]">
              <span>Open in Explorer</span>
            </button>
          </div>
        </section>
      ) : (
        <section className="card-glass mb-6 flex flex-col gap-3 rounded-2xl p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <FolderSearch size={16} className="text-key" />
              <div>
                <h2 className="type-body-emphasized text-primary">Music Folders on Device</h2>
                <p className="type-caption-2 text-secondary">
                  Scans FLAC, WAV, ALAC, M4A, MP3, and OPUS with embedded artwork &amp; metadata.
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={syncing}
                onClick={() => void addScanDir()}
                className="btn-primary h-8 px-3.5 text-[11.5px] disabled:opacity-50"
              >
                <FolderPlus size={13} />
                <span>Add Folder</span>
              </button>
              <button type="button" onClick={() => void importFiles()} className="btn-glass h-8 px-3 text-[11.5px]">
                <FilePlus2 size={13} />
                <span>Import Files</span>
              </button>
              <button
                type="button"
                disabled={syncing}
                onClick={() => void rescanDirs()}
                className="btn-glass h-8 px-3 text-[11.5px] disabled:opacity-50"
                title="Rescan all folders"
              >
                <RefreshCw size={12} className={syncing ? 'animate-spin' : ''} />
                <span>{syncing ? 'Scanning…' : 'Rescan'}</span>
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {vaultDir && (
              <span className="inline-flex max-w-full items-center gap-1.5 rounded-lg border border-white/10 bg-black/30 px-2.5 py-1 font-mono text-[11px] text-secondary">
                <Download size={11} className="shrink-0 text-key" />
                <span className="truncate" title={vaultDir}>
                  {vaultDir}
                </span>
              </span>
            )}
            {scanDirs.map((dir) => (
              <span
                key={dir}
                className="inline-flex max-w-full items-center gap-1.5 rounded-lg border border-white/10 bg-black/30 px-2.5 py-1 font-mono text-[11px] text-secondary"
              >
                <Folder size={11} className="shrink-0 text-tertiary" />
                <span className="truncate" title={dir}>
                  {dir}
                </span>
                <button
                  type="button"
                  onClick={() => void removeScanDir(dir)}
                  aria-label={`Remove folder ${dir}`}
                  className="text-tertiary hover:text-[#ff7373]"
                >
                  <X size={12} />
                </button>
              </span>
            ))}
          </div>
        </section>
      )}

      {/* Active Downloads Queue */}
      {visibleJobs.length > 0 && (
        <section className="mb-6">
          <h2 className="mb-2 type-subhead-emphasized tracking-[0.06em] text-secondary uppercase">Active Downloads</h2>
          <div className="flex flex-col gap-2">
            {visibleJobs.map((job) => (
              <div key={job.id} className="card-glass rounded-xl px-3.5 py-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate type-callout-emphasized text-primary">{job.title}</p>
                    <p className="truncate type-caption-2 text-secondary">
                      {job.artist} · {job.addonName} ({job.quality})
                    </p>
                  </div>
                  <span className="inline-flex items-center gap-1 type-caption-2 font-semibold">
                    {job.status === 'error' ? (
                      <span className="inline-flex items-center gap-1 text-[#ff8282]">
                        <XCircle size={12} /> {job.message ?? 'Failed'}
                      </span>
                    ) : job.status === 'completed' ? (
                      <span className="inline-flex items-center gap-1 text-primary">
                        <CheckCircle2 size={12} /> Saved
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-secondary">
                        <Loader2 size={12} className="animate-spin" /> {job.progress}%
                      </span>
                    )}
                  </span>
                </div>
                {job.status !== 'error' && (
                  <div className="mt-2 h-1 overflow-hidden rounded-full bg-white/10">
                    <div
                      className="h-full bg-white/90 transition-[width] duration-200"
                      style={{ width: `${Math.max(4, job.progress)}%` }}
                    />
                  </div>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Track List Controls */}
      <section>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {tabs.map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setFilterTab(id)}
                className={`rounded-full border px-3 py-1 type-caption-2 font-semibold transition-colors ${
                  filterTab === id
                    ? 'border-white/30 bg-[#f4f4f6] text-[#0e0c0e]'
                    : 'border-white/10 bg-white/[0.04] text-secondary hover:text-primary'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Select label="Sort tracks" value={sortBy} options={SORT_OPTIONS} onChange={setSortBy} />
            <div className="relative">
              <Search size={13} className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-tertiary" />
              <input
                type="search"
                value={filterText}
                onChange={(e) => setFilterText(e.target.value)}
                placeholder="Filter songs, artist, FLAC…"
                className="w-[195px] rounded-full border border-white/12 bg-black/30 py-1.5 pr-3 pl-8 type-caption-2 text-primary placeholder:text-tertiary focus:border-white/30"
              />
            </div>

            {filteredVault.length > 0 && (
              <>
                <button type="button" onClick={() => playFromList(0, false)} className="btn-primary h-8 px-4 text-[11.5px]">
                  <Play size={11} fill="currentColor" />
                  <span>Play</span>
                </button>
                <button type="button" onClick={() => playFromList(0, true)} className="btn-glass h-8 px-3 text-[11.5px]">
                  <Shuffle size={11} />
                  <span>Shuffle</span>
                </button>
              </>
            )}
          </div>
        </div>

        {filteredVault.length === 0 ? (
          <div className="card-glass flex flex-col items-center gap-2.5 rounded-2xl px-6 py-12 text-center">
            <span className="grid size-12 place-items-center rounded-2xl bg-white/[0.06] text-key">
              {isDownloadsView ? <Download size={22} /> : <Folder size={22} />}
            </span>
            <p className="type-title-3-emphasized text-primary">
              {isDownloadsView ? 'No Downloads Yet' : vault.length === 0 ? 'No Local Music Found' : 'No Matching Songs'}
            </p>
            <p className="max-w-[460px] type-callout text-secondary">
              {isDownloadsView
                ? 'Open any song’s ⋯ menu and choose Download to save it here for offline playback.'
                : vault.length === 0
                  ? 'Click "Add Folder" above to scan your FLAC, WAV, ALAC, or MP3 music folders.'
                  : 'Try a different filter or search keyword.'}
            </p>
          </div>
        ) : (
          <div className="card-glass divide-y divide-white/6 overflow-hidden rounded-2xl">
            {filteredVault.map((track, idx) => {
              const isPlayingThis = activeVideoId === `vault:${track.id}`;
              const coverSrc = track.coverPath
                ? `/__bitchord_cover/${encodeURIComponent(track.id)}`
                : track.coverUrl;
              const playerTrack = vaultTrackToPlayerTrack(track);
              return (
                <div
                  key={track.id}
                  onDoubleClick={() => playFromList(idx, false)}
                  className={`group flex items-center gap-3 px-3.5 py-2.5 transition-colors hover:bg-white/[0.05] ${
                    isPlayingThis ? 'bg-white/[0.08]' : ''
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => playFromList(idx, false)}
                    aria-label={`Play ${track.title}`}
                    className="relative grid size-10 shrink-0 place-items-center overflow-hidden rounded-lg bg-white/[0.07] text-primary"
                  >
                    {coverSrc ? (
                      <img src={coverSrc} alt="" className="size-full object-cover" />
                    ) : (
                      <Music2 size={16} className="text-secondary" />
                    )}
                    <span className="absolute inset-0 grid place-items-center bg-black/55 opacity-0 transition-opacity group-hover:opacity-100">
                      <Play size={15} fill="currentColor" />
                    </span>
                  </button>

                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={`truncate type-body-emphasized ${isPlayingThis ? 'text-key' : 'text-primary'}`}>
                        {track.title}
                      </span>
                      <AudioCertBadges
                        compact
                        showLive={false}
                        input={{
                          codec: track.codec,
                          format: track.format,
                          bitDepth: track.bitDepth,
                          sampleRateHz: track.sampleRateHz,
                          bitrateKbps: track.bitrateKbps,
                          isLossless: track.isLossless,
                          isHiRes: track.isHiRes,
                          sourceEngine: 'mornye-local',
                          sourceName: track.sourceAddonName,
                        }}
                      />
                    </div>
                    <p className="truncate type-caption-2 text-secondary">
                      {track.artist}
                      {track.album ? ` · ${track.album}` : ''}
                    </p>
                  </div>

                  <div className="hidden text-right font-mono text-[11px] tabular-nums text-tertiary md:block">
                    <p>
                      {track.bitDepth ? `${track.bitDepth}-bit / ` : ''}
                      {track.sampleRateHz
                        ? `${+(track.sampleRateHz / 1000).toFixed(1)} kHz`
                        : track.bitrateKbps
                          ? `${track.bitrateKbps} kbps`
                          : '—'}
                    </p>
                    <p>{formatBytes(track.fileSize)}</p>
                  </div>

                  <span className="w-11 text-right font-mono text-[11px] tabular-nums text-secondary">
                    {track.durationSec ? formatDuration(track.durationSec) : '—'}
                  </span>

                  <TrackMenu
                    track={playerTrack}
                    className="grid size-8 place-items-center rounded-lg text-tertiary opacity-0 transition-all hover:bg-white/10 hover:text-primary group-hover:opacity-100"
                  />

                  <button
                    type="button"
                    onClick={() => void deleteVaultTrack(track.id, false)}
                    aria-label={`Remove ${track.title} from ${pageTitle}`}
                    title={`Remove from ${pageTitle}`}
                    className="grid size-8 place-items-center rounded-lg text-tertiary opacity-0 transition-all hover:bg-red/15 hover:text-[#ff7373] group-hover:opacity-100"
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
