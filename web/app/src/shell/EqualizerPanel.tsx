import { BookmarkPlus, RotateCcw, ShieldCheck, SlidersHorizontal, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useT } from '@/i18n';
import {
  bassBoostDb,
  effectivePreampDb,
  EQ_FREQUENCIES,
  EQ_LABELS,
  EQ_MAX_DB,
  EQ_MIN_DB,
  EQ_PRESETS,
  getActiveDspChain,
  responseAtHz,
  trebleBoostDb,
  useEqualizer,
} from '@/playback/dsp/equalizer';
import { usePlayer } from '@/state/player';

const LOG_MIN = Math.log10(20);
const LOG_MAX = Math.log10(20000);
const SVG_W = 420;
const SVG_H = 156;
const PAD_Y = 18;

function freqToX(hz: number): number {
  return ((Math.log10(hz) - LOG_MIN) / (LOG_MAX - LOG_MIN)) * SVG_W;
}

function dbToY(db: number): number {
  const clamped = Math.max(EQ_MIN_DB, Math.min(EQ_MAX_DB, db));
  const norm = (EQ_MAX_DB - clamped) / (EQ_MAX_DB - EQ_MIN_DB);
  return PAD_Y + norm * (SVG_H - PAD_Y * 2);
}

function yToDb(y: number): number {
  const norm = Math.max(0, Math.min(1, (y - PAD_Y) / (SVG_H - PAD_Y * 2)));
  return EQ_MAX_DB - norm * (EQ_MAX_DB - EQ_MIN_DB);
}

function snapHalfDb(val: number): number {
  const clamped = Math.max(EQ_MIN_DB, Math.min(EQ_MAX_DB, val));
  return Math.round(clamped * 2) / 2;
}

function nearestBandForX(svgX: number): number {
  let bestIdx = 0;
  let bestDist = Infinity;
  for (let i = 0; i < EQ_FREQUENCIES.length; i++) {
    const dist = Math.abs(freqToX(EQ_FREQUENCIES[i]!) - svgX);
    if (dist < bestDist) {
      bestDist = dist;
      bestIdx = i;
    }
  }
  return bestIdx;
}

/**
 * Interactive real-time SVG Frequency Response Diagram:
 * - Drag any of the 10 band control points directly on the curve in real time
 * - Scrub/draw freehand horizontally across the diagram to sculpt multiple bands smoothly
 * - Double-click any node to reset that band to 0 dB
 * - Playback-only live spectrum analyzer underneath (0% idle CPU)
 */
