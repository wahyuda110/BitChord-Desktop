import { Check, ChevronsUpDown, Puzzle, Search, X } from 'lucide-react';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { SiSpotify, SiYoutubemusic } from 'react-icons/si';
import { useNavigate } from 'react-router';
import { useSuggestions } from '@/data/music/queries';
import type { MusicItem } from '@/data/music/types';
import { Artwork } from './Artwork';
import { hrefFor } from './links';
import { playTrack, toTrack } from './play';
import { TrackMenu } from './TrackMenu';

export type SearchSourceId = 'youtube' | 'spotify' | 'addons';

export interface SearchSourceOption {
  id: SearchSourceId;
  label: string;
}

type Option = { kind: 'query'; text: string; typed: string; rest: string } | { kind: 'item'; item: MusicItem };

function SourceGlyph({ id, size = 13 }: { id: SearchSourceId; size?: number }) {
  if (id === 'spotify') return <SiSpotify size={size} className="shrink-0 text-[#1ed760]" aria-hidden="true" />;
  if (id === 'addons') return <Puzzle size={size} className="shrink-0 text-primary" aria-hidden="true" />;
  return <SiYoutubemusic size={size} className="shrink-0 text-[#ff385c]" aria-hidden="true" />;
}

/**
 * Compact rolling / scrollable ("pilihan gulir") source selector embedded right beside
 * the clear (`×`) button inside the search bar:
 * - Mouse wheel smoothly rolls vertically between YouTube / Spotify (and Addons if enabled)
 * - Click opens a frosted glass popover menu to pick directly
 * - ArrowUp / ArrowDown rolls via keyboard
 */
