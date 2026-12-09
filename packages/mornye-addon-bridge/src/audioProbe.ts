import type { ProbedAudioSpecs } from './types';

const MPEG1_BITRATES_L3 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 0];
const MPEG1_SAMPLE_RATES = [44100, 48000, 32000, 0];
const MPEG2_SAMPLE_RATES = [22050, 24000, 16000, 0];

function asciiSlice(buf: Uint8Array, start: number, end: number): string {
  let out = '';
  const limit = Math.min(end, buf.length);
  for (let i = start; i < limit; i++) out += String.fromCharCode(buf[i]!);
  return out;
}

function findAscii(buf: Uint8Array, needle: string, fromIndex = 0): number {
  const nLen = needle.length;
  if (nLen === 0 || buf.length < nLen) return -1;
  const max = buf.length - nLen;
  outer: for (let i = Math.max(0, fromIndex); i <= max; i++) {
    for (let j = 0; j < nLen; j++) {
      if (buf[i + j] !== needle.charCodeAt(j)) continue outer;
    }
    return i;
  }
  return -1;
}

function u16le(buf: Uint8Array, offset: number): number {
  return buf[offset]! | (buf[offset + 1]! << 8);
}

function u32le(buf: Uint8Array, offset: number): number {
  return (buf[offset]! | (buf[offset + 1]! << 8) | (buf[offset + 2]! << 16) | (buf[offset + 3]! << 24)) >>> 0;
}

function u16be(buf: Uint8Array, offset: number): number {
  return (buf[offset]! << 8) | buf[offset + 1]!;
}

function u32be(buf: Uint8Array, offset: number): number {
  return ((buf[offset]! << 24) | (buf[offset + 1]! << 16) | (buf[offset + 2]! << 8) | buf[offset + 3]!) >>> 0;
}

/**
 * Pure TypeScript binary audio header prober (FLAC, WAV, MP4/M4A/ALAC, OGG/OPUS, WEBM, MP3).
 * Isomorphic (Uint8Array only) so it runs identically in Electron Main and browser/Vitest.
 */
