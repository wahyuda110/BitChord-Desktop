/**
 * Resolves audio streams from manually configured BitChord HTTP Addons and Android JS Module Indexes
 * using TrackMatcher.ts, and exposes direct catalog search & lossless download resolution across enabled sources.
 */
import {
  best,
  parseTitle,
  queries,
  sharesArtist,
  strictCatalogMatch,
  type MatchCandidate,
  type MatchTarget,
} from '@/data/match/trackMatcher';
import type { Track } from '@/data/music/types';
import { getBridge } from '@/extension/bridge';
import { trackLog } from '@/playback/trackLog';
import { searchAddon, streamAddon } from './client';
import { searchJioSaavn, streamJioSaavn, type JioSaavnTrack } from './jiosaavn';
import { useAddons } from './store';
import {
  isMalformedStreamUrl,
  parseAddonStream,
  type AddonTrack,
  type AudioQualityTier,
  type ResolvedExternalStream,
  type SourceConfig,
} from './types';

const UNSUPPORTED_CODECS = /dsd|ac-?4|eac3|ec-?3|atmos|dolby/i;
const DIRECT_PREFIX = 'addon:';
const LIVE_PLAYBACK_ADDON_TIMEOUT_MS = 3200;
const PLAYBACK_MISS_TTL_MS = 10 * 60_000;

/** Negative cache for YouTube/Spotify tracks that did not match any enabled addon during live playback. */
const playbackMissCache = new Map<string, number>();

export function clearAddonPlaybackCache(videoId?: string): void {
  if (!videoId) {
    playbackMissCache.clear();
    return;
  }
  const suffix = `::${videoId}`;
  for (const key of playbackMissCache.keys()) {
    if (key.endsWith(suffix)) playbackMissCache.delete(key);
  }
}

interface DirectTrackEntry {
  sourceId: string;
  rawTrackId: string;
  streamURL?: string | null;
  track: Track;
  sourceName: string;
  qualityLabel: string | null;
}

/** Keeps direct-search addon tracks resolvable when clicked in Search or Addons quick test. */
const directTrackRegistry = new Map<string, DirectTrackEntry>();

export function isDirectAddonTrackId(videoId: string): boolean {
  return videoId.startsWith(DIRECT_PREFIX);
}

export function makeDirectTrackId(sourceId: string, rawTrackId: string): string {
  return `${DIRECT_PREFIX}${sourceId}:${encodeURIComponent(rawTrackId)}`;
}

function parseDirectTrackId(videoId: string): { sourceId: string; rawTrackId: string } | null {
  if (!videoId.startsWith(DIRECT_PREFIX)) return null;
  const rest = videoId.slice(DIRECT_PREFIX.length);
  const colon = rest.indexOf(':');
  if (colon < 0) return null;
  return {
    sourceId: rest.slice(0, colon),
    rawTrackId: decodeURIComponent(rest.slice(colon + 1)),
  };
}

function activeSources(ignoreLosslessGate = false): SourceConfig[] {
  const { sources, losslessOutput } = useAddons.getState();
  return sources.filter((s) => s.enabled && (ignoreLosslessGate || !s.requiresLosslessOutput || losslessOutput));
}

function sameVersionSet(a: Set<string>, b: Set<string>): boolean {
  return a.size === b.size && [...a].every((x) => b.has(x));
}

function fallbackPickCandidate<T extends MatchCandidate>(candidates: T[], target: MatchTarget, slackSec: number): T | null {
  const wanted = parseTitle(target.title, target.artist ?? '');
  if (!wanted.core.trim()) return null;
  const targetArtist = (target.artist ?? '').trim();

  for (const cand of candidates) {
    const got = parseTitle(cand.title, cand.artist);
    if (!got.core.trim()) continue;
    const titleOk = got.core === wanted.core;
    const versionOk = sameVersionSet(wanted.versions, got.versions);
    const artistOk = !targetArtist || sharesArtist(targetArtist, cand.artist);
    if (titleOk && versionOk && artistOk && durationWithinSlack(target.durationSec, cand.durationSec, slackSec)) {
      return cand;
    }
  }
  return null;
}

