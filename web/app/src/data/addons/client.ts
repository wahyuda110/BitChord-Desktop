/**
 * HTTP Addon client & Source format identifier.
 * Ported from Android AddonClient.kt and SourceFormats.kt.
 */
import { getBridge } from '@/extension/bridge';
import {
  parseAddonManifest,
  parseAddonStream,
  parseAddonTrack,
  type AddonManifest,
  type AddonStream,
  type AddonTrack,
  type AudioQualityTier,
  type SourceConfig,
} from './types';

const MANIFEST_TTL_MS = 10 * 60_000;
const SEARCH_TTL_MS = 10 * 60_000;
const STREAM_TTL_MS = 5 * 60_000;
const QUALITY_KEY = 'quality';

interface CacheEntry<T> {
  at: number;
  value: T;
}

const manifestCache = new Map<string, CacheEntry<AddonManifest>>();
const searchCache = new Map<string, CacheEntry<AddonTrack[]>>();
const streamCache = new Map<string, CacheEntry<AddonStream>>();
const backoffUntil = new Map<string, number>();
const corsBlockedHosts = new Set<string>();
const inflight = new Map<string, Promise<unknown>>();

export class AddonError extends Error {
  readonly status?: number;
  constructor(message: string, status?: number) {
    super(message);
    this.name = 'AddonError';
    this.status = status;
  }
}

/**
 * Strips trailing slash and any trailing `/*.json` filename while preserving path tokens:
 * `https://host/my-secret/manifest.json` -> `https://host/my-secret`.
 */
export function normalizeBase(raw: string): string {
  let s = raw.trim();
  if (!/^https?:\/\//i.test(s) && s.includes('.')) {
    s = `https://${s}`;
  }
  const u = new URL(s);
  if (u.protocol !== 'http:' && u.protocol !== 'https:') {
    throw new AddonError('URL must start with http:// or https://');
  }
  u.hash = '';
  u.search = '';
  let pathname = u.pathname.replace(/\/+$/, '');
  if (/\/[^/]+\.json$/i.test(pathname)) {
    pathname = pathname.replace(/\/[^/]+\.json$/i, '');
  }
  u.pathname = pathname;
  return u.toString().replace(/\/+$/, '');
}

export function isModuleIndexJson(parsed: unknown): boolean {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return false;
  return Object.entries(parsed as Record<string, unknown>).some(
    ([key, value]) => key.startsWith('category:') && key !== 'category:artworks' && key !== 'category:testing' && Array.isArray(value),
  );
}

interface JsonFetchResult {
  status: number;
  headers: Record<string, string>;
  data: unknown;
}

function getHeaderCI(headers: Record<string, string>, name: string): string | null {
  const low = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === low) return v;
  }
  return null;
}

function formatAuthHeader(authToken?: string | null): Record<string, string> {
  const trimmed = authToken?.trim();
  if (!trimmed) return {};
  return {
    Authorization: /^(Bearer|Basic|Token)\s+/i.test(trimmed) ? trimmed : `Bearer ${trimmed}`,
  };
}

async function fetchJsonRaw(url: string, authToken?: string | null): Promise<JsonFetchResult> {
  const host = new URL(url).hostname.toLowerCase();
  const blocked = backoffUntil.get(host);
  if (blocked && blocked > Date.now()) {
    throw new AddonError(`Rate limited by ${host}; try again shortly`, 429);
  }

  const reqHeaders: Record<string, string> = {
    Accept: 'application/json',
    'User-Agent': 'BitChord/v1.14.0',
    ...formatAuthHeader(authToken),
  };

  const viaBridge = async (): Promise<JsonFetchResult> => {
    const bridge = getBridge();
    if (!bridge) throw new AddonError('Addon proxy requires BitChord Desktop or Extension');
    const res = await bridge.call('addon.fetch', {
      url,
      method: 'GET',
      headers: reqHeaders,
    });
    if (res.status === 429) {
      const retry = Number.parseInt(getHeaderCI(res.headers, 'retry-after') ?? '15', 10);
      backoffUntil.set(host, Date.now() + Math.min(Math.max(retry || 15, 3), 120) * 1000);
    }
    let data: unknown = null;
    try {
      data = JSON.parse(res.body);
    } catch {
      data = null;
    }
    return { status: res.status, headers: res.headers, data };
  };

  // Prefer the native Desktop bridge directly when available (avoids spurious browser Origin/CORS rejections).
  if (getBridge() || corsBlockedHosts.has(host)) {
    return viaBridge();
  }

  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: reqHeaders,
      credentials: 'omit',
      signal: AbortSignal.timeout(15_000),
    });
    const headers: Record<string, string> = {};
    res.headers.forEach((v, k) => {
      headers[k.toLowerCase()] = v;
    });
    if (res.status === 429) {
      const retry = Number.parseInt(headers['retry-after'] ?? '15', 10);
      backoffUntil.set(host, Date.now() + Math.min(Math.max(retry || 15, 3), 120) * 1000);
    }
    const text = await res.text();
    let data: unknown = null;
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
    return { status: res.status, headers, data };
  } catch {
    corsBlockedHosts.add(host);
    return viaBridge();
  }
}

