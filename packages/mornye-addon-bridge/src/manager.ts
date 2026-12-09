import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { probeAudioBuffer } from './audioProbe';
import { readAudioTagsBuffer } from './tagReader';
import {
  MORNYE_REGISTRY_URL,
  type DirectDownloadRequest,
  type LocalVaultTrack,
  type MornyeAddonTestResult,
  type MornyeAddonView,
  type MornyeDownloadJob,
  type MornyeManifest,
  type MornyeRegistryDocument,
  type MornyeRegistryEntry,
  type MornyeSearchTrack,
  type MornyeStateSnapshot,
} from './types';
import { SignedSessionManager } from './signedSession';
import { createMornyeAddonSession, type MornyeAddonSession, type MornyeHostServices } from './workerRuntime';
import { sha256Hex, unpackSflxArchive } from './zip';

interface InstalledRecord {
  id: string;
  version: string;
  enabled: boolean;
  downloadUrl: string;
  sha256: string;
  manifest: MornyeManifest;
  settings: Record<string, string>;
  lastError: string | null;
}

interface PersistedConfig {
  vaultDir: string;
  scanDirs: string[];
  syncedAt: string | null;
  registry: MornyeRegistryEntry[];
  installed: Record<string, InstalledRecord>;
}

const AUDIO_EXTS = new Set(['.flac', '.wav', '.m4a', '.alac', '.mp3', '.opus', '.ogg', '.webm', '.aac']);

function sanitizeFilePart(s: string): string {
  return s.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/\s+/g, ' ').trim().slice(0, 80) || 'Track';
}

function readAudioHead(filePath: string, maxBytes = 65536): { head: Buffer; size: number } {
  const stat = fs.statSync(filePath);
  const fd = fs.openSync(filePath, 'r');
  const head = Buffer.alloc(Math.min(stat.size, maxBytes));
  fs.readSync(fd, head, 0, head.length, 0);
  fs.closeSync(fd);
  return { head, size: stat.size };
}

function walkAudioFiles(rootDir: string, maxDepth = 6): string[] {
  const found: string[] = [];
  const walk = (dir: string, depth: number) => {
    if (depth > maxDepth || !fs.existsSync(dir)) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      if (ent.name.startsWith('.') || ent.name === 'node_modules' || ent.name === '$RECYCLE.BIN') continue;
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        walk(full, depth + 1);
      } else if (ent.isFile()) {
        const ext = path.extname(ent.name).toLowerCase();
        if (AUDIO_EXTS.has(ext)) found.push(full);
      }
    }
  };
  walk(rootDir, 0);
  return found;
}

export interface MornyeManagerOptions {
  dataDir: string;
  defaultVaultDir: string;
  snapshotRegistryPath?: string;
  services: MornyeHostServices;
  onJobsChanged?: (jobs: MornyeDownloadJob[], vault: LocalVaultTrack[]) => void;
  onStateChanged?: (snapshot: MornyeStateSnapshot) => void;
}

export class MornyeBridgeManager {
  private readonly dataDir: string;
  private readonly extRoot: string;
  private readonly stagingDir: string;
  private readonly storageDir: string;
  private readonly coverCacheDir: string;
  private readonly configPath: string;
  private readonly services: MornyeHostServices;
  private readonly onJobsChanged?: (jobs: MornyeDownloadJob[], vault: LocalVaultTrack[]) => void;
  private readonly onStateChanged?: (snapshot: MornyeStateSnapshot) => void;
  private readonly signedSessions: SignedSessionManager;

  private config: PersistedConfig;
  private vault: LocalVaultTrack[] = [];
  private jobs: MornyeDownloadJob[] = [];
  private sessions = new Map<string, MornyeAddonSession>();

  constructor(opts: MornyeManagerOptions) {
    this.dataDir = opts.dataDir;
    this.extRoot = path.join(opts.dataDir, 'extensions');
    this.stagingDir = path.join(opts.dataDir, 'staging');
    this.storageDir = path.join(opts.dataDir, 'storage');
    this.coverCacheDir = path.join(opts.dataDir, 'covers');
    this.configPath = path.join(opts.dataDir, 'mornye-bridge.json');
    this.services = opts.services;
    this.onJobsChanged = opts.onJobsChanged;
    this.onStateChanged = opts.onStateChanged;

    fs.mkdirSync(this.extRoot, { recursive: true });
    fs.mkdirSync(this.stagingDir, { recursive: true });
    fs.mkdirSync(this.storageDir, { recursive: true });
    fs.mkdirSync(this.coverCacheDir, { recursive: true });

    this.config = this.loadConfig(opts.defaultVaultDir, opts.snapshotRegistryPath);
    fs.mkdirSync(this.config.vaultDir, { recursive: true });
    this.vault = this.loadVaultIndex();
    this.signedSessions = new SignedSessionManager(this.dataDir, this.services.fetchHttp, () => {
      this.onStateChanged?.(this.getState());
    });
    for (const rec of Object.values(this.config.installed)) {
      this.signedSessions.registerAddon(rec.id, rec.manifest);
    }
  }

