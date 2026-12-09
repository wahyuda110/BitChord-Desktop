import type {
  DirectDownloadRequest,
  LocalVaultTrack,
  MornyeAddonTestResult,
  MornyeAddonView,
  MornyeDownloadJob,
  MornyeSearchTrack,
  UpstreamSyncStatus,
} from '@bitchord/shared/bridge';
import { create } from 'zustand';
import type { Track } from '@/data/music/types';
import { getBridge } from '@/extension/bridge';

export const VAULT_PREFIX = 'vault:';

export function makeVaultVideoId(vaultTrackId: string): string {
  return `${VAULT_PREFIX}${vaultTrackId}`;
}

export function isVaultVideoId(videoId: string): boolean {
  return videoId.startsWith(VAULT_PREFIX);
}

export function parseVaultTrackId(videoId: string): string | null {
  return videoId.startsWith(VAULT_PREFIX) ? videoId.slice(VAULT_PREFIX.length) : null;
}

export function vaultTrackToPlayerTrack(v: LocalVaultTrack): Track {
  const origin = typeof window !== 'undefined' ? window.location.origin : 'http://127.0.0.1:45731';
  const coverSrc = v.coverPath ? `${origin}/__bitchord_cover/${encodeURIComponent(v.id)}` : v.coverUrl;
  return {
    videoId: makeVaultVideoId(v.id),
    title: v.title,
    artists: v.artist ? [{ name: v.artist, id: null }] : [],
    album: v.album ? { name: v.album, id: null } : null,
    durationSec: v.durationSec || null,
    explicit: false,
    thumbnail: coverSrc ?? null,
    index: null,
    plays: null,
  };
}

interface MornyeStoreState {
  loaded: boolean;
  syncing: boolean;
  registryUrl: string;
  syncedAt: string | null;
  vaultDir: string;
  scanDirs: string[];
  addons: MornyeAddonView[];
  vault: LocalVaultTrack[];
  jobs: MornyeDownloadJob[];
  testResults: Record<string, MornyeAddonTestResult>;
  busyAddons: Record<string, boolean>;
  upstream: UpstreamSyncStatus | null;
  error: string | null;

  refresh: () => Promise<void>;
  syncRegistry: () => Promise<void>;
  installAddon: (idOrUrl: string) => Promise<void>;
  removeAddon: (id: string) => Promise<void>;
  setEnabled: (id: string, enabled: boolean) => Promise<void>;
  saveSettings: (id: string, settings: Record<string, string>) => Promise<void>;
  testAddon: (id: string) => Promise<MornyeAddonTestResult | null>;
  startAuth: (id: string) => Promise<{ authUrl: string | null; authenticated: boolean } | null>;
  completeAuth: (callbackOrGrant: string, id?: string) => Promise<{ ok: boolean; error?: string }>;
  searchTracks: (query: string, addonId?: string) => Promise<MornyeSearchTrack[]>;
  downloadTrack: (track: MornyeSearchTrack, quality?: string) => Promise<MornyeDownloadJob | null>;
  downloadDirect: (req: DirectDownloadRequest) => Promise<MornyeDownloadJob | null>;
  pickVaultDir: () => Promise<void>;
  openVaultDir: () => Promise<void>;
  addScanDir: () => Promise<void>;
  removeScanDir: (dir: string) => Promise<void>;
  rescanDirs: () => Promise<void>;
  importFiles: () => Promise<void>;
  deleteVaultTrack: (id: string, deleteFile?: boolean) => Promise<void>;
  refreshUpstream: (syncNow?: boolean) => Promise<void>;
  getVaultTrack: (vaultId: string) => LocalVaultTrack | null;
}

let subscribed = false;

function ensureSubscribed() {
  if (subscribed) return;
  const bridge = getBridge();
  if (!bridge) return;
  subscribed = true;
  bridge.subscribe((ev) => {
    if (ev.event === 'mornye.jobs') {
      useMornye.setState({ jobs: ev.data.jobs, vault: ev.data.vault });
    } else if (ev.event === 'mornye.state') {
      const snap = ev.data;
      useMornye.setState({
        loaded: true,
        registryUrl: snap.registryUrl,
        syncedAt: snap.syncedAt,
        vaultDir: snap.vaultDir,
        scanDirs: snap.scanDirs ?? [],
        addons: snap.addons,
        vault: snap.vault,
        jobs: snap.jobs,
      });
    }
  });
}

