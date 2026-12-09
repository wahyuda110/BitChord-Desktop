// web/desktop/src/services/spotify.ts — Spotify web-player TOTP tokens, Pathfinder queries & Canvas
import { session } from 'electron';
import * as crypto from 'node:crypto';
import {
  parseSpotifyUrlOrUri,
  type SpotifyAlbum,
  type SpotifyAlbumDetail,
  type SpotifyArtist,
  type SpotifyAuthState,
  type SpotifyCatalogSearch,
  type SpotifyPage,
  type SpotifyPlaylist,
  type SpotifyTrack,
} from '@bitchord/shared/bridge';
export { parseSpotifyUrlOrUri };
import { desktopFetch } from '../httpClient';
import { getStore, setStore } from '../store';

const WEB_PLAYER = 'https://open.spotify.com';
const CDN = 'https://open.spotifycdn.com/cdn/build/web-player/';
const PATHFINDER = 'https://api-partner.spotify.com/pathfinder/v2/query';
const CLIENT_TOKEN = 'https://clienttoken.spotify.com/v1/clienttoken';

type Operation = 'libraryV3' | 'fetchPlaylist' | 'fetchLibraryTracks' | 'canvas' | 'searchTracks' | 'profileAttributes';
type OptionalOperation = 'searchDesktop' | 'searchPlaylists' | 'searchAlbums' | 'searchArtists' | 'getAlbum';

const KNOWN_HASHES: Record<Operation, string> = {
  libraryV3: '390c78e5b951029bad359785e69b07b536a509c581cbcd0aded5e5067f187455',
  fetchPlaylist: '21ea11a6ac75a5f3e01fd365d29c18e0a4a8b7dc09f89bbb5d73910190c6acaf',
  fetchLibraryTracks: '087278b20b743578a6262c2b0b4bcd20d879c503cc359a2285baf083ef944240',
  canvas: '575138ab27cd5c1b3e54da54d0a7cc8d85485402de26340c2145f0f6bb5e7a9f',
  searchTracks: 'b02683192a98dde7966b5e6655a79eeb62713eab703eda9902c932818dd52751',
  profileAttributes: '08ffb4730af3746e04a8301396f20875dbbce10c75243803091a9274eacc8ac0',
};
const OPERATIONS = Object.keys(KNOWN_HASHES) as Operation[];
const OPTIONAL_OPERATIONS: OptionalOperation[] = [
  'searchDesktop',
  'searchPlaylists',
  'searchAlbums',
  'searchArtists',
  'getAlbum',
];

const KNOWN_SECRET = {
  version: 61,
  codes: [44, 55, 47, 42, 70, 40, 34, 114, 76, 74, 50, 111, 120, 97, 75, 76, 94, 102, 43, 69, 49, 120, 118, 80, 64, 78],
};

export const LIKED_ID = 'liked';
const LIKED_COVER = 'https://misc.scdn.co/liked-songs/liked-songs-640.png';
const FOUND_TTL_MS = 12 * 60 * 60_000;
const MISSED_TTL_MS = 30 * 60_000;
const WEB_PLAYER_KEY = 'spotify.webPlayer.v2';
const PREFS_KEY = 'spotify.prefs';
const DEVICE_ID_KEY = 'spotify.deviceId';

export class SpotifyAuthError extends Error {
  readonly code = 'unauthenticated';
}

interface WebPlayer {
  clientVersion: string;
  secret: { version: number; codes: number[] };
  hashes: Record<Operation, string>;
  optionalHashes: Partial<Record<OptionalOperation, string>>;
  complete: boolean;
  at: number;
}

let webPlayerCache: WebPlayer | null = null;

function unescapeJs(body: string): string {
  return body.replace(/\\(u\{[0-9a-fA-F]+\}|u[0-9a-fA-F]{4}|x[0-9a-fA-F]{2}|[\s\S])/g, (_, esc: string) => {
    if (esc[0] === 'u') return String.fromCodePoint(parseInt(esc.replace(/[u{}]/g, ''), 16));
    if (esc[0] === 'x') return String.fromCharCode(parseInt(esc.slice(1), 16));
    return ({ n: '\n', r: '\r', t: '\t', b: '\b', f: '\f', v: '\v', 0: '\0' } as Record<string, string>)[esc] ?? esc;
  });
}

