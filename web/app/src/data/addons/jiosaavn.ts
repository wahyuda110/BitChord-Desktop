/**
 * Direct TypeScript port of Android BitChord's `JioSaavnService.kt` + `JioSaavnSource.kt`.
 * Provides 320 kbps AAC streaming & downloads without requiring Android hardware attestation.
 */
import { getBridge } from '@/extension/bridge';

const SAAVN_API = 'https://www.jiosaavn.com/api.php';
const SAAVN_DES_KEY = '38346591';

// Standard FIPS-46 DES tables
const IP = [
  58, 50, 42, 34, 26, 18, 10, 2, 60, 52, 44, 36, 28, 20, 12, 4,
  62, 54, 46, 38, 30, 22, 14, 6, 64, 56, 48, 40, 32, 24, 16, 8,
  57, 49, 41, 33, 25, 17, 9, 1, 59, 51, 43, 35, 27, 19, 11, 3,
  61, 53, 45, 37, 29, 21, 13, 5, 63, 55, 47, 39, 31, 23, 15, 7,
];

const FP = [
  40, 8, 48, 16, 56, 24, 64, 32, 39, 7, 47, 15, 55, 23, 63, 31,
  38, 6, 46, 14, 54, 22, 62, 30, 37, 5, 45, 13, 53, 21, 61, 29,
  36, 4, 44, 12, 52, 20, 60, 28, 35, 3, 43, 11, 51, 19, 59, 27,
  34, 2, 42, 10, 50, 18, 58, 26, 33, 1, 41, 9, 49, 17, 57, 25,
];

const E = [
  32, 1, 2, 3, 4, 5, 4, 5, 6, 7, 8, 9,
  8, 9, 10, 11, 12, 13, 12, 13, 14, 15, 16, 17,
  16, 17, 18, 19, 20, 21, 20, 21, 22, 23, 24, 25,
  24, 25, 26, 27, 28, 29, 28, 29, 30, 31, 32, 1,
];

const P = [
  16, 7, 20, 21, 29, 12, 28, 17, 1, 15, 23, 26, 5, 18, 31, 10,
  2, 8, 24, 14, 32, 27, 3, 9, 19, 13, 30, 6, 22, 11, 4, 25,
];

const PC1 = [
  57, 49, 41, 33, 25, 17, 9, 1, 58, 50, 42, 34, 26, 18,
  10, 2, 59, 51, 43, 35, 27, 19, 11, 3, 60, 52, 44, 36,
  63, 55, 47, 39, 31, 23, 15, 7, 62, 54, 46, 38, 30, 22,
  14, 6, 61, 53, 45, 37, 29, 21, 13, 5, 28, 20, 12, 4,
];

const PC2 = [
  14, 17, 11, 24, 1, 5, 3, 28, 15, 6, 21, 10,
  23, 19, 12, 4, 26, 8, 16, 7, 27, 20, 13, 2,
  41, 52, 31, 37, 47, 55, 30, 40, 51, 45, 33, 48,
  44, 49, 39, 56, 34, 53, 46, 42, 50, 36, 29, 32,
];

const SHIFTS = [1, 1, 2, 2, 2, 2, 2, 2, 1, 2, 2, 2, 2, 2, 2, 1];

