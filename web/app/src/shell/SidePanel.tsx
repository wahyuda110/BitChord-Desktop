import { Activity, ListMusic, MessageSquareQuote, PictureInPicture2, SlidersHorizontal, X } from 'lucide-react';
import { lazy, Suspense, useRef, useState } from 'react';
import { isDesktopApp } from '@/lib/platform';
import { MAX_SIDE_PANEL_WIDTH, MIN_SIDE_PANEL_WIDTH, useUi, type SidePanel as SidePanelTab } from '@/state/ui';
import { AudioInfoPanel } from './AudioInfoPanel';
import { EqualizerPanel } from './EqualizerPanel';
import { UpNext } from './UpNext';

const LyricsPanel = lazy(() => import('./LyricsPanel').then((m) => ({ default: m.LyricsPanel })));

const TABS: Array<{ id: Exclude<SidePanelTab, null>; label: string; Icon: typeof Activity }> = [
  { id: 'info', label: 'Info', Icon: Activity },
  { id: 'eq', label: 'EQ', Icon: SlidersHorizontal },
  { id: 'lyrics', label: 'Lyrics', Icon: MessageSquareQuote },
  { id: 'up-next', label: 'Queue', Icon: ListMusic },
];

/** Right-hand resizable Studio Inspector Panel with dedicated desktop titlebar clearance (zero button collision). */
export function SidePanel() {
  const panel = useUi((s) => s.sidePanel);
  const sidePanelWidth = useUi((s) => s.sidePanelWidth);
  const setSidePanel = useUi((s) => s.setSidePanel);
  const closeSidePanel = useUi((s) => s.closeSidePanel);
  const setSidePanelWidth = useUi((s) => s.setSidePanelWidth);
  const popOutLyrics = useUi((s) => s.popOutLyrics);
  const floatingLyrics = useUi((s) => s.floatingLyrics);
  const fullScreen = useUi((s) => s.fullScreen);
  const [resizing, setResizing] = useState(false);
  const asideRef = useRef<HTMLElement>(null);

  if (!panel || fullScreen) return null;

  const activeLabel = TABS.find((t) => t.id === panel)?.label ?? 'Inspector';
  const desktop = isDesktopApp();
  const lyricFontPx = Math.round(Math.max(18, Math.min(27, sidePanelWidth * 0.056)));

  const startResize = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const target = e.currentTarget;
    target.setPointerCapture(e.pointerId);
    setResizing(true);

    let latestWidth = sidePanelWidth;
    let raf = 0;
    const shellRoot = asideRef.current?.closest('[data-app-shell]') as HTMLElement | null;

    const applyLive = () => {
      raf = 0;
      if (shellRoot) {
        shellRoot.style.setProperty('--side-panel-width', `${latestWidth}px`);
      } else if (asideRef.current) {
        asideRef.current.style.width = `${latestWidth}px`;
      }
    };

    const onMove = (ev: PointerEvent) => {
      latestWidth = Math.round(Math.max(MIN_SIDE_PANEL_WIDTH, Math.min(MAX_SIDE_PANEL_WIDTH, window.innerWidth - ev.clientX)));
      if (!raf) raf = requestAnimationFrame(applyLive);
    };

    const onUp = (ev: PointerEvent) => {
      if (raf) cancelAnimationFrame(raf);
      setResizing(false);
      setSidePanelWidth(latestWidth);
      if (target.hasPointerCapture(ev.pointerId)) {
        try {
          target.releasePointerCapture(ev.pointerId);
        } catch {
          // Ignore
        }
      }
      target.removeEventListener('pointermove', onMove);
      target.removeEventListener('pointerup', onUp);
      target.removeEventListener('pointercancel', onUp);
    };
    target.addEventListener('pointermove', onMove);
    target.addEventListener('pointerup', onUp);
    target.addEventListener('pointercancel', onUp);
  };

  return (
    <aside
      ref={asideRef}
      className="absolute inset-y-0 right-0 z-(--z-web-chrome) flex w-(--side-panel-width) animate-slide-in flex-col border-l border-white/8 glass-material shadow-glass max-sm:w-full"
      style={{ '--morbit-panel-lyric-size': `${lyricFontPx}px` } as React.CSSProperties}
      aria-label={`Studio Inspector: ${activeLabel}`}
    >
      {/* Left-edge 120fps drag resize handle */}
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize side panel"
        title="Drag to resize panel"
        onPointerDown={startResize}
        className={`group/handle absolute inset-y-0 -left-1.5 z-20 flex w-3 cursor-ew-resize items-center justify-center max-sm:hidden ${
          resizing ? 'bg-white/[0.04]' : ''
        }`}
      >
        <span
          className={`h-14 w-[3px] rounded-full transition-all duration-150 ${
            resizing
              ? 'h-24 bg-[#ff385c] shadow-[0_0_12px_rgba(255,56,92,0.55)]'
              : 'bg-white/12 group-hover/handle:h-20 group-hover/handle:bg-white/40'
          }`}
        />
      </div>

      {/* Dedicated top-right titlebar clearance strip on Desktop so [—][❐][✕] never collide with tabs */}
      {desktop && <div className="app-drag h-9 shrink-0" aria-hidden="true" />}

      {/* Full-width Studio Tab Bar */}
      <div className="flex items-center justify-between gap-2 border-b border-white/8 px-3 pb-2.5 pt-1">
        <div
          className="flex min-w-0 flex-1 items-center gap-0.5 rounded-[10px] border border-white/8 bg-white/[0.04] p-0.5"
          role="tablist"
          aria-label="Inspector Tabs"
        >
          {TABS.map(({ id, label, Icon }) => {
            const active = panel === id;
            return (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setSidePanel(id)}
                className={`inline-flex min-w-0 flex-1 items-center justify-center gap-1 rounded-[8px] px-2 py-1.5 text-[11.5px] font-semibold transition-colors ${
                  active
                    ? 'bg-white/[0.12] text-primary shadow-sm'
                    : 'text-secondary hover:bg-white/[0.05] hover:text-primary'
                }`}
              >
                <Icon size={13} className={active ? 'shrink-0 text-key' : 'shrink-0'} />
                <span className="truncate">{label}</span>
              </button>
            );
          })}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {panel === 'lyrics' && (
            <button
              type="button"
              onClick={popOutLyrics}
              aria-label="Pop-out Floating Lyrics"
              title="Pop-out Floating Lyrics"
              className="grid size-7 place-items-center rounded-[8px] text-secondary transition-colors hover:bg-white/[0.09] hover:text-primary active:scale-95"
            >
              <PictureInPicture2 size={14} />
            </button>
          )}
          <button
            type="button"
            onClick={closeSidePanel}
            aria-label="Close Inspector"
            title="Close"
            className="grid size-7 place-items-center rounded-[8px] text-secondary transition-colors hover:bg-white/[0.09] hover:text-primary active:scale-95"
          >
            <X size={15} />
          </button>
        </div>
      </div>

      {/* Tab Body */}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        {panel === 'info' ? (
          <AudioInfoPanel />
        ) : panel === 'eq' ? (
          <EqualizerPanel />
        ) : panel === 'up-next' ? (
          <UpNext />
        ) : floatingLyrics ? null : (
          <Suspense fallback={null}>
            <LyricsPanel variant="panel" />
          </Suspense>
        )}
      </div>
    </aside>
  );
}
