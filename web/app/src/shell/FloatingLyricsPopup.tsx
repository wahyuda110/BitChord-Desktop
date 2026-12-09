import {
  GripHorizontal,
  Minimize2,
  Maximize2,
  PanelRight,
  Pause,
  Pin,
  PinOff,
  Play,
  SkipForward,
  Sparkles,
  X,
} from 'lucide-react';
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { sizedArtwork } from '@/lib/artwork';
import { desktopWindowAction, isDesktopApp, onDesktopWindowState } from '@/lib/platform';
import { usePlayer } from '@/state/player';
import { useUi } from '@/state/ui';

const LyricsPanel = lazy(() => import('./LyricsPanel').then((m) => ({ default: m.LyricsPanel })));

type GlassMode = 'frosted' | 'clear' | 'solid';

interface FloatingLayout {
  x: number;
  y: number;
  width: number;
  height: number;
  glass: GlassMode;
  compact: boolean;
}

const STORAGE_KEY = 'morbit:floating-lyrics';
const MIN_W = 280;
const MAX_W = 720;
const MIN_H = 190;
const MAX_H = 780;
const COMPACT_H = 220;

function clampLayout(layout: FloatingLayout): FloatingLayout {
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
  const width = Math.round(Math.max(MIN_W, Math.min(MAX_W, Math.min(vw - 16, layout.width))));
  const height = Math.round(Math.max(MIN_H, Math.min(MAX_H, Math.min(vh - 16, layout.height))));
  // Allow dragging freely anywhere across the viewport while keeping at least 64px reachable.
  const minVisible = 64;
  const x = Math.round(Math.max(minVisible - width, Math.min(vw - minVisible, layout.x)));
  const y = Math.round(Math.max(4, Math.min(vh - 48, layout.y)));
  return { ...layout, x, y, width, height };
}

function loadLayout(): FloatingLayout {
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
  const fallback: FloatingLayout = {
    x: Math.max(16, vw - 424),
    y: Math.max(54, vh - 580),
    width: 396,
    height: 470,
    glass: 'frosted',
    compact: false,
  };
  if (typeof localStorage === 'undefined') return fallback;
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') as Partial<FloatingLayout>;
    return clampLayout({
      x: typeof raw.x === 'number' ? raw.x : fallback.x,
      y: typeof raw.y === 'number' ? raw.y : fallback.y,
      width: typeof raw.width === 'number' ? raw.width : fallback.width,
      height: typeof raw.height === 'number' ? raw.height : fallback.height,
      glass: raw.glass === 'clear' || raw.glass === 'solid' ? raw.glass : 'frosted',
      compact: Boolean(raw.compact),
    });
  } catch {
    return fallback;
  }
}

function saveLayout(layout: FloatingLayout): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(layout));
  } catch {
    // Ignore storage quota
  }
}

const GLASS_CLASS: Record<GlassMode, string> = {
  frosted:
    'bg-[linear-gradient(160deg,rgba(46,40,52,0.58)_0%,rgba(20,18,26,0.64)_100%)] border-white/20 shadow-[0_24px_64px_rgba(0,0,0,0.48),inset_0_1px_0_rgba(255,255,255,0.25)] [backdrop-filter:saturate(210%)_blur(30px)]',
  clear:
    'bg-[linear-gradient(160deg,rgba(255,255,255,0.14)_0%,rgba(24,20,28,0.34)_100%)] border-white/22 shadow-[0_18px_48px_rgba(0,0,0,0.36),inset_0_1px_0_rgba(255,255,255,0.28)] [backdrop-filter:saturate(185%)_blur(18px)]',
  solid: 'bg-[#171419f0] border-white/14',
};

const NEXT_GLASS: Record<GlassMode, GlassMode> = {
  frosted: 'clear',
  clear: 'solid',
  solid: 'frosted',
};

/**
 * 120fps GPU-smooth draggable & resizable Floating Lyrics Pop-up.
 * Drag freely anywhere across the screen from the header OR the pop-up surface without lag.
 */
