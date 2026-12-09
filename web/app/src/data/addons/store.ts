import { create } from 'zustand';
import { getBridge } from '@/extension/bridge';
import { identifySource, searchAddon } from './client';
import { searchJioSaavn } from './jiosaavn';
import type { AudioQualityTier, SourceConfig, SourceHealth } from './types';

export const JIOSAAVN_SOURCE_ID = 'android_jiosaavn';

const JIOSAAVN_DEFAULT_SOURCE: SourceConfig = {
  id: JIOSAAVN_SOURCE_ID,
  kind: 'jiosaavn',
  label: 'JioSaavn (320 kbps AAC)',
  baseUrl: 'https://www.jiosaavn.com/api.php',
  enabled: false,
  pickedQuality: null,
  qualityOptions: [{ value: '320', label: '320 kbps AAC' }],
  requiresLosslessOutput: false,
  bitchordAuth: false,
  version: 'Android Port',
};

const STORAGE_KEY = 'bitchord:addons';

interface PersistedAddonsState {
  sources: SourceConfig[];
  audioQuality: AudioQualityTier;
  losslessOutput: boolean;
  lengthSlackSec: number;
  useForPlayback: boolean;
}

const DEFAULTS: PersistedAddonsState = {
  sources: [],
  audioQuality: 'LOSSLESS',
  losslessOutput: true,
  lengthSlackSec: 8,
  useForPlayback: true,
};

function savePersisted(state: PersistedAddonsState): void {
  const { sources, audioQuality, losslessOutput, lengthSlackSec, useForPlayback } = state;
  try {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ sources, audioQuality, losslessOutput, lengthSlackSec, useForPlayback }),
    );
  } catch {
    // Ignore storage quota / SSR errors
  }
}

export function stripRemovedBuiltinSources(sources: unknown): { cleaned: SourceConfig[]; removedAny: boolean } {
  if (!Array.isArray(sources)) return { cleaned: [], removedAny: false };
  const cleaned: SourceConfig[] = [];
  let removedAny = false;
  for (const item of sources) {
    if (!item || typeof item !== 'object') {
      removedAny = true;
      continue;
    }
    const s = item as Omit<Partial<SourceConfig>, 'kind'> & { kind?: string };
    if (s.id === 'builtin_bitchord_hifi' || s.kind === 'builtin' || String(s.baseUrl ?? '').startsWith('builtin://')) {
      removedAny = true;
      continue;
    }
    cleaned.push(item as SourceConfig);
  }
  return { cleaned, removedAny };
}

function ensureAndroidJioSaavn(sources: SourceConfig[]): SourceConfig[] {
  if (sources.some((s) => s.kind === 'jiosaavn' || s.id === JIOSAAVN_SOURCE_ID)) return sources;
  return [...sources, JIOSAAVN_DEFAULT_SOURCE];
}

function loadPersisted(): PersistedAddonsState {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') as Partial<PersistedAddonsState>;
    const { cleaned, removedAny } = stripRemovedBuiltinSources(raw.sources);
    const withSaavn = ensureAndroidJioSaavn(cleaned);
    const hydrated: PersistedAddonsState = {
      sources: withSaavn,
      audioQuality: raw.audioQuality === 'HIGH' || raw.audioQuality === 'LOW' ? raw.audioQuality : 'LOSSLESS',
      losslessOutput: typeof raw.losslessOutput === 'boolean' ? raw.losslessOutput : true,
      lengthSlackSec:
        typeof raw.lengthSlackSec === 'number' && raw.lengthSlackSec >= 2 && raw.lengthSlackSec <= 25 ? raw.lengthSlackSec : 8,
      useForPlayback: typeof raw.useForPlayback === 'boolean' ? raw.useForPlayback : true,
    };
    if (removedAny || withSaavn.length !== cleaned.length) savePersisted(hydrated);
    return hydrated;
  } catch {
    return { ...DEFAULTS, sources: [JIOSAAVN_DEFAULT_SOURCE] };
  }
}

interface AddonsStore extends PersistedAddonsState {
  health: Record<string, SourceHealth>;
  addSource: (source: Omit<SourceConfig, 'id'>) => SourceConfig;
  updateSource: (id: string, patch: Partial<Omit<SourceConfig, 'id'>>) => void;
  removeSource: (id: string) => void;
  setEnabled: (id: string, enabled: boolean) => void;
  moveSource: (id: string, delta: -1 | 1) => void;
  setAudioQuality: (tier: AudioQualityTier) => void;
  setLosslessOutput: (on: boolean) => void;
  setLengthSlackSec: (seconds: number) => void;
  setUseForPlayback: (on: boolean) => void;
  checkHealth: (id: string) => Promise<void>;
  checkAllHealth: () => Promise<void>;
}