function checkAuthRefusal(res: JsonFetchResult): void {
  if (res.status === 401) {
    const wwwAuth = getHeaderCI(res.headers, 'www-authenticate') ?? '';
    if (wwwAuth.toLowerCase().includes('bitchord')) {
      throw new AddonError(
        'Server addon ini mengaktifkan kunci hardware Android TEE (BitChord Auth / AndroidKeyStore) yang secara kriptografis hanya bisa diakses dari chip keamanan HP Android resmi. Untuk BitChord Windows, gunakan Android Spine JS Module Index (index.json), HTTP Addon publik tanpa kunci TEE, atau HTTP Addon pribadi dengan API Key / Bearer Token.',
        401,
      );
    }
    throw new AddonError(
      'Addon menolak permintaan (HTTP 401 Unauthorized). Jika server ini butuh autentikasi, isi API Key / Bearer Token di pengaturan addon.',
      401,
    );
  }
}

function dedupe<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const existing = inflight.get(key) as Promise<T> | undefined;
  if (existing) return existing;
  const p = fn().finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p;
}

export async function fetchManifest(baseUrl: string, force = false, authToken?: string | null): Promise<AddonManifest> {
  const base = normalizeBase(baseUrl);
  const cacheKey = authToken ? `${base}::auth` : base;
  const cached = manifestCache.get(cacheKey);
  if (!force && cached && Date.now() - cached.at < MANIFEST_TTL_MS) {
    return cached.value;
  }
  return dedupe(`manifest:${cacheKey}`, async () => {
    const res = await fetchJsonRaw(`${base}/manifest.json`, authToken);
    checkAuthRefusal(res);
    if (res.status < 200 || res.status >= 300 || !res.data || typeof res.data !== 'object') {
      throw new AddonError(`Manifest HTTP ${res.status}`, res.status);
    }
    const manifest = parseAddonManifest(res.data);
    manifestCache.set(cacheKey, { at: Date.now(), value: manifest });
    return manifest;
  });
}

const STEREO_ATMOS_OFF = /^(0|false|off|no|none|never|stereo)$/i;

/** Matches Android AddonClient.settingsFor(stereoOnly=true): sends setting defaults, enforces stereo, picks quality. */
export function buildAddonQueryParams(
  manifest: AddonManifest | null,
  tier: AudioQualityTier,
  pickedQuality: string | null,
): URLSearchParams {
  const params = new URLSearchParams();
  if (manifest) {
    for (const setting of manifest.settings) {
      if (setting.key === QUALITY_KEY) continue;
      if (setting.key.toLowerCase() === 'atmos') {
        const offOpt = setting.options.find(
          (o) => STEREO_ATMOS_OFF.test(o.value.trim()) || STEREO_ATMOS_OFF.test(o.label.trim()),
        );
        params.set(setting.key, offOpt?.value ?? '0');
        continue;
      }
      if (setting.defaultValue !== null) params.set(setting.key, setting.defaultValue);
    }
  }

  const options = manifest?.qualityOptions ?? [];
  if (pickedQuality && (options.length === 0 || options.some((o) => o.value === pickedQuality))) {
    params.set(QUALITY_KEY, pickedQuality);
    return params;
  }

  if (options.length > 0) {
    // Match Android AddonClient.kt: for LOSSLESS, pick the addon's first/top declared tier.
    if (tier === 'LOSSLESS') {
      params.set(QUALITY_KEY, options[0]!.value);
      return params;
    }
    const matchOption = (patterns: RegExp[]): string | null => {
      for (const re of patterns) {
        const hit = options.find((o) => re.test(`${o.value} ${o.label}`));
        if (hit) return hit.value;
      }
      return null;
    };
    const chosen =
      tier === 'HIGH'
        ? matchOption([/high|320/i, /aac|mp3|medium/i, /lossless|flac/i])
        : matchOption([/low|128|96|saver/i, /medium|high/i]);
    if (chosen) {
      params.set(QUALITY_KEY, chosen);
      return params;
    }
    params.set(QUALITY_KEY, options[0]!.value);
    return params;
  }

  const qDefault = manifest?.settings.find((s) => s.key === QUALITY_KEY)?.defaultValue;
  if (qDefault) params.set(QUALITY_KEY, qDefault);
  else params.set(QUALITY_KEY, tier.toLowerCase());
  return params;
}