function secretsIn(script: string): { version: number; codes: number[] }[] {
  return [...script.matchAll(/\{secret:(['"])((?:\\.|(?!\1).)*)\1,version:(\d+)\}/g)]
    .map((m) => ({ version: Number(m[3]), codes: [...unescapeJs(m[2]!)].map((c) => c.charCodeAt(0)) }))
    .sort((a, b) => b.version - a.version);
}

function queryHashIn(script: string, operation: string): string | null {
  return script.match(new RegExp(`["']${operation}["']\\s*,\\s*["']query["']\\s*,\\s*["']([0-9a-f]{64})["']`))?.[1] ?? null;
}

async function fetchText(url: string): Promise<string | null> {
  try {
    const response = await desktopFetch(url, { cookieHeader: null, timeoutMs: 20_000 });
    return response.ok ? await response.text() : null;
  } catch {
    return null;
  }
}

async function fetchNamedChunk(bundle: string, chunkName: string): Promise<string> {
  const escaped = chunkName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const chunkId = bundle.match(new RegExp(`(\\d+):"${escaped}"`))?.[1];
  if (!chunkId) return '';
  for (const [, part] of bundle.matchAll(new RegExp(`\\b${chunkId}:"([0-9a-f]{8})"`, 'g'))) {
    const text = (await fetchText(`${CDN}${chunkName}.${part}.js`)) ?? '';
    if (text) return text;
  }
  return '';
}

async function readWebPlayer(): Promise<WebPlayer> {
  const html = (await fetchText(`${WEB_PLAYER}/`)) ?? '';
  let clientVersion = '';
  const configMatch = html.match(/<script id="appServerConfig" type="text\/plain">([^<]+)<\/script>/)?.[1];
  if (configMatch) {
    try {
      clientVersion = (JSON.parse(Buffer.from(configMatch, 'base64').toString('utf8')) as { clientVersion?: string }).clientVersion ?? '';
    } catch {
      /* ignore */
    }
  }
  const bundleUrl = html.match(/https:\/\/open\.spotifycdn\.com\/cdn\/build\/web-player\/web-player\.[0-9a-f]+\.js/)?.[0];
  const bundle = bundleUrl ? ((await fetchText(bundleUrl)) ?? '') : '';
  const [searchChunk, albumChunk] = await Promise.all([
    fetchNamedChunk(bundle, 'xpui-routes-search'),
    fetchNamedChunk(bundle, 'xpui-routes-album'),
  ]);
  const scripts = [bundle, searchChunk, albumChunk];
  const findHash = (op: string): string | null => {
    for (const s of scripts) {
      if (!s) continue;
      const h = queryHashIn(s, op);
      if (h) return h;
    }
    return null;
  };
  const secret = secretsIn(bundle)[0];
  const found = Object.fromEntries(OPERATIONS.map((op) => [op, findHash(op)]));
  const optionalHashes: Partial<Record<OptionalOperation, string>> = {};
  for (const op of OPTIONAL_OPERATIONS) {
    const h = findHash(op);
    if (h) optionalHashes[op] = h;
  }
  const complete = !!secret && !!clientVersion && OPERATIONS.every((op) => found[op]);
  return {
    clientVersion: clientVersion || '1.2.77.0',
    secret: secret ?? KNOWN_SECRET,
    hashes: Object.fromEntries(OPERATIONS.map((op) => [op, found[op] ?? KNOWN_HASHES[op]])) as Record<Operation, string>,
    optionalHashes,
    complete,
    at: Date.now(),
  };
}

async function webPlayer(force = false): Promise<WebPlayer> {
  if (!force) {
    webPlayerCache ??= getStore<WebPlayer>(WEB_PLAYER_KEY) ?? null;
    const cached = webPlayerCache;
    if (cached && Date.now() - cached.at < (cached.complete ? FOUND_TTL_MS : MISSED_TTL_MS)) return cached;
  }
  webPlayerCache = await readWebPlayer();
  setStore(WEB_PLAYER_KEY, webPlayerCache);
  return webPlayerCache;
}

function totp(codes: number[], epochMs: number): string {
  const key = Buffer.from(codes.map((code, i) => code ^ ((i % 33) + 9)).join(''), 'utf8');
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(epochMs / 1000 / 30)), 0);
  const hash = crypto.createHmac('sha1', key).update(counter).digest();
  const offset = hash[hash.length - 1]! & 0x0f;
  const binary =
    ((hash[offset]! & 0x7f) << 24) | (hash[offset + 1]! << 16) | (hash[offset + 2]! << 8) | hash[offset + 3]!;
  return String(binary % 1_000_000).padStart(6, '0');
}

interface AccessToken {
  token: string;
  expiresAt: number;
  clientId: string | null;
  cookie: string;
}

let access: AccessToken | null = null;
let anonAccess: AccessToken | null = null;
let client: { token: string; expiresAt: number } | null = null;
let retryAfter = 0;
const RETRY_MS = 60_000;
let minting: Promise<AccessToken> | null = null;
let mintingAnon: Promise<AccessToken> | null = null;
let deviceId: string | null = null;
let profileCache: { name: string; avatarUrl: string | null } | null = null;

function invalidateTokens(): void {
  access = null;
  anonAccess = null;
  client = null;
}

async function getSpDcCookie(): Promise<string | null> {
  const list = await session.defaultSession.cookies.get({ url: `${WEB_PLAYER}/`, name: 'sp_dc' }).catch(() => []);
  return list[0]?.value ?? null;
}

function loadPrefs(): { connected: boolean } {
  const stored = getStore<{ connected?: boolean }>(PREFS_KEY);
  return { connected: stored?.connected ?? true };
}

function getDeviceId(): string {
  if (deviceId) return deviceId;
  const stored = getStore<string>(DEVICE_ID_KEY);
  deviceId = stored ?? crypto.randomUUID().replaceAll('-', '');
  if (!stored) setStore(DEVICE_ID_KEY, deviceId);
  return deviceId;
}

async function accessToken(allowAnonymous = false): Promise<AccessToken> {
  const cookie = await getSpDcCookie();
  if (access && access.cookie !== cookie) invalidateSession();
  if (cookie && loadPrefs().connected) {
    if (access && Date.now() < access.expiresAt - 30_000) return access;
    try {
      minting ??= mint().finally(() => {
        minting = null;
      });
      return await minting;
    } catch (err) {
      if (!allowAnonymous) throw err;
    }
  } else if (!allowAnonymous) {
    if (!loadPrefs().connected) throw new SpotifyAuthError('Spotify is disconnected');
    throw new SpotifyAuthError('Not signed in to Spotify');
  }
  if (anonAccess && Date.now() < anonAccess.expiresAt - 30_000) return anonAccess;
  mintingAnon ??= mintAnonymous().finally(() => {
    mintingAnon = null;
  });
  return mintingAnon;
}

async function mintAnonymous(): Promise<AccessToken> {
  for (const force of [false, true]) {
    const player = await webPlayer(force);
    const code = totp(player.secret.codes, Date.now());
    const query = new URLSearchParams({
      reason: 'init',
      productType: 'web-player',
      totp: code,
      totpServer: code,
      totpVer: String(player.secret.version),
    });
    const response = await desktopFetch(`${WEB_PLAYER}/api/token?${query}`, {
      origin: WEB_PLAYER,
      referer: `${WEB_PLAYER}/`,
      cookieHeader: null,
      timeoutMs: 20_000,
    });
    const body = (await response.json().catch(() => ({}))) as {
      accessToken?: string;
      accessTokenExpirationTimestampMs?: number;
      clientId?: string;
      totpVerExpired?: string;
    };
    if (body.totpVerExpired && !force) continue;
    if (body.accessToken) {
      anonAccess = {
        token: body.accessToken,
        expiresAt: body.accessTokenExpirationTimestampMs ?? Date.now() + 3_600_000,
        clientId: body.clientId ?? null,
        cookie: '',
      };
      return anonAccess;
    }
    if (force) break;
  }
  throw new Error('Could not obtain anonymous Spotify web-player token');
}

async function mint(): Promise<AccessToken> {
  if (!loadPrefs().connected) throw new SpotifyAuthError('Spotify is disconnected');
  const cookie = await getSpDcCookie();
  if (!cookie) throw new SpotifyAuthError('Not signed in to Spotify');
  if (Date.now() < retryAfter) throw new SpotifyAuthError('Spotify would not mint a token; trying again shortly');

  for (const force of [false, true]) {
    const player = await webPlayer(force);
    const code = totp(player.secret.codes, Date.now());
    const query = new URLSearchParams({
      reason: 'init',
      productType: 'web-player',
      totp: code,
      totpServer: code,
      totpVer: String(player.secret.version),
    });
    const response = await desktopFetch(`${WEB_PLAYER}/api/token?${query}`, {
      origin: WEB_PLAYER,
      referer: `${WEB_PLAYER}/`,
      cookieHeader: `sp_dc=${cookie}`,
      timeoutMs: 20_000,
    });
    const body = (await response.json().catch(() => ({}))) as {
      accessToken?: string;
      accessTokenExpirationTimestampMs?: number;
      clientId?: string;
      isAnonymous?: boolean;
      totpVerExpired?: string;
    };
    if (body.totpVerExpired && !force) continue;
    if (response.status === 401) throw new SpotifyAuthError('Your Spotify session has expired. Sign in again.');
    if (body.isAnonymous) throw new SpotifyAuthError('Not signed in to Spotify');
    if (body.accessToken) {
      access = {
        token: body.accessToken,
        expiresAt: body.accessTokenExpirationTimestampMs ?? Date.now() + 3_600_000,
        clientId: body.clientId ?? null,
        cookie,
      };
      return access;
    }
    if (force) break;
  }
  retryAfter = Date.now() + RETRY_MS;
  throw new SpotifyAuthError('Spotify would not mint a token');
}

async function clientToken(allowAnonymous = false): Promise<string | null> {
  if (client && Date.now() < client.expiresAt - 30_000) return client.token;
  const bearer = await accessToken(allowAnonymous);
  if (!bearer.clientId) return null;
  const player = await webPlayer();
  try {
    const response = await desktopFetch(CLIENT_TOKEN, {
      method: 'POST',
      origin: WEB_PLAYER,
      referer: `${WEB_PLAYER}/`,
      cookieHeader: null,
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        client_data: {
          client_version: player.clientVersion,
          client_id: bearer.clientId,
          js_sdk_data: {
            device_brand: 'unknown',
            device_model: 'unknown',
            os: 'windows',
            os_version: 'unknown',
            device_id: getDeviceId(),
            device_type: 'computer',
          },
        },
      }),
      timeoutMs: 15_000,
    });
    const body = (await response.json()) as {
      response_type?: string;
      granted_token?: { token?: string; expires_after_seconds?: number };
    };
    if (body.response_type !== 'RESPONSE_GRANTED_TOKEN_RESPONSE' || !body.granted_token?.token) return null;
    client = {
      token: body.granted_token.token,
      expiresAt: Date.now() + (body.granted_token.expires_after_seconds ?? 3600) * 1000,
    };
    return client.token;
  } catch {
    return null;
  }
}

type Json = Record<string, unknown>;

async function gql(operation: Operation, variables: Json, retried = false, allowAnonymous = false): Promise<Json> {
  const bearer = await accessToken(allowAnonymous);
  const player = await webPlayer();
  const clientTok = await clientToken(allowAnonymous);
  const response = await desktopFetch(PATHFINDER, {
    method: 'POST',
    origin: WEB_PLAYER,
    referer: `${WEB_PLAYER}/`,
    cookieHeader: null,
    headers: {
      Authorization: `Bearer ${bearer.token}`,
      Accept: 'application/json',
      'Content-Type': 'application/json;charset=UTF-8',
      'App-Platform': 'WebPlayer',
      ...(clientTok && { 'Client-Token': clientTok }),
    },
    body: JSON.stringify({
      variables,
      operationName: operation,
      extensions: { persistedQuery: { version: 1, sha256Hash: player.hashes[operation] } },
    }),
    timeoutMs: 20_000,
  });
  if (response.status === 401 && !retried) {
    invalidateTokens();
    return gql(operation, variables, true, allowAnonymous);
  }
  const body = (await response.json().catch(() => null)) as Json | null;
  const errors = (body?.errors as { message?: string }[] | undefined)?.map((e) => e.message ?? '') ?? [];
  if (errors.some((m) => /PersistedQueryNotFound/i.test(m)) && !retried) {
    await webPlayer(true);
    return gql(operation, variables, true, allowAnonymous);
  }
  if (!response.ok) throw new Error(`Spotify ${operation} failed (${response.status})`);
  if (!body) throw new Error(`Spotify ${operation} answered with something other than JSON`);
  if (errors.length && !body.data) throw new Error(errors.join('; '));
  return body;
}

async function gqlOptional(
  operation: OptionalOperation,
  variables: Json,
  retried = false,
  allowAnonymous = true,
): Promise<Json | null> {
  let player = await webPlayer();
  let hash = player.optionalHashes?.[operation];
  if (!hash && !retried) {
    player = await webPlayer(true);
    hash = player.optionalHashes?.[operation];
  }
  if (!hash) return null;
  const bearer = await accessToken(allowAnonymous);
  const clientTok = await clientToken(allowAnonymous);
  const response = await desktopFetch(PATHFINDER, {
    method: 'POST',
    origin: WEB_PLAYER,
    referer: `${WEB_PLAYER}/`,
    cookieHeader: null,
    headers: {
      Authorization: `Bearer ${bearer.token}`,
      Accept: 'application/json',
      'Content-Type': 'application/json;charset=UTF-8',
      'App-Platform': 'WebPlayer',
      ...(clientTok && { 'Client-Token': clientTok }),
    },
    body: JSON.stringify({
      variables,
      operationName: operation,
      extensions: { persistedQuery: { version: 1, sha256Hash: hash } },
    }),
    timeoutMs: 20_000,
  });
  if (response.status === 401 && !retried) {
    invalidateTokens();
    return gqlOptional(operation, variables, true, allowAnonymous);
  }
  const body = (await response.json().catch(() => null)) as Json | null;
  const errors = (body?.errors as { message?: string }[] | undefined)?.map((e) => e.message ?? '') ?? [];
  if (errors.some((m) => /PersistedQueryNotFound/i.test(m)) && !retried) {
    await webPlayer(true);
    return gqlOptional(operation, variables, true, allowAnonymous);
  }
  if (!response.ok || !body || (errors.length && !body.data)) return null;
  return body;
}

const obj = (v: unknown): Json | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : null);
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);
const num = (v: unknown): number | null => (typeof v === 'number' ? v : null);
const pathOf = (v: unknown, ...keys: string[]): unknown => keys.reduce<unknown>((at, key) => obj(at)?.[key], v);

