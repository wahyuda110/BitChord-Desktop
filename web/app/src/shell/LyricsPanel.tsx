// Registers <am-lyrics>.
import '@uimaxbai/am-lyrics/am-lyrics.js';
import { Check, ChevronDown, Clock, Loader2, Minus, PictureInPicture2, Settings2 } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useCanvas } from '@/data/spotify/canvas';
import { getBridge } from '@/extension/bridge';
import { Menu, MenuHeader, MenuItem, MenuSeparator } from '@/components/Menu';
import { LyricClock } from '@/lyrics/clock';
import { onUngrantedChange, ungrantedOrigins } from '@/lyrics/http';
import type { SourceState } from '@/lyrics/repository';
import { enabledSources, formatLyricsOffset, useLyricsSettings } from '@/lyrics/settings';
import { sourceById, type LyricsSourceId } from '@/lyrics/sources';
import { useLyrics, useLyricsUi } from '@/lyrics/useLyrics';
import { getAudio, getPlayhead, usePlayer } from '@/state/player';
import { useUi } from '@/state/ui';
import { LyricsSettings } from './LyricsSettings';

type AmLyricsElement = HTMLElement & {
  currentTime: number;
  ttml?: string;
  interpolate: boolean;
  autoScroll: boolean;
  highlightColor: string;
  fontFamily?: string;
  updateComplete?: Promise<unknown>;
};

/**
 * am-lyrics' own footer offers to fetch from its own providers; ours decide
 * (prompt §10.2). It stays in the layout, only unseen: am-lyrics measures its
 * scroll range to the footer, and `display: none` collapsed that range to zero,
 * so the lyrics never scrolled.
 */
const HIDE_FOOTER = '.lyrics-footer { visibility: hidden !important; pointer-events: none !important; }';

/** The phone's lyric typeface (@font-face in styles/global.css), then the app's. */
const LYRIC_FONT = "'BitChord SF Pro Display', 'DM Sans', system-ui, sans-serif";

let lyricFont: Promise<void> | null = null;
let lyricFontLoaded = false;

function loadLyricFont(): Promise<void> {
  lyricFont ??= Promise.race([
    Promise.all([document.fonts.load(`700 28px ${LYRIC_FONT}`), document.fonts.load(`400 28px ${LYRIC_FONT}`)]),
    new Promise((resolve) => setTimeout(resolve, 1500)),
  ])
    .catch(() => undefined)
    .then(() => {
      lyricFontLoaded = true;
    });
  return lyricFont;
}

function useLyricFont(): boolean {
  const [ready, setReady] = useState(lyricFontLoaded);
  useEffect(() => {
    if (!ready) void loadLyricFont().then(() => setReady(true));
  }, [ready]);
  return ready;
}

const FAR_LINES =
  '.lyrics-line:not(.active):not(.pre-active):not(.lyrics-activest):not(.post-active-line):not(.next-active-line)' +
  ':not(.prev-2):not(.prev-3):not(.next-2):not(.next-3):not(.lyrics-gap) { opacity: 0.46; }';

/**
 * Side panel & floating popup responsive typography + line-wrapping fix:
 * prevents long lines from clipping past the right edge of narrower panels,
 * and allows grabbing/scrolling the lyrics smoothly with the mouse.
 */
const PANEL_SIZE =
  ':host(:not([data-full])) .lyrics-container {' +
  ' --lyplus-font-size-base: var(--morbit-panel-lyric-size, 21px);' +
  ' --am-lyrics-line-height: 1.28;' +
  ' --am-lyrics-line-spacing: calc(var(--morbit-panel-lyric-size, 21px) * 0.56);' +
  ' --am-lyrics-inline-padding: 18px;' +
  ' box-sizing: border-box;' +
  ' overflow-x: hidden !important;' +
  ' cursor: grab;' +
  ' user-select: none;' +
  ' }' +
  ':host(:not([data-full])) .lyrics-container.is-grabbing { cursor: grabbing; scroll-behavior: auto !important; }' +
  ':host(:not([data-full])) .lyrics-line,' +
  ':host(:not([data-full])) .lyrics-line * {' +
  ' max-width: 100%;' +
  ' overflow-wrap: break-word;' +
  ' word-break: break-word;' +
  ' box-sizing: border-box;' +
  ' }' +
  ':host([data-floating]) .lyrics-container {' +
  ' --lyrics-scroll-padding-top: 24%;' +
  ' --am-lyrics-inline-padding: 14px;' +
  ' }';

