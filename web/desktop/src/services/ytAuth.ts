// web/desktop/src/services/ytAuth.ts — YouTube Music session & SAPISIDHASH signing over Electron cookies
import { session } from 'electron';
import * as crypto from 'node:crypto';
import type { YtAccount, YtAuthState, YtChannel } from '@bitchord/shared/bridge';
import { desktopFetch, sessionCookieHeader } from '../httpClient';
import { decryptSecret, encryptSecret, getStore, removeStore, setStore, type EncryptedBlob } from '../store';

export const MUSIC_ORIGIN = 'https://music.youtube.com';

const SIGNING_COOKIES = ['SAPISID', '__Secure-3PAPISID', '__Secure-1PAPISID'];
const SESSION_COOKIES = new Set([...SIGNING_COOKIES, 'SID', '__Secure-1PSID', '__Secure-3PSID']);
const WEB_REMIX_VERSION = '1.20251006.03.00';
const MAX_LOGINS = 10;
const ACCOUNTS_TTL_MS = 10 * 60_000;
const PREFS_KEY = 'yt.prefs';
const COOKIE_KEY = 'yt.cookieHeader';

interface Prefs {
  connected: boolean;
  selectedChannelId: string | null;
}

interface Identity {
  authUser: string;
  pageId: string | null;
}

interface StoredChannel extends YtChannel {
  authUser: string;
  pageId: string | null;
  selectedOnWeb: boolean;
}

interface StoredAccount extends Omit<YtAccount, 'channels'> {
  channels: StoredChannel[];
}

interface Accounts {
  list: StoredAccount[];
  webIndex: string | null;
}

export class SignedOutError extends Error {
  readonly code = 'unauthenticated';
}

function loadPrefs(): Prefs {
  const stored = getStore<Partial<Prefs>>(PREFS_KEY);
  return {
    connected: stored?.connected ?? true,
    selectedChannelId: stored?.selectedChannelId ?? null,
  };
}

function savePrefs(change: Partial<Prefs>): void {
  setStore(PREFS_KEY, { ...loadPrefs(), ...change });
}

function parseCookieValue(cookieHeader: string, names: readonly string[]): string | null {
  const map = new Map<string, string>();
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k && v) map.set(k, v);
  }
  for (const name of names) {
    const val = map.get(name);
    if (val) return val;
  }
  return null;
}

function storedCookieHeader(): string | null {
  const raw = getStore<EncryptedBlob | string>(COOKIE_KEY);
  const decrypted = decryptSecret(raw)?.trim();
  return decrypted ? decrypted : null;
}

async function cookieHeaderFor(url: string): Promise<string> {
  const stored = storedCookieHeader();
  if (stored) return stored;
  return sessionCookieHeader(url);
}

async function signingSecret(): Promise<string | null> {
  const stored = storedCookieHeader();
  if (stored) {
    const secret = parseCookieValue(stored, SIGNING_COOKIES);
    if (secret) return secret;
  }
  for (const name of SIGNING_COOKIES) {
    const list = await session.defaultSession.cookies.get({ url: `${MUSIC_ORIGIN}/`, name }).catch(() => []);
    const value = list[0]?.value;
    if (value) return value;
  }
  return null;
}

/** Normalizes and persists a YouTube Music cookie header captured via system browser or manual paste. */
export async function adoptCapturedCookieHeader(rawInput: string): Promise<YtAuthState> {
  const cleaned = rawInput
    .replace(/^cookie:\s*/i, '')
    .replace(/\r?\n/g, ' ')
    .trim();
  if (!cleaned || !parseCookieValue(cleaned, SIGNING_COOKIES)) {
    throw new Error('Cookie tidak berisi sesi YouTube Music yang valid (SAPISID / __Secure-3PAPISID tidak ditemukan).');
  }
  setStore(COOKIE_KEY, encryptSecret(cleaned));
  savePrefs({ connected: true });
  invalidateAccounts();
  return authState(true);
}

export function clearStoredCookies(): void {
  removeStore(COOKIE_KEY);
  invalidateAccounts();
}

function sapisidHash(secret: string, origin: string): string {
  const timestamp = Math.floor(Date.now() / 1000);
  const hex = crypto.createHash('sha1').update(`${timestamp} ${secret} ${origin}`).digest('hex');
  return `SAPISIDHASH ${timestamp}_${hex}`;
}

