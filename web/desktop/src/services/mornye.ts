// web/desktop/src/services/mornye.ts — Electron host wrapper around @morbit/mornye-addon-bridge
import { app, type BrowserWindow, dialog, shell } from 'electron';
import * as fs from 'node:fs';
import * as path from 'node:path';
import {
  MORNYE_EXTENSIONS_REPO,
  MORNYE_REGISTRY_URL,
  MORNYE_UPSTREAM_REPO,
  MornyeBridgeManager,
  type DirectDownloadRequest,
  type LocalVaultTrack,
  type MornyeAddonTestResult,
  type MornyeDownloadJob,
  type MornyeSearchTrack,
  type MornyeStateSnapshot,
  type UpstreamSyncStatus,
} from '@morbit/mornye-addon-bridge';
import { BITCHORD_UPSTREAM_REPO } from '@morbit/bitchord-addon-bridge';
import type { BridgeEvent } from '@bitchord/shared/bridge';
import { desktopFetch } from '../httpClient';
import { downloadAudioStreamToFile } from './manifestAssembler';

let manager: MornyeBridgeManager | null = null;
let broadcastFn: ((ev: BridgeEvent) => void) | null = null;
let cachedUpstream: UpstreamSyncStatus | null = null;

function storageFilePath(addonId: string, credentials: boolean): string {
  const dir = path.join(app.getPath('userData'), 'mornye', 'storage');
  fs.mkdirSync(dir, { recursive: true });
  return path.join(dir, `${addonId}.${credentials ? 'cred' : 'store'}.json`);
}

function loadKv(addonId: string, credentials: boolean): Record<string, unknown> {
  try {
    return JSON.parse(fs.readFileSync(storageFilePath(addonId, credentials), 'utf8')) as Record<string, unknown>;
  } catch {
    return {};
  }
}

function saveKv(addonId: string, credentials: boolean, map: Record<string, unknown>): void {
  fs.writeFileSync(storageFilePath(addonId, credentials), JSON.stringify(map, null, 2), 'utf8');
}

function resolveSnapshotPath(): string | undefined {
  const candidates = [
    path.resolve(__dirname, '../../../packages/mornye-addon-bridge/registry.snapshot.json'),
    path.join(process.resourcesPath, 'assets', 'registry.snapshot.json'),
  ];
  return candidates.find((p) => fs.existsSync(p));
}

const GOOGLEVIDEO_CHUNK_BYTES = 1024 * 1024; // 1 MiB ranged chunks prevent YouTube throttling / 403

function isGoogleVideoUrl(rawUrl: string): boolean {
  try {
    return new URL(rawUrl).hostname.toLowerCase().endsWith('.googlevideo.com');
  } catch {
    return false;
  }
}

async function downloadGoogleVideoRanged(
  rawUrl: string,
  destPath: string,
  headers: Record<string, string>,
  onProgress: (received: number, total: number) => void,
): Promise<{ success: boolean; path?: string; size?: number; error?: string; error_type?: string }> {
  const baseUrl = new URL(rawUrl);
  const clenParam = Number.parseInt(baseUrl.searchParams.get('clen') ?? '0', 10) || 0;
  let total = clenParam;
  const reqHeaders: Record<string, string> = {
    Origin: 'https://music.youtube.com',
    Referer: 'https://music.youtube.com/',
    ...headers,
  };

  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  const ws = fs.createWriteStream(destPath);
  let offset = 0;

  try {
    for (;;) {
      const end = total > 0 ? Math.min(offset + GOOGLEVIDEO_CHUNK_BYTES - 1, total - 1) : offset + GOOGLEVIDEO_CHUNK_BYTES - 1;
      const chunkUrl = new URL(rawUrl);
      chunkUrl.searchParams.set('range', `${offset}-${end}`);

      const res = await desktopFetch(chunkUrl.toString(), {
        method: 'GET',
        headers: reqHeaders,
        cookieHeader: null,
        timeoutMs: 60_000,
      });

      if (!res.ok) {
        ws.destroy();
        try {
          if (fs.existsSync(destPath)) fs.unlinkSync(destPath);
        } catch {
          // ignore cleanup failure
        }
        return { success: false, error: `HTTP ${res.status}`, error_type: 'http_error' };
      }

      const contentRange = res.headers.get('content-range');
      if (contentRange) {
        const match = /\/(\d+)$/.exec(contentRange);
        if (match) total = Number.parseInt(match[1]!, 10) || total;
      }

      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length === 0) break;

      await new Promise<void>((resolve, reject) => {
        if (ws.write(buf)) resolve();
        else ws.once('drain', resolve);
        ws.once('error', reject);
      });
      offset += buf.length;
      onProgress(offset, total);

      if (total > 0 && offset >= total) break;
      if (buf.length < GOOGLEVIDEO_CHUNK_BYTES) break;
    }

    await new Promise<void>((resolve, reject) => {
      ws.on('finish', resolve);
      ws.on('error', reject);
      ws.end();
    });
    return { success: true, path: destPath, size: offset };
  } catch (err) {
    ws.destroy();
    return {
      success: false,
      error: err instanceof Error ? err.message : String(err),
      error_type: 'download_error',
    };
  }
}