export const useAddons = create<AddonsStore>()((set, get) => ({
  ...loadPersisted(),
  health: {},

  addSource(input) {
    const id = `src_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
    const created: SourceConfig = { ...input, id };
    set((s) => {
      const next = { ...s, sources: [...s.sources, created] };
      savePersisted(next);
      return { sources: next.sources };
    });
    return created;
  },

  updateSource(id, patch) {
    set((s) => {
      const sources = s.sources.map((src) => (src.id === id ? { ...src, ...patch } : src));
      savePersisted({ ...s, sources });
      return { sources };
    });
  },

  removeSource(id) {
    set((s) => {
      const sources = s.sources.filter((src) => src.id !== id);
      const health = { ...s.health };
      delete health[id];
      savePersisted({ ...s, sources });
      return { sources, health };
    });
  },

  setEnabled(id, enabled) {
    get().updateSource(id, { enabled });
  },

  moveSource(id, delta) {
    set((s) => {
      const idx = s.sources.findIndex((src) => src.id === id);
      const to = idx + delta;
      if (idx < 0 || to < 0 || to >= s.sources.length) return s;
      const sources = [...s.sources];
      const [moved] = sources.splice(idx, 1);
      sources.splice(to, 0, moved!);
      savePersisted({ ...s, sources });
      return { sources };
    });
  },

  setAudioQuality(audioQuality) {
    set((s) => {
      savePersisted({ ...s, audioQuality });
      return { audioQuality };
    });
  },

  setLosslessOutput(losslessOutput) {
    set((s) => {
      savePersisted({ ...s, losslessOutput });
      return { losslessOutput };
    });
  },

  setLengthSlackSec(lengthSlackSec) {
    set((s) => {
      savePersisted({ ...s, lengthSlackSec });
      return { lengthSlackSec };
    });
  },

  setUseForPlayback(useForPlayback) {
    set((s) => {
      savePersisted({ ...s, useForPlayback });
      return { useForPlayback };
    });
  },

  async checkHealth(id) {
    const source = get().sources.find((s) => s.id === id);
    if (!source) return;
    set((s) => ({ health: { ...s.health, [id]: { state: 'checking' } } }));
    try {
      if (source.kind === 'jiosaavn') {
        const hits = await searchJioSaavn('music', 3);
        set((s) => ({
          health: {
            ...s.health,
            [id]: {
              state: 'ok',
              detail: `320 kbps AAC ready (${hits.length} sample tracks)`,
              checkedAt: Date.now(),
            },
          },
        }));
        return;
      }

      if (source.kind === 'module') {
        const bridge = getBridge();
        if (!bridge) throw new Error('Desktop bridge unavailable');
        const { modules } = await bridge.call('module.inspectIndex', { indexUrl: source.baseUrl });
        if (!modules.length) throw new Error('Index listed 0 modules');
        get().updateSource(id, { moduleCount: modules.length });
        set((s) => ({
          health: {
            ...s.health,
            [id]: {
              state: 'ok',
              detail: `${modules.length} module${modules.length === 1 ? '' : 's'} ready`,
              checkedAt: Date.now(),
            },
          },
        }));
        return;
      }

      const info = await identifySource(source.baseUrl, source.authToken);
      if (info.kind === 'addon') {
        const updatedPatch = {
          qualityOptions: info.manifest.qualityOptions,
          requiresLosslessOutput: info.manifest.requiresLosslessOutput,
          bitchordAuth: info.manifest.requiresBitChordAuth,
          version: info.manifest.version || source.version,
        };
        get().updateSource(id, updatedPatch);

        if (info.manifest.requiresBitChordAuth) {
          await searchAddon({ ...source, ...updatedPatch }, 'music', 'LOSSLESS');
        }

        set((s) => ({
          health: {
            ...s.health,
            [id]: {
              state: 'ok',
              detail: info.manifest.version ? `v${info.manifest.version} · ${info.latencyMs}ms` : `Online · ${info.latencyMs}ms`,
              checkedAt: Date.now(),
            },
          },
        }));
      }
    } catch (err) {
      set((s) => ({
        health: {
          ...s.health,
          [id]: {
            state: 'error',
            detail: err instanceof Error ? err.message : String(err),
            checkedAt: Date.now(),
          },
        },
      }));
    }
  },

  async checkAllHealth() {
    const ids = get().sources.map((s) => s.id);
    await Promise.allSettled(ids.map((id) => get().checkHealth(id)));
  },
}));

export function hasActiveAddons(): boolean {
  const { sources, useForPlayback } = useAddons.getState();
  return useForPlayback && sources.some((s) => s.enabled);
}
