import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { MessageChannel, Worker } from 'node:worker_threads';
import { probeAudioBuffer } from './audioProbe';
import { transformBlockInPlace, transformPatternedFile, type BlockTransformOptions, type PatternedFileTransformOptions } from './blowfish';
import type { SignedSessionManager } from './signedSession';
import type { MornyeManifest } from './types';

export interface MornyeHttpResponse {
  ok: boolean;
  statusCode: number;
  status: number;
  body: string;
  bodyBase64?: string;
  headers: Record<string, string>;
  url: string;
  error?: string;
}

export interface MornyeHostServices {
  fetchHttp: (req: {
    url: string;
    method: string;
    headers: Record<string, string>;
    body?: string | null;
    binary?: boolean;
  }) => Promise<MornyeHttpResponse>;
  downloadToFile: (
    url: string,
    destPath: string,
    headers: Record<string, string>,
    onProgress: (received: number, total: number) => void,
  ) => Promise<{ success: boolean; path?: string; size?: number; error?: string; error_type?: string }>;
  readStorage: (addonId: string, credentials: boolean, key: string) => unknown;
  writeStorage: (addonId: string, credentials: boolean, key: string, value: unknown) => void;
  removeStorage: (addonId: string, credentials: boolean, key: string) => void;
}

/**
 * Plain CommonJS inline Worker script (`eval: true`) so Electron's asar bundler
 * never hits missing file paths. Executes Mornye `.sflx` `index.js` inside an
 * isolated `node:vm` context with synchronous host bindings powered by
 * `Atomics.wait` + `receiveMessageOnPort`.
 */
