import type { YTMusic, YTNodes } from 'youtubei.js/web';
import type { Candidate } from '@/playback/queue/builder';
import { getInnertube, getMusicClient, getSignedInnertube } from '@/playback/youtube/innertube';
import { getAppLanguage, getYtLanguageTag, translate } from '@/i18n';
import { best } from '@/data/match/trackMatcher';
import { isExactArtistMatch, normalizedArtistName } from '@/lib/artistCredits';
import { LIBRARY_SECTIONS, LIKED_MUSIC_PLAYLIST, type LibrarySection } from './library';
import type { KeyedMix } from './radioMixes';
import {
  mapAlbum,
  mapArtist,
  mapBrowse,
  mapCategories,
  mapHome,
  mapPlaylist,
  mapPlaylistTracks,
  mapSearch,
  mapShelves,
  mapSuggestions,
} from './mappers';
import type {
  AlbumPage,
  MusicItem,
  ArtistPage,
  BrowseLink,
  BrowsePage,
  CategoryGroup,
  PlaylistPage,
  SearchResults,
  Shelf,
  Suggestions,
  Track,
} from './types';

// The browse pages' requests, through YouTube.js's music namespace (prompt
// §5.1). Each returns a view model; continuations are passed back as opaque
// handles, so pages never see a YouTube.js object.

export interface Paged<T> {
  data: T;
  /** Fetches the next page; null when there isn't one. */
  next: (() => Promise<Paged<T>>) | null;
}

/**
 * YouTube often offers one more page than it has: the continuation comes back
 * empty and YouTube.js throws ("Continuation did not have any content"). That
 * is the end of the list, not a failure; anything else still is one.
 */
async function orEnd<T>(nextPage: () => Promise<Paged<T>>, empty: T): Promise<Paged<T>> {
  try {
    return await nextPage();
  } catch (error) {
    if (/did not have any content|no continuation/i.test(String(error))) return { data: empty, next: null };
    throw error;
  }
}

function homePage(feed: YTMusic.HomeFeed): Paged<Shelf[]> {
  return {
    data: mapHome(feed),
    next: feed.has_continuation ? () => orEnd(async () => homePage(await feed.getContinuation()), []) : null,
  };
}

export async function fetchHome(): Promise<Paged<Shelf[]>> {
  const yt = await getMusicClient();
  return homePage(await yt.music.getHomeFeed());
}

/** The New page: YouTube Music's Explore, minus its podcast and mood carousels (mappers drop those). */
export async function fetchExplore(): Promise<Shelf[]> {
  const yt = await getMusicClient();
  return mapShelves((await yt.music.getExplore()).sections);
}

/** Moods & genres, read raw because YouTube.js drops the tiles' colours. */
export async function fetchCategories(): Promise<CategoryGroup[]> {
  const yt = await getInnertube();
  const response = await yt.actions.execute('/browse', { browseId: 'FEmusic_moods_and_genres', client: 'YTMUSIC' });
  return mapCategories(response.data);
}

export async function fetchSearch(query: string): Promise<SearchResults> {
  const yt = await getMusicClient();
  return mapSearch(await yt.music.search(query));
}

/** YouTube Music's Songs shelf for [query]: what an import or a match is chosen from. */
export async function searchSongs(query: string): Promise<Track[]> {
  const yt = await getMusicClient();
  const search = await yt.music.search(query, { type: 'song' });
  const shelf = search.songs ?? search.contents?.find((c) => c.type === 'MusicShelf');
  return mapPlaylistTracks((shelf as { contents?: readonly unknown[] } | undefined)?.contents ?? []);
}

export async function fetchSuggestions(input: string): Promise<Suggestions> {
  const yt = await getInnertube();
  return mapSuggestions(await yt.music.getSearchSuggestions(input));
}

export async function fetchAlbum(id: string): Promise<AlbumPage> {
  const yt = await getMusicClient();
  return mapAlbum(id, await yt.music.getAlbum(id));
}

/** How many top songs an artist page lists, as on the phone. */
const ARTIST_TOP_SONGS = 20;

/**
 * An artist. The landing page only lists five songs, so its linked "Top
 * songs" playlist fills the list out (YtMusicRepository.artistPage); if that
 * fails, the five stand.
 */
export async function fetchArtist(id: string): Promise<ArtistPage> {
  const yt = await getMusicClient();
  const page = mapArtist(id, await yt.music.getArtist(id));
  const playlistId = page.topSongsSeeAll?.browseId;
  if (playlistId?.startsWith('VL') && page.topSongs.length < ARTIST_TOP_SONGS) {
    try {
      const { page: playlist } = await fetchPlaylist(playlistId);
      if (playlist.tracks.length > page.topSongs.length) page.topSongs = playlist.tracks.slice(0, ARTIST_TOP_SONGS);
    } catch {
      // The landing page's songs are still the right ones, just fewer.
    }
  }
  return page;
}

function playlistTracks(page: YTMusic.Playlist): Paged<Track[]> {
  return {
    data: mapPlaylistTracks(page.items),
    next: page.has_continuation ? () => orEnd(async () => playlistTracks(await page.getContinuation()), []) : null,
  };
}

