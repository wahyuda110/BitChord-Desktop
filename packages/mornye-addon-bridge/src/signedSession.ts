/**
 * Official Mornye SignedSession Coordinator for Morbit Desktop.
 * Exact TypeScript port of mornyeapp/Mornye `rust_backend/crates/extensions/src/signed_session/{coordinator,exchange,fetch,store}.rs`.
 *
 * Security & Compliance:
 * - Never auto-solves or bypasses any verification challenge.
 * - When a gateway requires human verification, stores the pending challenge URL and returns
 *   `VERIFY_REQUIRED` so the user completes it in their own visible browser and returns via
 *   `mornye://session-grant?cb_version=v2grant&state=...&grant=...` (or pastes the callback).
 */
import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import {
  buildChallengeUrl,
  computeSignedHeaders,
  parseSessionGrantCallback,
  resolveSignedEndpoint,
  resolveSignedSessionDefaults,
  type SignedSessionConfig,
  type SignedSessionRecord,
} from './sessionUtils';
import type { MornyeManifest } from './types';
import type { MornyeHttpResponse } from './workerRuntime';

export interface PendingSessionChallenge {
  addonId: string;
  authUrl: string;
  state: string;
  createdAt: number;
}

type FetchHttpFn = (req: {
  url: string;
  method: string;
  headers: Record<string, string>;
  body?: string | null;
  binary?: boolean;
}) => Promise<MornyeHttpResponse>;

function scopeFilename(config: SignedSessionConfig): string {
  const ns = config.namespace
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]/g, '')
    .replace(/^[._-]+|[._-]+$/g, '');
  const scope = [
    ns,
    config.baseUrl.trim().toLowerCase(),
    config.appVersion.trim().toLowerCase(),
    config.platform.trim().toLowerCase(),
  ].join('\n');
  const digest = crypto.createHash('sha256').update(scope, 'utf8').digest('hex').slice(0, 16);
  return `${ns || 'session'}-${digest}.json`;
}

function isUsableRecord(record: SignedSessionRecord, nowMs = Date.now()): boolean {
  if (!record.session_id.trim() || !record.session_secret.trim()) return false;
  if (!record.expires_at.trim()) return true;
  const exp = Date.parse(record.expires_at);
  return Number.isNaN(exp) || nowMs < exp;
}

function isRefreshDue(config: SignedSessionConfig, record: SignedSessionRecord, nowMs = Date.now()): boolean {
  if (!config.endpoints.refresh || !isUsableRecord(record, nowMs)) return false;
  const exp = Date.parse(record.expires_at);
  return !Number.isNaN(exp) && exp - nowMs <= 3_600_000;
}

function randomBase64Url(bytes = 24): string {
  return crypto
    .randomBytes(bytes)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

function parseJsonCaseInsensitive(body: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(body) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (v !== null && v !== undefined) out[k.toLowerCase()] = v;
    }
    return out;
  } catch {
    return {};
  }
}

export class SignedSessionManager {
  private readonly dir: string;
  private readonly fetchHttp: FetchHttpFn;
  private readonly configs = new Map<string, SignedSessionConfig>();
  private readonly pendingByAddon = new Map<string, PendingSessionChallenge>();
  private readonly pendingByState = new Map<string, PendingSessionChallenge>();
  private readonly blockedSessionId = new Map<string, string>();
  private readonly onChanged?: () => void;

  constructor(dataDir: string, fetchHttp: FetchHttpFn, onChanged?: () => void) {
    this.dir = path.join(dataDir, 'signed_sessions');
    this.fetchHttp = fetchHttp;
    this.onChanged = onChanged;
    fs.mkdirSync(this.dir, { recursive: true });
  }

  registerAddon(addonId: string, manifest: MornyeManifest): SignedSessionConfig | null {
    if (!manifest.signedSession) {
      this.configs.delete(addonId);
      return null;
    }
    const cfg = resolveSignedSessionDefaults(manifest.signedSession);
    this.configs.set(addonId, cfg);
    return cfg;
  }

