// web/desktop/src/services/modules.ts — sandboxed Android JS Module Index runner (port of ModuleIndex/QuickJsExecutor/ModuleSource)
import * as vm from 'node:vm';
import type { ModuleDescriptor, ModuleStreamHit, ModuleTrackHit } from '@bitchord/shared/bridge';
import { desktopFetch } from '../httpClient';

const EXCLUDED_CATEGORIES = new Set(['category:artworks', 'category:testing']);
const MOD_SEPARATOR = '::';
const MAX_LOADED_MODULES = 12;
const INDEX_TTL_MS = 10 * 60_000;
const MODULE_EXEC_TIMEOUT_MS = 12_000;
const SEARCH_BUDGET_MS = 8_000;
const SEARCH_GRACE_MS = 2_500;
const AUDIO_EXTENSIONS = new Set(['flac', 'alac', 'wav', 'aiff', 'mp3', 'm4a', 'aac', 'ogg', 'opus', 'webm']);
const ATMOS_RE = /atmos|dolby|eac3[_-]?joc|ec-?3/i;
const LOSSLESS_HINTS = ['LOSSLESS', 'FLAC', 'ALAC', 'HI-RES', 'HI_RES', 'HIRES', '24-BIT', '16-BIT', 'WAV'];
const LOW_HINTS = ['LOW', '128', '96KBPS', '64'];
const HIGH_HINTS = ['HIGH', '320', 'MP3', 'AAC', 'M4A', 'OPUS', 'OGG'];
const KBPS_LABEL = /(\d{2,4})\s*kbps/i;
const KBPS_URL = /\.(\d{2,4})\.(?:mp3|m4a|aac|ogg)/i;

interface RawSpineModule {
  id?: unknown;
  name?: unknown;
  author?: unknown;
  version?: unknown;
  description?: unknown;
  tags?: unknown;
  labels?: unknown;
  download?: unknown;
}

const MODULE_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36';

interface LoadedVm {
  exportsObj: Record<string, unknown>;
}

/** Exact port of Android `ModuleManager.kt#settingsContextArg`: wraps every setting in `{ value }`. */
function buildModuleContext(
  exportsObj: Record<string, unknown>,
  overrides: Record<string, string>,
): { settings: Record<string, { value: string }> } {
  const settings: Record<string, { value: string }> = {};
  const schema = exportsObj.settings;
  if (schema && typeof schema === 'object' && !Array.isArray(schema)) {
    for (const [key, def] of Object.entries(schema as Record<string, unknown>)) {
      if (def && typeof def === 'object') {
        const d = def as Record<string, unknown>;
        const val = d.value ?? d.default;
        if (val !== undefined && val !== null) {
          settings[key] = { value: String(val) };
        }
      } else if (def !== undefined && def !== null) {
        settings[key] = { value: String(def) };
      }
    }
  } else if (Array.isArray(schema)) {
    for (const item of schema) {
      if (!item || typeof item !== 'object') continue;
      const d = item as Record<string, unknown>;
      const key = typeof d.key === 'string' ? d.key : typeof d.id === 'string' ? d.id : '';
      const val = d.value ?? d.default;
      if (key && val !== undefined && val !== null) {
        settings[key] = { value: String(val) };
      }
    }
  }
  for (const [k, v] of Object.entries(overrides)) {
    settings[k] = { value: v };
  }
  return { settings };
}

function getExportFn(exportsObj: Record<string, unknown>, names: readonly string[]): ((...args: unknown[]) => unknown) | null {
  for (const name of names) {
    const fn = exportsObj[name];
    if (typeof fn === 'function') return fn as (...args: unknown[]) => unknown;
  }
  return null;
}

const indexCache = new Map<string, { at: number; modules: ModuleDescriptor[] }>();
const moduleCache = new Map<string, LoadedVm>();

function isPrivateOrLinkLocalHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (h === 'localhost' || h === '127.0.0.1' || h === '::1' || h === '0.0.0.0') return true;
  if (h.startsWith('169.254.') || h.startsWith('fe80:')) return true;
  if (h.startsWith('10.') || h.startsWith('192.168.')) return true;
  const m172 = /^172\.(\d+)\./.exec(h);
  if (m172) {
    const oct = Number(m172[1]);
    if (oct >= 16 && oct <= 31) return true;
  }
  return false;
}

function isLinkLocalHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  return h.startsWith('169.254.') || h.startsWith('fe80:');
}

function baseAllowsPrivate(baseUrl: string): boolean {
  try {
    const host = new URL(baseUrl).hostname;
    return isPrivateOrLinkLocalHost(host) && !isLinkLocalHost(host);
  } catch {
    return false;
  }
}

function resolveModuleUrl(raw: string, base: string): string {
  const trimmed = raw.trim();
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (trimmed.startsWith('//')) return `https:${trimmed}`;
  if (!base) return trimmed;
  try {
    return new URL(trimmed, base.endsWith('/') ? base : `${base}/`).toString();
  } catch {
    return trimmed;
  }
}

export function isMalformedStreamUrl(url: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return true;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return true;
  const originEnd = url.indexOf('/', url.indexOf('://') + 3);
  if (originEnd < 0) return false;
  return url.indexOf(url.slice(0, originEnd), originEnd) >= 0;
}

/** Exact port of QuickJsExecutor.preprocessModuleCode. */
export function preprocessModuleCode(jsCode: string): string {
  const code = jsCode.trim();
  const exportMatch = /^export\s+const\s+\w+\s*=\s*`/.exec(code);
  if (exportMatch) {
    const contentStart = exportMatch.index + exportMatch[0].length;
    let i = contentStart;
    while (i < code.length) {
      if (code[i] === '\\' && i + 1 < code.length) {
        i += 2;
        continue;
      }
      if (code[i] === '`') {
        return code.slice(contentStart, i).trim();
      }
      i++;
    }
  }
  return code
    .replace(/\bexport\s+default\s+(?=function|class|const|let|var|async)/g, '')
    .replace(/\bexport\s+(const|let|var|function|class|async)\b/g, '$1')
    .replace(/\bexport\s*\{[^}]*\}\s*;?/g, '');
}

function parseModuleIndexJson(body: string): ModuleDescriptor[] {
  const parsed = JSON.parse(body) as unknown;
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return [];
  const obj = parsed as Record<string, unknown>;
  const seen = new Set<string>();
  const out: ModuleDescriptor[] = [];

  for (const [key, value] of Object.entries(obj)) {
    if (!key.startsWith('category:') || EXCLUDED_CATEGORIES.has(key) || !Array.isArray(value)) continue;
    for (const item of value) {
      if (!item || typeof item !== 'object') continue;
      const raw = item as RawSpineModule;
      const id = typeof raw.id === 'string' ? raw.id.trim() : '';
      const download = typeof raw.download === 'string' ? raw.download.trim() : '';
      if (!id || !download || seen.has(id)) continue;
      seen.add(id);
      const tagsRaw = Array.isArray(raw.tags) && raw.tags.length > 0 ? raw.tags : Array.isArray(raw.labels) ? raw.labels : [];
      out.push({
        id,
        name: typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : id,
        author: typeof raw.author === 'string' ? raw.author : '',
        version: typeof raw.version === 'string' ? raw.version : '',
        description: typeof raw.description === 'string' ? raw.description : '',
        download,
        tags: tagsRaw.filter((t): t is string => typeof t === 'string'),
      });
    }
  }
  return out;
}

function singleJsDescriptor(scriptUrl: string): ModuleDescriptor {
  const parsed = new URL(scriptUrl);
  const file = parsed.pathname.split('/').pop() || 'module.js';
  const stem = file.replace(/\.[cm]?js$/i, '').replace(/[^a-zA-Z0-9_-]+/g, '_') || 'spine_module';
  return {
    id: stem,
    name: stem,
    author: parsed.hostname.replace(/^www\./, ''),
    version: '1.0',
    description: 'Single Spine JS module',
    download: scriptUrl,
    tags: ['MODULE'],
  };
}

