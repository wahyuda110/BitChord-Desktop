import { create } from 'zustand';

/** 10 ISO studio frequency bands (31 Hz – 16 kHz). */
export const EQ_FREQUENCIES = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000] as const;
export const EQ_LABELS = ['31', '62', '125', '250', '500', '1k', '2k', '4k', '8k', '16k'] as const;
export const EQ_MIN_DB = -12;
export const EQ_MAX_DB = 12;

export const BASS_SHELF_HZ = 85;
export const BASS_MAX_DB = 12;
export const TREBLE_SHELF_HZ = 10000;
export const TREBLE_MAX_DB = 10;

export interface EqPreset {
  name: string;
  description: string;
  gains: readonly number[];
  preampDb: number;
  bassBoost?: number;
  trebleBoost?: number;
  stereoExpand?: number;
  custom?: boolean;
}

/** Poweramp-inspired & audiophile preset bank. */
export const EQ_PRESETS: readonly EqPreset[] = [
  {
    name: 'Flat',
    description: 'Uncolored studio reference bypass',
    gains: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    preampDb: 0,
    bassBoost: 0,
    trebleBoost: 0,
    stereoExpand: 0,
  },
  {
    name: 'Bass & Treble',
    description: 'Poweramp signature V-shape punch & sparkle',
    gains: [5.5, 4.5, 2.5, 0.5, -1.0, -0.5, 1.5, 3.0, 4.5, 5.0],
    preampDb: -3.0,
    bassBoost: 30,
    trebleBoost: 25,
    stereoExpand: 15,
  },
  {
    name: 'Bass Extreme',
    description: 'Deep sub-bass slam with controlled midrange',
    gains: [8.0, 7.0, 4.5, 1.5, -1.0, -0.5, 0.0, 0.5, 1.0, 1.0],
    preampDb: -4.5,
    bassBoost: 55,
    trebleBoost: 0,
    stereoExpand: 10,
  },
  {
    name: 'Hi-Res Reference',
    description: 'Sub-bass extension with airy 16kHz studio sparkle',
    gains: [2.0, 1.5, 0.5, 0.0, -0.5, 0.0, 1.0, 1.5, 2.0, 2.5],
    preampDb: -1.5,
    bassBoost: 10,
    trebleBoost: 10,
    stereoExpand: 10,
  },
  {
    name: 'Live Stage',
    description: 'Open soundstage presence and dynamic warmth',
    gains: [3.5, 3.0, 1.0, -1.0, -1.5, 0.5, 2.0, 3.0, 3.5, 3.0],
    preampDb: -2.0,
    bassBoost: 15,
    trebleBoost: 15,
    stereoExpand: 35,
  },
  {
    name: 'Bass Punch',
    description: 'Tight sub & mid-bass impact with clean mids',
    gains: [6.0, 5.0, 3.0, 0.5, -1.0, 0.0, 0.5, 1.0, 1.0, 0.5],
    preampDb: -3.5,
    bassBoost: 35,
    trebleBoost: 0,
    stereoExpand: 0,
  },
  {
    name: 'Vocal Clear',
    description: 'Forward vocal articulation with low-rumble trim',
    gains: [-2.5, -2.0, -1.0, 0.5, 2.5, 3.5, 3.5, 2.0, 0.5, 0.0],
    preampDb: -2.0,
    bassBoost: 0,
    trebleBoost: 15,
    stereoExpand: 10,
  },
  {
    name: 'Treble Clear',
    description: 'Crisp upper harmonics and cymbal shimmer',
    gains: [0.0, 0.0, 0.0, 0.0, 0.5, 1.0, 2.5, 4.0, 5.0, 5.5],
    preampDb: -2.5,
    bassBoost: 0,
    trebleBoost: 35,
    stereoExpand: 15,
  },
  {
    name: 'Rock',
    description: 'Driving low-end guitars with bite and attack',
    gains: [4.5, 3.5, 2.0, 0.0, -1.5, -0.5, 1.5, 3.0, 3.5, 3.0],
    preampDb: -2.5,
    bassBoost: 20,
    trebleBoost: 20,
    stereoExpand: 20,
  },
  {
    name: 'Electronic',
    description: 'Sub-heavy club punch with wide stereo synths',
    gains: [6.0, 5.0, 2.0, -0.5, -1.5, 0.5, 2.0, 3.5, 4.5, 4.0],
    preampDb: -3.5,
    bassBoost: 35,
    trebleBoost: 20,
    stereoExpand: 35,
  },
  {
    name: 'Hip-Hop',
    description: 'Heavy 808 rumble with crisp hi-hats and vocals',
    gains: [6.5, 5.5, 2.5, 0.5, -1.0, 0.0, 1.0, 2.0, 2.5, 2.0],
    preampDb: -3.5,
    bassBoost: 40,
    trebleBoost: 10,
    stereoExpand: 15,
  },
  {
    name: 'Acoustic',
    description: 'Warm body with intimate string detail',
    gains: [2.5, 2.0, 1.0, 0.5, 1.0, 1.5, 2.0, 2.5, 2.0, 1.5],
    preampDb: -1.5,
    bassBoost: 10,
    trebleBoost: 10,
    stereoExpand: 20,
  },
  {
    name: 'Jazz',
    description: 'Smooth upright bass and silky brass presence',
    gains: [3.0, 2.0, 1.0, 1.5, 0.5, 0.5, 1.5, 2.0, 2.5, 2.0],
    preampDb: -1.5,
    bassBoost: 10,
    trebleBoost: 10,
    stereoExpand: 25,
  },
  {
    name: 'Classical',
    description: 'Natural orchestral depth and hall ambience',
    gains: [3.0, 2.5, 1.0, 0.0, 0.0, 0.0, 0.5, 2.0, 3.0, 3.5],
    preampDb: -2.0,
    bassBoost: 10,
    trebleBoost: 15,
    stereoExpand: 30,
  },
  {
    name: 'Loudness',
    description: 'Fletcher-Munson contour for low-volume listening',
    gains: [6.0, 4.5, 2.0, 0.0, -1.5, -1.5, 0.0, 2.0, 4.5, 5.5],
    preampDb: -3.0,
    bassBoost: 25,
    trebleBoost: 20,
    stereoExpand: 10,
  },
  {
    name: 'Late Night',
    description: 'Softened highs and balanced warmth for quiet rooms',
    gains: [2.5, 1.5, 0.5, 1.0, 1.5, 1.0, 0.0, -1.5, -2.5, -3.5],
    preampDb: -1.0,
    bassBoost: 10,
    trebleBoost: 0,
    stereoExpand: 0,
  },
] as const;

