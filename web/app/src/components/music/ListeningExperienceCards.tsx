import { Play, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  computeReplaySummary,
  useListeningStats,
  type RankedItem,
  type ReplayPeriod,
} from '@/data/stats/listeningStats';
import { useYtAuth } from '@/extension/useYtAuth';
import { useT } from '@/i18n';
import { sizedArtwork } from '@/lib/artwork';
import { useDraggablePopup } from '@/lib/useDraggablePopup';
import { usePlayer } from '@/state/player';

type CardKind = 'minutes' | 'song' | 'artist' | 'album';

interface HeroCardData {
  kind: CardKind;
  label: string;
  value: string;
  detail: string;
  artworkUrl: string | null;
  gradient: string;
}

/** Pure white 3-wave BitChord emblem (matching Android ReplayCreditCard top-right mark). */
function CardBitChordLogo() {
  return (
    <svg width="34" height="22" viewBox="0 0 730 484" fill="currentColor" aria-hidden="true" className="shrink-0 text-white">
      <path d="M582.7 136.5c-44.8 25.3-131.5 48.2-217.7 48.2-86.3 0-173-22.9-217.8-48.2-21.8-12.3-49.5-4.7-61.8 17.1-12.3 21.8-4.7 49.5 17.1 61.8 60.5 34.1 161.3 60.4 262.5 60.4s202-26.3 262.4-60.4c21.8-12.3 29.4-40 17.1-61.8-12.2-21.8-40-29.4-61.8-17.1Z" />
      <path d="M542 269.2c-36.7 19.6-106.5 37.3-177 37.3-70.6 0-140.4-17.7-177.1-37.3-22.2-11.9-49.9-3.5-61.8 18.7-11.9 22.2-3.5 49.9 18.7 61.8 52.2 27.9 135.4 48.2 220.2 48.2s168-20.3 220.1-48.2c22.2-11.9 30.6-39.6 18.7-61.8-11.9-22.2-39.6-30.6-61.8-18.7Z" />
      <path d="M510 58.1c-32.7 16.5-88.3 31.1-145 31.1-56.8 0-112.4-14.6-145.1-31.1-22.4-11.3-49.7-2.4-61 20-11.3 22.4-2.4 49.7 20 61 45.7 23 113.5 41.3 186.1 41.3s140.4-18.3 186-41.3c22.4-11.3 31.3-38.6 20-61-11.3-22.4-38.6-31.3-61-20Z" />
    </svg>
  );
}

const CARD_GRADIENTS: Record<CardKind, string> = {
  minutes: 'linear-gradient(135deg, #3c1f2e 0%, #3a3f4a 52%, #201a24 100%)',
  song: 'linear-gradient(135deg, #562134 0%, #362f3b 54%, #1d151d 100%)',
  artist: 'linear-gradient(135deg, #1f5438 0%, #2c4a3e 54%, #16241d 100%)',
  album: 'linear-gradient(135deg, #5c223c 0%, #353f4e 55%, #1a1520 100%)',
};

/**
 * ISO 1.586:1 embossed credit card matching Android `ReplayCard.kt#ReplayCreditCard`.
 */
