/**
 * @morbit/bitchord-addon-bridge — isolated protocol models and helpers for Bitchord Live Streaming Addons.
 * Keeps Bitchord's live-stream runtime completely decoupled from Mornye's download/vault runtime.
 */

export type AudioQualityTier = 'LOSSLESS' | 'HIGH' | 'LOW';
export type SourceKind = 'addon' | 'module';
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

export const BITCHORD_UPSTREAM_REPO = 'https://github.com/kushagrasinghx/BitChord';

export function normalizeBitchordBase(raw: string): string {
  let s = raw.trim();
  if (!/^https?:\/\//i.test(s) && s.includes('.')) s = `https://${s}`;
  const u = new URL(s);
  if (u.protocol !== 'http:' && u.protocol !== 'https:') {
    throw new Error('URL must start with http:// or https://');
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

export function isMalformedStreamUrl(url: string): boolean {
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
