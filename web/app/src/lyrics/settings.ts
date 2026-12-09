import { create } from 'zustand';
import { LYRICS_SOURCES, orderedSources, type LyricsSourceId } from './sources';

export const MIN_LYRICS_OFFSET_MS = -5000;
export const MAX_LYRICS_OFFSET_MS = 5000;
export const LYRICS_OFFSET_STEP_MS = 100;

/**
 * Which lyric providers are asked, in what order, and global lyrics sync offset.
 * Kept in localStorage; matches Android LyricsSettings + LyricsOffsetSheet.
 */
interface LyricsSettings {
  order: LyricsSourceId[];
  disabled: LyricsSourceId[];
  /** Keep looking past a line-timed answer for a word-timed one (LyricsRepository.prioritizeSyllableSync). */
  preferSyllables: boolean;
  /** Sync shift in ms (-5000..+5000, step 100ms) applied to <am-lyrics> clock. */
  offsetMs: number;
  setEnabled: (id: LyricsSourceId, on: boolean) => void;
  move: (id: LyricsSourceId, by: -1 | 1) => void;
  setPreferSyllables: (on: boolean) => void;
  setOffsetMs: (ms: number) => void;
  reset: () => void;
}

const KEY = 'bitchord:lyrics';
type Saved = Pick<LyricsSettings, 'order' | 'disabled' | 'preferSyllables' | 'offsetMs'>;

const DEFAULTS: Saved = {
  order: LYRICS_SOURCES.map((s) => s.id),
  disabled: [],
  preferSyllables: false,
  offsetMs: 0,
};

function clampOffset(ms: number): number {
  if (!Number.isFinite(ms)) return 0;
  const snapped = Math.round(ms / LYRICS_OFFSET_STEP_MS) * LYRICS_OFFSET_STEP_MS;
  return Math.max(MIN_LYRICS_OFFSET_MS, Math.min(MAX_LYRICS_OFFSET_MS, snapped));
}

function load(): Saved {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Saved>;
    return {
      ...DEFAULTS,
      ...saved,
      order: orderedSources(saved.order ?? DEFAULTS.order),
      offsetMs: clampOffset(saved.offsetMs ?? 0),
    };
  } catch {
    return DEFAULTS;
  }
}

export const useLyricsSettings = create<LyricsSettings>()((set, get) => {
  const save = (change: Partial<Saved>) => {
    set(change);
    if (typeof localStorage === 'undefined') return;
    const { order, disabled, preferSyllables, offsetMs } = get();
    try {
      localStorage.setItem(KEY, JSON.stringify({ order, disabled, preferSyllables, offsetMs }));
    } catch {
      // Ignore storage failures
    }
  };
  return {
    ...load(),
    setEnabled: (id, on) => save({ disabled: on ? get().disabled.filter((d) => d !== id) : [...new Set([...get().disabled, id])] }),
    move: (id, by) => {
      const order = [...get().order];
      const at = order.indexOf(id);
      const to = at + by;
      if (at < 0 || to < 0 || to >= order.length) return;
      [order[at], order[to]] = [order[to]!, order[at]!];
      save({ order });
    },
    setPreferSyllables: (preferSyllables) => save({ preferSyllables }),
    setOffsetMs: (ms) => save({ offsetMs: clampOffset(ms) }),
    reset: () => save(DEFAULTS),
  };
});

/** The sources that will be asked, in the order they're asked. */
export function enabledSources(): LyricsSourceId[] {
  const { order, disabled } = useLyricsSettings.getState();
  return order.filter((id) => !disabled.includes(id));
}

export function formatLyricsOffset(offsetMs: number): string {
  const sec = offsetMs / 1000;
  const sign = sec > 0 ? '+' : '';
  return `${sign}${sec.toFixed(1)} s`;
}
