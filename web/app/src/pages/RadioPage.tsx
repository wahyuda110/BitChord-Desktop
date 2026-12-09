import { Loader2, Play, Radio as RadioGlyph } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import { PageHeader } from '@/components/PageHeader';
import { PrefetchLink } from '@/components/PrefetchLink';
import { SquareLockup } from '@/components/music/Lockups';
import { ShelfScroller } from '@/components/music/ShelfView';
import { EmptyState, LoadError, NeedsExtension } from '@/components/music/States';
import { LIKED_MUSIC_PLAYLIST } from '@/data/music/library';
import { fetchMixTracks } from '@/data/music/api';
import { useRadioMixes, useSignedIn, useYouTubeReady } from '@/data/music/queries';
import { groupRadioMixes } from '@/data/music/radioMixes';
import type { MusicItem } from '@/data/music/types';
import { useT } from '@/i18n';
import { sizedArtwork } from '@/lib/artwork';
import { HomeSkeleton } from '@/skeletons/PageSkeletons';
import { usePlayer } from '@/state/player';

/** Pure white 3-wave BitChord emblem (matching Android `ic_logo.xml` on Radio station tiles). */
function BitChordWavesGlyph({ className = '' }: { className?: string }) {
  return (
    <svg viewBox="0 0 730 484" fill="currentColor" aria-hidden="true" className={className}>
      <path d="M582.7 136.5c-44.8 25.3-131.5 48.2-217.7 48.2-86.3 0-173-22.9-217.8-48.2-21.8-12.3-49.5-4.7-61.8 17.1-12.3 21.8-4.7 49.5 17.1 61.8 60.5 34.1 161.3 60.4 262.5 60.4s202-26.3 262.4-60.4c21.8-12.3 29.4-40 17.1-61.8-12.2-21.8-40-29.4-61.8-17.1Z" />
      <path d="M542 269.2c-36.7 19.6-106.5 37.3-177 37.3-70.6 0-140.4-17.7-177.1-37.3-22.2-11.9-49.9-3.5-61.8 18.7-11.9 22.2-3.5 49.9 18.7 61.8 52.2 27.9 135.4 48.2 220.2 48.2s168-20.3 220.1-48.2c22.2-11.9 30.6-39.6 18.7-61.8-11.9-22.2-39.6-30.6-61.8-18.7Z" />
      <path d="M510 58.1c-32.7 16.5-88.3 31.1-145 31.1-56.8 0-112.4-14.6-145.1-31.1-22.4-11.3-49.7-2.4-61 20-11.3 22.4-2.4 49.7 20 61 45.7 23 113.5 41.3 186.1 41.3s140.4-18.3 186-41.3c22.4-11.3 31.3-38.6 20-61-11.3-22.4-38.6-31.3-61-20Z" />
    </svg>
  );
}

/**
 * Square station tile matching Android `MixesScreen.kt#StationTile`:
 * blurred artwork wash (or purple-pink gradient for Liked Music), centered white BitChord waves, title at foot.
 */
