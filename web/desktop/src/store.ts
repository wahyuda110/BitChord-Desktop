// web/desktop/src/store.ts — persistent JSON + DPAPI secret store and window bounds
import { app, safeStorage } from 'electron';
import * as fs from 'node:fs';
import * as path from 'node:path';

interface StorageMap {
  [key: string]: unknown;
}

export interface WindowState {
  width: number;
  height: number;
  x?: number;
  y?: number;
  maximized?: boolean;
  minimizeToTray?: boolean;
}

let cache: StorageMap | null = null;

function storePath(): string {
  return path.join(app.getPath('userData'), 'bridge-storage.json');
}

function windowStatePath(): string {
  return path.join(app.getPath('userData'), 'window-state.json');
}

function readAll(): StorageMap {
  if (cache) return cache;
  try {
    const raw = fs.readFileSync(storePath(), 'utf8');
    const parsed = JSON.parse(raw) as unknown;
    cache = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as StorageMap) : {};
  } catch {
    cache = {};
  }
  return cache;
}

function writeAll(data: StorageMap): void {
  cache = data;
  const target = storePath();
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const tmp = `${target}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmp, target);
}

export function getStore<T>(key: string): T | undefined {
  return readAll()[key] as T | undefined;
}

export function setStore(key: string, value: unknown): void {
  const next = { ...readAll(), [key]: value };
  writeAll(next);
}

export function removeStore(key: string): void {
  const current = readAll();
  if (!(key in current)) return;
  const next = { ...current };
  delete next[key];
  writeAll(next);
}

export interface EncryptedBlob {
  v: 1;
  enc: 'dpapi' | 'plain';
  data: string;
}

export function encryptSecret(plain: string): EncryptedBlob {
  if (safeStorage.isEncryptionAvailable()) {
    return { v: 1, enc: 'dpapi', data: safeStorage.encryptString(plain).toString('base64') };
  }
  return { v: 1, enc: 'plain', data: Buffer.from(plain, 'utf8').toString('base64') };
}

export function decryptSecret(blob: EncryptedBlob | string | undefined | null): string | null {
  if (!blob) return null;
  if (typeof blob === 'string') return blob;
  try {
    if (blob.enc === 'dpapi') {
      if (!safeStorage.isEncryptionAvailable()) return null;
      return safeStorage.decryptString(Buffer.from(blob.data, 'base64'));
    }
    return Buffer.from(blob.data, 'base64').toString('utf8');
  } catch {
    return null;
  }
}

export function loadWindowState(): WindowState {
  try {
    const parsed = JSON.parse(fs.readFileSync(windowStatePath(), 'utf8')) as Partial<WindowState>;
    return {
      width: typeof parsed.width === 'number' && parsed.width >= 420 ? parsed.width : 1280,
      height: typeof parsed.height === 'number' && parsed.height >= 600 ? parsed.height : 820,
      ...(typeof parsed.x === 'number' && { x: parsed.x }),
      ...(typeof parsed.y === 'number' && { y: parsed.y }),
      maximized: parsed.maximized === true,
      minimizeToTray: parsed.minimizeToTray === true,
    };
  } catch {
    return { width: 1280, height: 820, maximized: false, minimizeToTray: false };
  }
}

export function saveWindowState(state: WindowState): void {
  try {
    const target = windowStatePath();
    fs.mkdirSync(path.dirname(target), { recursive: true });
    const tmp = `${target}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(state, null, 2), 'utf8');
    fs.renameSync(tmp, target);
  } catch {
    // Non-fatal on shutdown.
  }
}

export async function saveWindowStateAsync(state: WindowState): Promise<void> {
  try {
    const target = windowStatePath();
    await fs.promises.mkdir(path.dirname(target), { recursive: true });
    const tmp = `${target}.tmp`;
    await fs.promises.writeFile(tmp, JSON.stringify(state, null, 2), 'utf8');
    await fs.promises.rename(tmp, target);
  } catch {
    // Non-fatal on resize/move.
  }
}
