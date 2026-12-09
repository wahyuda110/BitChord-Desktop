// web/desktop/src/services/manifestAssembler.ts
// Ports Android BitChord's Mp4Boxes.kt + ManifestFile.kt + OfflineDash.kt + OfflineHls.kt
// so CMAF DASH (.mpd / /dash/{id} / data:application/dash+xml), HLS (.m3u8), and Tidal BTS JSON
// assemble into real seekable native .flac or .m4a files on Windows.
import * as fs from 'node:fs';
import * as path from 'node:path';

export interface Mp4Box {
  type: string;
  start: number;
  headerSize: number;
  end: number;
}

export interface DashPlan {
  initUrl: string | null;
  segmentUrls: string[];
  codec: string | null;
  mimeType: string | null;
  bandwidth: number;
}

export type HlsPlan =
  | { kind: 'master'; variantUrl: string }
  | { kind: 'media'; initUrl: string | null; segmentUrls: string[] };

export interface DownloadResult {
  success: boolean;
  path?: string;
  size?: number;
  error?: string;
  error_type?: string;
}

export type StreamFetchFn = (url: string, headers: Record<string, string>) => Promise<Response>;

const AUDIO_MAGIC_EXTS = new Set(['flac', 'm4a', 'mp4', 'alac', 'opus', 'ogg', 'webm', 'mp3', 'wav', 'aac']);

/** Parses immediate ISO BMFF child boxes within `[start, end)`. */
export function parseMp4Boxes(buf: Uint8Array, start = 0, end = buf.byteLength): Mp4Box[] {
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const out: Mp4Box[] = [];
  let pos = start;
  while (pos + 8 <= end) {
    const size32 = view.getUint32(pos, false);
    const type = String.fromCharCode(buf[pos + 4]!, buf[pos + 5]!, buf[pos + 6]!, buf[pos + 7]!);
    let headerSize = 8;
    let boxEnd: number;
    if (size32 === 0) {
      boxEnd = end;
    } else if (size32 === 1) {
      if (pos + 16 > end) break;
      const hi = view.getUint32(pos + 8, false);
      const lo = view.getUint32(pos + 12, false);
      const size64 = hi * 0x100000000 + lo;
      headerSize = 16;
      boxEnd = pos + size64;
    } else {
      boxEnd = pos + size32;
    }
    if (boxEnd < pos + headerSize || boxEnd > end) break;
    out.push({ type, start: pos, headerSize, end: boxEnd });
    pos = boxEnd;
  }
  return out;
}

/** Finds a nested box along a slash-separated path (e.g. `moov/trak/mdia/minf/stbl/stsd`). */
export function findMp4Box(buf: Uint8Array, boxPath: string, start = 0, end = buf.byteLength): Mp4Box | null {
  const parts = boxPath.split('/').filter(Boolean);
  let curStart = start;
  let curEnd = end;
  let found: Mp4Box | null = null;
  for (const part of parts) {
    const children = parseMp4Boxes(buf, curStart, curEnd);
    const match = children.find((b) => b.type === part) ?? null;
    if (!match) return null;
    found = match;
    curStart = match.start + match.headerSize;
    curEnd = match.end;
  }
  return found;
}

/**
 * Extracts raw FLAC metadata blocks from a CMAF init segment's `stsd -> fLaC -> dfLa` box.
 * Returns null if the init segment does not carry a FLAC `dfLa` configuration box.
 */
export function findDfLaMetadata(initSeg: Uint8Array): Buffer | null {
  const stsd = findMp4Box(initSeg, 'moov/trak/mdia/minf/stbl/stsd');
  if (!stsd) return null;
  // stsd is a FullBox (4 bytes version/flags) + 4 bytes entry_count
  const entriesStart = stsd.start + stsd.headerSize + 8;
  if (entriesStart >= stsd.end) return null;
  const entries = parseMp4Boxes(initSeg, entriesStart, stsd.end);
  const flacEntry = entries.find((b) => b.type === 'fLaC');
  if (!flacEntry) return null;
  // AudioSampleEntry fixed payload before child boxes is 28 bytes
  const childStart = flacEntry.start + flacEntry.headerSize + 28;
  if (childStart >= flacEntry.end) return null;
  const children = parseMp4Boxes(initSeg, childStart, flacEntry.end);
  const dfLa = children.find((b) => b.type === 'dfLa');
  if (!dfLa) return null;
  // dfLa is a FullBox: 4 bytes version/flags followed by FLAC metadata blocks
  const metaStart = dfLa.start + dfLa.headerSize + 4;
  if (metaStart >= dfLa.end) return null;
  return Buffer.from(initSeg.subarray(metaStart, dfLa.end));
}

export interface ExtractedMoof {
  frames: Buffer[];
  totalSamples: bigint;
}

/**
 * Extracts audio frames and total sample count from one CMAF media segment (`moof` + `mdat` pairs),
 * mirroring Android BitChord's `Mp4Boxes.extractSamples`.
 */
