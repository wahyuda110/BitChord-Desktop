import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { PrefetchLink } from '@/components/PrefetchLink';
import { shelfHeader, shelfKinds, shelfList, shelfSection, type ShelfKind } from '@/components/shelf';
import type { MusicItem, Shelf, Track } from '@/data/music/types';
import type { QueueSource } from '@/playback/queue/timeline';
import { browseHref } from './links';
import { CircleLockup, SquareLockup, TrackLockup, VideoLockup } from './Lockups';
import { playList, toTrack } from './play';

// Luminous refractive Liquid Glass scroll buttons (≥1000px), zero dark/black backdrop slab.
const arrow =
  'absolute top-1/2 z-3 hidden size-10 -translate-y-1/2 place-items-center rounded-full border border-white/24 bg-[linear-gradient(160deg,rgba(255,255,255,0.24)_0%,rgba(255,255,255,0.09)_100%)] text-white opacity-0 shadow-[0_8px_24px_rgba(0,0,0,0.32),inset_0_1px_1px_rgba(255,255,255,0.42)] transition-[opacity,transform,border-color,background,color] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] [backdrop-filter:saturate(210%)_blur(20px)] hover:scale-108 hover:border-white/38 hover:bg-[linear-gradient(160deg,rgba(255,255,255,0.34)_0%,rgba(255,255,255,0.15)_100%)] active:scale-94 disabled:pointer-events-none lg:grid lg:enabled:group-hover/shelf:opacity-100';

function renderItem(shelf: Shelf, item: MusicItem): ReactNode {
  switch (shelf.layout) {
    case 'tracks':
      return <TrackLockup item={item} />;
    case 'video':
      return <VideoLockup item={item} />;
    case 'circle':
      return <CircleLockup item={item} />;
    default:
      return <SquareLockup item={item} />;
  }
}

/**
 * A shelf's scrolling row with Apple's hover arrows (report §2), around any
 * list items: the shelves below, and the artist page's Top Songs.
 */