function ReplayCreditCard({
  card,
  holder,
  memberSince,
  onClick,
}: {
  card: HeroCardData;
  holder: string;
  memberSince: string;
  onClick: () => void;
}) {
  const t = useT();
  return (
    <button
      type="button"
      onClick={onClick}
      className="group relative aspect-[1.586/1] w-[328px] shrink-0 overflow-hidden rounded-[20px] border border-white/16 text-left shadow-[0_16px_38px_rgba(0,0,0,0.48)] transition-[transform,border-color,box-shadow] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] hover:-translate-y-0.5 hover:border-white/28 hover:shadow-[0_22px_48px_rgba(0,0,0,0.58)] active:scale-[0.985] max-sm:w-[292px]"
      style={{ background: card.gradient }}
    >
      {/* Artwork mesh wash (static, GPU-lightweight, matching ReplayCard.kt) */}
      {card.artworkUrl && (
        <img
          src={sizedArtwork(card.artworkUrl, 64)}
          alt=""
          referrerPolicy="no-referrer"
          className="pointer-events-none absolute inset-0 size-full scale-135 transform-gpu object-cover opacity-48 blur-[32px] saturate-150"
        />
      )}

      {/* Deepened vignette towards the embossed cardholder footer */}
      <div
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            'linear-gradient(180deg, rgba(0,0,0,0.16) 0%, rgba(0,0,0,0.30) 55%, rgba(0,0,0,0.58) 100%)',
        }}
      />
      <div className="pointer-events-none absolute inset-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.26)]" />

      {/* Card Body */}
      <div className="relative flex size-full flex-col px-[18px] py-[16px]">
        {/* Top Row: Eyebrow + White BitChord Waves */}
        <div className="flex items-start justify-between gap-2.5">
          <span className="max-w-[78%] text-[10px] leading-[13px] font-bold tracking-[0.14em] text-white/74 uppercase">
            {t('yourListeningExperience')}
          </span>
          <CardBitChordLogo />
        </div>

        {/* Center Headline Metric (Embossed Metallic Ink) */}
        <div className="my-auto pt-1">
          <p
            className="line-clamp-2 bg-[linear-gradient(180deg,#FFFFFF_0%,#F3F4F8_55%,#C9CCD6_100%)] bg-clip-text text-[26px] leading-[30px] font-extrabold tracking-[-0.02em] text-transparent"
            style={{ filter: 'drop-shadow(0 2.5px 4px rgba(0,0,0,0.6))' }}
          >
            {card.value}
          </p>
          <p className="mt-0.5 text-[10px] font-bold tracking-[0.16em] text-white/65 uppercase">
            {card.label}
          </p>
        </div>

        {/* Bottom Row: Embossed Cardholder + Member Since */}
        <div className="flex items-end justify-between gap-2.5">
          <div className="min-w-0 flex-1">
            <p
              className="truncate bg-[linear-gradient(180deg,#FFFFFF_0%,#F3F4F8_55%,#C9CCD6_100%)] bg-clip-text font-mono text-[12.5px] font-semibold tracking-[0.14em] text-transparent uppercase"
              style={{ filter: 'drop-shadow(0 2px 3px rgba(0,0,0,0.65))' }}
            >
              {holder}
            </p>
            <p className="truncate text-[11px] text-white/62">{card.detail}</p>
          </div>
          <div className="shrink-0 text-right">
            <p className="text-[7.5px] leading-[9px] font-semibold tracking-[0.09em] text-white/55 uppercase">
              {t('memberSince')}
            </p>
            <p
              className="bg-[linear-gradient(180deg,#FFFFFF_0%,#F3F4F8_55%,#C9CCD6_100%)] bg-clip-text font-mono text-[12px] font-semibold tracking-[0.13em] text-transparent"
              style={{ filter: 'drop-shadow(0 2px 3px rgba(0,0,0,0.65))' }}
            >
              {memberSince}
            </p>
          </div>
        </div>
      </div>
    </button>
  );
}

