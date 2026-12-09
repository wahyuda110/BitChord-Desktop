// web/desktop/src/services/lyrics.ts — pre-granted lyrics providers, Apple Music art, and addon.fetch
import type { HttpRequest, HttpResponse } from '@bitchord/shared/bridge';
import { desktopFetch, serialiseResponse } from '../httpClient';

export const LYRIC_ORIGINS = [
  'https://lrc.red',
  'https://lyrics-api.binimum.org',
  'https://lyrics-api.boidu.dev',
  'https://unison.boidu.dev',
  'https://lyricsplus.prjktla.my.id',
  'https://lyricsplus.atomix.one',
  'https://lyricsplus.binimum.org',
  'https://lyricsplus.prjktla.workers.dev',
  'https://lyricsplus-seven.vercel.app',
  'https://lyrics-plus-backend.vercel.app',
  'https://lrclib.net',
  'https://mobileservice.kugou.com',
  'https://lyrics.kugou.com',
  'https://genius.com',
  'https://music.apple.com',
  'https://amp-api.music.apple.com',
] as const;

const ALLOWED_LYRIC_SET = new Set<string>(LYRIC_ORIGINS);

/** All lyric and Apple artwork hosts are natively permitted inside BitChord Desktop. */
export function grantedOrigins(origins: string[]): string[] {
  return origins.filter((o) => ALLOWED_LYRIC_SET.has(o));
}

export async function lyricsFetch(request: HttpRequest): Promise<HttpResponse> {
  const url = new URL(request.url);
  if (!ALLOWED_LYRIC_SET.has(url.origin)) {
    throw Object.assign(new Error(`lyrics.fetch doesn't serve ${url.origin}`), { code: 'forbidden' });
  }
  const isAppleApi = url.hostname === 'amp-api.music.apple.com';
  const body =
    request.body === undefined
      ? null
      : request.bodyEncoding === 'base64'
        ? new Uint8Array(Buffer.from(request.body, 'base64'))
        : request.body;

  const response = await desktopFetch(url.toString(), {
    method: request.method ?? 'GET',
    headers: request.headers ?? {},
    body,
    origin: isAppleApi ? 'https://music.apple.com' : '',
    referer: isAppleApi ? 'https://music.apple.com/' : '',
    cookieHeader: null,
    timeoutMs: 15_000,
  });
  return serialiseResponse(response);
}

/** Addon HTTP proxy for user-configured lossless audio sources & JioSaavn (45s cold-FLAC timeout matching Android). */
export async function addonFetch(request: HttpRequest): Promise<HttpResponse> {
  const url = new URL(request.url);
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw Object.assign(new Error(`addon.fetch doesn't serve protocol ${url.protocol}`), { code: 'forbidden' });
  }
  const body =
    request.body === undefined
      ? null
      : request.bodyEncoding === 'base64'
        ? new Uint8Array(Buffer.from(request.body, 'base64'))
        : request.body;

  const headers: Record<string, string> = { ...(request.headers ?? {}) };
  let explicitCookie: string | null = null;
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === 'cookie') {
      explicitCookie = headers[key] ?? null;
      delete headers[key];
    }
  }

  const response = await desktopFetch(url.toString(), {
    method: request.method ?? 'GET',
    headers,
    body,
    cookieHeader: explicitCookie,
    timeoutMs: 45_000,
  });
  return serialiseResponse(response);
}
