import { create } from 'zustand';
import type { Track } from '@/data/music/types';

export type ReplayPeriod = 'week' | 'month' | 'year' | 'all';

export interface PlayEvent {
  videoId: string;
  title: string;
  artist: string;
  artistId: string | null;
  album: string | null;
  albumId: string | null;
  artworkUrl: string | null;
  ms: number;
  plays: number;
  at: number;
}

export interface RankedItem {
  key: string;
  title: string;
  subtitle: string | null;
  artworkUrl: string | null;
  ms: number;
  plays: number;
  videoId?: string;
}

export interface ReplaySummary {
  period: ReplayPeriod;
  totalMs: number;
  totalPlays: number;
  topSongs: RankedItem[];
  topArtists: RankedItem[];
  topAlbums: RankedItem[];
  memberSince: string;
}

interface PersistedStats {
  version: 1;
  memberSinceMs: number;
  seededFromHistory: boolean;
  events: PlayEvent[];
}

const STORAGE_KEY = 'bitchord:listening-stats-v1';
const MAX_EVENTS = 1200;

function formatMemberSince(ts: number): string {
  const d = new Date(ts);
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yy = String(d.getFullYear()).slice(-2);
  return `${mm}/${yy}`;
}

function loadStats(): PersistedStats {
  const now = Date.now();
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null') as Partial<PersistedStats> | null;
    if (raw && raw.version === 1 && Array.isArray(raw.events)) {
      return {
        version: 1,
        memberSinceMs: typeof raw.memberSinceMs === 'number' && raw.memberSinceMs > 0 ? raw.memberSinceMs : now,
        seededFromHistory: Boolean(raw.seededFromHistory),
        events: raw.events.filter((e): e is PlayEvent => Boolean(e && typeof e.videoId === 'string' && typeof e.title === 'string')),
      };
    }
  } catch {
    // Ignore corrupt or unavailable storage.
  }
  return { version: 1, memberSinceMs: now, seededFromHistory: false, events: [] };
}

function saveStats(data: PersistedStats): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  } catch {
    // Ignore storage quota errors.
  }
}

interface ListeningStatsState {
  memberSinceMs: number;
  seededFromHistory: boolean;
  events: PlayEvent[];
  recordTick: (
    track: {
      videoId: string;
      title: string;
      artist: string;
      artistId?: string | null;
      album?: string | null;
      albumId?: string | null;
      artworkUrl?: string | null;
    },
    deltaMs: number,
    countAsNewPlay: boolean,
  ) => void;
  seedFromRecentTracks: (tracks: readonly Track[]) => void;
}

const initial = loadStats();

export const useListeningStats = create<ListeningStatsState>()((set, get) => ({
  memberSinceMs: initial.memberSinceMs,
  seededFromHistory: initial.seededFromHistory,
  events: initial.events,

  recordTick(track, deltaMs, countAsNewPlay) {
    if (!track.videoId || !track.title || deltaMs <= 0) return;
    const now = Date.now();
    const todayKey = new Date(now).toISOString().slice(0, 10);

    set((s) => {
      const events = [...s.events];
      // Merge into today's bucket for the same videoId to keep storage compact while preserving date granularity
      const existingIdx = events.findIndex(
        (e) => e.videoId === track.videoId && new Date(e.at).toISOString().slice(0, 10) === todayKey,
      );
      if (existingIdx >= 0) {
        const prev = events[existingIdx]!;
        events[existingIdx] = {
          ...prev,
          title: track.title || prev.title,
          artist: track.artist || prev.artist,
          artistId: track.artistId ?? prev.artistId,
          album: track.album ?? prev.album,
          albumId: track.albumId ?? prev.albumId,
          artworkUrl: track.artworkUrl ?? prev.artworkUrl,
          ms: prev.ms + deltaMs,
          plays: prev.plays + (countAsNewPlay ? 1 : 0),
          at: now,
        };
      } else {
        events.push({
          videoId: track.videoId,
          title: track.title,
          artist: track.artist || 'Unknown Artist',
          artistId: track.artistId ?? null,
          album: track.album ?? null,
          albumId: track.albumId ?? null,
          artworkUrl: track.artworkUrl ?? null,
          ms: deltaMs,
          plays: countAsNewPlay ? 1 : 0,
          at: now,
        });
      }

      const trimmed = events.length > MAX_EVENTS ? events.slice(events.length - MAX_EVENTS) : events;
      const memberSinceMs = Math.min(s.memberSinceMs, now);
      saveStats({ version: 1, memberSinceMs, seededFromHistory: s.seededFromHistory, events: trimmed });
      return { events: trimmed, memberSinceMs };
    });
  },

  seedFromRecentTracks(tracks) {
    const state = get();
    if (state.seededFromHistory || state.events.length > 0 || tracks.length === 0) return;
    const now = Date.now();
    const seeded: PlayEvent[] = [];
    const seen = new Map<string, PlayEvent>();

    tracks.slice(0, 40).forEach((t, idx) => {
      if (!t.videoId || !t.title) return;
      const durMs = t.durationSec && t.durationSec > 0 ? t.durationSec * 1000 : 210_000;
      const artist = t.artists.map((a) => a.name).join(', ') || 'Unknown Artist';
      const existing = seen.get(t.videoId);
      if (existing) {
        existing.plays += 1;
        existing.ms += durMs;
      } else {
        const entry: PlayEvent = {
          videoId: t.videoId,
          title: t.title,
          artist,
          artistId: t.artists[0]?.id ?? null,
          album: t.album?.name ?? null,
          albumId: t.album?.id ?? null,
          artworkUrl: t.thumbnail ?? null,
          ms: durMs,
          plays: 1,
          at: now - idx * 3600_000,
        };
        seen.set(t.videoId, entry);
        seeded.push(entry);
      }
    });

    if (seeded.length === 0) return;
    saveStats({
      version: 1,
      memberSinceMs: state.memberSinceMs,
      seededFromHistory: true,
      events: seeded,
    });
    set({ events: seeded, seededFromHistory: true });
  },
}));