export function extractMoofSamples(seg: Uint8Array): ExtractedMoof {
  const view = new DataView(seg.buffer, seg.byteOffset, seg.byteLength);
  const topBoxes = parseMp4Boxes(seg, 0, seg.byteLength);
  const frames: Buffer[] = [];
  let totalSamples = 0n;

  for (let i = 0; i < topBoxes.length; i++) {
    const box = topBoxes[i]!;
    if (box.type !== 'moof') continue;

    // Pair with the following mdat box
    let mdat: Mp4Box | null = null;
    for (let j = i + 1; j < topBoxes.length; j++) {
      if (topBoxes[j]!.type === 'mdat') {
        mdat = topBoxes[j]!;
        break;
      }
      if (topBoxes[j]!.type === 'moof') break;
    }
    if (!mdat) continue;

    const trafs = parseMp4Boxes(seg, box.start + box.headerSize, box.end).filter((b) => b.type === 'traf');
    let fallbackCursor = mdat.start + mdat.headerSize;

    for (const traf of trafs) {
      const trafChildren = parseMp4Boxes(seg, traf.start + traf.headerSize, traf.end);
      const tfhd = trafChildren.find((b) => b.type === 'tfhd');
      let defaultDuration = 0;
      let defaultSize = 0;
      let baseDataOffset = box.start;

      if (tfhd) {
        let p = tfhd.start + tfhd.headerSize;
        if (p + 8 <= tfhd.end) {
          const flags = ((seg[p + 1]! << 16) | (seg[p + 2]! << 8) | seg[p + 3]!) >>> 0;
          p += 8; // version/flags (4) + track_ID (4)
          if (flags & 0x000001) {
            // base-data-offset-present
            const hi = view.getUint32(p, false);
            const lo = view.getUint32(p + 4, false);
            baseDataOffset = hi * 0x100000000 + lo;
            p += 8;
          }
          if (flags & 0x000002) p += 4; // sample-description-index
          if (flags & 0x000008) {
            defaultDuration = view.getUint32(p, false);
            p += 4;
          }
          if (flags & 0x000010) {
            defaultSize = view.getUint32(p, false);
            p += 4;
          }
        }
      }

      const truns = trafChildren.filter((b) => b.type === 'trun');
      if (truns.length === 0) {
        // Fallback: take entire mdat payload if no trun
        const payloadStart = mdat.start + mdat.headerSize;
        if (payloadStart < mdat.end) {
          frames.push(Buffer.from(seg.subarray(payloadStart, mdat.end)));
        }
        continue;
      }

      for (const trun of truns) {
        let p = trun.start + trun.headerSize;
        if (p + 8 > trun.end) continue;
        const flags = ((seg[p + 1]! << 16) | (seg[p + 2]! << 8) | seg[p + 3]!) >>> 0;
        const sampleCount = view.getUint32(p + 4, false);
        p += 8;

        let cursor = fallbackCursor;
        if (flags & 0x000001) {
          // data-offset-present (signed 32-bit relative to baseDataOffset / moof start)
          const dataOffset = view.getInt32(p, false);
          cursor = baseDataOffset + dataOffset;
          p += 4;
        }
        if (flags & 0x000004) p += 4; // first-sample-flags

        const hasDur = (flags & 0x000100) !== 0;
        const hasSize = (flags & 0x000200) !== 0;
        const hasFlags = (flags & 0x000400) !== 0;
        const hasCto = (flags & 0x000800) !== 0;

        for (let s = 0; s < sampleCount; s++) {
          let dur = defaultDuration;
          let sz = defaultSize;
          if (hasDur && p + 4 <= trun.end) {
            dur = view.getUint32(p, false);
            p += 4;
          }
          if (hasSize && p + 4 <= trun.end) {
            sz = view.getUint32(p, false);
            p += 4;
          }
          if (hasFlags && p + 4 <= trun.end) p += 4;
          if (hasCto && p + 4 <= trun.end) p += 4;

          if (dur > 0) totalSamples += BigInt(dur);
          if (sz > 0 && cursor >= 0 && cursor + sz <= seg.byteLength) {
            frames.push(Buffer.from(seg.subarray(cursor, cursor + sz)));
            cursor += sz;
          }
        }
        fallbackCursor = cursor;
      }
    }
  }

  return { frames, totalSamples };
}

/**
 * Patches the 36-bit `total_samples` field inside the first `STREAMINFO` (type 0) FLAC metadata block.
 * STREAMINFO layout (34 bytes payload):
 *   0..1: minBlockSize, 2..3: maxBlockSize, 4..6: minFrameSize, 7..9: maxFrameSize
 *   10..12 + upper 4 bits of 12: sampleRate (20 bits)
 *   12 bits 3..1: channels-1 (3 bits)
 *   12 bit 0 + 13 bits 7..4: bitsPerSample-1 (5 bits)
 *   13 bits 3..0 + 14..17: totalSamples (36 bits)
 */
function patchStreamInfoTotalSamples(metaBlocks: Buffer, totalSamples: bigint): Buffer {
  const out = Buffer.from(metaBlocks);
  let pos = 0;
  while (pos + 4 <= out.length) {
    const header = out[pos]!;
    const isLast = (header & 0x80) !== 0;
    const blockType = header & 0x7f;
    const blockLen = (out[pos + 1]! << 16) | (out[pos + 2]! << 8) | out[pos + 3]!;
    const payloadStart = pos + 4;
    if (blockType === 0 && blockLen === 34 && payloadStart + 34 <= out.length) {
      if (totalSamples > 0n) {
        const clamped = totalSamples & 0xfffffffffn;
        const top4 = Number((clamped >> 32n) & 0x0fn);
        const low32 = Number(clamped & 0xffffffffn) >>> 0;
        out[payloadStart + 13] = (out[payloadStart + 13]! & 0xf0) | top4;
        out[payloadStart + 14] = (low32 >>> 24) & 0xff;
        out[payloadStart + 15] = (low32 >>> 16) & 0xff;
        out[payloadStart + 16] = (low32 >>> 8) & 0xff;
        out[payloadStart + 17] = low32 & 0xff;
      }
      break;
    }
    pos = payloadStart + blockLen;
    if (isLast) break;
  }
  return out;
}

