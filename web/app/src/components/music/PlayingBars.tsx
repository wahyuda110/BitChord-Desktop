interface PlayingBarsProps {
  playing: boolean;
  className?: string;
}

/**
 * Animated 4-bar Apple-Music-style live equalizer for active track rows.
 * Dances organically while playing and settles calmly when paused.
 */
export function PlayingBars({ playing, className = '' }: PlayingBarsProps) {
  return (
    <span
      className={`bc-eq inline-flex h-[13px] items-end gap-[2px] ${className}`}
      data-playing={playing || undefined}
      aria-label={playing ? 'Now playing' : 'Paused'}
    >
      <span className="bc-eq-bar bc-eq-bar-1" />
      <span className="bc-eq-bar bc-eq-bar-2" />
      <span className="bc-eq-bar bc-eq-bar-3" />
      <span className="bc-eq-bar bc-eq-bar-4" />
    </span>
  );
}