export function ShelfScroller({ kind, children }: { kind: ShelfKind; children: ReactNode }) {
  const list = useRef<HTMLUListElement>(null);
  const rafRef = useRef<number | null>(null);
  const [edges, setEdges] = useState({ start: true, end: true });

  const measure = useCallback(() => {
    const el = list.current;
    if (!el) return;
    const start = el.scrollLeft <= 2;
    const end = el.scrollLeft + el.clientWidth >= el.scrollWidth - 2;
    setEdges((prev) => (prev.start === start && prev.end === end ? prev : { start, end }));
  }, []);

  const onScroll = useCallback(() => {
    if (rafRef.current !== null) return;
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = null;
      measure();
    });
  }, [measure]);

  useEffect(() => {
    measure();
    const el = list.current;
    if (!el) return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => {
      observer.disconnect();
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [measure]);

  /** Pages by one viewport of columns, as Apple's arrows do. */
  const page = (direction: 1 | -1) => {
    const el = list.current;
    if (!el) return;
    const gutter = Number.parseFloat(getComputedStyle(el).paddingInlineStart) || 0;
    el.scrollBy({ left: direction * (el.clientWidth - gutter * 2), behavior: 'smooth' });
  };

  const edgeMask =
    !edges.start && !edges.end
      ? 'linear-gradient(to right, transparent 0px, black 28px, black calc(100% - 28px), transparent 100%)'
      : !edges.end
        ? 'linear-gradient(to right, black 0px, black calc(100% - 28px), transparent 100%)'
        : !edges.start
          ? 'linear-gradient(to right, transparent 0px, black 28px, black 100%)'
          : undefined;

  return (
    <div className="group/shelf relative">
      <button
        className={`${arrow} left-3`}
        aria-label="Previous Page"
        disabled={edges.start}
        onClick={() => page(-1)}
      >
        <ChevronLeft size={19} strokeWidth={2.3} />
      </button>
      <ul
        ref={list}
        className={`${shelfList} ${shelfKinds[kind]}`}
        style={edgeMask ? { maskImage: edgeMask, WebkitMaskImage: edgeMask } : undefined}
        onScroll={onScroll}
      >
        {children}
      </ul>
      <button
        className={`${arrow} right-3`}
        aria-label="Next Page"
        disabled={edges.end}
        onClick={() => page(1)}
      >
        <ChevronRight size={19} strokeWidth={2.3} />
      </button>
    </div>
  );
}

/** A shelf's title, a link with a chevron when there's a page behind it. */
function ShelfTitle({ title, to }: { title: string; to?: string | null }) {
  return (
    <div className={shelfHeader}>
      <h2 className="type-title-2-emphasized">
        {to ? (
          <PrefetchLink to={to} className="group/title inline-flex items-center gap-0.5">
            {title}
            <ChevronRight size={18} strokeWidth={2.6} className="text-secondary group-hover/title:text-primary" />
          </PrefetchLink>
        ) : (
          title
        )}
      </h2>
    </div>
  );
}

export const trackItem = (track: Track): MusicItem => ({
  kind: 'song',
  id: track.videoId,
  title: track.title,
  subtitle: track.album?.name ?? '',
  artists: track.artists,
  album: track.album,
  thumbnail: track.thumbnail,
  wide: false,
  durationSec: track.durationSec,
  explicit: track.explicit,
});

/**
 * Songs in four rows, as the phone's Top Songs and Recently Played: any one
 * plays the whole shelf from there.
 */
export function TrackShelf({ title, to, tracks, source }: { title: string; to?: string | null; tracks: Track[]; source: QueueSource }) {
  return (
    <section className={`${shelfSection} animate-shelf-in`} aria-label={title}>
      <ShelfTitle title={title} to={to} />
      <ShelfScroller key={tracks.length} kind="tracks">
        {tracks.map((track, i) => (
          <li key={`${track.videoId}-${i}`}>
            <TrackLockup item={trackItem(track)} onPlay={() => playList(tracks, i, { source })} />
          </li>
        ))}
      </ShelfScroller>
    </section>
  );
}

/** A titled horizontal shelf (report §2): grid columns per breakpoint, scroll-snap, hover arrows. */
export function ShelfView({ shelf, index = 0 }: { shelf: Shelf; index?: number }) {
  const shelfTracks = useMemo(
    () =>
      shelf.layout === 'tracks'
        ? shelf.items.filter((it) => it.kind === 'song' || it.kind === 'video').map((it) => toTrack(it))
        : null,
    [shelf.items, shelf.layout],
  );

  return (
    <section
      className={`${shelfSection} animate-shelf-in${index >= 3 ? ' [content-visibility:auto] [contain-intrinsic-size:auto_260px]' : ''}`}
      style={{ animationDelay: `${Math.min(index, 6) * 45}ms` }}
      aria-label={shelf.title}
    >
      <ShelfTitle title={shelf.title} to={shelf.seeAll ? browseHref(shelf.seeAll) : null} />
      <ShelfScroller key={shelf.items.length} kind={shelf.layout}>
        {shelf.items.map((item, i) => {
          if (shelf.layout === 'tracks' && shelfTracks && (item.kind === 'song' || item.kind === 'video')) {
            const trackIdx = shelfTracks.findIndex((t) => t.videoId === item.id);
            return (
              <li key={`${item.id}-${i}`}>
                <TrackLockup
                  item={item}
                  onPlay={
                    trackIdx >= 0
                      ? () => playList(shelfTracks, trackIdx, { source: { title: shelf.title || 'Home', type: 'home' } })
                      : undefined
                  }
                />
              </li>
            );
          }
          return <li key={`${item.id}-${i}`}>{renderItem(shelf, item)}</li>;
        })}
      </ShelfScroller>
    </section>
  );
}

/** Shelves in order, each its own section. */
export function Shelves({ shelves }: { shelves: Shelf[] }) {
  return (
    <>
      {shelves.map((shelf, i) => (
        <ShelfView key={`${shelf.title}-${i}`} shelf={shelf} index={i} />
      ))}
    </>
  );
}