export const useMornye = create<MornyeStoreState>()((set, get) => ({
  loaded: false,
  syncing: false,
  registryUrl: 'https://raw.githubusercontent.com/mornyeapp/Mornye-Extension/main/registry.json',
  syncedAt: null,
  vaultDir: '',
  scanDirs: [],
  addons: [],
  vault: [],
  jobs: [],
  testResults: {},
  busyAddons: {},
  upstream: null,
  error: null,

  async refresh() {
    const bridge = getBridge();
    if (!bridge) return;
    ensureSubscribed();
    try {
      const snap = await bridge.call('mornye.state', {});
      set({
        loaded: true,
        registryUrl: snap.registryUrl,
        syncedAt: snap.syncedAt,
        vaultDir: snap.vaultDir,
        scanDirs: snap.scanDirs ?? [],
        addons: snap.addons,
        vault: snap.vault,
        jobs: snap.jobs,
        error: null,
      });
    } catch (err) {
      set({ loaded: true, error: err instanceof Error ? err.message : String(err) });
    }
  },

  async syncRegistry() {
    const bridge = getBridge();
    if (!bridge) return;
    ensureSubscribed();
    set({ syncing: true, error: null });
    try {
      const snap = await bridge.call('mornye.syncRegistry', {});
      set({
        syncing: false,
        loaded: true,
        registryUrl: snap.registryUrl,
        syncedAt: snap.syncedAt,
        vaultDir: snap.vaultDir,
        scanDirs: snap.scanDirs ?? [],
        addons: snap.addons,
        vault: snap.vault,
        jobs: snap.jobs,
      });
    } catch (err) {
      set({ syncing: false, error: err instanceof Error ? err.message : String(err) });
    }
  },

  async installAddon(idOrUrl) {
    const bridge = getBridge();
    if (!bridge) return;
    set((s) => ({ busyAddons: { ...s.busyAddons, [idOrUrl]: true }, error: null }));
    try {
      const snap = await bridge.call('mornye.install', { idOrUrl });
      set((s) => ({
        addons: snap.addons,
        busyAddons: { ...s.busyAddons, [idOrUrl]: false },
      }));
    } catch (err) {
      set((s) => ({
        busyAddons: { ...s.busyAddons, [idOrUrl]: false },
        error: err instanceof Error ? err.message : String(err),
      }));
    }
  },

  async removeAddon(id) {
    const bridge = getBridge();
    if (!bridge) return;
    set((s) => ({ busyAddons: { ...s.busyAddons, [id]: true } }));
    try {
      const snap = await bridge.call('mornye.remove', { id });
      set((s) => ({ addons: snap.addons, busyAddons: { ...s.busyAddons, [id]: false } }));
    } catch (err) {
      set((s) => ({
        busyAddons: { ...s.busyAddons, [id]: false },
        error: err instanceof Error ? err.message : String(err),
      }));
    }
  },

  async setEnabled(id, enabled) {
    const bridge = getBridge();
    if (!bridge) return;
    const snap = await bridge.call('mornye.setEnabled', { id, enabled });
    set({ addons: snap.addons });
  },

  async saveSettings(id, settings) {
    const bridge = getBridge();
    if (!bridge) return;
    const snap = await bridge.call('mornye.saveSettings', { id, settings });
    set({ addons: snap.addons });
  },

  async testAddon(id) {
    const bridge = getBridge();
    if (!bridge) return null;
    set((s) => ({ busyAddons: { ...s.busyAddons, [id]: true } }));
    try {
      const res = await bridge.call('mornye.test', { id });
      const snap = await bridge.call('mornye.state', {});
      set((s) => ({
        addons: snap.addons,
        testResults: { ...s.testResults, [id]: res },
        busyAddons: { ...s.busyAddons, [id]: false },
      }));
      return res;
    } catch (err) {
      set((s) => ({
        busyAddons: { ...s.busyAddons, [id]: false },
        error: err instanceof Error ? err.message : String(err),
      }));
      return null;
    }
  },

  async startAuth(id) {
    const bridge = getBridge();
    if (!bridge) return null;
    ensureSubscribed();
    set((s) => ({ busyAddons: { ...s.busyAddons, [id]: true }, error: null }));
    try {
      const res = await bridge.call('mornye.startAuth', { id });
      set((s) => ({
        addons: res.snapshot.addons,
        jobs: res.snapshot.jobs,
        busyAddons: { ...s.busyAddons, [id]: false },
      }));
      return { authUrl: res.authUrl, authenticated: res.authenticated };
    } catch (err) {
      set((s) => ({
        busyAddons: { ...s.busyAddons, [id]: false },
        error: err instanceof Error ? err.message : String(err),
      }));
      return null;
    }
  },

  async completeAuth(callbackOrGrant, id) {
    const bridge = getBridge();
    if (!bridge) return { ok: false, error: 'Desktop bridge tidak tersedia.' };
    ensureSubscribed();
    try {
      const res = await bridge.call('mornye.completeAuth', { id, callbackOrGrant });
      set({
        addons: res.snapshot.addons,
        jobs: res.snapshot.jobs,
        error: res.ok ? null : (res.error ?? null),
      });
      return { ok: res.ok, error: res.error };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      set({ error: msg });
      return { ok: false, error: msg };
    }
  },

  async searchTracks(query, addonId) {
    const bridge = getBridge();
    if (!bridge) return [];
    const res = await bridge.call('mornye.search', { query, addonId, limit: 14 });
    return res.tracks;
  },

  async downloadTrack(track, quality) {
    const bridge = getBridge();
    if (!bridge) return null;
    ensureSubscribed();
    const job = await bridge.call('mornye.download', { track, quality });
    set((s) => ({ jobs: [job, ...s.jobs.filter((j) => j.id !== job.id)] }));
    return job;
  },

  async downloadDirect(req) {
    const bridge = getBridge();
    if (!bridge) return null;
    ensureSubscribed();
    const job = await bridge.call('mornye.downloadDirect', req);
    set((s) => ({ jobs: [job, ...s.jobs.filter((j) => j.id !== job.id)] }));
    return job;
  },

  async pickVaultDir() {
    const bridge = getBridge();
    if (!bridge) return;
    const snap = await bridge.call('mornye.pickVaultDir', {});
    set({ vaultDir: snap.vaultDir, scanDirs: snap.scanDirs ?? [], vault: snap.vault });
  },

  async openVaultDir() {
    const bridge = getBridge();
    if (!bridge) return;
    await bridge.call('mornye.openVaultDir', {});
  },

  async addScanDir() {
    const bridge = getBridge();
    if (!bridge) return;
    set({ syncing: true });
    try {
      const snap = await bridge.call('mornye.addScanDir', {});
      set({ scanDirs: snap.scanDirs ?? [], vault: snap.vault, syncing: false });
    } catch (err) {
      set({ syncing: false, error: err instanceof Error ? err.message : String(err) });
    }
  },

  async removeScanDir(dir) {
    const bridge = getBridge();
    if (!bridge) return;
    const snap = await bridge.call('mornye.removeScanDir', { dir });
    set({ scanDirs: snap.scanDirs ?? [], vault: snap.vault });
  },

  async rescanDirs() {
    const bridge = getBridge();
    if (!bridge) return;
    set({ syncing: true });
    try {
      const snap = await bridge.call('mornye.rescanDirs', {});
      set({ scanDirs: snap.scanDirs ?? [], vault: snap.vault, syncing: false });
    } catch (err) {
      set({ syncing: false, error: err instanceof Error ? err.message : String(err) });
    }
  },

  async importFiles() {
    const bridge = getBridge();
    if (!bridge) return;
    const snap = await bridge.call('mornye.importFiles', {});
    set({ vault: snap.vault });
  },

  async deleteVaultTrack(id, deleteFile = false) {
    const bridge = getBridge();
    if (!bridge) return;
    const snap = await bridge.call('mornye.deleteVaultTrack', { id, deleteFile });
    set({ vault: snap.vault });
  },

  async refreshUpstream(syncNow = false) {
    const bridge = getBridge();
    if (!bridge) return;
    set({ syncing: syncNow });
    try {
      const upstream = await bridge.call(syncNow ? 'upstream.sync' : 'upstream.status', {});
      set({ upstream, syncing: false });
      if (syncNow) await get().refresh();
    } catch (err) {
      set({ syncing: false, error: err instanceof Error ? err.message : String(err) });
    }
  },

  getVaultTrack(vaultId) {
    return get().vault.find((t) => t.id === vaultId) ?? null;
  },
}));
