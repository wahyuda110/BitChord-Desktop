/**
 * Wire models & local source config for BitChord Addons and Android JS Module Indexes.
 * Ported directly from Android AddonModels.kt, SourceFormats.kt, and ModuleSource.kt.
 */

export type AudioQualityTier = 'LOSSLESS' | 'HIGH' | 'LOW';
export type SourceKind = 'addon' | 'module' | 'jiosaavn';
export type StreamTransport = 'hls' | 'dash' | null;

export interface AddonQualityOption {
  value: string;
  label: string;
}

export interface AddonSetting {
  key: string;
  defaultValue: string | null;
  options: AddonQualityOption[];
}

export interface AddonManifest {
  id: string;
  name: string;
  version: string;
  resources: string[];
  settings: AddonSetting[];
  downloadsAllowed: boolean;
  requiresLosslessOutput: boolean;
  requiresBitChordAuth: boolean;
  qualityOptions: AddonQualityOption[];
  isPlayable: boolean;
  displayName: string;
}

export interface AddonTrack {
  id: string;
  title: string;
  artist: string;
  album: string;
  durationSec: number | null;
  artworkUrl: string | null;
  format: string;
  audioQuality: string;
  audioMode: string | null;
  audioModes: string[];
  isDolbyAtmos: boolean;
  isHiRes: boolean;
  streamURL: string | null;
}

export interface AddonStream {
  url: string;
  format: string;
  quality: string;
  qualityText: string;
  codec: string | null;
  container: string | null;
  transport: StreamTransport;
  isEncrypted: boolean;
  sampleRateHz: number | null;
  bitDepth: number | null;
  bitrateKbps: number | null;
  isDolbyAtmos: boolean;
  isLossless: boolean;
  isHiRes: boolean;
  error: string | null;
}

export interface SourceConfig {
  id: string;
  kind: SourceKind;
  label: string;
  baseUrl: string;
  enabled: boolean;
  pickedQuality: string | null;
  qualityOptions: AddonQualityOption[];
  requiresLosslessOutput: boolean;
  bitchordAuth: boolean;
  authToken?: string | null;
  version?: string;
  moduleCount?: number;
}

export interface SourceHealth {
  state: 'idle' | 'checking' | 'ok' | 'error';
  detail?: string;
  checkedAt?: number;
}

export interface ResolvedExternalStream {
  url: string;
  transport: StreamTransport;
  codec: string | null;
  bitrateKbps: number | null;
  sampleRateHz: number | null;
  bitDepth: number | null;
  isLossless: boolean;
  isHiRes: boolean;
  sourceId: string;
  sourceName: string;
  sourceKind: SourceKind;
  title?: string;
  artist?: string;
  artworkUrl?: string | null;
  durationSec?: number | null;
}

const HI_RES_HINT = /hi[-_ ]?res|24[-_ ]?bit/i;
const ATMOS_HINT = /atmos|dolby|eac3[_-]?joc|ec-?3/i;
const LOSSLESS_HINT = /lossless|flac|alac|hi[-_ ]?res|hires|24[-_ ]?bit|16[-_ ]?bit|wav|pcm/i;
const KBPS_LABEL = /(\d{2,4})\s*kbps/i;
const KHZ_LABEL = /([\d.]+)\s*kHz/i;
const BIT_DEPTH_LABEL = /(\d{1,2})\s*-?\s*bit/i;

export function asFlag(value: unknown): boolean | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value !== 0;
  if (typeof value === 'string') {
    const t = value.trim().toLowerCase();
    if (t === '1' || t === 'true' || t === 'yes' || t === 'on') return true;
    if (t === '0' || t === 'false' || t === 'no' || t === 'off') return false;
    const n = Number(t);
    if (Number.isFinite(n)) return n !== 0;
  }
  return null;
}

export function asQueryValue(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    const s = String(value).trim();
    return s.length > 0 ? s : null;
  }
  return null;
}

export function parseAddonManifest(raw: unknown): AddonManifest {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const id = typeof obj.id === 'string' ? obj.id.trim() : '';
  const name = typeof obj.name === 'string' ? obj.name.trim() : '';
  const version = typeof obj.version === 'string' ? obj.version.trim() : '';
  const resources = Array.isArray(obj.resources)
    ? obj.resources.filter((r): r is string => typeof r === 'string')
    : [];

  const settings: AddonSetting[] = Array.isArray(obj.settings)
    ? obj.settings
        .filter((s): s is Record<string, unknown> => !!s && typeof s === 'object')
        .map((s) => {
          const key = typeof s.key === 'string' ? s.key.trim() : '';
          const defaultValue = asQueryValue(s.default);
          const rawOptions = Array.isArray(s.options) ? s.options : [];
          const seen = new Set<string>();
          const options: AddonQualityOption[] = [];
          for (const opt of rawOptions) {
            if (!opt || typeof opt !== 'object') continue;
            const o = opt as Record<string, unknown>;
            const val = asQueryValue(o.value);
            if (!val || seen.has(val)) continue;
            seen.add(val);
            options.push({ value: val, label: asQueryValue(o.label) ?? val });
          }
          return { key, defaultValue, options };
        })
        .filter((s) => s.key.length > 0)
    : [];

  const qSetting = settings.find((s) => s.key === 'quality');
  const qualityOptions = qSetting && qSetting.options.length > 1 ? qSetting.options : [];
  const isPlayable = resources.length === 0 || resources.some((r) => r.toLowerCase() === 'search');

  return {
    id,
    name,
    version,
    resources,
    settings,
    downloadsAllowed: asFlag(obj.allowDownloads) ?? true,
    requiresLosslessOutput: asFlag(obj.checkValidLossless) ?? false,
    requiresBitChordAuth: asFlag(obj.bitchordAuth) ?? false,
    qualityOptions,
    isPlayable,
    displayName: name || id,
  };
}

