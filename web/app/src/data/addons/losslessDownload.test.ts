import { describe, expect, it } from 'vitest';
import { parseSpotifyUrlOrUri } from '@bitchord/shared/bridge';
import { probeAudioBuffer } from '@morbit/mornye-addon-bridge/probe';
import { buildAddonQueryParams } from '@/data/addons/client';
import { stripRemovedBuiltinSources } from '@/data/addons/store';
import { isMalformedStreamUrl, parseAddonManifest } from '@/data/addons/types';
import { mapVersionTimeMs, type VersionTimeSegment } from '@/data/music/api';
import { buildAudioPipelineTelemetry, derivePlaybackQualityLabel } from '@/shell/audioPipelineTelemetry';
import {
  assembleCmafToFlac,
  detectContainerExt,
  parseDashManifest,
  parseHlsMediaPlaylist,
} from '../../../../desktop/src/services/manifestAssembler';

function makeBox(type: string, ...payloads: Buffer[]): Buffer {
  const body = Buffer.concat(payloads);
  const header = Buffer.alloc(8);
  header.writeUInt32BE(8 + body.length, 0);
  header.write(type, 4, 4, 'ascii');
  return Buffer.concat([header, body]);
}

function makeSyntheticCmafFlac(): { initSeg: Buffer; mediaSegs: Buffer[]; frame1: Buffer; frame2: Buffer } {
  // Build 34-byte FLAC STREAMINFO payload: 48000 Hz, 2 channels, 24-bit, totalSamples = 0 initially
  const streamInfo = Buffer.alloc(34);
  streamInfo.writeUInt16BE(4096, 0); // minBlockSize
  streamInfo.writeUInt16BE(4096, 2); // maxBlockSize
  const sampleRate = 48_000;
  const channelsMinus1 = 1; // 2 ch
  const bpsMinus1 = 23; // 24-bit
  streamInfo[10] = (sampleRate >>> 12) & 0xff;
  streamInfo[11] = (sampleRate >>> 4) & 0xff;
  streamInfo[12] = ((sampleRate & 0x0f) << 4) | (channelsMinus1 << 1) | ((bpsMinus1 >>> 4) & 0x01);
  streamInfo[13] = (bpsMinus1 & 0x0f) << 4; // low 4 bits = top 4 bits of totalSamples (0)

  const blockHeader = Buffer.from([0x80, 0x00, 0x00, 34]); // last-metadata-block=1, type=0 (STREAMINFO), len=34
  const dfLa = makeBox('dfLa', Buffer.alloc(4), blockHeader, streamInfo);
  const flacEntry = makeBox('fLaC', Buffer.alloc(28), dfLa);
  const stsdHeader = Buffer.alloc(8);
  stsdHeader.writeUInt32BE(1, 4); // entry_count = 1
  const stsd = makeBox('stsd', stsdHeader, flacEntry);
  const initSeg = makeBox('moov', makeBox('trak', makeBox('mdia', makeBox('minf', makeBox('stbl', stsd)))));

  const frame1 = Buffer.from([0xff, 0xf8, 0x69, 0x0c, 0x00, 0xaa, 0xbb, 0xcc]);
  const frame2 = Buffer.from([0xff, 0xf8, 0x69, 0x0c, 0x01, 0xdd, 0xee, 0xff, 0x11, 0x22]);

  const buildSeg = (frames: Array<{ data: Buffer; samples: number }>): Buffer => {
    const tfhdBody = Buffer.alloc(8);
    tfhdBody.writeUInt32BE(1, 4); // track_ID = 1
    const tfhd = makeBox('tfhd', tfhdBody);

    // trun flags = 0x000301 (data-offset + sample-duration + sample-size)
    const trunBody = Buffer.alloc(12 + frames.length * 8);
    trunBody.writeUInt32BE(0x000301, 0);
    trunBody.writeUInt32BE(frames.length, 4);
    // placeholder dataOffset at offset 8 -> patched after moof size is known
    let p = 12;
    for (const f of frames) {
      trunBody.writeUInt32BE(f.samples, p);
      trunBody.writeUInt32BE(f.data.length, p + 4);
      p += 8;
    }

    const moofNoOffset = makeBox('moof', makeBox('traf', tfhd, makeBox('trun', trunBody)));
    const dataOffset = moofNoOffset.length + 8; // points directly to mdat payload
    trunBody.writeInt32BE(dataOffset, 8);
    const moof = makeBox('moof', makeBox('traf', tfhd, makeBox('trun', trunBody)));
    const mdat = makeBox('mdat', ...frames.map((f) => f.data));
    return Buffer.concat([moof, mdat]);
  };

  return {
    initSeg,
    mediaSegs: [buildSeg([{ data: frame1, samples: 4096 }]), buildSeg([{ data: frame2, samples: 4096 }])],
    frame1,
    frame2,
  };
}