export async function searchAddon(
  source: SourceConfig,
  query: string,
  tier: AudioQualityTier,
  hint?: { title?: string; artist?: string },
): Promise<AddonTrack[]> {
  const base = normalizeBase(source.baseUrl);
  let manifest: AddonManifest | null = manifestCache.get(source.authToken ? `${base}::auth` : base)?.value ?? null;
  if (!manifest) {
    manifest = await fetchManifest(base, false, source.authToken).catch(() => null);
  }
  const params = buildAddonQueryParams(manifest, tier, source.pickedQuality);
  params.set('q', query);
  if (hint?.title) params.set('title', hint.title);
  if (hint?.artist) params.set('artist', hint.artist);

  const url = `${base}/search?${params.toString()}`;
  const cached = searchCache.get(url);
  if (cached && Date.now() - cached.at < SEARCH_TTL_MS) {
    return cached.value;
  }
  return dedupe(`search:${url}`, async () => {
    const res = await fetchJsonRaw(url, source.authToken);
    checkAuthRefusal(res);
    if (res.status < 200 || res.status >= 300) {
      throw new AddonError(`Search HTTP ${res.status}`, res.status);
    }
    const obj = res.data && typeof res.data === 'object' ? (res.data as Record<string, unknown>) : {};
    const rawTracks = Array.isArray(obj.tracks) ? obj.tracks : Array.isArray(res.data) ? res.data : [];
    const tracks = rawTracks.map(parseAddonTrack).filter((t): t is AddonTrack => t !== null);
    searchCache.set(url, { at: Date.now(), value: tracks });
    return tracks;
  });
}

export async function streamAddon(
  source: SourceConfig,
  trackId: string,
  tier: AudioQualityTier,
): Promise<AddonStream | null> {
  const base = normalizeBase(source.baseUrl);
  let manifest: AddonManifest | null = manifestCache.get(source.authToken ? `${base}::auth` : base)?.value ?? null;
  if (!manifest) {
    manifest = await fetchManifest(base, false, source.authToken).catch(() => null);
  }
  const params = buildAddonQueryParams(manifest, tier, source.pickedQuality);
  const url = `${base}/stream/${encodeURIComponent(trackId)}?${params.toString()}`;
  const cached = streamCache.get(url);
  if (cached && Date.now() - cached.at < STREAM_TTL_MS) {
    return cached.value;
  }
  return dedupe(`stream:${url}`, async () => {
    const res = await fetchJsonRaw(url, source.authToken);
    checkAuthRefusal(res);
    if (res.status === 404) return null;
    if (res.status < 200 || res.status >= 300 || !res.data || typeof res.data !== 'object') {
      throw new AddonError(`Stream HTTP ${res.status}`, res.status);
    }
    const stream = parseAddonStream(res.data);
    if (stream.url) streamCache.set(url, { at: Date.now(), value: stream });
    return stream;
  });
}

export type IdentifiedSource =
  | {
      kind: 'addon';
      baseUrl: string;
      suggestedName: string;
      manifest: AddonManifest;
      latencyMs: number;
    }
  | {
      kind: 'module';
      baseUrl: string;
      suggestedName: string;
      moduleCount: number;
      moduleNames: string[];
      latencyMs: number;
    };

/**
 * Auto-detects whether a pasted URL is an HTTP Addon (`/manifest.json` or `/search`)
 * or an Android JS Module Index (`category:*` JSON). Mirrors SourceFormats.kt.
 */