export function probeAudioBuffer(buf: Uint8Array, totalFileSize: number, extHint = ''): ProbedAudioSpecs {
  const ext = extHint.replace(/^\./, '').toLowerCase();

  // 1. FLAC ("fLaC" + STREAMINFO metadata block)
  if (buf.length >= 42 && asciiSlice(buf, 0, 4) === 'fLaC') {
    const blockType = buf[4]! & 0x7f;
    const blockLen = (buf[5]! << 16) | (buf[6]! << 8) | buf[7]!;
    if (blockType === 0 && blockLen >= 34 && buf.length >= 42) {
      const b0 = buf[18]!;
      const b1 = buf[19]!;
      const b2 = buf[20]!;
      const b3 = buf[21]!;
      const b4 = buf[22]!;
      const b5 = buf[23]!;
      const b6 = buf[24]!;
      const b7 = buf[25]!;

      const sampleRateHz = (b0 << 12) | (b1 << 4) | (b2 >> 4);
      const channels = ((b2 >> 1) & 0x07) + 1;
      const bitDepth = (((b2 & 0x01) << 4) | (b3 >> 4)) + 1;
      const totalSamplesHigh = b3 & 0x0f;
      const totalSamplesLow = ((b4 << 24) >>> 0) + (b5 << 16) + (b6 << 8) + b7;
      const totalSamples = totalSamplesHigh * 4294967296 + totalSamplesLow;
      const durationSec = sampleRateHz > 0 && totalSamples > 0 ? Math.round(totalSamples / sampleRateHz) : null;
      const bitrateKbps =
        durationSec && durationSec > 0 && totalFileSize > 0
          ? Math.round((totalFileSize * 8) / durationSec / 1000)
          : null;

      return {
        format: 'FLAC',
        codec: 'FLAC',
        bitDepth,
        sampleRateHz: sampleRateHz || null,
        bitrateKbps,
        channels,
        durationSec,
        isLossless: true,
        isHiRes: bitDepth >= 24 || sampleRateHz > 48000,
      };
    }
  }

  // 2. WAV ("RIFF....WAVE")
  if (buf.length >= 44 && asciiSlice(buf, 0, 4) === 'RIFF' && asciiSlice(buf, 8, 12) === 'WAVE') {
    let offset = 12;
    let channels: number | null = null;
    let sampleRateHz: number | null = null;
    let bitDepth: number | null = null;
    let byteRate: number | null = null;
    let dataSize: number | null = null;

    while (offset + 8 <= buf.length) {
      const id = asciiSlice(buf, offset, offset + 4);
      const size = u32le(buf, offset + 4);
      if (id === 'fmt ' && offset + 24 <= buf.length) {
        channels = u16le(buf, offset + 10);
        sampleRateHz = u32le(buf, offset + 12);
        byteRate = u32le(buf, offset + 16);
        bitDepth = u16le(buf, offset + 22);
      } else if (id === 'data') {
        dataSize = size;
        break;
      }
      offset += 8 + size + (size % 2);
    }
    const durationSec = byteRate && byteRate > 0 ? Math.round((dataSize ?? totalFileSize) / byteRate) : null;
    const bitrateKbps = byteRate ? Math.round((byteRate * 8) / 1000) : null;
    return {
      format: 'WAV',
      codec: 'PCM',
      bitDepth,
      sampleRateHz,
      bitrateKbps,
      channels,
      durationSec,
      isLossless: true,
      isHiRes: (bitDepth ?? 0) >= 24 || (sampleRateHz ?? 0) > 48000,
    };
  }

  // 3. MP4 / M4A / ALAC ("ftyp")
  if (buf.length >= 16 && asciiSlice(buf, 4, 8) === 'ftyp') {
    const isAlac = findAscii(buf, 'alac', 8) >= 0;
    let sampleRateHz: number | null = null;
    let channels: number | null = 2;
    let bitDepth: number | null = isAlac ? 16 : null;
    let durationSec: number | null = null;

    const mvhdIdx = findAscii(buf, 'mvhd', 0);
    if (mvhdIdx >= 4 && mvhdIdx + 24 <= buf.length) {
      const version = buf[mvhdIdx + 4]!;
      if (version === 0 && mvhdIdx + 24 <= buf.length) {
        const timescale = u32be(buf, mvhdIdx + 16);
        const dur = u32be(buf, mvhdIdx + 20);
        if (timescale > 0 && dur > 0) durationSec = Math.round(dur / timescale);
      } else if (version === 1 && mvhdIdx + 36 <= buf.length) {
        const timescale = u32be(buf, mvhdIdx + 24);
        const durHi = u32be(buf, mvhdIdx + 28);
        const durLo = u32be(buf, mvhdIdx + 32);
        const dur = durHi * 4294967296 + durLo;
        if (timescale > 0 && dur > 0) durationSec = Math.round(dur / timescale);
      }
    }

    const entryIdx = findAscii(buf, isAlac ? 'alac' : 'mp4a', 0);
    if (entryIdx >= 4 && entryIdx + 32 <= buf.length) {
      const ch = u16be(buf, entryIdx + 20);
      const ss = u16be(buf, entryIdx + 22);
      const sr = u16be(buf, entryIdx + 28);
      if (ch >= 1 && ch <= 8) channels = ch;
      if (isAlac && ss >= 16 && ss <= 32) bitDepth = ss;
      if (sr >= 8000 && sr <= 192000) sampleRateHz = sr;
    }

    if (isAlac && entryIdx >= 0) {
      const secondAlac = findAscii(buf, 'alac', entryIdx + 4);
      if (secondAlac >= 0 && secondAlac + 32 <= buf.length) {
        const bd = buf[secondAlac + 13]!;
        const ch2 = buf[secondAlac + 17]!;
        const sr2 = u32be(buf, secondAlac + 28);
        if (bd === 16 || bd === 24 || bd === 32) bitDepth = bd;
        if (ch2 >= 1 && ch2 <= 8) channels = ch2;
        if (sr2 >= 8000 && sr2 <= 384000) sampleRateHz = sr2;
      }
    }

    const bitrateKbps =
      durationSec && durationSec > 0 && totalFileSize > 0
        ? Math.round((totalFileSize * 8) / durationSec / 1000)
        : null;

    return {
      format: isAlac ? 'ALAC' : 'M4A',
      codec: isAlac ? 'ALAC' : 'AAC',
      bitDepth,
      sampleRateHz: sampleRateHz ?? 44100,
      bitrateKbps,
      channels,
      durationSec,
      isLossless: isAlac,
      isHiRes: isAlac && ((bitDepth ?? 0) >= 24 || (sampleRateHz ?? 0) > 48000),
    };
  }

  // 4. OGG / OPUS ("OggS")
  if (buf.length >= 36 && asciiSlice(buf, 0, 4) === 'OggS') {
    const opusIdx = findAscii(buf, 'OpusHead', 0);
    if (opusIdx >= 0 && opusIdx + 16 <= buf.length) {
      const channels = buf[opusIdx + 9] || 2;
      return {
        format: 'OGG',
        codec: 'OPUS',
        bitDepth: null,
        sampleRateHz: 48000,
        bitrateKbps: null,
        channels,
        durationSec: null,
        isLossless: false,
        isHiRes: false,
      };
    }
    return {
      format: 'OGG',
      codec: 'VORBIS',
      bitDepth: null,
      sampleRateHz: 44100,
      bitrateKbps: null,
      channels: 2,
      durationSec: null,
      isLossless: false,
      isHiRes: false,
    };
  }

  // 5. WebM / Matroska (EBML 0x1A45DFA3)
  if (buf.length >= 16 && buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) {
    const isOpus = findAscii(buf, 'A_OPUS', 0) >= 0;
    return {
      format: 'WEBM',
      codec: isOpus ? 'OPUS' : 'VORBIS',
      bitDepth: null,
      sampleRateHz: 48000,
      bitrateKbps: null,
      channels: 2,
      durationSec: null,
      isLossless: false,
      isHiRes: false,
    };
  }

  // 6. MP3 (ID3v2 header or MPEG sync 0xFFE0)
  let mp3Start = 0;
  if (buf.length >= 10 && asciiSlice(buf, 0, 3) === 'ID3') {
    const size =
      ((buf[6]! & 0x7f) << 21) | ((buf[7]! & 0x7f) << 14) | ((buf[8]! & 0x7f) << 7) | (buf[9]! & 0x7f);
    mp3Start = Math.min(buf.length, 10 + size);
  }
  for (let i = mp3Start; i < Math.min(buf.length - 4, mp3Start + 4096); i++) {
    if (buf[i] === 0xff && (buf[i + 1]! & 0xe0) === 0xe0) {
      const versionBits = (buf[i + 1]! >> 3) & 0x03;
      const layerBits = (buf[i + 1]! >> 1) & 0x03;
      const bitrateIdx = (buf[i + 2]! >> 4) & 0x0f;
      const srIdx = (buf[i + 2]! >> 2) & 0x03;
      const modeBits = (buf[i + 3]! >> 6) & 0x03;
      if (layerBits === 1 && bitrateIdx > 0 && bitrateIdx < 15 && srIdx < 3) {
        const sampleRateHz = versionBits === 3 ? MPEG1_SAMPLE_RATES[srIdx]! : MPEG2_SAMPLE_RATES[srIdx]!;
        const bitrateKbps = MPEG1_BITRATES_L3[bitrateIdx] ?? null;
        const channels = modeBits === 3 ? 1 : 2;
        const durationSec =
          bitrateKbps && bitrateKbps > 0 && totalFileSize > 0
            ? Math.round((totalFileSize * 8) / (bitrateKbps * 1000))
            : null;
        return {
          format: 'MP3',
          codec: 'MP3',
          bitDepth: null,
          sampleRateHz,
          bitrateKbps,
          channels,
          durationSec,
          isLossless: false,
          isHiRes: false,
        };
      }
    }
  }

  // Fallback from file extension
  const fallbackCodec =
    ext === 'flac'
      ? 'FLAC'
      : ext === 'alac'
        ? 'ALAC'
        : ext === 'wav'
          ? 'PCM'
          : ext === 'opus' || ext === 'webm'
            ? 'OPUS'
            : ext === 'm4a' || ext === 'aac'
              ? 'AAC'
              : ext === 'mp3'
                ? 'MP3'
                : (ext || 'AUDIO').toUpperCase();
  const isLossless = fallbackCodec === 'FLAC' || fallbackCodec === 'ALAC' || fallbackCodec === 'PCM';
  return {
    format: (ext || fallbackCodec).toUpperCase(),
    codec: fallbackCodec,
    bitDepth: isLossless ? 16 : null,
    sampleRateHz: 44100,
    bitrateKbps: null,
    channels: 2,
    durationSec: null,
    isLossless,
    isHiRes: false,
  };
}
