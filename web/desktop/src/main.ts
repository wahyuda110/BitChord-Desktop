// web/desktop/src/main.ts — BitChord Desktop for Windows entrypoint
import { app, BrowserWindow, ipcMain, Menu, nativeImage, session, shell, Tray } from 'electron';
import * as fs from 'node:fs';
import * as path from 'node:path';
import type { BridgeEvent } from '@bitchord/shared/bridge';
import { isAuthUrl, openDiscordConnect, openSpotifyLogin, openYoutubeLogin } from './authWindows';
import { findSystemChromiumBrowser } from './browserSignIn';
import { registerBridgeRouter } from './bridgeRouter';
import { installNetworkRules } from './networkRules';
import { startLoopbackServer, type LoopbackServer } from './server';
import * as discord from './services/discord';
import { shutdownMornyeBridge } from './services/mornye';
import * as spotify from './services/spotify';
import * as ytAuth from './services/ytAuth';
import { loadWindowState, saveWindowState, saveWindowStateAsync, type WindowState } from './store';

const VERIFY_RUNTIME = process.argv.includes('--verify-runtime');

// Clean Chrome User-Agent before any window or network call so Google OAuth never rejects Electron.
const CLEAN_CHROME_UA = `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${process.versions.chrome} Safari/537.36`;
app.userAgentFallback = CLEAN_CHROME_UA;
app.setAppUserModelId('com.bitchord.app');

// Single-instance lock (skip during isolated --verify-runtime checks).
if (!VERIFY_RUNTIME && !app.requestSingleInstanceLock()) {
  app.quit();
  process.exit(0);
}

let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let server: LoopbackServer | null = null;
let quitting = false;
let windowState: WindowState = { width: 1280, height: 820, maximized: false, minimizeToTray: false };

function resolveAssetPath(filename: string): string | undefined {
  const candidates = app.isPackaged
    ? [path.join(process.resourcesPath, 'assets', filename)]
    : [path.resolve(__dirname, '../build', filename)];
  return candidates.find((p) => fs.existsSync(p));
}

function broadcastEvent(event: BridgeEvent): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('bitchord:bridge-event', event);
  }
}

function showMainWindow(): void {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function sendMediaCommand(command: 'toggle' | 'next' | 'previous'): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('bitchord:media-command', command);
  }
}

function buildTrayMenu(): Menu {
  return Menu.buildFromTemplate([
    { label: 'Open BitChord', click: () => showMainWindow() },
    { type: 'separator' },
    { label: 'Play / Pause', click: () => sendMediaCommand('toggle') },
    { label: 'Next Track', click: () => sendMediaCommand('next') },
    { label: 'Previous Track', click: () => sendMediaCommand('previous') },
    { type: 'separator' },
    {
      label: 'Minimize to Tray on Close',
      type: 'checkbox',
      checked: windowState.minimizeToTray === true,
      click: (item) => {
        windowState.minimizeToTray = item.checked;
        saveWindowState(windowState);
      },
    },
    { type: 'separator' },
    {
      label: 'Quit BitChord',
      click: () => {
        quitting = true;
        app.quit();
      },
    },
  ]);
}

function setupTray(): void {
  if (VERIFY_RUNTIME) return;
  const trayIconPath = resolveAssetPath('tray.png') ?? resolveAssetPath('icon.ico');
  if (!trayIconPath) return;
  const image = nativeImage.createFromPath(trayIconPath);
  if (image.isEmpty()) return;
  tray = new Tray(image);
  tray.setToolTip('BitChord');
  tray.setContextMenu(buildTrayMenu());
  tray.on('click', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (mainWindow.isVisible() && mainWindow.isFocused()) {
      mainWindow.hide();
    } else {
      showMainWindow();
    }
  });
}

function installCookieWatchers(): void {
  let ytTimer: ReturnType<typeof setTimeout> | undefined;
  let spTimer: ReturnType<typeof setTimeout> | undefined;
  session.defaultSession.cookies.on('changed', (_event, cookie) => {
    if (spotify.isSessionCookie(cookie)) {
      spotify.invalidateSession();
      clearTimeout(spTimer);
      spTimer = setTimeout(() => {
        void spotify
          .authState()
          .then((data) => broadcastEvent({ event: 'spotify.authState', data }))
          .catch(() => undefined);
      }, 1000);
      return;
    }
    if (ytAuth.isSessionCookie(cookie)) {
      ytAuth.invalidateAccounts();
      clearTimeout(ytTimer);
      ytTimer = setTimeout(() => {
        void ytAuth
          .authState(true)
          .then((data) => broadcastEvent({ event: 'yt.authState', data }))
          .catch(() => undefined);
      }, 1000);
    }
  });
}

