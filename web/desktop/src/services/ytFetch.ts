// web/desktop/src/services/ytFetch.ts — BotGuard GenerateIT, signed InnerTube, and play-history stats
import type { HttpResponse, YtFetchParams } from '@bitchord/shared/bridge';
import { desktopFetch, serialiseResponse } from '../httpClient';
import { activeIdentity, MUSIC_ORIGIN, signedFetch, SignedOutError } from './ytAuth';

const ALLOWED = [/^https:\/\/www\.youtube\.com\/api\/jnn\//];
const ALLOWED_SIGNED = [/^https:\/\/(music|www)\.youtube\.com\/youtubei\/v1\//];
const STATS = /^https:\/\/(s|music|www)\.youtube\.com\/api\/stats\/(playback|watchtime|atr)(\?|$)/;
const IDENTITY_HEADERS = new Set(['authorization', 'cookie', 'x-goog-authuser', 'x-goog-pageid', 'x-origin', 'origin', 'referer']);

function decodeBody(request: YtFetchParams): string | Uint8Array | undefined {
  if (request.body === undefined) return undefined;
  return request.bodyEncoding === 'base64' ? new Uint8Array(Buffer.from(request.body, 'base64')) : request.body;
}

function forbidden(url: string): Error {
  const { origin, pathname } = new URL(url);
  return Object.assign(new Error(`yt.fetch doesn't serve ${origin}${pathname}`), { code: 'forbidden' });
}

export async function ytFetch(request: YtFetchParams): Promise<HttpResponse> {
  if (request.auth) return signedYtFetch(request);
  if (!ALLOWED.some((pattern) => pattern.test(request.url))) throw forbidden(request.url);

  const response = await desktopFetch(request.url, {
    method: request.method ?? 'GET',
    headers: request.headers ?? {},
    body: decodeBody(request) ?? null,
    origin: 'https://www.youtube.com',
    referer: 'https://www.youtube.com/',
    cookieHeader: null,
    timeoutMs: 25_000,
  });
  return serialiseResponse(response);
}

async function signedYtFetch(request: YtFetchParams): Promise<HttpResponse> {
  const stats = STATS.test(request.url) && (request.method ?? 'GET') === 'GET';
  if (!stats && !ALLOWED_SIGNED.some((pattern) => pattern.test(request.url))) throw forbidden(request.url);
  const identity = await activeIdentity();
  if (!identity) throw new SignedOutError('Not signed in to YouTube Music.');

  const headers: Record<string, string> = {};
  for (const [key, value] of Object.entries(request.headers ?? {})) {
    if (!IDENTITY_HEADERS.has(key.toLowerCase())) headers[key] = value;
  }

  const response = await signedFetch(
    request.url,
    {
      method: request.method ?? 'GET',
      headers,
      body: decodeBody(request) ?? null,
    },
    identity,
    stats ? MUSIC_ORIGIN : undefined,
  );
  return serialiseResponse(response);
}