  private loadConfig(defaultVaultDir: string, snapshotPath?: string): PersistedConfig {
    let initialRegistry: MornyeRegistryEntry[] = [];
    if (snapshotPath && fs.existsSync(snapshotPath)) {
      try {
        const snap = JSON.parse(fs.readFileSync(snapshotPath, 'utf8')) as MornyeRegistryDocument;
        if (Array.isArray(snap.extensions)) initialRegistry = snap.extensions;
      } catch {
        // Ignore corrupt snapshot
      }
    }
    try {
      const raw = JSON.parse(fs.readFileSync(this.configPath, 'utf8')) as Partial<PersistedConfig>;
      return {
        vaultDir: typeof raw.vaultDir === 'string' && raw.vaultDir ? raw.vaultDir : defaultVaultDir,
        scanDirs: Array.isArray(raw.scanDirs) ? raw.scanDirs.filter((d): d is string => typeof d === 'string' && d.length > 0) : [],
        syncedAt: typeof raw.syncedAt === 'string' ? raw.syncedAt : null,
        registry: Array.isArray(raw.registry) && raw.registry.length > 0 ? raw.registry : initialRegistry,
        installed: raw.installed && typeof raw.installed === 'object' ? raw.installed : {},
      };
    } catch {
      return {
        vaultDir: defaultVaultDir,
        scanDirs: [],
        syncedAt: null,
        registry: initialRegistry,
        installed: {},
      };
    }
  }

  private saveConfig(): void {
    fs.mkdirSync(this.dataDir, { recursive: true });
    fs.writeFileSync(this.configPath, JSON.stringify(this.config, null, 2), 'utf8');
  }

  private vaultIndexPath(): string {
    return path.join(this.dataDir, 'offline-music-index.json');
  }

  private loadVaultIndex(): LocalVaultTrack[] {
    const candidates = [this.vaultIndexPath(), path.join(this.config.vaultDir, 'morbit-vault.json')];
    for (const p of candidates) {
      if (!fs.existsSync(p)) continue;
      try {
        const raw = JSON.parse(fs.readFileSync(p, 'utf8')) as unknown;
        if (Array.isArray(raw)) {
          return (raw as LocalVaultTrack[]).filter((t) => t && typeof t.filePath === 'string' && fs.existsSync(t.filePath));
        }
      } catch {
        // Try next candidate
      }
    }
    return [];
  }

  private saveVaultIndex(): void {
    fs.mkdirSync(this.dataDir, { recursive: true });
    fs.writeFileSync(this.vaultIndexPath(), JSON.stringify(this.vault, null, 2), 'utf8');
  }

  private emitJobs(): void {
    this.onJobsChanged?.([...this.jobs], [...this.vault]);
  }

  getVaultDir(): string {
    return this.config.vaultDir;
  }

  setVaultDir(nextDir: string): MornyeStateSnapshot {
    fs.mkdirSync(nextDir, { recursive: true });
    this.config.vaultDir = nextDir;
    this.saveConfig();
    return this.rescanAllDirs();
  }

  addScanDir(dirPath: string): MornyeStateSnapshot {
    const normalized = path.resolve(dirPath);
    if (!fs.existsSync(normalized)) return this.getState();
    const already = this.config.scanDirs.some((d) => path.resolve(d).toLowerCase() === normalized.toLowerCase());
    if (!already && path.resolve(this.config.vaultDir).toLowerCase() !== normalized.toLowerCase()) {
      this.config.scanDirs = [...this.config.scanDirs, normalized];
      this.saveConfig();
    }
    return this.rescanAllDirs();
  }

  removeScanDir(dirPath: string): MornyeStateSnapshot {
    const target = path.resolve(dirPath).toLowerCase();
    this.config.scanDirs = this.config.scanDirs.filter((d) => path.resolve(d).toLowerCase() !== target);
    this.saveConfig();
    this.vault = this.vault.filter((t) => {
      if (t.origin === 'download') return fs.existsSync(t.filePath);
      const norm = path.resolve(t.filePath).toLowerCase();
      return !norm.startsWith(target + path.sep) && norm !== target;
    });
    this.saveVaultIndex();
    this.emitJobs();
    return this.getState();
  }

  /** Recursively scans download folder + all user-configured music folders and reads audio tags + headers. */
  rescanAllDirs(): MornyeStateSnapshot {
    const existingByPath = new Map<string, LocalVaultTrack>();
    for (const t of this.vault) {
      if (fs.existsSync(t.filePath)) {
        existingByPath.set(path.resolve(t.filePath).toLowerCase(), t);
      }
    }

    const roots = [
      { dir: this.config.vaultDir, isVault: true },
      ...this.config.scanDirs.map((d) => ({ dir: d, isVault: false })),
    ];

    const seen = new Set<string>();
    const nextVault: LocalVaultTrack[] = [];

    for (const { dir, isVault } of roots) {
      if (!fs.existsSync(dir)) continue;
      const folderLabel = path.basename(dir) || dir;
      for (const filePath of walkAudioFiles(dir)) {
        const key = path.resolve(filePath).toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);

        const prev = existingByPath.get(key);
        if (prev && prev.origin === 'download') {
          nextVault.push(prev);
          continue;
        }
        try {
          const stat = fs.statSync(filePath);
          if (prev && prev.fileSize === stat.size) {
            nextVault.push(prev);
            continue;
          }
          const track = this.buildLocalTrackRecord(
            filePath,
            isVault ? 'download-folder' : 'folder-scan',
            isVault ? `Offline Folder (${folderLabel})` : `Folder: ${folderLabel}`,
            'scan',
          );
          if (track) nextVault.push(track);
        } catch {
          // Skip unreadable files
        }
      }
    }