export async function identifySource(rawUrl: string, authToken?: string | null): Promise<IdentifiedSource> {
  const started = performance.now();
  let trimmed = rawUrl.trim();
  if (!trimmed) throw new AddonError('Please enter an addon or module index URL.');
  if (!/^https?:\/\//i.test(trimmed)) trimmed = `https://${trimmed}`;
  const parsedUrl = new URL(trimmed);
  if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
    throw new AddonError('Only http:// and https:// URLs are supported.');
  }

  // Step 0: Direct single `.js` Spine module URL
  if (/\.[cm]?js$/i.test(parsedUrl.pathname)) {
    const bridge = getBridge();
    if (!bridge) throw new AddonError('JS Module sources require BitChord Desktop.');
    const inspected = await bridge.call('module.inspectIndex', { indexUrl: parsedUrl.toString() });
    if (inspected.modules.length === 0) {
      throw new AddonError('The JS file did not export searchTracks or getTrackStreamUrl.');
    }
    return {
      kind: 'module',
      baseUrl: parsedUrl.toString(),
      suggestedName: inspected.modules[0]?.name || parsedUrl.hostname.replace(/^www\./, ''),
      moduleCount: inspected.modules.length,
      moduleNames: inspected.modules.map((m) => m.name),
      latencyMs: Math.round(performance.now() - started),
    };
  }

  // Step 1: Inspect the exact URL directly first (handles `.json` AND extensionless module indexes or manifests)
  const directRes = await fetchJsonRaw(parsedUrl.toString(), authToken).catch(() => null);
  if (directRes) {
    checkAuthRefusal(directRes);
    if (directRes.status >= 200 && directRes.status < 300 && directRes.data && typeof directRes.data === 'object') {
      if (isModuleIndexJson(directRes.data)) {
        const bridge = getBridge();
        if (!bridge) throw new AddonError('JS Module sources require BitChord Desktop.');
        const inspected = await bridge.call('module.inspectIndex', { indexUrl: parsedUrl.toString() });
        if (inspected.modules.length === 0) {
          throw new AddonError('The module index answered but listed no runnable modules.');
        }
        return {
          kind: 'module',
          baseUrl: parsedUrl.toString(),
          suggestedName: parsedUrl.hostname.replace(/^www\./, ''),
          moduleCount: inspected.modules.length,
          moduleNames: inspected.modules.map((m) => m.name),
          latencyMs: Math.round(performance.now() - started),
        };
      }

      const manifest = parseAddonManifest(directRes.data);
      const base = normalizeBase(parsedUrl.toString());
      if (manifest.isPlayable && (manifest.name || manifest.id || manifest.resources.length > 0)) {
        if (manifest.requiresBitChordAuth) {
          const authProbe = await fetchJsonRaw(`${base}/search?q=music`, authToken);
          checkAuthRefusal(authProbe);
        }
        manifestCache.set(authToken ? `${base}::auth` : base, { at: Date.now(), value: manifest });
        return {
          kind: 'addon',
          baseUrl: base,
          suggestedName: manifest.displayName || parsedUrl.hostname.replace(/^www\./, ''),
          manifest,
          latencyMs: Math.round(performance.now() - started),
        };
      }
    }
  }

  // Step 2: Try `{base}/manifest.json`
  const base = normalizeBase(trimmed);
  try {
    const manifest = await fetchManifest(base, true, authToken);
    if (!manifest.isPlayable) {
      throw new AddonError(`"${manifest.displayName || base}" does not advertise search support.`);
    }
    if (manifest.requiresBitChordAuth) {
      const authProbe = await fetchJsonRaw(`${base}/search?q=music`, authToken);
      checkAuthRefusal(authProbe);
    }
    return {
      kind: 'addon',
      baseUrl: base,
      suggestedName: manifest.displayName || parsedUrl.hostname.replace(/^www\./, ''),
      manifest,
      latencyMs: Math.round(performance.now() - started),
    };
  } catch (err) {
    if (err instanceof AddonError && err.status === 401) throw err;
  }

  // Step 3: Fallback — probe `{base}/search?q=music` for manifest-less HTTP Addons
  const probe = await fetchJsonRaw(`${base}/search?q=music`, authToken);
  checkAuthRefusal(probe);
  if (probe.status >= 200 && probe.status < 300 && probe.data && typeof probe.data === 'object') {
    const obj = probe.data as Record<string, unknown>;
    if (Array.isArray(obj.tracks) || Array.isArray(probe.data)) {
      const hostName = parsedUrl.hostname.replace(/^www\./, '');
      const synthetic = parseAddonManifest({ id: hostName, name: hostName, version: '1.0', resources: ['search', 'stream'] });
      manifestCache.set(base, { at: Date.now(), value: synthetic });
      return {
        kind: 'addon',
        baseUrl: base,
        suggestedName: hostName,
        manifest: synthetic,
        latencyMs: Math.round(performance.now() - started),
      };
    }
  }

  throw new AddonError('Could not detect a valid BitChord Addon (/manifest.json or /search) or Android Module Index at this URL.');
}

export function clearAddonCaches(): void {
  manifestCache.clear();
  searchCache.clear();
  streamCache.clear();
  backoffUntil.clear();
}