export interface EqualizerState {
  enabled: boolean;
  preset: string;
  gains: number[];
  preampDb: number;
  bassBoost: number;
  trebleBoost: number;
  stereoExpand: number;
  limiterEnabled: boolean;
  autoHeadroom: boolean;
  customPresets: EqPreset[];

  setEnabled: (on: boolean) => void;
  setBandGain: (index: number, db: number) => void;
  setBandGains: (gains: number[]) => void;
  setPreampDb: (db: number) => void;
  setBassBoost: (pct: number) => void;
  setTrebleBoost: (pct: number) => void;
  setStereoExpand: (pct: number) => void;
  setLimiterEnabled: (on: boolean) => void;
  setAutoHeadroom: (on: boolean) => void;
  applyPreset: (name: string) => void;
  saveCustomPreset: (name: string) => void;
  deleteCustomPreset: (name: string) => void;
  reset: () => void;
}

const STORAGE_KEY = 'morbit:eq';

interface PersistedEq {
  enabled: boolean;
  preset: string;
  gains: number[];
  preampDb: number;
  bassBoost: number;
  trebleBoost: number;
  stereoExpand: number;
  limiterEnabled: boolean;
  autoHeadroom: boolean;
  customPresets: EqPreset[];
}

const DEFAULT_EQ: PersistedEq = {
  enabled: true,
  preset: 'Flat',
  gains: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  preampDb: 0,
  bassBoost: 0,
  trebleBoost: 0,
  stereoExpand: 0,
  limiterEnabled: true,
  autoHeadroom: true,
  customPresets: [],
};

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function loadEq(): PersistedEq {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') as Partial<PersistedEq>;
    const gains =
      Array.isArray(raw.gains) && raw.gains.length === 10
        ? raw.gains.map((n) => (typeof n === 'number' && Number.isFinite(n) ? clamp(n, EQ_MIN_DB, EQ_MAX_DB) : 0))
        : [...DEFAULT_EQ.gains];
    const customPresets = Array.isArray(raw.customPresets)
      ? raw.customPresets
          .filter(
            (p): p is EqPreset =>
              Boolean(p && typeof p.name === 'string' && Array.isArray(p.gains) && p.gains.length === 10),
          )
          .map((p) => ({
            ...p,
            custom: true,
            gains: p.gains.map((g) => clamp(Number(g) || 0, EQ_MIN_DB, EQ_MAX_DB)),
            preampDb: clamp(Number(p.preampDb) || 0, EQ_MIN_DB, EQ_MAX_DB),
            bassBoost: clamp(Number(p.bassBoost) || 0, 0, 100),
            trebleBoost: clamp(Number(p.trebleBoost) || 0, 0, 100),
            stereoExpand: clamp(Number(p.stereoExpand) || 0, 0, 100),
          }))
      : [];

    return {
      enabled: typeof raw.enabled === 'boolean' ? raw.enabled : DEFAULT_EQ.enabled,
      preset: typeof raw.preset === 'string' && raw.preset ? raw.preset : DEFAULT_EQ.preset,
      gains,
      preampDb:
        typeof raw.preampDb === 'number' && Number.isFinite(raw.preampDb)
          ? clamp(raw.preampDb, EQ_MIN_DB, EQ_MAX_DB)
          : DEFAULT_EQ.preampDb,
      bassBoost: typeof raw.bassBoost === 'number' && Number.isFinite(raw.bassBoost) ? clamp(raw.bassBoost, 0, 100) : 0,
      trebleBoost: typeof raw.trebleBoost === 'number' && Number.isFinite(raw.trebleBoost) ? clamp(raw.trebleBoost, 0, 100) : 0,
      stereoExpand:
        typeof raw.stereoExpand === 'number' && Number.isFinite(raw.stereoExpand) ? clamp(raw.stereoExpand, 0, 100) : 0,
      limiterEnabled: typeof raw.limiterEnabled === 'boolean' ? raw.limiterEnabled : true,
      autoHeadroom: typeof raw.autoHeadroom === 'boolean' ? raw.autoHeadroom : true,
      customPresets,
    };
  } catch {
    return { ...DEFAULT_EQ, gains: [...DEFAULT_EQ.gains], customPresets: [] };
  }
}

