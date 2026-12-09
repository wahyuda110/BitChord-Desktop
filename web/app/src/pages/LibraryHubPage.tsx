import { useMutation } from '@tanstack/react-query';
import { ChevronRight, Download, Folder, History, Plus, ThumbsUp, User, X } from 'lucide-react';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { SiSpotify } from 'react-icons/si';
import { useNavigate } from 'react-router';
import { PrefetchLink } from '@/components/PrefetchLink';
import { ListeningExperienceCards } from '@/components/music/ListeningExperienceCards';
import { CircleLockup, SquareLockup } from '@/components/music/Lockups';
import { ShelfScroller, TrackShelf } from '@/components/music/ShelfView';
import { createPlaylist } from '@/data/music/api';
import { LIKED_MUSIC_PLAYLIST } from '@/data/music/library';
import { useMornye, vaultTrackToPlayerTrack } from '@/data/mornye/store';
import { useLibrary, useLibraryPlaylists, useSignedIn } from '@/data/music/queries';
import type { MusicItem } from '@/data/music/types';
import { useListeningStats } from '@/data/stats/listeningStats';
import { useSpotifySignedIn } from '@/extension/useSpotifyAuth';
import { useYtAuth } from '@/extension/useYtAuth';
import { useT } from '@/i18n';
import { useDraggablePopup } from '@/lib/useDraggablePopup';

interface FolderLinkRow {
  to: string;
  title: string;
  subtitle: string;
  count?: number;
  icon: ReactNode;
}

/** Plain Android-style hairline folder rows (Downloads, Local Music, Spotify). */
function LibraryLinkList({ rows }: { rows: FolderLinkRow[] }) {
  return (
    <section aria-label="Library folders" className="mx-(--body-gutter) mb-7 flex flex-col">
      {rows.map((row, idx) => (
        <div key={row.to}>
          <PrefetchLink
            to={row.to}
            className="group flex min-h-[54px] items-center gap-4 rounded-xl px-2 py-2 transition-colors hover:bg-white/[0.05] active:bg-white/[0.08]"
          >
            <span className="grid size-6 shrink-0 place-items-center text-white/90">{row.icon}</span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-[15px] font-medium text-primary">{row.title}</p>
            </div>
            {row.count !== undefined && row.count > 0 && (
              <span className="rounded-full bg-white/[0.08] px-2 py-0.5 font-mono text-[11px] tabular-nums text-secondary">
                {row.count}
              </span>
            )}
            <ChevronRight
              size={18}
              className="shrink-0 text-tertiary transition-transform group-hover:translate-x-0.5 group-hover:text-secondary"
            />
          </PrefetchLink>
          {idx < rows.length - 1 && <div className="ml-12 h-px bg-white/[0.08]" aria-hidden="true" />}
        </div>
      ))}
    </section>
  );
}

function SectionRowHeader({ title, showAllTo }: { title: string; showAllTo?: string }) {
  const t = useT();
  return (
    <div className="mx-(--body-gutter) mb-3 flex items-center justify-between gap-2">
      <h2 className="type-title-2-emphasized text-primary">{title}</h2>
      {showAllTo && (
        <PrefetchLink
          to={showAllTo}
          className="inline-flex items-center gap-0.5 text-[13px] font-medium text-secondary transition-colors hover:text-primary"
        >
          <span>{t('seeAll')}</span>
          <ChevronRight size={15} />
        </PrefetchLink>
      )}
    </div>
  );
}

