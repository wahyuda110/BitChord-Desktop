// web/desktop/src/authWindows.ts — system-browser sign-in for YouTube Music + in-app popups for Spotify & Discord
import { BrowserWindow, ipcMain, session } from 'electron';
import type { ChildProcess } from 'node:child_process';
import * as path from 'node:path';
import type { BridgeEvent } from '@bitchord/shared/bridge';
import {
  captureYoutubeCookies,
  findSystemChromiumBrowser,
  gracefulCloseBrowserProcess,
  launchInteractiveBrowser,
  type SystemBrowser,
} from './browserSignIn';
import * as discord from './services/discord';
import * as spotify from './services/spotify';
import * as ytAuth from './services/ytAuth';

const YT_SIGNIN_URL =
  'https://accounts.google.com/ServiceLogin?ltmpl=music&service=youtube&prompt=select_account&continue=https%3A%2F%2Fmusic.youtube.com%2F';
const SPOTIFY_SIGNIN_URL = 'https://accounts.spotify.com/login?continue=https%3A%2F%2Fopen.spotify.com%2F';
const DISCORD_SIGNIN_URL = 'https://discord.com/app';

const DISCORD_TOKEN_SNIPPET = `(() => {
  try {
    const frame = document.createElement('iframe');
    frame.style.display = 'none';
    document.body.appendChild(frame);
    const raw = frame.contentWindow?.localStorage.getItem('token') ?? null;
    frame.remove();
    return raw ? raw.slice(1, -1) : '';
  } catch {
    return '';
  }
})()`;

const activePopups = new Map<string, BrowserWindow>();

interface YtLoginUiState {
  phase: 'waiting' | 'capturing' | 'success' | 'error' | 'no-browser';
  browserName: string | null;
  message: string;
}

interface ActiveYtFlow {
  dialog: BrowserWindow;
  browser: SystemBrowser | null;
  targetUrl: string;
  proc: ChildProcess | null;
  broadcast: (event: BridgeEvent) => void;
  capturing: boolean;
  cancelled: boolean;
  completed: boolean;
}

let ytFlow: ActiveYtFlow | null = null;
let ytIpcRegistered = false;

function pushYtUiState(state: YtLoginUiState): void {
  if (ytFlow && !ytFlow.dialog.isDestroyed()) {
    ytFlow.dialog.webContents.send('bitchord:yt-login-state', state);
  }
}