export function parseAddonTrack(raw: unknown): AddonTrack | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  const id = typeof o.id === 'string' || typeof o.id === 'number' ? String(o.id).trim() : '';
  const title = typeof o.title === 'string' ? o.title.trim() : '';
  if (!id || !title) return null;

  const artist =
    typeof o.artist === 'string'
      ? o.artist.trim()
      : Array.isArray(o.artists)
        ? o.artists
            .map((a) => (typeof a === 'string' ? a : a && typeof a === 'object' && 'name' in a ? String((a as { name: unknown }).name) : ''))
            .filter(Boolean)
            .join(', ')
        : '';
  const album = typeof o.album === 'string' ? o.album.trim() : '';

  const rawDur = typeof o.duration === 'number' ? o.duration : typeof o.durationMs === 'number' ? o.durationMs / 1000 : Number(o.duration);
  const durationSec = Number.isFinite(rawDur) && rawDur > 0 ? Math.round(rawDur > 10_000 ? rawDur / 1000 : rawDur) : null;

  const artworkUrl =
    (typeof o.artworkURL === 'string' && o.artworkURL.trim()) ||
    (typeof o.albumArtworkURL === 'string' && o.albumArtworkURL.trim()) ||
    (typeof o.cover === 'string' && o.cover.trim()) ||
    null;

  const format = typeof o.format === 'string' ? o.format.trim() : '';
  const audioQuality = typeof o.audioQuality === 'string' ? o.audioQuality.trim() : '';
  const audioMode = typeof o.audioMode === 'string' && o.audioMode.trim() ? o.audioMode.trim() : null;
  const audioModes = Array.isArray(o.audioModes) ? o.audioModes.filter((m): m is string => typeof m === 'string') : [];
  const atmosFlag = o.atmos === true;
  const streamURL = typeof o.streamURL === 'string' && o.streamURL.trim() ? o.streamURL.trim() : null;

  const combined = `${audioQuality} ${audioMode ?? ''} ${audioModes.join(' ')} ${format}`;
  const isDolbyAtmos = atmosFlag || ATMOS_HINT.test(combined);
  const isHiRes = HI_RES_HINT.test(`${audioQuality} ${format}`);

  return {
    id,
    title,
    artist,
    album,
    durationSec,
    artworkUrl,
    format,
    audioQuality,
    audioMode,
    audioModes,
    isDolbyAtmos,
    isHiRes,
    streamURL,
  };
}

