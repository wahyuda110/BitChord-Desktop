// web/desktop/src/services/discord.ts — Discord Rich Presence gateway & encrypted DPAPI token store
import { app } from 'electron';
import type { DiscordNowPlaying, DiscordPresenceOptions, DiscordState } from '@bitchord/shared/bridge';
import { desktopFetch } from '../httpClient';
import { decryptSecret, encryptSecret, getStore, removeStore, setStore, type EncryptedBlob } from '../store';

export const APPLICATION_ID = '1543679166967193620';
const GATEWAY = 'wss://gateway.discord.gg/?v=9&encoding=json';
const API = 'https://discord.com/api/v9';
const PROJECT_URL = 'https://github.com/kushagrasinghx/BitChord';
const DEFAULT_BUTTON_1 = 'Listen on YouTube Music';
const DEFAULT_BUTTON_2 = 'Visit BitChord';
const APP_NAME = 'BitChord';

const INITIAL_RECONNECT_MS = 1_000;
const MAX_RECONNECT_MS = 60_000;
const STALE_GRACE_MS = 15_000;
const SESSION_WAIT_MS = 20_000;
const IDLE_CLOSE_MS = 5 * 60_000;

const ACCOUNT_KEY = 'discord.account';
const ENABLED_KEY = 'discord.enabled';

interface StoredAccount {
  token: EncryptedBlob | string;
  user: { id: string; name: string; username: string; avatarUrl: string | null };
}

interface ResolvedAccount {
  token: string;
  user: { id: string; name: string; username: string; avatarUrl: string | null };
}

let superProperties: string | null = null;
function superPropertiesBase64(): string {
  const ua = app.userAgentFallback || `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${process.versions.chrome} Safari/537.36`;
  superProperties ??= Buffer.from(
    JSON.stringify({
      os: 'Windows',
      browser: 'Chrome',
      device: '',
      system_locale: app.getLocale() || 'en-US',
      browser_user_agent: ua,
      browser_version: process.versions.chrome ?? '',
      os_version: '',
      referrer: '',
      referring_domain: '',
      release_channel: 'stable',
      client_build_number: 352675,
      client_event_source: null,
    }),
    'utf8',
  ).toString('base64');
  return superProperties;
}

async function api<T>(token: string, endpoint: string, init: { method?: string; body?: string } = {}): Promise<T> {
  const response = await desktopFetch(`${API}${endpoint}`, {
    method: init.method ?? 'GET',
    origin: 'https://discord.com',
    referer: 'https://discord.com/',
    cookieHeader: null,
    headers: {
      Authorization: token,
      'X-Super-Properties': superPropertiesBase64(),
      ...(init.body && { 'Content-Type': 'application/json' }),
    },
    body: init.body ?? null,
    timeoutMs: 15_000,
  });
  if (response.status === 401) throw Object.assign(new Error('Discord refused the token'), { code: 'unauthenticated' });
  if (!response.ok) throw new Error(`Discord ${endpoint} failed (${response.status})`);
  return (await response.json()) as T;
}

export async function fetchDiscordUser(token: string): Promise<ResolvedAccount['user']> {
  const me = await api<{ id: string; username: string; global_name?: string | null; avatar?: string | null }>(token, '/users/@me');
  return {
    id: me.id,
    username: me.username,
    name: me.global_name || me.username,
    avatarUrl: me.avatar ? `https://cdn.discordapp.com/avatars/${me.id}/${me.avatar}.png` : null,
  };
}

const artwork = new Map<string, string | null>();
async function externalAsset(token: string, imageUrl: string): Promise<string | null> {
  if (artwork.has(imageUrl)) return artwork.get(imageUrl)!;
  try {
    const list = await api<{ external_asset_path?: string }[]>(token, `/applications/${APPLICATION_ID}/external-assets`, {
      method: 'POST',
      body: JSON.stringify({ urls: [imageUrl] }),
    });
    const assetPath = list[0]?.external_asset_path;
    const asset = assetPath ? `mp:${assetPath}` : null;
    artwork.set(imageUrl, asset);
    if (artwork.size > 50) artwork.delete(artwork.keys().next().value!);
    return asset;
  } catch {
    return null;
  }
}