const SBOX: readonly (readonly number[])[] = [
  [14, 4, 13, 1, 2, 15, 11, 8, 3, 10, 6, 12, 5, 9, 0, 7, 0, 15, 7, 4, 14, 2, 13, 1, 10, 6, 12, 11, 9, 5, 3, 8, 4, 1, 14, 8, 13, 6, 2, 11, 15, 12, 9, 7, 3, 10, 5, 0, 15, 12, 8, 2, 4, 9, 1, 7, 5, 11, 3, 14, 10, 0, 6, 13],
  [15, 1, 8, 14, 6, 11, 3, 4, 9, 7, 2, 13, 12, 0, 5, 10, 3, 13, 4, 7, 15, 2, 8, 14, 12, 0, 1, 10, 6, 9, 11, 5, 0, 14, 7, 11, 10, 4, 13, 1, 5, 8, 12, 6, 9, 3, 2, 15, 13, 8, 10, 1, 3, 15, 4, 2, 11, 6, 7, 12, 0, 5, 14, 9],
  [10, 0, 9, 14, 6, 3, 15, 5, 1, 13, 12, 7, 11, 4, 2, 8, 13, 7, 0, 9, 3, 4, 6, 10, 2, 8, 5, 14, 12, 11, 15, 1, 13, 6, 4, 9, 8, 15, 3, 0, 11, 1, 2, 12, 5, 10, 14, 7, 1, 10, 13, 0, 6, 9, 8, 7, 4, 15, 14, 3, 11, 5, 2, 12],
  [7, 13, 14, 3, 0, 6, 9, 10, 1, 2, 8, 5, 11, 12, 4, 15, 13, 8, 11, 5, 6, 15, 0, 3, 4, 7, 2, 12, 1, 10, 14, 9, 10, 6, 9, 0, 12, 11, 7, 13, 15, 1, 3, 14, 5, 2, 8, 4, 3, 15, 0, 6, 10, 1, 13, 8, 9, 4, 5, 11, 12, 7, 2, 14],
  [2, 12, 4, 1, 7, 10, 11, 6, 8, 5, 3, 15, 13, 0, 14, 9, 14, 11, 2, 12, 4, 7, 13, 1, 5, 0, 15, 10, 3, 9, 8, 6, 4, 2, 1, 11, 10, 13, 7, 8, 15, 9, 12, 5, 6, 3, 0, 14, 11, 8, 12, 7, 1, 14, 2, 13, 6, 15, 0, 9, 10, 4, 5, 3],
  [12, 1, 10, 15, 9, 2, 6, 8, 0, 13, 3, 4, 14, 7, 5, 11, 10, 15, 4, 2, 7, 12, 9, 5, 6, 1, 13, 14, 0, 11, 3, 8, 9, 14, 15, 5, 2, 8, 12, 3, 7, 0, 4, 10, 1, 13, 11, 6, 4, 3, 2, 12, 9, 5, 15, 10, 11, 14, 1, 7, 6, 0, 8, 13],
  [4, 11, 2, 14, 15, 0, 8, 13, 3, 12, 9, 7, 5, 10, 6, 1, 13, 0, 11, 7, 4, 9, 1, 10, 14, 3, 5, 12, 2, 15, 8, 6, 1, 4, 11, 13, 12, 3, 7, 14, 10, 15, 6, 8, 0, 5, 9, 2, 6, 11, 13, 8, 1, 4, 10, 7, 9, 5, 0, 15, 14, 2, 3, 12],
  [13, 2, 8, 4, 6, 15, 11, 1, 10, 9, 3, 14, 5, 0, 12, 7, 1, 15, 13, 8, 10, 3, 7, 4, 12, 5, 6, 11, 0, 14, 9, 2, 7, 11, 4, 1, 9, 12, 14, 2, 0, 6, 10, 13, 15, 3, 5, 8, 2, 1, 14, 7, 4, 10, 8, 13, 15, 12, 9, 0, 3, 5, 6, 11],
];

function bytesToBits(bytes: Uint8Array, offset = 0, len = bytes.length): number[] {
  const bits: number[] = new Array(len * 8);
  for (let i = 0; i < len; i++) {
    const b = bytes[offset + i]!;
    for (let j = 0; j < 8; j++) {
      bits[i * 8 + j] = (b >>> (7 - j)) & 1;
    }
  }
  return bits;
}

function bitsToBytes(bits: number[]): Uint8Array {
  const out = new Uint8Array(bits.length / 8);
  for (let i = 0; i < out.length; i++) {
    let v = 0;
    for (let j = 0; j < 8; j++) {
      v = (v << 1) | bits[i * 8 + j]!;
    }
    out[i] = v;
  }
  return out;
}

function permute(bits: number[], table: readonly number[]): number[] {
  const out = new Array<number>(table.length);
  for (let i = 0; i < table.length; i++) {
    out[i] = bits[table[i]! - 1]!;
  }
  return out;
}

function rotateLeft(bits: number[], n: number): number[] {
  return [...bits.slice(n), ...bits.slice(0, n)];
}

function buildSubkeys(keyStr: string): number[][] {
  const keyBytes = new TextEncoder().encode(keyStr);
  const keyBits = bytesToBits(keyBytes, 0, 8);
  const k56 = permute(keyBits, PC1);
  let c = k56.slice(0, 28);
  let d = k56.slice(28, 56);
  const subkeys: number[][] = [];
  for (let r = 0; r < 16; r++) {
    c = rotateLeft(c, SHIFTS[r]!);
    d = rotateLeft(d, SHIFTS[r]!);
    subkeys.push(permute([...c, ...d], PC2));
  }
  return subkeys;
}