/**
 * Assembles a CMAF FLAC init segment + ordered media segments into a standalone, seekable native `.flac` buffer.
 */
export function assembleCmafToFlac(initSeg: Uint8Array, mediaSegs: Uint8Array[]): Buffer {
  const dfLa = findDfLaMetadata(initSeg);
  if (!dfLa) {
    throw new Error('CMAF init segment does not contain a FLAC dfLa metadata box');
  }
  const allFrames: Buffer[] = [];
  let totalSamples = 0n;
  for (const seg of mediaSegs) {
    const { frames, totalSamples: segSamples } = extractMoofSamples(seg);
    for (const f of frames) allFrames.push(f);
    totalSamples += segSamples;
  }
  if (allFrames.length === 0) {
    throw new Error('No FLAC audio frames found in CMAF media segments');
  }
  const patchedMeta = patchStreamInfoTotalSamples(dfLa, totalSamples);
  return Buffer.concat([Buffer.from('fLaC', 'ascii'), patchedMeta, ...allFrames]);
}

/** Strips segment-level `styp`/`sidx` boxes from fMP4 media segments when assembling `.m4a`. */
function stripSegmentIndexBoxes(seg: Uint8Array): Buffer {
  const boxes = parseMp4Boxes(seg, 0, seg.byteLength);
  if (boxes.length === 0) return Buffer.from(seg);
  const kept: Buffer[] = [];
  for (const b of boxes) {
    if (b.type === 'styp' || b.type === 'sidx') continue;
    kept.push(Buffer.from(seg.subarray(b.start, b.end)));
  }
  return kept.length > 0 ? Buffer.concat(kept) : Buffer.from(seg);
}

/**
 * Assembles CMAF init + media segments into native `.flac` (when `dfLa` present) or `.m4a` (ALAC/AAC).
 */
export function assembleCmafToStream(initSeg: Uint8Array, mediaSegs: Uint8Array[]): { buffer: Buffer; ext: 'flac' | 'm4a' } {
  const dfLa = findDfLaMetadata(initSeg);
  if (dfLa) {
    return { buffer: assembleCmafToFlac(initSeg, mediaSegs), ext: 'flac' };
  }
  const chunks: Buffer[] = [Buffer.from(initSeg)];
  for (const seg of mediaSegs) {
    chunks.push(stripSegmentIndexBoxes(seg));
  }
  return { buffer: Buffer.concat(chunks), ext: 'm4a' };
}