function saveEq(s: PersistedEq): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        enabled: s.enabled,
        preset: s.preset,
        gains: s.gains,
        preampDb: s.preampDb,
        bassBoost: s.bassBoost,
        trebleBoost: s.trebleBoost,
        stereoExpand: s.stereoExpand,
        limiterEnabled: s.limiterEnabled,
        autoHeadroom: s.autoHeadroom,
        customPresets: s.customPresets,
      }),
    );
  } catch {
    // Ignore storage quota / private-mode restrictions.
  }
}

export function bassBoostDb(pct: number): number {
  return (clamp(pct, 0, 100) / 100) * BASS_MAX_DB;
}

export function trebleBoostDb(pct: number): number {
  return (clamp(pct, 0, 100) / 100) * TREBLE_MAX_DB;
}

/** Computes effective preamp gain in dB (auto-headroom covers both 10 bands and Bass/Treble shelves). */
export function effectivePreampDb(
  state: Pick<PersistedEq, 'enabled' | 'gains' | 'preampDb' | 'autoHeadroom'> & {
    bassBoost?: number;
    trebleBoost?: number;
  },
): number {
  if (!state.enabled) return 0;
  const maxBand = Math.max(0, ...state.gains);
  const bassDb = bassBoostDb(state.bassBoost ?? 0);
  const trebleDb = trebleBoostDb(state.trebleBoost ?? 0);
  const peakBoost = state.autoHeadroom ? Math.max(maxBand, bassDb * 0.75, trebleDb * 0.75) : 0;
  return clamp(state.preampDb - peakBoost * 0.5, -18, 12);
}

export function dbToGain(db: number): number {
  return 10 ** (db / 20);
}

function shelfResponseDb(hz: number, fc: number, gainDb: number, q: number, isLow: boolean): number {
  if (Math.abs(gainDb) < 0.01) return 0;
  const tenOverLn10 = 10 / Math.LN10;
  const a = 10 ** (gainDb / 40);
  const a2 = a * a;
  const w = hz / fc;
  const w2 = w * w;
  const invQ2 = 1 / (q * q);
  const damping = a * w2 * invQ2;
  const dLow = a - w2;
  const dHigh = 1 - a * w2;
  const low = dLow * dLow + damping;
  const high = dHigh * dHigh + damping;
  const ratio = isLow ? low / high : high / low;
  return tenOverLn10 * Math.log(a2 * ratio);
}

