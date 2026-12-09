import { describe, expect, it } from 'vitest';
import { probeAudioBuffer } from '@morbit/mornye-addon-bridge/probe';

function makeFlacHeader(sampleRate: number, channels: number, bitDepth: number, totalSamples: number): Uint8Array {
  const buf = new Uint8Array(42);
  // "fLaC"
  buf[0] = 0x66;
  buf[1] = 0x4c;
  buf[2] = 0x61;
  buf[3] = 0x43;
  // Last-metadata-block flag (0x80) | STREAMINFO (0)
  buf[4] = 0x80;
  // Length = 34 bytes
  buf[5] = 0;
  buf[6] = 0;
  buf[7] = 34;
  // STREAMINFO starts at offset 8; sampleRate(20) + channels-1(3) + bps-1(5) + totalSamples(36) starts at 8 + 10 = 18
  const bpsMinus1 = bitDepth - 1;
  const chMinus1 = channels - 1;
  buf[18] = (sampleRate >> 12) & 0xff;
  buf[19] = (sampleRate >> 4) & 0xff;
  buf[20] = ((sampleRate & 0x0f) << 4) | ((chMinus1 & 0x07) << 1) | ((bpsMinus1 >> 4) & 0x01);
  buf[21] = ((bpsMinus1 & 0x0f) << 4) | 0;
  buf[22] = (totalSamples >>> 24) & 0xff;
  buf[23] = (totalSamples >>> 16) & 0xff;
  buf[24] = (totalSamples >>> 8) & 0xff;
  buf[25] = totalSamples & 0xff;
  return buf;
}

describe('Mornye binary audio header prober', () => {
  it('detects 24-bit / 96kHz Hi-Res FLAC accurately', () => {
    const flac = makeFlacHeader(96000, 2, 24, 96000 * 180);
    const info = probeAudioBuffer(flac, 45_000_000, 'flac');
    expect(info.codec).toBe('FLAC');
    expect(info.bitDepth).toBe(24);
    expect(info.sampleRateHz).toBe(96000);
    expect(info.channels).toBe(2);
    expect(info.isLossless).toBe(true);
    expect(info.isHiRes).toBe(true);
    expect(info.durationSec).toBe(180);
  });

  it('detects 16-bit / 44.1kHz CD-quality FLAC (lossless, not Hi-Res)', () => {
    const flac = makeFlacHeader(44100, 2, 16, 44100 * 200);
    const info = probeAudioBuffer(flac, 20_000_000, 'flac');
    expect(info.codec).toBe('FLAC');
    expect(info.bitDepth).toBe(16);
    expect(info.sampleRateHz).toBe(44100);
    expect(info.isLossless).toBe(true);
    expect(info.isHiRes).toBe(false);
  });
});