function decodeXmlEntities(raw: string): string {
  return raw
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

function parseXmlAttrs(tag: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const re = /([A-Za-z0-9_:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(tag)) !== null) {
    attrs[m[1]!] = decodeXmlEntities(m[2] ?? m[3] ?? '');
  }
  return attrs;
}

function parseIsoDurationSec(iso: string | undefined): number {
  if (!iso) return 0;
  const m = /P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?/i.exec(iso.trim());
  if (!m) return 0;
  const days = Number(m[1] ?? 0);
  const hours = Number(m[2] ?? 0);
  const mins = Number(m[3] ?? 0);
  const secs = Number(m[4] ?? 0);
  return days * 86400 + hours * 3600 + mins * 60 + secs;
}

function extractFirstTagText(xml: string, tagName: string): string | null {
  const re = new RegExp(`<${tagName}\\b[^>]*>([\\s\\S]*?)<\\/${tagName}>`, 'i');
  const m = re.exec(xml);
  return m ? decodeXmlEntities(m[1]!.trim()) : null;
}

function resolveMaybeRelative(urlOrRel: string, baseUrl: string): string {
  const cleaned = urlOrRel.trim();
  if (/^https?:\/\//i.test(cleaned) || /^data:/i.test(cleaned)) return cleaned;
  if (!baseUrl || !/^https?:\/\//i.test(baseUrl)) return cleaned;
  try {
    return new URL(cleaned, baseUrl).toString();
  } catch {
    return cleaned;
  }
}

function expandDashTemplate(
  template: string,
  vars: { repId: string; bandwidth: number; number?: number; time?: number },
): string {
  return template.replace(/\$([A-Za-z0-9_%]+)?\$/g, (_full, token: string | undefined) => {
    if (!token) return '$'; // $$ -> $
    if (token === 'RepresentationID') return vars.repId;
    if (token === 'Bandwidth') return String(vars.bandwidth);
    const fmtMatch = /^(Number|Time)(?:%0(\d+)d)?$/.exec(token);
    if (fmtMatch) {
      const val = fmtMatch[1] === 'Number' ? (vars.number ?? 0) : (vars.time ?? 0);
      const pad = fmtMatch[2] ? Number.parseInt(fmtMatch[2], 10) : 0;
      const str = String(Math.floor(val));
      return pad > 0 ? str.padStart(pad, '0') : str;
    }
    return '';
  });
}

function codecRank(codec: string | null, mimeType: string | null): number {
  const c = (codec ?? '').toLowerCase();
  const m = (mimeType ?? '').toLowerCase();
  if (c.includes('flac') || m.includes('flac')) return 4;
  if (c.includes('alac')) return 3;
  if (c.includes('opus')) return 2;
  if (c.includes('mp4a')) return 1;
  return 0;
}

/**
 * Parses a DASH `.mpd` manifest into an ordered init + media segment download plan,
 * mirroring Android BitChord's `OfflineDash.parse`.
 */
export function parseDashManifest(xml: string, baseUrl: string): DashPlan {
  if (/<ContentProtection\b/i.test(xml)) {
    throw new Error('Encrypted DASH manifest (ContentProtection) is not supported for offline download');
  }

  const mpdOpen = /<MPD\b[^>]*>/i.exec(xml)?.[0] ?? '';
  const mpdAttrs = parseXmlAttrs(mpdOpen);
  const mpdDurationSec = parseIsoDurationSec(mpdAttrs.mediaPresentationDuration);

  // Resolve top-level / Period-level BaseURL
  const beforeAdapt = xml.split(/<AdaptationSet\b/i)[0] ?? '';
  let rootBase = baseUrl;
  const topBaseRe = /<BaseURL\b[^>]*>([\s\S]*?)<\/BaseURL>/gi;
  let bm: RegExpExecArray | null;
  while ((bm = topBaseRe.exec(beforeAdapt)) !== null) {
    rootBase = resolveMaybeRelative(decodeXmlEntities(bm[1]!.trim()), rootBase);
  }

  // Extract AdaptationSets
  const adaptRe = /<AdaptationSet\b([^>]*)>([\s\S]*?)<\/AdaptationSet>/gi;
  interface Candidate {
    plan: DashPlan;
    score: number;
  }
  const candidates: Candidate[] = [];
  let am: RegExpExecArray | null;

  while ((am = adaptRe.exec(xml)) !== null) {
    const aAttrs = parseXmlAttrs(am[1]!);
    const aBody = am[2]!;
    const aMime = aAttrs.mimeType ?? '';
    const aContentType = aAttrs.contentType ?? '';
    if (aContentType && aContentType.toLowerCase() !== 'audio') continue;
    if (aMime && !aMime.toLowerCase().startsWith('audio/')) continue;

    // AdaptationSet-level BaseURL and SegmentTemplate (before first Representation)
    const aPrefix = aBody.split(/<Representation\b/i)[0] ?? aBody;
    const aBaseTag = extractFirstTagText(aPrefix, 'BaseURL');
    const aBase = aBaseTag ? resolveMaybeRelative(aBaseTag, rootBase) : rootBase;
    const aTplMatch = /<SegmentTemplate\b([^>]*)(?:\/>|>([\s\S]*?)<\/SegmentTemplate>)/i.exec(aPrefix);

    const repRe = /<Representation\b([^>]*)(?:\/>|>([\s\S]*?)<\/Representation>)/gi;
    let rm: RegExpExecArray | null;
    while ((rm = repRe.exec(aBody)) !== null) {
      const rAttrs = parseXmlAttrs(rm[1]!);
      const rBody = rm[2] ?? '';
      const mimeType = rAttrs.mimeType ?? aMime ?? null;
      const codec = rAttrs.codecs ?? aAttrs.codecs ?? null;
      if (mimeType && !mimeType.toLowerCase().startsWith('audio/')) continue;
      const bandwidth = Number.parseInt(rAttrs.bandwidth ?? '0', 10) || 0;
      const repId = rAttrs.id ?? '';

      const rBaseTag = extractFirstTagText(rBody, 'BaseURL');
      const repBase = rBaseTag ? resolveMaybeRelative(rBaseTag, aBase) : aBase;

      // Prefer Representation-level SegmentTemplate, fallback to AdaptationSet-level
      const rTplMatch = /<SegmentTemplate\b([^>]*)(?:\/>|>([\s\S]*?)<\/SegmentTemplate>)/i.exec(rBody);
      const tplAttrs = {
        ...(aTplMatch ? parseXmlAttrs(aTplMatch[1]!) : {}),
        ...(rTplMatch ? parseXmlAttrs(rTplMatch[1]!) : {}),
      };
      const tplBody = (rTplMatch?.[2] || aTplMatch?.[2] || '').trim();

      let initUrl: string | null = null;
      const segmentUrls: string[] = [];

      if (tplAttrs.media || tplAttrs.initialization) {
        const startNumber = Number.parseInt(tplAttrs.startNumber ?? '1', 10);
        const timescale = Number.parseInt(tplAttrs.timescale ?? '1', 10) || 1;
        if (tplAttrs.initialization) {
          initUrl = resolveMaybeRelative(
            expandDashTemplate(tplAttrs.initialization, { repId, bandwidth, number: startNumber, time: 0 }),
            repBase,
          );
        }

        const timelineMatch = /<SegmentTimeline\b[^>]*>([\s\S]*?)<\/SegmentTimeline>/i.exec(tplBody);
        if (timelineMatch && tplAttrs.media) {
          const sRe = /<S\b([^>]*)\/?>/gi;
          let sm: RegExpExecArray | null;
          let curTime = 0;
          let segNum = startNumber;
          while ((sm = sRe.exec(timelineMatch[1]!)) !== null) {
            const sAttrs = parseXmlAttrs(sm[1]!);
            if (sAttrs.t !== undefined) curTime = Number(sAttrs.t);
            const dur = Number(sAttrs.d ?? 0);
            const repeat = Number.parseInt(sAttrs.r ?? '0', 10);
            const count = repeat >= 0 ? repeat + 1 : 1;
            for (let k = 0; k < count; k++) {
              const rel = expandDashTemplate(tplAttrs.media, {
                repId,
                bandwidth,
                number: segNum,
                time: curTime,
              });
              segmentUrls.push(resolveMaybeRelative(rel, repBase));
              segNum += 1;
              curTime += dur;
            }
          }
        } else if (tplAttrs.media && tplAttrs.duration) {
          const segDur = Number(tplAttrs.duration);
          const totalUnits = mpdDurationSec * timescale;
          const count = segDur > 0 && totalUnits > 0 ? Math.max(1, Math.ceil(totalUnits / segDur)) : 1;
          for (let k = 0; k < count; k++) {
            const rel = expandDashTemplate(tplAttrs.media, {
              repId,
              bandwidth,
              number: startNumber + k,
              time: k * segDur,
            });
            segmentUrls.push(resolveMaybeRelative(rel, repBase));
          }
        }
      } else {
        // Check SegmentList
        const listMatch = /<SegmentList\b[^>]*>([\s\S]*?)<\/SegmentList>/i.exec(rBody);
        if (listMatch) {
          const initTag = /<Initialization\b([^>]*)\/?>/i.exec(listMatch[1]!);
          if (initTag) {
            const src = parseXmlAttrs(initTag[1]!).sourceURL;
            if (src) initUrl = resolveMaybeRelative(src, repBase);
          }
          const segUrlRe = /<SegmentURL\b([^>]*)\/?>/gi;
          let um: RegExpExecArray | null;
          while ((um = segUrlRe.exec(listMatch[1]!)) !== null) {
            const media = parseXmlAttrs(um[1]!).media;
            if (media) segmentUrls.push(resolveMaybeRelative(media, repBase));
          }
        } else if (rBaseTag) {
          segmentUrls.push(repBase);
        }
      }

      if (segmentUrls.length > 0) {
        const rank = codecRank(codec, mimeType);
        candidates.push({
          plan: { initUrl, segmentUrls, codec, mimeType, bandwidth },
          score: rank * 1_000_000_000 + bandwidth,
        });
      }
    }
  }

  if (candidates.length === 0) {
    throw new Error('No playable audio representation found in DASH manifest');
  }
  candidates.sort((a, b) => b.score - a.score);
  return candidates[0]!.plan;
}

/**
 * Parses an HLS `.m3u8` playlist (either master or media playlist), rejecting encrypted streams.
 */
export function parseHlsMediaPlaylist(text: string, baseUrl: string): HlsPlan {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  // Master playlist check
  if (lines.some((l) => l.startsWith('#EXT-X-STREAM-INF:'))) {
    let bestBw = -1;
    let bestUrl: string | null = null;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]!;
      if (!line.startsWith('#EXT-X-STREAM-INF:')) continue;
      const bwMatch = /BANDWIDTH=(\d+)/i.exec(line);
      const bw = bwMatch ? Number.parseInt(bwMatch[1]!, 10) : 0;
      const next = lines[i + 1];
      if (next && !next.startsWith('#') && bw >= bestBw) {
        bestBw = bw;
        bestUrl = resolveMaybeRelative(next, baseUrl);
      }
    }
    if (!bestUrl) throw new Error('No variant stream found in HLS master playlist');
    return { kind: 'master', variantUrl: bestUrl };
  }

  let initUrl: string | null = null;
  const segmentUrls: string[] = [];

  for (const line of lines) {
    if (line.startsWith('#EXT-X-KEY:')) {
      if (!/METHOD=NONE\b/i.test(line)) {
        throw new Error('Encrypted HLS stream (#EXT-X-KEY) is not supported for offline download');
      }
      continue;
    }
    if (line.startsWith('#EXT-X-MAP:')) {
      const uriMatch = /URI="([^"]+)"/i.exec(line);
      if (uriMatch) initUrl = resolveMaybeRelative(uriMatch[1]!, baseUrl);
      continue;
    }
    if (line.startsWith('#')) continue;
    segmentUrls.push(resolveMaybeRelative(line, baseUrl));
  }

  if (segmentUrls.length === 0) {
    throw new Error('No media segments found in HLS playlist');
  }
  return { kind: 'media', initUrl, segmentUrls };
}