/** The header and first page of tracks; `more` fetches the rest page by page. */
export async function fetchPlaylist(id: string): Promise<{ page: PlaylistPage; more: Paged<Track[]>['next'] }> {
  const yt = await getMusicClient();
  const playlist = await yt.music.getPlaylist(id);
  return { page: mapPlaylist(id, playlist), more: playlistTracks(playlist).next };
}

/** See All, moods and genres: whatever the browse id renders as. */
export async function fetchBrowse({ browseId, params }: BrowseLink): Promise<BrowsePage> {
  const yt = await getMusicClient();
  const { YTNodes } = await import('youtubei.js/web');
  const response = await yt.actions.execute('/browse', {
    browseId,
    ...(params && { params }),
    client: 'YTMUSIC',
    parse: true,
  });
  const memo = response.contents_memo;
  const sections = [
    ...(memo?.getType(YTNodes.Grid) ?? []),
    ...(memo?.getType(YTNodes.MusicCarouselShelf) ?? []),
    ...(memo?.getType(YTNodes.MusicShelf) ?? []),
    ...(memo?.getType(YTNodes.MusicPlaylistShelf) ?? []),
  ];
  const header = memo?.getType(YTNodes.MusicHeader)?.[0] ?? (response.header as unknown);
  return mapBrowse({ header, sections }, '');
}

// ---- Signed in (prompt §5.3) ------------------------------------------------------

type Raw = Record<string, unknown>;

/** Every object stored under [key], anywhere inside a raw response. */
function collect(root: unknown, key: string, out: Raw[] = []): Raw[] {
  if (Array.isArray(root)) for (const item of root) collect(item, key, out);
  else if (root && typeof root === 'object') {
    for (const [k, v] of Object.entries(root)) {
      if (k === key && v && typeof v === 'object' && !Array.isArray(v)) out.push(v as Raw);
      else collect(v, key, out);
    }
  }
  return out;
}

function runsText(node: unknown): string {
  const n = node as { runs?: { text?: string }[]; simpleText?: string } | undefined;
  return n?.runs?.map((r) => r.text ?? '').join('') ?? n?.simpleText ?? '';
}

/** One library page, a page of it at a time: grids continue as grids, song lists as song lists. */
export async function fetchLibrary(section: LibrarySection): Promise<Paged<BrowsePage>> {
  const yt = await getSignedInnertube();
  const { YTNodes } = await import('youtubei.js/web');
  const { title, browseId } = LIBRARY_SECTIONS[section];
  const response = await yt.actions.execute('/browse', { browseId, client: 'YTMUSIC', parse: true });
  const memo = response.contents_memo;
  const grids = memo?.getType(YTNodes.Grid) ?? [];
  const lists = [...(memo?.getType(YTNodes.MusicShelf) ?? []), ...(memo?.getType(YTNodes.MusicPlaylistShelf) ?? [])];
  const carousels = memo?.getType(YTNodes.MusicCarouselShelf) ?? [];
  const page = mapBrowse({ sections: [...grids, ...lists, ...carousels] }, title);
  // History is several lists ("Today", "Yesterday"); the rest is one grid or one list.
  const token = (grids[0]?.continuation ?? (lists.length === 1 ? lists[0]?.continuation : null)) || null;
  return { data: { ...page, title }, next: token ? () => orEnd(() => libraryContinuation(token, title), emptyPage(title)) : null };
}

const emptyPage = (title: string): BrowsePage => ({ title, shelves: [], grid: [], tracks: [] });

async function libraryContinuation(token: string, title: string): Promise<Paged<BrowsePage>> {
  const yt = await getSignedInnertube();
  const response = await yt.actions.execute('/browse', { continuation: token, client: 'YTMUSIC', parse: true });
  const contents = response.continuation_contents as unknown as
    | { type: string; items?: unknown[]; contents?: unknown[]; continuation?: string | null }
    | undefined;
  const section =
    contents?.type === 'GridContinuation'
      ? { type: 'Grid', items: contents.items ?? [] }
      : { type: 'MusicShelf', contents: contents?.contents ?? [] };
  const next = contents?.continuation || null;
  return {
    data: mapBrowse({ sections: [section] }, title),
    next: next ? () => orEnd(() => libraryContinuation(next, title), emptyPage(title)) : null,
  };
}

/** The user's playlists for the sidebar, in YouTube's order (most recent activity first). */
export async function fetchLibraryPlaylists(): Promise<MusicItem[]> {
  const { data } = await fetchLibrary('playlists');
  return data.grid.filter((item) => item.kind === 'playlist');
}

export type LikeStatus = 'LIKE' | 'DISLIKE' | 'INDIFFERENT';

/** The thumbs state YouTube Music shows on its player for this track. */
export async function fetchLikeStatus(videoId: string): Promise<LikeStatus> {
  const yt = await getSignedInnertube();
  const response = await yt.actions.execute('/next', { videoId, client: 'YTMUSIC' });
  const button = collect((response.data as Raw).playerOverlays, 'likeButtonRenderer')[0];
  const status = button?.likeStatus;
  return status === 'LIKE' || status === 'DISLIKE' ? status : 'INDIFFERENT';
}