export function initMornyeBridge(broadcast: (ev: BridgeEvent) => void): MornyeBridgeManager {
  broadcastFn = broadcast;
  if (manager) return manager;

  const dataDir = path.join(app.getPath('userData'), 'mornye');
  const defaultVaultDir = path.join(app.getPath('music'), 'BitChord Offline');

  manager = new MornyeBridgeManager({
    dataDir,
    defaultVaultDir,
    snapshotRegistryPath: resolveSnapshotPath(),
    onJobsChanged: (jobs, vault) => {
      broadcastFn?.({ event: 'mornye.jobs', data: { jobs, vault } });
    },
    onStateChanged: (snapshot) => {
      broadcastFn?.({ event: 'mornye.state', data: snapshot });
    },
    services: {
      fetchHttp: async ({ url, method, headers, body, binary }) => {
        try {
          const res = await desktopFetch(url, {
            method,
            headers,
            body: body ?? null,
            cookieHeader: null,
            timeoutMs: 25_000,
          });
          const outHeaders: Record<string, string> = {};
          res.headers.forEach((v, k) => {
            outHeaders[k.toLowerCase()] = v;
          });
          const buf = Buffer.from(await res.arrayBuffer());
          return {
            ok: res.status >= 200 && res.status < 300,
            statusCode: res.status,
            status: res.status,
            body: binary ? '' : buf.toString('utf8'),
            bodyBase64: binary ? buf.toString('base64') : undefined,
            headers: outHeaders,
            url: res.url || url,
          };
        } catch (err) {
          return {
            ok: false,
            statusCode: 0,
            status: 0,
            body: '',
            headers: {},
            url,
            error: err instanceof Error ? err.message : String(err),
          };
        }
      },
      downloadToFile: async (url, destPath, headers, onProgress) => {
        try {
          if (isGoogleVideoUrl(url)) {
            const ranged = await downloadGoogleVideoRanged(url, destPath, headers, onProgress);
            if (ranged.success) return ranged;
          }
          return await downloadAudioStreamToFile(
            url,
            destPath,
            headers,
            (targetUrl, reqHeaders) =>
              desktopFetch(targetUrl, {
                method: 'GET',
                headers: reqHeaders,
                cookieHeader: null,
                timeoutMs: 180_000,
              }),
            onProgress,
          );
        } catch (err) {
          return {
            success: false,
            error: err instanceof Error ? err.message : String(err),
            error_type: 'download_error',
          };
        }
      },
      readStorage: (addonId, credentials, key) => loadKv(addonId, credentials)[key],
      writeStorage: (addonId, credentials, key, value) => {
        const kv = loadKv(addonId, credentials);
        kv[key] = value;
        saveKv(addonId, credentials, kv);
      },
      removeStorage: (addonId, credentials, key) => {
        const kv = loadKv(addonId, credentials);
        delete kv[key];
        saveKv(addonId, credentials, kv);
      },
    },
  });

  return manager;
}