const FULL_SIZE =
  ':host([data-full]) .lyrics-container { --lyplus-font-size-base: var(--bitchord-lyric-size, 34px);' +
  ' --am-lyrics-line-height: 1.2; --am-lyrics-line-spacing: calc(var(--bitchord-lyric-size, 34px) * 0.7);' +
  ' --lyrics-scroll-padding-top: 30%; --am-lyrics-inline-padding: 0px; }';

const SCROLLBAR_GLASS =
  '.lyrics-container::-webkit-scrollbar { width: 8px; height: 8px; }' +
  '.lyrics-container::-webkit-scrollbar-button { display: none; width: 0; height: 0; }' +
  '.lyrics-container::-webkit-scrollbar-track, .lyrics-container::-webkit-scrollbar-corner { background: transparent; }' +
  '.lyrics-container::-webkit-scrollbar-thumb {' +
  ' border-radius: 9999px; border: 2px solid transparent; background-origin: padding-box; background-clip: padding-box;' +
  ' background-image: linear-gradient(180deg, rgba(255,255,255,0.22) 0%, rgba(236,168,192,0.16) 50%, rgba(255,255,255,0.08) 100%); }' +
  '.lyrics-container::-webkit-scrollbar-thumb:hover {' +
  ' background-image: linear-gradient(180deg, rgba(255,255,255,0.42) 0%, rgba(250,152,182,0.32) 50%, rgba(255,255,255,0.2) 100%); }';

/**
 * am-lyrics, fed our TTML, steered clock + persisted lyrics offset, and mouse grab-to-scroll.
 */