function feistel(r: number[], subkey: number[]): number[] {
  const expanded = permute(r, E);
  const xored = new Array<number>(48);
  for (let i = 0; i < 48; i++) xored[i] = expanded[i]! ^ subkey[i]!;
  const sOut: number[] = [];
  for (let box = 0; box < 8; box++) {
    const o = box * 6;
    const row = (xored[o]! << 1) | xored[o + 5]!;
    const col = (xored[o + 1]! << 3) | (xored[o + 2]! << 2) | (xored[o + 3]! << 1) | xored[o + 4]!;
    const val = SBOX[box]![row * 16 + col]!;
    sOut.push((val >>> 3) & 1, (val >>> 2) & 1, (val >>> 1) & 1, val & 1);
  }
  return permute(sOut, P);
}

const SAAVN_SUBKEYS = buildSubkeys(SAAVN_DES_KEY);

function desBlock(blockBits: number[], subkeys: readonly number[][], decrypt: boolean): number[] {
  const ip = permute(blockBits, IP);
  let l = ip.slice(0, 32);
  let r = ip.slice(32, 64);
  for (let round = 0; round < 16; round++) {
    const k = decrypt ? subkeys[15 - round]! : subkeys[round]!;
    const f = feistel(r, k);
    const nextR = new Array<number>(32);
    for (let i = 0; i < 32; i++) nextR[i] = l[i]! ^ f[i]!;
    l = r;
    r = nextR;
  }
  return permute([...r, ...l], FP);
}

/** Pure DES-ECB/PKCS5 encryption helper (exported for unit test verification). */
export function encryptDesEcbBase64(plaintext: string, key = SAAVN_DES_KEY): string {
  const raw = new TextEncoder().encode(plaintext);
  const pad = 8 - (raw.length % 8);
  const padded = new Uint8Array(raw.length + pad);
  padded.set(raw);
  padded.fill(pad, raw.length);
  const subkeys = key === SAAVN_DES_KEY ? SAAVN_SUBKEYS : buildSubkeys(key);
  const out = new Uint8Array(padded.length);
  for (let i = 0; i < padded.length; i += 8) {
    const bits = desBlock(bytesToBits(padded, i, 8), subkeys, false);
    out.set(bitsToBytes(bits), i);
  }
  let bin = '';
  for (const b of out) bin += String.fromCharCode(b);
  return btoa(bin);
}

/** Pure DES-ECB/PKCS5 decryptor matching Android `JioSaavnService.decryptUrl` (`key = "38346591"`). */
export function decryptJioSaavnUrl(encryptedBase64: string, key = SAAVN_DES_KEY): string {
  const trimmed = encryptedBase64.trim();
  if (!trimmed) return '';
  try {
    const bin = atob(trimmed);
    const cipher = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) cipher[i] = bin.charCodeAt(i);
    if (cipher.length === 0 || cipher.length % 8 !== 0) return '';
    const subkeys = key === SAAVN_DES_KEY ? SAAVN_SUBKEYS : buildSubkeys(key);
    const plain = new Uint8Array(cipher.length);
    for (let i = 0; i < cipher.length; i += 8) {
      const bits = desBlock(bytesToBits(cipher, i, 8), subkeys, true);
      plain.set(bitsToBytes(bits), i);
    }
    const pad = plain[plain.length - 1] ?? 0;
    const end = pad >= 1 && pad <= 8 ? plain.length - pad : plain.length;
    return new TextDecoder().decode(plain.subarray(0, end)).trim();
  } catch {
    return '';
  }
}

export interface JioSaavnTrack {
  id: string;
  title: string;
  artist: string;
  album: string;
  durationSec: number | null;
  artworkUrl: string | null;
  encryptedMediaUrl: string;
  supports320: boolean;
  explicit: boolean;
}

export interface JioSaavnStream {
  url: string;
  bitrateKbps: number;
  codec: 'aac';
}

