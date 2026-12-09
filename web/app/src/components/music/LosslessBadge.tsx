import type { StreamStats } from '@/playback/youtube/engine';
import { AudioCertBadges, badgeInputFromStream } from './AudioCertBadges';

interface LosslessBadgeProps {
  stream: (StreamStats & { client: string }) | null | undefined;
  compact?: boolean;
  showLive?: boolean;
  className?: string;
}

/**
 * Dynamic audiophile badge wrapper delegating to AudioCertBadges:
 * Hi-Res AUDIO (gold), FLAC (cyan), LIVE STREAM (coral-red), and AAC/OPUS/MP3.
 */
export function LosslessBadge({ stream, compact = false, showLive = true, className = '' }: LosslessBadgeProps) {
  return <AudioCertBadges input={badgeInputFromStream(stream)} compact={compact} showLive={showLive} className={className} />;
}