function SearchSourceRoller({
  source,
  sources,
  onChange,
}: {
  source: SearchSourceId;
  sources: SearchSourceOption[];
  onChange: (next: SearchSourceId) => void;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const lastWheelAt = useRef(0);

  const activeIndex = Math.max(
    0,
    sources.findIndex((s) => s.id === source),
  );
  const activeOption = sources[activeIndex] ?? sources[0]!;

  const step = useCallback(
    (delta: 1 | -1) => {
      if (sources.length < 2) return;
      const nextIdx = (activeIndex + delta + sources.length) % sources.length;
      const next = sources[nextIdx];
      if (next && next.id !== source) onChange(next.id);
    },
    [activeIndex, onChange, source, sources],
  );

  // Non-passive wheel listener so rolling the picker doesn't scroll the page behind it.
  useEffect(() => {
    const el = triggerRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (Math.abs(e.deltaY) < 2) return;
      e.preventDefault();
      e.stopPropagation();
      const now = Date.now();
      if (now - lastWheelAt.current < 140) return;
      lastWheelAt.current = now;
      step(e.deltaY > 0 ? 1 : -1);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [step]);

  useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node | null)) setMenuOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [menuOpen]);

  return (
    <div ref={rootRef} className="relative flex items-center">
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={menuOpen}
        aria-label={`Search source: ${activeOption.label}. Scroll or click to switch`}
        title={`Sumber: ${activeOption.label} (gulir / klik untuk ganti)`}
        onClick={() => setMenuOpen((o) => !o)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            step(1);
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            step(-1);
          }
        }}
        className="flex h-[28px] items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.06] pr-2 pl-2.5 text-[12px] font-semibold text-primary transition-colors hover:border-white/18 hover:bg-white/[0.12] active:scale-[0.98]"
      >
        {/* Vertical rolling drum viewport */}
        <span className="relative block h-[18px] overflow-hidden">
          <span
            className="flex flex-col transition-transform duration-220 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none"
            style={{ transform: `translateY(-${activeIndex * 18}px)` }}
          >
            {sources.map((opt) => (
              <span key={opt.id} className="flex h-[18px] items-center gap-1.5 whitespace-nowrap leading-[18px]">
                <SourceGlyph id={opt.id} size={13} />
                <span>{opt.label}</span>
              </span>
            ))}
          </span>
        </span>
        <ChevronsUpDown size={12} className="shrink-0 text-tertiary" aria-hidden="true" />
      </button>

      {menuOpen && (
        <ul
          role="listbox"
          aria-label="Search source"
          className="absolute top-[calc(100%+6px)] right-0 z-(--z-contextual-menus) min-w-[148px] rounded-xl border border-white/12 bg-thick-material p-1 shadow-[0_12px_36px_rgba(0,0,0,0.58)] [backdrop-filter:blur(40px)_saturate(1.9)]"
        >
          {sources.map((opt) => {
            const selected = opt.id === source;
            return (
              <li key={opt.id} role="option" aria-selected={selected}>
                <button
                  type="button"
                  onClick={() => {
                    onChange(opt.id);
                    setMenuOpen(false);
                  }}
                  className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12.5px] font-medium transition-colors ${
                    selected ? 'bg-white/[0.12] text-primary' : 'text-secondary hover:bg-white/[0.07] hover:text-primary'
                  }`}
                >
                  <span className="flex items-center gap-2">
                    <SourceGlyph id={opt.id} size={14} />
                    <span>{opt.label}</span>
                  </span>
                  {selected && <Check size={13} className="text-primary" />}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/**
 * The centred search field and its suggestions (report §6): a pill field, an optional
 * inline rolling source switcher beside the clear (`×`) button, and a glass dropdown
 * of completions + artist, album and song suggestions.
 */
export function SearchField({
  initial,
  onSearch,
  placeholder = 'Artists, Songs, Lyrics, and More',
  suggestionsEnabled = true,
  source,
  sources,
  onSourceChange,
}: {
  initial: string;
  onSearch: (query: string) => void;
  placeholder?: string;
  suggestionsEnabled?: boolean;
  source?: SearchSourceId;
  sources?: SearchSourceOption[];
  onSourceChange?: (next: SearchSourceId) => void;
}) {
  const [value, setValue] = useState(initial);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const input = useRef<HTMLInputElement>(null);
  const listId = useId();
  const navigate = useNavigate();
  const suggestions = useSuggestions(suggestionsEnabled && open ? value : '');
  const menuOpen = useRef(false);
  const onMenuOpenChange = useCallback((isOpen: boolean) => {
    const wasOpen = menuOpen.current;
    menuOpen.current = isOpen;
    if (!isOpen && wasOpen) setOpen(false);
  }, []);

  useEffect(() => setValue(initial), [initial]);

  const options: Option[] = [
    ...(suggestions.data?.queries ?? []).map((q) => ({ kind: 'query' as const, ...q })),
    ...(suggestions.data?.items ?? []).map((item) => ({ kind: 'item' as const, item })),
  ];
  const showList = suggestionsEnabled && open && value.trim().length > 0 && options.length > 0;
  const hasRoller = Boolean(sources && sources.length > 1 && source && onSourceChange);

  const pick = (option: Option | undefined) => {
    if (menuOpen.current) return;
    setOpen(false);
    setActive(-1);
    if (!option) return onSearch(value.trim());
    if (option.kind === 'query') {
      setValue(option.text);
      return onSearch(option.text);
    }
    const href = hrefFor(option.item);
    if (href) navigate(href);
    else playTrack(option.item);
  };

  const rightPaddingClass = hasRoller ? (value ? 'pr-[152px]' : 'pr-[126px]') : 'pr-[30px]';

  return (
    <div className="relative w-[min(540px,100%)]">
      <form
        className="relative flex items-center"
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          pick(active >= 0 ? options[active] : undefined);
        }}
      >
        <Search size={15} strokeWidth={2.4} className="pointer-events-none absolute left-3 text-secondary" aria-hidden="true" />
        <input
          ref={input}
          className={`h-[38px] w-full rounded-pill border border-search-border bg-page pt-1.5 pb-[5px] pl-8 type-body text-primary placeholder:text-tertiary [&::-webkit-search-cancel-button]:hidden ${rightPaddingClass}`}
          type="search"
          value={value}
          placeholder={placeholder}
          aria-label="Search"
          role="combobox"
          aria-expanded={showList}
          aria-controls={listId}
          aria-activedescendant={active >= 0 ? `${listId}-${active}` : undefined}
          autoComplete="off"
          spellCheck={false}
          onChange={(e) => {
            setValue(e.target.value);
            setOpen(true);
            setActive(-1);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => setTimeout(() => { if (!menuOpen.current) setOpen(false); }, 120)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              setActive((i) => Math.min(i + 1, options.length - 1));
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setActive((i) => Math.max(i - 1, -1));
            } else if (e.key === 'Escape') {
              setOpen(false);
            }
          }}
        />
        <div className="absolute inset-y-1 right-1.5 flex items-center gap-1.5">
          {value && (
            <button
              type="button"
              className="grid size-[18px] place-items-center rounded-full bg-tertiary text-page transition-colors hover:bg-secondary"
              aria-label="Clear"
              onClick={() => {
                setValue('');
                input.current?.focus();
              }}
            >
              <X size={12} strokeWidth={3} />
            </button>
          )}
          {hasRoller && value && <span className="h-4 w-px bg-white/10" aria-hidden="true" />}
          {hasRoller && source && sources && onSourceChange && (
            <SearchSourceRoller source={source} sources={sources} onChange={onSourceChange} />
          )}
        </div>
      </form>
      {showList && (
        <ul
          id={listId}
          className="absolute top-[calc(100%+3px)] left-0 z-(--z-contextual-menus) max-h-[min(700px,70vh)] w-[302px] overflow-y-auto rounded-[9px] border border-[#00000033] bg-thick-material py-1.5 shadow-[inset_0_0_0_1px_#ffffff33,0_8px_40px_#0000008c] [backdrop-filter:blur(60px)_saturate(2.2)]"
          role="listbox"
        >
          {options.map((option, i) => {
            const item = option.kind === 'item' ? option.item : null;
            const playable = item !== null && (item.kind === 'song' || item.kind === 'video');
            return (
              <li
                key={option.kind === 'query' ? `q-${option.text}` : `i-${option.item.id}`}
                id={`${listId}-${i}`}
                role="option"
                aria-selected={i === active}
                className={option.kind === 'query' ? hint : `${lockup} ${playable ? lockupMenuCols : lockupCols}`}
                data-active={i === active || undefined}
                onMouseDown={(e) => e.preventDefault()}
                onMouseEnter={() => setActive(i)}
                onClick={() => pick(option)}
              >
                {option.kind === 'query' ? (
                  <>
                    <Search size={13} strokeWidth={2.4} aria-hidden="true" />
                    <span className="truncate">
                      <span className="text-primary group-data-active/option:text-white">{option.typed}</span>
                      <span>{option.rest}</span>
                    </span>
                  </>
                ) : (
                  <>
                    <div className="w-[46px]">
                      <Artwork
                        src={option.item.thumbnail}
                        displayWidth={46}
                        radius={option.item.kind === 'artist' ? '50%' : 'var(--radius-artwork-small)'}
                      />
                    </div>
                    <div className="flex min-w-0 flex-col">
                      <span className="truncate type-body">{option.item.title}</span>
                      <span className="mt-px truncate type-callout text-secondary group-data-active/option:text-white">
                        {option.item.subtitle || kindLabel(option.item.kind)}
                      </span>
                    </div>
                    {playable && item && (
                      <TrackMenu
                        track={toTrack(item)}
                        onOpenChange={onMenuOpenChange}
                        className="grid size-7 place-items-center rounded-full text-secondary opacity-0 transition-opacity duration-100 ease-in group-hover/option:opacity-100 group-data-active/option:text-white focus-visible:opacity-100 hover:bg-quinary group-data-active/option:hover:bg-white/20 data-open:opacity-100"
                      />
                    )}
                  </>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

// A suggestion row; hover or keyboard selection paints it in the key colour, white text.
const optionRow = 'group/option mx-1.5 cursor-default rounded-[3px] data-active:bg-key-bg data-active:text-white';
const hint = `${optionRow} grid grid-cols-[16px_minmax(0,1fr)] items-center p-1 type-body text-secondary`;
const lockup = `${optionRow} mt-1.5 grid items-center gap-x-2.5 p-1.5`;
const lockupCols = 'grid-cols-[46px_minmax(0,1fr)]';
const lockupMenuCols = 'grid-cols-[46px_minmax(0,1fr)_auto]';

function kindLabel(kind: MusicItem['kind']): string {
  return {
    song: 'Song',
    video: 'Video',
    album: 'Album',
    playlist: 'Playlist',
    'spotify-playlist': 'Spotify Playlist',
    'spotify-album': 'Spotify Album',
    artist: 'Artist',
    episode: 'Episode',
    podcast: 'Podcast',
    unknown: '',
  }[kind];
}