export function selectBestSaavnStream(decryptedUrl: string, supports320: boolean): JioSaavnStream | null {
  if (!decryptedUrl || !/^https?:\/\//i.test(decryptedUrl)) return null;
  let url = decryptedUrl.replace(/^http:\/\//i, 'https://');
  if (supports320) {
    url = url.replace(/_(?:96|160)\.(mp4|m4a)/i, '_320.$1');
    return { url, bitrateKbps: 320, codec: 'aac' };
  }
  if (/_160\.(mp4|m4a)/i.test(url)) {
    return { url, bitrateKbps: 160, codec: 'aac' };
  }
  return { url, bitrateKbps: 96, codec: 'aac' };
}

function decodeHtmlEntities(s: string): string {
  return s
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/&#039;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}

async function saavnGet(params: Record<string, string>): Promise<unknown> {
  const qs = new URLSearchParams({
    _format: 'json',
    _marker: '0',
    api_version: '4',
    ctx: 'android',
    ...params,
  });
  const url = `${SAAVN_API}?${qs.toString()}`;
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'User-Agent':
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36',
    'X-Forwarded-For': '49.36.0.1',
    'X-Real-IP': '49.36.0.1',
    'Accept-Language': 'en-IN,en;q=0.9',
    Cookie: 'explicit_content=1',
  };
  const bridge = getBridge();
  if (!bridge) throw new Error('JioSaavn source requires BitChord Desktop');
  const res = await bridge.call('addon.fetch', { url, method: 'GET', headers });
  if (res.status < 200 || res.status >= 300) {
    throw new Error(`JioSaavn HTTP ${res.status}`);
  }
  return JSON.parse(res.body) as unknown;
}

function parseRawSaavnSong(raw: Record<string, unknown>): JioSaavnTrack | null {
  const id = typeof raw.id === 'string' ? raw.id.trim() : '';
  const title = typeof raw.title === 'string' ? decodeHtmlEntities(raw.title.trim()) : '';
  if (!id || !title) return null;
  const more = (raw.more_info && typeof raw.more_info === 'object' ? raw.more_info : {}) as Record<string, unknown>;
  const artistMap = (more.artistMap && typeof more.artistMap === 'object' ? more.artistMap : {}) as Record<string, unknown>;
  const primary = Array.isArray(artistMap.primary_artists)
    ? (artistMap.primary_artists as Array<{ name?: string }>).map((a) => decodeHtmlEntities(a.name ?? '')).filter(Boolean)
    : [];
  const subtitle = typeof raw.subtitle === 'string' ? decodeHtmlEntities(raw.subtitle.split(' - ')[0] ?? '') : '';
  const artist = primary.join(', ') || subtitle || 'Unknown Artist';
  const album = typeof more.album === 'string' ? decodeHtmlEntities(more.album.trim()) : '';
  const dur = Number.parseInt(String(more.duration ?? ''), 10);
  const image = typeof raw.image === 'string'
    ? raw.image.replace(/150x150|50x50/g, '500x500').replace(/^http:\/\//i, 'https://')
    : null;
  const encryptedMediaUrl = typeof more.encrypted_media_url === 'string' ? more.encrypted_media_url : '';
  const supports320 = more['320kbps'] === true || String(more['320kbps']).toLowerCase() === 'true';
  const explicit = raw.explicit_content === '1' || raw.explicit_content === 1 || raw.explicit_content === true;
  return {
    id,
    title,
    artist,
    album,
    durationSec: Number.isFinite(dur) && dur > 0 ? dur : null,
    artworkUrl: image,
    encryptedMediaUrl,
    supports320,
    explicit,
  };
}

export async function searchJioSaavn(query: string, limit = 10): Promise<JioSaavnTrack[]> {
  const data = (await saavnGet({ __call: 'search.getResults', q: query, p: '1', n: String(limit) })) as {
    results?: unknown[];
  };
  const rows = Array.isArray(data?.results) ? data.results : [];
  return rows
    .filter((r): r is Record<string, unknown> => Boolean(r && typeof r === 'object'))
    .map(parseRawSaavnSong)
    .filter((t): t is JioSaavnTrack => t !== null);
}

export async function streamJioSaavn(songId: string, knownEncryptedUrl?: string, known320?: boolean): Promise<JioSaavnStream | null> {
  if (knownEncryptedUrl) {
    const direct = selectBestSaavnStream(decryptJioSaavnUrl(knownEncryptedUrl), Boolean(known320));
    if (direct) return direct;
  }
  const root = (await saavnGet({ __call: 'song.getDetails', pids: songId })) as Record<string, unknown> | null;
  if (!root || typeof root !== 'object') return null;
  const songsArr = Array.isArray(root.songs) ? root.songs : null;
  const first =
    (songsArr?.[0] && typeof songsArr[0] === 'object' ? (songsArr[0] as Record<string, unknown>) : null) ??
    (Object.values(root).find((v) => v && typeof v === 'object' && !Array.isArray(v)) as Record<string, unknown> | undefined) ??
    null;
  if (!first) return null;
  const parsed = parseRawSaavnSong(first);
  if (!parsed?.encryptedMediaUrl) return null;
  return selectBestSaavnStream(decryptJioSaavnUrl(parsed.encryptedMediaUrl), parsed.supports320);
}