function ytDialogHtml(): string {
  return `<!doctype html>
<html lang="id">
<head>
<meta charset="utf-8" />
<title>Sign in to YouTube Music</title>
<style>
  * { box-sizing: border-box; }
  html, body {
    margin: 0; padding: 0; height: 100%;
    background: #1c1c1e; color: #f5f5f7;
    font-family: "Segoe UI", system-ui, -apple-system, sans-serif;
    user-select: none;
  }
  .wrap { padding: 22px 24px 20px; display: flex; flex-direction: column; height: 100%; gap: 14px; }
  h1 { margin: 0; font-size: 18px; font-weight: 700; letter-spacing: -0.01em; display: flex; align-items: center; gap: 8px; }
  .dot { width: 10px; height: 10px; border-radius: 50%; background: #fa2d48; display: inline-block; }
  .desc { margin: 0; font-size: 13px; line-height: 1.5; color: #c7c7cc; }
  .steps { margin: 0; padding-left: 18px; font-size: 13px; line-height: 1.55; color: #e5e5ea; }
  .steps li { margin-bottom: 4px; }
  .status {
    padding: 10px 12px; border-radius: 10px; font-size: 12.5px; line-height: 1.45;
    background: #2c2c2e; color: #e5e5ea; display: flex; align-items: center; gap: 10px;
  }
  .status.error { background: rgba(255, 69, 58, 0.16); color: #ff8a80; border: 1px solid rgba(255, 69, 58, 0.35); }
  .status.success { background: rgba(48, 209, 88, 0.16); color: #6ee79c; border: 1px solid rgba(48, 209, 88, 0.35); }
  .spinner {
    width: 14px; height: 14px; border: 2px solid rgba(255,255,255,0.22);
    border-top-color: #fa2d48; border-radius: 50%; flex: none;
    animation: spin 0.8s linear infinite;
  }
  @keyframes spin { to { transform: rotate(360deg); } }
  .manual { display: none; flex-direction: column; gap: 8px; }
  .manual.open { display: flex; }
  textarea {
    width: 100%; height: 74px; resize: none; border-radius: 8px; padding: 8px 10px;
    background: #141416; color: #f5f5f7; border: 1px solid #3a3a3c;
    font-family: Consolas, monospace; font-size: 11.5px; user-select: text;
  }
  textarea:focus { outline: none; border-color: #fa2d48; }
  .actions { margin-top: auto; display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  button {
    border: 0; border-radius: 18px; padding: 8px 15px; font-size: 13px; font-weight: 600;
    cursor: pointer; transition: filter 0.15s, background 0.15s;
  }
  button:disabled { opacity: 0.5; cursor: not-allowed; }
  .primary { background: #fa2d48; color: #fff; }
  .primary:hover:not(:disabled) { filter: brightness(1.08); }
  .secondary { background: #2c2c2e; color: #f5f5f7; }
  .secondary:hover:not(:disabled) { background: #3a3a3c; }
  .ghost { background: transparent; color: #a1a1a6; margin-left: auto; }
  .ghost:hover:not(:disabled) { color: #f5f5f7; }
</style>
</head>
<body>
<div class="wrap">
  <h1><span class="dot"></span> Login YouTube Music</h1>
  <ol class="steps" id="steps">
    <li>Login akun Google di jendela <strong id="browser-name">Chrome</strong> yang baru terbuka hingga halaman <strong>YouTube Music</strong> muncul.</li>
    <li>Setelah berhasil masuk, klik <strong>Selesai &amp; Hubungkan</strong> di bawah (atau tutup jendela browser tersebut).</li>
  </ol>
  <div class="status" id="status"><span class="spinner" id="spinner"></span><span id="status-text">Menunggu login di browser…</span></div>
  <div class="manual" id="manual-box">
    <textarea id="cookie-input" placeholder="Tempel header Cookie dari music.youtube.com (harus mengandung SAPISID / __Secure-3PAPISID)..."></textarea>
    <div style="display:flex;gap:8px;">
      <button class="primary" id="save-cookie">Simpan Cookie</button>
      <button class="secondary" id="close-manual">Kembali</button>
    </div>
  </div>
  <div class="actions" id="main-actions">
    <button class="primary" id="finish-btn">Selesai &amp; Hubungkan</button>
    <button class="secondary" id="retry-btn" style="display:none;">Buka Ulang Browser</button>
    <button class="secondary" id="manual-btn">Tempel Cookie</button>
    <button class="ghost" id="cancel-btn">Batal</button>
  </div>
</div>
<script>
  const api = window.bitchordDesktop;
  const browserNameEl = document.getElementById('browser-name');
  const statusEl = document.getElementById('status');
  const statusText = document.getElementById('status-text');
  const spinner = document.getElementById('spinner');
  const finishBtn = document.getElementById('finish-btn');
  const retryBtn = document.getElementById('retry-btn');
  const manualBtn = document.getElementById('manual-btn');
  const cancelBtn = document.getElementById('cancel-btn');
  const manualBox = document.getElementById('manual-box');
  const mainActions = document.getElementById('main-actions');
  const stepsEl = document.getElementById('steps');
  const cookieInput = document.getElementById('cookie-input');
  const saveCookieBtn = document.getElementById('save-cookie');
  const closeManualBtn = document.getElementById('close-manual');

  function applyState(s) {
    if (s.browserName) browserNameEl.textContent = s.browserName;
    statusEl.className = 'status' + (s.phase === 'error' || s.phase === 'no-browser' ? ' error' : s.phase === 'success' ? ' success' : '');
    statusText.textContent = s.message;
    spinner.style.display = (s.phase === 'waiting' || s.phase === 'capturing') ? 'inline-block' : 'none';
    const busy = s.phase === 'capturing' || s.phase === 'success';
    finishBtn.disabled = busy;
    retryBtn.disabled = busy;
    saveCookieBtn.disabled = busy;
    if (s.phase === 'error') {
      finishBtn.style.display = 'none';
      retryBtn.style.display = 'inline-block';
    } else if (s.phase === 'no-browser') {
      finishBtn.style.display = 'none';
      retryBtn.style.display = 'none';
      manualBox.classList.add('open');
      stepsEl.style.display = 'none';
    } else {
      finishBtn.style.display = 'inline-block';
      retryBtn.style.display = 'none';
    }
  }

  api.onYtLoginState(applyState);
  finishBtn.addEventListener('click', () => api.ytLoginAction('finish'));
  retryBtn.addEventListener('click', () => api.ytLoginAction('retry'));
  cancelBtn.addEventListener('click', () => api.ytLoginAction('cancel'));
  manualBtn.addEventListener('click', () => {
    manualBox.classList.add('open');
    stepsEl.style.display = 'none';
    mainActions.style.display = 'none';
    cookieInput.focus();
  });
  closeManualBtn.addEventListener('click', () => {
    manualBox.classList.remove('open');
    stepsEl.style.display = 'block';
    mainActions.style.display = 'flex';
  });
  saveCookieBtn.addEventListener('click', () => {
    const val = cookieInput.value.trim();
    if (!val) return;
    api.ytLoginAction('finish', val);
  });
</script>
</body>
</html>`;
}