const MORNYE_WORKER_CODE = `
'use strict';
const { parentPort, workerData, receiveMessageOnPort } = require('node:worker_threads');
const vm = require('node:vm');
const crypto = require('node:crypto');

const { syncPort, lockBuffer, addonId, jsCode, settings, manifest } = workerData;
const lock = new Int32Array(lockBuffer);
let rpcSeq = 0;

function syncRpc(op, payload, timeoutMs) {
  const id = ++rpcSeq;
  Atomics.store(lock, 0, 0);
  syncPort.postMessage({ id, op, payload });
  const deadline = Date.now() + (timeoutMs || 45000);
  while (Atomics.load(lock, 0) === 0) {
    const rem = deadline - Date.now();
    if (rem <= 0) throw new Error('Mornye runtime host call timed out: ' + op);
    Atomics.wait(lock, 0, 0, Math.min(rem, 500));
  }
  const msg = receiveMessageOnPort(syncPort);
  if (!msg || !msg.message) throw new Error('Mornye runtime host channel closed');
  const res = msg.message;
  if (!res.ok) {
    const err = new Error(res.error || ('Host error in ' + op));
    throw err;
  }
  return res.result;
}

function normalizeHeaders(h) {
  const out = {};
  if (h && typeof h === 'object') {
    for (const k of Object.keys(h)) {
      if (h[k] !== undefined && h[k] !== null) out[String(k)] = String(h[k]);
    }
  }
  return out;
}

function bodyToString(body) {
  if (body === undefined || body === null) return '';
  if (typeof body === 'string') return body;
  try { return JSON.stringify(body); } catch { return String(body); }
}

function dispatchHttp(url, method, body, headers, asFetch) {
  try {
    const res = syncRpc('http', {
      url: String(url || ''),
      method: String(method || 'GET').toUpperCase(),
      body: bodyToString(body),
      headers: normalizeHeaders(headers),
      binary: !!asFetch,
    }, 30000);
    if (!asFetch) return res;
    const rawBuf = res.bodyBase64 ? Buffer.from(res.bodyBase64, 'base64') : Buffer.from(res.body || '', 'utf8');
    return {
      ok: !!res.ok,
      status: res.status || 0,
      statusCode: res.status || 0,
      statusText: res.ok ? 'OK' : (res.error || 'Error'),
      headers: res.headers || {},
      url: res.url || String(url || ''),
      error: res.error,
      text: () => rawBuf.toString('utf8'),
      json: () => { try { return JSON.parse(rawBuf.toString('utf8')); } catch { return undefined; } },
      arrayBuffer: () => Uint8Array.from(rawBuf).buffer,
    };
  } catch (e) {
    const err = e && e.message ? e.message : String(e);
    if (asFetch) {
      return { ok: false, status: 0, statusText: 'Network Error', error: err, text: () => '', json: () => undefined };
    }
    return { ok: false, statusCode: 0, status: 0, body: '', headers: {}, error: err };
  }
}

let registeredExtension = null;

function createSandbox() {
  const hostGlobals = {
    console: { log: () => {}, info: () => {}, warn: () => {}, error: () => {}, debug: () => {} },
    log: { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} },
    URL,
    URLSearchParams,
    TextEncoder,
    TextDecoder,
    AbortController,
    btoa: (s) => Buffer.from(String(s ?? ''), 'utf8').toString('base64'),
    atob: (s) => Buffer.from(String(s ?? '').replace(/\\s+/g, ''), 'base64').toString('utf8'),
    registerExtension: (ext) => { registeredExtension = ext; hostGlobals.extension = ext; },
    extension: null,
    http: {
      get: (url, headers) => dispatchHttp(url, 'GET', null, headers, false),
      post: (url, body, headers) => dispatchHttp(url, 'POST', body, headers, false),
      put: (url, body, headers) => dispatchHttp(url, 'PUT', body, headers, false),
      patch: (url, body, headers) => dispatchHttp(url, 'PATCH', body, headers, false),
      delete: (url, headers) => dispatchHttp(url, 'DELETE', null, headers, false),
      request: (url, opts) => {
        const o = (opts && typeof opts === 'object') ? opts : {};
        return dispatchHttp(url, o.method || 'GET', o.body, o.headers, false);
      },
      clearCookies: () => true,
    },
    fetch: (url, opts) => {
      const o = (opts && typeof opts === 'object') ? opts : {};
      return dispatchHttp(url, o.method || 'GET', o.body, o.headers, true);
    },
    storage: {
      get: (key, fallback) => {
        const r = syncRpc('storage.get', { credentials: false, key: String(key) });
        return r.found ? r.value : fallback;
      },
      set: (key, value) => {
        syncRpc('storage.set', { credentials: false, key: String(key), value });
        return true;
      },
      remove: (key) => {
        syncRpc('storage.remove', { credentials: false, key: String(key) });
        return true;
      },
    },
    credentials: {
      get: (key, fallback) => {
        const r = syncRpc('storage.get', { credentials: true, key: String(key) });
        return r.found ? r.value : fallback;
      },
      store: (key, value) => {
        syncRpc('storage.set', { credentials: true, key: String(key), value });
        return { success: true };
      },
      remove: (key) => {
        syncRpc('storage.remove', { credentials: true, key: String(key) });
        return true;
      },
      has: (key) => {
        const r = syncRpc('storage.get', { credentials: true, key: String(key) });
        return !!r.found;
      },
    },
    session: {
      status: () => syncRpc('session.status', {}),
      clear: () => syncRpc('session.clear', {}),
      completeGrant: (grant) => syncRpc('session.completeGrant', { grant: grant !== undefined && grant !== null ? String(grant) : '' }, 35000),
      signedFetch: (method, p, body, headers) => syncRpc('session.signedFetch', {
        method: String(method || 'GET').toUpperCase(),
        path: String(p || ''),
        body: bodyToString(body),
        headers: normalizeHeaders(headers),
      }, 35000),
    },
    auth: {
      isAuthenticated: () => false,
      getTokens: () => ({}),
      clearAuth: () => ({ success: true }),
      getAuthCode: () => undefined,
      openAuthUrl: () => ({ success: false, error: 'OAuth not configured' }),
    },
    file: {
      download: (url, destPath, opts) => {
        const o = (opts && typeof opts === 'object') ? opts : {};
        return syncRpc('file.download', {
          url: String(url || ''),
          destPath: String(destPath || ''),
          headers: normalizeHeaders(o.headers),
        }, 180000);
      },
      downloadSegments: (segments, destPath, opts) => {
        const o = (opts && typeof opts === 'object') ? opts : {};
        const list = Array.isArray(segments)
          ? segments.map((s) => typeof s === 'string'
              ? { url: s, headers: normalizeHeaders(o.headers) }
              : { url: String(s && s.url || ''), headers: Object.assign({}, normalizeHeaders(o.headers), normalizeHeaders(s && s.headers)) })
          : [];
        return syncRpc('file.downloadSegments', { segments: list, destPath: String(destPath || '') }, 240000);
      },
      exists: (p) => syncRpc('file.exists', { path: String(p || '') }),
      delete: (p) => syncRpc('file.delete', { path: String(p || '') }),
      read: (p) => syncRpc('file.read', { path: String(p || '') }),
      readBytes: (p, opts) => syncRpc('file.readBytes', { path: String(p || ''), opts: opts || {} }),
      write: (p, data) => syncRpc('file.write', { path: String(p || ''), data: String(data ?? '') }),
      writeBytes: (p, data, opts) => syncRpc('file.writeBytes', { path: String(p || ''), data: typeof data === 'string' ? data : Buffer.from(data || []).toString('base64'), opts: opts || {} }),
      getSize: (p) => syncRpc('file.getSize', { path: String(p || '') }),
      copy: (src, dst) => syncRpc('file.copy', { src: String(src || ''), dst: String(dst || '') }),
      move: (src, dst) => syncRpc('file.move', { src: String(src || ''), dst: String(dst || '') }),
      transformPatternedBlocks: (inp, out, opts, cb) => {
        const res = syncRpc('file.transformPatternedBlocks', {
          inputPath: String(inp || ''),
          outputPath: String(out || ''),
          opts: opts || {},
        }, 180000);
        if (typeof cb === 'function' && res && res.success) {
          try { cb(res.bytes_processed || 1, res.bytes_processed || 1); } catch {}
        }
        return res;
      },
    },
    ffmpeg: {
      getInfo: (p) => syncRpc('ffmpeg.getInfo', { path: String(p || '') }),
      convert: (inp, out) => ({ success: false, error: 'Transcoding not required; original container preserved' }),
    },
    matching: {
      normalizeString: (v) => String(v ?? '').toLowerCase().normalize('NFKC').replace(/[^\\p{L}\\p{N}\\s]/gu, ' ').replace(/\\s+/g, ' ').trim(),
      compareStrings: (a, b) => {
        const na = hostGlobals.matching.normalizeString(a);
        const nb = hostGlobals.matching.normalizeString(b);
        if (!na || !nb) return 0;
        if (na === nb) return 1;
        const sa = new Set(na.split(' '));
        const sb = new Set(nb.split(' '));
        let inter = 0;
        for (const w of sa) if (sb.has(w)) inter++;
        return (2 * inter) / (sa.size + sb.size);
      },
      compareDuration: (a, b, tol) => Math.abs(Number(a || 0) - Number(b || 0)) <= Number(tol ?? 3000),
    },
    gobackend: {
      sanitizeFilename: (v) => String(v ?? '').replace(/[<>:"/\\\\|?*\\x00-\\x1f]/g, '_').trim(),
      buildFilename: (tpl, meta) => {
        const m = meta || {};
        const base = String(tpl || '{artist} - {title}')
          .replace(/\\{artist\\}/gi, String(m.artist || 'Unknown Artist'))
          .replace(/\\{title\\}/gi, String(m.title || 'Unknown Title'))
          .replace(/\\{album\\}/gi, String(m.album || ''));
        return hostGlobals.gobackend.sanitizeFilename(base);
      },
      getLocalTime: () => ({ iso: new Date().toISOString(), unix: Math.floor(Date.now() / 1000) }),
      getAudioQuality: (p) => syncRpc('ffmpeg.getInfo', { path: String(p || '') }),
      getLyricsLRC: () => ({ lyrics: '' }),
      checkISRCExists: () => ({ exists: false }),
      addToISRCIndex: () => ({ success: true }),
    },
    utils: {
      isDownloadCancelled: () => false,
      isRequestCancelled: () => false,
      randomUserAgent: () => 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      appVersion: () => '5.4.0',
      appUserAgent: () => 'Mornye/5.4.0 (Morbit Desktop)',
      setDownloadStatus: (st) => { parentPort.postMessage({ type: 'status', status: String(st || '') }); },
      getResolutionRemainingMs: () => 55000,
      base64Encode: (v) => Buffer.from(String(v ?? ''), 'utf8').toString('base64'),
      base64Decode: (v) => Buffer.from(String(v ?? '').replace(/\\s+/g, ''), 'base64').toString('utf8'),
      md5: (v) => crypto.createHash('md5').update(String(v ?? ''), 'utf8').digest('hex'),
      sha256: (v) => crypto.createHash('sha256').update(String(v ?? ''), 'utf8').digest('hex'),
      hmacSHA256: (msg, key) => crypto.createHmac('sha256', String(key ?? '')).update(String(msg ?? ''), 'utf8').digest('hex'),
      hmacSHA256Base64: (msg, key) => crypto.createHmac('sha256', String(key ?? '')).update(String(msg ?? ''), 'utf8').digest('base64'),
      hmacSHA1: (key, msg) => Array.from(crypto.createHmac('sha1', Buffer.isBuffer(key) ? key : Buffer.from(Array.isArray(key) ? key : String(key ?? ''))).update(Array.isArray(msg) ? Buffer.from(msg) : String(msg ?? '')).digest()),
      generateKey: (len) => {
        const b = crypto.randomBytes(Math.max(1, Math.min(4096, Number(len) || 32)));
        return { success: true, key: b.toString('base64'), hex: b.toString('hex') };
      },
      encrypt: (data, key) => {
        try {
          const k = crypto.createHash('sha256').update(String(key ?? '')).digest();
          const iv = crypto.randomBytes(12);
          const c = crypto.createCipheriv('aes-256-gcm', k, iv);
          const enc = Buffer.concat([c.update(String(data ?? ''), 'utf8'), c.final()]);
          const tag = c.getAuthTag();
          return { success: true, data: Buffer.concat([iv, tag, enc]).toString('base64') };
        } catch (e) { return { success: false, error: String(e) }; }
      },
      decrypt: (data, key) => {
        try {
          const raw = Buffer.from(String(data ?? ''), 'base64');
          const k = crypto.createHash('sha256').update(String(key ?? '')).digest();
          const d = crypto.createDecipheriv('aes-256-gcm', k, raw.subarray(0, 12));
          d.setAuthTag(raw.subarray(12, 28));
          const dec = Buffer.concat([d.update(raw.subarray(28)), d.final()]);
          return { success: true, data: dec.toString('utf8') };
        } catch (e) { return { success: false, error: String(e) }; }
      },
      encryptBlockCipher: (data, opts) => syncRpc('crypto.block', { operation: 'encrypt', data: typeof data === 'string' ? data : Buffer.from(data || []).toString('base64'), opts: opts || {} }),
      decryptBlockCipher: (data, opts) => syncRpc('crypto.block', { operation: 'decrypt', data: typeof data === 'string' ? data : Buffer.from(data || []).toString('base64'), opts: opts || {} }),
      decryptCTRSegments: (data, opts) => syncRpc('crypto.block', { operation: 'decrypt', data: typeof data === 'string' ? data : Buffer.from(data || []).toString('base64'), opts: Object.assign({ mode: 'ctr' }, opts || {}) }),
      parseJSON: (v) => { try { return JSON.parse(String(v)); } catch { return undefined; } },
      stringifyJSON: (v) => { try { return JSON.stringify(v); } catch { return ''; } },
      sleep: (ms) => {
        const waitMs = Math.min(Math.max(Number(ms) || 0, 0), 10000);
        if (waitMs > 0) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, waitMs);
        return true;
      },
    },
  };
  return vm.createContext(hostGlobals, { name: 'mornye-sflx:' + addonId, codeGeneration: { strings: false, wasm: false } });
}

const context = createSandbox();
try {
  new vm.Script(jsCode, { filename: addonId + '.sflx/index.js' }).runInContext(context, { timeout: 15000 });
  if (registeredExtension && typeof registeredExtension.initialize === 'function') {
    registeredExtension.initialize(settings || {});
  }
  parentPort.postMessage({ type: 'ready', ok: !!registeredExtension });
} catch (e) {
  parentPort.postMessage({ type: 'ready', ok: false, error: e && e.message ? e.message : String(e) });
}

parentPort.on('message', async (msg) => {
  if (!msg || msg.type !== 'call') return;
  try {
    if (!registeredExtension) throw new Error('Extension did not call registerExtension()');
    const fn = registeredExtension[msg.method];
    if (typeof fn !== 'function') throw new Error('Method not exported: ' + msg.method);
    const args = Array.isArray(msg.args) ? msg.args : [];
    let result;
    if (msg.method === 'download') {
      const progressCb = (p) => {
        const val = Number(p);
        const pct = Number.isFinite(val) ? (val <= 1 ? Math.round(val * 100) : Math.round(val)) : 0;
        parentPort.postMessage({ type: 'progress', callId: msg.callId, percent: Math.max(0, Math.min(100, pct)) });
      };
      result = await Promise.resolve(fn.apply(registeredExtension, [args[0], args[1], args[2], progressCb, args[3] || {}]));
    } else {
      result = await Promise.resolve(fn.apply(registeredExtension, args));
    }
    parentPort.postMessage({ type: 'result', callId: msg.callId, ok: true, result });
  } catch (e) {
    parentPort.postMessage({ type: 'result', callId: msg.callId, ok: false, error: e && e.message ? e.message : String(e) });
  }
});
`;

