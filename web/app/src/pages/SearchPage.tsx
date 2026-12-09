import {
  parseSpotifyUrlOrUri,
  type SpotifyAlbum,
  type SpotifyArtist,
  type SpotifyCatalogSearch,
  type SpotifyPlaylist,
  type SpotifyTrack,
} from '@bitchord/shared/bridge';
import { useQuery } from '@tanstack/react-query';
import { Loader2, Music2, Play, Puzzle } from 'lucide-react';
import { SiSpotify } from 'react-icons/si';
import { useSearchParams } from 'react-router';
import { PrefetchLink } from '@/components/PrefetchLink';
import { SkeletonBlock, SkeletonLine } from '@/components/Skeleton';
import { Artwork } from '@/components/music/Artwork';
import { CategoryTiles } from '@/components/music/CategoryTiles';
import { CircleLockup, SquareLockup, VideoLockup } from '@/components/music/Lockups';
import { SearchField, type SearchSourceId, type SearchSourceOption } from '@/components/music/SearchField';
import { Shelves, TrackShelf } from '@/components/music/ShelfView';
import { EmptyState, LoadError, NeedsExtension } from '@/components/music/States';
import { TrackMenu } from '@/components/music/TrackMenu';
import { formatDuration, hrefFor } from '@/components/music/links';
import { playList, playTrack, toTrack } from '@/components/music/play';
import { searchAllAddons } from '@/data/addons/resolver';
import { useAddons } from '@/data/addons/store';
import { useCategories, useSearch, useYouTubeReady } from '@/data/music/queries';
import type { MusicItem, SearchResults, Shelf, Track } from '@/data/music/types';
import { fetchSpotifyCatalog } from '@/data/spotify/api';
import { getBridge } from '@/extension/bridge';
import { useT } from '@/i18n';
import { ShelfSkeleton } from '@/skeletons/ShelfSkeleton';
import { usePlayer } from '@/state/player';

type SearchFilter = 'all' | 'songs' | 'albums' | 'playlists' | 'artists' | 'videos';

const SOURCE_STORAGE_KEY = 'bitchord:search-source';

function loadDefaultSource(): SearchSourceId {
  try {
    const raw = localStorage.getItem(SOURCE_STORAGE_KEY);
    if (raw === 'spotify' || raw === 'youtube' || raw === 'addons') return raw;
  } catch {
    // Ignore
  }
  return 'youtube';
}

function saveDefaultSource(source: SearchSourceId): void {
  try {
    localStorage.setItem(SOURCE_STORAGE_KEY, source);
  } catch {
    // Ignore
  }
}

const YOUTUBE_FILTERS: { id: SearchFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'songs', label: 'Songs' },
  { id: 'albums', label: 'Albums' },
  { id: 'playlists', label: 'Playlists' },
  { id: 'artists', label: 'Artists' },
  { id: 'videos', label: 'Videos' },
];

const SPOTIFY_FILTERS: { id: SearchFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'songs', label: 'Songs' },
  { id: 'albums', label: 'Albums' },
  { id: 'playlists', label: 'Playlists' },
  { id: 'artists', label: 'Artists' },
];

const KIND_LABEL: Record<MusicItem['kind'], string> = {
  song: 'Song',
  video: 'Video',
  album: 'Album',
  playlist: 'Playlist',
  'spotify-playlist': 'Playlist',
  'spotify-album': 'Album',
  artist: 'Artist',
  episode: 'Episode',
  podcast: 'Podcast',
  unknown: '',
};

const EMPTY_CATALOG: SpotifyCatalogSearch = { tracks: [], playlists: [], albums: [], artists: [] };

function spotifyTrackToItem(t: SpotifyTrack): MusicItem {
  return {
    kind: 'song',
    id: `spotify:${t.id}`,
    title: t.title,
    subtitle: [t.artist, t.album].filter(Boolean).join(' • '),
    artists: t.artist ? t.artist.split(', ').map((name) => ({ name, id: null })) : [],
    album: t.album ? { name: t.album, id: null } : null,
    thumbnail: t.imageUrl,
    wide: false,
    durationSec: t.durationMs > 0 ? Math.round(t.durationMs / 1000) : null,
    explicit: false,
  };
}

