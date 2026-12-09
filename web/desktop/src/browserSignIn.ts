// web/desktop/src/browserSignIn.ts — system Chromium browser sign-in (ported from BitChord DesktopBrowserSignIn.kt)
import { app } from 'electron';
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';

export interface SystemBrowser {
  name: 'Chrome' | 'Edge' | 'Brave' | 'Vivaldi';
  executable: string;
}

const SIGNING_COOKIES = ['SAPISID', '__Secure-3PAPISID', '__Secure-1PAPISID'] as const;
const DEVTOOLS_ACTIVE_PORT = 'DevToolsActivePort';

function existingFile(candidate: string | null | undefined): string | null {
  if (!candidate) return null;
  try {
    return fs.statSync(candidate).isFile() ? candidate : null;
  } catch {
    return null;
  }
}

/** Returns the first installed Windows Chromium browser available for interactive Google Sign-In. */
export function findSystemChromiumBrowser(): SystemBrowser | null {
  const local = process.env.LOCALAPPDATA || path.join(app.getPath('home'), 'AppData', 'Local');
  const programFiles = process.env.ProgramFiles || 'C:\\Program Files';
  const programFilesX86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';

  const candidates: Array<{ name: SystemBrowser['name']; paths: string[] }> = [
    {
      name: 'Chrome',
      paths: [
        path.join(local, 'Google', 'Chrome', 'Application', 'chrome.exe'),
        path.join(programFiles, 'Google', 'Chrome', 'Application', 'chrome.exe'),
        path.join(programFilesX86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      ],
    },
    {
      name: 'Edge',
      paths: [
        path.join(local, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
        path.join(programFiles, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
        path.join(programFilesX86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      ],
    },
    {
      name: 'Brave',
      paths: [
        path.join(local, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'),
        path.join(programFiles, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'),
      ],
    },
    {
      name: 'Vivaldi',
      paths: [
        path.join(local, 'Vivaldi', 'Application', 'vivaldi.exe'),
        path.join(programFiles, 'Vivaldi', 'Application', 'vivaldi.exe'),
      ],
    },
  ];

  for (const entry of candidates) {
    for (const p of entry.paths) {
      const found = existingFile(p);
      if (found) return { name: entry.name, executable: found };
    }
  }
  return null;
}

export function hasYoutubeSigningCookie(cookieHeader: string): boolean {
  const parts = cookieHeader.split(';');
  for (const part of parts) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const name = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (val && (SIGNING_COOKIES as readonly string[]).includes(name)) return true;
  }
  return false;
}

export function profileDirFor(browser: SystemBrowser): string {
  const local = process.env.LOCALAPPDATA || app.getPath('userData');
  return path.join(local, 'BitChord', 'Browser Sign In', browser.name);
}

function unlinkQuiet(filePath: string): void {
  try {
    fs.unlinkSync(filePath);
  } catch {
    // Ignore missing or already-removed file.
  }
}

/**
 * Launches the real system Chromium browser with an isolated BitChord sign-in profile
 * and ZERO remote-debugging flags so Google Sign-In, 2FA, and Passkeys work natively.
 */
export function launchInteractiveBrowser(browser: SystemBrowser, targetUrl: string): ChildProcess {
  const profileDir = profileDirFor(browser);
  fs.mkdirSync(profileDir, { recursive: true });
  unlinkQuiet(path.join(profileDir, DEVTOOLS_ACTIVE_PORT));

  return spawn(
    browser.executable,
    [
      `--user-data-dir=${profileDir}`,
      '--disable-background-mode',
      '--no-first-run',
      '--no-default-browser-check',
      '--new-window',
      targetUrl,
    ],
    {
      stdio: 'ignore',
      windowsHide: false,
    },
  );
}

function runTaskkill(args: string[]): Promise<void> {
  return new Promise((resolve) => {
    execFile('taskkill', args, { windowsHide: true }, () => resolve());
  });
}

function waitForExit(proc: ChildProcess, timeoutMs: number): Promise<boolean> {
  if (proc.exitCode !== null || proc.killed) return Promise.resolve(true);
  return new Promise((resolve) => {
    let settled = false;
    const done = (exited: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      proc.removeListener('exit', onExit);
      resolve(exited);
    };
    const onExit = () => done(true);
    const timer = setTimeout(() => done(false), timeoutMs);
    proc.once('exit', onExit);
  });
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Gracefully closes the interactive sign-in browser so Chromium flushes SQLite cookies to disk. */
export async function gracefulCloseBrowserProcess(proc: ChildProcess): Promise<void> {
  if (proc.exitCode !== null || !proc.pid) {
    await sleep(300);
    return;
  }
  await runTaskkill(['/PID', String(proc.pid)]);
  const exitedCleanly = await waitForExit(proc, 3500);
  if (!exitedCleanly && proc.pid) {
    await runTaskkill(['/PID', String(proc.pid), '/T', '/F']);
    await waitForExit(proc, 1500);
  }
  await sleep(350);
}

async function waitForDevToolsEndpoint(portFile: string, proc: ChildProcess, browserName: string): Promise<string> {
  for (let i = 0; i < 150; i++) {
    try {
      const content = fs.readFileSync(portFile, 'utf8');
      const lines = content
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      if (lines.length >= 2) {
        const port = Number.parseInt(lines[0]!, 10);
        const wsPath = lines[1]!;
        if (Number.isFinite(port) && port > 0 && wsPath.startsWith('/')) {
          return `ws://127.0.0.1:${port}${wsPath}`;
        }
      }
    } catch {
      // DevToolsActivePort not written yet.
    }
    if (proc.exitCode !== null) {
      throw new Error(`${browserName} tertutup sebelum sesi bisa dibaca. Pastikan jendela sign-in sudah tertutup lalu coba lagi.`);
    }
    await sleep(100);
  }
  throw new Error(`Tidak dapat terhubung ke profil ${browserName}. Tutup jendela ${browserName} sign-in yang masih terbuka lalu coba lagi.`);
}

interface CdpCookie {
  name?: string;
  value?: string;
  domain?: string;
}

async function readYoutubeCookiesViaCdp(wsEndpoint: string): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const ws = new WebSocket(wsEndpoint);
    let settled = false;

    const finish = (outcome: { value: string } | { error: Error }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ id: 2, method: 'Browser.close' }));
        }
      } catch {
        // Ignore close error.
      }
      setTimeout(() => {
        try {
          ws.close();
        } catch {
          // Ignore.
        }
      }, 100);
      if ('value' in outcome) resolve(outcome.value);
      else reject(outcome.error);
    };

    const timer = setTimeout(() => {
      finish({ error: new Error('Waktu pembacaan cookie dari browser habis.') });
    }, 12_000);

    ws.onopen = () => {
      ws.send(JSON.stringify({ id: 1, method: 'Storage.getCookies' }));
    };

    ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(String(event.data)) as {
          id?: number;
          result?: { cookies?: CdpCookie[] };
          error?: { message?: string };
        };
        if (msg.id !== 1) return;
        if (msg.error) {
          finish({ error: new Error(msg.error.message || 'CDP Storage.getCookies gagal') });
          return;
        }
        const cookies = msg.result?.cookies ?? [];
        const jar = new Map<string, string>();
        for (const c of cookies) {
          const domain = (c.domain ?? '').replace(/^\./, '').toLowerCase();
          if (domain !== 'youtube.com' && !domain.endsWith('.youtube.com')) continue;
          const name = (c.name ?? '').trim();
          const value = (c.value ?? '').trim();
          if (name && value) jar.set(name, value);
        }
        const header = [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
        finish({ value: header });
      } catch (err) {
        finish({ error: err instanceof Error ? err : new Error(String(err)) });
      }
    };

    ws.onerror = () => {
      finish({ error: new Error('Gagal terhubung ke DevTools loopback browser.') });
    };
  });
}

