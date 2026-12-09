import {
  CheckCircle2,
  Download,
  FolderOpen,
  HardDrive,
  Loader2,
  Music2,
  Radio,
  Sparkles,
  X,
  XCircle,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { PrefetchLink } from '@/components/PrefetchLink';
import { formatDuration } from '@/components/music/links';
import { resolveExternalStreamForDownload } from '@/data/addons/resolver';
import { useAddons } from '@/data/addons/store';
import { useDraggablePopup } from '@/lib/useDraggablePopup';
import { best } from '@/data/match/trackMatcher';
import { useMornye } from '@/data/mornye/store';
import { searchSongs } from '@/data/music/api';
import type { Track } from '@/data/music/types';
import { lookupLyrics } from '@/lyrics/repository';
import { resolveDirectYouTubeDownloadUrl } from '@/playback/automix/fetchAudio';
import { useDownloadModal } from '@/state/downloadModal';

type SourceChoice =
  | { kind: 'auto' }
  | { kind: 'bitchord-lossless' }
  | { kind: 'youtube-direct'; format: 'opus' | 'm4a' };

function artistLine(track: Track): string {
  return track.artists.map((a) => a.name).filter(Boolean).join(', ');
}

async function resolveYouTubeId(track: Track): Promise<string | null> {
  if (!track.videoId.startsWith('spotify:') && !track.videoId.startsWith('addon:') && !track.videoId.startsWith('vault:')) {
    return track.videoId;
  }
  const query = `${track.title} ${artistLine(track)}`.trim();
  const candidates = await searchSongs(query);
  if (!candidates.length) return null;
  const matched = best(
    candidates.map((c) => ({
      title: c.title,
      artist: artistLine(c),
      durationSec: c.durationSec,
      album: c.album?.name ?? null,
      explicit: c.explicit,
      track: c,
    })),
    {
      title: track.title,
      artist: artistLine(track),
      durationSec: track.durationSec,
      album: track.album?.name ?? null,
    },
  )?.track;
  return (matched ?? candidates[0])?.videoId ?? null;
}

async function fetchSyncedLrcText(track: Track, ytVideoId: string | null): Promise<string | null> {
  try {
    const found = await lookupLyrics({
      videoId: ytVideoId ?? track.videoId,
      title: track.title,
      artist: artistLine(track),
      durationMs: Math.round((track.durationSec ?? 0) * 1000),
      album: track.album?.name ?? null,
    });
    if (!found || !found.lines.length) return null;
    if (found.synced) {
      return found.lines
        .map((l) => {
          const ms = Math.max(0, l.timeMs);
          const min = Math.floor(ms / 60000);
          const sec = Math.floor((ms % 60000) / 1000);
          const cs = Math.floor((ms % 1000) / 10);
          const mm = String(min).padStart(2, '0');
          const ss = String(sec).padStart(2, '0');
          const cc = String(cs).padStart(2, '0');
          return `[${mm}:${ss}.${cc}] ${l.text}`;
        })
        .join('\n');
    }
    return found.lines.map((l) => l.text).join('\n');
  } catch {
    return null;
  }
}

/**
 * BitChord Offline Download Sheet triggered from every `⋯` TrackMenu and Addons search.
 * Supports Auto (Lossless FLAC -> YouTube Direct), BitChord Lossless/Hi-Res Addons (with CMAF FLAC assembly),
 * and YouTube Music Direct (OPUS / M4A) with folder selection, cover art, and `.lrc` lyrics.
 */
export function DownloadModal() {
  const target = useDownloadModal((s) => s.target);
  const close = useDownloadModal((s) => s.close);
  const vaultDir = useMornye((s) => s.vaultDir);
  const bitchordSources = useAddons((s) => s.sources);
  const { refresh, pickVaultDir, downloadDirect } = useMornye.getState();

  const [choice, setChoice] = useState<SourceChoice>({ kind: 'auto' });
  const [ytFormat, setYtFormat] = useState<'opus' | 'm4a'>('opus');
  const [includeExtras, setIncludeExtras] = useState(true);
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { cardRef, onDragPointerDown } = useDraggablePopup(Boolean(target));

  useEffect(() => {
    if (!target) return;
    void refresh();
    setChoice({ kind: 'auto' });
    setError(null);
    setStatusMsg(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) close();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [target, busy, close, refresh]);

  const enabledAddons = bitchordSources.filter((s) => s.enabled);
  const hasBitchordLossless = enabledAddons.length > 0;

  if (!target) return null;

  const startDownload = async () => {
    setBusy(true);
    setError(null);
    setStatusMsg('Menyiapkan sumber audio…');

    const title = target.title;
    const artist = artistLine(target);
    const album = target.album?.name ?? '';

    try {
      let ytIdPromise: Promise<string | null> | null = null;
      const getYtId = () => {
        if (!ytIdPromise) ytIdPromise = resolveYouTubeId(target);
        return ytIdPromise;
      };

      // 1. BitChord Lossless / Hi-Res Addons (explicit or Auto step 1)
      if (choice.kind === 'bitchord-lossless' || (choice.kind === 'auto' && hasBitchordLossless)) {
        setStatusMsg('Mencari master Lossless / Hi-Res FLAC lewat BitChord Addons…');
        const { stream: ext, errors } = await resolveExternalStreamForDownload(target);
        if (ext && ext.url) {
          const codecLower = (ext.codec ?? '').toLowerCase();
          const extHint = ext.isLossless
            ? codecLower.includes('alac')
              ? 'm4a'
              : codecLower.includes('wav') || codecLower.includes('pcm')
                ? 'wav'
                : 'flac'
            : codecLower.includes('mp3')
              ? 'mp3'
              : codecLower.includes('aac') || codecLower.includes('m4a')
                ? 'm4a'
                : 'opus';
          const lyricsLrc = includeExtras ? await fetchSyncedLrcText(target, null) : null;
          await downloadDirect({
            url: ext.url,
            title,
            artist,
            album,
            durationSec: target.durationSec ?? ext.durationSec ?? null,
            artworkUrl: includeExtras ? (target.thumbnail ?? ext.artworkUrl ?? null) : null,
            lyricsLrc,
            extHint,
            sourceId: ext.sourceId,
            sourceName: ext.sourceName,
            qualityLabel: ext.isHiRes
              ? 'Hi-Res FLAC'
              : ext.isLossless
                ? 'FLAC Lossless'
                : (ext.codec?.toUpperCase() ?? 'High'),
          });
          close();
          return;
        }
        if (choice.kind === 'bitchord-lossless') {
          const detail = errors.length > 0 ? errors.join(' · ') : 'Addon BitChord aktif tidak menemukan stream untuk lagu ini.';
          throw new Error(detail);
        }
      }

      // 2. YouTube Music Direct Downloader (always works as reliable fallback)
      const ytId = await getYtId();
      if (!ytId) {
        throw new Error('Tidak dapat menemukan padanan lagu di YouTube Music untuk diunduh.');
      }
      const fmt = choice.kind === 'youtube-direct' ? choice.format : ytFormat;
      setStatusMsg(`Meresolusi audio ${fmt.toUpperCase()} langsung dari YouTube Music…`);
      const resolved = await resolveDirectYouTubeDownloadUrl(ytId, fmt);
      const lyricsLrc = includeExtras ? await fetchSyncedLrcText(target, ytId) : null;

      await downloadDirect({
        url: resolved.url,
        title,
        artist,
        album,
        durationSec: target.durationSec,
        artworkUrl: includeExtras ? target.thumbnail : null,
        lyricsLrc,
        extHint: resolved.ext,
        sourceId: 'bitchord-yt-direct',
        sourceName: 'YouTube Direct',
        qualityLabel: `${resolved.ext.toUpperCase()} ${resolved.bitrateKbps} kbps`,
      });
      close();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
      setStatusMsg(null);
    }
  };

  return createPortal(
    <div
      className="fixed inset-0 z-(--z-modal) grid animate-fade place-items-center bg-scrim p-4"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget && !busy) close();
      }}
    >
      <div
        ref={cardRef}
        onPointerDown={onDragPointerDown}
        role="dialog"
        aria-modal="true"
        aria-label="Download to Library"
        className="liquid-glass-modal flex max-h-[min(680px,calc(100vh-40px))] w-[min(520px,calc(100vw-28px))] cursor-grab flex-col overflow-hidden rounded-[20px] active:cursor-grabbing"
      >
        {/* Header with track preview */}
        <div className="flex items-center gap-3 border-b border-white/10 px-5 py-4">
          {target.thumbnail ? (
            <img src={target.thumbnail} alt="" className="size-12 shrink-0 rounded-[10px] object-cover shadow-md" />
          ) : (
            <div className="grid size-12 shrink-0 place-items-center rounded-[10px] bg-white/8 text-secondary">
              <Music2 size={20} />
            </div>
          )}
          <div className="min-w-0 flex-1">
            <h2 className="truncate type-title-3-emphasized text-primary">{target.title}</h2>
            <p className="truncate type-callout text-secondary">
              {artistLine(target) || 'Unknown Artist'}
              {target.durationSec ? ` · ${formatDuration(target.durationSec)}` : ''}
            </p>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={close}
            aria-label="Tutup"
            className="grid size-8 shrink-0 place-items-center rounded-full bg-white/[0.06] text-secondary transition-colors hover:bg-white/[0.12] hover:text-primary disabled:opacity-40"
          >
            <X size={16} />
          </button>
        </div>

        {/* Body */}
        <div className="flex flex-1 flex-col gap-4 overflow-y-auto px-5 py-4">
          {/* Storage folder */}
          <div className="flex items-center justify-between gap-3 rounded-xl border border-white/10 bg-white/[0.04] px-3.5 py-2.5">
            <div className="flex min-w-0 items-center gap-2.5">
              <HardDrive size={15} className="shrink-0 text-key" />
              <div className="min-w-0">
                <p className="type-caption-2 uppercase tracking-wider text-tertiary">Simpan ke Library › Downloads</p>
                <p className="truncate font-mono text-[11px] text-secondary" title={vaultDir}>
                  {vaultDir || 'Folder Musik Default'}
                </p>
              </div>
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={() => void pickVaultDir()}
              className="btn-glass h-8 shrink-0 px-3 text-[12px]"
            >
              <FolderOpen size={13} />
              <span>Ubah Folder</span>
            </button>
          </div>

          {/* Source & quality picker */}
          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between">
              <span className="type-caption-2 font-semibold uppercase tracking-wider text-tertiary">
                Sumber &amp; Kualitas Audio
              </span>
              <PrefetchLink
                to="/addons"
                onClick={close}
                className="type-caption-2 text-key hover:underline"
              >
                Kelola BitChord Addons →
              </PrefetchLink>
            </div>

            {/* Option 1: Auto */}
            <button
              type="button"
              disabled={busy}
              onClick={() => setChoice({ kind: 'auto' })}
              className={`flex items-start gap-3 rounded-xl border p-3 text-left transition-colors ${
                choice.kind === 'auto'
                  ? 'border-key/60 bg-key/[0.10]'
                  : 'border-white/10 bg-white/[0.03] hover:bg-white/[0.06]'
              }`}
            >
              <Sparkles size={17} className="mt-0.5 shrink-0 text-key" />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="type-body-emphasized text-primary">Otomatis · Kualitas Terbaik</span>
                  <span className="rounded bg-white/10 px-1.5 py-[1px] text-[10px] font-semibold text-primary">
                    REKOMENDASI
                  </span>
                </div>
                <p className="mt-0.5 type-caption-1 text-secondary">
                  Prioritas BitChord Lossless / Hi-Res FLAC ({enabledAddons.length} addon aktif), otomatis fallback ke YouTube Direct jika tidak tersedia.
                </p>
              </div>
            </button>

            {/* Option 2: BitChord Lossless Addons */}
            <button
              type="button"
              disabled={busy || !hasBitchordLossless}
              onClick={() => setChoice({ kind: 'bitchord-lossless' })}
              className={`flex items-start gap-3 rounded-xl border p-3 text-left transition-colors disabled:opacity-45 ${
                choice.kind === 'bitchord-lossless'
                  ? 'border-key/60 bg-key/[0.10]'
                  : 'border-white/10 bg-white/[0.03] hover:bg-white/[0.06]'
              }`}
            >
              <Radio size={17} className="mt-0.5 shrink-0 text-[#38bdf8]" />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="type-body-emphasized text-primary">BitChord Lossless / Hi-Res (FLAC)</span>
                  <span className="rounded bg-[#38bdf8]/15 px-1.5 py-[1px] text-[10px] font-semibold text-[#38bdf8]">
                    FLAC / 24-BIT
                  </span>
                </div>
                <p className="mt-0.5 type-caption-1 text-secondary">
                  {hasBitchordLossless
                    ? `Gunakan ${enabledAddons.map((s) => s.label).join(', ')} (mendukung CMAF DASH/HLS → .flac asli).`
                    : 'Aktifkan minimal satu BitChord Addon di menu Addons terlebih dahulu.'}
                </p>
              </div>
            </button>

            {/* Option 3: YouTube Music Direct */}
            <div
              onClick={() => !busy && setChoice({ kind: 'youtube-direct', format: ytFormat })}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if ((e.key === 'Enter' || e.key === ' ') && !busy) {
                  e.preventDefault();
                  setChoice({ kind: 'youtube-direct', format: ytFormat });
                }
              }}
              className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3 text-left transition-colors ${
                choice.kind === 'youtube-direct'
                  ? 'border-key/60 bg-key/[0.10]'
                  : 'border-white/10 bg-white/[0.03] hover:bg-white/[0.06]'
              }`}
            >
              <Download size={17} className="mt-0.5 shrink-0 text-secondary" />
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="type-body-emphasized text-primary">YouTube Music Direct</span>
                  <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                    {(['opus', 'm4a'] as const).map((f) => (
                      <button
                        key={f}
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          setYtFormat(f);
                          setChoice({ kind: 'youtube-direct', format: f });
                        }}
                        className={`rounded-md px-2 py-0.5 text-[11px] font-semibold uppercase transition-colors ${
                          ytFormat === f
                            ? 'bg-key text-white'
                            : 'bg-white/[0.08] text-secondary hover:text-primary'
                        }`}
                      >
                        {f}
                      </button>
                    ))}
                  </div>
                </div>
                <p className="mt-0.5 type-caption-1 text-secondary">
                  Unduh cepat langsung dari YouTube Music (OPUS 160 kbps / M4A AAC 128 kbps).
                </p>
              </div>
            </div>
          </div>

          {/* Extras toggle */}
          <label className="flex cursor-pointer items-center justify-between rounded-xl border border-white/10 bg-white/[0.03] px-3.5 py-2.5">
            <span className="type-callout text-primary">Sertakan Cover Art &amp; Lirik Sinkron (.lrc)</span>
            <input
              type="checkbox"
              checked={includeExtras}
              disabled={busy}
              onChange={(e) => setIncludeExtras(e.currentTarget.checked)}
              className="size-4 accent-(--keyColor)"
            />
          </label>

          {/* Status / Error */}
          {statusMsg && (
            <div className="flex items-center gap-2 rounded-xl border border-white/10 bg-white/[0.05] px-3.5 py-2.5 type-callout text-primary">
              <Loader2 size={15} className="shrink-0 animate-spin text-key" />
              <span>{statusMsg}</span>
            </div>
          )}

          {error && (
            <div className="flex items-start gap-2 rounded-xl border border-red-500/35 bg-red-500/10 px-3.5 py-2.5 type-callout text-red-200">
              <XCircle size={15} className="mt-0.5 shrink-0 text-red-400" />
              <span className="break-words">{error}</span>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2 border-t border-white/10 px-5 py-3.5">
          <button type="button" disabled={busy} onClick={close} className="btn-glass h-9 px-4">
            Batal
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void startDownload()}
            className="btn-accent h-9 px-4"
          >
            {busy ? (
              <>
                <Loader2 size={14} className="animate-spin" />
                <span>Memproses…</span>
              </>
            ) : (
              <>
                <CheckCircle2 size={14} />
                <span>Mulai Download</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** Floating toast showing active or just-finished Offline Music download progress. */
export function DownloadStatusToast() {
  const jobs = useMornye((s) => s.jobs);
  const [dismissedId, setDismissedId] = useState<string | null>(null);
  const active = jobs.find(
    (j) =>
      j.id !== dismissedId &&
      (j.status === 'queued' ||
        j.status === 'downloading' ||
        j.status === 'probing' ||
        (j.status === 'completed' && Date.now() - j.startedAt < 10_000) ||
        (j.status === 'error' && Date.now() - j.startedAt < 15_000)),
  );
  if (!active) return null;

  return createPortal(
    <div className="card-glass fixed right-5 bottom-[calc(var(--player-pill-height)+var(--player-bottom-offset)+18px)] z-(--z-modal) w-[320px] animate-fade rounded-2xl p-3.5 shadow-glass">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <p className="truncate type-callout-emphasized text-primary">{active.title}</p>
          <p className="truncate type-caption-2 text-secondary">
            {active.addonName} · {active.quality}
          </p>
        </div>
        <button
          type="button"
          onClick={() => setDismissedId(active.id)}
          aria-label="Tutup notifikasi"
          className="text-tertiary hover:text-primary"
        >
          <X size={14} />
        </button>
      </div>

      <p className="mt-1.5 flex items-center gap-1.5 type-caption-2 text-secondary">
        {active.status === 'error' ? (
          <XCircle size={13} className="shrink-0 text-red-400" />
        ) : active.status === 'completed' ? (
          <CheckCircle2 size={13} className="shrink-0 text-emerald-400" />
        ) : (
          <Loader2 size={13} className="shrink-0 animate-spin text-key" />
        )}
        <span className="truncate">{active.message ?? `${active.progress}%`}</span>
      </p>

      {active.status !== 'error' && (
        <div className="mt-2 h-1 overflow-hidden rounded-full bg-white/10">
          <div
            className="h-full bg-key transition-[width] duration-200"
            style={{ width: `${Math.max(5, active.progress)}%` }}
          />
        </div>
      )}
    </div>,
    document.body,
  );
}
