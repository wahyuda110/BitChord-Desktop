import { describe, expect, it } from 'vitest';
import { compactCount } from '@/data/music/api';
import {
  calculateFadeVolume,
  formatSleepCountdown,
  formatSleepDuration,
  SLEEP_TIMER_FADE_OUT_MS,
  SLEEP_TIMER_MAX_MINUTES,
  SLEEP_TIMER_PRESETS,
  SLEEP_TIMER_STEP_MINUTES,
  sleepFractionOf,
  sleepMinutesAt,
} from './sleepTimer';

describe('SleepTimer helpers (1:1 Android SleepTimer.kt)', () => {
  it('exposes the standard 15/30/45/60 minute presets', () => {
    expect(SLEEP_TIMER_PRESETS).toEqual([15, 30, 45, 60]);
  });

  it('maps slider fractions to 5-minute steps across 5m..12h and back', () => {
    expect(sleepMinutesAt(0)).toBe(SLEEP_TIMER_STEP_MINUTES);
    expect(sleepMinutesAt(1)).toBe(SLEEP_TIMER_MAX_MINUTES);
    expect(sleepMinutesAt(-0.5)).toBe(SLEEP_TIMER_STEP_MINUTES);
    expect(sleepMinutesAt(1.5)).toBe(SLEEP_TIMER_MAX_MINUTES);

    for (const mins of [5, 15, 30, 45, 60, 95, 180, 720]) {
      const f = sleepFractionOf(mins);
      expect(f).toBeGreaterThanOrEqual(0);
      expect(f).toBeLessThanOrEqual(1);
      expect(sleepMinutesAt(f)).toBe(mins);
    }
  });

  it('calculates linear 30-second fade-out volume multiplier', () => {
    expect(calculateFadeVolume(60_000, SLEEP_TIMER_FADE_OUT_MS, true)).toBe(1);
    expect(calculateFadeVolume(30_000, SLEEP_TIMER_FADE_OUT_MS, true)).toBe(1);
    expect(calculateFadeVolume(15_000, SLEEP_TIMER_FADE_OUT_MS, true)).toBeCloseTo(0.5, 5);
    expect(calculateFadeVolume(3_000, SLEEP_TIMER_FADE_OUT_MS, true)).toBeCloseTo(0.1, 5);
    expect(calculateFadeVolume(0, SLEEP_TIMER_FADE_OUT_MS, true)).toBe(0);
    expect(calculateFadeVolume(-500, SLEEP_TIMER_FADE_OUT_MS, true)).toBe(0);
    // Disabled fade-out stays at unity gain
    expect(calculateFadeVolume(5_000, SLEEP_TIMER_FADE_OUT_MS, false)).toBe(1);
  });

  it('formats durations and live countdowns cleanly', () => {
    expect(formatSleepDuration(15)).toBe('15 min');
    expect(formatSleepDuration(45)).toBe('45 min');
    expect(formatSleepDuration(60)).toBe('1h');
    expect(formatSleepDuration(85)).toBe('1h 25m');
    expect(formatSleepDuration(720)).toBe('12h');

    expect(formatSleepCountdown(65_000)).toBe('1:05');
    expect(formatSleepCountdown(3_661_000)).toBe('1:01:01');
    expect(formatSleepCountdown(0)).toBe('0:00');
  });
});

describe('SongInfo compactCount formatter', () => {
  it('formats raw view/like counters to human-readable suffixes', () => {
    expect(compactCount('950')).toBe('950');
    expect(compactCount('1234')).toBe('1.2K');
    expect(compactCount('12500')).toBe('12K');
    expect(compactCount('4200000')).toBe('4.2M');
    expect(compactCount('1500000000')).toBe('1.5B');
  });
});