/**
 * Opens the isolated sign-in profile briefly in headless mode on 127.0.0.1
 * to read the finished YouTube Music cookies after interactive sign-in completes.
 */
export async function captureYoutubeCookies(browser: SystemBrowser): Promise<string> {
  const profileDir = profileDirFor(browser);
  const portFile = path.join(profileDir, DEVTOOLS_ACTIVE_PORT);
  unlinkQuiet(portFile);

  const readerProc = spawn(
    browser.executable,
    [
      `--user-data-dir=${profileDir}`,
      '--headless=new',
      '--disable-background-mode',
      '--no-first-run',
      '--remote-debugging-port=0',
      '--remote-debugging-address=127.0.0.1',
      'about:blank',
    ],
    {
      stdio: 'ignore',
      windowsHide: true,
    },
  );

  try {
    const endpoint = await waitForDevToolsEndpoint(portFile, readerProc, browser.name);
    for (let attempt = 0; attempt < 6; attempt++) {
      const header = await readYoutubeCookiesViaCdp(endpoint);
      if (hasYoutubeSigningCookie(header)) return header;
      await sleep(500);
    }
    throw new Error(
      `Sesi YouTube Music belum ditemukan di ${browser.name}. Pastikan kamu sudah login hingga halaman YouTube Music terbuka, lalu coba lagi.`,
    );
  } finally {
    if (readerProc.exitCode === null && readerProc.pid) {
      await runTaskkill(['/PID', String(readerProc.pid), '/T', '/F']);
    }
    unlinkQuiet(portFile);
  }
}
