import { describe, expect, it } from 'vitest';
import { decryptJioSaavnUrl, encryptDesEcbBase64, selectBestSaavnStream } from './jiosaavn';

describe('Android JioSaavn DES-ECB URL decryption', () => {
  it('round-trips a JioSaavn CDN URL with key 38346591', () => {
    const sample = 'https://aac.saavncdn.com/123/abcd1234_96.mp4';
    const encrypted = encryptDesEcbBase64(sample, '38346591');
    expect(encrypted).not.toBe(sample);
    expect(decryptJioSaavnUrl(encrypted)).toBe(sample);
  });

  it('upgrades _96.mp4 to _320.mp4 only when supports320 is true', () => {
    const raw = 'http://aac.saavncdn.com/99/track_96.mp4';
    const s320 = selectBestSaavnStream(raw, true);
    expect(s320).toEqual({
      url: 'https://aac.saavncdn.com/99/track_320.mp4',
      bitrateKbps: 320,
      codec: 'aac',
    });

    const s96 = selectBestSaavnStream(raw, false);
    expect(s96).toEqual({
      url: 'https://aac.saavncdn.com/99/track_96.mp4',
      bitrateKbps: 96,
      codec: 'aac',
    });
  });
});
