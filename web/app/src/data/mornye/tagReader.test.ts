import { describe, expect, it } from 'vitest';
import { readAudioTagsBuffer } from '@morbit/mornye-addon-bridge/tags';

function u32le(n: number): number[] {
  return [n & 0xff, (n >> 8) & 0xff, (n >> 16) & 0xff, (n >>> 24) & 0xff];
}

function u32be(n: number): number[] {
  return [(n >>> 24) & 0xff, (n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff];
}

function asciiBytes(s: string): number[] {
  return Array.from(new TextEncoder().encode(s));
}

function makeFlacWithComments(comments: string[]): Uint8Array {
  const vendor = asciiBytes('Morbit');
  const payload: number[] = [...u32le(vendor.length), ...vendor, ...u32le(comments.length)];
  for (const c of comments) {
    const b = asciiBytes(c);
    payload.push(...u32le(b.length), ...b);
  }
  const len = payload.length;
  return new Uint8Array([
    0x66,
    0x4c,
    0x61,
    0x43, // fLaC
    0x84, // last block (0x80) | VORBIS_COMMENT (4)
    (len >> 16) & 0xff,
    (len >> 8) & 0xff,
    len & 0xff,
    ...payload,
  ]);
}

function makeId3v23(frames: Array<{ id: string; text: string }>): Uint8Array {
  const body: number[] = [];
  for (const f of frames) {
    const textBytes = [3, ...asciiBytes(f.text)]; // UTF-8 encoding byte = 3
    body.push(...asciiBytes(f.id), ...u32be(textBytes.length), 0, 0, ...textBytes);
  }
  const size = body.length;
  const synchsafe = [(size >> 21) & 0x7f, (size >> 14) & 0x7f, (size >> 7) & 0x7f, size & 0x7f];
  return new Uint8Array([0x49, 0x44, 0x33, 3, 0, 0, ...synchsafe, ...body]);
}

describe('Offline Music audio metadata tag reader', () => {
  it('reads TITLE, ARTIST, and ALBUM from FLAC VORBIS_COMMENT block', () => {
    const buf = makeFlacWithComments(['TITLE=Mangu', 'ARTIST=Fourtwnty', 'ALBUM=Mangu Single']);
    const tags = readAudioTagsBuffer(buf);
    expect(tags.title).toBe('Mangu');
    expect(tags.artist).toBe('Fourtwnty');
    expect(tags.album).toBe('Mangu Single');
  });

  it('reads TIT2, TPE1, and TALB from ID3v2.3 frames', () => {
    const buf = makeId3v23([
      { id: 'TIT2', text: 'Zona Nyaman' },
      { id: 'TPE1', text: 'Fourtwnty' },
      { id: 'TALB', text: 'Ego & Fungsi Otak' },
    ]);
    const tags = readAudioTagsBuffer(buf);
    expect(tags.title).toBe('Zona Nyaman');
    expect(tags.artist).toBe('Fourtwnty');
    expect(tags.album).toBe('Ego & Fungsi Otak');
  });
});