type Presence = { activities: unknown[]; afk: boolean; since: number; status: string };

interface Payload {
  op: number;
  d?: unknown;
  s?: number | null;
  t?: string | null;
}

const OP = {
  DISPATCH: 0,
  HEARTBEAT: 1,
  IDENTIFY: 2,
  PRESENCE_UPDATE: 3,
  RESUME: 6,
  RECONNECT: 7,
  INVALID_SESSION: 9,
  HELLO: 10,
  HEARTBEAT_ACK: 11,
};

class Gateway {
  private socket: WebSocket | null = null;
  private sequence = 0;
  private sessionId: string | null = null;
  private resumeUrl: string | null = null;
  private heartbeatInterval = 0;
  private heartbeatTimer: ReturnType<typeof setTimeout> | undefined;
  private awaitingAck = false;
  private lastAckAt = 0;
  private immediateRetry = false;
  private backoff = INITIAL_RECONNECT_MS;
  private retryTimer: ReturnType<typeof setTimeout> | undefined;
  private looping = false;
  private closed = false;
  private ready = false;
  private readyWaiters: (() => void)[] = [];
  private lastPresence: Presence | null = null;
  private delivered: string | null = null;

  constructor(
    private readonly token: string,
    private readonly onStatus: (status: DiscordState['gateway'], problem?: string) => void,
    private readonly url = GATEWAY,
  ) {}

  connect(): void {
    if (this.closed || this.looping) return;
    this.looping = true;
    this.open();
  }

  retryNow(): void {
    if (this.closed || this.socket || !this.looping) return;
    clearTimeout(this.retryTimer);
    this.open();
  }

  private open(): void {
    if (this.closed) return;
    this.onStatus('connecting');
    const socket = new WebSocket(this.resumeUrl ?? this.url);
    this.socket = socket;
    let opened = false;
    socket.onopen = () => {
      opened = true;
      this.backoff = INITIAL_RECONNECT_MS;
    };
    socket.onmessage = (event) => {
      try {
        this.onMessage(JSON.parse(String(event.data)) as Payload);
      } catch {
        // Ignore malformed gateway frame.
      }
    };
    socket.onclose = (event) => {
      if (this.socket !== socket) return;
      this.teardown();
      if (this.closed) return;
      if (event.code === 4004) {
        this.looping = false;
        this.onStatus('error', 'Discord refused the token. Connect the account again.');
        return;
      }
      if (!opened) this.forgetSession();
      if (this.immediateRetry) {
        this.immediateRetry = false;
        this.open();
        return;
      }
      this.onStatus('connecting');
      this.retryTimer = setTimeout(() => this.open(), this.backoff);
      this.backoff = Math.min(this.backoff * 2, MAX_RECONNECT_MS);
    };
  }

  private teardown(): void {
    this.ready = false;
    this.awaitingAck = false;
    this.delivered = null;
    clearTimeout(this.heartbeatTimer);
    const socket = this.socket;
    this.socket = null;
    if (socket && socket.readyState <= WebSocket.OPEN) socket.close();
  }

  private forgetSession(): void {
    this.resumeUrl = null;
    this.sessionId = null;
    this.sequence = 0;
  }

  private drop(): void {
    this.ready = false;
    this.socket?.close();
  }

  private send(op: number, d: unknown): boolean {
    if (this.socket?.readyState !== WebSocket.OPEN) return false;
    this.socket.send(JSON.stringify({ op, d }));
    return true;
  }

  private onMessage(payload: Payload): void {
    if (typeof payload.s === 'number') this.sequence = payload.s;
    switch (payload.op) {
      case OP.DISPATCH:
        if (payload.t === 'READY') {
          const ready = payload.d as { session_id: string; resume_gateway_url: string };
          this.sessionId = ready.session_id;
          this.resumeUrl = `${ready.resume_gateway_url}/?v=9&encoding=json`;
          this.sessionReady();
        } else if (payload.t === 'RESUMED') {
          this.sessionReady();
        }
        break;
      case OP.HEARTBEAT:
        this.heartbeat();
        break;
      case OP.HEARTBEAT_ACK:
        this.awaitingAck = false;
        this.lastAckAt = Date.now();
        break;
      case OP.RECONNECT:
        this.immediateRetry = true;
        this.drop();
        break;
      case OP.INVALID_SESSION:
        this.forgetSession();
        setTimeout(() => this.identify(), 150);
        break;
      case OP.HELLO:
        this.heartbeatInterval = (payload.d as { heartbeat_interval: number }).heartbeat_interval;
        if (this.sequence > 0 && this.sessionId) {
          this.send(OP.RESUME, { token: this.token, session_id: this.sessionId, seq: this.sequence });
        } else {
          this.identify();
        }
        this.startHeartbeats();
        break;
    }
  }

