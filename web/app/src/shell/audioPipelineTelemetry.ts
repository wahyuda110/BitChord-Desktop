import type { AudioOutputDiagnostics } from '@/playback/dsp/equalizer';
import type { StreamStats } from '@/playback/youtube/engine';

export type QualityBadgeKind = 'upgrading' | 'hires' | 'lossless' | 'high' | 'standard';

export interface PlaybackQualityBadge {
  kind: QualityBadgeKind;
  label: string;
}

/**
 * Mirrors Android PlayerControls.kt `PlaybackQualityLabel` / `LosslessOrStats`:
 * - Hi-Res Lossless / Lossless (shimmering wave glyph)
 * - Upgrading quality (pulsing while loading with manual addons active)
 * - High quality (headphones glyph, matching Android Now Playing under the seek bar)
 */
export function derivePlaybackQualityLabel(
  stream: (StreamStats & { client?: string }) | null | undefined,
  status: string,
  addonsActive: boolean,
): PlaybackQualityBadge | null {
  if ((status === 'loading' || status === 'buffering') && addonsActive && !stream) {
    return { kind: 'upgrading', label: 'Upgrading quality' };
  }
  if (!stream) {
    return null;
  }
  if (stream.isHiRes) {
    return { kind: 'hires', label: 'Hi-Res Lossless' };
  }
  if (stream.isLossless) {
    return { kind: 'lossless', label: 'Lossless' };
  }
  if (stream.bitrateKbps && stream.bitrateKbps > 0 && stream.bitrateKbps < 96) {
    return { kind: 'standard', label: 'Data saver' };
  }
  if (stream.bitrateKbps && stream.bitrateKbps >= 96 && stream.bitrateKbps < 128) {
    return { kind: 'standard', label: 'Standard quality' };
  }
  return { kind: 'high', label: 'High quality' };
}

export interface PipelineStageData {
  id: 'track' | 'decoder' | 'resampler' | 'dsp' | 'output';
  title: string;
  rows: Array<{ label: string; value: string }>;
}

export function formatCodecName(codec: string | null | undefined, format: string | null | undefined): string {
  const raw = (codec || format || '').trim().toUpperCase();
  if (!raw) return '—';
  if (raw.includes('FLAC')) return 'FLAC';
  if (raw.includes('ALAC')) return 'ALAC';
  if (raw.includes('OPUS')) return 'OPUS';
  if (raw.includes('MP4A') || raw.includes('AAC')) return 'AAC';
  if (raw.includes('MP3') || raw.includes('MPEG')) return 'MP3';
  if (raw.includes('WAV') || raw.includes('PCM')) return 'PCM / WAV';
  if (raw.includes('VORBIS')) return 'VORBIS';
  return raw;
}

function decoderNameFor(codec: string, mode: StreamStats['mode'] | undefined): string {
  const c = codec.toUpperCase();
  if (c === 'FLAC') return 'ffmpeg.flac.decoder';
  if (c === 'ALAC') return 'ffmpeg.alac.decoder';
  if (c === 'OPUS') return mode === 'local' ? 'ffmpeg.opus.decoder' : 'shaka.opus.mse.decoder';
  if (c === 'AAC') return mode === 'local' ? 'ffmpeg.aac.decoder' : 'chromium.aac.mse.decoder';
  if (c === 'MP3') return 'ffmpeg.mp3.decoder';
  if (c.includes('PCM') || c === 'WAV') return 'webaudio.pcm.decoder';
  return 'chromium.audio.decoder';
}

export interface PipelineEqInput {
  enabled: boolean;
  preset: string;
  gains: readonly number[];
  preampDb: number;
  limiterEnabled: boolean;
}

/**
 * Computes the 5-stage Audio Pipeline telemetry matching Android's `AudioPipelineDialog.kt`:
 * Track Info -> Decoder -> Resampler -> DSP -> Output Device.
 */