async function resolveFromHttpAddon(
  source: SourceConfig,
  rawTrackId: string,
  tier: AudioQualityTier,
  rowStreamUrl?: string | null,
  rowMeta?: { title?: string; artist?: string; artworkUrl?: string | null; durationSec?: number | null; audioQuality?: string; format?: string },
): Promise<ResolvedExternalStream | null> {
  if (rowStreamUrl && !isMalformedStreamUrl(rowStreamUrl)) {
    const parsed = parseAddonStream({
      url: rowStreamUrl,
      format: rowMeta?.format ?? '',
      audioQuality: rowMeta?.audioQuality ?? '',
    });
    if (!parsed.isEncrypted && !parsed.isDolbyAtmos && !(parsed.codec && UNSUPPORTED_CODECS.test(parsed.codec))) {
      return {
        url: parsed.url,
        transport: parsed.transport,
        codec: parsed.codec,
        bitrateKbps: parsed.bitrateKbps,
        sampleRateHz: parsed.sampleRateHz,
        bitDepth: parsed.bitDepth,
        isLossless: parsed.isLossless,
        isHiRes: parsed.isHiRes,
        sourceId: source.id,
        sourceName: source.label,
        sourceKind: 'addon',
        title: rowMeta?.title,
        artist: rowMeta?.artist,
        artworkUrl: rowMeta?.artworkUrl,
        durationSec: rowMeta?.durationSec,
      };
    }
  }

  const stream = await streamAddon(source, rawTrackId, tier);
  if (!stream) return null;
  if (stream.error && !stream.url) {
    trackLog.w(`${source.label}: ${stream.error}`);
    return null;
  }
  if (!stream.url || isMalformedStreamUrl(stream.url)) return null;
  if (stream.isEncrypted || stream.isDolbyAtmos) return null;
  if (stream.codec && UNSUPPORTED_CODECS.test(stream.codec)) return null;

  return {
    url: stream.url,
    transport: stream.transport,
    codec: stream.codec,
    bitrateKbps: stream.bitrateKbps,
    sampleRateHz: stream.sampleRateHz,
    bitDepth: stream.bitDepth,
    isLossless: stream.isLossless,
    isHiRes: stream.isHiRes,
    sourceId: source.id,
    sourceName: source.label,
    sourceKind: 'addon',
    title: rowMeta?.title,
    artist: rowMeta?.artist,
    artworkUrl: rowMeta?.artworkUrl,
    durationSec: rowMeta?.durationSec,
  };
}

async function resolveFromModuleSource(
  source: SourceConfig,
  trackKey: string,
  tier: AudioQualityTier,
  rowMeta?: { title?: string; artist?: string; artworkUrl?: string | null; durationSec?: number | null },
): Promise<ResolvedExternalStream | null> {
  const bridge = getBridge();
  if (!bridge) return null;
  const hit = await bridge.call('module.stream', {
    indexUrl: source.baseUrl,
    trackKey,
    quality: tier,
  });
  if (!hit || !hit.url || isMalformedStreamUrl(hit.url)) return null;
  if (hit.codec && UNSUPPORTED_CODECS.test(hit.codec)) return null;

  const parsed = parseAddonStream({
    url: hit.url,
    codec: hit.codec,
    mimeType: hit.mimeType,
    bitrate: hit.bitrateKbps,
    sampleRate: hit.sampleRateHz,
    bitDepth: hit.bitDepth,
    audioQuality: hit.quality,
  });
  if (parsed.isEncrypted || parsed.isDolbyAtmos) return null;

  return {
    url: parsed.url,
    transport: parsed.transport,
    codec: parsed.codec ?? hit.codec,
    bitrateKbps: parsed.bitrateKbps ?? hit.bitrateKbps,
    sampleRateHz: parsed.sampleRateHz ?? hit.sampleRateHz,
    bitDepth: parsed.bitDepth ?? hit.bitDepth,
    isLossless: parsed.isLossless,
    isHiRes: parsed.isHiRes,
    sourceId: source.id,
    sourceName: source.label,
    sourceKind: 'module',
    title: rowMeta?.title,
    artist: rowMeta?.artist,
    artworkUrl: rowMeta?.artworkUrl,
    durationSec: rowMeta?.durationSec,
  };
}