function InteractiveEqCurve({
  gains,
  enabled,
  bassBoost,
  trebleBoost,
  onBandChange,
}: {
  gains: number[];
  enabled: boolean;
  bassBoost: number;
  trebleBoost: number;
  onBandChange: (bandIdx: number, nextDb: number) => void;
}) {
  const t = useT();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const isPlaying = usePlayer((s) => s.status === 'playing');
  const [activeBand, setActiveBand] = useState<number | null>(null);

  const { linePath, areaPath, dots } = useMemo(() => {
    const pts: string[] = [];
    const steps = 128;
    for (let i = 0; i <= steps; i++) {
      const frac = i / steps;
      const hz = 10 ** (LOG_MIN + frac * (LOG_MAX - LOG_MIN));
      const x = frac * SVG_W;
      const y = dbToY(responseAtHz(hz, gains, enabled, bassBoost, trebleBoost));
      pts.push(`${x.toFixed(1)},${y.toFixed(1)}`);
    }
    const line = `M ${pts.join(' L ')}`;
    const zeroY = dbToY(0).toFixed(1);
    const area = `${line} L ${SVG_W},${zeroY} L 0,${zeroY} Z`;
    const controlDots = EQ_FREQUENCIES.map((hz, idx) => ({
      idx,
      hz,
      label: EQ_LABELS[idx]!,
      db: gains[idx] ?? 0,
      x: freqToX(hz),
      y: dbToY(enabled ? (gains[idx] ?? 0) : 0),
    }));
    return { linePath: line, areaPath: area, dots: controlDots };
  }, [gains, enabled, bassBoost, trebleBoost]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx2d = canvas.getContext('2d');
    if (!ctx2d) return;

    if (!isPlaying) {
      ctx2d.clearRect(0, 0, canvas.width, canvas.height);
      return;
    }

    let raf = 0;
    let data: Uint8Array<ArrayBuffer> | null = null;
    const draw = () => {
      const chain = getActiveDspChain();
      const w = canvas.width;
      const h = canvas.height;
      ctx2d.clearRect(0, 0, w, h);
      if (chain) {
        const bins = chain.analyser.frequencyBinCount;
        if (!data || data.length !== bins) data = new Uint8Array(new ArrayBuffer(bins));
        chain.analyser.getByteFrequencyData(data);
        const bars = 48;
        const step = Math.max(1, Math.floor(bins / bars));
        const barW = w / bars;
        ctx2d.fillStyle = enabled ? 'rgba(255, 56, 92, 0.16)' : 'rgba(255, 255, 255, 0.05)';
        for (let i = 0; i < bars; i++) {
          const val = (data[i * step] ?? 0) / 255;
          const barH = val * (h * 0.74);
          ctx2d.fillRect(i * barW + 1, h - barH, Math.max(1, barW - 2), barH);
        }
      }
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [enabled, isPlaying]);

  const toSvgCoords = (clientX: number, clientY: number) => {
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return null;
    return {
      x: ((clientX - rect.left) / rect.width) * SVG_W,
      y: ((clientY - rect.top) / rect.height) * SVG_H,
    };
  };

  const startCurveDrag = (lockedBand: number | null) => (e: React.PointerEvent<SVGElement>) => {
    if (!enabled) return;
    e.preventDefault();
    e.stopPropagation();
    const svg = svgRef.current;
    if (!svg) return;
    svg.setPointerCapture(e.pointerId);

    const applyAt = (clientX: number, clientY: number) => {
      const pt = toSvgCoords(clientX, clientY);
      if (!pt) return;
      const bandIdx = lockedBand ?? nearestBandForX(pt.x);
      setActiveBand(bandIdx);
      onBandChange(bandIdx, snapHalfDb(yToDb(pt.y)));
    };

    applyAt(e.clientX, e.clientY);

    const onMove = (ev: PointerEvent) => applyAt(ev.clientX, ev.clientY);
    const onUp = (ev: PointerEvent) => {
      setActiveBand(null);
      if (svg.hasPointerCapture(ev.pointerId)) {
        try {
          svg.releasePointerCapture(ev.pointerId);
        } catch {
          // Ignore
        }
      }
      svg.removeEventListener('pointermove', onMove);
      svg.removeEventListener('pointerup', onUp);
      svg.removeEventListener('pointercancel', onUp);
    };
    svg.addEventListener('pointermove', onMove);
    svg.addEventListener('pointerup', onUp);
    svg.addEventListener('pointercancel', onUp);
  };

  const activeInfo = activeBand !== null ? dots[activeBand] : null;

  return (
    <div className="card-glass relative overflow-hidden rounded-2xl">
      <canvas ref={canvasRef} width={SVG_W} height={SVG_H} className="pointer-events-none absolute inset-0 size-full" aria-hidden="true" />
      <svg
        ref={svgRef}
        viewBox={`0 0 ${SVG_W} ${SVG_H}`}
        onPointerDown={startCurveDrag(null)}
        className={`relative block h-40 w-full touch-none select-none ${enabled ? 'cursor-crosshair' : 'cursor-not-allowed opacity-60'}`}
        role="img"
        aria-label="Interactive 10-Band Studio EQ Curve"
      >
        <defs>
          <linearGradient id="bcEqAreaGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={enabled ? '#ff385c' : '#ffffff'} stopOpacity={enabled ? 0.3 : 0.06} />
            <stop offset="100%" stopColor={enabled ? '#22d3ee' : '#ffffff'} stopOpacity={0.02} />
          </linearGradient>
          <linearGradient id="bcEqStrokeGrad" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor="#ff385c" />
            <stop offset="55%" stopColor="#f4f4f6" />
            <stop offset="100%" stopColor="#22d3ee" />
          </linearGradient>
        </defs>

        {[12, 6, 0, -6, -12].map((db) => (
          <line
            key={db}
            x1={0}
            x2={SVG_W}
            y1={dbToY(db)}
            y2={dbToY(db)}
            stroke={db === 0 ? 'rgba(255,255,255,0.24)' : 'rgba(255,255,255,0.07)'}
            strokeDasharray={db === 0 ? undefined : '2 3'}
            strokeWidth={1}
          />
        ))}
        {EQ_FREQUENCIES.map((hz) => (
          <line
            key={hz}
            x1={freqToX(hz)}
            x2={freqToX(hz)}
            y1={0}
            y2={SVG_H}
            stroke="rgba(255,255,255,0.045)"
            strokeWidth={1}
          />
        ))}

        <text x={8} y={dbToY(12) + 3} fill="rgba(255,255,255,0.4)" fontSize="8.5" fontFamily="monospace">+12</text>
        <text x={8} y={dbToY(0) - 3} fill="rgba(255,255,255,0.5)" fontSize="8.5" fontFamily="monospace">0 dB</text>
        <text x={8} y={dbToY(-12) - 2} fill="rgba(255,255,255,0.4)" fontSize="8.5" fontFamily="monospace">-12</text>

        <path d={areaPath} fill="url(#bcEqAreaGrad)" />
        <path
          d={linePath}
          fill="none"
          stroke={enabled ? 'url(#bcEqStrokeGrad)' : 'rgba(255,255,255,0.35)'}
          strokeWidth={2.4}
          strokeLinecap="round"
        />

        {/* Interactive draggable band handles directly on the curve */}
        {dots.map((pt) => {
          const isHot = activeBand === pt.idx;
          return (
            <g
              key={pt.idx}
              onPointerDown={startCurveDrag(pt.idx)}
              onDoubleClick={(e) => {
                e.stopPropagation();
                if (enabled) onBandChange(pt.idx, 0);
              }}
              className={enabled ? 'cursor-grab active:cursor-grabbing' : ''}
            >
              {/* Generous invisible hit circle for smooth touch/mouse grabbing */}
              <circle cx={pt.x} cy={pt.y} r={13} fill="transparent" />
              {isHot && (
                <circle
                  cx={pt.x}
                  cy={pt.y}
                  r={10}
                  fill="rgba(255, 56, 92, 0.28)"
                  stroke="rgba(255, 255, 255, 0.55)"
                  strokeWidth={1}
                />
              )}
              <circle
                cx={pt.x}
                cy={pt.y}
                r={isHot ? 5.2 : 4}
                fill={enabled ? (isHot ? '#ffffff' : '#ff385c') : '#6b7280'}
                stroke={isHot ? '#ff385c' : 'rgba(255,255,255,0.85)'}
                strokeWidth={1.5}
              />
            </g>
          );
        })}
      </svg>

      {/* Live Studio EQ HUD readout badge during drag */}
      {activeInfo && (
        <div className="liquid-glass-popover pointer-events-none absolute top-2.5 right-3 rounded-full px-2.5 py-1 font-mono text-[11px] font-semibold text-white">
          {activeInfo.label} Hz · {activeInfo.db >= 0 ? `+${activeInfo.db.toFixed(1)}` : activeInfo.db.toFixed(1)} dB
        </div>
      )}
      <p className="border-t border-white/8 px-3 py-1.5 text-center text-[10.5px] text-secondary">
        {t('eqDiagramHint')}
      </p>
    </div>
  );
}

/** Studio rotary tone knob (vertical drag, wheel, double-click reset). */
function RotaryToneKnob({
  label,
  sublabel,
  value,
  accent,
  enabled,
  onChange,
}: {
  label: string;
  sublabel: string;
  value: number;
  accent: string;
  enabled: boolean;
  onChange: (next: number) => void;
}) {
  const startDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!enabled) return;
    e.preventDefault();
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    const startY = e.clientY;
    const startVal = value;

    const onMove = (ev: PointerEvent) => {
      const delta = (startY - ev.clientY) * 0.75;
      onChange(Math.max(0, Math.min(100, Math.round(startVal + delta))));
    };
    const onUp = (ev: PointerEvent) => {
      if (el.hasPointerCapture(ev.pointerId)) {
        try {
          el.releasePointerCapture(ev.pointerId);
        } catch {
          // Ignore
        }
      }
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerup', onUp);
      el.removeEventListener('pointercancel', onUp);
    };
    el.addEventListener('pointermove', onMove);
    el.addEventListener('pointerup', onUp);
    el.addEventListener('pointercancel', onUp);
  };

  // 270-degree sweep from -135deg to +135deg
  const radius = 26;
  const cx = 34;
  const cy = 34;
  const circumference = 2 * Math.PI * radius;
  const arcLen = circumference * 0.75;
  const filledLen = arcLen * (value / 100);
  const angleDeg = -135 + (value / 100) * 270;

  return (
    <div
      role="slider"
      tabIndex={enabled ? 0 : -1}
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={value}
      onPointerDown={startDrag}
      onDoubleClick={() => enabled && onChange(0)}
      onWheel={(e) => {
        if (!enabled) return;
        e.preventDefault();
        onChange(Math.max(0, Math.min(100, value + (e.deltaY < 0 ? 5 : -5))));
      }}
      onKeyDown={(e) => {
        if (!enabled) return;
        if (e.key === 'ArrowUp' || e.key === 'ArrowRight') {
          e.preventDefault();
          onChange(Math.min(100, value + 5));
        } else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') {
          e.preventDefault();
          onChange(Math.max(0, value - 5));
        } else if (e.key === '0' || e.key === 'Home') {
          e.preventDefault();
          onChange(0);
        }
      }}
      title={`${label}: ${value}% (drag up/down or double-click to reset)`}
      className={`card-glass flex flex-col items-center gap-1 rounded-2xl px-2 py-3 select-none touch-none ${
        enabled ? 'cursor-ns-resize hover:border-white/24' : 'cursor-not-allowed opacity-50'
      }`}
    >
      <div className="relative size-[68px]">
        <svg viewBox="0 0 68 68" className="size-full">
          {/* Background 270° track */}
          <circle
            cx={cx}
            cy={cy}
            r={radius}
            fill="none"
            stroke="rgba(255,255,255,0.1)"
            strokeWidth={4.5}
            strokeLinecap="round"
            strokeDasharray={`${arcLen} ${circumference}`}
            transform={`rotate(135 ${cx} ${cy})`}
          />
          {/* Glowing active value arc */}
          <circle
            cx={cx}
            cy={cy}
            r={radius}
            fill="none"
            stroke={enabled ? accent : 'rgba(255,255,255,0.28)'}
            strokeWidth={4.5}
            strokeLinecap="round"
            strokeDasharray={`${filledLen} ${circumference}`}
            transform={`rotate(135 ${cx} ${cy})`}
          />
          {/* Inner brushed glass dial */}
          <circle
            cx={cx}
            cy={cy}
            r={18}
            fill="rgba(255,255,255,0.06)"
            stroke="rgba(255,255,255,0.18)"
            strokeWidth={1}
          />
          {/* Rotating indicator tick */}
          <g transform={`rotate(${angleDeg} ${cx} ${cy})`}>
            <line
              x1={cx}
              y1={cy - 6}
              x2={cx}
              y2={cy - 15}
              stroke={enabled ? '#ffffff' : 'rgba(255,255,255,0.4)'}
              strokeWidth={2.2}
              strokeLinecap="round"
            />
          </g>
        </svg>
      </div>
      <span className="text-[12px] font-semibold text-primary">{label}</span>
      <span className="font-mono text-[10.5px] tabular-nums text-secondary">
        {value}% · {sublabel}
      </span>
    </div>
  );
}