describe('BitChord Addon query params & stream URL validation', () => {
  it('enforces stereo (never atmos=auto) in buildAddonQueryParams', () => {
    const manifest = parseAddonManifest({
      id: 'test-addon',
      name: 'Test Addon',
      version: '1.0.0',
      settings: [
        {
          key: 'quality',
          default: 'HIGH',
          options: [
            { value: 'HI_RES_LOSSLESS', label: 'Hi-Res 24-bit' },
            { value: 'LOSSLESS', label: 'Lossless FLAC' },
            { value: 'HIGH', label: 'High 320' },
          ],
        },
        {
          key: 'atmos',
          default: 'auto',
          options: [
            { value: 'auto', label: 'Auto' },
            { value: 'off', label: 'Stereo Only' },
          ],
        },
      ],
    });

    const params = buildAddonQueryParams(manifest, 'LOSSLESS', null);
    expect(params.get('quality')).toBe('HI_RES_LOSSLESS');
    expect(params.get('atmos')).toBe('off');
  });

  it('allows base64 DASH/HLS data: manifests while rejecting malformed URLs', () => {
    const dashData = `data:application/dash+xml;base64,${Buffer.from('<MPD></MPD>').toString('base64')}`;
    expect(isMalformedStreamUrl(dashData)).toBe(false);
    expect(isMalformedStreamUrl('https://cdn.example.com/track.flac')).toBe(false);
    expect(isMalformedStreamUrl('https://cdn.example.com/https://cdn.example.com/dup')).toBe(true);
    expect(isMalformedStreamUrl('javascript:alert(1)')).toBe(true);
  });
});

describe('CMAF DASH/HLS manifest parsing & native FLAC assembly', () => {
  it('prefers FLAC representation and expands SegmentTemplate + SegmentTimeline', () => {
    const mpd = `<?xml version="1.0"?>
<MPD mediaPresentationDuration="PT10S">
  <Period>
    <AdaptationSet mimeType="audio/mp4">
      <Representation id="aac1" codecs="mp4a.40.2" bandwidth="320000">
        <SegmentTemplate initialization="aac/init.mp4" media="aac/seg-$Number$.m4s" startNumber="1" timescale="1000">
          <SegmentTimeline><S t="0" d="5000" r="1"/></SegmentTimeline>
        </SegmentTemplate>
      </Representation>
      <Representation id="flac24" codecs="fLaC" bandwidth="2304000">
        <SegmentTemplate initialization="flac/$RepresentationID$/init.mp4" media="flac/$RepresentationID$/seg-$Number%03d$.m4s" startNumber="1" timescale="48000">
          <SegmentTimeline><S t="0" d="48000" r="2"/></SegmentTimeline>
        </SegmentTemplate>
      </Representation>
    </AdaptationSet>
  </Period>
</MPD>`;

    const plan = parseDashManifest(mpd, 'https://stream.example.com/dash/track123');
    expect(plan.codec).toBe('fLaC');
    expect(plan.initUrl).toBe('https://stream.example.com/dash/flac/flac24/init.mp4');
    expect(plan.segmentUrls).toEqual([
      'https://stream.example.com/dash/flac/flac24/seg-001.m4s',
      'https://stream.example.com/dash/flac/flac24/seg-002.m4s',
      'https://stream.example.com/dash/flac/flac24/seg-003.m4s',
    ]);
  });

  it('rejects DRM-encrypted DASH manifests and parses HLS #EXT-X-MAP playlists', () => {
    expect(() =>
      parseDashManifest('<MPD><Period><AdaptationSet><ContentProtection schemeIdUri="urn:mpeg:dash:mp4protection:2011"/></AdaptationSet></Period></MPD>', 'https://a.test/x.mpd'),
    ).toThrow(/Encrypted DASH/i);

    const hls = `#EXTM3U
#EXT-X-MAP:URI="init.mp4"
#EXTINF:4.0,
seg1.m4s
#EXTINF:4.0,
seg2.m4s`;
    const plan = parseHlsMediaPlaylist(hls, 'https://cdn.example.com/hls/playlist.m3u8');
    expect(plan).toEqual({
      kind: 'media',
      initUrl: 'https://cdn.example.com/hls/init.mp4',
      segmentUrls: ['https://cdn.example.com/hls/seg1.m4s', 'https://cdn.example.com/hls/seg2.m4s'],
    });
  });

  it('assembles CMAF dfLa + moof/mdat into a real seekable 24-bit/48kHz native FLAC buffer', () => {
    const { initSeg, mediaSegs, frame1, frame2 } = makeSyntheticCmafFlac();
    const flac = assembleCmafToFlac(initSeg, mediaSegs);

    expect(flac.subarray(0, 4).toString('ascii')).toBe('fLaC');
    expect(detectContainerExt(flac, 'm4a')).toBe('flac');

    // Verify STREAMINFO totalSamples patched to 8192 (4096 + 4096)
    const siOffset = 8; // 4 ('fLaC') + 4 (block header)
    const top4 = BigInt(flac[siOffset + 13]! & 0x0f);
    const low32 = BigInt(flac.readUInt32BE(siOffset + 14));
    const totalSamples = (top4 << 32n) | low32;
    expect(totalSamples).toBe(8192n);

    // Verify frames appended verbatim right after metadata block
    const framesSlice = flac.subarray(4 + 4 + 34);
    expect(framesSlice.equals(Buffer.concat([frame1, frame2]))).toBe(true);

    // Verify BitChord's binary audio prober recognizes it as 24-bit 48kHz Hi-Res FLAC
    const probed = probeAudioBuffer(flac, flac.length, '.flac');
    expect(probed.codec).toBe('FLAC');
    expect(probed.bitDepth).toBe(24);
    expect(probed.sampleRateHz).toBe(48_000);
    expect(probed.channels).toBe(2);
    expect(probed.isLossless).toBe(true);
    expect(probed.isHiRes).toBe(true);
  });
});

