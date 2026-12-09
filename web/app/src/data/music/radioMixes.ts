import type { MusicItem } from './types';

export interface KeyedMix {
  item: MusicItem;
  englishTitle: string;
}

export interface MoodMixes {
  key: string;
  name: string;
  items: MusicItem[];
}

export interface MixSections {
  stations: MusicItem[];
  yours: MusicItem[];
  moods: MoodMixes[];
  isEmpty: boolean;
}

/** Named signature mixes in Android MixesScreen.kt fixed order. */
const SIGNATURE_MIXES = [
  'my supermix',
  'discover mix',
  'new release mix',
  'replay mix',
  'archive mix',
  'liked music',
];

const MOOD_SUPERMIX = /^(.+?)\s+supermix$/i;
const NUMBERED_MIX = /^(.+?)\s+mix\s*(\d+)$/i;

function commonPrefix(a: string, b: string): string {
  const len = Math.min(a.length, b.length);
  let i = 0;
  while (i < len && a[i] === b[i]) i++;
  return a.slice(0, i);
}

function trimTrailingNonLetters(input: string): string {
  return input.replace(/[^\p{L}]+$/u, '');
}

function moodHeading(
  englishName: string,
  members: Array<{ order: number; item: MusicItem }>,
  englishByItem: Map<MusicItem, string>,
): string {
  const shownInEnglish = members.every((m) => m.item.title.trim() === englishByItem.get(m.item));
  if (shownInEnglish) return englishName;
  const numbered = members.filter((m) => m.order > 0).map((m) => m.item.title.trim());
  let raw = '';
  if (numbered.length >= 2) {
    raw = numbered.reduce((acc, title) => commonPrefix(acc, title));
  } else if (numbered.length === 1) {
    raw = numbered[0]!;
  } else {
    raw = members[0]?.item.title.trim() ?? '';
  }
  const heading = trimTrailingNonLetters(raw);
  if (heading.length >= 2) return heading;
  return members[0]?.item.title.trim() || englishName;
}

/**
 * Exact TypeScript port of Android `MixesScreen.kt#groupMixes`:
 * Sorts YouTube Music's "Mixed for you" cards into:
 * - `stations`: named signature mixes (My Supermix, Discover Mix, New Release Mix, Replay Mix, Archive Mix, Liked Music)
 * - `yours`: personalized "My Mix 1..N" and taste mixes
 * - `moods`: per-mood shelves (Chill / Mix Santai, Feel Good, Workout, Energy, Focus...) led by each mood's Supermix.
 */
export function groupRadioMixes(mixes: readonly KeyedMix[]): MixSections {
  const seenIds = new Set<string>();
  const unique: KeyedMix[] = [];
  for (const mix of mixes) {
    const dedupeKey = mix.item.id || mix.item.title;
    if (!dedupeKey || seenIds.has(dedupeKey)) continue;
    seenIds.add(dedupeKey);
    unique.push(mix);
  }

  const stations: Array<{ rank: number; item: MusicItem }> = [];
  const yours: MusicItem[] = [];
  const moods = new Map<string, { englishName: string; members: Array<{ order: number; item: MusicItem }> }>();

  const addMood = (name: string, order: number, item: MusicItem) => {
    const key = name.toLowerCase();
    let bucket = moods.get(key);
    if (!bucket) {
      bucket = { englishName: name, members: [] };
      moods.set(key, bucket);
    }
    bucket.members.push({ order, item });
  };

  const englishByItem = new Map<MusicItem, string>();
  for (const mix of unique) {
    const key = mix.englishTitle.trim();
    englishByItem.set(mix.item, key);
    const rank = SIGNATURE_MIXES.indexOf(key.toLowerCase());
    const supermix = MOOD_SUPERMIX.exec(key);
    const numbered = NUMBERED_MIX.exec(key);
    if (rank >= 0) {
      stations.push({ rank, item: mix.item });
    } else if (supermix?.[1]) {
      addMood(supermix[1], 0, mix.item);
    } else if (numbered?.[1] && numbered[2] && numbered[1].toLowerCase() !== 'my') {
      addMood(numbered[1], Number.parseInt(numbered[2], 10), mix.item);
    } else {
      yours.push(mix.item);
    }
  }

  stations.sort((a, b) => a.rank - b.rank);
  const moodList: MoodMixes[] = [];
  for (const [key, entry] of moods.entries()) {
    const sorted = [...entry.members].sort((a, b) => a.order - b.order);
    moodList.push({
      key,
      name: moodHeading(entry.englishName, sorted, englishByItem),
      items: sorted.map((m) => m.item),
    });
  }

  const stationItems = stations.map((s) => s.item);
  return {
    stations: stationItems,
    yours,
    moods: moodList,
    isEmpty: stationItems.length === 0 && yours.length === 0 && moodList.length === 0,
  };
}