function LyricsView({ ttml, full, floating }: { ttml: string; full: boolean; floating: boolean }) {
  const host = useRef<HTMLDivElement>(null);
  const element = useRef<AmLyricsElement | null>(null);
  const offsetRef = useRef(useLyricsSettings.getState().offsetMs);
  const draggedRef = useRef(false);

  const deck = usePlayer((s) => s.deck);
  const mixing = usePlayer((s) => s.mixing);
  const videoId = usePlayer((s) => s.nowPlaying?.videoId);
  const offsetMs = useLyricsSettings((s) => s.offsetMs);

  // Keep offsetRef fresh and apply immediately even while paused.
  useEffect(() => {
    offsetRef.current = offsetMs;
    const el = element.current;
    const audio = getAudio();
    if (!el || !audio) return;
    const baseMs = mixing ? (getPlayhead()?.sec ?? audio.currentTime) * 1000 : audio.currentTime * 1000;
    el.currentTime = Math.max(0, baseMs + offsetMs);
  }, [offsetMs, mixing]);

  useEffect(() => {
    const el = document.createElement('am-lyrics') as AmLyricsElement;
    el.ttml = ttml;
    el.interpolate = true;
    el.autoScroll = true;
    el.highlightColor = '#ffffff';
    el.fontFamily = LYRIC_FONT;
    el.className = 'block min-h-0 flex-1 overflow-hidden [--am-lyrics-highlight-color:#fff]';
    el.toggleAttribute('data-full', full);
    el.toggleAttribute('data-floating', floating);

    const onLineClick = (event: Event) => {
      if (draggedRef.current) {
        draggedRef.current = false;
        return;
      }
      const timestamp = (event as CustomEvent<{ timestamp: number }>).detail?.timestamp;
      if (typeof timestamp === 'number') {
        const targetSec = Math.max(0, (timestamp - offsetRef.current) / 1000);
        usePlayer.getState().seek(targetSec);
      }
    };
    el.addEventListener('line-click', onLineClick);
    host.current?.append(el);
    element.current = el;

    const unmounted = new AbortController();
    void Promise.resolve(el.updateComplete).then(() => {
      const root = el.shadowRoot;
      if (!root) return;
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(HIDE_FOOTER + FAR_LINES + PANEL_SIZE + FULL_SIZE + SCROLLBAR_GLASS);
      root.adoptedStyleSheets = [...root.adoptedStyleSheets, sheet];

      const scroller = root.querySelector<HTMLElement>('.lyrics-container');
      const target = host.current;
      if (!scroller) return;

      // Full-screen top fade follows scroll position.
      if (full && target) {
        const fade = () => target.style.setProperty('--lyrics-top-fade', `${Math.min(scroller.scrollTop, 80)}px`);
        fade();
        scroller.addEventListener('scroll', fade, { passive: true, signal: unmounted.signal });
      }

      // Smooth mouse grab-to-scroll inside side panel & floating popup.
      if (!full) {
        let grabbing = false;
        let pointerId = -1;
        let startY = 0;
        let startScroll = 0;

        scroller.addEventListener(
          'pointerdown',
          (e) => {
            if (e.button !== 0 || e.pointerType === 'touch') return;
            grabbing = true;
            pointerId = e.pointerId;
            startY = e.clientY;
            startScroll = scroller.scrollTop;
            draggedRef.current = false;
          },
          { signal: unmounted.signal },
        );

        scroller.addEventListener(
          'pointermove',
          (e) => {
            if (!grabbing || e.pointerId !== pointerId) return;
            const dy = e.clientY - startY;
            if (!draggedRef.current && Math.abs(dy) > 6) {
              draggedRef.current = true;
              scroller.classList.add('is-grabbing');
              try {
                scroller.setPointerCapture(pointerId);
              } catch {
                // Ignore if pointer already released
              }
            }
            if (draggedRef.current) {
              scroller.scrollTop = startScroll - dy;
            }
          },
          { signal: unmounted.signal },
        );

        const release = (e: PointerEvent) => {
          if (!grabbing || e.pointerId !== pointerId) return;
          grabbing = false;
          scroller.classList.remove('is-grabbing');
          if (scroller.hasPointerCapture(pointerId)) {
            try {
              scroller.releasePointerCapture(pointerId);
            } catch {
              // Ignore
            }
          }
          if (draggedRef.current) {
            // Clear drag guard on next macrotask so any immediate synthetic click is ignored.
            setTimeout(() => {
              draggedRef.current = false;
            }, 60);
          }
        };

        scroller.addEventListener('pointerup', release, { signal: unmounted.signal });
        scroller.addEventListener('pointercancel', release, { signal: unmounted.signal });
      }
    });

    return () => {
      unmounted.abort();
      el.removeEventListener('line-click', onLineClick);
      el.remove();
      element.current = null;
    };
    // Mounted once; a new provider's TTML is handed over below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (element.current && element.current.ttml !== ttml) element.current.ttml = ttml;
  }, [ttml]);

  useEffect(() => {
    const audio = getAudio();
    const el = element.current;
    if (!audio || !el) return;
    if (mixing) {
      const start = getPlayhead()?.sec ?? audio.currentTime;
      const clock = new LyricClock(start * 1000);
      let discontinuity = 0;
      let last = start;
      let frame = 0;
      const tick = () => {
        const now = performance.now();
        const sec = getPlayhead()?.sec ?? last;
        if (sec < last - 0.15 || sec > last + 1) discontinuity++;
        last = sec;
        const sampled = clock.frame(now, Math.trunc(sec * 1000), now, discontinuity);
        el.currentTime = Math.max(0, sampled + offsetRef.current);
        frame = requestAnimationFrame(tick);
      };
      frame = requestAnimationFrame(tick);
      return () => cancelAnimationFrame(frame);
    }
    const clock = new LyricClock(audio.currentTime * 1000);
    let discontinuity = 0;
    let frame = 0;
    const tick = () => {
      const now = performance.now();
      const sampled = clock.frame(now, Math.trunc(audio.currentTime * 1000), now, discontinuity);
      el.currentTime = Math.max(0, sampled + offsetRef.current);
      frame = requestAnimationFrame(tick);
    };
    const hold = () => {
      cancelAnimationFrame(frame);
      const ms = audio.currentTime * 1000;
      clock.hold(ms, performance.now());
      el.currentTime = Math.max(0, ms + offsetRef.current);
    };
    const resume = () => {
      cancelAnimationFrame(frame);
      clock.restart();
      frame = requestAnimationFrame(tick);
    };
    const onSeeking = () => {
      discontinuity++;
      if (audio.paused) hold();
    };
    audio.addEventListener('seeking', onSeeking);
    audio.addEventListener('seeked', onSeeking);
    audio.addEventListener('pause', hold);
    audio.addEventListener('play', resume);
    if (audio.paused) hold();
    else resume();
    return () => {
      cancelAnimationFrame(frame);
      audio.removeEventListener('seeking', onSeeking);
      audio.removeEventListener('seeked', onSeeking);
      audio.removeEventListener('pause', hold);
      audio.removeEventListener('play', resume);
    };
  }, [deck, videoId, ttml, mixing]);

  return (
    <div
      ref={host}
      className={
        full
          ? 'flex min-h-0 flex-1 [mask-image:linear-gradient(180deg,transparent,#000_var(--lyrics-top-fade,0px),#000_50%,transparent)]'
          : floating
            ? 'flex min-h-0 flex-1 [mask-image:linear-gradient(180deg,transparent,#000_18px,#000_calc(100%-26px),transparent)]'
            : 'flex min-h-0 flex-1'
      }
    />
  );
}