function ReplayDetailModal({
  initialTab,
  holder,
  onClose,
}: {
  initialTab: CardKind;
  holder: string;
  onClose: () => void;
}) {
  const t = useT();
  const events = useListeningStats((s) => s.events);
  const memberSinceMs = useListeningStats((s) => s.memberSinceMs);
  const [period, setPeriod] = useState<ReplayPeriod>('all');
  const [tab, setTab] = useState<'songs' | 'artists' | 'albums'>(
    initialTab === 'artist' ? 'artists' : initialTab === 'album' ? 'albums' : 'songs',
  );
  const { cardRef, onDragPointerDown } = useDraggablePopup(true);

  const summary = useMemo(
    () => computeReplaySummary(events, memberSinceMs, period),
    [events, memberSinceMs, period],
  );
  const minutes = Math.max(0, Math.round(summary.totalMs / 60_000));
  const list: RankedItem[] = tab === 'songs' ? summary.topSongs : tab === 'artists' ? summary.topArtists : summary.topAlbums;

  const periods: Array<{ id: ReplayPeriod; label: string }> = [
    { id: 'week', label: t('thisWeek') },
    { id: 'month', label: t('thisMonth') },
    { id: 'year', label: t('thisYear') },
    { id: 'all', label: t('allTime') },
  ];

  return createPortal(
    <div
      className="fixed inset-0 z-[calc(var(--z-modal)+20)] grid animate-fade place-items-center bg-black/55 p-4 backdrop-blur-[4px]"
      onPointerDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div
        ref={cardRef}
        onPointerDown={onDragPointerDown}
        role="dialog"
        aria-modal="true"
        aria-label={t('yourListeningExperience')}
        className="liquid-glass-modal flex max-h-[min(680px,calc(100vh-36px))] w-[min(520px,calc(100vw-28px))] cursor-grab flex-col overflow-hidden rounded-[22px] active:cursor-grabbing"
      >
        <header className="flex items-start justify-between gap-3 border-b border-white/10 px-5 pt-5 pb-4">
          <div className="min-w-0">
            <p className="text-[10.5px] font-bold tracking-[0.14em] text-white/60 uppercase">{t('yourListeningExperience')}</p>
            <h2 className="mt-0.5 text-[20px] font-bold text-primary">
              {minutes.toLocaleString()} {t('minutesListened')}
            </h2>
            <p className="text-[12px] text-secondary">
              {holder} · {t('playsCount', { count: summary.totalPlays })} · {t('memberSince')} {summary.memberSince}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('close')}
            className="grid size-8 shrink-0 place-items-center rounded-full bg-white/[0.08] text-secondary hover:bg-white/[0.15] hover:text-primary"
          >
            <X size={16} />
          </button>
        </header>

        {/* Period & Category Tabs */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/8 px-5 py-3">
          <div className="flex items-center gap-1 rounded-full border border-white/10 bg-white/[0.05] p-0.5">
            {periods.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => setPeriod(p.id)}
                className={`rounded-full px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                  period === p.id ? 'bg-white text-[#101012]' : 'text-secondary hover:text-primary'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1 rounded-[10px] border border-white/10 bg-white/[0.05] p-0.5">
            {(
              [
                ['songs', t('songs')],
                ['artists', t('artists')],
                ['albums', t('albums')],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setTab(id)}
                className={`rounded-[8px] px-2.5 py-1 text-[11.5px] font-semibold transition-colors ${
                  tab === id ? 'bg-white/[0.16] text-primary' : 'text-secondary hover:text-primary'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {/* Ranked List */}
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
          {list.length === 0 ? (
            <p className="py-10 text-center type-callout text-secondary">{t('listeningStatsEmpty')}</p>
          ) : (
            <ul className="flex flex-col gap-1">
              {list.map((entry, idx) => (
                <li
                  key={entry.key}
                  className="group flex items-center gap-3 rounded-xl px-2.5 py-2 transition-colors hover:bg-white/[0.06]"
                >
                  <span
                    className={`w-6 text-center font-mono text-[14px] font-extrabold ${
                      idx === 0 ? 'text-key' : 'text-white/45'
                    }`}
                  >
                    {idx + 1}
                  </span>
                  <div className="relative size-10 shrink-0 overflow-hidden rounded-lg bg-white/[0.08]">
                    {entry.artworkUrl ? (
                      <img src={sizedArtwork(entry.artworkUrl, 96)} alt="" className="size-full object-cover" />
                    ) : (
                      <div className="grid size-full place-items-center text-[14px] font-bold text-white/60">
                        {entry.title.slice(0, 1).toUpperCase()}
                      </div>
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[13.5px] font-semibold text-primary">{entry.title}</p>
                    <p className="truncate text-[11.5px] text-secondary">
                      {[
                        entry.subtitle,
                        t('minutesShort', { count: Math.max(1, Math.round(entry.ms / 60_000)) }),
                        t('playsCount', { count: Math.max(1, entry.plays) }),
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </p>
                  </div>
                  {entry.videoId && (
                    <button
                      type="button"
                      onClick={() =>
                        void usePlayer.getState().playVideo(entry.videoId!, {
                          title: entry.title,
                          artist: entry.subtitle ?? '',
                          artworkUrl: entry.artworkUrl,
                        })
                      }
                      aria-label={`Play ${entry.title}`}
                      className="grid size-8 shrink-0 place-items-center rounded-full bg-white/[0.08] text-primary opacity-0 transition-all hover:bg-key hover:text-white group-hover:opacity-100"
                    >
                      <Play size={13} fill="currentColor" className="translate-x-[1px]" />
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}

/**
 * Horizontal swipeable/scrollable "YOUR LISTENING EXPERIENCE" embossed credit cards carousel
 * matching Android `LibraryScreen.kt` + `ReplayCard.kt`.
 */
export function ListeningExperienceCards() {
  const t = useT();
  const events = useListeningStats((s) => s.events);
  const memberSinceMs = useListeningStats((s) => s.memberSinceMs);
  const ytAuth = useYtAuth();
  const [modalTab, setModalTab] = useState<CardKind | null>(null);

  const holder =
    (ytAuth.state === 'ready' && ytAuth.auth.active?.name?.trim()) || t('listener');

  const summary = useMemo(
    () => computeReplaySummary(events, memberSinceMs, 'all'),
    [events, memberSinceMs],
  );

  const cards = useMemo<HeroCardData[]>(() => {
    const minutes = Math.round(summary.totalMs / 60_000);
    const out: HeroCardData[] = [
      {
        kind: 'minutes',
        label: t('minutesListened'),
        value: minutes.toLocaleString(),
        detail: `${t('playsCount', { count: summary.totalPlays })} · ${t('allTime')}`,
        artworkUrl: summary.topSongs[0]?.artworkUrl ?? null,
        gradient: CARD_GRADIENTS.minutes,
      },
    ];
    const topSong = summary.topSongs[0];
    if (topSong) {
      out.push({
        kind: 'song',
        label: t('topSong'),
        value: topSong.title,
        detail: [topSong.subtitle, t('playsCount', { count: Math.max(1, topSong.plays) })].filter(Boolean).join(' · '),
        artworkUrl: topSong.artworkUrl,
        gradient: CARD_GRADIENTS.song,
      });
    }
    const topArtist = summary.topArtists[0];
    if (topArtist) {
      out.push({
        kind: 'artist',
        label: t('topArtist'),
        value: topArtist.title,
        detail: [
          t('minutesShort', { count: Math.max(1, Math.round(topArtist.ms / 60_000)) }),
          t('playsCount', { count: Math.max(1, topArtist.plays) }),
        ].join(' · '),
        artworkUrl: topArtist.artworkUrl,
        gradient: CARD_GRADIENTS.artist,
      });
    }
    const topAlbum = summary.topAlbums[0];
    if (topAlbum) {
      out.push({
        kind: 'album',
        label: t('topAlbum'),
        value: topAlbum.title,
        detail: [
          topAlbum.subtitle,
          t('minutesShort', { count: Math.max(1, Math.round(topAlbum.ms / 60_000)) }),
        ]
          .filter(Boolean)
          .join(' · '),
        artworkUrl: topAlbum.artworkUrl,
        gradient: CARD_GRADIENTS.album,
      });
    }
    return out;
  }, [summary, t]);

  return (
    <section aria-label={t('yourListeningExperience')} className="mb-6">
      <div className="flex gap-3.5 overflow-x-auto px-(--body-gutter) py-2 [scrollbar-width:none]">
        {cards.map((card) => (
          <ReplayCreditCard
            key={card.kind}
            card={card}
            holder={holder}
            memberSince={summary.memberSince}
            onClick={() => setModalTab(card.kind)}
          />
        ))}
      </div>
      {modalTab && (
        <ReplayDetailModal initialTab={modalTab} holder={holder} onClose={() => setModalTab(null)} />
      )}
    </section>
  );
}