/** Detects real audio container extension from leading magic bytes. */
export function detectContainerExt(buf: Uint8Array, fallbackExt: string): string {
  if (buf.byteLength >= 4) {
    // fLaC
    if (buf[0] === 0x66 && buf[1] === 0x4c && buf[2] === 0x61 && buf[3] === 0x43) return 'flac';
    // OggS (Opus / Vorbis / Ogg FLAC)
    if (buf[0] === 0x4f && buf[1] === 0x67 && buf[2] === 0x67 && buf[3] === 0x53) return 'ogg';
    // EBML / WebM
    if (buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) return 'webm';
    // RIFF WAVE
    if (
      buf.byteLength >= 12 &&
      buf[0] === 0x52 &&
      buf[1] === 0x49 &&
      buf[2] === 0x46 &&
      buf[3] === 0x46 &&
      buf[8] === 0x57 &&
      buf[9] === 0x41 &&
      buf[10] === 0x56 &&
      buf[11] === 0x45
    ) {
      return 'wav';
    }
    // ISO BMFF (ftyp) -> m4a
    if (buf.byteLength >= 8 && buf[4] === 0x66 && buf[5] === 0x74 && buf[6] === 0x79 && buf[7] === 0x70) {
      return 'm4a';
    }
    // ID3 or MPEG sync -> mp3
    if (buf[0] === 0x49 && buf[1] === 0x44 && buf[2] === 0x33) return 'mp3';
    if (buf[0] === 0xff && (buf[1] === 0xfb || buf[1] === 0xf3 || buf[1] === 0xf2)) return 'mp3';
    if (buf[0] === 0xff && (buf[1] === 0xf1 || buf[1] === 0xf9)) return 'aac';
  }
  const clean = fallbackExt.replace(/^\./, '').toLowerCase();
  return AUDIO_MAGIC_EXTS.has(clean) ? clean : 'm4a';
}