describe('Switch to Video / Audio VersionTimeMap (Android VersionPairTest parity)', () => {
  const videoToAudio: VersionTimeSegment[] = [
    { fromStartMs: 10_000, toStartMs: 0, durationMs: 60_000 },
    { fromStartMs: 90_000, toStartMs: 60_000, durationMs: 120_000 },
  ];

  it('maps intro, first half, mid-skit, and second half positions accurately', () => {
    expect(mapVersionTimeMs(videoToAudio, 3_000)).toBe(0);
    expect(mapVersionTimeMs(videoToAudio, 25_000)).toBe(15_000);
    expect(mapVersionTimeMs(videoToAudio, 80_000)).toBe(60_000);
    expect(mapVersionTimeMs(videoToAudio, 110_000)).toBe(80_000);
    expect(mapVersionTimeMs(videoToAudio, 250_000)).toBe(220_000);
  });
});

describe('Audio Pipeline telemetry & quality badge (Android AudioPipelineDialog parity)', () => {
  it('derives Hi-Res Lossless, Lossless, Upgrading quality, and High quality badges accurately', () => {
    expect(
      derivePlaybackQualityLabel(
        {
          client: 'Custom',
          mode: 'addon',
          itag: null,
          codec: 'FLAC',
          format: 'FLAC',
          bitrateKbps: 2304,
          sampleRateHz: 96_000,
          bitDepth: 24,
          channels: 2,
          isLossless: true,
          isHiRes: true,
        },
        'playing',
        true,
      ),
    ).toEqual({ kind: 'hires', label: 'Hi-Res Lossless' });

    expect(
      derivePlaybackQualityLabel(
        {
          client: 'Custom',
          mode: 'addon',
          itag: null,
          codec: 'FLAC',
          format: 'FLAC',
          bitrateKbps: 1411,
          sampleRateHz: 44_100,
          bitDepth: 16,
          channels: 2,
          isLossless: true,
          isHiRes: false,
        },
        'playing',
        false,
      ),
    ).toEqual({ kind: 'lossless', label: 'Lossless' });

    expect(derivePlaybackQualityLabel(null, 'loading', true)).toEqual({
      kind: 'upgrading',
      label: 'Upgrading quality',
    });

    expect(derivePlaybackQualityLabel(null, 'loading', false)).toBeNull();

    expect(
      derivePlaybackQualityLabel(
        {
          client: 'IOS',
          mode: 'SABR',
          itag: '249',
          codec: 'opus',
          format: 'OPUS',
          bitrateKbps: 64,
          sampleRateHz: 48_000,
          channels: 2,
          isLossless: false,
          isHiRes: false,
        },
        'playing',
        false,
      ),
    ).toEqual({ kind: 'standard', label: 'Data saver' });

    expect(
      derivePlaybackQualityLabel(
        {
          client: 'IOS',
          mode: 'SABR',
          itag: '140',
          codec: 'aac',
          format: 'AAC',
          bitrateKbps: 112,
          sampleRateHz: 44_100,
          channels: 2,
          isLossless: false,
          isHiRes: false,
        },
        'playing',
        false,
      ),
    ).toEqual({ kind: 'standard', label: 'Standard quality' });

    expect(
      derivePlaybackQualityLabel(
        {
          client: 'VISIONOS',
          mode: 'direct',
          itag: '251',
          codec: 'opus',
          format: 'OPUS',
          bitrateKbps: 165,
          sampleRateHz: 48_000,
          channels: 2,
          isLossless: false,
          isHiRes: false,
        },
        'playing',
        false,
      ),
    ).toEqual({ kind: 'high', label: 'High quality' });
  });

  it('builds 5-stage pipeline telemetry with 1411 kbps passthrough for 16-bit/44.1kHz FLAC', () => {
    const stages = buildAudioPipelineTelemetry(
      {
        client: 'Custom',
        sourceName: 'Plex',
        mode: 'addon',
        itag: null,
        codec: 'FLAC',
        format: 'FLAC',
        bitrateKbps: null,
        sampleRateHz: 44_100,
        bitDepth: 16,
        channels: 2,
        isLossless: true,
        isHiRes: false,
      },
      { contextSampleRateHz: 44_100, baseLatencyMs: 25, outputLatencyMs: 40, state: 'running' },
      { enabled: false, preset: 'Flat', gains: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0], preampDb: 0, limiterEnabled: true },
      'Realtek High Definition Audio',
    );

    expect(stages.map((s) => s.id)).toEqual(['track', 'decoder', 'resampler', 'dsp', 'output']);
    const trackRows = Object.fromEntries(stages[0]!.rows.map((r) => [r.label, r.value]));
    expect(trackRows['Source']).toBe('Plex');
    expect(trackRows['Format']).toBe('FLAC');
    expect(trackRows['Bit Depth']).toBe('16-bit');
    expect(trackRows['Sample Rate']).toBe('44100 Hz');
    expect(trackRows['Bitrate']).toBe('1411 kbps');
    expect(trackRows['Channels']).toBe('Stereo');

    const resamplerRows = Object.fromEntries(stages[2]!.rows.map((r) => [r.label, r.value]));
    expect(resamplerRows['I/O Rate']).toBe('44100 Hz → 44100 Hz');
    expect(resamplerRows['Type']).toBe('None');
    expect(resamplerRows['Quality']).toBe('Passthrough');

    const outputRows = Object.fromEntries(stages[4]!.rows.map((r) => [r.label, r.value]));
    expect(outputRows['Device Name']).toBe('Realtek High Definition Audio');
    expect(outputRows['Sample Rate']).toBe('44100 Hz');
  });
});