function durationWithinSlack(targetSec: number | null | undefined, candidateSec: number | null, slackSec: number): boolean {
  if (!targetSec || targetSec <= 0 || !candidateSec || candidateSec <= 0) return true;
  return Math.abs(targetSec - candidateSec) <= slackSec;
}

async function resolveDirectById(
  videoId: string,
  tier: AudioQualityTier,
): Promise<ResolvedExternalStream | null> {
  const { sources } = useAddons.getState();
  const parsedId = parseDirectTrackId(videoId);
  if (!parsedId) return null;
  const source = sources.find((s) => s.id === parsedId.sourceId);
  if (!source) return null;
  const cached = directTrackRegistry.get(videoId);
  const meta = cached
    ? {
        title: cached.track.title,
        artist: cached.track.artists.map((a) => a.name).join(', '),
        artworkUrl: cached.track.thumbnail,
        durationSec: cached.track.durationSec,
      }
    : undefined;
  if (source.kind === 'jiosaavn') {
    const stream = await streamJioSaavn(parsedId.rawTrackId);
    if (!stream) return null;
    return {
      url: stream.url,
      transport: null,
      codec: stream.codec,
      bitrateKbps: stream.bitrateKbps,
      sampleRateHz: 44_100,
      bitDepth: 16,
      isLossless: false,
      isHiRes: false,
      sourceId: source.id,
      sourceName: source.label,
      sourceKind: 'jiosaavn',
      ...meta,
    };
  }
  if (source.kind === 'module') {
    return resolveFromModuleSource(source, parsedId.rawTrackId, tier, meta);
  }
  return resolveFromHttpAddon(source, parsedId.rawTrackId, tier, cached?.streamURL, meta);
}

/**
 * Resolves a playable stream from configured Addons/Modules before YouTube fallback.
 * Returns null immediately when no enabled addons exist (zero overhead).
 */
export async function resolveExternalStream(
  videoId: string,
  hint?: Track | null,
): Promise<ResolvedExternalStream | null> {
  const { audioQuality, lengthSlackSec, useForPlayback } = useAddons.getState();

  // Case 1: Direct Addon/Module track clicked from Search or Addons page
  if (isDirectAddonTrackId(videoId)) {
    const stream = await resolveDirectById(videoId, audioQuality);
    if (stream && !stream.url.startsWith('data:')) return stream;
    return null;
  }

  // Case 2: Upgrade standard YouTube / Spotify track using user-configured Addons in priority order
  if (!useForPlayback || !hint?.title) return null;
  const active = activeSources(false);
  if (active.length === 0) return null;

  const sourcesSig = active.map((s) => `${s.id}:${s.pickedQuality ?? ''}`).join(',');
  const missKey = `${sourcesSig}::${audioQuality}::${lengthSlackSec}::${videoId}`;
  const missedAt = playbackMissCache.get(missKey);
  if (missedAt && Date.now() - missedAt < PLAYBACK_MISS_TTL_MS) {
    return null;
  }

  const artistStr = hint.artists.map((a) => a.name).join(', ');
  const target: MatchTarget = {
    title: hint.title,
    artist: artistStr,
    durationSec: hint.durationSec,
    album: hint.album?.name ?? null,
    isExplicit: hint.explicit,
  };
  const allQueries = queries(target);
  // For live playback, avoid a second uncredited title-only round-trip when artist is already known.
  const searchQueries = artistStr.trim() ? allQueries.slice(0, 1) : allQueries.slice(0, 2);
  if (searchQueries.length === 0) return null;

  const lookup = (async (): Promise<ResolvedExternalStream | null> => {
    for (const source of active) {
      try {
        const stream = await resolveTrackFromSource(source, target, searchQueries, audioQuality, lengthSlackSec, hint, false);
        if (stream && !stream.url.startsWith('data:')) {
          trackLog.i(`addon matched via ${source.label}: ${stream.codec ?? 'audio'}`, videoId);
          return stream;
        }
      } catch (err) {
        trackLog.w(`source ${source.label} skipped: ${err instanceof Error ? err.message : String(err)}`, videoId);
      }
    }
    return null;
  })();

  let timedOut = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stream = await Promise.race([
    lookup.finally(() => {
      if (timer !== undefined) clearTimeout(timer);
    }),
    new Promise<null>((resolve) => {
      timer = setTimeout(() => {
        timedOut = true;
        resolve(null);
      }, LIVE_PLAYBACK_ADDON_TIMEOUT_MS);
    }),
  ]);

  if (!stream && !timedOut) {
    playbackMissCache.set(missKey, Date.now());
  } else if (timedOut) {
    trackLog.w(`addon playback lookup exceeded ${LIVE_PLAYBACK_ADDON_TIMEOUT_MS}ms; using YouTube`, videoId);
  }

  return stream;
}