function StationTile({
  item,
  busy,
  onPlay,
}: {
  item: MusicItem;
  busy: boolean;
  onPlay: () => void;
}) {
  const isLiked = item.id === LIKED_MUSIC_PLAYLIST || item.id === 'LM';
  return (
    <button
      type="button"
      onClick={onPlay}
      disabled={busy}
      className="group relative aspect-square w-full overflow-hidden rounded-[18px] border border-white/16 bg-white/[0.06] text-left shadow-[0_14px_34px_rgba(0,0,0,0.4)] transition-[transform,border-color,box-shadow] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] hover:scale-[1.03] hover:border-white/28 active:scale-[0.97] disabled:opacity-70"
    >
      {item.thumbnail && !isLiked ? (
        <img
          src={sizedArtwork(item.thumbnail, 48)}
          alt=""
          referrerPolicy="no-referrer"
          className="pointer-events-none absolute inset-0 size-full scale-150 transform-gpu object-cover blur-[22px] saturate-160"
        />
      ) : (
        <div
          className="pointer-events-none absolute inset-0"
          style={{
            background: isLiked
              ? 'linear-gradient(140deg, #7c5cff 0%, #c06cf6 52%, #f472b6 100%)'
              : 'linear-gradient(145deg, rgba(136,130,118,0.68) 0%, rgba(72,68,66,0.72) 55%, rgba(164,158,154,0.65) 100%)',
          }}
        />
      )}
      <div className="pointer-events-none absolute inset-0 bg-black/18 transition-colors group-hover:bg-black/10" />
      <div className="pointer-events-none absolute inset-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.28)]" />

      <div className="relative flex size-full flex-col">
        <div className="grid flex-1 place-items-center px-5 pt-3">
          {busy ? (
            <Loader2 size={28} className="animate-spin text-white drop-shadow-md" />
          ) : (
            <BitChordWavesGlyph className="w-[44%] text-white drop-shadow-[0_4px_14px_rgba(0,0,0,0.32)] transition-transform duration-200 group-hover:scale-108" />
          )}
        </div>
        <div className="px-3 pb-3 text-center">
          <span className="block truncate text-[13px] font-semibold tracking-[-0.01em] text-white drop-shadow-[0_1px_4px_rgba(0,0,0,0.55)]">
            {item.title}
          </span>
        </div>
      </div>

      {/* Hover play pill */}
      <span className="pointer-events-none absolute top-2.5 right-2.5 grid size-8 place-items-center rounded-full border border-white/24 bg-white/18 text-white opacity-0 shadow-lg [backdrop-filter:blur(14px)] transition-all duration-180 group-hover:opacity-100">
        <Play size={14} fill="currentColor" className="translate-x-[1px]" />
      </span>
    </button>
  );
}

/**
 * Large Mix feature card matching Android `MixesScreen.kt#FeatureCard`:
 * crisp 1:1 cover artwork over a translucent tinted glass caption band.
 */
function FeatureMixCard({
  item,
  busy,
  onPlay,
  onOpen,
}: {
  item: MusicItem;
  busy: boolean;
  onPlay: () => void;
  onOpen: () => void;
}) {
  return (
    <div className="group card-glass relative flex w-[234px] flex-col overflow-hidden rounded-[16px] shadow-[0_14px_34px_rgba(0,0,0,0.36)] hover:border-white/24">
      <button type="button" onClick={onOpen} className="relative aspect-square w-full overflow-hidden bg-white/[0.05]">
        {item.thumbnail ? (
          <img
            src={sizedArtwork(item.thumbnail, 480)}
            alt={item.title}
            referrerPolicy="no-referrer"
            className="size-full object-cover transition-transform duration-300 ease-out group-hover:scale-[1.03]"
          />
        ) : (
          <div className="grid size-full place-items-center bg-gradient-to-br from-[#ff385c]/30 to-[#312b38]">
            <RadioGlyph size={34} className="text-white/75" />
          </div>
        )}
        <span
          role="button"
          tabIndex={0}
          aria-label={`Play ${item.title}`}
          onClick={(e) => {
            e.stopPropagation();
            onPlay();
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              e.stopPropagation();
              onPlay();
            }
          }}
          className="absolute right-3 bottom-3 grid size-10 place-items-center rounded-full border border-white/26 bg-white/20 text-white opacity-0 shadow-[0_8px_22px_rgba(0,0,0,0.45)] [backdrop-filter:saturate(180%)_blur(16px)] transition-all duration-180 hover:scale-108 hover:bg-white/30 group-hover:opacity-100"
        >
          {busy ? <Loader2 size={16} className="animate-spin" /> : <Play size={16} fill="currentColor" className="translate-x-[1px]" />}
        </span>
      </button>
      <button
        type="button"
        onClick={onOpen}
        className="flex flex-1 flex-col gap-0.5 px-3.5 py-3 text-left"
      >
        <span className="truncate text-[15px] font-bold tracking-[-0.01em] text-primary">{item.title}</span>
        <span className="line-clamp-2 min-h-[32px] text-[12px] leading-[16px] text-secondary">
          {item.subtitle || 'Personalized mix'}
        </span>
      </button>
    </div>
  );
}

