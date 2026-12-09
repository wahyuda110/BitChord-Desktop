// web/desktop/src/httpClient.ts — Chromium BoringSSL session.fetch with deterministic header control
import { session } from 'electron';
import * as crypto from 'node:crypto';
import type { HttpResponse } from '@bitchord/shared/bridge';

const INTERNAL_NONCE = crypto.randomUUID();
const H_INTERNAL = 'X-BitChord-Internal';
const H_ORIGIN = 'X-BitChord-Origin';
const H_REFERER = 'X-BitChord-Referer';
const H_COOKIE = 'X-BitChord-Cookie';
const H_OMIT_COOKIE = 'X-BitChord-Omit-Cookie';

export interface DesktopFetchOptions {
  method?: string;
  headers?: Record<string, string>;
  body?: string | Uint8Array | null;
  origin?: string | null;
  referer?: string | null;
  cookieHeader?: string | null;
  useSessionCookies?: boolean;
  timeoutMs?: number;
}

export function setHeaderCI(headers: Record<string, string>, name: string, value: string): void {
  const lower = name.toLowerCase();
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === lower) delete headers[key];
  }
  headers[name] = value;
}

export function removeHeaderCI(headers: Record<string, string>, name: string): void {
  const lower = name.toLowerCase();
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === lower) delete headers[key];
  }
}

function getHeaderCI(headers: Record<string, string>, name: string): string | undefined {
  const lower = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === lower) return value;
  }
  return undefined;
}

/**
 * Applied inside `onBeforeSendHeaders` for main-process `desktopFetch` calls.
 * Returns true if the request belonged to `desktopFetch` and was handled.
 */
export function applyInternalHeaderRules(headers: Record<string, string>): boolean {
  if (getHeaderCI(headers, H_INTERNAL) !== INTERNAL_NONCE) return false;
  const origin = getHeaderCI(headers, H_ORIGIN);
  const referer = getHeaderCI(headers, H_REFERER);
  const cookie = getHeaderCI(headers, H_COOKIE);
  const omitCookie = getHeaderCI(headers, H_OMIT_COOKIE) === '1';

  removeHeaderCI(headers, H_INTERNAL);
  removeHeaderCI(headers, H_ORIGIN);
  removeHeaderCI(headers, H_REFERER);
  removeHeaderCI(headers, H_COOKIE);
  removeHeaderCI(headers, H_OMIT_COOKIE);

  if (origin !== undefined) {
    if (origin === '') removeHeaderCI(headers, 'Origin');
    else setHeaderCI(headers, 'Origin', origin);
  }
  if (referer !== undefined) {
    if (referer === '') removeHeaderCI(headers, 'Referer');
    else setHeaderCI(headers, 'Referer', referer);
  }
  if (omitCookie) {
    removeHeaderCI(headers, 'Cookie');
  } else if (cookie !== undefined) {
    if (cookie === '') removeHeaderCI(headers, 'Cookie');
    else setHeaderCI(headers, 'Cookie', cookie);
  }
  return true;
}

/** Builds a Cookie header string for [url] directly from Electron's persistent Chromium cookie jar. */
export async function sessionCookieHeader(url: string): Promise<string> {
  const cookies = await session.defaultSession.cookies.get({ url });
  return cookies.map((c) => `${c.name}=${c.value}`).join('; ');
}

export async function desktopFetch(url: string, options: DesktopFetchOptions = {}): Promise<Response> {
  const headers: Record<string, string> = { ...(options.headers ?? {}) };
  headers[H_INTERNAL] = INTERNAL_NONCE;

  if (options.origin !== undefined) {
    headers[H_ORIGIN] = options.origin ?? '';
  }
  if (options.referer !== undefined) {
    headers[H_REFERER] = options.referer ?? '';
  }

  if (options.cookieHeader !== undefined) {
    if (options.cookieHeader === null) headers[H_OMIT_COOKIE] = '1';
    else headers[H_COOKIE] = options.cookieHeader;
  } else if (options.useSessionCookies) {
    headers[H_COOKIE] = await sessionCookieHeader(url);
  } else {
    headers[H_OMIT_COOKIE] = '1';
  }

  const init: RequestInit = {
    method: options.method ?? 'GET',
    headers,
    credentials: 'omit',
    ...(options.body != null && { body: options.body as BodyInit }),
    ...(options.timeoutMs && { signal: AbortSignal.timeout(options.timeoutMs) }),
  };

  return session.defaultSession.fetch(url, init);
}

export async function serialiseResponse(response: Response): Promise<HttpResponse> {
  const headers: Record<string, string> = {};
  response.headers.forEach((value, key) => {
    headers[key] = value;
  });
  const type = response.headers.get('content-type') ?? '';
  const textual = /json|text|javascript|xml|html/.test(type) || !type;
  if (textual) {
    return {
      status: response.status,
      headers,
      url: response.url,
      bodyEncoding: 'text',
      body: await response.text(),
    };
  }
  const bytes = Buffer.from(await response.arrayBuffer());
  return {
    status: response.status,
    headers,
    url: response.url,
    bodyEncoding: 'base64',
    body: bytes.toString('base64'),
  };
}