let persistBoundsTimer: ReturnType<typeof setTimeout> | undefined;

function snapshotBounds(): void {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const maximized = mainWindow.isMaximized();
  if (!maximized && !mainWindow.isMinimized()) {
    const bounds = mainWindow.getBounds();
    windowState.width = bounds.width;
    windowState.height = bounds.height;
    windowState.x = bounds.x;
    windowState.y = bounds.y;
  }
  windowState.maximized = maximized;
}

function schedulePersistBounds(): void {
  snapshotBounds();
  if (persistBoundsTimer) clearTimeout(persistBoundsTimer);
  persistBoundsTimer = setTimeout(() => {
    persistBoundsTimer = undefined;
    snapshotBounds();
    void saveWindowStateAsync({ ...windowState });
  }, 350);
}

function persistBoundsSync(): void {
  if (persistBoundsTimer) {
    clearTimeout(persistBoundsTimer);
    persistBoundsTimer = undefined;
  }
  snapshotBounds();
  saveWindowState(windowState);
}

async function runRuntimeVerification(win: BrowserWindow, loopbackUrl: string): Promise<void> {
  const consoleErrors: string[] = [];
  win.webContents.on('console-message', (_event, level, message) => {
    if (level >= 3) consoleErrors.push(message);
  });

  const startedAt = Date.now();
  const timeoutMs = 28_000;

  while (Date.now() - startedAt < timeoutMs) {
    await new Promise((r) => setTimeout(r, 1000));
    try {
      const probe = (await win.webContents.executeJavaScript(
        `(async () => {
          const isDesktop = Boolean(window.bitchordDesktop?.isDesktop);
          const ping = await new Promise((resolve) => {
            const id = 'verify-' + Math.random().toString(36).slice(2);
            const timer = setTimeout(() => { window.removeEventListener('message', onMsg); resolve(null); }, 2500);
            function onMsg(ev) {
              if (ev.source === window && ev.data?.channel === 'bitchord-bridge' && ev.data?.direction === 'to-page' && ev.data?.id === id) {
                clearTimeout(timer);
                window.removeEventListener('message', onMsg);
                resolve(ev.data);
              }
            }
            window.addEventListener('message', onMsg);
            window.postMessage({ channel: 'bitchord-bridge', protocol: 1, direction: 'to-extension', id, method: 'ping', params: {} }, window.location.origin);
          });
          const links = document.querySelectorAll('a[href^="/album/"], a[href^="/playlist/"], a[href^="/artist/"], a[href^="/browse/"]').length;
          const imgs = document.querySelectorAll('main img').length;
          const bannerMissing = document.body.innerText.includes('Play YouTube Music with the BitChord extension');
          const title = document.querySelector('h1')?.textContent?.trim() ?? '';
          return { isDesktop, ping, links, imgs, bannerMissing, title, path: location.pathname };
        })()`,
        true,
      )) as {
        isDesktop: boolean;
        ping: { ok?: boolean; result?: { version?: string; capabilities?: string[] } } | null;
        links: number;
        imgs: number;
        bannerMissing: boolean;
        title: string;
        path: string;
      };

      if (probe.isDesktop && probe.ping?.ok && !probe.bannerMissing && (probe.links > 0 || probe.imgs > 0)) {
        const detectedBrowser = findSystemChromiumBrowser();
        const report = {
          ok: true,
          app: 'BitChord',
          elapsedMs: Date.now() - startedAt,
          loopbackUrl,
          isDesktop: probe.isDesktop,
          systemBrowser: detectedBrowser,
          bridgeVersion: probe.ping.result?.version ?? null,
          capabilities: probe.ping.result?.capabilities ?? [],
          bitchordBridge: Boolean(probe.ping.result?.capabilities?.includes('addon')),
          route: probe.path,
          heading: probe.title,
          homeLinksRendered: probe.links,
          homeImagesRendered: probe.imgs,
          extensionWarningBannerShown: probe.bannerMissing,
          consoleErrorCount: consoleErrors.length,
        };
        process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
        quitting = true;
        app.exit(0);
        return;
      }
    } catch {
      // Renderer still mounting.
    }
  }

  const failReport = {
    ok: false,
    elapsedMs: Date.now() - startedAt,
    loopbackUrl,
    consoleErrors,
  };
  process.stdout.write(`${JSON.stringify(failReport, null, 2)}\n`);
  quitting = true;
  app.exit(1);
}