/** Likes a track (it joins Liked Music) or takes the like back. */
export async function setTrackLiked(videoId: string, liked: boolean): Promise<void> {
  const yt = await getSignedInnertube();
  await yt.actions.execute(liked ? '/like/like' : '/like/removelike', { target: { videoId }, client: 'YTMUSIC' });
}

/** Dislikes a track or clears the dislike (exact Android parity). */
export async function setTrackDisliked(videoId: string, disliked: boolean): Promise<void> {
  const yt = await getSignedInnertube();
  await yt.actions.execute(disliked ? '/like/dislike' : '/like/removelike', { target: { videoId }, client: 'YTMUSIC' });
}

/** Adds an album or playlist to the library, or removes it: YouTube saves both by liking the list. */
export async function setListSaved(playlistId: string, saved: boolean): Promise<void> {
  const yt = await getSignedInnertube();
  await yt.actions.execute(saved ? '/like/like' : '/like/removelike', { target: { playlistId }, client: 'YTMUSIC' });
}

export interface PlaylistOption {
  playlistId: string;
  title: string;
}

/**
 * The playlists a track can be added to, as YouTube Music's "Save to
 * playlist" lists them. YouTube doesn't say which already hold the track
 * (adding is deduplicated instead), and its "Liked Music" entry is really a
 * like, which Favorite already does, so it's left out.
 */
export async function fetchPlaylistOptions(videoId: string): Promise<PlaylistOption[]> {
  const yt = await getSignedInnertube();
  const response = await yt.actions.execute('/playlist/get_add_to_playlist', { videoIds: [videoId], client: 'YTMUSIC' });
  return collect(response.data, 'playlistAddToOptionRenderer')
    .map((option) => ({
      playlistId: typeof option.playlistId === 'string' ? option.playlistId : '',
      title: runsText(option.title),
    }))
    .filter((option) => option.playlistId && option.playlistId !== LIKED_MUSIC_PLAYLIST && option.title);
}

export async function addToPlaylist(playlistId: string, videoId: string): Promise<void> {
  const yt = await getSignedInnertube();
  await yt.actions.execute('/browse/edit_playlist', {
    playlistId: playlistId.replace(/^VL/, ''),
    actions: [{ action: 'ACTION_ADD_VIDEO', addedVideoId: videoId, dedupeOption: 'DEDUPE_OPTION_SKIP' }],
    client: 'YTMUSIC',
  });
}

/**
 * A new private playlist holding [videoIds], as YtMusicRepository.createPlaylist
 * makes one (InnerTube `playlist/create`). Returns its id, without the VL.
 */
export async function createPlaylist(title: string, videoIds: string[], description = ''): Promise<string> {
  const yt = await getSignedInnertube();
  const response = await yt.actions.execute('/playlist/create', {
    title,
    description,
    privacyStatus: 'PRIVATE',
    videoIds,
    client: 'YTMUSIC',
  });
  const id = (response.data as { playlistId?: string } | undefined)?.playlistId;
  if (!id) throw new Error('YouTube Music did not make the playlist');
  return id;
}

// ---- AutoPlay (phase 6) -------------------------------------------------------------

/**
 * A music video rather than the catalogue song: YouTube marks each watch
 * endpoint with its type, ATV for the song and OMV/UGC for videos. (A radio
 * seeded on a video id is all videos; one seeded on a song is mostly songs.)
 */
function isMusicVideo(item: YTNodes.PlaylistPanelVideo): boolean {
  const type = (item.endpoint?.payload as { watchEndpointMusicSupportedConfigs?: { watchEndpointMusicConfig?: { musicVideoType?: string } } } | undefined)
    ?.watchEndpointMusicSupportedConfigs?.watchEndpointMusicConfig?.musicVideoType;
  return type !== undefined ? type !== 'MUSIC_VIDEO_TYPE_ATV' : !item.album;
}

/** A station, and which cut it was seeded on: a music video's station is built from music videos. */
export interface Radio {
  candidates: Candidate[];
  /** [videoId] is itself a music video, not the catalogue song. */
  seedIsVideo: boolean;
}

/**
 * The radio YouTube Music would play after [videoId]: its "RDAMVM" mix, as
 * Innertube.next asks for it on the phone. Signed in it's the user's own
 * station.
 *
 * Most rows carry both cuts of a track, and which one is taken follows what
 * is playing: a music video's station stays on music videos, a song's on the
 * catalogue cuts. The seed's own row says which of the two it is.
 */
export async function fetchRadio(videoId: string): Promise<Radio> {
  const yt = await getMusicClient();
  const panel = await yt.music.getUpNext(videoId, true);
  const rows = panel.contents as unknown as Raw[];
  const seedCut = rows.flatMap(panelCuts).find((cut) => cut.video_id === videoId);
  const seedIsVideo = seedCut ? isMusicVideo(seedCut) : false;
  return {
    candidates: rows.map((raw) => panelCandidate(raw, seedIsVideo)).filter((c): c is Candidate => c !== null),
    seedIsVideo,
  };
}