function largest(sources: unknown): string | null {
  let best: { url: string; width: number } | null = null;
  for (const source of arr(sources)) {
    const url = str(pathOf(source, 'url'));
    const width = num(pathOf(source, 'width')) ?? 0;
    if (url && (!best || width > best.width)) best = { url, width };
  }
  return best?.url ?? null;
}

function sized(sources: unknown, min = 300): string | null {
  const list = arr(sources)
    .map((s) => ({ url: str(pathOf(s, 'url')), width: num(pathOf(s, 'width')) ?? 0 }))
    .filter((s): s is { url: string; width: number } => !!s.url)
    .sort((a, b) => a.width - b.width);
  return (list.find((s) => s.width >= min) ?? list.at(-1))?.url ?? null;
}

function artistsOf(data: unknown): string {
  return arr(pathOf(data, 'artists', 'items'))
    .map((a) => str(pathOf(a, 'profile', 'name')))
    .filter((n): n is string => !!n?.trim())
    .join(', ');
}

function trackOf(data: unknown, uri: string | null): SpotifyTrack | null {
  const title = str(pathOf(data, 'name'))?.trim();
  if (!title || !uri) return null;
  const album = obj(pathOf(data, 'albumOfTrack'));
  return {
    id: uri.split(':').pop()!,
    title,
    artist: artistsOf(data),
    album: str(album?.name) ?? null,
    durationMs: num(pathOf(data, 'trackDuration', 'totalMilliseconds')) ?? num(pathOf(data, 'duration', 'totalMilliseconds')) ?? 0,
    imageUrl: sized(pathOf(album, 'coverArt', 'sources')),
  };
}