/** Custom 60fps PointerEvent vertical studio fader. */
function BandFader({
  freq,
  label,
  db,
  enabled,
  onChange,
}: {
  freq: number;
  label: string;
  db: number;
  enabled: boolean;
  onChange: (nextDb: number) => void;
}) {
  const trackRef = useRef<HTMLDivElement>(null);

  const updateFromClientY = useCallback(
    (clientY: number) => {
      const rect = trackRef.current?.getBoundingClientRect();
      if (!rect || rect.height <= 0) return;
      const ratio = 1 - Math.max(0, Math.min(1, (clientY - rect.top) / rect.height));
      onChange(snapHalfDb(EQ_MIN_DB + ratio * (EQ_MAX_DB - EQ_MIN_DB)));
    },
    [onChange],
  );

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!enabled) return;
    e.preventDefault();
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    updateFromClientY(e.clientY);

    const onMove = (ev: PointerEvent) => updateFromClientY(ev.clientY);
    const onUp = (ev: PointerEvent) => {
      if (el.hasPointerCapture(ev.pointerId)) {
        try {
          el.releasePointerCapture(ev.pointerId);
        } catch {
          // Ignore
        }
      }
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerup', onUp);
      el.removeEventListener('pointercancel', onUp);
    };
    el.addEventListener('pointermove', onMove);
    el.addEventListener('pointerup', onUp);
    el.addEventListener('pointercancel', onUp);
  };

  const norm = (db - EQ_MIN_DB) / (EQ_MAX_DB - EQ_MIN_DB);
  const thumbBottomPct = norm * 100;
  const fillBottomPct = Math.min(50, thumbBottomPct);
  const fillHeightPct = Math.abs(thumbBottomPct - 50);

  return (
    <div className="flex flex-col items-center gap-1.5 select-none">
      <span
        className={`font-mono text-[10px] tabular-nums transition-colors ${
          Math.abs(db) >= 0.5 && enabled ? 'font-semibold text-primary' : 'text-tertiary'
        }`}
      >
        {db > 0 ? `+${db.toFixed(0)}` : db.toFixed(0)}
      </span>

      <div
        ref={trackRef}
        role="slider"
        tabIndex={enabled ? 0 : -1}
        aria-label={`${freq} Hz gain`}
        aria-valuemin={EQ_MIN_DB}
        aria-valuemax={EQ_MAX_DB}
        aria-valuenow={db}
        aria-disabled={!enabled}
        title={`${label} Hz: ${db > 0 ? '+' : ''}${db.toFixed(1)} dB (double-click to reset)`}
        onPointerDown={onPointerDown}
        onDoubleClick={() => enabled && onChange(0)}
        onWheel={(e) => {
          if (!enabled) return;
          e.preventDefault();
          onChange(snapHalfDb(db + (e.deltaY < 0 ? 0.5 : -0.5)));
        }}
        onKeyDown={(e) => {
          if (!enabled) return;
          if (e.key === 'ArrowUp' || e.key === 'ArrowRight') {
            e.preventDefault();
            onChange(snapHalfDb(db + 0.5));
          } else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') {
            e.preventDefault();
            onChange(snapHalfDb(db - 0.5));
          } else if (e.key === '0' || e.key === 'Home') {
            e.preventDefault();
            onChange(0);
          }
        }}
        className={`group/fader relative flex h-28 w-full touch-none items-center justify-center ${
          enabled ? 'cursor-ns-resize' : 'cursor-not-allowed'
        }`}
      >
        <div className="relative h-full w-[5px] overflow-hidden rounded-[999px] bg-white/[0.10]">
          <div className="absolute inset-x-0 top-1/2 h-px bg-white/30" aria-hidden="true" />
          <div
            className="absolute inset-x-0 rounded-[999px]"
            style={{
              bottom: `${fillBottomPct}%`,
              height: `${fillHeightPct}%`,
              background:
                db >= 0
                  ? 'linear-gradient(to top, rgba(255,56,92,0.75), #ff5c7a)'
                  : 'linear-gradient(to bottom, rgba(34,211,238,0.65), rgba(34,211,238,0.22))',
            }}
          />
        </div>

        <div
          className="pointer-events-none absolute left-1/2 h-2.5 w-5 -translate-x-1/2 translate-y-1/2 rounded-[4px] border border-black/45 bg-[#f4f4f6] shadow-[0_2px_7px_rgba(0,0,0,0.55)] transition-transform duration-75 group-hover/fader:scale-110"
          style={{ bottom: `${thumbBottomPct}%` }}
        >
          <span className="absolute inset-x-1 top-1/2 h-px -translate-y-1/2 bg-black/30" aria-hidden="true" />
        </div>
      </div>

      <span className="font-mono text-[10px] font-semibold text-secondary">{label}</span>
    </div>
  );
}