function ActionShelfTile({
  icon,
  label,
  subtitle,
  onClick,
  to,
  tileStyle,
}: {
  icon: ReactNode;
  label: string;
  subtitle: string;
  onClick?: () => void;
  to?: string;
  tileStyle?: React.CSSProperties;
}) {
  const inner = (
    <div className="group flex flex-col gap-2 text-left">
      <div
        className="grid aspect-square w-full place-items-center rounded-[14px] border border-white/12 bg-white/[0.06] text-primary shadow-[0_10px_24px_rgba(0,0,0,0.3)] transition-[background-color,border-color,transform] duration-180 group-hover:border-white/24 group-hover:bg-white/[0.1] group-active:scale-[0.97]"
        style={tileStyle}
      >
        {icon}
      </div>
      <div className="min-w-0">
        <p className="truncate type-body-emphasized text-primary">{label}</p>
        <p className="truncate type-callout text-secondary">{subtitle}</p>
      </div>
    </div>
  );

  if (to) {
    return (
      <PrefetchLink to={to} className="block">
        {inner}
      </PrefetchLink>
    );
  }
  return (
    <button type="button" onClick={onClick} className="block w-full">
      {inner}
    </button>
  );
}

function NewPlaylistModal({ onClose }: { onClose: () => void }) {
  const t = useT();
  const [title, setTitle] = useState('');
  const navigate = useNavigate();
  const { cardRef, onDragPointerDown } = useDraggablePopup(true);
  const create = useMutation({
    mutationFn: () => createPlaylist(title.trim(), [], 'Created in BitChord'),
    onSuccess: (playlistId) => {
      onClose();
      navigate(`/playlist/${encodeURIComponent(`VL${playlistId}`)}`);
    },
  });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return createPortal(
    <div
      className="fixed inset-0 z-(--z-modal) grid animate-fade place-items-center bg-black/55 backdrop-blur-[4px]"
      onPointerDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <form
        ref={cardRef as unknown as React.RefObject<HTMLFormElement>}
        onPointerDown={onDragPointerDown}
        onSubmit={(e) => {
          e.preventDefault();
          if (title.trim() && !create.isPending) create.mutate();
        }}
        role="dialog"
        aria-modal="true"
        aria-label={t('newPlaylist')}
        className="liquid-glass-modal w-[min(420px,calc(100vw-32px))] animate-zoom cursor-grab rounded-2xl p-5 active:cursor-grabbing"
      >
        <div className="flex items-center justify-between">
          <h2 className="type-title-2-emphasized text-primary">{t('newPlaylist')}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('close')}
            className="grid size-7 place-items-center rounded-full bg-white/[0.1] text-secondary hover:text-primary"
          >
            <X size={15} />
          </button>
        </div>
        <input
          type="text"
          autoFocus
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Playlist title"
          className="mt-4 w-full rounded-xl border border-white/14 bg-white/[0.06] px-3.5 py-2.5 type-body text-primary placeholder:text-tertiary focus:border-key"
        />
        {create.isError && (
          <p className="mt-2 type-caption-2 text-red">Could not create playlist. Make sure YouTube Music is connected.</p>
        )}
        <div className="mt-4 flex justify-end gap-2">
          <button type="button" onClick={onClose} className="btn-glass h-9 px-4 text-[13px]">
            {t('cancel')}
          </button>
          <button
            type="submit"
            disabled={!title.trim() || create.isPending}
            className="btn-primary h-9 px-4 text-[13px] disabled:opacity-45"
          >
            {create.isPending ? '…' : t('create')}
          </button>
        </div>
      </form>
    </div>,
    document.body,
  );
}

/**
 * Unified Android-parity Library (`Perpustakaan`) hub:
 * - Header with top-right History + Account Liquid Glass capsule
 * - Horizontal "YOUR LISTENING EXPERIENCE" embossed credit cards carousel
 * - Clean hairline folder list (Downloads, Local Music, Spotify)
 * - Playlists shelf leading with Liked Music, New playlist, Import from Spotify
 * - Artists, Albums, and On Device shelves
 */