async function runYtCapture(flow: ActiveYtFlow, manualCookie?: string): Promise<void> {
  if (flow.capturing || flow.cancelled || flow.completed) return;
  flow.capturing = true;
  try {
    pushYtUiState({
      phase: 'capturing',
      browserName: flow.browser?.name ?? null,
      message: manualCookie ? 'Memverifikasi cookie YouTube Music…' : 'Mengambil sesi akun YouTube Music…',
    });

    let cookieHeader: string;
    if (manualCookie) {
      if (flow.proc) {
        const procToClose = flow.proc;
        flow.proc = null;
        await gracefulCloseBrowserProcess(procToClose);
      }
      cookieHeader = manualCookie;
    } else {
      if (!flow.browser) {
        throw new Error('Browser Chrome/Edge tidak ditemukan. Gunakan opsi Tempel Cookie.');
      }
      if (flow.proc) {
        const procToClose = flow.proc;
        flow.proc = null;
        await gracefulCloseBrowserProcess(procToClose);
      }
      cookieHeader = await captureYoutubeCookies(flow.browser);
    }

    const state = await ytAuth.adoptCapturedCookieHeader(cookieHeader);
    if (!state.signedIn) {
      throw new Error(state.problem || 'Cookie terbaca tetapi YouTube tidak menerima sesi tersebut. Silakan coba login ulang.');
    }

    flow.completed = true;
    flow.broadcast({ event: 'yt.authState', data: state });
    pushYtUiState({
      phase: 'success',
      browserName: flow.browser?.name ?? null,
      message: `Berhasil terhubung sebagai ${state.active?.name ?? 'YouTube Music'}!`,
    });
    setTimeout(() => {
      if (!flow.dialog.isDestroyed()) flow.dialog.close();
    }, 850);
  } catch (error) {
    if (!flow.cancelled) {
      pushYtUiState({
        phase: 'error',
        browserName: flow.browser?.name ?? null,
        message: error instanceof Error ? error.message : String(error),
      });
    }
  } finally {
    flow.capturing = false;
  }
}

function startBrowserForFlow(flow: ActiveYtFlow): void {
  if (!flow.browser) {
    pushYtUiState({
      phase: 'no-browser',
      browserName: null,
      message: 'Google Chrome atau Microsoft Edge tidak ditemukan. Tempel Cookie dari browser secara manual.',
    });
    return;
  }
  pushYtUiState({
    phase: 'waiting',
    browserName: flow.browser.name,
    message: `Jendela ${flow.browser.name} terbuka. Selesaikan login lalu klik "Selesai & Hubungkan" atau tutup browser tersebut.`,
  });

  const proc = launchInteractiveBrowser(flow.browser, flow.targetUrl);
  flow.proc = proc;

  proc.once('exit', () => {
    if (flow.proc === proc) flow.proc = null;
    if (flow.cancelled || flow.completed || flow.capturing) return;
    // Wait briefly for Chromium file handles to flush, then read cookies automatically.
    setTimeout(() => {
      if (!flow.cancelled && !flow.completed && !flow.capturing) {
        void runYtCapture(flow);
      }
    }, 350);
  });
}

function ensureYtLoginIpc(): void {
  if (ytIpcRegistered) return;
  ytIpcRegistered = true;

  ipcMain.handle('bitchord:yt-login-action', async (_event, action: 'finish' | 'retry' | 'cancel', payload?: string) => {
    const flow = ytFlow;
    if (!flow) return;
    if (action === 'cancel') {
      flow.cancelled = true;
      const proc = flow.proc;
      flow.proc = null;
      if (proc) await gracefulCloseBrowserProcess(proc);
      if (!flow.dialog.isDestroyed()) flow.dialog.close();
      return;
    }
    if (action === 'retry') {
      if (flow.capturing) return;
      if (flow.proc) {
        const proc = flow.proc;
        flow.proc = null;
        await gracefulCloseBrowserProcess(proc);
      }
      startBrowserForFlow(flow);
      return;
    }
    if (action === 'finish') {
      await runYtCapture(flow, payload?.trim() || undefined);
    }
  });
}

