import { Info, Loader2, RefreshCw, X } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { create } from 'zustand';
import { fetchSongInfo, type SongInfoData } from '@/data/music/api';
import type { Track } from '@/data/music/types';
import { useDraggablePopup } from '@/lib/useDraggablePopup';
import { usePlayer } from '@/state/player';

interface SongInfoModalState {
  target: Track | null;
  openFor: (track: Track) => void;
  close: () => void;
}

export const useSongInfoModal = create<SongInfoModalState>()((set) => ({
  target: null,
  openFor: (target) => set({ target }),
  close: () => set({ target: null }),
}));

function formatLiveAudioFormat(stream: NonNullable<ReturnType<typeof usePlayer.getState>['nowPlaying']>['stream']): string | null {
  if (!stream) return null;
  const parts: string[] = [];
  if (stream.codec) parts.push(stream.codec.toUpperCase());
  if (stream.bitDepth) parts.push(`${stream.bitDepth}-bit`);
  if (stream.sampleRateHz) {
    const khz = stream.sampleRateHz / 1000;
    parts.push(`${Number.isInteger(khz) ? khz : khz.toFixed(1)} kHz`);
  }
  if (stream.bitrateKbps) parts.push(`${Math.round(stream.bitrateKbps)} kbps`);
  if (stream.sourceName) parts.push(`via ${stream.sourceName}`);
  return parts.length ? parts.join(' · ') : null;
}

function InfoRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-4 border-b border-white/[0.06] py-2 last:border-b-0">
      <span className="shrink-0 text-[12px] text-secondary">{label}</span>
      <span className="min-w-0 truncate text-right text-[13px] font-medium text-primary">{value}</span>
    </div>
  );
}

/**
 * 1:1 port of Android BitChord `SongInfoDialog.kt`:
 * Displays Album, Release Date, Views, Likes, Comments, live Audio Format, and Credits.
 */
export function SongInfoModal() {
  const target = useSongInfoModal((s) => s.target);
  const close = useSongInfoModal((s) => s.close);
  const nowPlaying = usePlayer((s) => s.nowPlaying);

  const [loading, setLoading] = useState(false);
  const [info, setInfo] = useState<SongInfoData | null>(null);
  const { cardRef, onDragPointerDown } = useDraggablePopup(Boolean(target));

  const load = useCallback(async (track: Track) => {
    setLoading(true);
    setInfo(null);
    const data = await fetchSongInfo(track);
    setInfo(data);
    setLoading(false);
  }, []);

  useEffect(() => {
    if (!target) return;
    void load(target);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [target, load, close]);

  if (!target) return null;

  const artistLine = target.artists.map((a) => a.name).filter(Boolean).join(', ');
  const isCurrent = nowPlaying?.videoId === target.videoId;
  const liveFormat = isCurrent && nowPlaying?.stream ? formatLiveAudioFormat(nowPlaying.stream) : null;

  const detailRows: Array<{ label: string; value: string }> = [];
  if (info?.album ?? target.album?.name) detailRows.push({ label: 'Album', value: (info?.album ?? target.album?.name)! });
  if (info?.releaseDate) detailRows.push({ label: 'Release Date', value: info.releaseDate });
  if (info?.views) detailRows.push({ label: 'Views', value: info.views });
  if (info?.likes) detailRows.push({ label: 'Likes', value: info.likes });
  if (info?.comments) detailRows.push({ label: 'Comments', value: info.comments });
  if (liveFormat) detailRows.push({ label: 'Audio Format', value: liveFormat });

  return createPortal(
    <div
      className="fixed inset-0 z-[calc(var(--z-modal)+25)] grid place-items-center bg-black/68 p-4 backdrop-blur-sm"
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <div
        ref={cardRef}
        onPointerDown={onDragPointerDown}
        role="dialog"
        aria-modal="true"
        aria-label="Song Info"
        className="liquid-glass-modal w-full max-w-[440px] cursor-grab overflow-hidden rounded-2xl active:cursor-grabbing"
      >
        {/* Header */}
        <div className="relative flex flex-col items-center border-b border-white/[0.08] px-6 pt-5 pb-4 text-center">
          <button
            type="button"
            onClick={close}
            aria-label="Close"
            className="absolute top-3.5 right-3.5 grid size-7 place-items-center rounded-full text-secondary hover:bg-white/10 hover:text-primary"
          >
            <X size={15} />
          </button>
          <span className="mb-1 inline-flex items-center gap-1.5 text-[11px] font-semibold tracking-[0.07em] text-tertiary uppercase">
            <Info size={12} />
            Song Info
          </span>
          <h2 className="max-w-full truncate text-[16px] font-semibold text-primary">{target.title}</h2>
          {artistLine && <p className="mt-0.5 max-w-full truncate text-[13px] text-secondary">{artistLine}</p>}
        </div>

        {/* Body */}
        <div className="max-h-[60vh] overflow-y-auto px-5 py-4">
          {loading ? (
            <div className="flex flex-col items-center justify-center gap-2 py-10 text-secondary">
              <Loader2 size={22} className="animate-spin text-key" />
              <span className="text-[12px]">Loading song details…</span>
            </div>
          ) : info?.failed ? (
            <div className="flex flex-col items-center gap-3 py-8 text-center">
              <p className="text-[13px] text-secondary">Couldn’t load song information.</p>
              <button
                type="button"
                onClick={() => void load(target)}
                className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-4 py-1.5 text-[12px] font-medium text-primary hover:bg-white/16"
              >
                <RefreshCw size={13} />
                Retry
              </button>
            </div>
          ) : (
            <div className="flex flex-col gap-4">
              {detailRows.length > 0 ? (
                <div className="rounded-xl border border-white/[0.07] bg-white/[0.03] px-3.5 py-1">
                  {detailRows.map((row) => (
                    <InfoRow key={row.label} label={row.label} value={row.value} />
                  ))}
                </div>
              ) : (
                <p className="py-4 text-center text-[13px] text-secondary">No extra metadata available for this track.</p>
              )}

              {info && info.credits.length > 0 && (
                <div>
                  <p className="mb-2 px-1 text-[11px] font-semibold tracking-[0.07em] text-tertiary uppercase">Credits</p>
                  <div className="flex flex-col gap-2 rounded-xl border border-white/[0.07] bg-white/[0.03] p-3.5">
                    {info.credits.map((c) => (
                      <div key={`${c.role}:${c.names}`} className="flex flex-col gap-0.5">
                        <span className="text-[11px] font-semibold text-tertiary">{c.role}</span>
                        <span className="text-[13px] leading-snug text-primary">{c.names}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex justify-end border-t border-white/[0.08] bg-black/20 px-5 py-3">
          <button
            type="button"
            onClick={close}
            className="rounded-full bg-white/12 px-5 py-1.5 text-[13px] font-semibold text-primary transition-colors hover:bg-white/20"
          >
            Done
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