export interface MornyeAddonSession {
  call: <T = unknown>(method: string, args?: unknown[], onProgress?: (percent: number) => void) => Promise<T>;
  dispose: () => Promise<void>;
}

function isInsideDir(targetPath: string, allowedRoots: string[]): boolean {
  const resolved = path.resolve(targetPath);
  return allowedRoots.some((root) => {
    const base = path.resolve(root);
    const rel = path.relative(base, resolved);
    return !rel.startsWith('..') && !path.isAbsolute(rel);
  });
}

/**
 * Spawns an isolated Worker thread running a Mornye `.sflx` extension.
 */
export async function createMornyeAddonSession(params: {
  addonId: string;
  jsCode: string;
  manifest: MornyeManifest;
  settings: Record<string, string>;
  allowedFileRoots: string[];
  services: MornyeHostServices;
  signedSessions?: SignedSessionManager;
}): Promise<MornyeAddonSession> {
  const { port1, port2 } = new MessageChannel();
  const lockBuffer = new SharedArrayBuffer(4);
  const lock = new Int32Array(lockBuffer);

  const worker = new Worker(MORNYE_WORKER_CODE, {
    eval: true,
    workerData: {
      syncPort: port2,
      lockBuffer,
      addonId: params.addonId,
      jsCode: params.jsCode,
      settings: params.settings,
      manifest: params.manifest,
    },
    transferList: [port2],
  });

  let activeProgressCb: ((pct: number) => void) | undefined;

  port1.on('message', async (req: { id: number; op: string; payload: Record<string, unknown> }) => {
    const reply = (ok: boolean, result?: unknown, error?: string) => {
      port1.postMessage({ id: req.id, ok, result, error });
      Atomics.store(lock, 0, 1);
      Atomics.notify(lock, 0, 1);
    };

    try {
      const p = req.payload ?? {};
      switch (req.op) {
        case 'http': {
          const res = await params.services.fetchHttp({
            url: String(p.url ?? ''),
            method: String(p.method ?? 'GET'),
            headers: (p.headers as Record<string, string>) ?? {},
            body: typeof p.body === 'string' && p.body.length > 0 ? p.body : null,
            binary: Boolean(p.binary),
          });
          reply(true, res);
          break;
        }
        case 'storage.get': {
          const val = params.services.readStorage(params.addonId, Boolean(p.credentials), String(p.key ?? ''));
          reply(true, { found: val !== undefined, value: val });
          break;
        }
        case 'storage.set': {
          params.services.writeStorage(params.addonId, Boolean(p.credentials), String(p.key ?? ''), p.value);
          reply(true, { success: true });
          break;
        }
        case 'storage.remove': {
          params.services.removeStorage(params.addonId, Boolean(p.credentials), String(p.key ?? ''));
          reply(true, { success: true });
          break;
        }
        case 'file.download': {
          const destPath = String(p.destPath ?? '');
          if (!isInsideDir(destPath, params.allowedFileRoots)) {
            reply(true, { success: false, error: 'Destination path outside Morbit Local Vault' });
            break;
          }
          const dl = await params.services.downloadToFile(
            String(p.url ?? ''),
            destPath,
            (p.headers as Record<string, string>) ?? {},
            (received, total) => {
              if (total > 0 && activeProgressCb) activeProgressCb(Math.round((received / total) * 100));
            },
          );
          reply(true, dl);
          break;
        }
        case 'file.downloadSegments': {
          const destPath = String(p.destPath ?? '');
          if (!isInsideDir(destPath, params.allowedFileRoots)) {
            reply(true, { success: false, error: 'Destination path outside Morbit Local Vault' });
            break;
          }
          const segments = Array.isArray(p.segments)
            ? (p.segments as { url: string; headers?: Record<string, string> }[])
            : [];
          fs.mkdirSync(path.dirname(destPath), { recursive: true });
          const ws = fs.createWriteStream(destPath);
          let totalBytes = 0;
          try {
            for (let i = 0; i < segments.length; i++) {
              const seg = segments[i]!;
              const res = await params.services.fetchHttp({
                url: seg.url,
                method: 'GET',
                headers: seg.headers ?? {},
                binary: true,
              });
              if (!res.ok) throw new Error(`Segment ${i} HTTP ${res.status}`);
              const chunk = res.bodyBase64 ? Buffer.from(res.bodyBase64, 'base64') : Buffer.from(res.body, 'utf8');
              ws.write(chunk);
              totalBytes += chunk.length;
              if (activeProgressCb) activeProgressCb(Math.round(((i + 1) / segments.length) * 100));
            }
            await new Promise<void>((resolve, reject) => {
              ws.on('finish', resolve);
              ws.on('error', reject);
              ws.end();
            });
            reply(true, { success: true, path: destPath, size: totalBytes });
          } catch (err) {
            ws.destroy();
            reply(true, { success: false, error: err instanceof Error ? err.message : String(err) });
          }
          break;
        }
        case 'file.exists': {
          const fp = String(p.path ?? '');
          reply(true, isInsideDir(fp, params.allowedFileRoots) && fs.existsSync(fp));
          break;
        }
        case 'file.delete': {
          const fp = String(p.path ?? '');
          if (isInsideDir(fp, params.allowedFileRoots) && fs.existsSync(fp)) fs.unlinkSync(fp);
          reply(true, { success: true });
          break;
        }
        case 'file.read': {
          const fp = String(p.path ?? '');
          if (!isInsideDir(fp, params.allowedFileRoots) || !fs.existsSync(fp)) {
            reply(true, { success: false, error: 'File not found' });
            break;
          }
          reply(true, { success: true, data: fs.readFileSync(fp, 'utf8') });
          break;
        }
        case 'file.write': {
          const fp = String(p.path ?? '');
          if (!isInsideDir(fp, params.allowedFileRoots)) {
            reply(true, { success: false, error: 'Path outside vault' });
            break;
          }
          fs.mkdirSync(path.dirname(fp), { recursive: true });
          fs.writeFileSync(fp, String(p.data ?? ''), 'utf8');
          reply(true, { success: true });
          break;
        }
        case 'file.getSize': {
          const fp = String(p.path ?? '');
          const size = isInsideDir(fp, params.allowedFileRoots) && fs.existsSync(fp) ? fs.statSync(fp).size : 0;
          reply(true, size);
          break;
        }
        case 'file.copy':
        case 'file.move': {
          const src = String(p.src ?? '');
          const dst = String(p.dst ?? '');
          if (!isInsideDir(src, params.allowedFileRoots) || !isInsideDir(dst, params.allowedFileRoots)) {
            reply(true, { success: false, error: 'Path outside vault' });
            break;
          }
          fs.mkdirSync(path.dirname(dst), { recursive: true });
          if (req.op === 'file.copy') fs.copyFileSync(src, dst);
          else fs.renameSync(src, dst);
          reply(true, { success: true });
          break;
        }
        case 'session.status': {
          reply(true, params.signedSessions?.getStatus(params.addonId) ?? { authenticated: false, error: 'Session runtime unavailable' });
          break;
        }
        case 'session.clear': {
          reply(true, params.signedSessions?.clearSession(params.addonId) ?? { success: true });
          break;
        }
        case 'session.completeGrant': {
          if (!params.signedSessions) {
            reply(true, { success: false, error: 'Session runtime unavailable' });
            break;
          }
          const res = await params.signedSessions.completeGrant(params.addonId, String(p.grant ?? ''));
          reply(true, res);
          break;
        }
        case 'session.signedFetch': {
          if (!params.signedSessions) {
            reply(true, { ok: false, status: 428, statusCode: 428, needsVerification: true, error: 'VERIFY_REQUIRED' });
            break;
          }
          const res = await params.signedSessions.signedFetch(
            params.addonId,
            String(p.method ?? 'GET'),
            String(p.path ?? ''),
            typeof p.body === 'string' ? p.body : '',
            (p.headers as Record<string, string>) ?? {},
          );
          reply(true, res);
          break;
        }
        case 'file.readBytes': {
          const fp = String(p.path ?? '');
          if (!isInsideDir(fp, params.allowedFileRoots) || !fs.existsSync(fp)) {
            reply(true, { success: false, error: 'File not found' });
            break;
          }
          const o = (p.opts as { offset?: number; length?: number; encoding?: string } | undefined) ?? {};
          const stat = fs.statSync(fp);
          const off = Math.max(0, Number(o.offset ?? 0));
          const len = Math.max(0, Math.min(stat.size - off, Number(o.length ?? stat.size)));
          const fd = fs.openSync(fp, 'r');
          const buf = Buffer.alloc(len);
          const bytesRead = fs.readSync(fd, buf, 0, len, off);
          fs.closeSync(fd);
          const enc = String(o.encoding ?? 'base64').toLowerCase();
          const data = enc === 'hex' ? buf.subarray(0, bytesRead).toString('hex') : enc === 'utf8' ? buf.subarray(0, bytesRead).toString('utf8') : buf.subarray(0, bytesRead).toString('base64');
          reply(true, { success: true, data, bytes_read: bytesRead });
          break;
        }
        case 'file.writeBytes': {
          const fp = String(p.path ?? '');
          if (!isInsideDir(fp, params.allowedFileRoots)) {
            reply(true, { success: false, error: 'Path outside vault' });
            break;
          }
          const o = (p.opts as { encoding?: string } | undefined) ?? {};
          const enc = String(o.encoding ?? 'base64').toLowerCase();
          const raw = String(p.data ?? '');
          const buf = enc === 'hex' ? Buffer.from(raw, 'hex') : enc === 'utf8' ? Buffer.from(raw, 'utf8') : Buffer.from(raw, 'base64');
          fs.mkdirSync(path.dirname(fp), { recursive: true });
          fs.writeFileSync(fp, buf);
          reply(true, { success: true, bytes_written: buf.length });
          break;
        }
        case 'file.transformPatternedBlocks': {
          const inp = String(p.inputPath ?? '');
          const out = String(p.outputPath ?? '');
          if (!isInsideDir(inp, params.allowedFileRoots) || !isInsideDir(out, params.allowedFileRoots)) {
            reply(true, { success: false, error: 'Path outside Morbit Local Vault' });
            break;
          }
          try {
            const res = transformPatternedFile(
              inp,
              out,
              (p.opts as PatternedFileTransformOptions) ?? ({} as PatternedFileTransformOptions),
              (processed, total) => {
                if (total > 0 && activeProgressCb) {
                  activeProgressCb(Math.min(95, 35 + Math.round((processed / total) * 60)));
                }
              },
            );
            reply(true, res);
          } catch (err) {
            reply(true, { success: false, error: err instanceof Error ? err.message : String(err) });
          }
          break;
        }
        case 'crypto.block': {
          try {
            const o = (p.opts as BlockTransformOptions & { inputEncoding?: string; outputEncoding?: string }) ?? ({} as BlockTransformOptions);
            const raw = String(p.data ?? '');
            const inEnc = String(o.inputEncoding ?? 'base64').toLowerCase();
            const buf = inEnc === 'hex' ? Buffer.from(raw, 'hex') : inEnc === 'utf8' ? Buffer.from(raw, 'utf8') : Buffer.from(raw, 'base64');
            transformBlockInPlace(buf, { ...o, operation: (p.operation === 'encrypt' ? 'encrypt' : 'decrypt') });
            const outEnc = String(o.outputEncoding ?? 'base64').toLowerCase();
            const out = outEnc === 'hex' ? buf.toString('hex') : outEnc === 'utf8' ? buf.toString('utf8') : buf.toString('base64');
            reply(true, { success: true, data: out });
          } catch (err) {
            reply(true, { success: false, error: err instanceof Error ? err.message : String(err) });
          }
          break;
        }
        case 'ffmpeg.getInfo': {
          const fp = String(p.path ?? '');
          if (!isInsideDir(fp, params.allowedFileRoots) || !fs.existsSync(fp)) {
            reply(true, { success: false, error: 'File not found' });
            break;
          }
          const stat = fs.statSync(fp);
          const fd = fs.openSync(fp, 'r');
          const head = Buffer.alloc(Math.min(stat.size, 65536));
          fs.readSync(fd, head, 0, head.length, 0);
          fs.closeSync(fd);
          const probed = probeAudioBuffer(head, stat.size, path.extname(fp));
          reply(true, {
            success: true,
            bit_depth: probed.bitDepth ?? 0,
            sample_rate: probed.sampleRateHz ?? 0,
            bitrate: probed.bitrateKbps ?? 0,
            channels: probed.channels ?? 2,
            codec: probed.codec,
            format: probed.format,
          });
          break;
        }
        default:
          reply(false, undefined, `Unsupported host op: ${req.op}`);
      }
    } catch (err) {
      reply(false, undefined, err instanceof Error ? err.message : String(err));
    }
  });

  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Mornye addon ${params.addonId} init timed out`)), 18_000);
    const onMsg = (msg: { type?: string; ok?: boolean; error?: string }) => {
      if (msg?.type !== 'ready') return;
      clearTimeout(timer);
      worker.off('message', onMsg);
      if (msg.ok) resolve();
      else reject(new Error(msg.error ?? `Mornye addon ${params.addonId} failed to register`));
    };
    worker.on('message', onMsg);
    worker.once('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });

  let callSeq = 0;
  const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void; onProgress?: (p: number) => void }>();

  worker.on('message', (msg: { type?: string; callId?: number; ok?: boolean; result?: unknown; error?: string; percent?: number }) => {
    if (msg.type === 'progress' && typeof msg.callId === 'number') {
      pending.get(msg.callId)?.onProgress?.(msg.percent ?? 0);
    } else if (msg.type === 'result' && typeof msg.callId === 'number') {
      const entry = pending.get(msg.callId);
      if (!entry) return;
      pending.delete(msg.callId);
      activeProgressCb = undefined;
      if (msg.ok) entry.resolve(msg.result);
      else entry.reject(new Error(msg.error ?? 'Extension call failed'));
    }
  });

  return {
    call: <T = unknown>(method: string, args: unknown[] = [], onProgress?: (percent: number) => void): Promise<T> => {
      const callId = ++callSeq;
      activeProgressCb = onProgress;
      return new Promise<T>((resolve, reject) => {
        const timer = setTimeout(() => {
          pending.delete(callId);
          reject(new Error(`Mornye addon ${params.addonId}.${method} timed out`));
        }, method === 'download' ? 240_000 : 30_000);
        pending.set(callId, {
          resolve: (v) => {
            clearTimeout(timer);
            resolve(v as T);
          },
          reject: (e) => {
            clearTimeout(timer);
            reject(e);
          },
          onProgress,
        });
        worker.postMessage({ type: 'call', callId, method, args });
      });
    },
    dispose: async () => {
      port1.close();
      await worker.terminate();
    },
  };
}