export function buildAudioPipelineTelemetry(
  stream: (StreamStats & { client?: string }) | null | undefined,
  diag: AudioOutputDiagnostics,
  eq: PipelineEqInput,
  deviceName: string,
): PipelineStageData[] {
  const isLocal = stream?.mode === 'local' || stream?.sourceEngine === 'mornye-local';
  const sourceName = isLocal
    ? stream?.sourceName || 'Local Music'
    : stream?.sourceName ||
      (stream?.client && !/^(IOS|ANDROID|WEB|VISIONOS|TVHTML5|MWEB)$/i.test(stream.client)
        ? stream.client
        : 'YouTube Music');

  const format = formatCodecName(stream?.codec, stream?.format);
  const channelsNum = stream?.channels ?? 2;
  const channels = channelsNum === 1 ? 'Mono' : channelsNum === 2 ? 'Stereo' : `${channelsNum} ch`;

  const inRate = stream?.sampleRateHz ?? (format === 'OPUS' ? 48_000 : format === 'AAC' ? 44_100 : null);
  const outRate = diag.contextSampleRateHz ?? inRate ?? 48_000;
  const bitDepthNum = stream?.bitDepth ?? (stream?.isLossless ? 16 : null);
  const bitDepth = bitDepthNum ? `${bitDepthNum}-bit` : '—';

  let bitrateKbps = stream?.bitrateKbps ?? null;
  if ((!bitrateKbps || bitrateKbps <= 0) && stream?.isLossless && inRate && bitDepthNum) {
    bitrateKbps = Math.round((inRate * bitDepthNum * channelsNum) / 1000);
  }
  const bitrateText = bitrateKbps && bitrateKbps > 0 ? `${Math.round(bitrateKbps)} kbps` : '—';

  const isPassthrough = inRate !== null && inRate === outRate;
  const ioRateText = inRate !== null ? `${inRate} Hz → ${outRate} Hz` : `— → ${outRate} Hz`;
  const resamplerType = inRate === null ? '—' : isPassthrough ? 'None' : 'Sinc Multi-Tap';
  const cutoffText = inRate === null || isPassthrough ? '—' : `${Math.round(Math.min(inRate, outRate) * 0.455)} Hz`;
  const qualityText = inRate === null ? '—' : isPassthrough ? 'Passthrough' : 'Resampled (Float32)';

  const eqHasCurve = eq.enabled && (eq.gains.some((g) => Math.abs(g) >= 0.1) || Math.abs(eq.preampDb) >= 0.1);
  const eqPresetText = eq.enabled ? eq.preset : 'Flat';
  const latencyMs = Math.max(10, Math.round(diag.outputLatencyMs ?? diag.baseLatencyMs ?? 40));
  const bufferFrames = Math.round((outRate * latencyMs) / 1000);
  const buffersText = `2x (${latencyMs}ms, ${bufferFrames} frames)`;

  const bitExactVerdict = eqHasCurve
    ? `No — equalizer (${eq.preset})`
    : inRate !== null && !isPassthrough
      ? `No — resampled (${inRate} → ${outRate} Hz)`
      : !stream?.isLossless
        ? `No — lossy source (${format})`
        : 'Shared WASAPI Float32 Mixer';

  const inBitsLabel = bitDepthNum ? `${bitDepthNum}-bit` : '32-bit Float';
  const outBitsLabel = '32-bit Float';

  return [
    {
      id: 'track',
      title: 'Track Info',
      rows: [
        { label: 'Source', value: sourceName },
        { label: 'Format', value: format },
        { label: 'Bit Depth', value: bitDepth },
        { label: 'Sample Rate', value: inRate ? `${inRate} Hz` : '—' },
        { label: 'Bitrate', value: bitrateText },
        { label: 'Channels', value: channels },
      ],
    },
    {
      id: 'decoder',
      title: 'Decoder',
      rows: [{ label: 'Decoder Name', value: stream ? decoderNameFor(format, stream.mode) : '—' }],
    },
    {
      id: 'resampler',
      title: 'Resampler',
      rows: [
        { label: 'I/O Rate', value: ioRateText },
        { label: 'Type', value: resamplerType },
        { label: 'Cutoff', value: cutoffText },
        { label: 'Quality', value: qualityText },
      ],
    },
    {
      id: 'dsp',
      title: 'DSP',
      rows: [
        {
          label: 'PCM Format',
          value: bitDepthNum && stream?.isLossless && !eqHasCurve ? `${bitDepthNum}-bit / Float32 PCM` : '32-bit Float PCM',
        },
        { label: 'Sample Rate', value: `${outRate} Hz` },
        { label: 'EQ Preset', value: eqPresetText },
        { label: 'Stereo Expand', value: '100%' },
        { label: 'Buffers', value: buffersText },
        { label: 'Output API', value: 'WASAPI (Windows Audio)' },
        { label: 'Bit-Exact', value: bitExactVerdict },
      ],
    },
    {
      id: 'output',
      title: 'Output Device',
      rows: [
        { label: 'Device Name', value: deviceName || 'Windows Default Audio' },
        { label: 'Bit Depth', value: `In: ${inBitsLabel} Out: ${outBitsLabel}` },
        { label: 'Sample Rate', value: `${outRate} Hz` },
      ],
    },
  ];
}