function spotifyPlaylistToItem(p: SpotifyPlaylist): MusicItem {
  return {
    kind: 'spotify-playlist',
    id: p.id,
    title: p.name,
    subtitle: ['Playlist', 'Spotify', p.owner].filter(Boolean).join(' • '),
    artists: p.owner ? [{ name: p.owner, id: null }] : [],
    album: null,
    thumbnail: p.imageUrl,
    wide: false,
    durationSec: null,
    explicit: false,
  };
}

function spotifyAlbumToItem(a: SpotifyAlbum): MusicItem {
  return {
    kind: 'spotify-album',
    id: a.id,
    title: a.name,
    subtitle: ['Album', a.artist, a.year].filter(Boolean).join(' • '),
    artists: a.artist ? a.artist.split(', ').map((name) => ({ name, id: null })) : [],
    album: null,
    thumbnail: a.imageUrl,
    wide: false,
    durationSec: null,
    explicit: false,
  };
}

function spotifyArtistToItem(a: SpotifyArtist): MusicItem {
  return {
    kind: 'artist',
    id: `search:${a.name}`,
    title: a.name,
    subtitle: 'Artist',
    artists: [],
    album: null,
    thumbnail: a.imageUrl,
    wide: false,
    durationSec: null,
    explicit: false,
  };
}