/** Custom horizontal Preamp Gain slider. */
function PreampSlider({
  value,
  enabled,
  onChange,
}: {
  value: number;
  enabled: boolean;
  onChange: (nextDb: number) => void;
}) {
  const trackRef = useRef<HTMLDivElement>(null);

  const updateFromClientX = useCallback(
    (clientX: number) => {
      const rect = trackRef.current?.getBoundingClientRect();
      if (!rect || rect.width <= 0) return;
      const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
      onChange(snapHalfDb(EQ_MIN_DB + ratio * (EQ_MAX_DB - EQ_MIN_DB)));
    },
    [onChange],
  );

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!enabled) return;
    e.preventDefault();
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    updateFromClientX(e.clientX);
    const onMove = (ev: PointerEvent) => updateFromClientX(ev.clientX);
    const onUp = (ev: PointerEvent) => {
      if (el.hasPointerCapture(ev.pointerId)) {
        try {
          el.releasePointerCapture(ev.pointerId);
        } catch {
          // Ignore
        }
      }
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerup', onUp);
      el.removeEventListener('pointercancel', onUp);
    };
    el.addEventListener('pointermove', onMove);
    el.addEventListener('pointerup', onUp);
    el.addEventListener('pointercancel', onUp);
  };

  const pct = ((value - EQ_MIN_DB) / (EQ_MAX_DB - EQ_MIN_DB)) * 100;
  const fillLeft = Math.min(50, pct);
  const fillWidth = Math.abs(pct - 50);

  return (
    <div
      ref={trackRef}
      role="slider"
      tabIndex={enabled ? 0 : -1}
      aria-label="Preamp Gain"
      aria-valuemin={EQ_MIN_DB}
      aria-valuemax={EQ_MAX_DB}
      aria-valuenow={value}
      onPointerDown={onPointerDown}
      onDoubleClick={() => enabled && onChange(0)}
      className={`group/preamp relative flex h-6 w-full touch-none items-center ${
        enabled ? 'cursor-ew-resize' : 'cursor-not-allowed opacity-45'
      }`}
    >
      <div className="relative h-1.5 w-full overflow-hidden rounded-[999px] bg-white/[0.11]">
        <div className="absolute inset-y-0 left-1/2 w-px bg-white/32" aria-hidden="true" />
        <div
          className="absolute inset-y-0 rounded-[999px] bg-[#ff385c]"
          style={{ left: `${fillLeft}%`, width: `${fillWidth}%` }}
        />
      </div>
      <div
        className="pointer-events-none absolute top-1/2 h-4 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-[4px] border border-black/40 bg-[#f4f4f6] shadow-[0_2px_6px_rgba(0,0,0,0.55)] transition-transform duration-75 group-hover/preamp:scale-110"
        style={{ left: `${pct}%` }}
      />
    </div>
  );
}

