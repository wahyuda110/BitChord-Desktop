import { describe, expect, it } from 'vitest';
import {
  effectivePreampDb,
  EQ_FREQUENCIES,
  EQ_PRESETS,
  responseAtHz,
  useEqualizer,
} from './equalizer';

describe('Poweramp Studio 10-Band EQ', () => {
  it('exposes exactly 10 ISO studio bands from 31Hz to 16kHz', () => {
    expect(EQ_FREQUENCIES).toEqual([31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000]);
  });

  it('includes core studio and Poweramp presets with 10 bands each', () => {
    const names = EQ_PRESETS.map((p) => p.name);
    for (const required of ['Flat', 'Bass & Treble', 'Bass Extreme', 'Hi-Res Reference', 'Live Stage', 'Bass Punch', 'Vocal Clear', 'Rock', 'Electronic']) {
      expect(names).toContain(required);
    }
    for (const preset of EQ_PRESETS) {
      expect(preset.gains).toHaveLength(10);
    }
  });

  it('computes flat 0 dB curve when bypassed or Flat preset', () => {
    expect(responseAtHz(1000, [6, 6, 6, 6, 6, 6, 6, 6, 6, 6], false, 80, 80)).toBe(0);
    expect(responseAtHz(1000, [0, 0, 0, 0, 0, 0, 0, 0, 0, 0], true, 0, 0)).toBe(0);
  });

  it('matches center-band gain on peaking filter at 1 kHz and applies Bass/Treble shelves', () => {
    const gains = [0, 0, 0, 0, 0, 6, 0, 0, 0, 0];
    expect(responseAtHz(1000, gains, true)).toBeCloseTo(6, 1);

    const bassResp = responseAtHz(40, [0, 0, 0, 0, 0, 0, 0, 0, 0, 0], true, 100, 0);
    expect(bassResp).toBeGreaterThan(8);

    const trebleResp = responseAtHz(16000, [0, 0, 0, 0, 0, 0, 0, 0, 0, 0], true, 0, 100);
    expect(trebleResp).toBeGreaterThan(6);
  });

  it('attenuates effective preamp when auto-headroom is enabled and bands or bass are boosted', () => {
    const eff = effectivePreampDb({
      enabled: true,
      gains: [6, 4, 0, 0, 0, 0, 0, 0, 0, 0],
      preampDb: 0,
      autoHeadroom: true,
    });
    expect(eff).toBeCloseTo(-3, 2);

    const effBass = effectivePreampDb({
      enabled: true,
      gains: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
      preampDb: 0,
      autoHeadroom: true,
      bassBoost: 100,
    });
    expect(effBass).toBeLessThan(-3);
  });

  it('applies presets, supports Bass/Treble/StereoX, and saves/deletes custom presets', () => {
    useEqualizer.getState().applyPreset('Bass Punch');
    expect(useEqualizer.getState().preset).toBe('Bass Punch');
    expect(useEqualizer.getState().gains[0]).toBe(6);

    useEqualizer.getState().setBandGain(5, 2.5);
    useEqualizer.getState().setBassBoost(45);
    useEqualizer.getState().setTrebleBoost(30);
    useEqualizer.getState().setStereoExpand(25);
    expect(useEqualizer.getState().preset).toBe('Custom');

    useEqualizer.getState().saveCustomPreset('My IEM Curve');
    expect(useEqualizer.getState().preset).toBe('My IEM Curve');
    expect(useEqualizer.getState().customPresets.some((p) => p.name === 'My IEM Curve')).toBe(true);

    useEqualizer.getState().reset();
    expect(useEqualizer.getState().preset).toBe('Flat');
    expect(useEqualizer.getState().bassBoost).toBe(0);

    useEqualizer.getState().applyPreset('My IEM Curve');
    expect(useEqualizer.getState().gains[5]).toBe(2.5);
    expect(useEqualizer.getState().bassBoost).toBe(45);
    expect(useEqualizer.getState().stereoExpand).toBe(25);

    useEqualizer.getState().deleteCustomPreset('My IEM Curve');
    expect(useEqualizer.getState().customPresets.some((p) => p.name === 'My IEM Curve')).toBe(false);
    useEqualizer.getState().reset();
  });
});