export async function signedFetch(
  url: string,
  init: { method?: string; headers?: Record<string, string>; body?: string | Uint8Array | null },
  identity: Identity,
  signAs?: string,
): Promise<Response> {
  const secret = await signingSecret();
  if (!secret) throw new SignedOutError('Not signed in to YouTube Music.');
  const origin = signAs ?? new URL(url).origin;
  const headers: Record<string, string> = { ...(init.headers ?? {}) };
  headers['Authorization'] = sapisidHash(secret, origin);
  headers['X-Goog-AuthUser'] = identity.authUser;
  headers['X-Origin'] = origin;
  if (identity.pageId) headers['X-Goog-PageId'] = identity.pageId;
  else delete headers['X-Goog-PageId'];

  const cookieHeader = await cookieHeaderFor(url);

  return desktopFetch(url, {
    method: init.method ?? 'GET',
    headers,
    body: init.body ?? null,
    origin,
    referer: `${origin}/`,
    cookieHeader,
    timeoutMs: 25_000,
  });
}

async function musicApi(endpoint: string, identity: Identity): Promise<unknown> {
  const response = await signedFetch(
    `${MUSIC_ORIGIN}/youtubei/v1/${endpoint}?prettyPrint=false`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Youtube-Client-Name': '67',
        'X-Youtube-Client-Version': WEB_REMIX_VERSION,
      },
      body: JSON.stringify({
        context: {
          client: { clientName: 'WEB_REMIX', clientVersion: WEB_REMIX_VERSION, hl: 'en', gl: 'US' },
          user: {},
        },
      }),
    },
    identity,
  );
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

type Json = Record<string, unknown>;

function renderers(root: unknown, key: string, out: Json[] = []): Json[] {
  if (Array.isArray(root)) {
    for (const item of root) renderers(item, key, out);
  } else if (root && typeof root === 'object') {
    for (const [k, v] of Object.entries(root)) {
      if (k === key && v && typeof v === 'object' && !Array.isArray(v)) out.push(v as Json);
      else renderers(v, key, out);
    }
  }
  return out;
}

function findString(root: unknown, key: string): string | null {
  if (Array.isArray(root)) {
    for (const item of root) {
      const found = findString(item, key);
      if (found) return found;
    }
  } else if (root && typeof root === 'object') {
    for (const [k, v] of Object.entries(root)) {
      if (k === key && typeof v === 'string' && v) return v;
      const found = findString(v, key);
      if (found) return found;
    }
  }
  return null;
}

function text(node: unknown): string {
  const n = node as { runs?: { text?: string }[]; simpleText?: string } | undefined;
  if (n?.runs) return n.runs.map((r) => r.text ?? '').join('');
  return n?.simpleText ?? '';
}

function photo(item: Json): string | null {
  const thumbnails = (item.accountPhoto as { thumbnails?: { url?: string }[] } | undefined)?.thumbnails;
  return thumbnails?.at(-1)?.url ?? null;
}

function channelId(authUser: string, pageId: string | null): string {
  return `${authUser}:${pageId ?? 'own'}`;
}

function parseChannels(root: unknown, authUser: string): StoredChannel[] {
  const channels: StoredChannel[] = [];
  for (const item of renderers(root, 'accountItem')) {
    const name = text(item.accountName);
    if (!name) continue;
    const pageId = findString(item, 'pageId');
    const handle = text(item.channelHandle) || text(item.accountByline) || null;
    const id = channelId(authUser, pageId);
    if (channels.some((c) => c.id === id)) continue;
    channels.push({
      id,
      name,
      handle,
      avatarUrl: photo(item),
      brand: pageId !== null,
      authUser,
      pageId,
      selectedOnWeb: item.isSelected === true,
    });
  }
  return channels;
}

let problem: string | null = null;

function describeEmpty(endpoint: string, body: unknown): string {
  const services =
    (body as { responseContext?: { serviceTrackingParams?: { params?: Json[] }[] } })?.responseContext
      ?.serviceTrackingParams ?? [];
  const loggedIn = services.flatMap((s) => s.params ?? []).find((p) => p.key === 'logged_in')?.value;
  if (loggedIn === '0') return `${endpoint}: YouTube answered as if signed out`;
  const keys = body && typeof body === 'object' ? Object.keys(body).join(', ') : typeof body;
  return `${endpoint}: no account in the answer (${keys})`;
}