function parsePlaylistPage(root: Json): SpotifyPage<SpotifyPlaylist> {
  const library = obj(pathOf(root, 'data', 'me', 'libraryV3'));
  if (!library) throw new Error('Spotify library response was empty');
  const raw = arr(library.items);
  const items = raw.flatMap((entry): SpotifyPlaylist[] => {
    const wrapper = obj(pathOf(entry, 'item'));
    if (!wrapper || !str(wrapper.__typename)?.toLowerCase().includes('playlist')) return [];
    const data = obj(wrapper.data);
    if (str(data?.__typename) !== 'Playlist') return [];
    const uri = str(wrapper._uri);
    const name = str(data?.name);
    if (!uri || !name?.trim()) return [];
    return [
      {
        id: uri.split(':').pop()!,
        name,
        owner: str(pathOf(data, 'ownerV2', 'data', 'name')),
        imageUrl: largest(pathOf(arr(pathOf(data, 'images', 'items'))[0], 'sources')),
      },
    ];
  });
  return { items, total: num(library.totalCount) ?? raw.length, raw: raw.length };
}

function parseTrackPage(root: Json): SpotifyPage<SpotifyTrack> {
  const content = obj(pathOf(root, 'data', 'playlistV2', 'content'));
  if (!content) throw new Error('Spotify playlist response was empty');
  const raw = arr(content.items);
  const items = raw.flatMap((entry) => {
    const data = pathOf(entry, 'itemV2', 'data');
    const track = trackOf(data, str(pathOf(data, 'uri')) ?? str(pathOf(data, '_uri')));
    return track ? [track] : [];
  });
  return { items, total: num(content.totalCount) ?? raw.length, raw: raw.length };
}

