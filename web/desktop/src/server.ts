// web/desktop/src/server.ts — 127.0.0.1 loopback static server with SPA fallback and Range support
import { app } from 'electron';
import * as fs from 'node:fs';
import * as http from 'node:http';
import * as path from 'node:path';
import { resolveVaultTrackFile } from './services/mornye';

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.wasm': 'application/wasm',
  '.onnx': 'application/octet-stream',
  '.flac': 'audio/flac',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
  '.alac': 'audio/mp4',
  '.aac': 'audio/aac',
  '.mp3': 'audio/mpeg',
  '.opus': 'audio/ogg',
  '.ogg': 'audio/ogg',
  '.webm': 'audio/webm',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
};

const PREFERRED_PORTS = Array.from({ length: 15 }, (_, i) => 45731 + i);

export interface LoopbackServer {
  url: string;
  port: number;
  close: () => Promise<void>;
}

function resolveDistDir(): string {
  if (app.isPackaged) {
    return path.join(process.resourcesPath, 'app-dist');
  }
  return path.resolve(__dirname, '../../app/dist');
}

function safeResolve(root: string, pathname: string): string | null {
  const decoded = decodeURIComponent(pathname);
  const cleaned = decoded.replace(/^\/+/, '');
  const full = path.resolve(root, cleaned);
  const rel = path.relative(root, full);
  if (rel.startsWith('..') || path.isAbsolute(rel)) return null;
  return full;
}

function serveFile(req: http.IncomingMessage, res: http.ServerResponse, filePath: string): void {
  const stat = fs.statSync(filePath);
  const ext = path.extname(filePath).toLowerCase();
  const contentType = MIME[ext] ?? 'application/octet-stream';
  const cacheControl = ext === '.html' ? 'no-cache' : 'public, max-age=31536000, immutable';

  const rangeHeader = req.headers.range;
  if (rangeHeader && /^bytes=\d*-\d*$/.test(rangeHeader)) {
    const [startStr, endStr] = rangeHeader.replace('bytes=', '').split('-');
    const start = startStr ? Number.parseInt(startStr, 10) : 0;
    const end = endStr ? Math.min(Number.parseInt(endStr, 10), stat.size - 1) : stat.size - 1;
    if (Number.isNaN(start) || Number.isNaN(end) || start > end || start >= stat.size) {
      res.writeHead(416, { 'Content-Range': `bytes */${stat.size}` });
      res.end();
      return;
    }
    res.writeHead(206, {
      'Content-Type': contentType,
      'Content-Length': String(end - start + 1),
      'Content-Range': `bytes ${start}-${end}/${stat.size}`,
      'Accept-Ranges': 'bytes',
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': cacheControl,
    });
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    fs.createReadStream(filePath, { start, end }).pipe(res);
    return;
  }

  res.writeHead(200, {
    'Content-Type': contentType,
    'Content-Length': String(stat.size),
    'Accept-Ranges': 'bytes',
    'Access-Control-Allow-Origin': '*',
    'Cache-Control': cacheControl,
  });
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  fs.createReadStream(filePath).pipe(res);
}

function listenOnPort(server: http.Server, port: number): Promise<number> {
  return new Promise((resolve, reject) => {
    const onError = (err: NodeJS.ErrnoException) => {
      server.removeListener('listening', onListening);
      reject(err);
    };
    const onListening = () => {
      server.removeListener('error', onError);
      const addr = server.address();
      resolve(typeof addr === 'object' && addr ? addr.port : port);
    };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(port, '127.0.0.1');
  });
}

export async function startLoopbackServer(): Promise<LoopbackServer> {
  const distDir = resolveDistDir();
  const indexHtml = path.join(distDir, 'index.html');
  if (!fs.existsSync(indexHtml)) {
    throw new Error(`BitChord web bundle not found at ${indexHtml}`);
  }

  const server = http.createServer((req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405);
      res.end();
      return;
    }
    try {
      const reqUrl = new URL(req.url ?? '/', 'http://127.0.0.1');

      // BitChord Offline Music local audio & cover streaming (with full HTTP Range support + CORS)
      const vaultPrefix = reqUrl.pathname.startsWith('/__bitchord_vault/')
        ? '/__bitchord_vault/'
        : reqUrl.pathname.startsWith('/__morbit_vault/')
          ? '/__morbit_vault/'
          : null;
      if (vaultPrefix) {
        const trackId = decodeURIComponent(reqUrl.pathname.slice(vaultPrefix.length));
        const track = resolveVaultTrackFile(trackId);
        if (track && fs.existsSync(track.filePath)) {
          serveFile(req, res, track.filePath);
          return;
        }
        res.writeHead(404);
        res.end('Offline track not found');
        return;
      }
      const coverPrefix = reqUrl.pathname.startsWith('/__bitchord_cover/')
        ? '/__bitchord_cover/'
        : reqUrl.pathname.startsWith('/__morbit_cover/')
          ? '/__morbit_cover/'
          : null;
      if (coverPrefix) {
        const trackId = decodeURIComponent(reqUrl.pathname.slice(coverPrefix.length));
        const track = resolveVaultTrackFile(trackId);
        if (track?.coverPath && fs.existsSync(track.coverPath)) {
          serveFile(req, res, track.coverPath);
          return;
        }
        res.writeHead(404);
        res.end('Cover not found');
        return;
      }

      const candidate = safeResolve(distDir, reqUrl.pathname);
      if (candidate && fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        serveFile(req, res, candidate);
        return;
      }
      // Extensionless routes fall back to SPA index.html; missing static assets return 404.
      if (!path.extname(reqUrl.pathname)) {
        serveFile(req, res, indexHtml);
        return;
      }
      res.writeHead(404);
      res.end('Not found');
    } catch {
      res.writeHead(500);
      res.end('Internal server error');
    }
  });

  let boundPort = 0;
  for (const port of [...PREFERRED_PORTS, 0]) {
    try {
      boundPort = await listenOnPort(server, port);
      break;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EADDRINUSE') throw err;
    }
  }

  return {
    port: boundPort,
    url: `http://127.0.0.1:${boundPort}`,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
      }),
  };
}