/**
 * Combined magnitude response (dB) at [hz] across all 10 EQ bands plus Poweramp Bass & Treble tone shelves.
 */
export function responseAtHz(
  hz: number,
  gains: readonly number[],
  enabled: boolean,
  bassBoost = 0,
  trebleBoost = 0,
): number {
  if (!enabled) return 0;
  let totalDb = 0;
  const tenOverLn10 = 10 / Math.LN10;
  for (let i = 0; i < EQ_FREQUENCIES.length; i++) {
    const gain = gains[i] ?? 0;
    if (Math.abs(gain) < 0.01) continue;
    const fc = EQ_FREQUENCIES[i]!;
    const isLow = i === 0;
    const isHigh = i === EQ_FREQUENCIES.length - 1;
    if (isLow || isHigh) {
      totalDb += shelfResponseDb(hz, fc, gain, 0.707, isLow);
    } else {
      const q = 1.414;
      const a = 10 ** (gain / 40);
      const a2 = a * a;
      const w = hz / fc;
      const w2 = w * w;
      const invQ2 = 1 / (q * q);
      const diff = 1 - w2;
      const pass = diff * diff;
      const term = w2 * invQ2;
      totalDb += tenOverLn10 * Math.log((pass + a2 * term) / (pass + term / a2));
    }
  }
  totalDb += shelfResponseDb(hz, BASS_SHELF_HZ, bassBoostDb(bassBoost), 0.75, true);
  totalDb += shelfResponseDb(hz, TREBLE_SHELF_HZ, trebleBoostDb(trebleBoost), 0.75, false);
  return totalDb;
}

export const useEqualizer = create<EqualizerState>()((set, get) => ({
  ...loadEq(),

  setEnabled(enabled) {
    set((s) => {
      const next = { ...s, enabled };
      saveEq(next);
      activeChain?.apply(next);
      return { enabled };
    });
  },

  setBandGain(index, db) {
    if (index < 0 || index >= 10) return;
    const val = clamp(Math.round(db * 2) / 2, EQ_MIN_DB, EQ_MAX_DB);
    set((s) => {
      const gains = [...s.gains];
      gains[index] = val;
      const next = { ...s, gains, preset: 'Custom' };
      saveEq(next);
      activeChain?.apply(next);
      return { gains, preset: 'Custom' };
    });
  },

  setBandGains(nextGains) {
    if (nextGains.length !== 10) return;
    const gains = nextGains.map((g) => clamp(Math.round(g * 2) / 2, EQ_MIN_DB, EQ_MAX_DB));
    set((s) => {
      const next = { ...s, gains, preset: 'Custom' };
      saveEq(next);
      activeChain?.apply(next);
      return { gains, preset: 'Custom' };
    });
  },

  setPreampDb(db) {
    const preampDb = clamp(Math.round(db * 2) / 2, EQ_MIN_DB, EQ_MAX_DB);
    set((s) => {
      const next = { ...s, preampDb };
      saveEq(next);
      activeChain?.apply(next);
      return { preampDb };
    });
  },

  setBassBoost(pct) {
    const bassBoost = Math.round(clamp(pct, 0, 100));
    set((s) => {
      const next = { ...s, bassBoost };
      saveEq(next);
      activeChain?.apply(next);
      return { bassBoost };
    });
  },

  setTrebleBoost(pct) {
    const trebleBoost = Math.round(clamp(pct, 0, 100));
    set((s) => {
      const next = { ...s, trebleBoost };
      saveEq(next);
      activeChain?.apply(next);
      return { trebleBoost };
    });
  },

  setStereoExpand(pct) {
    const stereoExpand = Math.round(clamp(pct, 0, 100));
    set((s) => {
      const next = { ...s, stereoExpand };
      saveEq(next);
      activeChain?.apply(next);
      return { stereoExpand };
    });
  },

  setLimiterEnabled(limiterEnabled) {
    set((s) => {
      const next = { ...s, limiterEnabled };
      saveEq(next);
      activeChain?.apply(next);
      return { limiterEnabled };
    });
  },

  setAutoHeadroom(autoHeadroom) {
    set((s) => {
      const next = { ...s, autoHeadroom };
      saveEq(next);
      activeChain?.apply(next);
      return { autoHeadroom };
    });
  },

  applyPreset(name) {
    const all = [...EQ_PRESETS, ...get().customPresets];
    const found = all.find((p) => p.name === name);
    if (!found) return;
    const gains = [...found.gains];
    const bassBoost = found.bassBoost ?? 0;
    const trebleBoost = found.trebleBoost ?? 0;
    const stereoExpand = found.stereoExpand ?? 0;
    const next: PersistedEq = {
      ...get(),
      preset: found.name,
      gains,
      preampDb: found.preampDb,
      bassBoost,
      trebleBoost,
      stereoExpand,
      enabled: true,
    };
    saveEq(next);
    activeChain?.apply(next);
    set({
      preset: found.name,
      gains,
      preampDb: found.preampDb,
      bassBoost,
      trebleBoost,
      stereoExpand,
      enabled: true,
    });
  },

  saveCustomPreset(rawName) {
    const name = rawName.trim().slice(0, 32);
    if (!name) return;
    if (EQ_PRESETS.some((p) => p.name.toLowerCase() === name.toLowerCase())) return;
    set((s) => {
      const entry: EqPreset = {
        name,
        description: 'Custom user preset',
        gains: [...s.gains],
        preampDb: s.preampDb,
        bassBoost: s.bassBoost,
        trebleBoost: s.trebleBoost,
        stereoExpand: s.stereoExpand,
        custom: true,
      };
      const customPresets = [...s.customPresets.filter((p) => p.name.toLowerCase() !== name.toLowerCase()), entry];
      const next = { ...s, customPresets, preset: name };
      saveEq(next);
      return { customPresets, preset: name };
    });
  },

  deleteCustomPreset(name) {
    set((s) => {
      const customPresets = s.customPresets.filter((p) => p.name !== name);
      const preset = s.preset === name ? 'Custom' : s.preset;
      const next = { ...s, customPresets, preset };
      saveEq(next);
      return { customPresets, preset };
    });
  },

  reset() {
    get().applyPreset('Flat');
  },
}));