async function resolveTrackFromSource(
  source: SourceConfig,
  target: MatchTarget,
  searchQueries: string[],
  tier: AudioQualityTier,
  slackSec: number,
  hint: Track,
  forDownload: boolean,
): Promise<ResolvedExternalStream | null> {
  const artistStr = target.artist ?? '';

  if (source.kind === 'jiosaavn') {
    let rows: JioSaavnTrack[] = [];
    for (const q of searchQueries) {
      rows = await searchJioSaavn(q, 10);
      if (rows.length > 0) break;
    }
    const candidates = rows.map((r) => ({
      title: r.title,
      artist: r.artist,
      durationSec: r.durationSec,
      album: r.album || null,
      raw: r,
    }));
    let picked = forDownload ? best(candidates, target) : strictCatalogMatch(candidates, target, slackSec);
    if (picked && !durationWithinSlack(hint.durationSec, picked.durationSec, slackSec)) {
      picked = null;
    }
    if (!picked && forDownload) {
      picked = fallbackPickCandidate(candidates, target, Math.max(slackSec, 35));
    }
    if (!picked) return null;
    const saavnStream = await streamJioSaavn(picked.raw.id, picked.raw.encryptedMediaUrl, picked.raw.supports320);
    if (!saavnStream) return null;
    return {
      url: saavnStream.url,
      transport: null,
      codec: saavnStream.codec,
      bitrateKbps: saavnStream.bitrateKbps,
      sampleRateHz: 44_100,
      bitDepth: 16,
      isLossless: false,
      isHiRes: false,
      sourceId: source.id,
      sourceName: source.label,
      sourceKind: 'jiosaavn',
      title: hint.title,
      artist: artistStr,
      artworkUrl: hint.thumbnail ?? picked.raw.artworkUrl,
      durationSec: hint.durationSec ?? picked.raw.durationSec,
    };
  }

  if (source.kind === 'addon') {
    let rows: AddonTrack[] = [];
    for (const q of searchQueries) {
      rows = await searchAddon(source, q, tier, { title: hint.title, artist: artistStr });
      if (rows.length > 0) break;
    }
    const stereo = rows.filter((r) => !r.isDolbyAtmos);
    const candidates: (MatchCandidate & { raw: AddonTrack })[] = stereo.map((r) => ({
      title: r.title,
      artist: r.artist,
      durationSec: r.durationSec,
      album: r.album || null,
      raw: r,
    }));
    let picked = forDownload ? best(candidates, target) : strictCatalogMatch(candidates, target, slackSec);
    if (picked && !durationWithinSlack(hint.durationSec, picked.durationSec, slackSec)) {
      picked = null;
    }
    if (!picked && forDownload) {
      picked = fallbackPickCandidate(candidates, target, Math.max(slackSec, 35));
    }
    if (!picked) return null;
    return resolveFromHttpAddon(source, picked.raw.id, tier, picked.raw.streamURL, {
      title: hint.title,
      artist: artistStr,
      artworkUrl: hint.thumbnail ?? picked.raw.artworkUrl,
      durationSec: hint.durationSec ?? picked.raw.durationSec,
      audioQuality: picked.raw.audioQuality,
      format: picked.raw.format,
    });
  }

  const bridge = getBridge();
  if (!bridge) return null;

  let hits: Awaited<ReturnType<typeof bridge.call<'module.search'>>>['tracks'] = [];
  for (const q of searchQueries) {
    const res = await bridge.call('module.search', { indexUrl: source.baseUrl, query: q, limit: 12 });
    hits = res.tracks;
    if (hits.length > 0) break;
  }
  const candidates = hits.map((h) => ({
    title: h.title,
    artist: h.artist,
    durationSec: h.durationSec,
    album: h.album || null,
    raw: h,
  }));
  let picked = forDownload ? best(candidates, target) : strictCatalogMatch(candidates, target, slackSec);
  if (picked && !durationWithinSlack(hint.durationSec, picked.durationSec, slackSec)) {
    picked = null;
  }
  if (!picked && forDownload) {
    picked = fallbackPickCandidate(candidates, target, Math.max(slackSec, 35));
  }
  if (!picked) return null;
  return resolveFromModuleSource(source, picked.raw.trackKey, tier, {
    title: hint.title,
    artist: artistStr,
    artworkUrl: hint.thumbnail ?? picked.raw.artworkUrl,
    durationSec: hint.durationSec ?? picked.raw.durationSec,
  });
}