function periodCutoffMs(period: ReplayPeriod, now = Date.now()): number {
  if (period === 'all') return 0;
  const d = new Date(now);
  if (period === 'week') return now - 7 * 86_400_000;
  if (period === 'month') return new Date(d.getFullYear(), d.getMonth(), 1).getTime();
  return new Date(d.getFullYear(), 0, 1).getTime();
}

export function computeReplaySummary(
  events: readonly PlayEvent[],
  memberSinceMs: number,
  period: ReplayPeriod = 'all',
  now = Date.now(),
): ReplaySummary {
  const cutoff = periodCutoffMs(period, now);
  const filtered = cutoff > 0 ? events.filter((e) => e.at >= cutoff) : events;

  let totalMs = 0;
  let totalPlays = 0;
  const songs = new Map<string, RankedItem>();
  const artists = new Map<string, RankedItem>();
  const albums = new Map<string, RankedItem>();

  for (const e of filtered) {
    totalMs += e.ms;
    totalPlays += e.plays;

    const songKey = e.videoId;
    const prevSong = songs.get(songKey);
    if (prevSong) {
      prevSong.ms += e.ms;
      prevSong.plays += e.plays;
      if (!prevSong.artworkUrl && e.artworkUrl) prevSong.artworkUrl = e.artworkUrl;
    } else {
      songs.set(songKey, {
        key: songKey,
        videoId: e.videoId,
        title: e.title,
        subtitle: e.artist,
        artworkUrl: e.artworkUrl,
        ms: e.ms,
        plays: e.plays,
      });
    }

    const primaryArtist = e.artist.split(/\s*(?:,|&|feat\.|ft\.)\s*/i)[0]?.trim() || e.artist;
    if (primaryArtist && primaryArtist !== 'Unknown Artist') {
      const aKey = primaryArtist.toLowerCase();
      const prevArtist = artists.get(aKey);
      if (prevArtist) {
        prevArtist.ms += e.ms;
        prevArtist.plays += e.plays;
        if (!prevArtist.artworkUrl && e.artworkUrl) prevArtist.artworkUrl = e.artworkUrl;
      } else {
        artists.set(aKey, {
          key: aKey,
          title: primaryArtist,
          subtitle: null,
          artworkUrl: e.artworkUrl,
          ms: e.ms,
          plays: e.plays,
        });
      }
    }

    const albumTitle = e.album?.trim() || e.title;
    if (albumTitle) {
      const albKey = `${albumTitle.toLowerCase()}|${primaryArtist.toLowerCase()}`;
      const prevAlb = albums.get(albKey);
      if (prevAlb) {
        prevAlb.ms += e.ms;
        prevAlb.plays += e.plays;
        if (!prevAlb.artworkUrl && e.artworkUrl) prevAlb.artworkUrl = e.artworkUrl;
      } else {
        albums.set(albKey, {
          key: albKey,
          title: albumTitle,
          subtitle: primaryArtist || null,
          artworkUrl: e.artworkUrl,
          ms: e.ms,
          plays: e.plays,
        });
      }
    }
  }

  const byRank = (a: RankedItem, b: RankedItem) => b.ms - a.ms || b.plays - a.plays;
  return {
    period,
    totalMs,
    totalPlays: Math.max(totalPlays, filtered.length > 0 ? filtered.length : 0),
    topSongs: [...songs.values()].sort(byRank).slice(0, 10),
    topArtists: [...artists.values()].sort(byRank).slice(0, 10),
    topAlbums: [...albums.values()].sort(byRank).slice(0, 10),
    memberSince: formatMemberSince(memberSinceMs),
  };
}

export interface PlayerStatsSnapshot {
  status: string;
  nowPlaying: {
    videoId: string;
    title: string;
    artist: string;
    artworkUrl: string | null;
  } | null;
  queue: ReadonlyArray<{ track: Track }>;
  index: number;
}

/**
 * Lightweight 5-second local listening recorder (works for YouTube, Spotify, Addons, Downloads & Local Music).
 */
export function startListeningStatsRecorder(getPlayerState: () => PlayerStatsSnapshot): () => void {
  const TICK_MS = 5_000;
  let activeVideoId: string | null = null;
  let elapsedOnTrackMs = 0;
  let playCounted = false;

  const timer = window.setInterval(() => {
    const { status, nowPlaying, queue, index } = getPlayerState();
    if (status !== 'playing' || !nowPlaying) return;

    if (nowPlaying.videoId !== activeVideoId) {
      activeVideoId = nowPlaying.videoId;
      elapsedOnTrackMs = 0;
      playCounted = false;
    }

    elapsedOnTrackMs += TICK_MS;
    const shouldCountPlay = !playCounted && elapsedOnTrackMs >= 15_000;
    if (shouldCountPlay) playCounted = true;

    const queueTrack = queue[index]?.track;
    useListeningStats.getState().recordTick(
      {
        videoId: nowPlaying.videoId,
        title: nowPlaying.title,
        artist: nowPlaying.artist,
        artistId: queueTrack?.artists[0]?.id ?? null,
        album: queueTrack?.album?.name ?? null,
        albumId: queueTrack?.album?.id ?? null,
        artworkUrl: nowPlaying.artworkUrl,
      },
      TICK_MS,
      shouldCountPlay,
    );
  }, TICK_MS);

  return () => window.clearInterval(timer);
}