function replaceExt(filePath: string, newExt: string): string {
  const clean = newExt.replace(/^\./, '').toLowerCase();
  const cur = path.extname(filePath);
  if (!cur) return `${filePath}.${clean}`;
  return filePath.slice(0, -cur.length) + `.${clean}`;
}

function decodeDataUri(uri: string): { mimeType: string; bytes: Buffer } {
  const comma = uri.indexOf(',');
  if (comma < 0) throw new Error('Malformed data: URI');
  const meta = uri.slice(5, comma);
  const payload = uri.slice(comma + 1);
  const isBase64 = /;base64$/i.test(meta);
  const mimeType = meta.replace(/;base64$/i, '').trim().toLowerCase() || 'application/octet-stream';
  const bytes = isBase64 ? Buffer.from(payload, 'base64') : Buffer.from(decodeURIComponent(payload), 'utf8');
  return { mimeType, bytes };
}

async function fetchSegmentsParallel(
  urls: string[],
  headers: Record<string, string>,
  fetchFn: StreamFetchFn,
  onSegmentDone: (doneCount: number, totalCount: number) => void,
  concurrency = 4,
): Promise<Uint8Array[]> {
  const results = new Array<Uint8Array>(urls.length);
  let nextIdx = 0;
  let completed = 0;

  async function worker(): Promise<void> {
    while (nextIdx < urls.length) {
      const idx = nextIdx++;
      const segUrl = urls[idx]!;
      let lastErr: Error | null = null;
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          const res = await fetchFn(segUrl, headers);
          if (!res.ok) throw new Error(`Segment HTTP ${res.status}`);
          results[idx] = new Uint8Array(await res.arrayBuffer());
          lastErr = null;
          break;
        } catch (err) {
          lastErr = err instanceof Error ? err : new Error(String(err));
        }
      }
      if (lastErr) throw lastErr;
      completed += 1;
      onSegmentDone(completed, urls.length);
    }
  }

  const workerCount = Math.min(concurrency, urls.length);
  await Promise.all(Array.from({ length: workerCount }, () => worker()));
  return results;
}

async function downloadDashPlan(
  xml: string,
  baseUrl: string,
  destPath: string,
  headers: Record<string, string>,
  fetchFn: StreamFetchFn,
  onProgress: (received: number, total: number) => void,
): Promise<DownloadResult> {
  const plan = parseDashManifest(xml, baseUrl);
  const totalSteps = plan.segmentUrls.length + (plan.initUrl ? 1 : 0);
  let doneSteps = 0;

  let initSeg: Uint8Array | null = null;
  if (plan.initUrl) {
    const res = await fetchFn(plan.initUrl, headers);
    if (!res.ok) return { success: false, error: `DASH init HTTP ${res.status}`, error_type: 'http_error' };
    initSeg = new Uint8Array(await res.arrayBuffer());
    doneSteps += 1;
    onProgress(doneSteps, totalSteps);
  }

  const mediaSegs = await fetchSegmentsParallel(
    plan.segmentUrls,
    headers,
    fetchFn,
    (done) => onProgress(doneSteps + done, totalSteps),
    4,
  );

  let outBuffer: Buffer;
  let outExt: string;
  if (initSeg) {
    const assembled = assembleCmafToStream(initSeg, mediaSegs);
    outBuffer = assembled.buffer;
    outExt = assembled.ext;
  } else {
    outBuffer = Buffer.concat(mediaSegs.map((s) => Buffer.from(s)));
    outExt = detectContainerExt(outBuffer, path.extname(destPath));
  }

  const finalPath = replaceExt(destPath, outExt);
  fs.mkdirSync(path.dirname(finalPath), { recursive: true });
  fs.writeFileSync(finalPath, outBuffer);
  onProgress(outBuffer.length, outBuffer.length);
  return { success: true, path: finalPath, size: outBuffer.length };
}

