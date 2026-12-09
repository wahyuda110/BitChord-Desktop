/**
 * Pure Mornye signed-session protocol utilities (browser/Vitest safe — no node:fs).
 * Exact TypeScript port of:
 * - mornyeapp/Mornye/lib/utils/extension_session_callback.dart
 * - mornyeapp/Mornye/rust_backend/crates/extensions/src/signed_session/protocol.rs
 */
import * as crypto from 'node:crypto';

export interface SignedSessionConfig {
  namespace: string;
  baseUrl: string;
  appVersion: string;
  platform: string;
  callbackUrl: string;
  schemeLabel: string;
  headerPrefix: string;
  timeWindowSeconds: number;
  endpoints: {
    bootstrap: string;
    challenge: string;
    exchange: string;
    refresh: string;
  };
}

export interface SignedSessionRecord {
  install_id: string;
  session_id: string;
  session_secret: string;
  expires_at: string;
  namespace: string;
  base_url: string;
  app_version: string;
  platform: string;
}

export interface ParsedGrantCallback {
  grant: string;
  state: string | null;
}

export function resolveSignedSessionDefaults(raw: {
  namespace: string;
  baseUrl: string;
  appVersion?: string;
  platform?: string;
  callbackUrl?: string;
  schemeLabel?: string;
  headerPrefix?: string;
  timeWindowSeconds?: number;
  endpoints?: {
    bootstrap?: string;
    challenge?: string;
    exchange?: string;
    refresh?: string;
  };
}): SignedSessionConfig {
  return {
    namespace: raw.namespace.trim(),
    baseUrl: raw.baseUrl.trim().replace(/\/+$/, ''),
    appVersion: raw.appVersion?.trim() || 'ext-1.0',
    platform: raw.platform?.trim() || 'extension',
    callbackUrl: raw.callbackUrl?.trim() || 'mornye://session-grant',
    schemeLabel: raw.schemeLabel?.trim() || 'SPOTIFLAC-HMAC-V1',
    headerPrefix: raw.headerPrefix?.trim() || 'X-Sig-',
    timeWindowSeconds: raw.timeWindowSeconds && raw.timeWindowSeconds > 0 ? raw.timeWindowSeconds : 300,
    endpoints: {
      bootstrap: raw.endpoints?.bootstrap?.trim() || '/bootstrap',
      challenge: raw.endpoints?.challenge?.trim() || '/challenge',
      exchange: raw.endpoints?.exchange?.trim() || '/session/exchange',
      refresh: raw.endpoints?.refresh?.trim() || '/session/refresh',
    },
  };
}

export function resolveSignedEndpoint(config: SignedSessionConfig, endpointPath: string): string {
  const ep = endpointPath.trim();
  if (!ep) throw new Error('signed session endpoint is empty');
  if (/^https:\/\//i.test(ep)) return ep;
  const base = `${config.baseUrl.replace(/\/+$/, '')}/`;
  return new URL(ep.replace(/^\/+/, ''), base).toString();
}

export function buildChallengeUrl(config: SignedSessionConfig, challengeId: string, state: string): string {
  const cb = new URL(config.callbackUrl);
  cb.searchParams.set('cb_version', 'v2grant');
  cb.searchParams.set('state', state);

  const challenge = new URL(resolveSignedEndpoint(config, config.endpoints.challenge));
  challenge.searchParams.set('id', challengeId);
  challenge.searchParams.set('cb', cb.toString());
  return challenge.toString();
}

function decodedRegexGroup(input: string, regex: RegExp): string | null {
  const m = regex.exec(input)?.[1]?.trim();
  if (!m) return null;
  try {
    return decodeURIComponent(m).trim() || null;
  } catch {
    return m;
  }
}

/**
 * Exact port of `parseExtensionSessionGrantCallback` from Mornye `extension_session_callback.dart`.
 * Parses `mornye://session-grant?cb_version=v2grant&state=...&grant=...`, nested `cb=`, or raw tokens.
 */
export function parseSessionGrantCallback(text: string): ParsedGrantCallback | null {
  const trimmed = text.trim();
  if (!trimmed) return null;

  let grant: string | null = null;
  let state: string | null = null;

  try {
    const uri = new URL(trimmed);
    grant = (uri.searchParams.get('grant') ?? uri.searchParams.get('code'))?.trim() || null;
    state = uri.searchParams.get('state')?.trim() || null;
    const nestedCb = uri.searchParams.get('cb')?.trim();
    if (!grant && nestedCb) {
      const nested = parseSessionGrantCallback(nestedCb);
      if (nested) return nested;
    }
  } catch {
    // Fall through to regex extraction for query fragments or bare grant strings
  }

  grant ??= decodedRegexGroup(trimmed, /(?:^|[?&#\s])grant=([^&#\s]+)/i);
  grant ??= decodedRegexGroup(trimmed, /(?:^|[?&#\s])code=([^&#\s]+)/i);
  state ??= decodedRegexGroup(trimmed, /(?:^|[?&#\s])state=([^&#\s]+)/i);

  if (!grant) {
    // Allow raw opaque grant token pasted directly when user copied only the grant value
    if (/^[A-Za-z0-9._~-]{16,}$/.test(trimmed) && !trimmed.includes('://')) {
      return { grant: trimmed, state: null };
    }
    return null;
  }
  return { grant, state };
}

function hmacSha256Base64Url(key: Buffer, message: string): string {
  return crypto
    .createHmac('sha256', key)
    .update(message, 'utf8')
    .digest('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

/**
 * Exact port of `protocol::signed_headers` (`ZARZ-HMAC-V1` / `SPOTIFLAC-HMAC-V1`).
 */
export function computeSignedHeaders(params: {
  config: SignedSessionConfig;
  record: Pick<SignedSessionRecord, 'session_id' | 'session_secret'>;
  method: string;
  url: string;
  body: string;
  nowMs?: number;
  nonce?: string;
}): Record<string, string> {
  const { config, record, method, url, body } = params;
  const nowMs = params.nowMs ?? Date.now();
  const nonce = params.nonce ?? crypto.randomBytes(12).toString('hex');
  const parsed = new URL(url);
  const timestamp = new Date(nowMs).toISOString(); // YYYY-MM-DDTHH:mm:ss.SSSZ
  const hash = crypto.createHash('sha256').update(Buffer.from(body, 'utf8')).digest('hex');
  const windowIdx = Math.floor(Math.floor(nowMs / 1000) / config.timeWindowSeconds);

  const rolling = hmacSha256Base64Url(
    Buffer.from(record.session_secret, 'utf8'),
    `${windowIdx}:${record.session_id}`,
  );
  const signing = [
    config.schemeLabel,
    method.toUpperCase(),
    parsed.pathname,
    '',
    hash,
    timestamp,
    nonce,
    record.session_id,
    config.appVersion,
    config.platform,
  ].join('\n');
  const signature = hmacSha256Base64Url(Buffer.from(rolling, 'utf8'), signing);

  const p = config.headerPrefix;
  return {
    [`${p}Session`]: record.session_id,
    [`${p}Timestamp`]: timestamp,
    [`${p}Nonce`]: nonce,
    [`${p}Body-SHA256`]: hash,
    [`${p}Signature`]: signature,
    [`${p}App-Version`]: config.appVersion,
    [`${p}Platform`]: config.platform,
  };
}
