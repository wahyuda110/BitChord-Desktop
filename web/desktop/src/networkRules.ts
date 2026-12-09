// web/desktop/src/networkRules.ts — replicates web/extension/lib/rules.ts on Electron webRequest
import { session } from 'electron';
import { applyInternalHeaderRules, removeHeaderCI, setHeaderCI } from './httpClient';

function isYoutubeHost(hostname: string): boolean {
  return hostname === 'music.youtube.com' || hostname === 'www.youtube.com' || hostname === 'youtube.com';
}

function isGooglevideoHost(hostname: string): boolean {
  return hostname === 'googlevideo.com' || hostname.endsWith('.googlevideo.com');
}

function deleteResponseHeaderCI(headers: Record<string, string[]>, name: string): void {
  const lower = name.toLowerCase();
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === lower) delete headers[key];
  }
}

export function installNetworkRules(getMainWebContentsId: () => number | null): void {
  const ses = session.defaultSession;

  ses.webRequest.onBeforeSendHeaders({ urls: ['<all_urls>'] }, (details, callback) => {
    const headers = { ...details.requestHeaders };

    // 1. Main-process desktopFetch calls (signed YouTube, BotGuard GenerateIT, Spotify, Apple Music, Discord).
    if (applyInternalHeaderRules(headers)) {
      callback({ requestHeaders: headers });
      return;
    }

    // 2. Renderer requests from the main BitChord app window only (never interfere with login popups).
    const mainId = getMainWebContentsId();
    if (mainId === null || details.webContentsId !== mainId) {
      callback({ requestHeaders: headers });
      return;
    }

    let url: URL;
    try {
      url = new URL(details.url);
    } catch {
      callback({ requestHeaders: headers });
      return;
    }

    const host = url.hostname.toLowerCase();

    // BotGuard Create allows any origin and refuses a rewritten YouTube Origin (rules.ts line 878).
    if (host === 'www.youtube.com' && url.pathname.startsWith('/api/jnn/')) {
      callback({ requestHeaders: headers });
      return;
    }

    if (isYoutubeHost(host)) {
      // Anonymous renderer requests never carry browser cookies (signed calls go through yt.fetch).
      removeHeaderCI(headers, 'Cookie');
      if (host === 'music.youtube.com' && url.pathname.startsWith('/youtubei/')) {
        setHeaderCI(headers, 'Origin', 'https://music.youtube.com');
        setHeaderCI(headers, 'Referer', 'https://music.youtube.com/');
        setHeaderCI(headers, 'X-Origin', 'https://music.youtube.com');
      } else if (host === 'www.youtube.com' && url.pathname.startsWith('/youtubei/')) {
        setHeaderCI(headers, 'Origin', 'https://www.youtube.com');
        setHeaderCI(headers, 'Referer', 'https://www.youtube.com/');
        setHeaderCI(headers, 'X-Origin', 'https://www.youtube.com');
      }
      callback({ requestHeaders: headers });
      return;
    }

    if (isGooglevideoHost(host)) {
      removeHeaderCI(headers, 'Cookie');
      // Direct URLs minted for VISIONOS must have NO Origin or Referer (rules.ts rule 7).
      if (url.searchParams.get('c') === 'VISIONOS' || details.url.includes('c=VISIONOS')) {
        removeHeaderCI(headers, 'Origin');
        removeHeaderCI(headers, 'Referer');
      } else {
        setHeaderCI(headers, 'Origin', 'https://www.youtube.com');
        setHeaderCI(headers, 'Referer', 'https://www.youtube.com/');
      }
      callback({ requestHeaders: headers });
      return;
    }

    callback({ requestHeaders: headers });
  });

  ses.webRequest.onHeadersReceived({ urls: ['<all_urls>'] }, (details, callback) => {
    const mainId = getMainWebContentsId();
    if (mainId === null || details.webContentsId !== mainId) {
      callback({ responseHeaders: details.responseHeaders });
      return;
    }

    let url: URL;
    try {
      url = new URL(details.url);
    } catch {
      callback({ responseHeaders: details.responseHeaders });
      return;
    }

    // Leave local app loopback and BotGuard Create untouched.
    if (url.hostname === '127.0.0.1' || url.hostname === 'localhost') {
      callback({ responseHeaders: details.responseHeaders });
      return;
    }
    if (url.hostname === 'www.youtube.com' && url.pathname.startsWith('/api/jnn/')) {
      callback({ responseHeaders: details.responseHeaders });
      return;
    }

    // Ensure YouTube, googlevideo, and third-party Addon/Module audio CDNs carry CORS headers
    // so <audio crossOrigin="anonymous"> + Web Audio (Automix/Crossfade) never play silent.
    const responseHeaders: Record<string, string[]> = { ...(details.responseHeaders ?? {}) };
    deleteResponseHeaderCI(responseHeaders, 'access-control-allow-origin');
    deleteResponseHeaderCI(responseHeaders, 'access-control-expose-headers');
    responseHeaders['Access-Control-Allow-Origin'] = ['*'];
    responseHeaders['Access-Control-Expose-Headers'] = ['*'];

    if (details.method === 'OPTIONS') {
      deleteResponseHeaderCI(responseHeaders, 'access-control-allow-headers');
      deleteResponseHeaderCI(responseHeaders, 'access-control-allow-methods');
      responseHeaders['Access-Control-Allow-Headers'] = ['*'];
      responseHeaders['Access-Control-Allow-Methods'] = ['GET, POST, HEAD, OPTIONS'];
    }

    callback({ responseHeaders });
  });
}
