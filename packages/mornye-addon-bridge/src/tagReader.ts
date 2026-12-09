export interface AudioTags {
  title?: string;
  artist?: string;
  album?: string;
  picture?: {
    bytes: Uint8Array;
    ext: 'jpg' | 'png';
  };
}

const utf8Decoder = new TextDecoder('utf-8', { fatal: false });
const latin1Decoder = new TextDecoder('iso-8859-1', { fatal: false });
const utf16leDecoder = new TextDecoder('utf-16le', { fatal: false });
const utf16beDecoder = new TextDecoder('utf-16be', { fatal: false });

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

function u32le(buf: Uint8Array, offset: number): number {
  return (buf[offset]! | (buf[offset + 1]! << 8) | (buf[offset + 2]! << 16) | (buf[offset + 3]! << 24)) >>> 0;
}

function u32be(buf: Uint8Array, offset: number): number {
  return ((buf[offset]! << 24) | (buf[offset + 1]! << 16) | (buf[offset + 2]! << 8) | buf[offset + 3]!) >>> 0;
}

function cleanText(raw: string): string {
  return raw.replace(/\0+$/g, '').replace(/\0/g, ' ').trim();
}

function parseVorbisCommentBlock(buf: Uint8Array, start: number, length: number, out: AudioTags): void {
  const end = Math.min(buf.length, start + length);
  if (start + 8 > end) return;
  let pos = start;
  const vendorLen = u32le(buf, pos);
  pos += 4 + vendorLen;
  if (pos + 4 > end) return;
  const count = u32le(buf, pos);
  pos += 4;
  for (let i = 0; i < count && pos + 4 <= end; i++) {
    const len = u32le(buf, pos);
    pos += 4;
    if (pos + len > end) break;
    const entry = cleanText(utf8Decoder.decode(buf.subarray(pos, pos + len)));
    pos += len;
    const eq = entry.indexOf('=');
    if (eq <= 0) continue;
    const key = entry.slice(0, eq).toUpperCase();
    const val = entry.slice(eq + 1).trim();
    if (!val) continue;
    if (key === 'TITLE' && !out.title) out.title = val;
    else if ((key === 'ARTIST' || key === 'ALBUMARTIST') && !out.artist) out.artist = val;
    else if (key === 'ALBUM' && !out.album) out.album = val;
  }
}

function parseFlacPictureBlock(buf: Uint8Array, start: number, length: number): AudioTags['picture'] | undefined {
  const end = Math.min(buf.length, start + length);
  if (start + 32 > end) return undefined;
  let pos = start + 4; // skip picture type
  const mimeLen = u32be(buf, pos);
  pos += 4;
  if (pos + mimeLen + 4 > end) return undefined;
  const mime = asciiSlice(buf, pos, pos + mimeLen).toLowerCase();
  pos += mimeLen;
  const descLen = u32be(buf, pos);
  pos += 4 + descLen + 16; // skip description + width/height/depth/colors
  if (pos + 4 > end) return undefined;
  const dataLen = u32be(buf, pos);
  pos += 4;
  if (dataLen <= 0 || pos + dataLen > end) return undefined;
  return {
    bytes: buf.subarray(pos, pos + dataLen),
    ext: mime.includes('png') ? 'png' : 'jpg',
  };
}

function decodeId3Text(payload: Uint8Array): string {
  if (payload.length === 0) return '';
  const enc = payload[0]!;
  const body = payload.subarray(1);
  if (enc === 3) return cleanText(utf8Decoder.decode(body));
  if (enc === 0) return cleanText(latin1Decoder.decode(body));
  if (enc === 1) {
    if (body.length >= 2 && body[0] === 0xfe && body[1] === 0xff) {
      return cleanText(utf16beDecoder.decode(body.subarray(2)));
    }
    if (body.length >= 2 && body[0] === 0xff && body[1] === 0xfe) {
      return cleanText(utf16leDecoder.decode(body.subarray(2)));
    }
    return cleanText(utf16leDecoder.decode(body));
  }
  if (enc === 2) return cleanText(utf16beDecoder.decode(body));
  return cleanText(utf8Decoder.decode(body));
}

function parseId3Apic(payload: Uint8Array): AudioTags['picture'] | undefined {
  if (payload.length < 16) return undefined;
  const enc = payload[0]!;
  let pos = 1;
  const mimeEnd = payload.indexOf(0, pos);
  if (mimeEnd < 0 || mimeEnd + 2 >= payload.length) return undefined;
  const mime = asciiSlice(payload, pos, mimeEnd).toLowerCase();
  pos = mimeEnd + 2; // skip null + picture type byte
  // skip description string
  if (enc === 1 || enc === 2) {
    while (pos + 1 < payload.length) {
      if (payload[pos] === 0 && payload[pos + 1] === 0) {
        pos += 2;
        break;
      }
      pos += 2;
    }
  } else {
    const descEnd = payload.indexOf(0, pos);
    if (descEnd < 0) return undefined;
    pos = descEnd + 1;
  }
  if (pos >= payload.length) return undefined;
  return {
    bytes: payload.subarray(pos),
    ext: mime.includes('png') ? 'png' : 'jpg',
  };
}