async function downloadHlsPlan(
  text: string,
  baseUrl: string,
  destPath: string,
  headers: Record<string, string>,
  fetchFn: StreamFetchFn,
  onProgress: (received: number, total: number) => void,
  depth = 0,
): Promise<DownloadResult> {
  if (depth > 3) return { success: false, error: 'HLS redirect depth exceeded', error_type: 'manifest_error' };
  const plan = parseHlsMediaPlaylist(text, baseUrl);
  if (plan.kind === 'master') {
    const res = await fetchFn(plan.variantUrl, headers);
    if (!res.ok) return { success: false, error: `HLS variant HTTP ${res.status}`, error_type: 'http_error' };
    const mediaText = await res.text();
    return downloadHlsPlan(mediaText, res.url || plan.variantUrl, destPath, headers, fetchFn, onProgress, depth + 1);
  }

  const totalSteps = plan.segmentUrls.length + (plan.initUrl ? 1 : 0);
  let doneSteps = 0;

  let initSeg: Uint8Array | null = null;
  if (plan.initUrl) {
    const res = await fetchFn(plan.initUrl, headers);
    if (!res.ok) return { success: false, error: `HLS map HTTP ${res.status}`, error_type: 'http_error' };
    initSeg = new Uint8Array(await res.arrayBuffer());
    doneSteps += 1;
    onProgress(doneSteps, totalSteps);
  }

  const mediaSegs = await fetchSegmentsParallel(
    plan.segmentUrls,
    headers,
    fetchFn,
    (done) => onProgress(doneSteps + done, totalSteps),
    4,
  );

  let outBuffer: Buffer;
  let outExt: string;
  if (initSeg) {
    const assembled = assembleCmafToStream(initSeg, mediaSegs);
    outBuffer = assembled.buffer;
    outExt = assembled.ext;
  } else {
    outBuffer = Buffer.concat(mediaSegs.map((s) => Buffer.from(s)));
    outExt = detectContainerExt(outBuffer, path.extname(destPath));
  }

  const finalPath = replaceExt(destPath, outExt);
  fs.mkdirSync(path.dirname(finalPath), { recursive: true });
  fs.writeFileSync(finalPath, outBuffer);
  onProgress(outBuffer.length, outBuffer.length);
  return { success: true, path: finalPath, size: outBuffer.length };
}