/**
 * A watch-queue row's cuts. A wrapper pairs the two cuts of one track (song
 * and music video), with either as its primary.
 */
function panelCuts(raw: Raw): YTNodes.PlaylistPanelVideo[] {
  const cuts = (raw.type === 'PlaylistPanelVideoWrapper'
    ? [raw.primary, ...((raw.counterpart as unknown[] | undefined) ?? [])]
    : [raw]) as (YTNodes.PlaylistPanelVideo | null | undefined)[];
  return cuts.filter((c): c is YTNodes.PlaylistPanelVideo => c?.type === 'PlaylistPanelVideo');
}

/** One watch-queue row as a track: the catalogue song (the cut with an album), or its music video for [wantVideo]. */
function panelCandidate(raw: Raw, wantVideo = false): Candidate | null {
  const panelVideos = panelCuts(raw);
  const item = panelVideos.find((c) => isMusicVideo(c) === wantVideo) ?? panelVideos[0];
  if (!item?.video_id) return null;
  const thumbs = [...(item.thumbnail ?? [])].sort((a, b) => b.width - a.width);
  return {
    track: {
      videoId: item.video_id,
      title: item.title?.toString() ?? '',
      artists: (item.artists ?? []).map((a) => ({ name: a.name, id: a.channel_id ?? null })),
      album: item.album ? { name: item.album.name, id: item.album.id ?? null } : null,
      durationSec: item.duration?.seconds || null,
      explicit: (item.badges ?? []).some((b) => /explicit/i.test(JSON.stringify(b))),
      thumbnail: thumbs[0]?.url ?? null,
      index: null,
      plays: null,
    },
    isVideo: isMusicVideo(item),
  };
}

// ---- Player links ---------------------------------------------------------------

/**
 * The album and artist pages a track links out to (YtMusicRepository.trackLinks).
 * Queue rows from home cards often lack them; the track's own watch-queue
 * entry always names both.
 */
export async function fetchTrackLinks(videoId: string): Promise<Track | null> {
  const yt = await getMusicClient();
  const panel = await yt.music.getUpNext(videoId, false);
  // The row holding this video, by either of its cuts; its catalogue cut names the album.
  const row = (panel.contents as unknown as Raw[]).find((raw) => panelCuts(raw).some((cut) => cut.video_id === videoId));
  return (row && panelCandidate(row)?.track) ?? null;
}

/**
 * The page of the artist called exactly [name] (YtMusicRepository.findArtistPageId):
 * a name is not an identity, so only a result that answers to it exactly is
 * opened, never the nearest one.
 */
export async function findArtistPageId(name: string): Promise<string | null> {
  if (!normalizedArtistName(name)) return null;
  const results = await fetchSearch(name);
  return [...results.top, ...results.artists].find((item) => item.kind === 'artist' && isExactArtistMatch(item.title, name))?.id ?? null;
}

export interface VersionTimeSegment {
  fromStartMs: number;
  toStartMs: number;
  durationMs: number;
}

/**
 * Exact 1:1 port of Android BitChord `VersionTimeMap.map(positionMs)`:
 * Maps playback time between an audio track and its paired music video,
 * accounting for dialogue intros, skits, and outros.
 */
export function mapVersionTimeMs(segments: readonly VersionTimeSegment[], posMs: number): number {
  if (!segments.length) return Math.max(0, posMs);
  const sorted = [...segments].sort((a, b) => a.fromStartMs - b.fromStartMs);
  for (const seg of sorted) {
    if (posMs < seg.fromStartMs) return Math.max(0, seg.toStartMs);
    if (posMs < seg.fromStartMs + seg.durationMs) {
      return Math.max(0, seg.toStartMs + (posMs - seg.fromStartMs));
    }
  }
  const last = sorted[sorted.length - 1]!;
  return Math.max(0, last.toStartMs + last.durationMs + (posMs - (last.fromStartMs + last.durationMs)));
}

function parseSegmentMap(counterpartRaw: unknown, invert: boolean): VersionTimeSegment[] | null {
  if (!counterpartRaw || typeof counterpartRaw !== 'object') return null;
  const obj = counterpartRaw as Raw;
  const segMap = (obj.segment_map ?? obj.segmentMap) as Raw | undefined;
  const rawList = Array.isArray(segMap?.segment)
    ? segMap.segment
    : Array.isArray(segMap?.segments)
      ? segMap.segments
      : Array.isArray(segMap)
        ? segMap
        : [];
  const out: VersionTimeSegment[] = [];
  for (const entry of rawList) {
    if (!entry || typeof entry !== 'object') continue;
    const s = entry as Raw;
    const primary = Number(s.primary_video_start_time_milliseconds ?? s.primaryVideoStartTimeMilliseconds);
    const counter = Number(s.counterpart_video_start_time_milliseconds ?? s.counterpartVideoStartTimeMilliseconds);
    const dur = Number(s.duration_milliseconds ?? s.durationMilliseconds);
    if (!Number.isFinite(primary) || !Number.isFinite(counter) || !Number.isFinite(dur) || dur <= 0) continue;
    out.push(
      invert
        ? { fromStartMs: counter, toStartMs: primary, durationMs: dur }
        : { fromStartMs: primary, toStartMs: counter, durationMs: dur },
    );
  }
  return out.length > 0 ? out : null;
}

