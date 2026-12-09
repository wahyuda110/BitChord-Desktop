import { AudioWaveform, Cpu, FileText, Headphones, SlidersHorizontal, Volume2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { getBridge } from '@/extension/bridge';
import { useT } from '@/i18n';
import { useDraggablePopup } from '@/lib/useDraggablePopup';
import { getAudioOutputDiagnostics, useEqualizer } from '@/playback/dsp/equalizer';
import type { StreamStats } from '@/playback/youtube/engine';
import { usePlayer } from '@/state/player';
import { useUi } from '@/state/ui';
import {
  buildAudioPipelineTelemetry,
  derivePlaybackQualityLabel,
  formatCodecName,
  type PipelineEqInput,
  type PipelineStageData,
  type PlaybackQualityBadge,
  type QualityBadgeKind,
} from './audioPipelineTelemetry';

export {
  buildAudioPipelineTelemetry,
  derivePlaybackQualityLabel,
  formatCodecName,
  type PipelineEqInput,
  type PipelineStageData,
  type PlaybackQualityBadge,
  type QualityBadgeKind,
};

/** Lossless dual-wave icon matching Android `ic_lossless.xml`. */
export function LosslessWaveGlyph({ size = 14, className }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 14" fill="none" aria-hidden="true" className={className}>
      <path
        d="M2.2 10.6C3.9 10.6 4.7 3.4 6.6 3.4C8.5 3.4 9.1 10.6 11 10.6C12.9 10.6 13.7 3.4 15.6 3.4C16.8 3.4 17.3 6.1 17.9 7.8"
        stroke="currentColor"
        strokeWidth="1.65"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M2.2 7.2C3.6 7.2 4.5 11.2 6.6 11.2C8.7 11.2 9.4 2.8 11.4 2.8C13.4 2.8 14.1 10.8 16.1 10.8C17 10.8 17.5 9.2 17.9 8.2"
        stroke="currentColor"
        strokeOpacity="0.55"
        strokeWidth="1.35"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/**
 * Clickable quality indicator centered under the seek bar (matching Android's `🎧 High quality` / `Lossless` / `Hi-Res Lossless`).
 */
export function QualityTriggerBadge({
  stream,
  status,
  addonsActive,
  onClick,
  className = '',
}: {
  stream: (StreamStats & { client?: string }) | null | undefined;
  status: string;
  addonsActive: boolean;
  onClick: () => void;
  className?: string;
}) {
  const badge = derivePlaybackQualityLabel(stream, status, addonsActive);
  if (!badge) return null;
  const isWave = badge.kind === 'hires' || badge.kind === 'lossless' || badge.kind === 'upgrading';
  const isShimmer = badge.kind === 'hires' || badge.kind === 'lossless';

  return (
    <button
      type="button"
      onClick={onClick}
      title="Open Audio Pipeline"
      aria-label={`${badge.label} — Open Audio Pipeline`}
      className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11.5px] font-medium transition-all duration-150 hover:bg-white/[0.08] hover:text-white active:scale-95 ${
        badge.kind === 'upgrading'
          ? 'animate-pulse text-white/75'
          : isShimmer
            ? 'text-white/90'
            : 'text-white/60'
      } ${className}`}
    >
      {isWave ? <LosslessWaveGlyph size={14} className="shrink-0" /> : <Headphones size={12} strokeWidth={2.1} className="shrink-0" />}
      <span className={isShimmer ? 'bg-[linear-gradient(110deg,rgba(255,255,255,0.65)_20%,#ffffff_50%,rgba(255,255,255,0.65)_80%)] bg-[length:220%_100%] bg-clip-text text-transparent' : ''}>
        {badge.label}
      </span>
    </button>
  );
}

const STAGE_ICONS = {
  track: FileText,
  decoder: Cpu,
  resampler: SlidersHorizontal,
  dsp: AudioWaveform,
  output: Volume2,
} as const;

/**
 * Faithful Windows port of Android BitChord's `AudioPipelineDialog.kt` (static, calm Liquid Glass — zero travelling pulse).
 */
export function AudioPipelineModal() {
  const t = useT();
  const open = useUi((s) => s.audioPipelineOpen);
  const setOpen = useUi((s) => s.setAudioPipelineOpen);
  const nowPlaying = usePlayer((s) => s.nowPlaying);
  const eqEnabled = useEqualizer((s) => s.enabled);
  const eqPreset = useEqualizer((s) => s.preset);
  const eqGains = useEqualizer((s) => s.gains);
  const eqPreamp = useEqualizer((s) => s.preampDb);
  const eqLimiter = useEqualizer((s) => s.limiterEnabled);

  const [deviceName, setDeviceName] = useState<string>('Windows Default Audio');
  const { cardRef, onDragPointerDown } = useDraggablePopup(open);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKey);

    let cancelled = false;
    void (async () => {
      // 1. Check browser mediaDevices audiooutput labels first
      try {
        if (navigator.mediaDevices?.enumerateDevices) {
          const devices = await navigator.mediaDevices.enumerateDevices();
          const def =
            devices.find((d) => d.kind === 'audiooutput' && d.deviceId === 'default' && d.label.trim()) ??
            devices.find((d) => d.kind === 'audiooutput' && d.label.trim());
          if (!cancelled && def?.label.trim()) {
            setDeviceName(def.label.replace(/^Default\s*-\s*/i, '').trim());
            return;
          }
        }
      } catch {
        // Fallback to Electron OS audio device query
      }
      // 2. Desktop bridge read-only OS sound hardware name
      try {
        const bridge = getBridge();
        if (bridge) {
          const info = await bridge.call('audio.outputInfo', {});
          if (!cancelled && info?.deviceName) setDeviceName(info.deviceName);
        }
      } catch {
        // Keep fallback label
      }
    })();

    return () => {
      cancelled = true;
      window.removeEventListener('keydown', onKey);
    };
  }, [open, setOpen]);

  if (!open) return null;

  const diag = getAudioOutputDiagnostics();
  const stages = buildAudioPipelineTelemetry(
    nowPlaying?.stream,
    diag,
    { enabled: eqEnabled, preset: eqPreset, gains: eqGains, preampDb: eqPreamp, limiterEnabled: eqLimiter },
    deviceName,
  );

  return createPortal(
    <div
      className="fixed inset-0 z-[calc(var(--z-modal)+30)] grid animate-fade place-items-center bg-black/55 p-4 backdrop-blur-[4px]"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) setOpen(false);
      }}
    >
      <div
        ref={cardRef}
        onPointerDown={onDragPointerDown}
        role="dialog"
        aria-modal="true"
        aria-label={t('audioPipeline')}
        className="liquid-glass-modal flex max-h-[min(740px,calc(100vh-36px))] w-[min(372px,calc(100vw-28px))] cursor-grab flex-col overflow-hidden rounded-[24px] active:cursor-grabbing"
      >
        {/* Header */}
        <header className="px-6 pt-5 pb-3">
          <h2 className="text-[19px] font-bold tracking-[-0.02em] text-white">{t('audioPipeline')}</h2>
          {nowPlaying && (
            <p className="mt-0.5 truncate text-[12px] text-white/60">
              {nowPlaying.title} — {nowPlaying.artist}
            </p>
          )}
        </header>

        {/* Scrollable 5-Stage Connected Signal Pipeline (static & crisp) */}
        <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-4">
          <div className="flex flex-col">
            {stages.map((stage, idx) => {
              const Icon = STAGE_ICONS[stage.id];
              const isLast = idx === stages.length - 1;

              return (
                <div key={stage.id} className="grid grid-cols-[26px_minmax(0,1fr)] gap-x-3.5">
                  {/* Left Signal Rail: Stage Icon Node + Vertical Bus Line + Downward Arrow */}
                  <div className="flex flex-col items-center">
                    <span className="mt-0.5 grid size-[24px] shrink-0 place-items-center rounded-full border border-white/24 bg-white/[0.10] text-white/90 shadow-[inset_0_1px_0_rgba(255,255,255,0.28)]">
                      <Icon size={13} strokeWidth={2} />
                    </span>

                    {!isLast && (
                      <div className="relative my-1 flex flex-1 flex-col items-center">
                        <div className="w-[1.5px] flex-1 bg-white/24" />
                        <svg
                          width="9"
                          height="6"
                          viewBox="0 0 9 6"
                          fill="none"
                          aria-hidden="true"
                          className="-mt-[1px] shrink-0 text-white/45"
                        >
                          <path
                            d="M1 1L4.5 4.8L8 1"
                            stroke="currentColor"
                            strokeWidth="1.35"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          />
                        </svg>
                      </div>
                    )}
                  </div>

                  {/* Right Stage Telemetry */}
                  <div className={isLast ? 'pb-1' : 'pb-4'}>
                    <h3 className="text-[13.5px] font-bold tracking-[-0.01em] text-white/95">
                      {stage.title}
                    </h3>
                    <div className="mt-1.5 flex flex-col gap-[3px]">
                      {stage.rows.map((row) => (
                        <p key={row.label} className="text-[12.5px] leading-[17px] break-words">
                          <span className="font-semibold text-white">{row.label}: </span>
                          <span className="text-white/75">{row.value}</span>
                        </p>
                      ))}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Footer Done Action */}
        <div className="border-t border-white/14">
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="grid h-12 w-full place-items-center text-[15px] font-semibold text-white transition-colors hover:bg-white/[0.08] active:bg-white/[0.14]"
          >
            {t('done')}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