function useUngranted(): string[] {
  return useSyncExternalStore(onUngrantedChange, () => [...ungrantedOrigins].join(','), () => '')
    .split(',')
    .filter(Boolean);
}

const NO_STATES: Partial<Record<LyricsSourceId, SourceState>> = {};

/** The provider picker: which provider these lyrics are from, pop-out control, and offset indicator. */
function ProviderPicker({
  current,
  variant,
}: {
  current: LyricsSourceId | null;
  variant: 'panel' | 'full' | 'floating';
}) {
  const videoId = usePlayer((s) => s.nowPlaying?.videoId ?? '');
  const states = useLyricsUi((s) => s.states[videoId]) ?? NO_STATES;
  const picked = useLyricsUi((s) => s.picked[videoId]);
  const pick = useLyricsUi((s) => s.pick);
  const offsetMs = useLyricsSettings((s) => s.offsetMs);
  const setOffsetMs = useLyricsSettings((s) => s.setOffsetMs);
  const popOutLyrics = useUi((s) => s.popOutLyrics);
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [settings, setSettings] = useState(false);
  const close = useCallback(() => setAnchor(null), []);
  const label = current ? sourceById(current)?.label : 'Lyrics';
  const full = variant === 'full';
  const floating = variant === 'floating';

  return (
    <div
      className={
        full
          ? 'flex items-center justify-between pb-1 opacity-0 transition-opacity duration-200 group-hover/panel:opacity-100 focus-within:opacity-100'
          : floating
            ? 'flex items-center justify-between px-3 pt-1.5 pb-0.5'
            : 'flex items-center justify-between px-4 pt-3 pb-1'
      }
    >
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          className="inline-flex items-center gap-1 rounded-[8px] px-2 py-1 type-callout-emphasized text-secondary hover:bg-quinary hover:text-primary"
          aria-haspopup="menu"
          onClick={(e) => setAnchor(e.currentTarget)}
        >
          <span>{label}</span>
          <ChevronDown size={14} />
        </button>
        {offsetMs !== 0 && (
          <button
            type="button"
            onClick={() => setOffsetMs(0)}
            title="Lyrics offset active — click to reset to 0.0 s"
            className="inline-flex items-center gap-1 rounded-full bg-[#ff385c]/16 px-2 py-0.5 text-[10.5px] font-semibold tabular-nums text-[#ff5a78] hover:bg-[#ff385c]/26"
          >
            <Clock size={11} />
            <span>{formatLyricsOffset(offsetMs)}</span>
          </button>
        )}
      </div>
      <div className="flex items-center gap-1">
        {variant === 'panel' && (
          <button
            type="button"
            className="grid size-7 place-items-center rounded-[8px] text-secondary transition-colors hover:bg-quinary hover:text-primary"
            aria-label="Pop-out Floating Lyrics"
            title="Pop-out Floating Lyrics"
            onClick={popOutLyrics}
          >
            <PictureInPicture2 size={15} />
          </button>
        )}
        <button
          type="button"
          className="grid size-7 place-items-center rounded-[8px] text-secondary transition-colors hover:bg-quinary hover:text-primary"
          aria-label="Lyric settings"
          title="Lyric settings"
          onClick={() => setSettings(true)}
        >
          <Settings2 size={15} />
        </button>
      </div>
      {anchor && (
        <Menu anchor={anchor} placement="below-end" onClose={close} label="Lyrics provider">
          <MenuItem checked={!picked} onSelect={() => (close(), pick(videoId, null))}>
            Best available
          </MenuItem>
          <MenuSeparator />
          <MenuHeader>Providers</MenuHeader>
          {enabledSources().map((id) => {
            const state = states[id];
            return (
              <MenuItem
                key={id}
                checked={picked === id}
                trailing={
                  state === 'pending' ? (
                    <Loader2 size={13} className="animate-spin" />
                  ) : state === 'found' ? (
                    <Check size={13} />
                  ) : state === 'missing' ? (
                    <Minus size={13} />
                  ) : undefined
                }
                onSelect={() => (close(), pick(videoId, id))}
              >
                {sourceById(id)?.label}
              </MenuItem>
            );
          })}
          <MenuSeparator />
          <MenuItem onSelect={() => (close(), setSettings(true))}>Lyric Settings…</MenuItem>
        </Menu>
      )}
      {settings && <LyricsSettings onClose={() => setSettings(false)} />}
    </div>
  );
}