export async function inspectModuleIndex(indexUrl: string): Promise<{ modules: ModuleDescriptor[] }> {
  const cached = indexCache.get(indexUrl);
  if (cached && Date.now() - cached.at < INDEX_TTL_MS) {
    return { modules: cached.modules };
  }
  const parsed = new URL(indexUrl);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Module index URL must use http or https');
  }

  // Direct single `.js` Spine module URL support
  if (/\.[cm]?js$/i.test(parsed.pathname)) {
    const mod = singleJsDescriptor(indexUrl);
    const loaded = await loadModuleVm(indexUrl, mod);
    const hasSearch = getExportFn(loaded.exportsObj, ['searchTracks', 'search']) !== null;
    const hasStream = getExportFn(loaded.exportsObj, ['getTrackStreamUrl', 'getStreamUrl', 'getTrackUrl']) !== null;
    if (!hasSearch && !hasStream) {
      throw new Error('JavaScript file does not export searchTracks or getTrackStreamUrl');
    }
    const modules = [mod];
    indexCache.set(indexUrl, { at: Date.now(), modules });
    return { modules };
  }

  const res = await desktopFetch(indexUrl, {
    method: 'GET',
    headers: { Accept: 'application/json, application/javascript, text/plain, */*', 'User-Agent': MODULE_USER_AGENT },
    cookieHeader: null,
    timeoutMs: 18_000,
  });
  if (res.status < 200 || res.status >= 300) {
    throw new Error(`Module index HTTP ${res.status}`);
  }
  const text = await res.text();
  let modules: ModuleDescriptor[] = [];
  try {
    modules = parseModuleIndexJson(text);
  } catch {
    // Some raw URLs serve a standalone JS module without a `.js` extension
    const mod = singleJsDescriptor(indexUrl);
    const loaded = await loadModuleVm(indexUrl, mod);
    const hasSearch = getExportFn(loaded.exportsObj, ['searchTracks', 'search']) !== null;
    const hasStream = getExportFn(loaded.exportsObj, ['getTrackStreamUrl', 'getStreamUrl', 'getTrackUrl']) !== null;
    if (hasSearch || hasStream) {
      modules = [mod];
    }
  }
  indexCache.set(indexUrl, { at: Date.now(), modules });
  return { modules };
}

function createSandboxFetch(fetchBase: string) {
  const allowPrivate = baseAllowsPrivate(fetchBase);
  return async (input: unknown, init?: Record<string, unknown>) => {
    const rawUrl = typeof input === 'string' ? input : input && typeof input === 'object' && 'url' in input ? String((input as { url: unknown }).url) : '';
    const resolved = resolveModuleUrl(rawUrl, fetchBase);
    const u = new URL(resolved);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') {
      throw new Error(`Blocked protocol: ${u.protocol}`);
    }
    if (isLinkLocalHost(u.hostname) || (!allowPrivate && isPrivateOrLinkLocalHost(u.hostname))) {
      throw new Error(`Blocked host: ${u.hostname}`);
    }
    const method = typeof init?.method === 'string' ? init.method.toUpperCase() : 'GET';
    const headers: Record<string, string> = {};
    if (init?.headers && typeof init.headers === 'object') {
      for (const [k, v] of Object.entries(init.headers as Record<string, unknown>)) {
        if (v !== undefined && v !== null) headers[k] = String(v);
      }
    }
    if (!Object.keys(headers).some((k) => k.toLowerCase() === 'user-agent')) {
      headers['User-Agent'] = MODULE_USER_AGENT;
    }
    const body =
      init?.body === undefined || init?.body === null
        ? null
        : typeof init.body === 'string'
          ? init.body
          : JSON.stringify(init.body);

    const res = await desktopFetch(resolved, {
      method,
      headers,
      body,
      cookieHeader: null,
      timeoutMs: 18_000,
    });
    const textBody = await res.text();
    const hdrMap = new Map<string, string>();
    res.headers.forEach((v, k) => hdrMap.set(k.toLowerCase(), v));
    return {
      ok: res.status >= 200 && res.status < 300,
      status: res.status,
      url: res.url,
      headers: {
        get: (name: string) => hdrMap.get(name.toLowerCase()) ?? null,
        has: (name: string) => hdrMap.has(name.toLowerCase()),
      },
      text: async () => textBody,
      json: async () => JSON.parse(textBody),
    };
  };
}

