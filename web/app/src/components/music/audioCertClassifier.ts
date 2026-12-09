import type { StreamStats } from '@/playback/youtube/engine';

export interface AudioBadgeInput {
  codec?: string | null;
  format?: string | null;
  bitDepth?: number | null;
  sampleRateHz?: number | null;
  bitrateKbps?: number | null;
  isLossless?: boolean | null;
  isHiRes?: boolean | null;
  isLiveStream?: boolean | null;
  sourceEngine?: 'mornye-local' | 'bitchord-live' | null;
  mode?: string | null;
  sourceName?: string | null;
}

export interface ClassifiedAudioBadges {
  /** Gold "Hi-Res AUDIO" emblem: >= 24-bit OR Sample Rate > 48 kHz. */
  hiRes: boolean;
  /** Cyan lossless badge (FLAC / ALAC / WAV) when lossless (16-bit/44.1–48kHz or lossless container). */
  losslessLabel: 'FLAC' | 'ALAC' | 'WAV' | 'LOSSLESS' | null;
  /** Active coral-red "LIVE STREAM" badge when playing live via Bitchord engine. */
  liveStream: boolean;
  /** Lossy standard format pill (AAC / OPUS / MP3 / OGG) when not lossless. */
  lossyCodec: 'AAC' | 'OPUS' | 'MP3' | 'OGG' | null;
  /** Human-readable tooltip summary. */
  tooltip: string;
}

const LOSSLESS_RE = /\b(flac|alac|wav|pcm|aiff|dsd)\b/i;

export function classifyAudioBadges(input: AudioBadgeInput | null | undefined): ClassifiedAudioBadges {
  if (!input) {
    return { hiRes: false, losslessLabel: null, liveStream: false, lossyCodec: null, tooltip: '' };
  }

  const codecRaw = (input.codec ?? input.format ?? '').trim();
  const codecUpper = codecRaw.toUpperCase();
  const bitDepth = typeof input.bitDepth === 'number' && input.bitDepth > 0 ? input.bitDepth : null;
  const sampleRateHz = typeof input.sampleRateHz === 'number' && input.sampleRateHz > 0 ? input.sampleRateHz : null;

  const detectedLossless = Boolean(input.isLossless) || LOSSLESS_RE.test(codecRaw) || LOSSLESS_RE.test(input.format ?? '');
  const hiRes =
    Boolean(input.isHiRes) ||
    (bitDepth !== null && bitDepth >= 24) ||
    (sampleRateHz !== null && sampleRateHz > 48000 && (detectedLossless || bitDepth !== null));

  let losslessLabel: ClassifiedAudioBadges['losslessLabel'] = null;
  if (detectedLossless) {
    if (codecUpper.includes('FLAC') || (input.format ?? '').toUpperCase().includes('FLAC')) losslessLabel = 'FLAC';
    else if (codecUpper.includes('ALAC') || (input.format ?? '').toUpperCase().includes('ALAC')) losslessLabel = 'ALAC';
    else if (codecUpper.includes('WAV') || codecUpper.includes('PCM') || (input.format ?? '').toUpperCase().includes('WAV')) losslessLabel = 'WAV';
    else losslessLabel = 'LOSSLESS';
  }

  let lossyCodec: ClassifiedAudioBadges['lossyCodec'] = null;
  if (!detectedLossless && !hiRes) {
    if (codecUpper.includes('OPUS')) lossyCodec = 'OPUS';
    else if (codecUpper.includes('AAC') || codecUpper.includes('MP4A') || codecUpper.includes('M4A')) lossyCodec = 'AAC';
    else if (codecUpper.includes('MP3') || codecUpper.includes('MPEG')) lossyCodec = 'MP3';
    else if (codecUpper.includes('OGG') || codecUpper.includes('VORBIS')) lossyCodec = 'OGG';
  }

  const liveStream =
    input.isLiveStream === true ||
    input.sourceEngine === 'bitchord-live' ||
    (input.sourceEngine !== 'mornye-local' && input.mode !== 'local' && Boolean(input.mode));

  const parts = [
    hiRes ? 'Hi-Res AUDIO' : losslessLabel,
    lossyCodec,
    bitDepth ? `${bitDepth}-bit` : null,
    sampleRateHz ? `${+(sampleRateHz / 1000).toFixed(1)} kHz` : null,
    input.bitrateKbps ? `${Math.round(input.bitrateKbps)} kbps` : null,
    liveStream ? 'Live Stream' : 'Offline Local Vault',
    input.sourceName ?? null,
  ].filter(Boolean);

  return {
    hiRes,
    losslessLabel: hiRes ? (losslessLabel === 'FLAC' || losslessLabel === 'ALAC' || losslessLabel === 'WAV' ? losslessLabel : null) : losslessLabel,
    liveStream,
    lossyCodec,
    tooltip: parts.join(' · '),
  };
}

export function badgeInputFromStream(stream: (StreamStats & { client?: string }) | null | undefined): AudioBadgeInput | null {
  if (!stream) return null;
  return {
    codec: stream.codec,
    format: stream.format,
    bitDepth: stream.bitDepth,
    sampleRateHz: stream.sampleRateHz,
    bitrateKbps: stream.bitrateKbps,
    isLossless: stream.isLossless,
    isHiRes: stream.isHiRes,
    sourceEngine: stream.sourceEngine ?? (stream.mode === 'local' ? 'mornye-local' : 'bitchord-live'),
    mode: stream.mode,
    sourceName: stream.sourceName ?? stream.client ?? null,
  };
}