function parseLikedPage(root: Json): SpotifyPage<SpotifyTrack> {
  const tracksList = obj(pathOf(root, 'data', 'me', 'library', 'tracks'));
  if (!tracksList) throw new Error('Spotify liked songs response was empty');
  const raw = arr(tracksList.items);
  const items = raw.flatMap((entry) => {
    const wrapper = pathOf(entry, 'track');
    const data = pathOf(wrapper, 'data');
    const track = trackOf(data, str(pathOf(wrapper, '_uri')) ?? str(pathOf(data, 'uri')));
    return track ? [track] : [];
  });
  return { items, total: num(tracksList.totalCount) ?? raw.length, raw: raw.length };
}

function parseSearchTracks(root: Json): SpotifyTrack[] {
  return arr(pathOf(root, 'data', 'searchV2', 'tracksV2', 'items')).flatMap((entry) => {
    const data = pathOf(entry, 'item', 'data');
    const track = trackOf(data, str(pathOf(data, 'uri')));
    return track ? [track] : [];
  });
}

function parseSearchPlaylists(root: Json): SpotifyPlaylist[] {
  return arr(pathOf(root, 'data', 'searchV2', 'playlists', 'items')).flatMap((entry): SpotifyPlaylist[] => {
    const data = obj(pathOf(entry, 'data')) ?? obj(entry);
    const uri = str(data?.uri) ?? str(pathOf(entry, 'uri'));
    const name = str(data?.name)?.trim();
    if (!uri || !name || !uri.includes(':playlist:')) return [];
    const id = uri.split(':').pop();
    if (!id) return [];
    return [
      {
        id,
        name,
        owner: str(pathOf(data, 'ownerV2', 'data', 'name')) ?? str(pathOf(data, 'ownerV2', 'data', 'username')),
        imageUrl: largest(pathOf(arr(pathOf(data, 'images', 'items'))[0], 'sources')),
      },
    ];
  });
}

function parseSearchAlbums(root: Json): SpotifyAlbum[] {
  const items = arr(pathOf(root, 'data', 'searchV2', 'albumsV2', 'items'));
  const alt = items.length ? items : arr(pathOf(root, 'data', 'searchV2', 'albums', 'items'));
  return alt.flatMap((entry): SpotifyAlbum[] => {
    const data = obj(pathOf(entry, 'data')) ?? obj(entry);
    const uri = str(data?.uri) ?? str(pathOf(entry, 'uri'));
    const name = str(data?.name)?.trim();
    if (!uri || !name || !uri.includes(':album:')) return [];
    const id = uri.split(':').pop();
    if (!id) return [];
    const yearNum = num(pathOf(data, 'date', 'year'));
    const iso = str(pathOf(data, 'date', 'isoString'));
    return [
      {
        id,
        name,
        artist: artistsOf(data),
        year: yearNum ? String(yearNum) : iso ? iso.slice(0, 4) : null,
        imageUrl: sized(pathOf(data, 'coverArt', 'sources')),
      },
    ];
  });
}

function parseSearchArtists(root: Json): SpotifyArtist[] {
  return arr(pathOf(root, 'data', 'searchV2', 'artists', 'items')).flatMap((entry): SpotifyArtist[] => {
    const data = obj(pathOf(entry, 'data')) ?? obj(entry);
    const uri = str(data?.uri) ?? str(pathOf(entry, 'uri'));
    const name = (str(pathOf(data, 'profile', 'name')) ?? str(data?.name))?.trim();
    if (!uri || !name || !uri.includes(':artist:')) return [];
    const id = uri.split(':').pop();
    if (!id) return [];
    return [
      {
        id,
        name,
        imageUrl: sized(pathOf(data, 'visuals', 'avatarImage', 'sources')),
      },
    ];
  });
}