describe('Built-in addon cleanup & Spotify URL/URI parsing', () => {
  it('purges removed builtin_bitchord_hifi / builtin:// entries while keeping manual addons', () => {
    const { cleaned, removedAny } = stripRemovedBuiltinSources([
      { id: 'builtin_bitchord_hifi', kind: 'builtin', name: 'BitChord Hi-Res', baseUrl: 'builtin://lossless', enabled: true },
      { id: 'manual_1', kind: 'addon', name: 'My Custom Addon', baseUrl: 'https://my-addon.example.com', enabled: true },
    ]);
    expect(removedAny).toBe(true);
    expect(cleaned).toHaveLength(1);
    expect(cleaned[0]?.id).toBe('manual_1');
  });

  it('parses standard, regional /intl-id/, and spotify: URI links for playlists and albums', () => {
    expect(parseSpotifyUrlOrUri('https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M?si=abc')).toEqual({
      kind: 'playlist',
      id: '37i9dQZF1DXcBWIGoYBM5M',
    });
    expect(parseSpotifyUrlOrUri('https://open.spotify.com/intl-id/album/4aawyAB9vmqN3uQ7FjRGTy')).toEqual({
      kind: 'album',
      id: '4aawyAB9vmqN3uQ7FjRGTy',
    });
    expect(parseSpotifyUrlOrUri('spotify:playlist:37i9dQZF1DX0XUsuxWHRQd')).toEqual({
      kind: 'playlist',
      id: '37i9dQZF1DX0XUsuxWHRQd',
    });
    expect(parseSpotifyUrlOrUri('Bring Me The Horizon')).toBeNull();
  });
});