/** Android-parity Radio page (`MixesScreen.kt`): signature station tiles, Your Mixes carousel, and Mood Mix shelves. */
export default function RadioPage() {
  const t = useT();
  const navigate = useNavigate();
  const { missing } = useYouTubeReady();
  const signedIn = useSignedIn();
  const mixes = useRadioMixes();
  const [loadingId, setLoadingId] = useState<string | null>(null);

  const sections = useMemo(() => (mixes.data ? groupRadioMixes(mixes.data) : null), [mixes.data]);

  const startMix = async (item: MusicItem) => {
    if (loadingId) return;
    setLoadingId(item.id);
    try {
      const tracks = await fetchMixTracks(item.id);
      if (tracks.length > 0) {
        usePlayer.getState().playTracks(tracks, 0, { title: item.title, type: 'playlist', id: item.id });
      } else {
        navigate(`/playlist/${encodeURIComponent(item.id)}`);
      }
    } catch {
      navigate(`/playlist/${encodeURIComponent(item.id)}`);
    } finally {
      setLoadingId(null);
    }
  };

  if (missing) return <NeedsExtension what="and play personalized Radio mixes" />;

  if (!signedIn) {
    return (
      <div className="pb-10">
        <PageHeader title={t('radioTitle')} />
        <section className="card-glass mx-(--body-gutter) mt-6 flex flex-col items-center gap-3 rounded-2xl px-6 py-10 text-center">
          <span className="grid size-12 place-items-center rounded-2xl border border-white/16 bg-white/[0.08] text-key">
            <RadioGlyph size={24} />
          </span>
          <h2 className="type-title-2-emphasized text-primary">{t('radioSignInTitle')}</h2>
          <p className="max-w-[440px] type-callout text-secondary">{t('radioSignInDesc')}</p>
          <PrefetchLink to="/settings" className="btn-primary mt-1 h-9 px-5 text-[13px]">
            {t('openSettings')}
          </PrefetchLink>
        </section>
      </div>
    );
  }

  if (mixes.isError && !mixes.data) {
    return (
      <>
        <PageHeader title={t('radioTitle')} />
        <LoadError error={mixes.error} onRetry={() => void mixes.refetch()} />
      </>
    );
  }

  if (!sections) return <HomeSkeleton />;

  return (
    <div className="pb-12">
      <PageHeader title={t('radioTitle')} />

      {sections.isEmpty ? (
        <EmptyState title={t('radioTitle')} detail={t('noMixes')} />
      ) : (
        <div className="mt-5 flex flex-col gap-8">
          {/* Top Signature Station Grid (My Supermix, Liked Music, Discover Mix, New Release Mix...) */}
          {sections.stations.length > 0 && (
            <section className="mx-(--body-gutter)" aria-label="Stations">
              <div className="grid grid-cols-2 gap-3.5 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
                {sections.stations.map((station) => (
                  <StationTile
                    key={station.id}
                    item={station}
                    busy={loadingId === station.id}
                    onPlay={() => void startMix(station)}
                  />
                ))}
              </div>
            </section>
          )}

          {/* Your Mixes (Mix Anda) Feature Carousel */}
          {sections.yours.length > 0 && (
            <section aria-label={t('yourMixes')}>
              <div className="mx-(--body-gutter) mb-3 flex items-center justify-between">
                <h2 className="type-title-2-emphasized text-primary">{t('yourMixes')}</h2>
              </div>
              <ShelfScroller kind="square">
                {sections.yours.map((item) => (
                  <li key={item.id} className="w-[234px]!">
                    <FeatureMixCard
                      item={item}
                      busy={loadingId === item.id}
                      onPlay={() => void startMix(item)}
                      onOpen={() => navigate(`/playlist/${encodeURIComponent(item.id)}`)}
                    />
                  </li>
                ))}
              </ShelfScroller>
            </section>
          )}

          {/* Per-Mood Shelves (Chill / Mix Santai, Feel Good, Energy, Focus...) */}
          {sections.moods.map((mood) => (
            <section key={mood.key} aria-label={mood.name}>
              <div className="mx-(--body-gutter) mb-3 flex items-center justify-between">
                <h2 className="type-title-2-emphasized text-primary">{mood.name}</h2>
              </div>
              <ShelfScroller kind="square">
                {mood.items.map((item) => (
                  <li key={item.id}>
                    <SquareLockup item={item} />
                  </li>
                ))}
              </ShelfScroller>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