  forgetAddon(addonId: string): void {
    this.configs.delete(addonId);
    const pending = this.pendingByAddon.get(addonId);
    if (pending) {
      this.pendingByState.delete(pending.state);
      this.pendingByAddon.delete(addonId);
    }
  }

  private filePathFor(config: SignedSessionConfig): string {
    return path.join(this.dir, scopeFilename(config));
  }

  private loadRecord(config: SignedSessionConfig): SignedSessionRecord {
    const fp = this.filePathFor(config);
    let rec: SignedSessionRecord = {
      install_id: '',
      session_id: '',
      session_secret: '',
      expires_at: '',
      namespace: config.namespace,
      base_url: config.baseUrl,
      app_version: config.appVersion,
      platform: config.platform,
    };
    let dirty = false;
    if (fs.existsSync(fp)) {
      try {
        const raw = JSON.parse(fs.readFileSync(fp, 'utf8')) as Partial<SignedSessionRecord>;
        rec = { ...rec, ...raw };
      } catch {
        dirty = true;
      }
    } else {
      dirty = true;
    }
    if (!rec.install_id.trim()) {
      rec.install_id = crypto.randomBytes(16).toString('hex');
      dirty = true;
    }
    if (
      rec.namespace !== config.namespace ||
      rec.base_url !== config.baseUrl ||
      rec.app_version !== config.appVersion ||
      rec.platform !== config.platform
    ) {
      rec.session_id = '';
      rec.session_secret = '';
      rec.expires_at = '';
      rec.namespace = config.namespace;
      rec.base_url = config.baseUrl;
      rec.app_version = config.appVersion;
      rec.platform = config.platform;
      dirty = true;
    }
    if (dirty) this.saveRecord(config, rec);
    return rec;
  }

  private saveRecord(config: SignedSessionConfig, record: SignedSessionRecord): void {
    fs.mkdirSync(this.dir, { recursive: true });
    const fp = this.filePathFor(config);
    fs.writeFileSync(fp, JSON.stringify(record, null, 2), 'utf8');
  }

  private rememberChallenge(addonId: string, authUrl: string, state: string): PendingSessionChallenge {
    const prev = this.pendingByAddon.get(addonId);
    if (prev) this.pendingByState.delete(prev.state);
    const entry: PendingSessionChallenge = { addonId, authUrl, state, createdAt: Date.now() };
    this.pendingByAddon.set(addonId, entry);
    this.pendingByState.set(state, entry);
    this.onChanged?.();
    return entry;
  }

  private clearChallenge(addonId: string): void {
    const prev = this.pendingByAddon.get(addonId);
    if (prev) {
      this.pendingByState.delete(prev.state);
      this.pendingByAddon.delete(addonId);
    }
  }

  isAuthenticated(addonId: string): boolean {
    const cfg = this.configs.get(addonId);
    if (!cfg) return false;
    const rec = this.loadRecord(cfg);
    return isUsableRecord(rec) && this.blockedSessionId.get(addonId) !== rec.session_id;
  }

  getPendingAuthUrl(addonId: string): string | null {
    const p = this.pendingByAddon.get(addonId);
    if (!p) return null;
    if (Date.now() - p.createdAt > 180_000) {
      this.clearChallenge(addonId);
      return null;
    }
    return p.authUrl;
  }

  getStatus(addonId: string): Record<string, unknown> {
    const cfg = this.configs.get(addonId);
    if (!cfg) return { authenticated: false, error: 'signedSession not configured in manifest' };
    const rec = this.loadRecord(cfg);
    const blocked = Boolean(rec.session_id && this.blockedSessionId.get(addonId) === rec.session_id);
    return {
      authenticated: isUsableRecord(rec) && !blocked,
      verification_required: blocked,
      expires_at: rec.expires_at,
      install_id: rec.install_id,
      session_id: rec.session_id,
      app_version: cfg.appVersion,
      platform: cfg.platform,
    };
  }

