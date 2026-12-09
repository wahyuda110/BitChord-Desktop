import { create } from 'zustand';

/** Exact 1:1 port of Android BitChord playback/SleepTimer.kt. */
export const SLEEP_TIMER_PRESETS = [15, 30, 45, 60] as const;
export const SLEEP_TIMER_STEP_MINUTES = 5;
export const SLEEP_TIMER_MAX_MINUTES = 720; // 12 hours
export const SLEEP_TIMER_FADE_OUT_MS = 30_000;

const FADE_KEY = 'morbit:sleep-fade-out';

function loadFadeOut(): boolean {
  if (typeof localStorage === 'undefined') return true;
  try {
    const v = localStorage.getItem(FADE_KEY);
    return v === null ? true : v === '1';
  } catch {
    return true;
  }
}

/** The custom duration a slider at [fraction] (0..1) represents. */
export function sleepMinutesAt(fraction: number): number {
  const clamped = Math.max(0, Math.min(1, fraction));
  const raw = SLEEP_TIMER_STEP_MINUTES + clamped * (SLEEP_TIMER_MAX_MINUTES - SLEEP_TIMER_STEP_MINUTES);
  return Math.round(raw / SLEEP_TIMER_STEP_MINUTES) * SLEEP_TIMER_STEP_MINUTES;
}

/** Inverse of sleepMinutesAt: where [minutes] sits along the slider (0..1). */
export function sleepFractionOf(minutes: number): number {
  return Math.max(
    0,
    Math.min(1, (minutes - SLEEP_TIMER_STEP_MINUTES) / (SLEEP_TIMER_MAX_MINUTES - SLEEP_TIMER_STEP_MINUTES)),
  );
}

/** Linear volume multiplier (0..1) during the final 30s fade-out window. */
export function calculateFadeVolume(
  remainingMs: number,
  fadeDurationMs = SLEEP_TIMER_FADE_OUT_MS,
  fadeOutEnabled = true,
): number {
  if (!fadeOutEnabled || remainingMs >= fadeDurationMs) return 1;
  if (remainingMs <= 0 || fadeDurationMs <= 0) return 0;
  return Math.max(0, Math.min(1, remainingMs / fadeDurationMs));
}

/** "45 min", or "1h 25m" from an hour up. */
export function formatSleepDuration(minutes: number): string {
  if (minutes >= 60) {
    const h = Math.floor(minutes / 60);
    const m = minutes % 60;
    return m === 0 ? `${h}h` : `${h}h ${m}m`;
  }
  return `${minutes} min`;
}

/** Live countdown string for menu value / subtitle ("24:15" or "1:05:10"). */
export function formatSleepCountdown(remainingMs: number): string {
  const totalSec = Math.max(0, Math.ceil(remainingMs / 1000));
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${m}:${String(s).padStart(2, '0')}`;
}

interface SleepTimerState {
  /** Monotonic deadline on performance.now(), or null when off. */
  deadlineMs: number | null;
  /** Selected preset/custom minutes, or null when off / afterTrack. */
  minutes: number | null;
  /** Pause when the current track ends. */
  afterTrack: boolean;
  /** Smooth 30-second audio fade-out before pausing. */
  fadeOut: boolean;
  /** Live volume multiplier (0..1) applied by state/player.ts. */
  fadeGain: number;

  start: (minutes: number) => void;
  startAfterTrack: () => void;
  cancel: () => void;
  setFadeOut: (on: boolean) => void;
  remainingMs: () => number | null;
  consumeAfterTrack: () => boolean;
}

let volumeHook: (() => void) | null = null;
let pauseHook: (() => void) | null = null;
let ticker: ReturnType<typeof setInterval> | null = null;

function stopTicker() {
  if (ticker !== null) {
    clearInterval(ticker);
    ticker = null;
  }
}

function startTicker() {
  stopTicker();
  ticker = setInterval(() => {
    const s = useSleepTimer.getState();
    if (s.deadlineMs === null) {
      stopTicker();
      return;
    }
    const rem = s.deadlineMs - performance.now();
    if (rem <= 0) {
      stopTicker();
      useSleepTimer.setState({ deadlineMs: null, minutes: null, afterTrack: false, fadeGain: 1 });
      pauseHook?.();
      volumeHook?.();
      return;
    }
    const nextGain = calculateFadeVolume(rem, SLEEP_TIMER_FADE_OUT_MS, s.fadeOut);
    if (Math.abs(nextGain - s.fadeGain) > 0.004) {
      useSleepTimer.setState({ fadeGain: nextGain });
      volumeHook?.();
    }
  }, 250);
}

/** Wires SleepTimer into the player's volume & pause controls once at boot. */
export function bindSleepTimerPlayer(hooks: { onVolumeChange: () => void; onPause: () => void }): void {
  volumeHook = hooks.onVolumeChange;
  pauseHook = hooks.onPause;
}

export const useSleepTimer = create<SleepTimerState>()((set, get) => ({
  deadlineMs: null,
  minutes: null,
  afterTrack: false,
  fadeOut: loadFadeOut(),
  fadeGain: 1,

  start(minutes) {
    const clamped = Math.max(1, Math.min(SLEEP_TIMER_MAX_MINUTES, Math.round(minutes)));
    set({
      afterTrack: false,
      minutes: clamped,
      deadlineMs: performance.now() + clamped * 60_000,
      fadeGain: 1,
    });
    volumeHook?.();
    startTicker();
  },

  startAfterTrack() {
    stopTicker();
    set({ minutes: null, deadlineMs: null, afterTrack: true, fadeGain: 1 });
    volumeHook?.();
  },

  cancel() {
    stopTicker();
    set({ minutes: null, deadlineMs: null, afterTrack: false, fadeGain: 1 });
    volumeHook?.();
  },

  setFadeOut(fadeOut) {
    if (typeof localStorage !== 'undefined') {
      try {
        localStorage.setItem(FADE_KEY, fadeOut ? '1' : '0');
      } catch {
        // Ignore
      }
    }
    set({ fadeOut });
    if (!fadeOut && get().fadeGain !== 1) {
      set({ fadeGain: 1 });
      volumeHook?.();
    }
  },

  remainingMs() {
    const d = get().deadlineMs;
    if (d === null) return null;
    return Math.max(0, d - performance.now());
  },

  consumeAfterTrack() {
    if (!get().afterTrack) return false;
    set({ afterTrack: false, minutes: null, deadlineMs: null, fadeGain: 1 });
    return true;
  },
}));