  private identify(): void {
    this.send(OP.IDENTIFY, {
      token: this.token,
      capabilities: 16381,
      properties: { os: 'Windows', browser: 'Chrome', device: '' },
      presence: { status: 'online', since: 0, activities: [], afk: false },
      compress: false,
      client_state: {
        guild_versions: {},
        highest_last_message_id: '0',
        read_state_version: 0,
        user_guild_settings_version: -1,
        user_settings_version: -1,
        private_channels_version: '0',
        api_code_version: 0,
      },
    });
  }

  private heartbeat(): void {
    this.send(OP.HEARTBEAT, this.sequence || null);
  }

  private startHeartbeats(): void {
    clearTimeout(this.heartbeatTimer);
    this.awaitingAck = false;
    this.lastAckAt = Date.now();
    const beat = () => {
      if (this.awaitingAck) return this.drop();
      this.awaitingAck = true;
      this.heartbeat();
      this.heartbeatTimer = setTimeout(beat, this.heartbeatInterval);
    };
    this.heartbeatTimer = setTimeout(beat, this.heartbeatInterval * Math.random());
  }

  private stale(): boolean {
    return this.heartbeatInterval > 0 && this.lastAckAt > 0 && Date.now() - this.lastAckAt > this.heartbeatInterval + STALE_GRACE_MS;
  }

  private sessionReady(): void {
    this.lastAckAt = Date.now();
    this.ready = true;
    this.onStatus('ready');
    this.readyWaiters.splice(0).forEach((resolve) => resolve());
    if (this.lastPresence) this.deliver(this.lastPresence);
  }

  private deliver(presence: Presence): void {
    const json = JSON.stringify(presence);
    if (this.delivered === json) return;
    if (this.send(OP.PRESENCE_UPDATE, presence)) this.delivered = json;
  }

  async sendActivity(presence: Presence): Promise<void> {
    this.lastPresence = presence;
    if (this.closed) return;
    if (this.ready && this.stale()) this.drop();
    this.connect();
    this.retryNow();
    if (!this.ready) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, SESSION_WAIT_MS);
        this.readyWaiters.push(() => {
          clearTimeout(timer);
          resolve();
        });
      });
    }
    if (this.ready) this.deliver(presence);
  }

  clearActivity(): void {
    const presence: Presence = { activities: [], afk: true, since: 0, status: 'online' };
    this.lastPresence = presence;
    if (this.ready && !this.stale()) this.deliver(presence);
  }

  close(): void {
    this.closed = true;
    this.looping = false;
    clearTimeout(this.retryTimer);
    this.lastPresence = null;
    this.forgetSession();
    this.teardown();
    this.onStatus('off');
  }
}

function resolveVariables(text: string, track: DiscordNowPlaying): string {
  return text
    .replaceAll('{song_name}', track.title)
    .replaceAll('{artist_name}', track.artist)
    .replaceAll('{album_name}', track.album ?? '');
}

const ACTIVITY_TYPES = { playing: 0, listening: 2, watching: 3, competing: 5 } as const;