async function readLogin(authUser: string): Promise<{ account: StoredAccount | null; why: string | null }> {
  const identity = { authUser, pageId: null };
  let header: Json | undefined;
  try {
    const menu = await musicApi('account/account_menu', identity);
    header = renderers(menu, 'activeAccountHeaderRenderer')[0];
    if (!header) return { account: null, why: describeEmpty('account_menu', menu) };
  } catch (error) {
    return { account: null, why: `account_menu: ${error instanceof Error ? error.message : String(error)}` };
  }

  const name = text(header.accountName) || 'YouTube Music';
  const email = text(header.email) || null;
  const handle = text(header.channelHandle) || null;
  const avatarUrl = photo(header);
  let channels: StoredChannel[] = [];
  try {
    channels = parseChannels(await musicApi('account/accounts_list', identity), authUser);
  } catch {
    // Switcher may be omitted for single-channel accounts.
  }
  if (!channels.length) {
    channels = [
      {
        id: channelId(authUser, null),
        name,
        handle: handle ?? email,
        avatarUrl,
        brand: false,
        authUser,
        pageId: null,
        selectedOnWeb: true,
      },
    ];
  }
  return { account: { authUser, name, email, avatarUrl, channels }, why: null };
}

async function webSessionIndex(): Promise<string | null> {
  try {
    const response = await signedFetch(`${MUSIC_ORIGIN}/`, { headers: { Accept: 'text/html' } }, { authUser: '0', pageId: null });
    const html = await response.text();
    return /"SESSION_INDEX":"?(\d+)/.exec(html)?.[1] ?? null;
  } catch {
    return null;
  }
}

async function readAccounts(): Promise<Accounts> {
  problem = null;
  const [results, webIndex] = await Promise.all([
    Promise.all(Array.from({ length: MAX_LOGINS }, (_, i) => readLogin(String(i)))),
    webSessionIndex(),
  ]);
  const list: StoredAccount[] = [];
  const seen = new Set<string>();
  for (const { account } of results) {
    if (!account) continue;
    const key = account.email ?? `${account.name}|${account.channels.map((c) => c.id.split(':')[1]).join(',')}`;
    if (seen.has(key)) continue;
    seen.add(key);
    list.push(account);
  }
  if (!list.length) {
    problem = results[Number(webIndex ?? 0)]?.why ?? results[0]?.why ?? 'no signed-in Google account found';
  }
  return { list, webIndex };
}

let cache: (Accounts & { at: number }) | null = null;
let reading: Promise<Accounts> | null = null;

async function accounts(refresh: boolean): Promise<Accounts> {
  if (!refresh && cache && Date.now() - cache.at < ACCOUNTS_TTL_MS) return cache;
  reading ??= readAccounts()
    .then((read) => {
      cache = { ...read, at: Date.now() };
      return read;
    })
    .finally(() => {
      reading = null;
    });
  return reading;
}

export function invalidateAccounts(): void {
  cache = null;
}

export function isSessionCookie(cookie: { name: string; domain?: string }): boolean {
  const domain = (cookie.domain ?? '').replace(/^\./, '');
  return SESSION_COOKIES.has(cookie.name) && /(^|\.)youtube\.com$/.test(domain);
}

function chooseChannel({ list, webIndex }: Accounts, selectedId: string | null): StoredChannel | null {
  const all = list.flatMap((a) => a.channels);
  const web = list.find((a) => a.authUser === webIndex) ?? list[0];
  return (
    all.find((c) => c.id === selectedId) ??
    web?.channels.find((c) => c.selectedOnWeb) ??
    web?.channels[0] ??
    null
  );
}

function publicChannel({ id, name, handle, avatarUrl, brand }: StoredChannel): YtChannel {
  return { id, name, handle, avatarUrl, brand };
}

export async function authState(refresh = false): Promise<YtAuthState> {
  const prefs = loadPrefs();
  const browserSignedIn = (await signingSecret()) !== null;
  if (!browserSignedIn || !prefs.connected) {
    return { browserSignedIn, connected: prefs.connected, signedIn: false, accounts: [], active: null, problem: null };
  }
  const read = await accounts(refresh);
  const active = chooseChannel(read, prefs.selectedChannelId);
  return {
    browserSignedIn,
    connected: true,
    signedIn: active !== null,
    problem: active ? null : problem,
    accounts: read.list.map((a) => ({ ...a, channels: a.channels.map(publicChannel) })),
    active: active ? { ...publicChannel(active), authUser: active.authUser } : null,
  };
}

export async function activeIdentity(): Promise<Identity | null> {
  const prefs = loadPrefs();
  if (!prefs.connected || (await signingSecret()) === null) return null;
  const active = chooseChannel(await accounts(false), prefs.selectedChannelId);
  return active ? { authUser: active.authUser, pageId: active.pageId } : null;
}

export async function selectChannel(id: string): Promise<YtAuthState> {
  const { list } = await accounts(false);
  if (!list.some((a) => a.channels.some((c) => c.id === id))) {
    throw new Error(`No channel ${id} in this session`);
  }
  savePrefs({ selectedChannelId: id });
  return authState();
}

export async function setConnected(connected: boolean): Promise<YtAuthState> {
  savePrefs({ connected });
  return authState(connected);
}