/**
 * Dedicated download resolver for BitChord Lossless / Hi-Res downloads:
 * - Preserves direct `addon:` IDs without clobbering to YouTube IDs.
 * - Ignores `useForPlayback` (explicit download always tries enabled addons).
 * - Accepts `data:` CMAF DASH/HLS manifests (assembled into `.flac` by desktop host).
 * - Relaxes duration slack so Music Video cuts still match studio FLAC masters.
 * - Returns per-source error diagnostics so the UI explains failures honestly.
 */
export async function resolveExternalStreamForDownload(
  track: Track,
): Promise<{ stream: ResolvedExternalStream | null; errors: string[] }> {
  const errors: string[] = [];
  const { lengthSlackSec } = useAddons.getState();

  if (isDirectAddonTrackId(track.videoId)) {
    try {
      const direct = await resolveDirectById(track.videoId, 'LOSSLESS');
      if (direct) return { stream: direct, errors };
      errors.push('Addon langsung tidak mengembalikan URL stream untuk lagu ini.');
    } catch (err) {
      errors.push(err instanceof Error ? err.message : String(err));
    }
  }

  const active = activeSources(true);
  if (active.length === 0) {
    errors.push('Belum ada BitChord Addon aktif. Aktifkan di halaman Addons.');
    return { stream: null, errors };
  }

  const artistStr = track.artists.map((a) => a.name).join(', ');
  const target: MatchTarget = {
    title: track.title,
    artist: artistStr,
    durationSec: track.durationSec,
    album: track.album?.name ?? null,
    isExplicit: track.explicit,
  };
  const searchQueries = queries(target).slice(0, 3);
  if (searchQueries.length === 0) {
    searchQueries.push(`${track.title} ${artistStr}`.trim());
  }
  const downloadSlack = Math.max(lengthSlackSec, 25);

  for (const source of active) {
    try {
      const stream = await resolveTrackFromSource(source, target, searchQueries, 'LOSSLESS', downloadSlack, track, true);
      if (stream) {
        return { stream, errors };
      }
      errors.push(`${source.label}: lagu tidak ditemukan / tidak cocok`);
    } catch (err) {
      errors.push(`${source.label}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  return { stream: null, errors };
}

export interface AddonSearchBundle {
  tracks: Track[];
  meta: Record<string, { source: string; quality: string | null }>;
}

/** Direct catalog search across all enabled Addons, Modules, and Built-in Lossless FLAC. */
export async function searchAllAddons(query: string, limit = 12): Promise<AddonSearchBundle> {
  const q = query.trim();
  if (!q) return { tracks: [], meta: {} };
  const { audioQuality } = useAddons.getState();
  const active = activeSources(false);
  if (active.length === 0) return { tracks: [], meta: {} };

  const tracks: Track[] = [];
  const meta: Record<string, { source: string; quality: string | null }> = {};

  await Promise.allSettled(
    active.map(async (source) => {
      if (source.kind === 'jiosaavn') {
        const rows = await searchJioSaavn(q, limit);
        for (const r of rows.slice(0, limit)) {
          const videoId = makeDirectTrackId(source.id, r.id);
          const track: Track = {
            videoId,
            title: r.title,
            artists: r.artist ? r.artist.split(/,\s*/).map((name) => ({ name, id: null })) : [],
            album: r.album ? { name: r.album, id: null } : null,
            durationSec: r.durationSec,
            explicit: r.explicit,
            thumbnail: r.artworkUrl,
            index: null,
            plays: null,
          };
          const qualityLabel = r.supports320 ? '320 kbps AAC' : '160 kbps AAC';
          directTrackRegistry.set(videoId, {
            sourceId: source.id,
            rawTrackId: r.id,
            track,
            sourceName: source.label,
            qualityLabel,
          });
          tracks.push(track);
          meta[videoId] = { source: source.label, quality: qualityLabel };
        }
      } else if (source.kind === 'addon') {
        const rows = await searchAddon(source, q, audioQuality);
        for (const r of rows.slice(0, limit)) {
          if (r.isDolbyAtmos) continue;
          const videoId = makeDirectTrackId(source.id, r.id);
          const track: Track = {
            videoId,
            title: r.title,
            artists: r.artist ? r.artist.split(/,\s*/).map((name) => ({ name, id: null })) : [],
            album: r.album ? { name: r.album, id: null } : null,
            durationSec: r.durationSec,
            explicit: false,
            thumbnail: r.artworkUrl,
            index: null,
            plays: null,
          };
          const qualityLabel = r.isHiRes ? 'Hi-Res' : r.audioQuality || r.format.toUpperCase() || null;
          directTrackRegistry.set(videoId, {
            sourceId: source.id,
            rawTrackId: r.id,
            streamURL: r.streamURL,
            track,
            sourceName: source.label,
            qualityLabel,
          });
          tracks.push(track);
          meta[videoId] = { source: source.label, quality: qualityLabel };
        }
      } else {
        const bridge = getBridge();
        if (!bridge) return;
        const res = await bridge.call('module.search', { indexUrl: source.baseUrl, query: q, limit });
        for (const h of res.tracks.slice(0, limit)) {
          const videoId = makeDirectTrackId(source.id, h.trackKey);
          const track: Track = {
            videoId,
            title: h.title,
            artists: h.artist ? h.artist.split(/,\s*/).map((name) => ({ name, id: null })) : [],
            album: h.album ? { name: h.album, id: null } : null,
            durationSec: h.durationSec,
            explicit: false,
            thumbnail: h.artworkUrl,
            index: null,
            plays: null,
          };
          const qualityLabel = h.audioQuality || h.format.toUpperCase() || null;
          directTrackRegistry.set(videoId, {
            sourceId: source.id,
            rawTrackId: h.trackKey,
            track,
            sourceName: `${source.label} · ${h.moduleName}`,
            qualityLabel,
          });
          tracks.push(track);
          meta[videoId] = { source: `${source.label} · ${h.moduleName}`, quality: qualityLabel };
        }
      }
    }),
  );

  return { tracks: tracks.slice(0, limit * 2), meta };
}