function createAuthPopup(key: string, title: string, url: string, parent: BrowserWindow | null, icon?: string): BrowserWindow {
  const existing = activePopups.get(key);
  if (existing && !existing.isDestroyed()) {
    existing.focus();
    return existing;
  }

  const popup = new BrowserWindow({
    width: 520,
    height: 700,
    title,
    parent: parent ?? undefined,
    backgroundColor: '#1f1f1f',
    autoHideMenuBar: true,
    ...(icon && { icon }),
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
    },
  });
  popup.setMenuBarVisibility(false);
  activePopups.set(key, popup);
  popup.on('closed', () => {
    activePopups.delete(key);
  });
  void popup.loadURL(url);
  return popup;
}

export function isAuthUrl(url: string): 'youtube' | 'spotify' | 'discord' | null {
  try {
    const host = new URL(url).hostname.toLowerCase();
    if (host === 'accounts.google.com' || host === 'music.youtube.com' || host === 'www.youtube.com') return 'youtube';
    if (host === 'accounts.spotify.com' || host === 'open.spotify.com') return 'spotify';
    if (host === 'discord.com') return 'discord';
    return null;
  } catch {
    return null;
  }
}

export function openYoutubeLogin(
  parent: BrowserWindow | null,
  broadcast: (event: BridgeEvent) => void,
  url = YT_SIGNIN_URL,
  icon?: string,
): void {
  ensureYtLoginIpc();

  if (ytFlow && !ytFlow.dialog.isDestroyed()) {
    ytFlow.dialog.focus();
    return;
  }

  const browser = findSystemChromiumBrowser();
  const dialog = new BrowserWindow({
    width: 480,
    height: 345,
    title: 'Sign in to YouTube Music',
    parent: parent ?? undefined,
    resizable: false,
    minimizable: false,
    maximizable: false,
    backgroundColor: '#1c1c1e',
    autoHideMenuBar: true,
    ...(icon && { icon }),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });
  dialog.setMenuBarVisibility(false);

  const flow: ActiveYtFlow = {
    dialog,
    browser,
    targetUrl: url || YT_SIGNIN_URL,
    proc: null,
    broadcast,
    capturing: false,
    cancelled: false,
    completed: false,
  };
  ytFlow = flow;

  dialog.on('closed', () => {
    flow.cancelled = true;
    if (ytFlow === flow) ytFlow = null;
    if (flow.proc) {
      const proc = flow.proc;
      flow.proc = null;
      void gracefulCloseBrowserProcess(proc);
    }
  });

  dialog.webContents.once('did-finish-load', () => {
    startBrowserForFlow(flow);
  });

  void dialog.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(ytDialogHtml())}`);
}

export function openSpotifyLogin(
  parent: BrowserWindow | null,
  broadcast: (event: BridgeEvent) => void,
  url = SPOTIFY_SIGNIN_URL,
  icon?: string,
): void {
  const popup = createAuthPopup('spotify', 'Sign in to Spotify', url, parent, icon);
  let finished = false;

  const checkDone = async (navUrl: string) => {
    if (finished || popup.isDestroyed()) return;
    if (!navUrl.startsWith('https://open.spotify.com')) return;
    const cookies = await session.defaultSession.cookies.get({ url: 'https://open.spotify.com/', name: 'sp_dc' }).catch(() => []);
    if (!cookies[0]?.value) return;
    finished = true;
    spotify.invalidateSession();
    const state = await spotify.authState().catch(() => null);
    if (state) broadcast({ event: 'spotify.authState', data: state });
    if (!popup.isDestroyed()) popup.close();
  };

  popup.webContents.on('did-navigate', (_e, navUrl) => void checkDone(navUrl));
  popup.webContents.on('did-navigate-in-page', (_e, navUrl) => void checkDone(navUrl));
}

export function openDiscordConnect(
  parent: BrowserWindow | null,
  broadcast: (event: BridgeEvent) => void,
  icon?: string,
): void {
  const popup = createAuthPopup('discord', 'Connect Discord', DISCORD_SIGNIN_URL, parent, icon);
  let settled = false;

  const pollTimer = setInterval(async () => {
    if (settled || popup.isDestroyed()) {
      clearInterval(pollTimer);
      return;
    }
    const currentUrl = popup.webContents.getURL();
    if (!currentUrl.startsWith('https://discord.com/')) return;
    try {
      const token = (await popup.webContents.executeJavaScript(DISCORD_TOKEN_SNIPPET, true)) as unknown;
      if (typeof token === 'string' && token.length > 20) {
        settled = true;
        clearInterval(pollTimer);
        const state = await discord.saveConnectedToken(token);
        broadcast({ event: 'discord.state', data: state });
        if (!popup.isDestroyed()) popup.close();
      }
    } catch {
      // Still navigating or loading Discord bundle.
    }
  }, 1000);

  popup.on('closed', () => clearInterval(pollTimer));
}
