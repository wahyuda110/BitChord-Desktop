import { Check, Copy, Cpu, Disc3, HardDrive, Radio, Waves } from 'lucide-react';
import { useState } from 'react';
import { AudioCertBadges, badgeInputFromStream } from '@/components/music/AudioCertBadges';
import { getAudioOutputDiagnostics, useEqualizer } from '@/playback/dsp/equalizer';
import { usePlayer } from '@/state/player';

function formatBytes(bytes: number | null | undefined): string {
  if (!bytes || bytes <= 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatKhz(hz: number | null | undefined): string {
  if (!hz || hz <= 0) return '—';
  return `${+(hz / 1000).toFixed(2)} kHz`;
}

function Row({ label, value, mono = false }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-3 py-1.5 border-b border-divider/60 last:border-b-0">
      <span className="type-callout text-secondary">{label}</span>
      <span className={`truncate text-right type-callout-emphasized text-primary ${mono ? 'font-mono text-[11.5px] tabular-nums' : ''}`}>
        {value}
      </span>
    </div>
  );
}

/**
 * BitChord Audio Info Inspector showing accurate signal specs,
 * format certification badges, source addon identity, and unified DSP status.
 */
export function AudioInfoPanel() {
  const nowPlaying = usePlayer((s) => s.nowPlaying);
  const automix = usePlayer((s) => s.automix);
  const eqEnabled = useEqualizer((s) => s.enabled);
  const eqPreset = useEqualizer((s) => s.preset);
  const eqPreamp = useEqualizer((s) => s.preampDb);
  const limiter = useEqualizer((s) => s.limiterEnabled);
  const [copied, setCopied] = useState(false);

  const stream = nowPlaying?.stream ?? null;
  const diag = getAudioOutputDiagnostics();
  const isLocal = stream?.sourceEngine === 'mornye-local' || stream?.mode === 'local';

  const sampleRateHz = stream?.sampleRateHz ?? null;
  const bitDepth = stream?.bitDepth ?? null;
  const channels = stream?.channels ?? 2;
  const bitrateKbps = stream?.bitrateKbps ?? null;
  const nyquistKhz = sampleRateHz ? +(sampleRateHz / 2000).toFixed(2) : null;
  const uncompressedKbps =
    sampleRateHz && bitDepth ? Math.round((sampleRateHz * bitDepth * channels) / 1000) : null;
  const dynamicRangeDb = bitDepth ? +(bitDepth * 6.02 + 1.76).toFixed(1) : null;

  const resamplingNote =
    sampleRateHz && diag.contextSampleRateHz
      ? sampleRateHz === diag.contextSampleRateHz
        ? `Bit-Matched (${formatKhz(diag.contextSampleRateHz)})`
        : `${formatKhz(sampleRateHz)} → ${formatKhz(diag.contextSampleRateHz)}`
      : diag.contextSampleRateHz
        ? formatKhz(diag.contextSampleRateHz)
        : 'Waiting for playback';

  const qualityTier = stream?.isHiRes
    ? 'Hi-Res Lossless'
    : stream?.isLossless
      ? 'CD Lossless'
      : stream
        ? 'Compressed Stream'
        : 'Idle';

  const copyReport = () => {
    if (!nowPlaying) return;
    const lines = [
      'BitChord | Audio Signal Report',
      `Track: ${nowPlaying.title} — ${nowPlaying.artist}`,
      `Engine: ${isLocal ? 'BitChord Offline Music (Local)' : 'BitChord Live Stream'}`,
      `Source Addon: ${stream?.sourceName ?? stream?.client ?? 'Unknown'}`,
      `Quality Tier: ${qualityTier}`,
      `Format / Codec: ${stream?.format ?? '—'} / ${stream?.codec ?? '—'}`,
      `Bit Depth: ${bitDepth ? `${bitDepth}-bit` : '—'}`,
      `Sample Rate: ${formatKhz(sampleRateHz)}`,
      `Bitrate: ${bitrateKbps ? `${Math.round(bitrateKbps)} kbps` : '—'}`,
      `Channels: ${channels === 1 ? 'Mono (1 ch)' : channels === 2 ? 'Stereo (2 ch)' : `${channels} ch`}`,
      `File / Stream Size: ${formatBytes(stream?.fileSize)}`,
      `DSP Pipeline: 32-bit Float Web Audio (${eqEnabled ? `10-Band EQ: ${eqPreset}` : 'EQ Bypassed'}, Preamp ${eqPreamp >= 0 ? '+' : ''}${eqPreamp} dB, Limiter ${limiter ? 'ON' : 'OFF'})`,
      `Output Clock: ${resamplingNote}`,
    ];
    void navigator.clipboard.writeText(lines.join('\n')).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    });
  };

  if (!nowPlaying) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
        <span className="grid size-12 place-items-center rounded-2xl border border-white/10 bg-white/[0.04] text-secondary">
          <Disc3 size={22} />
        </span>
        <p className="type-title-3-emphasized text-primary">No Active Audio Signal</p>
        <p className="type-callout text-secondary">
          Play a BitChord live stream or an Offline Music track to inspect codec, bit depth, sample rate, and DSP path.
        </p>
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-4 py-3">
      {/* Track & Dynamic Certification Badges */}
      <div className="card-glass rounded-xl p-3">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0 flex-1">
            <p className="truncate type-body-emphasized text-primary">{nowPlaying.title}</p>
            <p className="truncate type-callout text-secondary">{nowPlaying.artist || 'Unknown Artist'}</p>
          </div>
          <button
            type="button"
            onClick={copyReport}
            className="btn-glass h-7 shrink-0 px-2.5 text-[11px] text-secondary hover:text-primary"
            title="Copy Audio Signal Report"
          >
            {copied ? <Check size={12} className="text-primary" /> : <Copy size={12} />}
            <span>{copied ? 'Copied' : 'Copy'}</span>
          </button>
        </div>

        <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
          <AudioCertBadges input={badgeInputFromStream(stream)} />
          <span className="inline-flex items-center gap-1 rounded-[4px] border border-white/10 bg-white/[0.04] px-1.5 py-[2px] text-[10px] font-medium text-secondary">
            {isLocal ? <HardDrive size={10} className="text-primary" /> : <Radio size={10} className="text-[#ff385c]" />}
            <span>{isLocal ? 'Offline Music' : 'BitChord Engine'}</span>
          </span>
        </div>
      </div>

      {/* SOURCE */}
      <section className="mt-4">
        <h3 className="mb-1.5 flex items-center gap-1.5 type-subhead-emphasized tracking-[0.08em] text-tertiary uppercase">
          <Disc3 size={12} />
          <span>Source</span>
        </h3>
        <div className="rounded-xl border border-white/8 bg-white/[0.025] px-3 py-1">
          <Row label="Quality Tier" value={qualityTier} />
          <Row label="Addon / Provider" value={stream?.sourceName ?? stream?.client ?? '—'} />
          <Row label="Container / Format" value={(stream?.format ?? stream?.codec ?? '—').toUpperCase()} mono />
          <Row label="Codec" value={(stream?.codec ?? '—').toUpperCase()} mono />
          <Row label="Bit Depth" value={bitDepth ? `${bitDepth}-bit` : stream?.isLossless ? '16-bit' : 'Lossy (Float)'} mono />
          <Row label="Sample Rate" value={formatKhz(sampleRateHz)} mono />
          <Row label="Bitrate" value={bitrateKbps ? `${Math.round(bitrateKbps)} kbps` : '—'} mono />
          <Row label="Channels" value={channels === 1 ? '1.0 Mono' : channels === 2 ? '2.0 Stereo' : `${channels} ch`} mono />
          <Row label="File / Stream Size" value={formatBytes(stream?.fileSize)} mono />
        </div>
      </section>

      {/* SIGNAL */}
      <section className="mt-4">
        <h3 className="mb-1.5 flex items-center gap-1.5 type-subhead-emphasized tracking-[0.08em] text-tertiary uppercase">
          <Waves size={12} />
          <span>Signal Analysis</span>
        </h3>
        <div className="rounded-xl border border-white/8 bg-white/[0.025] px-3 py-1">
          <Row label="Uncompressed PCM" value={uncompressedKbps ? `${uncompressedKbps} kbps` : '—'} mono />
          <Row label="Frequency Band" value={nyquistKhz ? `0 – ${nyquistKhz} kHz` : '—'} mono />
          <Row label="Theoretical SNR" value={dynamicRangeDb ? `${dynamicRangeDb} dB` : '—'} mono />
          {stream?.filePath && <Row label="Local Path" value={stream.filePath} mono />}
        </div>
      </section>

      {/* DSP & OUTPUT */}
      <section className="mt-4 pb-2">
        <h3 className="mb-1.5 flex items-center gap-1.5 type-subhead-emphasized tracking-[0.08em] text-tertiary uppercase">
          <Cpu size={12} />
          <span>Unified DSP &amp; Output</span>
        </h3>
        <div className="rounded-xl border border-white/8 bg-white/[0.025] px-3 py-1">
          <Row label="Signal Bus" value="32-bit Float Unified DSP" />
          <Row label="10-Band EQ" value={eqEnabled ? eqPreset : 'Bypassed'} />
          <Row label="Preamp Gain" value={`${eqPreamp >= 0 ? '+' : ''}${eqPreamp.toFixed(1)} dB`} mono />
          <Row label="Anti-Clip Limiter" value={limiter ? 'Active (-1.0 dBFS)' : 'Off'} />
          <Row label="Automix Blend" value={automix ? 'Active (DJ Graph)' : 'Direct Bus'} />
          <Row label="Output Clock" value={resamplingNote} mono />
          <Row
            label="Output Latency"
            value={
              diag.outputLatencyMs !== null
                ? `${diag.outputLatencyMs} ms`
                : diag.baseLatencyMs !== null
                  ? `${diag.baseLatencyMs} ms (base)`
                  : '—'
            }
            mono
          />
        </div>
      </section>
    </div>
  );
}