export function parseAddonStream(raw: unknown): AddonStream {
  const o = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const url = typeof o.url === 'string' ? o.url.trim() : '';
  const format = typeof o.format === 'string' ? o.format.trim() : '';
  const quality = typeof o.quality === 'string' ? o.quality.trim() : '';
  const streamQuality = typeof o.streamQuality === 'string' ? o.streamQuality.trim() : '';
  const audioQuality = typeof o.audioQuality === 'string' ? o.audioQuality.trim() : '';
  const qualityText = `${quality} ${streamQuality} ${audioQuality} ${format}`.trim();

  const statedCodec =
    ((typeof o.codec === 'string' && o.codec.trim()) || (typeof o.fileCodec === 'string' && o.fileCodec.trim()) || null)?.toLowerCase() ??
    null;
  const statedContainer =
    ((typeof o.container === 'string' && o.container.trim()) ||
      (typeof o.containerFormat === 'string' && o.containerFormat.trim()) ||
      null)?.toLowerCase() ?? null;

  const manifestRaw =
    (typeof o.manifest === 'string' && o.manifest.trim()) ||
    (typeof o.mediaType === 'string' && o.mediaType.trim()) ||
    (format || null);
  let transport: StreamTransport = null;
  if (manifestRaw) {
    const low = manifestRaw.toLowerCase();
    if (low === 'hls' || low === 'm3u8' || low === 'application/x-mpegurl' || low === 'application/vnd.apple.mpegurl') {
      transport = 'hls';
    } else if (low === 'dash' || low === 'mpd' || low === 'application/dash+xml') {
      transport = 'dash';
    }
  }
  if (!transport && url) {
    const lowUrl = url.toLowerCase();
    if (lowUrl.startsWith('data:application/dash+xml')) {
      transport = 'dash';
    } else if (
      lowUrl.startsWith('data:application/vnd.apple.mpegurl') ||
      lowUrl.startsWith('data:application/x-mpegurl')
    ) {
      transport = 'hls';
    } else {
      const pathPart = url.split('?')[0]?.toLowerCase() ?? '';
      if (pathPart.endsWith('.m3u8')) transport = 'hls';
      else if (pathPart.endsWith('.mpd') || pathPart.includes('/dash/')) transport = 'dash';
    }
  }

  let isEncrypted = false;
  if (typeof o.encrypted === 'boolean') {
    isEncrypted = o.encrypted;
  } else if (typeof o.encrypted === 'string') {
    const enc = o.encrypted.trim().toLowerCase();
    isEncrypted = enc.length > 0 && enc !== 'false' && enc !== 'none';
  }

  let sampleRateHz: number | null = null;
  if (typeof o.sampleRate === 'number' && o.sampleRate > 0) {
    sampleRateHz = o.sampleRate < 1000 ? Math.round(o.sampleRate * 1000) : Math.round(o.sampleRate);
  } else {
    const m = KHZ_LABEL.exec(qualityText);
    const parsed = m?.[1] ? Number.parseFloat(m[1]) : NaN;
    if (Number.isFinite(parsed) && parsed > 0) sampleRateHz = Math.round(parsed * 1000);
  }

  let bitDepth: number | null = null;
  if (typeof o.bitDepth === 'number' && o.bitDepth > 0) {
    bitDepth = Math.round(o.bitDepth);
  } else {
    const m = BIT_DEPTH_LABEL.exec(qualityText);
    const parsed = m?.[1] ? Number.parseInt(m[1], 10) : NaN;
    if (Number.isFinite(parsed) && parsed >= 8 && parsed <= 32) bitDepth = parsed;
  }

  let bitrateKbps: number | null = null;
  if (typeof o.bitrate === 'number' && o.bitrate > 0) {
    bitrateKbps = o.bitrate > 3000 ? Math.round(o.bitrate / 1000) : Math.round(o.bitrate);
  } else {
    const m = KBPS_LABEL.exec(qualityText);
    const parsed = m?.[1] ? Number.parseInt(m[1], 10) : NaN;
    if (Number.isFinite(parsed) && parsed > 0) bitrateKbps = parsed;
  }

  const audioMode = typeof o.audioMode === 'string' ? o.audioMode : '';
  const audioModes = Array.isArray(o.audioModes) ? o.audioModes.filter((m): m is string => typeof m === 'string') : [];
  const isDolbyAtmos = ATMOS_HINT.test(`${qualityText} ${audioMode} ${audioModes.join(' ')} ${statedCodec ?? ''}`);

  const codec =
    statedCodec ??
    (LOSSLESS_HINT.test(qualityText) ? 'flac' : null) ??
    (format && format.toLowerCase() !== 'dash' && format.toLowerCase() !== 'hls' ? format.toLowerCase() : null);

  const isLossless =
    LOSSLESS_HINT.test(`${qualityText} ${codec ?? ''} ${statedContainer ?? ''}`) || (bitDepth !== null && bitDepth >= 16);
  const isHiRes =
    HI_RES_HINT.test(`${qualityText} ${codec ?? ''}`) ||
    (bitDepth !== null && bitDepth >= 24) ||
    (sampleRateHz !== null && sampleRateHz > 48_000);

  const error = typeof o.error === 'string' && o.error.trim() ? o.error.trim() : null;

  return {
    url,
    format,
    quality: quality || streamQuality || audioQuality,
    qualityText,
    codec,
    container: statedContainer,
    transport,
    isEncrypted,
    sampleRateHz,
    bitDepth,
    bitrateKbps,
    isDolbyAtmos,
    isLossless,
    isHiRes,
    error,
  };
}

/** Exact port of ModuleSource.malformed — allows http(s) and inline DASH/HLS data: manifests. */
export function isMalformedStreamUrl(url: string): boolean {
  const low = url.trim().toLowerCase();
  if (
    low.startsWith('data:application/dash+xml;base64,') ||
    low.startsWith('data:application/vnd.apple.mpegurl;base64,') ||
    low.startsWith('data:application/x-mpegurl;base64,')
  ) {
    return low.indexOf(',') < 0 || low.slice(low.indexOf(',') + 1).trim().length < 8;
  }
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return true;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return true;
  const schemeEnd = url.indexOf('://');
  if (schemeEnd < 0) return true;
  const originEnd = url.indexOf('/', schemeEnd + 3);
  if (originEnd < 0) return false;
  return url.indexOf(url.slice(0, originEnd), originEnd) >= 0;
}