function tryUnwrapBtsJson(text: string): string | null {
  try {
    const parsed = JSON.parse(text) as { urls?: unknown };
    if (Array.isArray(parsed.urls)) {
      const first = parsed.urls.find((u): u is string => typeof u === 'string' && /^https?:\/\//i.test(u));
      if (first) return first;
    }
  } catch {
    // Not BTS JSON
  }
  return null;
}

/**
 * Downloads any audio stream URL (direct binary, `data:` manifest URI, Tidal BTS JSON,
 * DASH `.mpd` / `/dash/{id}` CMAF FLAC/M4A, or HLS `.m3u8`) into a genuine playable file on disk.
 */
export async function downloadAudioStreamToFile(
  rawUrl: string,
  destPath: string,
  headers: Record<string, string>,
  fetchFn: StreamFetchFn,
  onProgress: (received: number, total: number) => void,
  depth = 0,
): Promise<DownloadResult> {
  if (depth > 3) {
    return { success: false, error: 'Too many manifest redirections', error_type: 'manifest_error' };
  }

  try {
    // 1. Handle data: URI manifests or embedded payloads (e.g. data:application/dash+xml;base64,...)
    if (/^data:/i.test(rawUrl)) {
      const { mimeType, bytes } = decodeDataUri(rawUrl);
      const textHead = bytes.subarray(0, Math.min(bytes.length, 4096)).toString('utf8').trimStart();
      if (mimeType.includes('dash+xml') || textHead.startsWith('<?xml') || textHead.startsWith('<MPD')) {
        return await downloadDashPlan(bytes.toString('utf8'), '', destPath, headers, fetchFn, onProgress);
      }
      if (mimeType.includes('mpegurl') || textHead.startsWith('#EXTM3U')) {
        return await downloadHlsPlan(bytes.toString('utf8'), '', destPath, headers, fetchFn, onProgress);
      }
      if (mimeType.includes('json') || mimeType.includes('tidal.bts') || textHead.startsWith('{')) {
        const unwrapped = tryUnwrapBtsJson(bytes.toString('utf8'));
        if (unwrapped) {
          return await downloadAudioStreamToFile(unwrapped, destPath, headers, fetchFn, onProgress, depth + 1);
        }
      }
      const ext = detectContainerExt(bytes, path.extname(destPath));
      const finalPath = replaceExt(destPath, ext);
      fs.mkdirSync(path.dirname(finalPath), { recursive: true });
      fs.writeFileSync(finalPath, bytes);
      onProgress(bytes.length, bytes.length);
      return { success: true, path: finalPath, size: bytes.length };
    }

    // 2. Fetch HTTP(S) target
    const res = await fetchFn(rawUrl, headers);
    if (!res.ok) {
      return { success: false, error: `HTTP ${res.status}`, error_type: 'http_error' };
    }

    const finalUrl = res.url || rawUrl;
    const contentType = (res.headers.get('content-type') ?? '').toLowerCase();
    const looksLikeManifestUrl =
      /\.mpd(\?|$)/i.test(finalUrl) ||
      /\/dash\//i.test(finalUrl) ||
      /\.m3u8(\?|$)/i.test(finalUrl) ||
      contentType.includes('dash+xml') ||
      contentType.includes('xml') ||
      contentType.includes('mpegurl') ||
      contentType.includes('json') ||
      contentType.includes('tidal.bts') ||
      contentType.includes('text/plain');

    if (looksLikeManifestUrl) {
      const buf = Buffer.from(await res.arrayBuffer());
      const head = buf.subarray(0, Math.min(buf.length, 4096)).toString('utf8').trimStart();
      if (head.startsWith('<?xml') || head.startsWith('<MPD') || head.includes('<MPD')) {
        return await downloadDashPlan(buf.toString('utf8'), finalUrl, destPath, headers, fetchFn, onProgress);
      }
      if (head.startsWith('#EXTM3U')) {
        return await downloadHlsPlan(buf.toString('utf8'), finalUrl, destPath, headers, fetchFn, onProgress);
      }
      if (head.startsWith('{')) {
        const unwrapped = tryUnwrapBtsJson(buf.toString('utf8'));
        if (unwrapped) {
          return await downloadAudioStreamToFile(unwrapped, destPath, headers, fetchFn, onProgress, depth + 1);
        }
        return { success: false, error: 'Stream endpoint returned JSON instead of audio', error_type: 'invalid_payload' };
      }
      if (/^<!doctype\s+html|^<html/i.test(head)) {
        return { success: false, error: 'Stream endpoint returned HTML page instead of audio', error_type: 'invalid_payload' };
      }
      // Binary audio served with generic/text content-type
      const ext = detectContainerExt(buf, path.extname(destPath));
      const finalPath = replaceExt(destPath, ext);
      fs.mkdirSync(path.dirname(finalPath), { recursive: true });
      fs.writeFileSync(finalPath, buf);
      onProgress(buf.length, buf.length);
      return { success: true, path: finalPath, size: buf.length };
    }

    // 3. Direct binary audio stream — sniff first chunk so manifests/HTML served as octet-stream are caught
    const total = Number.parseInt(res.headers.get('content-length') ?? '0', 10) || 0;
    if (!res.body) {
      const buf = Buffer.from(await res.arrayBuffer());
      const sniff = buf.subarray(0, Math.min(buf.length, 256)).toString('utf8').trimStart();
      if (sniff.startsWith('<?xml') || sniff.startsWith('<MPD')) {
        return await downloadDashPlan(buf.toString('utf8'), finalUrl, destPath, headers, fetchFn, onProgress);
      }
      if (sniff.startsWith('#EXTM3U')) {
        return await downloadHlsPlan(buf.toString('utf8'), finalUrl, destPath, headers, fetchFn, onProgress);
      }
      if (/^<!doctype\s+html|^<html/i.test(sniff)) {
        return { success: false, error: 'Stream endpoint returned HTML error page', error_type: 'invalid_payload' };
      }
      const ext = detectContainerExt(buf, path.extname(destPath));
      const finalPath = replaceExt(destPath, ext);
      fs.mkdirSync(path.dirname(finalPath), { recursive: true });
      fs.writeFileSync(finalPath, buf);
      onProgress(buf.length, buf.length);
      return { success: true, path: finalPath, size: buf.length };
    }

    const reader = res.body.getReader();
    const firstRead = await reader.read();
    if (firstRead.done || !firstRead.value || firstRead.value.byteLength === 0) {
      return { success: false, error: 'Empty audio stream response', error_type: 'empty_response' };
    }

    const firstChunk = Buffer.from(firstRead.value);
    const sniff = firstChunk.subarray(0, Math.min(firstChunk.length, 256)).toString('utf8').trimStart();
    if (sniff.startsWith('<?xml') || sniff.startsWith('<MPD') || sniff.startsWith('#EXTM3U') || sniff.startsWith('{')) {
      const rest: Buffer[] = [firstChunk];
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) rest.push(Buffer.from(value));
      }
      const fullText = Buffer.concat(rest).toString('utf8');
      if (sniff.startsWith('<?xml') || sniff.startsWith('<MPD')) {
        return await downloadDashPlan(fullText, finalUrl, destPath, headers, fetchFn, onProgress);
      }
      if (sniff.startsWith('#EXTM3U')) {
        return await downloadHlsPlan(fullText, finalUrl, destPath, headers, fetchFn, onProgress);
      }
      const unwrapped = tryUnwrapBtsJson(fullText);
      if (unwrapped) {
        return await downloadAudioStreamToFile(unwrapped, destPath, headers, fetchFn, onProgress, depth + 1);
      }
      return { success: false, error: 'Stream endpoint returned unexpected JSON', error_type: 'invalid_payload' };
    }
    if (/^<!doctype\s+html|^<html/i.test(sniff)) {
      reader.cancel().catch(() => {});
      return { success: false, error: 'Stream endpoint returned HTML page instead of audio', error_type: 'invalid_payload' };
    }

    const detectedExt = detectContainerExt(firstChunk, path.extname(destPath));
    const finalPath = replaceExt(destPath, detectedExt);
    fs.mkdirSync(path.dirname(finalPath), { recursive: true });
    const ws = fs.createWriteStream(finalPath);
    let received = firstChunk.length;
    try {
      ws.write(firstChunk);
      onProgress(received, total);
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          const buf = Buffer.from(value);
          if (!ws.write(buf)) {
            await new Promise<void>((resolve, reject) => {
              ws.once('drain', resolve);
              ws.once('error', reject);
            });
          }
          received += buf.length;
          onProgress(received, total);
        }
      }
      await new Promise<void>((resolve, reject) => {
        ws.on('finish', resolve);
        ws.on('error', reject);
        ws.end();
      });
      return { success: true, path: finalPath, size: received };
    } catch (err) {
      ws.destroy();
      try {
        if (fs.existsSync(finalPath)) fs.unlinkSync(finalPath);
      } catch {
        // ignore cleanup error
      }
      throw err;
    }
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : String(err),
      error_type: 'download_error',
    };
  }
}
