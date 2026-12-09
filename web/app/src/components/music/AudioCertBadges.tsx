import { classifyAudioBadges, type AudioBadgeInput } from './audioCertClassifier';

export { badgeInputFromStream, classifyAudioBadges, type AudioBadgeInput, type ClassifiedAudioBadges } from './audioCertClassifier';

interface AudioCertBadgesProps {
  input: AudioBadgeInput | null | undefined;
  compact?: boolean;
  showLive?: boolean;
  className?: string;
}

/**
 * Dynamic audiophile quality certification badges:
 * - Gold "Hi-Res AUDIO" emblem (>= 24-bit or > 48kHz)
 * - Cyan "FLAC" / lossless emblem (16-bit / 44.1–48kHz lossless)
 * - Coral-red "LIVE STREAM" badge (Bitchord real-time stream)
 * - Standard lossy format badge (AAC / OPUS / MP3)
 */
export function AudioCertBadges({ input, compact = false, showLive = true, className = '' }: AudioCertBadgesProps) {
  const badges = classifyAudioBadges(input);
  const showLossless = !badges.hiRes && badges.losslessLabel !== null;
  const showHiRes = badges.hiRes;
  const showLossy = !showHiRes && !showLossless && badges.lossyCodec !== null;
  const showLivePill = showLive && badges.liveStream;

  if (!showHiRes && !showLossless && !showLossy && !showLivePill) return null;

  return (
    <span className={`inline-flex shrink-0 items-center gap-1.5 ${className}`} title={badges.tooltip}>
      {showHiRes && (
        <span
          className={`inline-flex items-center gap-1 rounded-[4px] border border-[#f5c451]/60 bg-gradient-to-b from-[#f5c451]/22 to-[#c9951a]/12 text-[#f8d36f] shadow-[0_0_12px_rgba(245,196,81,0.14)] ${
            compact ? 'px-1.5 py-[1px] text-[9px] leading-[12px]' : 'px-2 py-[2px] text-[10px] leading-[13px]'
          } font-bold tracking-[0.04em] uppercase`}
        >
          <span className="inline-block size-1.5 rounded-[1px] bg-[#f5c451]" aria-hidden="true" />
          <span>{compact ? 'Hi-Res' : 'Hi-Res AUDIO'}</span>
        </span>
      )}

      {showLossless && badges.losslessLabel && (
        <span
          className={`inline-flex items-center gap-1 rounded-[4px] border border-[#22d3ee]/45 bg-[#22d3ee]/12 text-[#4ce3f8] ${
            compact ? 'px-1.5 py-[1px] text-[9px] leading-[12px]' : 'px-2 py-[2px] text-[10px] leading-[13px]'
          } font-bold tracking-[0.05em] uppercase`}
        >
          <span>{badges.losslessLabel}</span>
        </span>
      )}

      {showLossy && badges.lossyCodec && (
        <span
          className={`inline-flex items-center rounded-[4px] border border-white/15 bg-white/[0.06] text-secondary ${
            compact ? 'px-1.5 py-[1px] text-[9px] leading-[12px]' : 'px-1.5 py-[2px] text-[10px] leading-[13px]'
          } font-semibold tracking-[0.04em] uppercase`}
        >
          {badges.lossyCodec}
        </span>
      )}

      {showLivePill && (
        <span
          className={`inline-flex items-center gap-1 rounded-[4px] border border-[#ff385c]/45 bg-[#ff385c]/14 text-[#ff6480] ${
            compact ? 'px-1.5 py-[1px] text-[9px] leading-[12px]' : 'px-2 py-[2px] text-[10px] leading-[13px]'
          } font-bold tracking-[0.05em] uppercase`}
        >
          <span className="size-1.5 animate-pulse rounded-full bg-[#ff385c]" aria-hidden="true" />
          <span>{compact ? 'LIVE' : 'LIVE STREAM'}</span>
        </span>
      )}
    </span>
  );
}