  clearSession(addonId: string): { success: boolean } {
    const cfg = this.configs.get(addonId);
    if (cfg) {
      const rec = this.loadRecord(cfg);
      rec.session_id = '';
      rec.session_secret = '';
      rec.expires_at = '';
      this.saveRecord(cfg, rec);
    }
    this.blockedSessionId.delete(addonId);
    this.clearChallenge(addonId);
    this.onChanged?.();
    return { success: true };
  }

  /**
   * Contacts `/bootstrap` using the addon's `install_id` and `appVersion`.
   * Returns `{ authenticated: true, authUrl: null }` if the server immediately issued a session,
   * or `{ authenticated: false, authUrl }` if the user must verify in their visible browser.
   */
  async bootstrap(addonId: string, forceNewChallenge = false): Promise<{ authenticated: boolean; authUrl: string | null }> {
    const cfg = this.configs.get(addonId);
    if (!cfg) throw new Error(`Addon "${addonId}" does not configure signedSession`);

    const existingRec = this.loadRecord(cfg);
    if (!forceNewChallenge && isUsableRecord(existingRec) && this.blockedSessionId.get(addonId) !== existingRec.session_id) {
      return { authenticated: true, authUrl: null };
    }

    if (!forceNewChallenge) {
      const pendingUrl = this.getPendingAuthUrl(addonId);
      if (pendingUrl) return { authenticated: false, authUrl: pendingUrl };
    }

    const url = new URL(resolveSignedEndpoint(cfg, cfg.endpoints.bootstrap));
    url.searchParams.set('app_version', cfg.appVersion);
    url.searchParams.set('install_id', existingRec.install_id);

    const res = await this.fetchHttp({
      url: url.toString(),
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'User-Agent': `Mornye/${cfg.appVersion}`,
      },
    });
    if (!res.ok) {
      throw new Error(`Signed-session bootstrap HTTP ${res.status || res.error || 'error'}`);
    }

    const fields = parseJsonCaseInsensitive(res.body);
    const sessionId = String(fields.session_id ?? '').trim();
    const sessionSecret = String(fields.session_secret ?? '').trim();
    const expiresAt = String(fields.expires_at ?? '').trim();

    if (sessionId && sessionSecret) {
      existingRec.session_id = sessionId;
      existingRec.session_secret = sessionSecret;
      existingRec.expires_at = expiresAt;
      this.saveRecord(cfg, existingRec);
      this.blockedSessionId.delete(addonId);
      this.clearChallenge(addonId);
      this.onChanged?.();
      return { authenticated: true, authUrl: null };
    }

    let authUrl = String(fields.auth_url ?? fields.challenge_url ?? '').trim();
    const challengeId = String(fields.challenge_id ?? '').trim();
    let state = randomBase64Url(24);

    if (authUrl) {
      try {
        const parsedAuth = new URL(authUrl);
        const serverState = parsedAuth.searchParams.get('state')?.trim();
        if (serverState) state = serverState;
        else {
          parsedAuth.searchParams.set('state', state);
          authUrl = parsedAuth.toString();
        }
      } catch {
        // Keep authUrl as returned
      }
    } else if (challengeId) {
      authUrl = buildChallengeUrl(cfg, challengeId, state);
    }

    if (!authUrl) {
      throw new Error('Signed-session bootstrap did not return a session or verification challenge');
    }

