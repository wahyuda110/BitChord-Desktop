// web/desktop/src/preload.ts — bridges @bitchord/shared window.postMessage protocol to Electron IPC
import { contextBridge, ipcRenderer } from 'electron';
import { BRIDGE_CHANNEL, isBridgeRequest, type BridgeEvent, type BridgeEventMessage } from '@bitchord/shared/bridge';

contextBridge.exposeInMainWorld('bitchordDesktop', {
  isDesktop: true,
  platform: process.platform,
  openYoutubeLogin: () => ipcRenderer.invoke('bitchord:open-yt-login'),
  ytLoginAction: (action: 'finish' | 'retry' | 'cancel', payload?: string) =>
    ipcRenderer.invoke('bitchord:yt-login-action', action, payload),
  onYtLoginState: (listener: (state: unknown) => void) => {
    const wrapped = (_event: Electron.IpcRendererEvent, state: unknown) => listener(state);
    ipcRenderer.on('bitchord:yt-login-state', wrapped);
    return () => {
      ipcRenderer.removeListener('bitchord:yt-login-state', wrapped);
    };
  },
  windowAction: (action: 'minimize' | 'toggle-maximize' | 'close' | 'get-state' | 'toggle-always-on-top') =>
    ipcRenderer.invoke('bitchord:window-action', action) as Promise<{ maximized: boolean; alwaysOnTop: boolean }>,
  onWindowState: (listener: (state: { maximized: boolean; alwaysOnTop: boolean }) => void) => {
    const wrapped = (_event: Electron.IpcRendererEvent, state: { maximized: boolean; alwaysOnTop: boolean }) => listener(state);
    ipcRenderer.on('bitchord:window-state', wrapped);
    return () => {
      ipcRenderer.removeListener('bitchord:window-state', wrapped);
    };
  },
});

window.addEventListener('message', (event: MessageEvent) => {
  if (event.source !== window || event.origin !== window.location.origin) return;
  if (!isBridgeRequest(event.data)) return;
  const req = event.data;
  void ipcRenderer
    .invoke('bitchord:bridge', req)
    .then((response) => {
      window.postMessage(response, window.location.origin);
    })
    .catch((err: unknown) => {
      window.postMessage(
        {
          channel: BRIDGE_CHANNEL,
          protocol: req.protocol,
          direction: 'to-page',
          id: req.id,
          ok: false,
          error: { code: 'internal', message: err instanceof Error ? err.message : String(err) },
        },
        window.location.origin,
      );
    });
});

ipcRenderer.on('bitchord:bridge-event', (_event, payload: BridgeEvent) => {
  const msg: BridgeEventMessage = {
    channel: BRIDGE_CHANNEL,
    direction: 'event',
    payload,
  };
  window.postMessage(msg, window.location.origin);
});

ipcRenderer.on('bitchord:media-command', (_event, command: 'toggle' | 'next' | 'previous') => {
  const selector =
    command === 'toggle'
      ? 'button[aria-label="Play"], button[aria-label="Pause"]'
      : command === 'next'
        ? 'button[aria-label="Next"]'
        : 'button[aria-label="Previous"]';
  const btn = document.querySelector<HTMLButtonElement>(selector);
  btn?.click();
});