function parseMp4AtomText(buf: Uint8Array, atomTag: string): string | undefined {
  let idx = findAscii(buf, atomTag, 0);
  while (idx >= 4 && idx + 24 < buf.length) {
    const dataIdx = findAscii(buf, 'data', idx + 4);
    if (dataIdx > idx && dataIdx - idx < 24 && dataIdx >= 4 && dataIdx + 12 < buf.length) {
      const dataSize = u32be(buf, dataIdx - 4);
      const payloadStart = dataIdx + 12;
      const payloadEnd = Math.min(buf.length, dataIdx - 4 + dataSize);
      if (payloadEnd > payloadStart) {
        const text = cleanText(utf8Decoder.decode(buf.subarray(payloadStart, payloadEnd)));
        if (text) return text;
      }
    }
    idx = findAscii(buf, atomTag, idx + 4);
  }
  return undefined;
}

function parseMp4Cover(buf: Uint8Array): AudioTags['picture'] | undefined {
  const covrIdx = findAscii(buf, 'covr', 0);
  if (covrIdx < 4 || covrIdx + 24 >= buf.length) return undefined;
  const dataIdx = findAscii(buf, 'data', covrIdx + 4);
  if (dataIdx < 4 || dataIdx - covrIdx > 24 || dataIdx + 12 >= buf.length) return undefined;
  const dataSize = u32be(buf, dataIdx - 4);
  const typeFlag = u32be(buf, dataIdx + 4);
  const payloadStart = dataIdx + 12;
  const payloadEnd = Math.min(buf.length, dataIdx - 4 + dataSize);
  if (payloadEnd <= payloadStart) return undefined;
  return {
    bytes: buf.subarray(payloadStart, payloadEnd),
    ext: typeFlag === 14 ? 'png' : 'jpg',
  };
}

/**
 * Pure TypeScript isomorphic audio metadata reader (FLAC, ID3v2.3/2.4, MP4/M4A/ALAC, OGG/OPUS).
 * Extracts title, artist, album, and embedded cover art without external native dependencies.
 */
export function readAudioTagsBuffer(buf: Uint8Array): AudioTags {
  const tags: AudioTags = {};
  if (buf.length < 16) return tags;

  // 1. FLAC metadata blocks
  if (asciiSlice(buf, 0, 4) === 'fLaC') {
    let pos = 4;
    while (pos + 4 <= buf.length) {
      const header = buf[pos]!;
      const isLast = (header & 0x80) !== 0;
      const blockType = header & 0x7f;
      const blockLen = (buf[pos + 1]! << 16) | (buf[pos + 2]! << 8) | buf[pos + 3]!;
      pos += 4;
      if (pos + blockLen > buf.length) break;
      if (blockType === 4) {
        parseVorbisCommentBlock(buf, pos, blockLen, tags);
      } else if (blockType === 6 && !tags.picture) {
        const pic = parseFlacPictureBlock(buf, pos, blockLen);
        if (pic) tags.picture = pic;
      }
      pos += blockLen;
      if (isLast) break;
    }
    return tags;
  }

  // 2. ID3v2.3 / ID3v2.4 (MP3 / WAV / AAC)
  if (asciiSlice(buf, 0, 3) === 'ID3' && buf.length >= 10) {
    const version = buf[3]!;
    const tagSize =
      ((buf[6]! & 0x7f) << 21) | ((buf[7]! & 0x7f) << 14) | ((buf[8]! & 0x7f) << 7) | (buf[9]! & 0x7f);
    const limit = Math.min(buf.length, 10 + tagSize);
    let pos = 10;
    if (version >= 3) {
      while (pos + 10 <= limit) {
        const frameId = asciiSlice(buf, pos, pos + 4);
        if (!/^[A-Z0-9]{4}$/.test(frameId)) break;
        const frameSize =
          version === 4
            ? ((buf[pos + 4]! & 0x7f) << 21) |
              ((buf[pos + 5]! & 0x7f) << 14) |
              ((buf[pos + 6]! & 0x7f) << 7) |
              (buf[pos + 7]! & 0x7f)
            : u32be(buf, pos + 4);
        pos += 10;
        if (frameSize <= 0 || pos + frameSize > limit) break;
        const payload = buf.subarray(pos, pos + frameSize);
        if (frameId === 'TIT2' && !tags.title) tags.title = decodeId3Text(payload);
        else if ((frameId === 'TPE1' || frameId === 'TPE2') && !tags.artist) tags.artist = decodeId3Text(payload);
        else if (frameId === 'TALB' && !tags.album) tags.album = decodeId3Text(payload);
        else if (frameId === 'APIC' && !tags.picture) {
          const pic = parseId3Apic(payload);
          if (pic) tags.picture = pic;
        }
        pos += frameSize;
      }
    }
    return tags;
  }

  // 3. MP4 / M4A / ALAC ("ftyp")
  if (asciiSlice(buf, 4, 8) === 'ftyp') {
    tags.title = parseMp4AtomText(buf, '\u00a9nam');
    tags.artist = parseMp4AtomText(buf, '\u00a9ART') ?? parseMp4AtomText(buf, 'aART');
    tags.album = parseMp4AtomText(buf, '\u00a9alb');
    tags.picture = parseMp4Cover(buf);
    return tags;
  }

  // 4. OGG / OPUS ("OggS")
  if (asciiSlice(buf, 0, 4) === 'OggS') {
    const opusTags = findAscii(buf, 'OpusTags', 0);
    if (opusTags >= 0) {
      parseVorbisCommentBlock(buf, opusTags + 8, buf.length - (opusTags + 8), tags);
      return tags;
    }
    const vorbisTags = findAscii(buf, '\x03vorbis', 0);
    if (vorbisTags >= 0) {
      parseVorbisCommentBlock(buf, vorbisTags + 7, buf.length - (vorbisTags + 7), tags);
      return tags;
    }
  }

  return tags;
}