function spotifyCatalogToResults(
  sp: SpotifyCatalogSearch | undefined,
  directRef: ReturnType<typeof parseSpotifyUrlOrUri>,
): SearchResults {
  const catalog = sp ?? EMPTY_CATALOG;
  const songs = catalog.tracks.map(spotifyTrackToItem);
  const playlists = catalog.playlists.map(spotifyPlaylistToItem);
  const albums = catalog.albums.map(spotifyAlbumToItem);
  const artists = catalog.artists.map(spotifyArtistToItem);

  const topCandidates: MusicItem[] = [];
  if (directRef?.kind === 'playlist' && playlists[0]) topCandidates.push(playlists[0]);
  if (directRef?.kind === 'album' && albums[0]) topCandidates.push(albums[0]);
  if (songs[0]) topCandidates.push(songs[0]);
  if (playlists[0]) topCandidates.push(playlists[0]);
  if (albums[0]) topCandidates.push(albums[0]);
  if (artists[0]) topCandidates.push(artists[0]);
  if (songs[1]) topCandidates.push(songs[1]);
  if (playlists[1]) topCandidates.push(playlists[1]);

  const seen = new Set<string>();
  const top: MusicItem[] = [];
  for (const item of topCandidates) {
    const key = `${item.kind}:${item.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    top.push(item);
    if (top.length >= 6) break;
  }

  return { top, songs, albums, playlists, artists, videos: [] };
}

function shelvesFor(results: SearchResults): Shelf[] {
  const shelf = (title: string, items: MusicItem[], layout: Shelf['layout']): Shelf | null =>
    items.length ? { title, strapline: null, layout, items, seeAll: null } : null;
  return [
    shelf('Songs', results.songs, 'tracks'),
    shelf('Albums', results.albums, 'square'),
    shelf('Playlists', results.playlists, 'square'),
    shelf('Artists', results.artists, 'circle'),
    shelf('Videos', results.videos, 'video'),
  ].filter((s): s is Shelf => !!s);
}

const sectionTitle = 'mx-(--body-gutter) mt-3 type-title-2-emphasized';
const topGrid =
  'mx-(--body-gutter) mt-3 mb-8 grid grid-cols-3 gap-5 max-lg:grid-cols-2 max-[607px]:grid-cols-[minmax(0,1fr)] max-[607px]:gap-1';
const topCard = 'group/top relative rounded-[8px] bg-quinary hover:bg-quaternary';
const top =
  'grid min-h-[118px] w-full grid-cols-[90px_minmax(0,1fr)] items-center gap-x-3.5 px-3 py-3.5 text-left';
const topMenu =
  'absolute right-2 bottom-2 z-3 grid size-7 place-items-center rounded-full text-key opacity-0 transition-opacity duration-100 ease-in group-hover/top:opacity-100 focus-visible:opacity-100 hover:bg-quinary data-open:opacity-100';
const topText = 'flex min-w-0 flex-col gap-0.5';

function TopResult({ item }: { item: MusicItem }) {
  const href = hrefFor(item);
  const playable = item.kind === 'song' || item.kind === 'video';
  const subtitleParts =
    item.kind === 'spotify-playlist' || item.kind === 'spotify-album'
      ? [item.subtitle]
      : [KIND_LABEL[item.kind], item.kind === 'artist' ? null : item.artists.map((a) => a.name).join(', ')];
  const body = (
    <>
      <div className="w-[90px]">
        <Artwork
          src={item.thumbnail}
          displayWidth={90}
          radius={item.kind === 'artist' ? '50%' : 'var(--radius-artwork-small)'}
        />
      </div>
      <div className={playable ? `${topText} pr-9` : topText}>
        <span className="line-clamp-2 type-title-3">{item.title}</span>
        <span className="truncate type-callout text-secondary">{subtitleParts.filter(Boolean).join(' · ')}</span>
      </div>
    </>
  );
  return (
    <div className={topCard}>
      {href ? (
        <PrefetchLink to={href} className={top}>
          {body}
        </PrefetchLink>
      ) : (
        <button className={top} onClick={() => playTrack(item)}>
          {body}
        </button>
      )}
      {playable && <TrackMenu track={toTrack(item)} className={topMenu} />}
    </div>
  );
}

function ResultsSkeleton() {
  return (
    <div aria-busy="true">
      <div className={sectionTitle}>
        <SkeletonLine lineHeight={22} fontSize={17} width={130} />
      </div>
      <div className={topGrid} aria-hidden="true">
        {Array.from({ length: 6 }, (_, i) => (
          <div key={i} className={`${topCard} ${top}`}>
            <SkeletonBlock width={90} height={90} radius="var(--radius-artwork-small)" />
            <div className={topText}>
              <SkeletonLine lineHeight={20} fontSize={15} width="70%" />
              <SkeletonLine lineHeight={15} fontSize={12} width="40%" />
            </div>
          </div>
        ))}
      </div>
      <ShelfSkeleton kind="circle" />
      <ShelfSkeleton kind="square" />
    </div>
  );
}

function SongListSection({ items, query }: { items: MusicItem[]; query: string }) {
  const activeVideoId = usePlayer((s) => s.nowPlaying?.videoId ?? null);
  const tracks: Track[] = items.map((item) => toTrack(item));
  if (!tracks.length) {
    return <EmptyState title="No Songs" detail={`No songs found for “${query}”.`} />;
  }
  return (
    <section className="mx-(--body-gutter) mt-3 pb-8" aria-label="Songs">
      <div className="divide-y divide-white/6 overflow-hidden rounded-2xl border border-white/10 bg-white/[0.02]">
        {tracks.map((track, idx) => {
          const isCurrent = activeVideoId === track.videoId;
          return (
            <div
              key={`${track.videoId}-${idx}`}
              onClick={() => playList(tracks, idx, { source: { title: `Search: ${query}`, type: 'other' } })}
              className={`group flex cursor-pointer items-center gap-3 px-3.5 py-2.5 transition-colors hover:bg-white/[0.05] ${
                isCurrent ? 'bg-white/[0.07]' : ''
              }`}
            >
              <div className="relative grid size-11 shrink-0 place-items-center overflow-hidden rounded-lg bg-white/[0.06]">
                {track.thumbnail ? (
                  <img src={track.thumbnail} alt="" className="size-full object-cover" />
                ) : (
                  <Music2 size={16} className="text-secondary" />
                )}
                <span className="absolute inset-0 grid place-items-center bg-black/55 opacity-0 transition-opacity group-hover:opacity-100">
                  <Play size={15} fill="currentColor" className="text-white" />
                </span>
              </div>
              <div className="min-w-0 flex-1">
                <p className={`truncate type-body-emphasized ${isCurrent ? 'text-key' : 'text-primary'}`}>
                  {track.title}
                </p>
                <p className="truncate type-callout text-secondary">
                  {[track.artists.map((a) => a.name).join(', '), track.album?.name].filter(Boolean).join(' · ')}
                </p>
              </div>
              <span className="hidden font-mono text-[11px] tabular-nums text-tertiary sm:inline">
                {track.durationSec ? formatDuration(track.durationSec) : ''}
              </span>
              <TrackMenu
                track={track}
                className="grid size-8 place-items-center rounded-full text-secondary transition-colors hover:bg-white/10 hover:text-primary"
              />
            </div>
          );
        })}
      </div>
    </section>
  );
}

function MediaGridSection({
  items,
  kind,
  emptyTitle,
  query,
}: {
  items: MusicItem[];
  kind: 'square' | 'circle' | 'video';
  emptyTitle: string;
  query: string;
}) {
  if (!items.length) {
    return <EmptyState title={emptyTitle} detail={`No results found for “${query}”.`} />;
  }
  const gridCols =
    kind === 'video'
      ? 'grid-cols-3 max-lg:grid-cols-2 max-sm:grid-cols-1'
      : 'grid-cols-5 max-xl:grid-cols-4 max-lg:grid-cols-3 max-sm:grid-cols-2';
  return (
    <ul className={`mx-(--body-gutter) mt-4 mb-10 grid list-none gap-x-5 gap-y-6 p-0 ${gridCols}`}>
      {items.map((item) => (
        <li key={`${item.kind}:${item.id}`}>
          {kind === 'circle' ? (
            <CircleLockup item={item} />
          ) : kind === 'video' ? (
            <VideoLockup item={item} />
          ) : (
            <SquareLockup item={item} />
          )}
        </li>
      ))}
    </ul>
  );
}

function CatalogResultsView({
  results,
  query,
  filter,
}: {
  results: SearchResults;
  query: string;
  filter: SearchFilter;
}) {
  const hasAny =
    results.top.length > 0 ||
    results.songs.length > 0 ||
    results.albums.length > 0 ||
    results.playlists.length > 0 ||
    results.artists.length > 0 ||
    results.videos.length > 0;

  if (!hasAny) {
    return <EmptyState title="No Results" detail={`Try a new search for something other than “${query}”.`} />;
  }

  if (filter === 'songs') return <SongListSection items={results.songs} query={query} />;
  if (filter === 'albums') {
    return <MediaGridSection items={results.albums} kind="square" emptyTitle="No Albums" query={query} />;
  }
  if (filter === 'playlists') {
    return <MediaGridSection items={results.playlists} kind="square" emptyTitle="No Playlists" query={query} />;
  }
  if (filter === 'artists') {
    return <MediaGridSection items={results.artists} kind="circle" emptyTitle="No Artists" query={query} />;
  }
  if (filter === 'videos') {
    return <MediaGridSection items={results.videos} kind="video" emptyTitle="No Videos" query={query} />;
  }

  const shelves = shelvesFor(results);
  return (
    <div className="pb-6">
      {results.top.length > 0 && (
        <section aria-label="Top Results">
          <h2 className={sectionTitle}>Top Results</h2>
          <div className={topGrid}>
            {results.top.map((item) => (
              <TopResult key={`${item.kind}:${item.id}`} item={item} />
            ))}
          </div>
        </section>
      )}
      <Shelves shelves={shelves} />
    </div>
  );
}

function YouTubeResults({ query, filter }: { query: string; filter: SearchFilter }) {
  const ytSearch = useSearch(query);
  if (ytSearch.isPending && !ytSearch.data) return <ResultsSkeleton />;
  if (ytSearch.isError && !ytSearch.data) {
    return <LoadError error={ytSearch.error} onRetry={() => void ytSearch.refetch()} />;
  }
  const results = ytSearch.data ?? { top: [], artists: [], albums: [], songs: [], playlists: [], videos: [] };
  return <CatalogResultsView results={results} query={query} filter={filter} />;
}

function SpotifyResults({ query, filter }: { query: string; filter: SearchFilter }) {
  const directRef = parseSpotifyUrlOrUri(query);
  const spotifyCatalog = useQuery({
    queryKey: ['spotify', 'catalog', query],
    queryFn: async () => {
      if (!getBridge()) throw new Error('Spotify search requires BitChord Desktop.');
      return fetchSpotifyCatalog(query);
    },
    enabled: query.trim().length > 0,
    staleTime: 60_000,
    retry: false,
  });

  if (spotifyCatalog.isPending && !spotifyCatalog.data) return <ResultsSkeleton />;
  if (spotifyCatalog.isError && !spotifyCatalog.data) {
    return <LoadError error={spotifyCatalog.error} onRetry={() => void spotifyCatalog.refetch()} />;
  }
  const results = spotifyCatalogToResults(spotifyCatalog.data, directRef);
  return <CatalogResultsView results={results} query={query} filter={filter === 'videos' ? 'all' : filter} />;
}

function AddonsResults({ query }: { query: string }) {
  const enabledAddons = useAddons((s) => s.sources.filter((src) => src.enabled).length);
  const addonSearch = useQuery({
    queryKey: ['addons', 'search', query, enabledAddons],
    queryFn: () => searchAllAddons(query, 20),
    enabled: enabledAddons > 0 && query.trim().length > 0,
    staleTime: 60_000,
  });

  const tracks = addonSearch.data?.tracks ?? [];
  if (addonSearch.isFetching && tracks.length === 0) {
    return (
      <div className="mx-(--body-gutter) mt-6 flex items-center gap-2.5 type-callout text-secondary">
        <Loader2 size={16} className="animate-spin text-primary" />
        <span>Searching active addons for “{query}”…</span>
      </div>
    );
  }
  if (!tracks.length) {
    return (
      <div className="card-glass mx-(--body-gutter) mt-8 flex flex-col items-center gap-3 rounded-2xl p-8 text-center">
        <Puzzle size={22} className="text-secondary" />
        <p className="type-title-3-emphasized text-primary">No Addon Matches</p>
        <p className="max-w-[420px] type-callout text-secondary">
          No tracks matched “{query}” across your enabled manual addons.
        </p>
      </div>
    );
  }
  return (
    <div className="pb-8">
      <TrackShelf
        title="From Your Addons"
        to="/addons"
        tracks={tracks}
        source={{ title: `Addons: ${query}`, type: 'other' }}
      />
    </div>
  );
}

function Landing({ source }: { source: SearchSourceId }) {
  const t = useT();
  const categories = useCategories();
  if (source === 'spotify') {
    return (
      <div className="card-glass mx-(--body-gutter) mt-10 flex flex-col items-center gap-3 rounded-2xl border-[#1ed760]/22 bg-[linear-gradient(160deg,rgba(30,215,96,0.09)_0%,rgba(255,255,255,0.03)_100%)] px-6 py-12 text-center">
        <SiSpotify size={28} className="text-[#1ed760]" />
        <h2 className="type-title-2-emphasized text-primary">{t('searchSpotifyTitle')}</h2>
        <p className="max-w-[440px] type-callout text-secondary">{t('searchSpotifyDesc')}</p>
      </div>
    );
  }
  if (source === 'addons') {
    return (
      <div className="card-glass mx-(--body-gutter) mt-10 flex flex-col items-center gap-3 rounded-2xl px-6 py-12 text-center">
        <Puzzle size={26} className="text-primary" />
        <h2 className="type-title-2-emphasized text-primary">{t('searchAddonsTitle')}</h2>
        <p className="max-w-[440px] type-callout text-secondary">{t('searchAddonsDesc')}</p>
      </div>
    );
  }
  if (categories.isError) return <LoadError error={categories.error} onRetry={() => void categories.refetch()} />;
  if (!categories.data) {
    return (
      <div className="mx-(--body-gutter) mt-[46px] mb-8 grid grid-cols-4 gap-5" aria-busy="true">
        {Array.from({ length: 12 }, (_, i) => (
          <SkeletonBlock key={i} aspectRatio="16 / 9" radius="var(--radius-artwork-large)" />
        ))}
      </div>
    );
  }
  return <CategoryTiles groups={categories.data.map((g) => ({ ...g, title: g.title || 'Browse Categories' }))} />;
}

/** Single search bar with inline rolling YouTube / Spotify source switcher right beside the clear button. */
export default function SearchPage() {
  const t = useT();
  const { missing } = useYouTubeReady();
  const [params, setParams] = useSearchParams();
  const query = params.get('q') ?? '';
  const enabledAddons = useAddons((s) => s.sources.filter((src) => src.enabled).length);
  const directSpotifyRef = parseSpotifyUrlOrUri(query);

  const paramSource = params.get('source');
  const rawSource: SearchSourceId =
    paramSource === 'spotify' || paramSource === 'youtube' || paramSource === 'addons'
      ? paramSource
      : loadDefaultSource();
  const normalizedSource: SearchSourceId = rawSource === 'addons' && enabledAddons === 0 ? 'youtube' : rawSource;
  const effectiveSource: SearchSourceId = directSpotifyRef ? 'spotify' : normalizedSource;

  const sources: SearchSourceOption[] =
    enabledAddons > 0
      ? [
          { id: 'youtube', label: 'YouTube' },
          { id: 'spotify', label: 'Spotify' },
          { id: 'addons', label: 'Addons' },
        ]
      : [
          { id: 'youtube', label: 'YouTube' },
          { id: 'spotify', label: 'Spotify' },
        ];

  const filters = effectiveSource === 'spotify' ? SPOTIFY_FILTERS : YOUTUBE_FILTERS;
  const rawFilter = params.get('filter');
  const validFilter: SearchFilter =
    rawFilter && filters.some((f) => f.id === rawFilter) ? (rawFilter as SearchFilter) : 'all';

  const handleSourceChange = (next: SearchSourceId) => {
    saveDefaultSource(next);
    const nextParams: Record<string, string> = { source: next };
    if (query) nextParams.q = query;
    if (validFilter !== 'all' && !(next === 'spotify' && validFilter === 'videos') && next !== 'addons') {
      nextParams.filter = validFilter;
    }
    setParams(nextParams, { replace: true });
  };

  const selectFilter = (next: SearchFilter) => {
    const nextParams: Record<string, string> = { source: effectiveSource };
    if (query) nextParams.q = query;
    if (next !== 'all') nextParams.filter = next;
    setParams(nextParams, { replace: true });
  };

  const handleSearch = (q: string) => {
    const targetSource: SearchSourceId = parseSpotifyUrlOrUri(q) ? 'spotify' : effectiveSource;
    const nextParams: Record<string, string> = { source: targetSource };
    if (q) nextParams.q = q;
    if (validFilter !== 'all' && q && targetSource !== 'addons') nextParams.filter = validFilter;
    setParams(nextParams);
  };

  const placeholder =
    effectiveSource === 'spotify'
      ? t('searchSpotifyPlaceholder')
      : effectiveSource === 'addons'
        ? t('searchAddonsPlaceholder')
        : t('searchYoutubePlaceholder');

  const filterLabel = (id: SearchFilter): string => {
    switch (id) {
      case 'all':
        return t('filterAll');
      case 'songs':
        return t('filterSongs');
      case 'albums':
        return t('filterAlbums');
      case 'playlists':
        return t('filterPlaylists');
      case 'artists':
        return t('filterArtists');
      case 'videos':
        return t('filterVideos');
    }
  };

  return (
    <>
      <div
        className={`sticky top-0 z-[calc(var(--z-default)+5)] flex flex-col items-center gap-2.5 px-(--body-gutter) py-3 before:absolute before:inset-0 before:-z-1 before:bg-header-material before:[backdrop-filter:saturate(200%)_blur(24px)] ${
          query.trim().length > 0 ? 'sm:pl-14' : ''
        }`}
      >
        <SearchField
          initial={query}
          onSearch={handleSearch}
          placeholder={placeholder}
          suggestionsEnabled={effectiveSource === 'youtube'}
          source={effectiveSource}
          sources={sources}
          onSourceChange={handleSourceChange}
        />

        {query.trim().length > 0 && effectiveSource !== 'addons' && (
          <div
            role="tablist"
            aria-label="Filter results"
            className="inline-flex max-w-full items-center gap-1 overflow-x-auto rounded-full border border-white/14 bg-white/[0.06] p-1 [backdrop-filter:blur(16px)] [scrollbar-width:none]"
          >
            {filters.map((f) => {
              const active = validFilter === f.id;
              return (
                <button
                  key={f.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => selectFilter(f.id)}
                  className={`shrink-0 rounded-full px-3.5 py-1 text-[12px] font-semibold tracking-[-0.01em] transition-all ${
                    active
                      ? 'bg-white text-[#101012] shadow-[0_2px_10px_rgba(0,0,0,0.28)]'
                      : 'text-secondary hover:bg-white/[0.08] hover:text-primary'
                  }`}
                >
                  {filterLabel(f.id)}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {effectiveSource === 'youtube' && missing ? (
        <NeedsExtension what="and search YouTube Music" />
      ) : query ? (
        effectiveSource === 'spotify' ? (
          <SpotifyResults query={query} filter={validFilter} />
        ) : effectiveSource === 'addons' ? (
          <AddonsResults query={query} />
        ) : (
          <YouTubeResults query={query} filter={validFilter} />
        )
      ) : (
        <Landing source={effectiveSource} />
      )}
    </>
  );
}