function extractFallbackAlbumsAndArtists(root: Json): { albums: SpotifyAlbum[]; artists: SpotifyArtist[] } {
  const albumsMap = new Map<string, SpotifyAlbum>();
  const artistsMap = new Map<string, SpotifyArtist>();
  for (const entry of arr(pathOf(root, 'data', 'searchV2', 'tracksV2', 'items'))) {
    const data = pathOf(entry, 'item', 'data');
    const album = obj(pathOf(data, 'albumOfTrack'));
    const albumUri = str(album?.uri);
    const albumId = albumUri?.split(':').pop() ?? str(album?.id);
    const albumName = str(album?.name)?.trim();
    if (albumId && albumName && !albumsMap.has(albumId)) {
      albumsMap.set(albumId, {
        id: albumId,
        name: albumName,
        artist: artistsOf(data),
        year: null,
        imageUrl: sized(pathOf(album, 'coverArt', 'sources')),
      });
    }
    for (const a of arr(pathOf(data, 'artists', 'items'))) {
      const aUri = str(pathOf(a, 'uri'));
      const aId = aUri?.split(':').pop();
      const aName = str(pathOf(a, 'profile', 'name'))?.trim();
      if (aId && aName && !artistsMap.has(aId)) {
        artistsMap.set(aId, { id: aId, name: aName, imageUrl: null });
      }
    }
  }
  return { albums: [...albumsMap.values()], artists: [...artistsMap.values()] };
}

interface EmbedEntity {
  name: string;
  subtitle: string | null;
  year: string | null;
  imageUrl: string | null;
  tracks: SpotifyTrack[];
}

async function fetchSpotifyEmbedEntity(kind: 'playlist' | 'album', id: string): Promise<EmbedEntity> {
  const html = await fetchText(`${WEB_PLAYER}/embed/${kind}/${encodeURIComponent(id)}`);
  if (!html) throw new Error(`Could not load Spotify ${kind} embed (${id})`);
  const match = html.match(/<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/);
  if (!match?.[1]) throw new Error(`Spotify ${kind} embed payload missing`);
  const parsed = JSON.parse(match[1]) as Json;
  const entity = obj(pathOf(parsed, 'props', 'pageProps', 'state', 'data', 'entity'));
  if (!entity) throw new Error(`Spotify ${kind} embed entity missing`);

  const name = (str(entity.name) ?? str(entity.title) ?? (kind === 'album' ? 'Album' : 'Playlist')).trim();
  const artistsJoined = arr(entity.artists)
    .map((a) => str(pathOf(a, 'name')))
    .filter((n): n is string => !!n?.trim())
    .join(', ');
  const subtitle = str(entity.subtitle)?.trim() || artistsJoined || null;
  const iso = str(pathOf(entity, 'releaseDate', 'isoString')) ?? str(entity.releaseDate);
  const year = iso && /^\d{4}/.test(iso) ? iso.slice(0, 4) : null;
  const imageUrl =
    largest(pathOf(entity, 'coverArt', 'sources')) ??
    largest(pathOf(entity, 'visualIdentity', 'image')) ??
    str(pathOf(arr(pathOf(entity, 'visualIdentity', 'image'))[0], 'url'));

  const tracks = arr(entity.trackList).flatMap((row): SpotifyTrack[] => {
    const title = str(pathOf(row, 'title'))?.trim();
    if (!title) return [];
    const uri = str(pathOf(row, 'uri'));
    const uid = str(pathOf(row, 'uid'));
    const trackId = uri?.split(':').pop() ?? uid;
    if (!trackId) return [];
    return [
      {
        id: trackId,
        title,
        artist: str(pathOf(row, 'subtitle'))?.trim() ?? subtitle ?? '',
        album: kind === 'album' ? name : null,
        durationMs: num(pathOf(row, 'duration')) ?? 0,
        imageUrl: kind === 'album' ? imageUrl : null,
      },
    ];
  });

  return { name, subtitle, year, imageUrl, tracks };
}

function dedupeById<T extends { id: string }>(items: T[]): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const item of items) {
    if (!item.id || seen.has(item.id)) continue;
    seen.add(item.id);
    out.push(item);
  }
  return out;
}