export function getMornyeManager(): MornyeBridgeManager {
  if (!manager) {
    return initMornyeBridge(() => {});
  }
  return manager;
}

export function getMornyeState(): MornyeStateSnapshot {
  return getMornyeManager().getState();
}

export function syncMornyeRegistry(): Promise<MornyeStateSnapshot> {
  return getMornyeManager().syncRegistry();
}

export function installMornyeAddon(idOrUrl: string): Promise<MornyeStateSnapshot> {
  return getMornyeManager().installAddon(idOrUrl);
}

export function removeMornyeAddon(id: string): Promise<MornyeStateSnapshot> {
  return getMornyeManager().removeAddon(id);
}

export function setMornyeAddonEnabled(id: string, enabled: boolean): MornyeStateSnapshot {
  return getMornyeManager().setAddonEnabled(id, enabled);
}

export function saveMornyeAddonSettings(id: string, settings: Record<string, string>): Promise<MornyeStateSnapshot> {
  return getMornyeManager().saveAddonSettings(id, settings);
}

export function testMornyeAddon(id: string): Promise<MornyeAddonTestResult> {
  return getMornyeManager().testAddon(id);
}

export async function startMornyeAuth(
  id: string,
): Promise<{ authUrl: string | null; authenticated: boolean; snapshot: MornyeStateSnapshot }> {
  const res = await getMornyeManager().startAddonAuth(id);
  if (res.authUrl) {
    await shell.openExternal(res.authUrl);
  }
  broadcastFn?.({ event: 'mornye.state', data: res.snapshot });
  return res;
}

export async function completeMornyeAuth(
  callbackOrGrant: string,
  id?: string,
): Promise<{ ok: boolean; error?: string; snapshot: MornyeStateSnapshot }> {
  const res = await getMornyeManager().completeAddonAuth(callbackOrGrant, id);
  broadcastFn?.({ event: 'mornye.state', data: res.snapshot });
  return res;
}

export function searchMornyeTracks(query: string, addonId?: string, limit?: number): Promise<{ tracks: MornyeSearchTrack[] }> {
  return getMornyeManager()
    .searchTracks(query, addonId, limit)
    .then((tracks) => ({ tracks }));
}

export function enqueueMornyeDownload(track: MornyeSearchTrack, quality?: string): Promise<MornyeDownloadJob> {
  return getMornyeManager().enqueueDownload(track, quality);
}

export function enqueueDirectDownload(req: DirectDownloadRequest): Promise<MornyeDownloadJob> {
  return getMornyeManager().enqueueDirectDownload(req);
}

export async function pickVaultDirectory(parent: BrowserWindow | null): Promise<MornyeStateSnapshot> {
  const mgr = getMornyeManager();
  const res = await dialog.showOpenDialog(parent ?? undefined!, {
    title: 'Pilih Folder Penyimpanan Download (Offline Music)',
    defaultPath: mgr.getVaultDir(),
    properties: ['openDirectory', 'createDirectory'],
  });
  if (!res.canceled && res.filePaths[0]) {
    return mgr.setVaultDir(res.filePaths[0]);
  }
  return mgr.getState();
}

export async function addScanDirectory(parent: BrowserWindow | null): Promise<MornyeStateSnapshot> {
  const mgr = getMornyeManager();
  const res = await dialog.showOpenDialog(parent ?? undefined!, {
    title: 'Pilih Folder Musik untuk Di-Scan ke Offline Music',
    defaultPath: app.getPath('music'),
    properties: ['openDirectory'],
  });
  if (!res.canceled && res.filePaths[0]) {
    return mgr.addScanDir(res.filePaths[0]);
  }
  return mgr.getState();
}

export function removeScanDirectory(dir: string): MornyeStateSnapshot {
  return getMornyeManager().removeScanDir(dir);
}

export function rescanDirectories(): MornyeStateSnapshot {
  return getMornyeManager().rescanAllDirs();
}

export async function openVaultDirectory(): Promise<{ ok: boolean }> {
  const dir = getMornyeManager().getVaultDir();
  fs.mkdirSync(dir, { recursive: true });
  await shell.openPath(dir);
  return { ok: true };
}