    // Keep manually imported single files that still exist outside watched dirs
    for (const [key, prev] of existingByPath) {
      if (!seen.has(key) && (prev.origin === 'import' || prev.origin === 'download')) {
        nextVault.push(prev);
      }
    }

    nextVault.sort((a, b) => b.downloadedAt.localeCompare(a.downloadedAt));
    this.vault = nextVault;
    this.saveVaultIndex();
    this.emitJobs();
    return this.getState();
  }

  getVaultTrackById(id: string): LocalVaultTrack | null {
    return this.vault.find((t) => t.id === id) ?? null;
  }

  /** Pulls latest Mornye extension catalog from GitHub registry.json. */
  async syncRegistry(): Promise<MornyeStateSnapshot> {
    const res = await this.services.fetchHttp({
      url: MORNYE_REGISTRY_URL,
      method: 'GET',
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) throw new Error(`Mornye registry HTTP ${res.status}`);
    const parsed = JSON.parse(res.body) as MornyeRegistryDocument;
    if (!Array.isArray(parsed.extensions)) throw new Error('Invalid Mornye registry.json format');
    this.config.registry = parsed.extensions;
    this.config.syncedAt = new Date().toISOString();
    this.saveConfig();
    return this.getState();
  }

  getState(): MornyeStateSnapshot {
    const byId = new Map<string, MornyeRegistryEntry>();
    for (const r of this.config.registry) byId.set(r.id, r);

    const allIds = new Set<string>([...byId.keys(), ...Object.keys(this.config.installed)]);
    const addons: MornyeAddonView[] = [];

    for (const id of allIds) {
      const reg = byId.get(id);
      const inst = this.config.installed[id];
      const manifest = inst?.manifest;
      const requiresSignedSession = Boolean(
        manifest?.signedSession || manifest?.requiredRuntimeFeatures?.some((f) => f.startsWith('signedSession')),
      );
      const sessionAuthenticated = requiresSignedSession
        ? Boolean(inst?.settings.customEndpoint?.trim()) || this.signedSessions.isAuthenticated(id)
        : true;
      const pendingAuthUrl = requiresSignedSession ? this.signedSessions.getPendingAuthUrl(id) : null;
      const supportsDownload = Boolean(
        reg?.category === 'download' ||
          reg?.tags?.includes('download') ||
          manifest?.type?.includes('download_provider'),
      );

      let status: MornyeAddonView['status'] = 'not-installed';
      let statusDetail: string | null = null;
      if (inst) {
        const effectiveError =
          inst.lastError && inst.lastError.includes('VERIFY_REQUIRED') && sessionAuthenticated ? null : inst.lastError;
        if (effectiveError) {
          status = effectiveError.includes('VERIFY_REQUIRED') ? 'gateway-auth' : 'error';
          statusDetail = effectiveError;
        } else if (!inst.enabled) {
          status = 'disabled';
          statusDetail = 'Paused';
        } else if (requiresSignedSession && !inst.settings.customEndpoint?.trim()) {
          if (sessionAuthenticated) {
            status = 'active';
            statusDetail = `Signed session active · v${inst.version}`;
          } else {
            status = 'gateway-auth';
            statusDetail = 'Perlu verifikasi 1x di browser (atau Custom Endpoint)';
          }
        } else {
          status = 'active';
          statusDetail = `Isolated Mornye Worker ready · v${inst.version}`;
        }
      }

      const defaultValues: Record<string, string> = {};
      for (const s of manifest?.settings ?? []) {
        if (s.default !== undefined && s.default !== null) defaultValues[s.key] = String(s.default);
      }

      addons.push({
        id,
        displayName: manifest?.displayName || reg?.display_name || id,
        description: manifest?.description || reg?.description || '',
        category: reg?.category || (supportsDownload ? 'download' : 'integration'),
        tags: reg?.tags ?? [],
        iconUrl: reg?.icon_url ?? null,
        downloadUrl: reg?.download_url ?? inst?.downloadUrl ?? '',
        latestVersion: reg?.version ?? inst?.version ?? '1.0.0',
        installedVersion: inst?.version ?? null,
        installed: Boolean(inst),
        updateAvailable: Boolean(inst && reg && inst.version !== reg.version),
        enabled: inst?.enabled ?? false,
        status,
        statusDetail,
        requiresSignedSession,
        sessionAuthenticated,
        pendingAuthUrl,
        supportsDownload,
        qualityOptions: manifest?.qualityOptions ?? [],
        settingsSchema: manifest?.settings ?? [],
        settingsValues: { ...defaultValues, ...(inst?.settings ?? {}) },
      });
    }

    // Sort: installed active first, then download category, then alphabetical
    addons.sort((a, b) => {
      if (a.installed !== b.installed) return a.installed ? -1 : 1;
      if (a.supportsDownload !== b.supportsDownload) return a.supportsDownload ? -1 : 1;
      return a.displayName.localeCompare(b.displayName);
    });

    return {
      registryUrl: MORNYE_REGISTRY_URL,
      syncedAt: this.config.syncedAt,
      vaultDir: this.config.vaultDir,
      scanDirs: [...this.config.scanDirs],
      addons,
      vault: [...this.vault],
      jobs: [...this.jobs],
    };
  }

  /** Downloads, SHA-256 verifies, unpacks `.sflx`, and registers an extension cleanly. */
  async installAddon(idOrUrl: string): Promise<MornyeStateSnapshot> {
    const reg = this.config.registry.find((r) => r.id === idOrUrl);
    const url = reg?.download_url ?? idOrUrl.trim();
    if (!/^https?:\/\//i.test(url)) {
      throw new Error(`Unknown Mornye extension ID or URL: ${idOrUrl}`);
    }

    const res = await this.services.fetchHttp({
      url,
      method: 'GET',
      headers: { Accept: 'application/octet-stream, */*' },
      binary: true,
    });
    if (!res.ok || !res.bodyBase64) {
      throw new Error(`Failed to download .sflx (${res.status || res.error})`);
    }
    const zipBuf = Buffer.from(res.bodyBase64, 'base64');
    const actualSha = sha256Hex(zipBuf);
    if (reg?.sha256 && reg.sha256.toLowerCase() !== actualSha.toLowerCase()) {
      throw new Error(`SHA-256 mismatch for ${reg.display_name}: expected ${reg.sha256.slice(0, 12)}, got ${actualSha.slice(0, 12)}`);
    }

    const entries = unpackSflxArchive(zipBuf);
    const manifestBuf = entries.get('manifest.json');
    const indexBuf = entries.get('index.js');
    if (!manifestBuf || !indexBuf) {
      throw new Error('Invalid .sflx archive: missing manifest.json or index.js');
    }

    const manifest = JSON.parse(manifestBuf.toString('utf8')) as MornyeManifest;
    const id = reg?.id || manifest.name || path.basename(url, '.sflx');
    const targetDir = path.join(this.extRoot, id);
    fs.mkdirSync(targetDir, { recursive: true });
    for (const [entryName, data] of entries) {
      const dest = path.join(targetDir, entryName);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, data);
    }

    // Dispose any stale worker before updating
    const oldSession = this.sessions.get(id);
    if (oldSession) {
      this.sessions.delete(id);
      await oldSession.dispose().catch(() => undefined);
    }

    const prev = this.config.installed[id];
    const defaultSettings: Record<string, string> = {};
    for (const s of manifest.settings ?? []) {
      if (s.default !== undefined && s.default !== null) defaultSettings[s.key] = String(s.default);
    }

    this.config.installed[id] = {
      id,
      version: manifest.version || reg?.version || '1.0.0',
      enabled: prev ? prev.enabled : true,
      downloadUrl: url,
      sha256: actualSha,
      manifest,
      settings: { ...defaultSettings, ...(prev?.settings ?? {}) },
      lastError: null,
    };
    this.signedSessions.registerAddon(id, manifest);
    this.saveConfig();
    const snap = this.getState();
    this.onStateChanged?.(snap);
    return snap;
  }

  async removeAddon(id: string): Promise<MornyeStateSnapshot> {
    const old = this.sessions.get(id);
    if (old) {
      this.sessions.delete(id);
      await old.dispose().catch(() => undefined);
    }
    this.signedSessions.forgetAddon(id);
    delete this.config.installed[id];
    const dir = path.join(this.extRoot, id);
    if (fs.existsSync(dir)) fs.rmSync(dir, { recursive: true, force: true });
    this.saveConfig();
    const snap = this.getState();
    this.onStateChanged?.(snap);
    return snap;
  }

  setAddonEnabled(id: string, enabled: boolean): MornyeStateSnapshot {
    const rec = this.config.installed[id];
    if (rec) {
      rec.enabled = enabled;
      rec.lastError = null;
      this.saveConfig();
    }
    return this.getState();
  }

  async saveAddonSettings(id: string, settings: Record<string, string>): Promise<MornyeStateSnapshot> {
    const rec = this.config.installed[id];
    if (rec) {
      rec.settings = { ...rec.settings, ...settings };
      rec.lastError = null;
      this.saveConfig();
      const old = this.sessions.get(id);
      if (old) {
        this.sessions.delete(id);
        await old.dispose().catch(() => undefined);
      }
    }
    return this.getState();
  }

  private async getOrSpawnSession(id: string): Promise<MornyeAddonSession> {
    const existing = this.sessions.get(id);
    if (existing) return existing;
    const rec = this.config.installed[id];
    if (!rec) throw new Error(`Mornye addon "${id}" is not installed`);
    const jsPath = path.join(this.extRoot, id, 'index.js');
    if (!fs.existsSync(jsPath)) throw new Error(`Missing index.js for Mornye addon "${id}"`);
    const jsCode = fs.readFileSync(jsPath, 'utf8');

    const session = await createMornyeAddonSession({
      addonId: id,
      jsCode,
      manifest: rec.manifest,
      settings: rec.settings,
      allowedFileRoots: [this.config.vaultDir, this.stagingDir, path.join(this.extRoot, id)],
      services: this.services,
      signedSessions: this.signedSessions,
    });
    this.sessions.set(id, session);
    return session;
  }

  async startAddonAuth(id: string): Promise<{ authUrl: string | null; authenticated: boolean; snapshot: MornyeStateSnapshot }> {
    const rec = this.config.installed[id];
    if (!rec) throw new Error(`Mornye addon "${id}" is not installed`);
    this.signedSessions.registerAddon(id, rec.manifest);
    const res = await this.signedSessions.bootstrap(id, false);
    if (res.authenticated && rec.lastError) {
      rec.lastError = null;
      this.saveConfig();
    }
    const snapshot = this.getState();
    this.onStateChanged?.(snapshot);
    return { ...res, snapshot };
  }

  async completeAddonAuth(
    callbackOrGrant: string,
    addonId?: string,
  ): Promise<{ ok: boolean; error?: string; snapshot: MornyeStateSnapshot }> {
    const res = await this.signedSessions.completeGrant(addonId, callbackOrGrant);
    if (res.success && res.addonId) {
      const rec = this.config.installed[res.addonId];
      if (rec) {
        rec.lastError = null;
        this.saveConfig();
      }
      // Clear pending auth prompt from the most recent errored job for this addon
      for (const job of this.jobs) {
        if (job.addonId === res.addonId && job.authUrl) {
          job.authUrl = null;
        }
      }
      this.emitJobs();
    }
    const snapshot = this.getState();
    this.onStateChanged?.(snapshot);
    return { ok: res.success, error: res.error, snapshot };
  }

  async testAddon(id: string): Promise<MornyeAddonTestResult> {
    const started = Date.now();
    const rec = this.config.installed[id];
    if (!rec) {
      return { ok: false, addonId: id, latencyMs: 0, sampleCount: 0, detail: 'Addon not installed' };
    }
    try {
      const session = await this.getOrSpawnSession(id);
      const raw = await session.call<unknown>('searchTracks', ['Daft Punk', 3]);
      const tracks = this.normalizeSearchTracks(id, rec.manifest.displayName || id, raw);
      rec.lastError = null;
      this.saveConfig();
      return {
        ok: true,
        addonId: id,
        latencyMs: Date.now() - started,
        sampleCount: tracks.length,
        detail: `Connected · ${tracks.length} tracks returned in ${Date.now() - started}ms`,
      };
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      rec.lastError = detail;
      this.saveConfig();
      return {
        ok: false,
        addonId: id,
        latencyMs: Date.now() - started,
        sampleCount: 0,
        detail,
      };
    }
  }

  private normalizeSearchTracks(addonId: string, addonName: string, raw: unknown): MornyeSearchTrack[] {
    const list = Array.isArray(raw)
      ? raw
      : raw && typeof raw === 'object' && Array.isArray((raw as { tracks?: unknown }).tracks)
        ? ((raw as { tracks: unknown[] }).tracks)
        : [];
    const out: MornyeSearchTrack[] = [];
    for (const item of list) {
      if (!item || typeof item !== 'object') continue;
      const o = item as Record<string, unknown>;
      const id = String(o.id ?? '').trim();
      const title = String(o.name ?? o.title ?? '').trim();
      if (!id || !title) continue;
      const artist = String(o.artists ?? o.artist ?? '').trim();
      const album = String(o.album_name ?? o.albumName ?? o.album ?? '').trim();
      const durMs = Number(o.duration_ms ?? o.durationMs ?? 0);
      const durSec = durMs > 0 ? Math.round(durMs / 1000) : Number(o.duration ?? 0) || null;
      const artworkUrl =
        (typeof o.cover_url === 'string' && o.cover_url) ||
        (typeof o.coverUrl === 'string' && o.coverUrl) ||
        (typeof o.images === 'string' && o.images) ||
        null;
      out.push({
        id,
        addonId,
        addonName,
        title,
        artist,
        album,
        durationSec: durSec && durSec > 0 ? durSec : null,
        artworkUrl,
        isrc: typeof o.isrc === 'string' && o.isrc ? o.isrc : null,
        audioQuality:
          typeof o.audio_quality === 'string' && o.audio_quality
            ? o.audio_quality
            : typeof o.audioQuality === 'string' && o.audioQuality
              ? o.audioQuality
              : null,
        explicit: Boolean(o.explicit ?? o.is_explicit ?? o.isExplicit),
      });
    }
    return out;
  }

  async searchTracks(query: string, addonId?: string, limit = 14): Promise<MornyeSearchTrack[]> {
    const q = query.trim();
    if (!q) return [];
    const targets = Object.values(this.config.installed).filter((rec) => {
      if (!rec.enabled) return false;
      if (addonId) return rec.id === addonId;
      // When searching globally without specifying an addon, skip unauthenticated signed-session addons unless verified or customEndpoint is set
      const requiresSigned = Boolean(
        rec.manifest.signedSession ||
          rec.manifest.requiredRuntimeFeatures?.some((f) => f.startsWith('signedSession')),
      );
      if (requiresSigned && !rec.settings.customEndpoint?.trim() && !this.signedSessions.isAuthenticated(rec.id)) {
        return false;
      }
      return true;
    });
    if (targets.length === 0) return [];

    const results: MornyeSearchTrack[] = [];
    await Promise.allSettled(
      targets.map(async (rec) => {
        try {
          const session = await this.getOrSpawnSession(rec.id);
          const raw = await session.call<unknown>('searchTracks', [q, limit]);
          results.push(...this.normalizeSearchTracks(rec.id, rec.manifest.displayName || rec.id, raw));
          if (rec.lastError) {
            rec.lastError = null;
            this.saveConfig();
          }
        } catch (err) {
          rec.lastError = err instanceof Error ? err.message : String(err);
          this.saveConfig();
        }
      }),
    );
    return results.slice(0, limit * 2);
  }

  /**
   * Executes Mornye `.sflx` download(), downloads cover art & lyrics alongside audio,
   * probes the resulting local file header, and registers it in the Local Vault.
   */
  async enqueueDownload(track: MornyeSearchTrack, quality?: string): Promise<MornyeDownloadJob> {
    const rec = this.config.installed[track.addonId];
    if (!rec) throw new Error(`Mornye addon "${track.addonId}" is not installed`);

    const chosenQuality = quality || rec.manifest.qualityOptions?.[0]?.id || 'LOSSLESS';
    const job: MornyeDownloadJob = {
      id: `dl_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`,
      addonId: rec.id,
      addonName: rec.manifest.displayName || rec.id,
      trackId: track.id,
      title: track.title,
      artist: track.artist,
      album: track.album,
      artworkUrl: track.artworkUrl,
      quality: chosenQuality,
      status: 'downloading',
      progress: 4,
      message: 'Resolving stream via Mornye runtime…',
      startedAt: Date.now(),
    };
    this.jobs = [job, ...this.jobs.slice(0, 29)];
    this.emitJobs();

    void (async () => {
      try {
        const session = await this.getOrSpawnSession(rec.id);
        const baseName = sanitizeFilePart(`${track.artist || 'Unknown'} - ${track.title}`);
        const provisionalPath = path.join(this.config.vaultDir, `${baseName}.flac`);

        const dlResult = await session.call<Record<string, unknown>>(
          'download',
          [track.id, chosenQuality, provisionalPath, {}],
          (pct) => {
            job.progress = Math.max(job.progress, Math.min(92, pct));
            job.message = `Downloading ${job.progress}%…`;
            this.emitJobs();
          },
        );

        if (!dlResult || !dlResult.success) {
          throw new Error(
            String(dlResult?.error_message ?? dlResult?.errorMessage ?? dlResult?.error ?? 'Extension returned download failure'),
          );
        }

        const finalPath = String(dlResult.file_path ?? dlResult.filePath ?? provisionalPath);
        if (!fs.existsSync(finalPath)) {
          throw new Error(`Downloaded file missing on disk: ${finalPath}`);
        }

        job.status = 'probing';
        job.progress = 95;
        job.message = 'Analyzing audio header, cover art & lyrics…';
        this.emitJobs();

        const { head, size } = readAudioHead(finalPath);
        const probed = probeAudioBuffer(head, size, path.extname(finalPath));

        // Download cover art into Local Vault if available
        let coverPath: string | null = null;
        const coverUrl = String(dlResult.cover_url ?? dlResult.coverUrl ?? track.artworkUrl ?? '').trim() || null;
        if (coverUrl && /^https?:\/\//i.test(coverUrl)) {
          const targetCover = finalPath.replace(/\.[^./\\]+$/, '') + '.cover.jpg';
          const covRes = await this.services.downloadToFile(coverUrl, targetCover, {}, () => {});
          if (covRes.success && fs.existsSync(targetCover)) coverPath = targetCover;
        }

        // Save .lrc synced lyrics if returned by extension
        let lyricsLrc = String(dlResult.lyrics_lrc ?? dlResult.lyricsLrc ?? '').trim() || null;
        if (!lyricsLrc) {
          try {
            const lyr = await session.call<Record<string, unknown>>('fetchLyrics', [track.id]);
            if (lyr && typeof lyr.plainLyrics === 'string' && lyr.plainLyrics.trim()) {
              lyricsLrc = lyr.plainLyrics.trim();
            }
          } catch {
            // Optional lyrics provider
          }
        }
        if (lyricsLrc) {
          fs.writeFileSync(finalPath.replace(/\.[^./\\]+$/, '') + '.lrc', lyricsLrc, 'utf8');
        }

        const bitDepth = Number(dlResult.bit_depth ?? dlResult.bitDepth ?? 0) || probed.bitDepth;
        const sampleRateHz = Number(dlResult.sample_rate ?? dlResult.sampleRate ?? 0) || probed.sampleRateHz;
        const vaultTrack: LocalVaultTrack = {
          id: `vlt_${crypto.createHash('sha1').update(finalPath).digest('hex').slice(0, 12)}`,
          title: String(dlResult.title || track.title),
          artist: String(dlResult.artist || track.artist),
          album: String(dlResult.album || track.album),
          durationSec:
            probed.durationSec ||
            (Number(dlResult.duration_ms ?? dlResult.durationMs ?? 0) > 0
              ? Math.round(Number(dlResult.duration_ms ?? dlResult.durationMs) / 1000)
              : track.durationSec ?? 0),
          filePath: finalPath,
          fileName: path.basename(finalPath),
          fileSize: size,
          coverPath,
          coverUrl,
          lyricsLrc,
          format: probed.format,
          codec: String(dlResult.audio_codec ?? dlResult.audioCodec ?? '').toUpperCase() || probed.codec,
          bitDepth: bitDepth && bitDepth > 0 ? bitDepth : null,
          sampleRateHz: sampleRateHz && sampleRateHz > 0 ? sampleRateHz : null,
          bitrateKbps: probed.bitrateKbps,
          channels: probed.channels ?? 2,
          isLossless: probed.isLossless,
          isHiRes: probed.isHiRes || (bitDepth !== null && bitDepth >= 24) || (sampleRateHz !== null && sampleRateHz > 48000),
          sourceAddonId: rec.id,
          sourceAddonName: rec.manifest.displayName || rec.id,
          origin: 'download',
          downloadedAt: new Date().toISOString(),
        };

        this.vault = [vaultTrack, ...this.vault.filter((t) => t.id !== vaultTrack.id)];
        this.saveVaultIndex();

        if (rec.lastError) {
          rec.lastError = null;
          this.saveConfig();
          this.onStateChanged?.(this.getState());
        }

        job.status = 'completed';
        job.progress = 100;
        job.vaultTrackId = vaultTrack.id;
        job.authUrl = null;
        job.message = `Tersimpan di Offline Music · ${vaultTrack.codec}${vaultTrack.bitDepth ? ` ${vaultTrack.bitDepth}-bit` : ''}${vaultTrack.sampleRateHz ? ` / ${+(vaultTrack.sampleRateHz / 1000).toFixed(1)} kHz` : ''}`;
        this.emitJobs();
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        job.status = 'error';
        job.message = msg;
        if (msg.includes('VERIFY_REQUIRED')) {
          job.authUrl = this.signedSessions.getPendingAuthUrl(rec.id);
          rec.lastError = msg;
          this.saveConfig();
          this.onStateChanged?.(this.getState());
        }
        this.emitJobs();
      }
    })();

    return job;
  }

  /**
   * Downloads a resolved direct stream URL (YouTube Opus/M4A or Bitchord Lossless FLAC/Hi-Res)
   * directly into the Offline Music download folder with cover art, synced lyrics & header probing.
   */
  async enqueueDirectDownload(req: DirectDownloadRequest): Promise<MornyeDownloadJob> {
    const cleanExt = (req.extHint || 'opus').replace(/^\./, '').toLowerCase().replace(/[^a-z0-9]/g, '') || 'opus';
    const job: MornyeDownloadJob = {
      id: `dl_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`,
      addonId: req.sourceId,
      addonName: req.sourceName,
      trackId: req.title,
      title: req.title,
      artist: req.artist,
      album: req.album,
      artworkUrl: req.artworkUrl,
      quality: req.qualityLabel,
      status: 'downloading',
      progress: 5,
      message: `Mengunduh via ${req.sourceName}…`,
      startedAt: Date.now(),
    };
    this.jobs = [job, ...this.jobs.slice(0, 29)];
    this.emitJobs();

    void (async () => {
      try {
        fs.mkdirSync(this.config.vaultDir, { recursive: true });
        const baseName = sanitizeFilePart(`${req.artist || 'Unknown'} - ${req.title}`);
        const destPath = path.join(this.config.vaultDir, `${baseName}.${cleanExt}`);

        const dl = await this.services.downloadToFile(req.url, destPath, req.headers ?? {}, (received, total) => {
          const pct = total > 0 ? Math.round((received / total) * 90) : Math.min(85, job.progress + 4);
          job.progress = Math.max(job.progress, Math.min(92, pct));
          job.message = `Mengunduh ${job.progress}%…`;
          this.emitJobs();
        });
        const finalPath = dl.path && fs.existsSync(dl.path) ? dl.path : destPath;
        if (!dl.success || !fs.existsSync(finalPath)) {
          throw new Error(dl.error || 'Download gagal atau file kosong');
        }

        job.status = 'probing';
        job.progress = 95;
        job.message = 'Membaca spesifikasi audio, cover art & lirik…';
        this.emitJobs();

        const { head, size } = readAudioHead(finalPath, 262144);
        const finalExt = path.extname(finalPath).toLowerCase() || `.${cleanExt}`;
        const probed = probeAudioBuffer(head, size, finalExt);

        let coverPath: string | null = null;
        if (req.artworkUrl && /^https?:\/\//i.test(req.artworkUrl)) {
          const targetCover = finalPath.replace(/\.[^./\\]+$/, '') + '.cover.jpg';
          const cov = await this.services.downloadToFile(req.artworkUrl, targetCover, {}, () => {});
          if (cov.success && fs.existsSync(targetCover)) coverPath = targetCover;
        }

        const lyricsLrc = req.lyricsLrc?.trim() || null;
        if (lyricsLrc) {
          fs.writeFileSync(finalPath.replace(/\.[^./\\]+$/, '') + '.lrc', lyricsLrc, 'utf8');
        }

        const vaultTrack: LocalVaultTrack = {
          id: `vlt_${crypto.createHash('sha1').update(finalPath).digest('hex').slice(0, 12)}`,
          title: req.title,
          artist: req.artist || 'Unknown Artist',
          album: req.album || '',
          durationSec: probed.durationSec || req.durationSec || 0,
          filePath: finalPath,
          fileName: path.basename(finalPath),
          fileSize: size,
          coverPath,
          coverUrl: req.artworkUrl,
          lyricsLrc,
          format: probed.format,
          codec: probed.codec,
          bitDepth: probed.bitDepth,
          sampleRateHz: probed.sampleRateHz,
          bitrateKbps:
            probed.bitrateKbps ||
            (req.durationSec && req.durationSec > 0 ? Math.round((size * 8) / req.durationSec / 1000) : null),
          channels: probed.channels ?? 2,
          isLossless: probed.isLossless,
          isHiRes: probed.isHiRes,
          sourceAddonId: req.sourceId,
          sourceAddonName: req.sourceName,
          origin: 'download',
          downloadedAt: new Date().toISOString(),
        };

        this.vault = [vaultTrack, ...this.vault.filter((t) => t.id !== vaultTrack.id)];
        this.saveVaultIndex();

        job.status = 'completed';
        job.progress = 100;
        job.vaultTrackId = vaultTrack.id;
        job.message = `Tersimpan di Offline Music · ${vaultTrack.codec}${vaultTrack.bitDepth ? ` ${vaultTrack.bitDepth}-bit` : ''}${vaultTrack.sampleRateHz ? ` / ${+(vaultTrack.sampleRateHz / 1000).toFixed(1)} kHz` : ''}`;
        this.emitJobs();
      } catch (err) {
        job.status = 'error';
        job.message = err instanceof Error ? err.message : String(err);
        this.emitJobs();
      }
    })();

    return job;
  }

  private buildLocalTrackRecord(
    rawPath: string,
    sourceAddonId: string,
    sourceAddonName: string,
    origin: 'scan' | 'import',
  ): LocalVaultTrack | null {
    if (!fs.existsSync(rawPath) || !fs.statSync(rawPath).isFile()) return null;
    const ext = path.extname(rawPath).toLowerCase();
    if (!AUDIO_EXTS.has(ext)) return null;

    const { head, size } = readAudioHead(rawPath, 262144);
    const probed = probeAudioBuffer(head, size, ext);
    const tags = readAudioTagsBuffer(head);
    const stem = path.basename(rawPath, ext);
    const dashParts = stem.split(/\s+-\s+/);
    const fallbackArtist = dashParts.length >= 2 ? dashParts[0]!.trim() : 'Local Music';
    const fallbackTitle = dashParts.length >= 2 ? dashParts.slice(1).join(' - ').trim() : stem;
    const id = `vlt_${crypto.createHash('sha1').update(rawPath).digest('hex').slice(0, 12)}`;

    let coverPath: string | null =
      [
        rawPath.replace(/\.[^./\\]+$/, '.cover.jpg'),
        rawPath.replace(/\.[^./\\]+$/, '.cover.png'),
        path.join(path.dirname(rawPath), 'cover.jpg'),
        path.join(path.dirname(rawPath), 'cover.png'),
        path.join(path.dirname(rawPath), 'folder.jpg'),
      ].find((p) => fs.existsSync(p)) ?? null;

    if (!coverPath && tags.picture && tags.picture.bytes.byteLength > 100) {
      const cachedCover = path.join(this.coverCacheDir, `${id}.${tags.picture.ext}`);
      try {
        fs.mkdirSync(this.coverCacheDir, { recursive: true });
        fs.writeFileSync(cachedCover, tags.picture.bytes);
        coverPath = cachedCover;
      } catch {
        coverPath = null;
      }
    }

    const siblingLrc = rawPath.replace(/\.[^./\\]+$/, '.lrc');
    const lyricsLrc = fs.existsSync(siblingLrc) ? fs.readFileSync(siblingLrc, 'utf8') : null;
    const stat = fs.statSync(rawPath);

    return {
      id,
      title: tags.title || fallbackTitle,
      artist: tags.artist || fallbackArtist,
      album: tags.album || path.basename(path.dirname(rawPath)),
      durationSec: probed.durationSec ?? 0,
      filePath: rawPath,
      fileName: path.basename(rawPath),
      fileSize: size,
      coverPath,
      coverUrl: null,
      lyricsLrc,
      format: probed.format,
      codec: probed.codec,
      bitDepth: probed.bitDepth,
      sampleRateHz: probed.sampleRateHz,
      bitrateKbps: probed.bitrateKbps,
      channels: probed.channels ?? 2,
      isLossless: probed.isLossless,
      isHiRes: probed.isHiRes,
      sourceAddonId,
      sourceAddonName,
      origin,
      downloadedAt: stat.mtime.toISOString(),
    };
  }

  /** Imports existing local audiophile files (FLAC/WAV/ALAC/M4A/MP3/OPUS) into Offline Music. */
  importLocalFiles(filePaths: string[]): MornyeStateSnapshot {
    for (const rawPath of filePaths) {
      const track = this.buildLocalTrackRecord(rawPath, 'local-import', 'Import Lokal', 'import');
      if (!track) continue;
      this.vault = [track, ...this.vault.filter((t) => t.id !== track.id)];
    }
    this.saveVaultIndex();
    this.emitJobs();
    return this.getState();
  }

  deleteVaultTrack(id: string, deleteFile = false): MornyeStateSnapshot {
    const existing = this.vault.find((t) => t.id === id);
    if (existing && deleteFile) {
      try {
        if (fs.existsSync(existing.filePath)) fs.unlinkSync(existing.filePath);
        if (existing.coverPath && fs.existsSync(existing.coverPath)) fs.unlinkSync(existing.coverPath);
      } catch {
        // Ignore locked file errors
      }
    }
    this.vault = this.vault.filter((t) => t.id !== id);
    this.saveVaultIndex();
    this.emitJobs();
    return this.getState();
  }

  async shutdown(): Promise<void> {
    await Promise.allSettled([...this.sessions.values()].map((s) => s.dispose()));
    this.sessions.clear();
  }
}