/**
 * Unified Web Audio DSP Bus:
 * input -> preamp -> 10x BiquadFilter -> Bass Shelf (85Hz) -> Treble Shelf (10kHz) -> StereoX M/S Matrix -> Anti-Clipping Limiter -> Analyser -> destination.
 */
export interface StudioDspChain {
  ctx: AudioContext;
  input: GainNode;
  analyser: AnalyserNode;
  apply: (state: PersistedEq) => void;
}

let activeChain: StudioDspChain | null = null;

export function createStudioDspChain(ctx: AudioContext): StudioDspChain {
  const input = new GainNode(ctx, { gain: 1 });
  const preamp = new GainNode(ctx, { gain: 1 });
  const filters: BiquadFilterNode[] = EQ_FREQUENCIES.map((freq, idx) => {
    const f = ctx.createBiquadFilter();
    f.frequency.value = freq;
    if (idx === 0) {
      f.type = 'lowshelf';
      f.Q.value = 0.707;
    } else if (idx === EQ_FREQUENCIES.length - 1) {
      f.type = 'highshelf';
      f.Q.value = 0.707;
    } else {
      f.type = 'peaking';
      f.Q.value = 1.414;
    }
    f.gain.value = 0;
    return f;
  });

  // Dedicated Poweramp Bass & Treble Tone Shelves
  const bassShelf = ctx.createBiquadFilter();
  bassShelf.type = 'lowshelf';
  bassShelf.frequency.value = BASS_SHELF_HZ;
  bassShelf.Q.value = 0.75;
  bassShelf.gain.value = 0;

  const trebleShelf = ctx.createBiquadFilter();
  trebleShelf.type = 'highshelf';
  trebleShelf.frequency.value = TREBLE_SHELF_HZ;
  trebleShelf.Q.value = 0.75;
  trebleShelf.gain.value = 0;

  // Phase-coherent Mid/Side StereoX widening matrix: L' = 0.5(1+w)L + 0.5(1-w)R, R' = 0.5(1-w)L + 0.5(1+w)R
  const splitter = ctx.createChannelSplitter(2);
  const merger = ctx.createChannelMerger(2);
  const gLL = new GainNode(ctx, { gain: 1 });
  const gRR = new GainNode(ctx, { gain: 1 });
  const gLR = new GainNode(ctx, { gain: 0 });
  const gRL = new GainNode(ctx, { gain: 0 });

  // Anti-clipping brickwall limiter (-1.0 dBFS threshold, 20:1 ratio, 1ms attack)
  const limiter = ctx.createDynamicsCompressor();
  limiter.threshold.value = -1.0;
  limiter.knee.value = 0;
  limiter.ratio.value = 20;
  limiter.attack.value = 0.001;
  limiter.release.value = 0.08;

  const analyser = ctx.createAnalyser();
  analyser.fftSize = 256;
  analyser.smoothingTimeConstant = 0.82;

  input.connect(preamp);
  let node: AudioNode = preamp;
  for (const f of filters) {
    node.connect(f);
    node = f;
  }
  node.connect(bassShelf);
  bassShelf.connect(trebleShelf);
  trebleShelf.connect(splitter);

  splitter.connect(gLL, 0);
  splitter.connect(gLR, 0);
  splitter.connect(gRL, 1);
  splitter.connect(gRR, 1);
  gLL.connect(merger, 0, 0);
  gRL.connect(merger, 0, 0);
  gLR.connect(merger, 0, 1);
  gRR.connect(merger, 0, 1);

  const eqTail: AudioNode = merger;
  let limiterWired = true;
  eqTail.connect(limiter);
  limiter.connect(analyser);
  analyser.connect(ctx.destination);

  const apply = (state: PersistedEq) => {
    const now = ctx.currentTime;
    const preGain = dbToGain(effectivePreampDb(state));
    preamp.gain.setTargetAtTime(preGain, now, 0.018);

    for (let i = 0; i < filters.length; i++) {
      const targetGain = state.enabled ? (state.gains[i] ?? 0) : 0;
      filters[i]!.gain.setTargetAtTime(targetGain, now, 0.018);
    }

    bassShelf.gain.setTargetAtTime(state.enabled ? bassBoostDb(state.bassBoost) : 0, now, 0.018);
    trebleShelf.gain.setTargetAtTime(state.enabled ? trebleBoostDb(state.trebleBoost) : 0, now, 0.018);

    const w = state.enabled ? 1 + (clamp(state.stereoExpand, 0, 100) / 100) * 0.65 : 1;
    const same = 0.5 * (1 + w);
    const cross = 0.5 * (1 - w);
    gLL.gain.setTargetAtTime(same, now, 0.02);
    gRR.gain.setTargetAtTime(same, now, 0.02);
    gLR.gain.setTargetAtTime(cross, now, 0.02);
    gRL.gain.setTargetAtTime(cross, now, 0.02);

    if (state.limiterEnabled !== limiterWired) {
      eqTail.disconnect();
      if (state.limiterEnabled) {
        eqTail.connect(limiter);
      } else {
        eqTail.connect(analyser);
      }
      limiterWired = state.limiterEnabled;
    }
  };

  const chain: StudioDspChain = { ctx, input, analyser, apply };
  activeChain = chain;
  apply(useEqualizer.getState());
  return chain;
}

export function getActiveDspChain(): StudioDspChain | null {
  return activeChain;
}

export interface AudioOutputDiagnostics {
  contextSampleRateHz: number | null;
  baseLatencyMs: number | null;
  outputLatencyMs: number | null;
  state: AudioContextState | 'idle';
}

export function getAudioOutputDiagnostics(): AudioOutputDiagnostics {
  const ctx = activeChain?.ctx;
  if (!ctx) {
    return { contextSampleRateHz: null, baseLatencyMs: null, outputLatencyMs: null, state: 'idle' };
  }
  const outputLatency = (ctx as AudioContext & { outputLatency?: number }).outputLatency;
  return {
    contextSampleRateHz: ctx.sampleRate || null,
    baseLatencyMs: Number.isFinite(ctx.baseLatency) ? Math.round(ctx.baseLatency * 10000) / 10 : null,
    outputLatencyMs: typeof outputLatency === 'number' && Number.isFinite(outputLatency) ? Math.round(outputLatency * 10000) / 10 : null,
    state: ctx.state,
  };
}