function PermissionNotice({ origins }: { origins: string[] }) {
  const names = origins.map((o) => new URL(o).host.replace(/^www\./, ''));
  return (
    <div className="mx-4 my-1.5 flex items-center gap-2.5 rounded-[10px] bg-quinary px-2.5 py-2 type-callout text-secondary">
      <span>
        {names.slice(0, 2).join(', ')}
        {names.length > 2 ? ` and ${names.length - 2} more` : ''} need the extension’s permission.
      </span>
      <button
        type="button"
        className="flex-none type-callout-emphasized text-key"
        onClick={() => void getBridge()?.call('lyrics.requestPermissions', { origins })}
      >
        Allow
      </button>
    </div>
  );
}

function CanvasBackdrop({ url }: { url: string }) {
  const video = useRef<HTMLVideoElement>(null);
  const [ready, setReady] = useState(false);
  const playing = usePlayer((s) => s.status === 'playing' || s.status === 'buffering');
  useEffect(() => setReady(false), [url]);
  useEffect(() => {
    const el = video.current;
    if (!el || !ready) return;
    if (playing) void el.play().catch(() => undefined);
    else el.pause();
  }, [playing, ready]);
  return (
    <video
      ref={video}
      key={url}
      className="absolute top-[-5%] left-[-5%] -z-1 size-[27.5%] origin-[0_0] scale-400 object-cover opacity-0 blur-[3px] transition-opacity duration-600 [mask-image:linear-gradient(to_bottom,rgb(0_0_0/1),rgb(0_0_0/0.85))] data-ready:opacity-85"
      data-ready={ready || undefined}
      src={url}
      muted
      loop
      playsInline
      preload="auto"
      aria-hidden="true"
      onCanPlay={() => setReady(true)}
      onError={() => setReady(false)}
    />
  );
}

const panel = 'group/panel relative isolate flex min-h-0 flex-1 flex-col overflow-hidden';
const fullSizes =
  '[--bitchord-lyric-size:26px] min-[980px]:[--bitchord-lyric-size:30px] min-[1320px]:[--bitchord-lyric-size:36px] min-[1680px]:[--bitchord-lyric-size:42px]';

/**
 * Synced lyrics view used in SidePanel ('panel'), FullScreenPlayer ('full'),
 * and FloatingLyricsPopup ('floating').
 */
export function LyricsPanel({ variant = 'panel' }: { variant?: 'panel' | 'full' | 'floating' }) {
  const lyrics = useLyrics();
  const hasTrack = usePlayer((s) => s.nowPlaying !== null);
  const videoId = usePlayer((s) => s.nowPlaying?.videoId ?? '');
  const picked = useLyricsUi((s) => s.picked[videoId]);
  const ungranted = useUngranted();
  const canvas = useCanvas();
  const fontReady = useLyricFont();
  const result = lyrics.data;
  const full = variant === 'full';
  const floating = variant === 'floating';
  const empty = full
    ? 'flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center type-title-3 text-secondary'
    : 'flex flex-1 flex-col items-center justify-center gap-2 px-6 pb-12 text-center type-[400_12px/16px] text-secondary';
  const emptyTitle = full ? 'type-title-1-emphasized text-primary' : 'type-[600_12px/16px]';

  return (
    <div className={full ? `${panel} ${fullSizes}` : panel}>
      {canvas && variant === 'panel' && <CanvasBackdrop url={canvas} />}
      <ProviderPicker current={result?.source ?? null} variant={variant} />
      {ungranted.length > 0 && !result && !lyrics.isFetching && <PermissionNotice origins={ungranted} />}
      {!hasTrack ? (
        <div className={empty}>
          <p className={emptyTitle}>No lyrics available</p>
          <p>Play a song to see its lyrics here.</p>
        </div>
      ) : (lyrics.isPending && lyrics.fetchStatus !== 'idle') || (result && !fontReady) ? (
        <div className={empty}>
          <Loader2 size={20} className="animate-spin" />
        </div>
      ) : result ? (
        <LyricsView ttml={result.ttml} full={full} floating={floating} />
      ) : picked ? (
        <div className={empty}>
          <p className={emptyTitle}>Not on {sourceById(picked)?.label ?? 'this provider'}</p>
          <p>This provider hasn’t got this song. Pick another, or Best available, in the list above.</p>
        </div>
      ) : (
        <div className={empty}>
          <p className={emptyTitle}>No lyrics available</p>
          <p>None of the lyric providers has this song. Try another in the list above.</p>
        </div>
      )}
    </div>
  );
}
