import { describe, expect, it } from 'vitest';
import { buildAddonQueryParams, isModuleIndexJson, normalizeBase } from './client';
import { isMalformedStreamUrl, parseAddonManifest, parseAddonStream, parseAddonTrack } from './types';

describe('addons protocol & parsers', () => {
  it('normalizes addon base URLs while preserving path tokens and stripping trailing json', () => {
    expect(normalizeBase('https://addon.example.com/secret-token/manifest.json')).toBe('https://addon.example.com/secret-token');
    expect(normalizeBase('https://addon.example.com///')).toBe('https://addon.example.com');
    expect(normalizeBase('addon.example.com/v1/manifest.json?foo=1')).toBe('https://addon.example.com/v1');
  });

  it('detects Android category:* JS module indexes and excludes testing/artworks categories', () => {
    expect(isModuleIndexJson({ 'category:music': [{ id: 'tidal', download: './tidal.js' }] })).toBe(true);
    expect(isModuleIndexJson({ 'category:testing': [], 'category:artworks': [] })).toBe(false);
    expect(isModuleIndexJson({ id: 'my-addon', name: 'My Addon', resources: ['search', 'stream'] })).toBe(false);
  });

  it('parses AddonManifest quality options and flags identically to AddonModels.kt', () => {
    const manifest = parseAddonManifest({
      id: 'hifi',
      name: 'HiFi Addon',
      version: '2.1.0',
      resources: ['search', 'stream'],
      allowDownloads: 0,
      checkValidLossless: '1',
      bitchordAuth: false,
      settings: [
        { key: 'region', default: 'US' },
        {
          key: 'quality',
          default: 'flac',
          options: [
            { value: 'hires', label: 'Hi-Res 24-bit' },
            { value: 'flac', label: 'FLAC Lossless' },
            { value: 'mp3_320', label: 'High 320kbps' },
          ],
        },
      ],
    });
    expect(manifest.isPlayable).toBe(true);
    expect(manifest.downloadsAllowed).toBe(false);
    expect(manifest.requiresLosslessOutput).toBe(true);
    expect(manifest.requiresBitChordAuth).toBe(false);
    expect(manifest.qualityOptions).toHaveLength(3);

    const losslessParams = buildAddonQueryParams(manifest, 'LOSSLESS', null);
    expect(losslessParams.get('region')).toBe('US');
    expect(losslessParams.get('quality')).toBe('hires');

    const pickedParams = buildAddonQueryParams(manifest, 'LOSSLESS', 'mp3_320');
    expect(pickedParams.get('quality')).toBe('mp3_320');
  });

  it('parses AddonStream DASH/HLS transport, bitrate units, sampleRate kHz vs Hz, bitDepth, and DRM encryption', () => {
    const dashHiRes = parseAddonStream({
      url: 'https://im-fa.manifest.tidal.com/1/manifests/abc123',
      format: 'dash',
      quality: 'Tidal · Hi-Res FLAC 24-bit / 96 kHz (DASH)',
      bitrate: 2840000,
    });
    expect(dashHiRes.transport).toBe('dash');
    expect(dashHiRes.isLossless).toBe(true);
    expect(dashHiRes.isHiRes).toBe(true);
    expect(dashHiRes.bitDepth).toBe(24);
    expect(dashHiRes.sampleRateHz).toBe(96000);
    expect(dashHiRes.bitrateKbps).toBe(2840);
    expect(dashHiRes.isEncrypted).toBe(false);

    const khzField = parseAddonStream({
      url: 'https://cdn.example.com/track.flac',
      codec: 'flac',
      sampleRate: 44.1,
      bitDepth: 16,
      bitrate: 1411,
      encrypted: 'widevine',
    });
    expect(khzField.transport).toBeNull();
    expect(khzField.sampleRateHz).toBe(44100);
    expect(khzField.bitrateKbps).toBe(1411);
    expect(khzField.isEncrypted).toBe(true);
  });

  it('flags Dolby Atmos addon rows and rejects malformed duplicated-origin URLs', () => {
    const atmosRow = parseAddonTrack({
      id: '527739156',
      title: 'Gehra Hua',
      artist: 'Artist',
      audioQuality: 'LOW',
      audioModes: ['DOLBY_ATMOS'],
    });
    expect(atmosRow?.isDolbyAtmos).toBe(true);

    expect(isMalformedStreamUrl('https://cdn.example.com/audio/track.flac')).toBe(false);
    expect(isMalformedStreamUrl('https://proxy.example.com/get?url=https://other.example.com/f.flac')).toBe(false);
    expect(
      isMalformedStreamUrl(
        'https://sp-ad-fa.audio.tidal.com/mediatracks/abc/https://sp-ad-fa.audio.tidal.com/mediatracks/abc/0.mp4',
      ),
    ).toBe(true);
    expect(isMalformedStreamUrl('file:///C:/Windows/win.ini')).toBe(true);
  });
});