async function loadModuleVm(indexUrl: string, mod: ModuleDescriptor): Promise<LoadedVm> {
  const cacheKey = `${indexUrl}#${mod.id}`;
  const hit = moduleCache.get(cacheKey);
  if (hit) {
    // Refresh LRU order
    moduleCache.delete(cacheKey);
    moduleCache.set(cacheKey, hit);
    return hit;
  }

  const baseDir = indexUrl.slice(0, indexUrl.lastIndexOf('/') + 1);
  const scriptUrl = resolveModuleUrl(mod.download, baseDir);
  const res = await desktopFetch(scriptUrl, {
    method: 'GET',
    headers: { Accept: 'application/javascript, text/javascript, text/plain, */*' },
    cookieHeader: null,
    timeoutMs: 18_000,
  });
  if (res.status < 200 || res.status >= 300) {
    throw new Error(`Module script HTTP ${res.status}`);
  }
  const jsCode = await res.text();
  const cleanCode = preprocessModuleCode(jsCode);
  const fetchBase = scriptUrl.slice(0, scriptUrl.lastIndexOf('/') + 1);

  const sandboxGlobals: Record<string, unknown> = {
    console: { log: () => {}, info: () => {}, warn: () => {}, error: () => {} },
    fetch: createSandboxFetch(fetchBase),
    URL,
    URLSearchParams,
    Headers,
    Response,
    TextEncoder,
    TextDecoder,
    AbortController,
    crypto: globalThis.crypto,
    atob: (s: string) => Buffer.from(String(s), 'base64').toString('binary'),
    btoa: (s: string) => Buffer.from(String(s), 'binary').toString('base64'),
    setTimeout: (fn: (...a: unknown[]) => void, ms?: number, ...args: unknown[]) =>
      setTimeout(fn, Math.min(Math.max(Number(ms) || 0, 0), 10_000), ...args),
    clearTimeout: (id: ReturnType<typeof setTimeout>) => clearTimeout(id),
  };

  const context = vm.createContext(sandboxGlobals, {
    name: `bitchord-module:${mod.id}`,
    codeGeneration: { strings: false, wasm: false },
  });

  const wrapped = `
    (function() {
      var module = { exports: {} };
      var exports = module.exports;
      var self = {};
      ${cleanCode}
      if (
        module.exports &&
        (typeof module.exports.searchTracks === 'function' ||
          typeof module.exports.search === 'function' ||
          typeof module.exports.getTrackStreamUrl === 'function' ||
          typeof module.exports.getStreamUrl === 'function' ||
          typeof module.exports.getTrackUrl === 'function')
      ) {
        return module.exports;
      }
      var picked = Object.assign({}, module.exports || {});
      if (typeof searchTracks === 'function') picked.searchTracks = searchTracks;
      if (typeof search === 'function' && !picked.searchTracks) picked.search = search;
      if (typeof getTrackStreamUrl === 'function') picked.getTrackStreamUrl = getTrackStreamUrl;
      if (typeof getStreamUrl === 'function' && !picked.getTrackStreamUrl) picked.getStreamUrl = getStreamUrl;
      if (typeof getTrackUrl === 'function' && !picked.getTrackStreamUrl) picked.getTrackUrl = getTrackUrl;
      return picked;
    })();
  `;

  const script = new vm.Script(wrapped, { filename: `${mod.id}.js` });
  const exportsObj = script.runInContext(context, { timeout: MODULE_EXEC_TIMEOUT_MS }) as Record<string, unknown>;
  const loaded: LoadedVm = { exportsObj: exportsObj && typeof exportsObj === 'object' ? exportsObj : {} };

  if (moduleCache.size >= MAX_LOADED_MODULES) {
    const oldest = moduleCache.keys().next().value;
    if (oldest) moduleCache.delete(oldest);
  }
  moduleCache.set(cacheKey, loaded);
  return loaded;
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label} timed out`)), ms);
    promise.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e) => {
        clearTimeout(timer);
        reject(e);
      },
    );
  });
}

function qualityTier(label: string): 'LOSSLESS' | 'HIGH' | 'LOW' | null {
  const text = label.toUpperCase();
  if (!text.trim()) return null;
  if (LOSSLESS_HINTS.some((h) => text.includes(h))) return 'LOSSLESS';
  if (LOW_HINTS.some((h) => text.includes(h))) return 'LOW';
  if (HIGH_HINTS.some((h) => text.includes(h))) return 'HIGH';
  return null;
}

function codecOf(mimeType: string | null, quality: string, url: string): string | null {
  if (mimeType) {
    const sub = mimeType.split('/').pop()?.split(';')[0]?.trim().toLowerCase();
    if (sub) return sub;
  }
  const up = quality.toUpperCase();
  if (ATMOS_RE.test(up)) return 'eac3-joc';
  if (qualityTier(quality) === 'LOSSLESS') return 'flac';
  const ext = url.split('?')[0]?.split('.').pop()?.toLowerCase() ?? '';
  return AUDIO_EXTENSIONS.has(ext) ? ext : null;
}

function kbpsFromText(text: string | null | undefined): number | null {
  if (!text) return null;
  const m = KBPS_LABEL.exec(text) ?? KBPS_URL.exec(text);
  if (!m?.[1]) return null;
  const n = Number.parseInt(m[1], 10);
  return n >= 8 && n <= 3_000 ? n : null;
}

function interleave<T>(lists: T[][]): T[] {
  const merged: T[] = [];
  let rank = 0;
  while (lists.some((l) => l.length > rank)) {
    for (const list of lists) {
      if (rank < list.length) merged.push(list[rank]!);
    }
    rank++;
  }
  return merged;
}

export async function searchModuleIndex(
  indexUrl: string,
  query: string,
  limit = 16,
): Promise<{ tracks: ModuleTrackHit[] }> {
  if (!query.trim()) return { tracks: [] };
  const { modules } = await inspectModuleIndex(indexUrl);
  if (modules.length === 0) return { tracks: [] };

  const answers: ModuleTrackHit[][] = Array.from({ length: modules.length }, () => []);
  let resolveFirst!: () => void;
  let firstResolved = false;
  const firstPromise = new Promise<void>((r) => {
    resolveFirst = r;
  });

  const tasks = modules.map(async (mod, idx) => {
    try {
      const loaded = await loadModuleVm(indexUrl, mod);
      const fn = getExportFn(loaded.exportsObj, ['searchTracks', 'search']);
      if (!fn) return;
      const ctx = buildModuleContext(loaded.exportsObj, {
        quality: 'LOSSLESS',
        fallbackMode: 'flexible',
        dolbyAtmos: 'false',
      });
      const raw = await withTimeout(Promise.resolve(fn(query, limit, ctx)), SEARCH_BUDGET_MS, mod.id);
      const parsed = typeof raw === 'string' ? (JSON.parse(raw) as unknown) : raw;
      const rows = Array.isArray((parsed as { tracks?: unknown })?.tracks)
        ? ((parsed as { tracks: Record<string, unknown>[] }).tracks)
        : Array.isArray(parsed)
          ? (parsed as Record<string, unknown>[])
          : [];
      const mapped: ModuleTrackHit[] = [];
      for (const r of rows) {
        const id = typeof r.id === 'string' || typeof r.id === 'number' ? String(r.id) : '';
        const title = typeof r.title === 'string' ? r.title : '';
        if (!id || !title) continue;
        const durationRaw = typeof r.duration === 'number' ? r.duration : Number(r.duration);
        const durationSec = Number.isFinite(durationRaw) && durationRaw > 0 ? Math.round(durationRaw > 10_000 ? durationRaw / 1000 : durationRaw) : null;
        mapped.push({
          trackKey: `${mod.id}${MOD_SEPARATOR}${id}`,
          moduleId: mod.id,
          moduleName: mod.name,
          title,
          artist: typeof r.artist === 'string' ? r.artist : '',
          album: typeof r.album === 'string' ? r.album : '',
          artworkUrl: typeof r.albumCover === 'string' ? r.albumCover : typeof r.artworkURL === 'string' ? r.artworkURL : null,
          durationSec,
          audioQuality: typeof r.audioQuality === 'string' ? r.audioQuality : '',
          format: typeof r.format === 'string' ? r.format : '',
          availableQualities: Array.isArray(r.availableQualities)
            ? r.availableQualities.filter((q): q is string => typeof q === 'string')
            : [],
        });
      }
      answers[idx] = mapped;
      if (mapped.length > 0 && !firstResolved) {
        firstResolved = true;
        resolveFirst();
      }
    } catch {
      // Individual module failure never blocks sibling modules
    }
  });

  const allDone = Promise.allSettled(tasks);
  await Promise.race([firstPromise, allDone, new Promise<void>((r) => setTimeout(r, SEARCH_BUDGET_MS))]);
  await Promise.race([allDone, new Promise<void>((r) => setTimeout(r, SEARCH_GRACE_MS))]);

  return { tracks: interleave(answers).slice(0, limit) };
}

export async function streamFromModuleIndex(
  indexUrl: string,
  trackKey: string,
  quality: 'LOSSLESS' | 'HIGH' | 'LOW',
): Promise<ModuleStreamHit | null> {
  const cut = trackKey.indexOf(MOD_SEPARATOR);
  if (cut < 0) return null;
  const moduleId = trackKey.slice(0, cut);
  const upstreamId = trackKey.slice(cut + MOD_SEPARATOR.length);
  const { modules } = await inspectModuleIndex(indexUrl);
  const mod = modules.find((m) => m.id === moduleId);
  if (!mod) return null;

  const loaded = await loadModuleVm(indexUrl, mod);
  const fn = getExportFn(loaded.exportsObj, ['getTrackStreamUrl', 'getStreamUrl', 'getTrackUrl']);
  if (!fn) return null;

  const ctx = buildModuleContext(loaded.exportsObj, {
    quality,
    fallbackMode: quality === 'LOSSLESS' ? 'strict' : 'flexible',
    dolbyAtmos: 'false',
  });

  let raw: unknown;
  try {
    raw = await withTimeout(
      Promise.resolve(fn(upstreamId, quality, ctx)),
      MODULE_EXEC_TIMEOUT_MS,
      `${moduleId}.getTrackStreamUrl`,
    );
  } catch {
    return null;
  }

  const parsed = typeof raw === 'string' ? (JSON.parse(raw) as Record<string, unknown>) : (raw as Record<string, unknown> | null);
  if (!parsed || typeof parsed !== 'object') return null;
  const url = typeof parsed.streamUrl === 'string' ? parsed.streamUrl.trim() : typeof parsed.url === 'string' ? parsed.url.trim() : '';
  if (!url || isMalformedStreamUrl(url)) return null;

  const trackMeta = (parsed.track && typeof parsed.track === 'object' ? (parsed.track as Record<string, unknown>) : {}) as Record<
    string,
    unknown
  >;
  const audioQuality = typeof trackMeta.audioQuality === 'string' ? trackMeta.audioQuality : '';
  const mimeType = typeof trackMeta.mimeType === 'string' ? trackMeta.mimeType : null;
  const codec = codecOf(mimeType, audioQuality, url);
  if (codec && ATMOS_RE.test(codec)) return null;
  if (ATMOS_RE.test(audioQuality)) return null;

  const rawRate = typeof trackMeta.sampleRate === 'number' ? trackMeta.sampleRate : null;
  const sampleRateHz = rawRate && rawRate > 0 ? Math.round(rawRate < 1000 ? rawRate * 1000 : rawRate) : null;
  const rawBits = typeof trackMeta.bitDepth === 'number' ? trackMeta.bitDepth : null;
  const bitDepth = rawBits && rawBits > 0 ? Math.round(rawBits) : null;
  const rawBitrate = typeof trackMeta.bitrate === 'number' ? trackMeta.bitrate : null;
  const bitrateKbps =
    rawBitrate && rawBitrate > 0
      ? Math.round(rawBitrate > 3000 ? rawBitrate / 1000 : rawBitrate)
      : (kbpsFromText(audioQuality) ??
        kbpsFromText(url) ??
        (qualityTier(audioQuality) === 'HIGH' ? 320 : qualityTier(audioQuality) === 'LOW' ? 128 : null));

  return {
    url,
    codec,
    bitrateKbps,
    sampleRateHz,
    bitDepth,
    mimeType,
    quality: audioQuality || quality,
  };
}