    this.rememberChallenge(addonId, authUrl, state);
    return { authenticated: false, authUrl };
  }

  /**
   * Exchanges a user-completed `mornye://session-grant?...` callback or raw grant token
   * at `/session/exchange` and stores the resulting signed session credentials.
   */
  async completeGrant(
    addonIdOrUndefined: string | undefined,
    rawCallbackOrGrant: string,
  ): Promise<{ success: boolean; addonId?: string; error?: string }> {
    const parsed = parseSessionGrantCallback(rawCallbackOrGrant);
    if (!parsed?.grant) {
      return { success: false, error: 'Callback atau kode grant tidak valid.' };
    }

    let addonId = addonIdOrUndefined?.trim() || '';
    if (!addonId && parsed.state) {
      addonId = this.pendingByState.get(parsed.state)?.addonId ?? '';
    }
    if (!addonId && this.pendingByAddon.size === 1) {
      addonId = [...this.pendingByAddon.keys()][0]!;
    }
    if (!addonId) {
      // Pick most recently created pending challenge
      const sorted = [...this.pendingByAddon.values()].sort((a, b) => b.createdAt - a.createdAt);
      addonId = sorted[0]?.addonId ?? '';
    }
    const cfg = addonId ? this.configs.get(addonId) : undefined;
    if (!cfg) {
      return { success: false, error: 'Tidak ada sesi addon Mornye yang menunggu verifikasi.' };
    }

    const rec = this.loadRecord(cfg);
    const url = resolveSignedEndpoint(cfg, cfg.endpoints.exchange);
    const payload = JSON.stringify({
      grant: parsed.grant,
      install_id: rec.install_id,
      app_version: cfg.appVersion,
      platform: cfg.platform,
    });

    const res = await this.fetchHttp({
      url,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'User-Agent': `Mornye/${cfg.appVersion}`,
      },
      body: payload,
    });
    if (!res.ok) {
      return { success: false, addonId, error: `Session exchange gagal (HTTP ${res.status || res.error || 'error'})` };
    }

    const fields = parseJsonCaseInsensitive(res.body);
    const sessionId = String(fields.session_id ?? '').trim();
    const sessionSecret = String(fields.session_secret ?? '').trim();
    const expiresAt = String(fields.expires_at ?? '').trim();
    if (!sessionId || !sessionSecret) {
      return { success: false, addonId, error: 'Respons exchange tidak mengandung session_id / session_secret.' };
    }

    rec.session_id = sessionId;
    rec.session_secret = sessionSecret;
    rec.expires_at = expiresAt;
    this.saveRecord(cfg, rec);
    this.blockedSessionId.delete(addonId);
    this.clearChallenge(addonId);
    this.onChanged?.();
    return { success: true, addonId };
  }

  private async tryRefresh(cfg: SignedSessionConfig, rec: SignedSessionRecord): Promise<SignedSessionRecord> {
    try {
      const url = resolveSignedEndpoint(cfg, cfg.endpoints.refresh);
      const body = JSON.stringify({ install_id: rec.install_id });
      const sigHeaders = computeSignedHeaders({ config: cfg, record: rec, method: 'POST', url, body });
      const res = await this.fetchHttp({
        url,
        method: 'POST',
        headers: {
          ...sigHeaders,
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'User-Agent': `Mornye/${cfg.appVersion}`,
        },
        body,
      });
      if (!res.ok) return rec;
      const fields = parseJsonCaseInsensitive(res.body);
      const nextId = String(fields.session_id ?? '').trim();
      const nextSecret = String(fields.session_secret ?? '').trim();
      const nextExp = String(fields.expires_at ?? '').trim();
      if (nextId) rec.session_id = nextId;
      if (nextSecret) rec.session_secret = nextSecret;
      if (nextExp) rec.expires_at = nextExp;
      this.saveRecord(cfg, rec);
      return rec;
    } catch {
      return rec;
    }
  }

  async signedFetch(
    addonId: string,
    method: string,
    reqPath: string,
    body = '',
    extraHeaders: Record<string, string> = {},
  ): Promise<Record<string, unknown>> {
    const cfg = this.configs.get(addonId);
    if (!cfg) {
      return { ok: false, status: 400, statusCode: 400, error: 'signedSession not configured in manifest' };
    }

    let rec = this.loadRecord(cfg);
    if (!isUsableRecord(rec) || this.blockedSessionId.get(addonId) === rec.session_id) {
      try {
        const boot = await this.bootstrap(addonId);
        if (!boot.authenticated) {
          return {
            ok: false,
            status: 428,
            statusCode: 428,
            needsVerification: true,
            error: 'VERIFY_REQUIRED',
            auth_url: boot.authUrl ?? '',
            open_auth_url: boot.authUrl ?? '',
          };
        }
        rec = this.loadRecord(cfg);
      } catch (err) {
        return {
          ok: false,
          status: 428,
          statusCode: 428,
          needsVerification: true,
          error: `VERIFY_REQUIRED: ${err instanceof Error ? err.message : String(err)}`,
          auth_url: this.getPendingAuthUrl(addonId) ?? '',
          open_auth_url: this.getPendingAuthUrl(addonId) ?? '',
        };
      }
    }

    if (isRefreshDue(cfg, rec)) {
      rec = await this.tryRefresh(cfg, rec);
    }

    const upperMethod = (method || 'GET').trim().toUpperCase();
    const targetUrl = resolveSignedEndpoint(cfg, reqPath);
    const bodyText = typeof body === 'string' ? body : body ? JSON.stringify(body) : '';

    for (let attempt = 0; attempt < 2; attempt++) {
      const sigHeaders = computeSignedHeaders({
        config: cfg,
        record: rec,
        method: upperMethod,
        url: targetUrl,
        body: bodyText,
      });

      const mergedHeaders: Record<string, string> = {
        Accept: 'application/json',
        'User-Agent': `Mornye/${cfg.appVersion}`,
        ...sigHeaders,
      };
      if (bodyText) mergedHeaders['Content-Type'] = 'application/json';
      for (const [k, v] of Object.entries(extraHeaders)) {
        if (v !== undefined && v !== null) mergedHeaders[k] = String(v);
      }

      const res = await this.fetchHttp({
        url: targetUrl,
        method: upperMethod,
        headers: mergedHeaders,
        body: bodyText || null,
      });

      const contract = parseJsonCaseInsensitive(res.body);
      const code = String(contract.code ?? '').toUpperCase();
      const origin = String(contract.origin ?? '').toLowerCase();
      const action = String(contract.action ?? '').toLowerCase();

      if (res.status === 401 && origin === 'gateway' && code === 'SESSION_INVALID' && action === 'bootstrap_session') {
        rec.session_id = '';
        rec.session_secret = '';
        rec.expires_at = '';
        this.saveRecord(cfg, rec);
        const boot = await this.bootstrap(addonId, true);
        if (boot.authenticated && attempt === 0) {
          rec = this.loadRecord(cfg);
          continue;
        }
        return {
          ok: false,
          status: 428,
          statusCode: 428,
          needsVerification: true,
          error: 'VERIFY_REQUIRED',
          auth_url: boot.authUrl ?? '',
          open_auth_url: boot.authUrl ?? '',
        };
      }

      if (res.status === 428 && origin === 'gateway' && code === 'VERIFY_REQUIRED') {
        this.blockedSessionId.set(addonId, rec.session_id);
        const boot = await this.bootstrap(addonId, true);
        return {
          ok: false,
          status: 428,
          statusCode: 428,
          needsVerification: true,
          error: 'VERIFY_REQUIRED',
          auth_url: boot.authUrl ?? '',
          open_auth_url: boot.authUrl ?? '',
        };
      }

      const out: Record<string, unknown> = {
        ok: res.ok,
        status: res.status,
        statusCode: res.status,
        url: res.url || targetUrl,
        body: res.body,
        headers: res.headers,
      };
      if (code || origin || action) {
        out.error = String(contract.error ?? '');
        out.code = code;
        out.origin = origin;
        out.action = action;
      } else if (!res.ok && res.error) {
        out.error = res.error;
      }
      return out;
    }

    return { ok: false, status: 428, statusCode: 428, needsVerification: true, error: 'VERIFY_REQUIRED' };
  }
}