async function buildPresence(token: string, track: DiscordNowPlaying, options: DiscordPresenceOptions): Promise<Presence> {
  const now = Date.now();
  const rate = track.playbackRate > 0 ? track.playbackRate : 1;
  const watchUrl = `https://music.youtube.com/watch?v=${track.videoId}`;
  const buttons: [string, string][] = [];
  if (options.button1Visible) buttons.push([resolveVariables(options.button1Text || DEFAULT_BUTTON_1, track), watchUrl]);
  if (options.button2Visible) buttons.push([resolveVariables(options.button2Text || DEFAULT_BUTTON_2, track), PROJECT_URL]);
  const art = track.artworkUrl?.startsWith('http') ? track.artworkUrl : null;
  const largeImage = art ? ((await externalAsset(token, art)) ?? art) : null;
  return {
    activities: [
      {
        name: options.activityName.trim() || APP_NAME,
        details: rate !== 1 ? `${track.title} [${rate.toFixed(2)}x]` : track.title,
        details_url: watchUrl,
        state: track.artist,
        state_url: null,
        type: ACTIVITY_TYPES[options.activityType] ?? 2,
        status_display_type: options.useDetails ? 2 : 1,
        timestamps: {
          start: Math.round(now - track.positionMs / rate),
          end: Math.round(now + Math.max(0, track.durationMs - track.positionMs) / rate),
        },
        assets: { large_image: largeImage, small_image: null, large_text: null, small_text: null },
        ...(buttons.length && {
          buttons: buttons.map(([label]) => label),
          metadata: { button_urls: buttons.map(([, url]) => url) },
          application_id: APPLICATION_ID,
        }),
        url: null,
      },
    ],
    afk: true,
    since: now,
    status: options.status,
  };
}

export const AVAILABLE = true;

let gateway: Gateway | null = null;
let gatewayStatus: DiscordState['gateway'] = 'off';
let gatewayProblem: string | null = null;
let idleTimer: ReturnType<typeof setTimeout> | undefined;
let listener: ((state: DiscordState) => void) | null = null;

export function onDiscordState(callback: (state: DiscordState) => void): void {
  listener = callback;
}

function loadAccount(): ResolvedAccount | null {
  const stored = getStore<StoredAccount>(ACCOUNT_KEY);
  if (!stored) return null;
  const token = decryptSecret(stored.token);
  if (!token) return null;
  return { token, user: stored.user };
}

function loadEnabled(): boolean {
  return getStore<boolean>(ENABLED_KEY) ?? false;
}

export function discordState(): DiscordState {
  const held = loadAccount();
  return {
    available: AVAILABLE,
    connected: !!held,
    enabled: loadEnabled(),
    user: held ? { name: held.user.name, username: held.user.username, avatarUrl: held.user.avatarUrl } : null,
    gateway: gatewayStatus,
    problem: gatewayProblem,
  };
}

function announce(): void {
  listener?.(discordState());
}

function closeGateway(): void {
  clearTimeout(idleTimer);
  gateway?.close();
  gateway = null;
}

function ensureGateway(token: string): Gateway {
  gateway ??= new Gateway(token, (status, problem) => {
    gatewayStatus = status;
    gatewayProblem = problem ?? (status === 'error' ? gatewayProblem : null);
    announce();
  });
  return gateway;
}

export async function saveConnectedToken(token: string): Promise<DiscordState> {
  const user = await fetchDiscordUser(token);
  setStore(ACCOUNT_KEY, { token: encryptSecret(token), user } satisfies StoredAccount);
  setStore(ENABLED_KEY, true);
  gatewayProblem = null;
  announce();
  return discordState();
}

export async function setPresence(track: DiscordNowPlaying | null, options: DiscordPresenceOptions): Promise<void> {
  const held = loadAccount();
  if (!held || !loadEnabled()) return;
  clearTimeout(idleTimer);
  if (!track) {
    gateway?.clearActivity();
    idleTimer = setTimeout(closeGateway, IDLE_CLOSE_MS);
    return;
  }
  const presence = await buildPresence(held.token, track, options);
  await ensureGateway(held.token).sendActivity(presence);
}

export function shutdownDiscord(): void {
  gateway?.clearActivity();
  closeGateway();
}

export function setEnabled(on: boolean): DiscordState {
  setStore(ENABLED_KEY, on);
  if (!on) closeGateway();
  announce();
  return discordState();
}

export function disconnect(): DiscordState {
  closeGateway();
  gatewayStatus = 'off';
  gatewayProblem = null;
  artwork.clear();
  removeStore(ACCOUNT_KEY);
  announce();
  return discordState();
}