async function createMainWindow(): Promise<void> {
  windowState = loadWindowState();
  const iconPath = resolveAssetPath('bitchord-emblem.ico') ?? resolveAssetPath('icon.ico');
  const appIcon = iconPath ? nativeImage.createFromPath(iconPath) : undefined;

  server = await startLoopbackServer();
  installNetworkRules(() => (mainWindow && !mainWindow.isDestroyed() ? mainWindow.webContents.id : null));
  registerBridgeRouter(() => mainWindow, broadcastEvent, iconPath);
  installCookieWatchers();

  Menu.setApplicationMenu(null);

  mainWindow = new BrowserWindow({
    width: windowState.width,
    height: windowState.height,
    ...(windowState.x !== undefined && windowState.y !== undefined && { x: windowState.x, y: windowState.y }),
    minWidth: 420,
    minHeight: 600,
    title: 'BitChord',
    backgroundColor: '#120e10',
    frame: false,
    titleBarStyle: 'hidden',
    autoHideMenuBar: true,
    show: false,
    ...(appIcon && !appIcon.isEmpty() && { icon: appIcon }),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      backgroundThrottling: false,
    },
  });

  if (process.platform === 'win32' && appIcon && !appIcon.isEmpty()) {
    mainWindow.setIcon(appIcon);
  }

  const emitWindowState = () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    mainWindow.webContents.send('bitchord:window-state', {
      maximized: mainWindow.isMaximized(),
      alwaysOnTop: mainWindow.isAlwaysOnTop(),
    });
  };

  ipcMain.removeHandler('bitchord:window-action');
  ipcMain.handle(
    'bitchord:window-action',
    (_ev, action: 'minimize' | 'toggle-maximize' | 'close' | 'get-state' | 'toggle-always-on-top') => {
      if (!mainWindow || mainWindow.isDestroyed()) return { maximized: false, alwaysOnTop: false };
      if (action === 'minimize') mainWindow.minimize();
      else if (action === 'toggle-maximize') {
        if (mainWindow.isMaximized()) mainWindow.unmaximize();
        else mainWindow.maximize();
      } else if (action === 'close') {
        mainWindow.close();
      } else if (action === 'toggle-always-on-top') {
        mainWindow.setAlwaysOnTop(!mainWindow.isAlwaysOnTop(), 'floating');
      }
      const next = {
        maximized: mainWindow.isMaximized(),
        alwaysOnTop: mainWindow.isAlwaysOnTop(),
      };
      emitWindowState();
      return next;
    },
  );

  mainWindow.on('maximize', emitWindowState);
  mainWindow.on('unmaximize', emitWindowState);
  mainWindow.on('enter-full-screen', emitWindowState);
  mainWindow.on('leave-full-screen', emitWindowState);
  mainWindow.on('always-on-top-changed', emitWindowState);

  if (windowState.maximized && !VERIFY_RUNTIME) {
    mainWindow.maximize();
  }

  mainWindow.once('ready-to-show', () => {
    if (!VERIFY_RUNTIME) mainWindow?.show();
  });

  mainWindow.on('resize', schedulePersistBounds);
  mainWindow.on('move', schedulePersistBounds);

  mainWindow.on('close', (event) => {
    persistBoundsSync();
    if (!quitting && windowState.minimizeToTray && tray) {
      event.preventDefault();
      mainWindow?.hide();
    }
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    const provider = isAuthUrl(url);
    if (provider === 'youtube') {
      openYoutubeLogin(mainWindow, broadcastEvent, url, iconPath);
      return { action: 'deny' };
    }
    if (provider === 'spotify') {
      openSpotifyLogin(mainWindow, broadcastEvent, url, iconPath);
      return { action: 'deny' };
    }
    if (provider === 'discord') {
      openDiscordConnect(mainWindow, broadcastEvent, iconPath);
      return { action: 'deny' };
    }
    if (/^https?:\/\//i.test(url)) {
      void shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  setupTray();
  await mainWindow.loadURL(`${server.url}/home`);

  if (VERIFY_RUNTIME) {
    void runRuntimeVerification(mainWindow, server.url);
  }
}

app.on('second-instance', () => {
  showMainWindow();
});

app.on('before-quit', () => {
  quitting = true;
  discord.shutdownDiscord();
  void shutdownMornyeBridge();
  void server?.close();
});

app.on('window-all-closed', () => {
  if (!windowState.minimizeToTray || quitting) {
    app.quit();
  }
});

void app.whenReady().then(() => {
  void createMainWindow().catch((err: unknown) => {
    process.stderr.write(`BitChord Desktop failed to start: ${err instanceof Error ? err.stack ?? err.message : String(err)}\n`);
    app.exit(1);
  });
});