function StudioSwitch({
  checked,
  label,
  onChange,
}: {
  checked: boolean;
  label: string;
  onChange: (next: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-label={label}
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className={`relative h-[22px] w-[38px] shrink-0 rounded-[999px] transition-colors duration-150 ${
        checked ? 'bg-[#ff385c]' : 'bg-white/18'
      }`}
    >
      <span
        className={`block size-[16px] rounded-full bg-white shadow-sm transition-transform duration-150 ${
          checked ? 'translate-x-[19px]' : 'translate-x-[3px]'
        }`}
      />
    </button>
  );
}

/**
 * Real-Time Studio Equalizer:
 * - Interactive draggable frequency response curve diagram (real-time DSP)
 * - Rotary Tone Knobs: Bass Boost (85Hz), Treble (10kHz), StereoX (M/S width)
 * - 10-Band Vertical Studio Faders synchronized 1:1 with diagram
 * - 16 Presets + Custom Preset Save/Delete + Preamp & Anti-Clipping Limiter
 */
export function EqualizerPanel({ expanded = false }: { expanded?: boolean }) {
  const t = useT();
  const enabled = useEqualizer((s) => s.enabled);
  const preset = useEqualizer((s) => s.preset);
  const gains = useEqualizer((s) => s.gains);
  const preampDb = useEqualizer((s) => s.preampDb);
  const bassBoost = useEqualizer((s) => s.bassBoost);
  const trebleBoost = useEqualizer((s) => s.trebleBoost);
  const stereoExpand = useEqualizer((s) => s.stereoExpand);
  const limiterEnabled = useEqualizer((s) => s.limiterEnabled);
  const autoHeadroom = useEqualizer((s) => s.autoHeadroom);
  const customPresets = useEqualizer((s) => s.customPresets);

  const {
    setEnabled,
    setBandGain,
    setPreampDb,
    setBassBoost,
    setTrebleBoost,
    setStereoExpand,
    setLimiterEnabled,
    setAutoHeadroom,
    applyPreset,
    saveCustomPreset,
    deleteCustomPreset,
    reset,
  } = useEqualizer.getState();

  const [savingPreset, setSavingPreset] = useState(false);
  const [presetName, setPresetName] = useState('');

  const effPreamp = effectivePreampDb({ enabled, gains, preampDb, autoHeadroom, bassBoost, trebleBoost });
  const allPresets = useMemo(() => [...EQ_PRESETS, ...customPresets], [customPresets]);

  const handleSavePreset = (e: React.FormEvent) => {
    e.preventDefault();
    if (!presetName.trim()) return;
    saveCustomPreset(presetName.trim());
    setPresetName('');
    setSavingPreset(false);
  };

  return (
    <div className={`flex min-h-0 flex-1 flex-col overflow-y-auto ${expanded ? 'gap-5' : 'gap-4 px-4 py-3'}`}>
      {/* Header */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <span className="grid size-8 place-items-center rounded-[10px] border border-white/16 bg-white/[0.08] text-key">
            <SlidersHorizontal size={15} />
          </span>
          <div className="min-w-0">
            <p className="type-body-emphasized text-primary">{t('studioEq')}</p>
            <p className="type-caption-2 text-secondary">
              {enabled ? `${preset} · 32-bit Float DSP` : t('eqBypassed')}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setSavingPreset((v) => !v)}
            className="inline-flex h-8 items-center gap-1.5 rounded-[9px] border border-white/14 bg-white/[0.06] px-2.5 text-[11.5px] font-medium text-primary transition-colors hover:border-white/24 hover:bg-white/[0.12] active:scale-95"
            title={t('savePreset')}
          >
            <BookmarkPlus size={13} />
            <span className="max-sm:hidden">{t('savePreset')}</span>
          </button>
          <button
            type="button"
            onClick={reset}
            className="inline-flex h-8 items-center gap-1.5 rounded-[9px] border border-white/12 bg-white/[0.05] px-2.5 text-[11.5px] font-medium text-secondary transition-colors hover:border-white/22 hover:bg-white/[0.1] hover:text-primary active:scale-95"
            title="Reset EQ to Flat"
          >
            <RotateCcw size={12} />
            <span>{t('reset')}</span>
          </button>
          <StudioSwitch checked={enabled} label="Toggle Equalizer" onChange={setEnabled} />
        </div>
      </div>

      {/* Inline Save Custom Preset Drawer */}
      {savingPreset && (
        <form onSubmit={handleSavePreset} className="card-glass flex items-center gap-2 rounded-xl p-2.5">
          <input
            type="text"
            autoFocus
            value={presetName}
            onChange={(e) => setPresetName(e.target.value)}
            placeholder={t('presetNamePlaceholder')}
            className="min-w-0 flex-1 rounded-lg border border-white/14 bg-white/[0.06] px-3 py-1.5 text-[12.5px] text-primary placeholder:text-tertiary focus:border-key"
          />
          <button type="submit" disabled={!presetName.trim()} className="btn-primary h-8 px-3.5 text-[12px] disabled:opacity-45">
            {t('save')}
          </button>
        </form>
      )}

      {/* Interactive Real-Time Draggable Curve Diagram */}
      <InteractiveEqCurve
        gains={gains}
        enabled={enabled}
        bassBoost={bassBoost}
        trebleBoost={trebleBoost}
        onBandChange={setBandGain}
      />

      {/* Rotary Tone Controls: Bass Boost, Treble, StereoX */}
      <div className="grid grid-cols-3 gap-2.5">
        <RotaryToneKnob
          label={t('bassBoost')}
          sublabel={`+${bassBoostDb(bassBoost).toFixed(1)} dB`}
          value={bassBoost}
          accent="#ff385c"
          enabled={enabled}
          onChange={setBassBoost}
        />
        <RotaryToneKnob
          label={t('trebleBoost')}
          sublabel={`+${trebleBoostDb(trebleBoost).toFixed(1)} dB`}
          value={trebleBoost}
          accent="#22d3ee"
          enabled={enabled}
          onChange={setTrebleBoost}
        />
        <RotaryToneKnob
          label={t('stereoExpand')}
          sublabel={`${(1 + (stereoExpand / 100) * 0.65).toFixed(2)}×`}
          value={stereoExpand}
          accent="#a855f7"
          enabled={enabled}
          onChange={setStereoExpand}
        />
      </div>

      {/* 10-Band Vertical Studio Faders (Liquid Glass Rack) */}
      <div
        className={`card-glass rounded-2xl px-2.5 py-3.5 transition-opacity duration-200 ${
          enabled ? 'opacity-100' : 'opacity-45'
        }`}
      >
        <div className="grid grid-cols-10 gap-1">
          {EQ_FREQUENCIES.map((freq, idx) => (
            <BandFader
              key={freq}
              freq={freq}
              label={EQ_LABELS[idx]!}
              db={gains[idx] ?? 0}
              enabled={enabled}
              onChange={(val) => setBandGain(idx, val)}
            />
          ))}
        </div>
      </div>

      {/* Studio & Custom Presets Grid */}
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between px-0.5">
          <span className="text-[11px] font-semibold tracking-[0.06em] text-tertiary uppercase">{t('presets')}</span>
          {preset === 'Custom' && (
            <span className="rounded-[6px] border border-[#ff385c]/35 bg-[#ff385c]/14 px-2 py-0.5 text-[10.5px] font-semibold text-[#ff6b85]">
              {t('customCurve')}
            </span>
          )}
        </div>
        <div className={`grid gap-1.5 ${expanded ? 'grid-cols-4 max-md:grid-cols-3 max-sm:grid-cols-2' : 'grid-cols-2'}`}>
          {allPresets.map((p) => {
            const active = preset === p.name && enabled;
            return (
              <div
                key={p.name}
                className={`group flex items-center justify-between gap-1 rounded-[10px] border transition-all duration-150 ${
                  active
                    ? 'border-[#ff385c]/55 bg-[#ff385c]/18 text-primary shadow-[inset_0_1px_0_rgba(255,255,255,0.16)]'
                    : 'border-white/10 bg-white/[0.045] text-secondary hover:border-white/20 hover:bg-white/[0.085] hover:text-primary'
                }`}
              >
                <button
                  type="button"
                  onClick={() => applyPreset(p.name)}
                  title={p.description}
                  className="flex min-w-0 flex-1 items-center justify-between gap-1.5 px-3 py-2 text-left text-[12px] font-medium active:scale-[0.98]"
                >
                  <span className="truncate">{p.name}</span>
                  <span
                    className={`size-1.5 shrink-0 rounded-full transition-colors ${
                      active ? 'bg-[#ff385c] shadow-[0_0_6px_#ff385c]' : 'bg-white/18'
                    }`}
                    aria-hidden="true"
                  />
                </button>
                {p.custom && (
                  <button
                    type="button"
                    onClick={() => deleteCustomPreset(p.name)}
                    aria-label={`Delete preset ${p.name}`}
                    className="mr-1.5 grid size-6 shrink-0 place-items-center rounded-md text-tertiary opacity-70 hover:bg-white/10 hover:text-red hover:opacity-100"
                  >
                    <Trash2 size={12} />
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Preamp & Dynamics Rack */}
      <div className="card-glass flex flex-col gap-3 rounded-2xl p-3.5">
        <div className="flex flex-col gap-1">
          <div className="flex items-center justify-between">
            <span className="type-callout-medium text-primary">{t('preampGain')}</span>
            <span className="font-mono text-[11.5px] tabular-nums text-secondary">
              {preampDb >= 0 ? '+' : ''}
              {preampDb.toFixed(1)} dB
              {autoHeadroom && effPreamp !== preampDb && (
                <span className="ml-1.5 text-primary">(eff {effPreamp.toFixed(1)} dB)</span>
              )}
            </span>
          </div>
          <PreampSlider value={preampDb} enabled={enabled} onChange={setPreampDb} />
        </div>

        <div className="flex items-center justify-between border-t border-white/[0.08] pt-3">
          <div className="flex items-center gap-2.5">
            <ShieldCheck size={15} className={limiterEnabled ? 'text-key' : 'text-tertiary'} />
            <div>
              <p className="type-callout-medium text-primary">{t('limiter')}</p>
              <p className="type-caption-2 text-tertiary">{t('limiterDesc')}</p>
            </div>
          </div>
          <StudioSwitch checked={limiterEnabled} label={t('limiter')} onChange={setLimiterEnabled} />
        </div>

        <div className="flex items-center justify-between border-t border-white/[0.08] pt-3">
          <div>
            <p className="type-callout-medium text-primary">{t('autoHeadroom')}</p>
            <p className="type-caption-2 text-tertiary">{t('autoHeadroomDesc')}</p>
          </div>
          <StudioSwitch checked={autoHeadroom} label={t('autoHeadroom')} onChange={setAutoHeadroom} />
        </div>
      </div>
    </div>
  );
}