export default function LibraryHubPage() {
  const t = useT();
  const vault = useMornye((s) => s.vault);
  const jobs = useMornye((s) => s.jobs);
  const refreshVault = useMornye((s) => s.refresh);
  const signedIn = useSignedIn();
  const ytAuth = useYtAuth();
  const spotifySignedIn = useSpotifySignedIn();
  const [creatingPlaylist, setCreatingPlaylist] = useState(false);

  const ytPlaylists = useLibraryPlaylists();
  const ytAlbums = useLibrary('albums');
  const ytArtists = useLibrary('artists');
  const ytRecent = useLibrary('recent');
  const seedFromRecentTracks = useListeningStats((s) => s.seedFromRecentTracks);

  useEffect(() => {
    void refreshVault();
  }, [refreshVault]);

  // Seed Listening Experience cards once from YouTube Music recent history if local log is empty
  useEffect(() => {
    const recentTracks = ytRecent.data?.pages.flatMap((p) => p.data.tracks) ?? [];
    if (recentTracks.length > 0) {
      seedFromRecentTracks(recentTracks);
    }
  }, [ytRecent.data, seedFromRecentTracks]);

  const downloadedCount = useMemo(() => vault.filter((tItem) => tItem.origin === 'download').length, [vault]);
  const activeDownloads = useMemo(
    () => jobs.filter((j) => j.status === 'queued' || j.status === 'downloading' || j.status === 'probing').length,
    [jobs],
  );
  const onDeviceTracks = useMemo(() => vault.slice(0, 16).map(vaultTrackToPlayerTrack), [vault]);

  const playlists: MusicItem[] = useMemo(
    () =>
      (ytPlaylists.data ?? [])
        .filter((item) => {
          const low = item.title.trim().toLowerCase();
          return (
            item.id !== LIKED_MUSIC_PLAYLIST &&
            item.id !== 'LM' &&
            item.id !== 'VLLM' &&
            !item.id.endsWith('LM') &&
            low !== 'liked music' &&
            low !== 'musik yang disukai'
          );
        })
        .slice(0, 8),
    [ytPlaylists.data],
  );
  const albums: MusicItem[] = (ytAlbums.data?.pages.flatMap((p) => p.data.grid) ?? []).slice(0, 8);
  const artists: MusicItem[] = (ytArtists.data?.pages.flatMap((p) => p.data.grid) ?? []).slice(0, 8);

  const avatarUrl = ytAuth.state === 'ready' ? ytAuth.auth.active?.avatarUrl ?? null : null;

  const folderLinks: FolderLinkRow[] = [
    {
      to: '/library/downloads',
      title: t('downloads'),
      subtitle: activeDownloads > 0 ? `${activeDownloads} downloading…` : t('downloadedSongs'),
      count: downloadedCount,
      icon: <Download size={20} strokeWidth={2} />,
    },
    {
      to: '/library/local',
      title: t('localMusic'),
      subtitle: t('audioFilesOnDevice'),
      count: vault.length,
      icon: <Folder size={20} strokeWidth={2} />,
    },
    ...(spotifySignedIn
      ? [
          {
            to: '/spotify',
            title: 'Spotify',
            subtitle: 'Spotify playlists',
            icon: <SiSpotify size={19} className="text-[#1ed760]" />,
          },
        ]
      : []),
  ];

  return (
    <div className="pb-12">
      {/* Header matching Android Library top bar (Title + History/Profile glass capsule) */}
      <div className="mx-(--body-gutter) flex items-center justify-between gap-3 pt-7 pb-3 max-sm:pt-5">
        <h1 className="type-header-emphasized text-primary">{t('library')}</h1>
        <div className="card-glass flex items-center gap-1 rounded-full p-1">
          {signedIn && (
            <PrefetchLink
              to="/library/recent"
              aria-label={t('history')}
              title={t('history')}
              className="grid size-8 place-items-center rounded-full text-secondary transition-colors hover:bg-white/[0.1] hover:text-primary"
            >
              <History size={17} strokeWidth={2} />
            </PrefetchLink>
          )}
          <PrefetchLink
            to="/settings"
            aria-label={t('settings')}
            title={t('settings')}
            className="grid size-8 overflow-hidden rounded-full border border-white/16 bg-white/[0.08] place-items-center text-secondary transition-transform hover:scale-105"
          >
            {avatarUrl ? (
              <img src={avatarUrl} alt="" referrerPolicy="no-referrer" className="size-full object-cover" />
            ) : (
              <User size={15} />
            )}
          </PrefetchLink>
        </div>
      </div>

      {/* Android "YOUR LISTENING EXPERIENCE" / "PENGALAMAN MENDENGARKAN ANDA" Embossed Credit Cards */}
      <ListeningExperienceCards />

      {/* Android LibraryLinkList (Downloads & Local Music) */}
      <LibraryLinkList rows={folderLinks} />

      {/* Android Playlists shelf (Liked Music + New Playlist + Import from Spotify + user playlists) */}
      <section className="mb-8" aria-label={t('playlists')}>
        <SectionRowHeader title={t('playlists')} showAllTo={signedIn ? '/library/playlists' : undefined} />
        <ShelfScroller kind="square">
          {signedIn && (
            <li key="action:liked-music">
              <ActionShelfTile
                icon={<ThumbsUp size={44} fill="currentColor" strokeWidth={1.6} className="text-white drop-shadow-md" />}
                label={t('likedMusic')}
                subtitle={t('autoPlaylist')}
                to={`/playlist/${LIKED_MUSIC_PLAYLIST}`}
                tileStyle={{
                  background: 'linear-gradient(140deg, #8b6cf6 0%, #c084fc 48%, #f472b6 100%)',
                  borderColor: 'rgba(255,255,255,0.22)',
                }}
              />
            </li>
          )}
          {signedIn && (
            <li key="action:new-playlist">
              <ActionShelfTile
                icon={<Plus size={30} strokeWidth={1.9} className="text-white/90" />}
                label={t('newPlaylist')}
                subtitle={t('savedToYoutubeMusic')}
                onClick={() => setCreatingPlaylist(true)}
              />
            </li>
          )}
          <li key="action:import-spotify">
            <ActionShelfTile
              icon={<SiSpotify size={30} className="text-white" />}
              label={t('importFromSpotify')}
              subtitle={spotifySignedIn ? 'Open Spotify playlists' : t('importFromSpotifySub')}
              to={spotifySignedIn ? '/spotify' : '/search?source=spotify'}
            />
          </li>
          {playlists.map((item) => (
            <li key={item.id}>
              <SquareLockup item={item} />
            </li>
          ))}
        </ShelfScroller>
      </section>

      {/* Android "On device" shelf */}
      {onDeviceTracks.length > 0 && (
        <div className="mb-8">
          <TrackShelf
            title={t('onDevice')}
            to="/library/local"
            tracks={onDeviceTracks}
            source={{ title: t('onDevice'), type: 'library' }}
          />
        </div>
      )}

      {!signedIn ? (
        <section className="card-glass mx-(--body-gutter) flex flex-col items-center gap-2 rounded-2xl px-6 py-8 text-center">
          <p className="type-title-3-emphasized text-primary">{t('signInToYt')}</p>
          <p className="max-w-[440px] type-callout text-secondary">{t('signInToYtDesc')}</p>
          <PrefetchLink to="/settings" className="btn-primary mt-2 h-9 px-4 text-[13px]">
            {t('openSettings')}
          </PrefetchLink>
        </section>
      ) : (
        <>
          {artists.length > 0 && (
            <section className="mb-8" aria-label={t('artists')}>
              <SectionRowHeader title={t('artists')} showAllTo="/library/artists" />
              <ShelfScroller kind="circle">
                {artists.map((item) => (
                  <li key={item.id}>
                    <CircleLockup item={item} />
                  </li>
                ))}
              </ShelfScroller>
            </section>
          )}

          {albums.length > 0 && (
            <section className="mb-8" aria-label={t('albums')}>
              <SectionRowHeader title={t('albums')} showAllTo="/library/albums" />
              <ShelfScroller kind="square">
                {albums.map((item) => (
                  <li key={item.id}>
                    <SquareLockup item={item} />
                  </li>
                ))}
              </ShelfScroller>
            </section>
          )}
        </>
      )}

      {creatingPlaylist && <NewPlaylistModal onClose={() => setCreatingPlaylist(false)} />}
    </div>
  );
}