export async function importLocalVaultFiles(parent: BrowserWindow | null): Promise<MornyeStateSnapshot> {
  const mgr = getMornyeManager();
  const res = await dialog.showOpenDialog(parent ?? undefined!, {
    title: 'Import Local Audio Tracks into BitChord Offline Music',
    defaultPath: mgr.getVaultDir(),
    properties: ['openFile', 'multiSelections'],
    filters: [
      { name: 'Audiophile Audio', extensions: ['flac', 'wav', 'm4a', 'alac', 'mp3', 'opus', 'ogg', 'webm', 'aac'] },
    ],
  });
  if (!res.canceled && res.filePaths.length > 0) {
    return mgr.importLocalFiles(res.filePaths);
  }
  return mgr.getState();
}

export function deleteLocalVaultTrack(id: string, deleteFile = false): MornyeStateSnapshot {
  return getMornyeManager().deleteVaultTrack(id, deleteFile);
}

export function resolveVaultTrackFile(id: string): LocalVaultTrack | null {
  return getMornyeManager().getVaultTrackById(id);
}

async function fetchGithubHeadSha(owner: string, repo: string): Promise<string | null> {
  try {
    const res = await desktopFetch(`https://api.github.com/repos/${owner}/${repo}/commits/main`, {
      method: 'GET',
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'BitChord-Desktop' },
      cookieHeader: null,
      timeoutMs: 10_000,
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { sha?: string };
    return typeof data.sha === 'string' ? data.sha : null;
  } catch {
    return null;
  }
}

export function getUpstreamStatus(): UpstreamSyncStatus {
  if (cachedUpstream) return cachedUpstream;
  const candidates = [
    path.resolve(__dirname, '../../../packages/upstream-sync.json'),
    path.join(app.getPath('userData'), 'mornye', 'upstream-sync.json'),
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) {
      try {
        cachedUpstream = JSON.parse(fs.readFileSync(p, 'utf8')) as UpstreamSyncStatus;
        return cachedUpstream;
      } catch {
        // Fallback below
      }
    }
  }
  const state = getMornyeState();
  return {
    syncedAt: state.syncedAt,
    mornyeCore: { repo: MORNYE_UPSTREAM_REPO, headSha: null },
    mornyeExtensions: {
      repo: MORNYE_EXTENSIONS_REPO,
      registryUrl: MORNYE_REGISTRY_URL,
      headSha: null,
      extensionCount: state.addons.length,
      updatedAt: state.syncedAt,
    },
    bitchordCore: { repo: BITCHORD_UPSTREAM_REPO, headSha: null },
  };
}

export async function syncUpstreamStatus(): Promise<UpstreamSyncStatus> {
  const [state, mornyeSha, extSha, bitchordSha] = await Promise.all([
    syncMornyeRegistry().catch(() => getMornyeState()),
    fetchGithubHeadSha('mornyeapp', 'Mornye'),
    fetchGithubHeadSha('mornyeapp', 'Mornye-Extension'),
    fetchGithubHeadSha('kushagrasinghx', 'BitChord'),
  ]);
  const status: UpstreamSyncStatus = {
    syncedAt: new Date().toISOString(),
    mornyeCore: { repo: MORNYE_UPSTREAM_REPO, headSha: mornyeSha },
    mornyeExtensions: {
      repo: MORNYE_EXTENSIONS_REPO,
      registryUrl: MORNYE_REGISTRY_URL,
      headSha: extSha,
      extensionCount: state.addons.length,
      updatedAt: state.syncedAt,
    },
    bitchordCore: { repo: BITCHORD_UPSTREAM_REPO, headSha: bitchordSha },
  };
  cachedUpstream = status;
  try {
    const outPath = path.join(app.getPath('userData'), 'mornye', 'upstream-sync.json');
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, JSON.stringify(status, null, 2), 'utf8');
  } catch {
    // Non-fatal
  }
  return status;
}

export async function shutdownMornyeBridge(): Promise<void> {
  await manager?.shutdown();
}
