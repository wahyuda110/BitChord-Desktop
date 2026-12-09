import { describe, expect, it } from 'vitest';
import { classifyAudioBadges } from './audioCertClassifier';

describe('classifyAudioBadges', () => {
  it('certifies Hi-Res AUDIO (gold) when >= 24-bit', () => {
    const res = classifyAudioBadges({
      codec: 'FLAC',
      bitDepth: 24,
      sampleRateHz: 48000,
      isLossless: true,
      sourceEngine: 'mornye-local',
    });
    expect(res.hiRes).toBe(true);
    expect(res.liveStream).toBe(false);
    expect(res.lossyCodec).toBeNull();
  });

  it('certifies Hi-Res AUDIO (gold) when sampleRate > 48kHz on lossless audio', () => {
    const res = classifyAudioBadges({
      codec: 'FLAC',
      bitDepth: 16,
      sampleRateHz: 96000,
      isLossless: true,
      sourceEngine: 'mornye-local',
    });
    expect(res.hiRes).toBe(true);
  });

  it('certifies FLAC (cyan) for 16-bit / 44.1kHz lossless audio', () => {
    const res = classifyAudioBadges({
      codec: 'FLAC',
      bitDepth: 16,
      sampleRateHz: 44100,
      isLossless: true,
      sourceEngine: 'mornye-local',
    });
    expect(res.hiRes).toBe(false);
    expect(res.losslessLabel).toBe('FLAC');
    expect(res.liveStream).toBe(false);
  });

  it('shows LIVE STREAM (coral-red) + lossy codec pill for Bitchord live streams', () => {
    const res = classifyAudioBadges({
      codec: 'OPUS',
      sampleRateHz: 48000,
      bitrateKbps: 160,
      isLossless: false,
      sourceEngine: 'bitchord-live',
      mode: 'stream',
    });
    expect(res.hiRes).toBe(false);
    expect(res.losslessLabel).toBeNull();
    expect(res.lossyCodec).toBe('OPUS');
    expect(res.liveStream).toBe(true);
  });

  it('shows both Hi-Res AUDIO and LIVE STREAM when streaming 24-bit/96kHz via Bitchord addon', () => {
    const res = classifyAudioBadges({
      codec: 'FLAC',
      bitDepth: 24,
      sampleRateHz: 96000,
      isLossless: true,
      sourceEngine: 'bitchord-live',
      mode: 'addon',
    });
    expect(res.hiRes).toBe(true);
    expect(res.liveStream).toBe(true);
  });

  it('classifies AAC and MP3 lossy files accurately', () => {
    expect(classifyAudioBadges({ codec: 'mp4a.40.2', sourceEngine: 'mornye-local' }).lossyCodec).toBe('AAC');
    expect(classifyAudioBadges({ codec: 'MP3', sourceEngine: 'mornye-local' }).lossyCodec).toBe('MP3');
  });
});