function parseCanvas(root: Json): string | null {
  const url = str(pathOf(root, 'data', 'trackUnion', 'canvas', 'url'));
  return url?.startsWith('https://') && /\.mp4(?:[?#]|$)/i.test(url) ? url : null;
}

export async function playlists(offset: number): Promise<SpotifyPage<SpotifyPlaylist>> {
  const page = parsePlaylistPage(
    await gql('libraryV3', {
      filters: ['Playlists'],
      order: null,
      textFilter: '',
      features: ['LIKED_SONGS', 'YOUR_EPISODES_V2', 'PRERELEASES', 'EVENTS'],
      limit: 50,
      offset,
      flatten: true,
      expandedFolders: [],
      folderUri: null,
      includeFoldersWhenFlattening: false,
    }),
  );
  if (offset === 0) page.items.unshift({ id: LIKED_ID, name: 'Liked Songs', owner: null, imageUrl: LIKED_COVER });
  return page;
}

export async function tracks(playlistId: string, offset: number): Promise<SpotifyPage<SpotifyTrack>> {
  if (playlistId === LIKED_ID) return parseLikedPage(await gql('fetchLibraryTracks', { offset, limit: 100 }));
  try {
    return parseTrackPage(
      await gql(
        'fetchPlaylist',
        { uri: `spotify:playlist:${playlistId}`, offset, limit: 100, enableWatchFeedEntrypoint: false },
        false,
        true,
      ),
    );
  } catch (err) {
    if (offset === 0) {
      const embed = await fetchSpotifyEmbedEntity('playlist', playlistId);
      return { items: embed.tracks, total: embed.tracks.length, raw: embed.tracks.length };
    }
    throw err;
  }
}

export async function playlistInfo(
  playlistId: string,
): Promise<{ name: string; owner: string | null; imageUrl: string | null; total: number }> {
  if (playlistId === LIKED_ID) {
    const page = parseLikedPage(await gql('fetchLibraryTracks', { offset: 0, limit: 1 }));
    return { name: 'Liked Songs', owner: null, imageUrl: LIKED_COVER, total: page.total };
  }
  try {
    const root = await gql(
      'fetchPlaylist',
      { uri: `spotify:playlist:${playlistId}`, offset: 0, limit: 1, enableWatchFeedEntrypoint: false },
      false,
      true,
    );
    const playlist = obj(pathOf(root, 'data', 'playlistV2'));
    if (playlist && str(playlist.name)) {
      return {
        name: str(playlist.name) ?? 'Playlist',
        owner: str(pathOf(playlist, 'ownerV2', 'data', 'name')),
        imageUrl: largest(pathOf(arr(pathOf(playlist, 'images', 'items'))[0], 'sources')),
        total: num(pathOf(playlist, 'content', 'totalCount')) ?? 0,
      };
    }
  } catch {
    /* fallback to embed below */
  }
  const embed = await fetchSpotifyEmbedEntity('playlist', playlistId);
  return {
    name: embed.name,
    owner: embed.subtitle,
    imageUrl: embed.imageUrl,
    total: embed.tracks.length,
  };
}

export async function albumInfo(albumId: string): Promise<SpotifyAlbumDetail> {
  try {
    const root = await gqlOptional(
      'getAlbum',
      { uri: `spotify:album:${albumId}`, locale: '', offset: 0, limit: 300 },
      false,
      true,
    );
    const album = obj(pathOf(root, 'data', 'albumUnion'));
    if (album) {
      const name = str(album.name)?.trim() || 'Album';
      const artist = artistsOf(album) || null;
      const iso = str(pathOf(album, 'date', 'isoString'));
      const yearNum = num(pathOf(album, 'date', 'year'));
      const year = yearNum ? String(yearNum) : iso ? iso.slice(0, 4) : null;
      const imageUrl = largest(pathOf(album, 'coverArt', 'sources'));
      const trackEntries = arr(pathOf(album, 'tracksV2', 'items')).length
        ? arr(pathOf(album, 'tracksV2', 'items'))
        : arr(pathOf(album, 'tracks', 'items'));
      const parsedTracks = trackEntries.flatMap((entry): SpotifyTrack[] => {
        const t = obj(pathOf(entry, 'track')) ?? obj(entry);
        const title = str(t?.name)?.trim();
        const uri = str(t?.uri);
        if (!title || !uri) return [];
        const id = uri.split(':').pop();
        if (!id) return [];
        return [
          {
            id,
            title,
            artist: artistsOf(t) || artist || '',
            album: name,
            durationMs: num(pathOf(t, 'duration', 'totalMilliseconds')) ?? num(pathOf(t, 'trackDuration', 'totalMilliseconds')) ?? 0,
            imageUrl,
          },
        ];
      });
      if (parsedTracks.length > 0) {
        return { id: albumId, name, artist, year, imageUrl, tracks: parsedTracks };
      }
    }
  } catch {
    /* fallback to embed below */
  }
  const embed = await fetchSpotifyEmbedEntity('album', albumId);
  return {
    id: albumId,
    name: embed.name,
    artist: embed.subtitle,
    year: embed.year,
    imageUrl: embed.imageUrl,
    tracks: embed.tracks,
  };
}

export async function searchCatalog(query: string): Promise<SpotifyCatalogSearch> {
  const trimmed = query.trim();
  if (!trimmed) return { tracks: [], playlists: [], albums: [], artists: [] };

  const ref = parseSpotifyUrlOrUri(trimmed);
  if (ref?.kind === 'playlist') {
    const [info, page] = await Promise.all([
      playlistInfo(ref.id),
      tracks(ref.id, 0).catch(() => ({ items: [] as SpotifyTrack[], total: 0, raw: 0 })),
    ]);
    return {
      tracks: page.items,
      playlists: [{ id: ref.id, name: info.name, owner: info.owner, imageUrl: info.imageUrl }],
      albums: [],
      artists: [],
    };
  }
  if (ref?.kind === 'album') {
    const detail = await albumInfo(ref.id);
    return {
      tracks: detail.tracks,
      playlists: [],
      albums: [
        {
          id: detail.id,
          name: detail.name,
          artist: detail.artist ?? '',
          year: detail.year,
          imageUrl: detail.imageUrl,
        },
      ],
      artists: [],
    };
  }

  let foundTracks: SpotifyTrack[] = [];
  let foundPlaylists: SpotifyPlaylist[] = [];
  let foundAlbums: SpotifyAlbum[] = [];
  let foundArtists: SpotifyArtist[] = [];
  let trackPayloadForFallback: Json | null = null;

  const desktopRoot = await gqlOptional(
    'searchDesktop',
    {
      searchTerm: trimmed,
      offset: 0,
      limit: 20,
      numberOfTopResults: 6,
      includeAudiobooks: false,
      includeArtistHasConcertsField: false,
      includePreReleases: false,
      includeLocalConcertsField: false,
      includeAuthors: false,
    },
    false,
    true,
  ).catch(() => null);

  if (desktopRoot) {
    trackPayloadForFallback = desktopRoot;
    foundTracks = parseSearchTracks(desktopRoot);
    foundPlaylists = parseSearchPlaylists(desktopRoot);
    foundAlbums = parseSearchAlbums(desktopRoot);
    foundArtists = parseSearchArtists(desktopRoot);
  }

  const [fallbackTracksRoot, playlistsRoot, albumsRoot, artistsRoot] = await Promise.all([
    foundTracks.length === 0
      ? gql(
          'searchTracks',
          {
            searchTerm: trimmed,
            offset: 0,
            limit: 20,
            numberOfTopResults: 6,
            includeAudiobooks: false,
            includePreReleases: false,
            includeAuthors: false,
          },
          false,
          true,
        ).catch(() => null)
      : Promise.resolve(null),
    foundPlaylists.length === 0
      ? gqlOptional(
          'searchPlaylists',
          { searchTerm: trimmed, offset: 0, limit: 15, numberOfTopResults: 5 },
          false,
          true,
        ).catch(() => null)
      : Promise.resolve(null),
    foundAlbums.length === 0
      ? gqlOptional(
          'searchAlbums',
          { searchTerm: trimmed, offset: 0, limit: 15, numberOfTopResults: 5, includePreReleases: false },
          false,
          true,
        ).catch(() => null)
      : Promise.resolve(null),
    foundArtists.length === 0
      ? gqlOptional(
          'searchArtists',
          { searchTerm: trimmed, offset: 0, limit: 12, numberOfTopResults: 5, includeArtistHasConcertsField: false },
          false,
          true,
        ).catch(() => null)
      : Promise.resolve(null),
  ]);

  if (fallbackTracksRoot) {
    trackPayloadForFallback ??= fallbackTracksRoot;
    foundTracks = parseSearchTracks(fallbackTracksRoot);
  }
  if (playlistsRoot) foundPlaylists = parseSearchPlaylists(playlistsRoot);
  if (albumsRoot) foundAlbums = parseSearchAlbums(albumsRoot);
  if (artistsRoot) foundArtists = parseSearchArtists(artistsRoot);

  if ((foundAlbums.length === 0 || foundArtists.length === 0) && trackPayloadForFallback) {
    const derived = extractFallbackAlbumsAndArtists(trackPayloadForFallback);
    if (foundAlbums.length === 0) foundAlbums = derived.albums;
    if (foundArtists.length === 0) foundArtists = derived.artists;
  }

  return {
    tracks: dedupeById(foundTracks),
    playlists: dedupeById(foundPlaylists),
    albums: dedupeById(foundAlbums),
    artists: dedupeById(foundArtists),
  };
}

export async function searchTracks(query: string): Promise<SpotifyTrack[]> {
  return parseSearchTracks(
    await gql(
      'searchTracks',
      {
        searchTerm: query,
        offset: 0,
        limit: 24,
        numberOfTopResults: 6,
        includeAudiobooks: false,
        includePreReleases: false,
        includeAuthors: false,
      },
      false,
      true,
    ),
  );
}

export async function canvas(trackId: string): Promise<string | null> {
  return parseCanvas(await gql('canvas', { trackUri: `spotify:track:${trackId}` }));
}

export function isSessionCookie(cookie: { name: string; domain?: string }): boolean {
  return cookie.name === 'sp_dc' && (cookie.domain ?? '').endsWith('spotify.com');
}

export function invalidateSession(): void {
  invalidateTokens();
  retryAfter = 0;
  profileCache = null;
}

export async function setConnected(connected: boolean): Promise<SpotifyAuthState> {
  setStore(PREFS_KEY, { connected });
  invalidateSession();
  return authState();
}

export async function authState(): Promise<SpotifyAuthState> {
  const cookie = await getSpDcCookie();
  const browserSignedIn = !!cookie;
  const { connected } = loadPrefs();
  const base: SpotifyAuthState = { browserSignedIn, connected, signedIn: false, user: null, problem: null };
  if (!browserSignedIn || !connected) return base;
  try {
    if (!profileCache) {
      const profile = obj(pathOf(await gql('profileAttributes', {}), 'data', 'me', 'profile'));
      profileCache = {
        name: str(profile?.name) ?? str(profile?.username) ?? 'Spotify',
        avatarUrl: sized(pathOf(profile, 'avatar', 'sources'), 64),
      };
    }
    return { ...base, signedIn: true, user: profileCache };
  } catch (error) {
    return { ...base, problem: error instanceof Error ? error.message : String(error) };
  }
}
