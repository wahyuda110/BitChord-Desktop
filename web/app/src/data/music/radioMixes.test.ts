import { describe, expect, it } from 'vitest';
import { groupRadioMixes, type KeyedMix } from './radioMixes';
import { computeReplaySummary, type PlayEvent } from '@/data/stats/listeningStats';
import { APP_LANGUAGES, translate } from '@/i18n';

function mkMix(id: string, title: string, englishTitle: string): KeyedMix {
  return {
    englishTitle,
    item: {
      kind: 'playlist',
      id,
      title,
      subtitle: 'Denny Caknan, Fourtwnty',
      artists: [],
      album: null,
      thumbnail: null,
      wide: false,
      durationSec: null,
      explicit: false,
    },
  };
}

describe('Radio groupRadioMixes (Android MixesScreen parity)', () => {
  it('groups localized Indonesian mixes into Stations, Your Mixes, and Mood shelves using English keys', () => {
    const mixes: KeyedMix[] = [
      mkMix('VLLM', 'Musik yang Disukai', 'Liked Music'),
      mkMix('RDTMAK1', 'Mix Favorit Saya', 'My Supermix'),
      mkMix('RDTMAK2', 'Mix Saya 1', 'My Mix 1'),
      mkMix('RDTMAK3', 'Supermix Santai', 'Chill Supermix'),
      mkMix('RDTMAK4', 'Mix Santai 1', 'Chill Mix 1'),
      mkMix('RDTMAK5', 'Mix Santai 2', 'Chill Mix 2'),
    ];
    const grouped = groupRadioMixes(mixes);
    expect(grouped.stations.map((s) => s.title)).toEqual(['Mix Favorit Saya', 'Musik yang Disukai']);
    expect(grouped.yours.map((s) => s.title)).toEqual(['Mix Saya 1']);
    expect(grouped.moods).toHaveLength(1);
    expect(grouped.moods[0]?.name).toBe('Mix Santai');
    expect(grouped.moods[0]?.items.map((m) => m.title)).toEqual(['Supermix Santai', 'Mix Santai 1', 'Mix Santai 2']);
  });
});

describe('Listening Experience stats & i18n', () => {
  it('ranks top songs, artists, and albums from recorded listening events', () => {
    const now = Date.UTC(2026, 11, 9);
    const events: PlayEvent[] = [
      {
        videoId: 'v1',
        title: 'Negoro Angin',
        artist: 'Denny Caknan',
        artistId: null,
        album: 'Negoro Angin',
        albumId: null,
        artworkUrl: null,
        ms: 15 * 60_000,
        plays: 3,
        at: now - 1000,
      },
      {
        videoId: 'v2',
        title: 'Mangu',
        artist: 'Fourtwnty',
        artistId: null,
        album: 'Mangu',
        albumId: null,
        artworkUrl: null,
        ms: 6 * 60_000,
        plays: 2,
        at: now - 2000,
      },
    ];
    const summary = computeReplaySummary(events, Date.UTC(2026, 10, 15), 'all', now);
    expect(summary.totalPlays).toBe(5);
    expect(summary.topSongs[0]?.title).toBe('Negoro Angin');
    expect(summary.topArtists[0]?.title).toBe('Denny Caknan');
    expect(summary.topAlbums[0]?.title).toBe('Negoro Angin');
    expect(summary.memberSince).toBe('11/26');
  });

  it('supports 20 languages with English default and Indonesian translations', () => {
    expect(APP_LANGUAGES.length).toBeGreaterThanOrEqual(20);
    expect(APP_LANGUAGES[0]?.code).toBe('en');
    expect(translate('en', 'library')).toBe('Library');
    expect(translate('id', 'library')).toBe('Perpustakaan');
    expect(translate('id', 'yourListeningExperience')).toBe('Pengalaman Mendengarkan Anda');
    expect(translate('ja', 'radio')).toBe('ラジオ');
  });
});