function cleanTrackTitleForVersionSearch(title: string): string {
  return title
    .replace(/\s*[(\[](?:official\s*(?:music\s*)?(?:video|audio|lyric\s*video|visualizer)|lyrics?|hd|4k|mv|music\s*video|audio)[)\]]/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeTitleLoose(s: string): string {
  return s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function panelVideoToTrack(item: YTNodes.PlaylistPanelVideo): Track {
  const thumbs = [...(item.thumbnail ?? [])].sort((a, b) => b.width - a.width);
  return {
    videoId: item.video_id ?? '',
    title: item.title?.toString() ?? '',
    artists: (item.artists ?? []).map((a) => ({ name: a.name, id: a.channel_id ?? null })),
    album: item.album ? { name: item.album.name, id: item.album.id ?? null } : null,
    durationSec: item.duration?.seconds || null,
    explicit: (item.badges ?? []).some((b) => /explicit/i.test(JSON.stringify(b))),
    thumbnail: thumbs[0]?.url ?? null,
    index: null,
    plays: null,
  };
}

function musicItemToTrack(item: MusicItem): Track {
  return {
    videoId: item.id,
    title: item.title,
    artists: item.artists,
    album: item.album,
    durationSec: item.durationSec,
    explicit: item.explicit,
    thumbnail: item.thumbnail,
    index: null,
    plays: null,
  };
}

/**
 * Finds the paired Music Video or Audio cut for [track] — exact 2-stage port of Android
 * `YtMusicRepository.resolveVideo` / `resolveAudio`:
 * 1) Official YouTube Music watch-panel pairing (`getUpNext(videoId, true)` -> RDAMVM wrapper + `segmentMap`).
 * 2) Search fallback (`fetchSearch` videos / `searchSongs` audio) matched via `TrackMatcher`.
 */
export async function fetchAlternateCut(
  track: Track,
  wantVideo: boolean,
): Promise<{ track: Track; isVideo: boolean; timeSegments: VersionTimeSegment[] | null } | null> {
  if (!/^[A-Za-z0-9_-]{11}$/.test(track.videoId)) return null;

  // Stage 1: Official YouTube Music pairing (`automix=true` sends playlistId=RDAMVM<id>)
  try {
    const yt = await getMusicClient();
    const panel = await yt.music.getUpNext(track.videoId, true);
    const rows = panel.contents as unknown as Raw[];
    for (const raw of rows) {
      if (raw.type !== 'PlaylistPanelVideoWrapper') continue;
      const primary = raw.primary as YTNodes.PlaylistPanelVideo | undefined;
      const counterparts = (Array.isArray(raw.counterpart) ? raw.counterpart : []) as Array<
        YTNodes.PlaylistPanelVideo & { segment_map?: unknown; segmentMap?: unknown }
      >;
      if (!primary?.video_id) continue;

      if (primary.video_id === track.videoId) {
        const match =
          counterparts.find((c) => c?.video_id && c.video_id !== track.videoId && isMusicVideo(c) === wantVideo) ??
          counterparts.find((c) => c?.video_id && c.video_id !== track.videoId);
        if (match?.video_id) {
          return {
            track: panelVideoToTrack(match),
            isVideo: wantVideo,
            timeSegments: parseSegmentMap(match, false),
          };
        }
      } else {
        const selfAsCounter = counterparts.find((c) => c?.video_id === track.videoId);
        if (selfAsCounter && primary.video_id !== track.videoId) {
          return {
            track: panelVideoToTrack(primary),
            isVideo: wantVideo,
            timeSegments: parseSegmentMap(selfAsCounter, true),
          };
        }
      }
    }
  } catch {
    // Fall through cleanly to Stage 2 search
  }

  // Stage 2: Search fallback (Android YtMusicRepository.resolveVideo / resolveAudio)
  const cleanTitle = cleanTrackTitleForVersionSearch(track.title) || track.title;
  const artistLine = track.artists.map((a) => a.name).filter(Boolean).join(', ');
  const primaryArtist = track.artists[0]?.name ?? '';
  const query = [cleanTitle, primaryArtist].filter(Boolean).join(' ').trim();
  if (!query) return null;

  const target = {
    title: cleanTitle,
    artist: artistLine,
    durationSec: track.durationSec,
    album: track.album?.name ?? null,
  };

  try {
    let candidates: Track[] = [];
    if (wantVideo) {
      const search = await fetchSearch(query);
      const seen = new Set<string>();
      for (const item of [...search.top, ...search.videos]) {
        if (item.kind !== 'video' || !item.id || item.id === track.videoId || seen.has(item.id)) continue;
        seen.add(item.id);
        candidates.push(musicItemToTrack(item));
      }
    } else {
      const songs = await searchSongs(query);
      candidates = songs.filter((s) => s.videoId && s.videoId !== track.videoId);
    }

    if (!candidates.length) return null;

    const strictHit = best(
      candidates.map((c) => ({
        title: cleanTrackTitleForVersionSearch(c.title) || c.title,
        artist: c.artists.map((a) => a.name).join(', '),
        durationSec: c.durationSec,
        album: c.album?.name ?? null,
        explicit: c.explicit,
        track: c,
      })),
      target,
    )?.track;

    if (strictHit) {
      return { track: strictHit, isVideo: wantVideo, timeSegments: null };
    }

    // Music videos frequently have 15–120s dialogue intros/outros: allow relaxed duration drift on strong title + artist match
    const wantTitleNorm = normalizeTitleLoose(cleanTitle);
    const wantArtistNorm = normalizeTitleLoose(primaryArtist);
    const relaxedHit = candidates.find((c) => {
      const candTitle = normalizeTitleLoose(cleanTrackTitleForVersionSearch(c.title) || c.title);
      const candArtist = normalizeTitleLoose(c.artists.map((a) => a.name).join(' '));
      const titleOk =
        wantTitleNorm.length > 0 &&
        (candTitle === wantTitleNorm || candTitle.includes(wantTitleNorm) || wantTitleNorm.includes(candTitle));
      const artistOk =
        !wantArtistNorm ||
        candArtist.includes(wantArtistNorm) ||
        wantArtistNorm.includes(candArtist) ||
        normalizeTitleLoose(c.title).includes(wantArtistNorm);
      const durOk =
        !track.durationSec || !c.durationSec || Math.abs(track.durationSec - c.durationSec) <= 180;
      return titleOk && artistOk && durOk;
    });

    if (relaxedHit) {
      return { track: relaxedHit, isVideo: wantVideo, timeSegments: null };
    }
  } catch {
    return null;
  }

  return null;
}

// ---- Song Info (exact port of Android SongInfoRepository.kt) -----------------------

export interface SongCredit {
  role: string;
  names: string;
}

export interface SongInfoData {
  album: string | null;
  releaseDate: string | null;
  views: string | null;
  likes: string | null;
  comments: string | null;
  credits: SongCredit[];
  failed: boolean;
}

/** YouTube-style truncated compact count: 950 -> "950", 1234 -> "1.2K", 803000 -> "803K", 2450000 -> "2.4M". */
export function compactCount(raw: string | number): string {
  const str = String(raw).trim();
  const n = Number(str);
  if (!Number.isFinite(n) || n < 0 || !/^\d+$/.test(str)) return str;
  const units: Array<[number, string]> = [
    [1_000_000_000, 'B'],
    [1_000_000, 'M'],
    [1_000, 'K'],
  ];
  for (const [unit, suffix] of units) {
    if (n >= unit) {
      const whole = Math.floor(n / unit);
      if (whole >= 10) return `${whole}${suffix}`;
      const tenth = Math.floor(((n % unit) * 10) / unit);
      return tenth === 0 ? `${whole}${suffix}` : `${whole}.${tenth}${suffix}`;
    }
  }
  return String(Math.floor(n));
}

function extractReleaseDate(description: string | null | undefined): string | null {
  if (!description) return null;
  for (const line of description.split(/\r?\n/)) {
    const m = line.trim().match(/^Released on:\s*(\d{4}-\d{2}-\d{2})$/i);
    if (m?.[1]) return m[1];
  }
  return null;
}

function parseCreditsFromRoot(root: unknown): SongCredit[] {
  const out: SongCredit[] = [];
  const seen = new Set<string>();
  const add = (role: string, names: string) => {
    const r = role.trim();
    const n = names.replace(/\s+/g, ' ').trim();
    if (!r || !n) return;
    const key = `${r.toLowerCase()}|${n.toLowerCase()}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ role: r, names: n });
  };

  for (const section of collect(root, 'dismissableDialogContentSectionRenderer')) {
    add(runsText(section.title), runsText(section.subtitle));
  }
  if (out.length > 0) return out;

  for (const section of collect(root, 'videoDescriptionMusicSectionRenderer')) {
    for (const key of ['infoRowRenderer', 'metadataRowRenderer', 'premiumMetadataRowRenderer'] as const) {
      for (const row of collect(section, key)) {
        const role = runsText(row.title);
        const val = [
          runsText(row.defaultMetadata),
          runsText(row.expandedMetadata),
          runsText(row.contents),
          runsText(row.content),
        ]
          .filter(Boolean)
          .join(', ');
        add(role, val);
      }
    }
  }
  return out;
}

function withDigits(v: string | null | undefined): string | null {
  return v && /\d/.test(v) ? v.trim() : null;
}

/** Loads Song Info (Album, Release Date, Views, Likes, Comments, Credits) for SongInfoModal. */
export async function fetchSongInfo(track: Track): Promise<SongInfoData> {
  if (!/^[A-Za-z0-9_-]{11}$/.test(track.videoId)) {
    return {
      album: track.album?.name ?? null,
      releaseDate: null,
      views: null,
      likes: null,
      comments: null,
      credits: [],
      failed: false,
    };
  }

  let album = track.album?.name ?? null;
  let releaseDate: string | null = null;
  let views: string | null = null;
  let likes: string | null = null;
  let comments: string | null = null;
  let credits: SongCredit[] = [];
  let failed = false;

  try {
    const yt = await getMusicClient();
    const [playerRes, nextRes, creditsRes, linked] = await Promise.allSettled([
      yt.actions.execute('/player', { videoId: track.videoId, client: 'WEB' }),
      yt.actions.execute('/next', { videoId: track.videoId, client: 'WEB' }),
      yt.actions.execute('/browse', { browseId: `MPTC${track.videoId}`, client: 'YTMUSIC' }),
      track.album?.id ? Promise.resolve(track) : fetchTrackLinks(track.videoId),
    ]);

    if (playerRes.status === 'fulfilled') {
      const vd = (playerRes.value.data as { videoDetails?: { viewCount?: string; shortDescription?: string } } | undefined)?.videoDetails;
      if (vd?.viewCount && /^\d+$/.test(vd.viewCount)) views = compactCount(vd.viewCount);
      releaseDate = extractReleaseDate(vd?.shortDescription);
    }

    if (nextRes.status === 'fulfilled') {
      const data = nextRes.value.data;
      const likeVm = collect(data, 'segmentedLikeDislikeButtonViewModel')[0];
      const likeTitle = (likeVm?.likeButtonViewModel as Raw | undefined)?.likeButtonViewModel as Raw | undefined;
      const toggle = (likeTitle?.toggleButtonViewModel as Raw | undefined)?.toggleButtonViewModel as Raw | undefined;
      const defaultBtn = (toggle?.defaultButtonViewModel as Raw | undefined)?.buttonViewModel as Raw | undefined;
      const newLike = typeof defaultBtn?.title === 'string' ? defaultBtn.title : null;
      const oldBtn = collect(data, 'toggleButtonRenderer').find((b) => (b.defaultIcon as Raw | undefined)?.iconType === 'LIKE');
      const oldLike = oldBtn ? runsText(oldBtn.defaultText) : null;
      likes = withDigits(newLike) ?? withDigits(oldLike);

      const commentPanel = collect(data, 'engagementPanelSectionListRenderer').find(
        (p) => p.targetId === 'engagement-panel-comments-section' || p.panelIdentifier === 'engagement-panel-comments-section',
      );
      if (commentPanel) {
        const hdr = collect(commentPanel, 'engagementPanelTitleHeaderRenderer')[0];
        comments = withDigits(runsText(hdr?.contextualInfo));
      }
      credits = parseCreditsFromRoot(data);
    }

    if (creditsRes.status === 'fulfilled') {
      const ytmCredits = parseCreditsFromRoot(creditsRes.value.data);
      if (ytmCredits.length > 0) credits = ytmCredits;
    }

    if (linked.status === 'fulfilled' && linked.value) {
      album = album ?? linked.value.album?.name ?? null;
      if (!releaseDate && linked.value.album?.id) {
        const alb = await fetchAlbum(linked.value.album.id).catch(() => null);
        album = album ?? alb?.title ?? null;
        const yearMatch = alb?.subtitle?.match(/\b((?:19|20)\d{2})\b/);
        if (yearMatch?.[1]) releaseDate = yearMatch[1];
      }
    }
  } catch {
    failed = true;
  }

  return { album, releaseDate, views, likes, comments, credits, failed };
}

function parseRawTwoRowMixItem(renderer: Raw): MusicItem | null {
  const title = runsText(renderer.title).trim();
  if (!title) return null;
  const subtitle = runsText(renderer.subtitle).trim();
  const nav = renderer.navigationEndpoint as Raw | undefined;
  const browseId = (nav?.browseEndpoint as Raw | undefined)?.browseId;
  const watchPlId = (nav?.watchPlaylistEndpoint as Raw | undefined)?.playlistId;
  const watchEndpointPlId = (nav?.watchEndpoint as Raw | undefined)?.playlistId;
  const rawId =
    (typeof browseId === 'string' && browseId) ||
    (typeof watchPlId === 'string' && watchPlId) ||
    (typeof watchEndpointPlId === 'string' && watchEndpointPlId) ||
    '';
  if (!rawId) return null;

  const thumbs = (
    ((renderer.thumbnailRenderer as Raw | undefined)?.musicThumbnailRenderer as Raw | undefined)?.thumbnail as Raw | undefined
  )?.thumbnails as Array<{ url?: string; width?: number; height?: number }> | undefined;
  const largest = thumbs?.length
    ? [...thumbs].sort((a, b) => (b.width ?? 0) - (a.width ?? 0))[0]?.url ?? null
    : null;

  return {
    kind: 'playlist',
    id: rawId,
    title,
    subtitle,
    artists: [],
    album: null,
    thumbnail: largest,
    wide: false,
    durationSec: null,
    explicit: false,
  };
}

function extractTwoRowItemsDeep(root: unknown): MusicItem[] {
  const renderers = collect(root, 'musicTwoRowItemRenderer');
  const out: MusicItem[] = [];
  const seen = new Set<string>();
  for (const r of renderers) {
    const item = parseRawTwoRowMixItem(r);
    if (!item || seen.has(item.id)) continue;
    seen.add(item.id);
    out.push(item);
  }
  return out;
}

/**
 * Fetches YouTube Music's "Mixed for you" (`FEmusic_mixed_for_you`) with parallel English
 * title lookup when the UI is in another language (port of Android `YtMusicRepository.mixedForYouKeyed`).
 */
export async function fetchRadioMixes(): Promise<KeyedMix[]> {
  const yt = await getSignedInnertube();
  const lang = getYtLanguageTag();
  const shownPromise = yt.actions.execute('/browse', {
    browseId: 'FEmusic_mixed_for_you',
    client: 'YTMUSIC',
  });

  const englishPromise =
    lang.toLowerCase().startsWith('en')
      ? null
      : yt.actions
          .execute('/browse', {
            browseId: 'FEmusic_mixed_for_you',
            client: 'YTMUSIC',
            context: {
              client: {
                ...yt.session.context.client,
                hl: 'en',
              },
            },
          })
          .catch(() => null);

  const [shownRes, englishRes] = await Promise.all([shownPromise, englishPromise]);
  let items = extractTwoRowItemsDeep(shownRes.data);

  // Fallback: scan Home feed for personalized Mix playlists if FEmusic_mixed_for_you was empty
  if (items.length === 0) {
    try {
      const home = await fetchHome();
      const homeMixes: MusicItem[] = [];
      for (const shelf of home.data) {
        for (const it of shelf.items) {
          if (
            it.kind === 'playlist' &&
            (it.id.startsWith('RD') ||
              it.id.startsWith('VLRD') ||
              /mix|radio|replay|discover/i.test(`${shelf.title} ${it.title}`))
          ) {
            homeMixes.push(it);
          }
        }
      }
      items = homeMixes;
    } catch {
      // Keep empty list
    }
  }

  const englishItems = englishRes ? extractTwoRowItemsDeep(englishRes.data) : [];
  const englishById = new Map<string, string>();
  for (const e of englishItems) {
    englishById.set(e.id, e.title);
  }

  const keyed: KeyedMix[] = items.map((item) => ({
    item,
    englishTitle: englishById.get(item.id) ?? item.title,
  }));

  // Guarantee Liked Music station tile (matching Android Radio screenshot)
  const hasLiked = keyed.some(
    (k) =>
      k.item.id === LIKED_MUSIC_PLAYLIST ||
      k.item.id === 'LM' ||
      k.englishTitle.trim().toLowerCase() === 'liked music',
  );
  if (!hasLiked) {
    keyed.push({
      item: {
        kind: 'playlist',
        id: LIKED_MUSIC_PLAYLIST,
        title: translate(getAppLanguage(), 'likedMusic'),
        subtitle: translate(getAppLanguage(), 'autoPlaylist'),
        artists: [],
        album: null,
        thumbnail: null,
        wide: false,
        durationSec: null,
        explicit: false,
      },
      englishTitle: 'Liked Music',
    });
  }

  return keyed;
}

/** Resolves a Radio / Mix playlist id (`RD*`, `VLRD*`, `VLLM`, `PL*`) into playable tracks. */
export async function fetchMixTracks(mixId: string): Promise<Track[]> {
  const cleanId = mixId.replace(/^VL/, '');
  // RD* radio mixes work most reliably through /next watch queue; VL*/PL* through getPlaylist with /next fallback.
  if (!cleanId.startsWith('RD')) {
    try {
      const { page } = await fetchPlaylist(mixId);
      if (page.tracks.length > 0) return page.tracks;
    } catch {
      // Fall through to /next watch queue
    }
  }
  const yt = await getMusicClient();
  const res = await yt.actions.execute('/next', { playlistId: cleanId, client: 'YTMUSIC' });
  const rows = collect(res.data, 'playlistPanelVideoRenderer');
  const tracks: Track[] = [];
  for (const r of rows) {
    const videoId = typeof r.videoId === 'string' ? r.videoId : '';
    if (!videoId) continue;
    const title = runsText(r.title).trim();
    const byline = runsText(r.longBylineText) || runsText(r.shortBylineText);
    const artistPart = byline.split('•')[0]?.trim() ?? '';
    const thumbs = ((r.thumbnail as Raw | undefined)?.thumbnails as Array<{ url?: string; width?: number }> | undefined) ?? [];
    const thumb = [...thumbs].sort((a, b) => (b.width ?? 0) - (a.width ?? 0))[0]?.url ?? null;
    const lenText = runsText(r.lengthText).trim();
    const parts = lenText.split(':').map((n) => Number.parseInt(n, 10));
    const durationSec =
      parts.length === 2 && parts.every(Number.isFinite)
        ? parts[0]! * 60 + parts[1]!
        : parts.length === 3 && parts.every(Number.isFinite)
          ? parts[0]! * 3600 + parts[1]! * 60 + parts[2]!
          : null;
    tracks.push({
      videoId,
      title: title || videoId,
      artists: artistPart ? artistPart.split(/\s*,\s*|\s*&\s*/).map((name) => ({ name, id: null })) : [],
      album: null,
      durationSec,
      explicit: false,
      thumbnail: thumb,
      index: null,
      plays: null,
    });
  }
  return tracks;
}