export function FloatingLyricsPopup() {
  const floating = useUi((s) => s.floatingLyrics);
  const fullScreen = useUi((s) => s.fullScreen);
  const setFloatingLyrics = useUi((s) => s.setFloatingLyrics);
  const dockLyrics = useUi((s) => s.dockLyrics);

  const nowPlaying = usePlayer((s) => s.nowPlaying);
  const playing = usePlayer((s) => s.status === 'playing' || s.status === 'buffering');
  const { togglePlay, next } = usePlayer.getState();

  const [layout, setLayout] = useState<FloatingLayout>(() => loadLayout());
  const [dragging, setDragging] = useState(false);
  const [alwaysOnTop, setAlwaysOnTop] = useState(false);
  const sectionRef = useRef<HTMLElement>(null);
  const layoutRef = useRef(layout);
  layoutRef.current = layout;

  const desktop = isDesktopApp();

  useEffect(() => {
    if (!desktop) return;
    void desktopWindowAction('get-state').then((st) => {
      if (st) setAlwaysOnTop(st.alwaysOnTop);
    });
    return onDesktopWindowState((st) => setAlwaysOnTop(st.alwaysOnTop));
  }, [desktop]);

  useEffect(() => {
    const onResize = () => {
      setLayout((prev) => {
        const nextLayout = clampLayout(prev);
        saveLayout(nextLayout);
        return nextLayout;
      });
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const updateLayout = useCallback((updater: (prev: FloatingLayout) => FloatingLayout) => {
    setLayout((prev) => {
      const nextLayout = clampLayout(updater(prev));
      saveLayout(nextLayout);
      return nextLayout;
    });
  }, []);

  /** Direct-DOM 120fps drag handler (works from header immediately, or from body after 5px movement). */
  const startDrag = (requireThreshold: boolean) => (e: React.PointerEvent<HTMLElement>) => {
    if (e.button !== 0) return;
    if ((e.target as HTMLElement).closest('button, a, input, [data-resize-handle]')) return;
    const node = sectionRef.current;
    if (!node) return;
    if (!requireThreshold) e.preventDefault();

    const startX = e.clientX;
    const startY = e.clientY;
    const origX = layoutRef.current.x;
    const origY = layoutRef.current.y;
    let live = { ...layoutRef.current };
    let active = !requireThreshold;

    if (active) {
      setDragging(true);
      node.style.willChange = 'transform';
    }

    const onMove = (ev: PointerEvent) => {
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      if (!active) {
        if (Math.hypot(dx, dy) < 5) return;
        active = true;
        setDragging(true);
        node.style.willChange = 'transform';
        document.body.style.userSelect = 'none';
      }
      live = clampLayout({ ...layoutRef.current, x: origX + dx, y: origY + dy });
      node.style.transform = `translate3d(${live.x}px, ${live.y}px, 0)`;
    };

    const onUp = () => {
      if (active) {
        node.style.willChange = 'auto';
        document.body.style.userSelect = '';
        setDragging(false);
        layoutRef.current = live;
        setLayout(live);
        saveLayout(live);
      }
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const startResize = (edges: { right?: boolean; bottom?: boolean }) => (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    const node = sectionRef.current;
    if (!node) return;
    setDragging(true);
    node.style.willChange = 'width, height';

    const startX = e.clientX;
    const startY = e.clientY;
    const origW = layoutRef.current.width;
    const origH = layoutRef.current.height;
    let live = { ...layoutRef.current };

    const onMove = (ev: PointerEvent) => {
      const nextW = edges.right ? origW + (ev.clientX - startX) : origW;
      const nextH = edges.bottom ? origH + (ev.clientY - startY) : origH;
      live = clampLayout({
        ...layoutRef.current,
        width: nextW,
        height: nextH,
        compact: edges.bottom ? nextH <= 235 : layoutRef.current.compact,
      });
      node.style.width = `${live.width}px`;
      node.style.height = `${live.compact ? COMPACT_H : live.height}px`;
    };

    const onUp = () => {
      node.style.willChange = 'auto';
      setDragging(false);
      layoutRef.current = live;
      setLayout(live);
      saveLayout(live);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  if (!floating || fullScreen) return null;

  const displayHeight = layout.compact ? COMPACT_H : layout.height;
  const lyricFontPx = Math.round(Math.max(17, Math.min(26, layout.width * 0.055)));

  return createPortal(
    <section
      ref={sectionRef}
      aria-label="Floating Lyrics"
      onPointerDown={startDrag(true)}
      className={`fixed top-0 left-0 z-[calc(var(--z-web-chrome)+10)] flex animate-float-in flex-col overflow-hidden rounded-[20px] border shadow-[0_24px_64px_rgba(0,0,0,0.62)] ${GLASS_CLASS[layout.glass]} ${
        dragging ? 'cursor-grabbing select-none' : 'transition-[height,background-color] duration-200 ease-out'
      }`}
      style={
        {
          width: `${layout.width}px`,
          height: `${displayHeight}px`,
          transform: `translate3d(${layout.x}px, ${layout.y}px, 0)`,
          '--morbit-panel-lyric-size': `${lyricFontPx}px`,
        } as React.CSSProperties
      }
    >
      {/* Draggable Header Bar */}
      <div
        onPointerDown={(e) => {
          e.stopPropagation();
          startDrag(false)(e);
        }}
        className={`flex items-center gap-2 border-b border-white/[0.08] px-3 py-2 ${
          dragging ? 'cursor-grabbing' : 'cursor-grab'
        }`}
      >
        <GripHorizontal size={14} className="shrink-0 text-tertiary" />

        <div className="flex min-w-0 flex-1 items-center gap-2">
          {nowPlaying?.artworkUrl && (
            <img
              src={sizedArtwork(nowPlaying.artworkUrl, 48)}
              alt=""
              className="size-7 shrink-0 rounded-[7px] border border-white/10 object-cover"
              referrerPolicy="no-referrer"
            />
          )}
          <div className="min-w-0 flex-1 leading-tight">
            <p className="truncate text-[12px] font-semibold text-primary">
              {nowPlaying?.title ?? 'Floating Lyrics'}
            </p>
            {nowPlaying?.artist && (
              <p className="truncate text-[10.5px] text-secondary">{nowPlaying.artist}</p>
            )}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-0.5">
          {nowPlaying && (
            <>
              <button
                type="button"
                onClick={togglePlay}
                aria-label={playing ? 'Pause' : 'Play'}
                title={playing ? 'Pause' : 'Play'}
                className="grid size-6.5 place-items-center rounded-lg text-primary hover:bg-white/12"
              >
                {playing ? <Pause size={13} fill="currentColor" /> : <Play size={13} fill="currentColor" />}
              </button>
              <button
                type="button"
                onClick={next}
                aria-label="Next track"
                title="Next"
                className="grid size-6.5 place-items-center rounded-lg text-secondary hover:bg-white/12 hover:text-primary"
              >
                <SkipForward size={13} />
              </button>
              <span className="mx-0.5 h-3.5 w-px bg-white/10" aria-hidden="true" />
            </>
          )}
          <button
            type="button"
            onClick={() => updateLayout((p) => ({ ...p, glass: NEXT_GLASS[p.glass] }))}
            aria-label={`Glass style: ${layout.glass}`}
            title={`Glass style: ${layout.glass}`}
            className="grid size-6.5 place-items-center rounded-lg text-secondary hover:bg-white/12 hover:text-primary"
          >
            <Sparkles size={13} />
          </button>
          <button
            type="button"
            onClick={() => updateLayout((p) => ({ ...p, compact: !p.compact }))}
            aria-label={layout.compact ? 'Expand floating lyrics' : 'Compact karaoke mode'}
            title={layout.compact ? 'Expand' : 'Compact karaoke'}
            className="grid size-6.5 place-items-center rounded-lg text-secondary hover:bg-white/12 hover:text-primary"
          >
            {layout.compact ? <Maximize2 size={13} /> : <Minimize2 size={13} />}
          </button>
          {desktop && (
            <button
              type="button"
              onClick={() => void desktopWindowAction('toggle-always-on-top')}
              aria-label={alwaysOnTop ? 'Unpin window from top' : 'Pin window always on top'}
              title={alwaysOnTop ? 'Unpin Always-on-Top' : 'Pin Window Always-on-Top'}
              className={`grid size-6.5 place-items-center rounded-lg transition-colors ${
                alwaysOnTop ? 'bg-[#ff385c]/20 text-[#ff5a78]' : 'text-secondary hover:bg-white/12 hover:text-primary'
              }`}
            >
              {alwaysOnTop ? <PinOff size={13} /> : <Pin size={13} />}
            </button>
          )}
          <button
            type="button"
            onClick={dockLyrics}
            aria-label="Dock back to side panel"
            title="Dock to Side Panel"
            className="grid size-6.5 place-items-center rounded-lg text-secondary hover:bg-white/12 hover:text-primary"
          >
            <PanelRight size={13} />
          </button>
          <button
            type="button"
            onClick={() => setFloatingLyrics(false)}
            aria-label="Close floating lyrics"
            title="Close"
            className="grid size-6.5 place-items-center rounded-lg text-secondary hover:bg-[#ff385c] hover:text-white"
          >
            <X size={13} />
          </button>
        </div>
      </div>

      {/* Synced Lyrics Canvas */}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        <Suspense fallback={null}>
          <LyricsPanel variant="floating" />
        </Suspense>
      </div>

      {/* Right, Bottom, and Corner Resize Handles */}
      <div
        data-resize-handle
        onPointerDown={startResize({ right: true })}
        className="absolute top-10 right-0 bottom-3 w-2 cursor-ew-resize"
        aria-hidden="true"
      />
      <div
        data-resize-handle
        onPointerDown={startResize({ bottom: true })}
        className="absolute right-3 bottom-0 left-3 h-2 cursor-ns-resize"
        aria-hidden="true"
      />
      <div
        data-resize-handle
        onPointerDown={startResize({ right: true, bottom: true })}
        title="Drag to resize"
        className="group/corner absolute right-0 bottom-0 grid size-4 cursor-nwse-resize place-items-center"
        aria-hidden="true"
      >
        <span className="size-1.5 rounded-full bg-white/22 transition-colors group-hover/corner:bg-white/60" />
      </div>
    </section>,
    document.body,
  );
}
