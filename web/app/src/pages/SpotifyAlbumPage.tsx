import { useMutation } from '@tanstack/react-query';
import { ListPlus } from 'lucide-react';
import { useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { DetailHeader, detailButton } from '@/components/music/DetailHeader';
import { playList, shuffleList } from '@/components/music/play';
import { LoadError, NeedsExtension } from '@/components/music/States';
import { TrackList } from '@/components/music/TrackList';
import { createPlaylist } from '@/data/music/api';
import { useSignedIn } from '@/data/music/queries';
import type { HeaderInfo } from '@/data/music/types';
import { useSpotifyAlbum, useSpotifyAlbumRows } from '@/data/spotify/queries';
import { useExtension } from '@/extension/useExtension';
import { useArtworkColor } from '@/lib/artworkColor';
import { usePageTint } from '@/lib/usePageTint';
import { AlbumSkeleton } from '@/skeletons/PageSkeletons';
import { detailFooter } from './pageStyles';

export default function SpotifyAlbumPage() {
  const id = decodeURIComponent(useParams().id ?? '');
  const extension = useExtension();
  const album = useSpotifyAlbum(id);
  const rows = useSpotifyAlbumRows(id);
  usePageTint(useArtworkColor(album.data?.imageUrl));

  if (extension.state === 'missing') return <NeedsExtension what="Spotify albums" />;
  if ((album.isError || rows.status === 'error') && !rows.rows.length) {
    return (
      <LoadError
        error={rows.error ?? album.error}
        onRetry={() => {
          void album.refetch();
          rows.retry();
        }}
      />
    );
  }
  if (!album.data || (rows.status === 'loading' && !rows.rows.length)) return <AlbumSkeleton />;

  const playable = rows.rows.filter((t) => !t.unavailable);
  const missing = rows.rows.filter((t) => t.unavailable === 'missing');
  const total = Math.max(rows.total, album.data.tracks.length);
  const meta = [
    album.data.year,
    `${total} ${total === 1 ? 'song' : 'songs'}`,
    rows.matching > 0 ? `matching on YouTube Music, ${rows.rows.length - rows.matching} of ${rows.rows.length}` : null,
    rows.matching === 0 && missing.length > 0 ? `${missing.length} not on YouTube Music` : null,
  ]
    .filter(Boolean)
    .join(' • ');

  const headerInfo: HeaderInfo = {
    title: album.data.name,
    subtitle: 'Spotify Album',
    meta,
    description: null,
    thumbnail: album.data.imageUrl,
    artists: album.data.artist ? album.data.artist.split(', ').map((name) => ({ name, id: null })) : [],
    explicit: false,
    library: null,
  };
  const context = { source: { title: album.data.name, type: 'album' as const, id: `spotify-album:${id}` } };

  return (
    <>
      <DetailHeader
        info={headerInfo}
        canPlay={playable.length > 0}
        onPlay={() => playList(playable, 0, context)}
        onShuffle={() => shuffleList(playable, context)}
        extra={<ImportAlbumButton title={album.data.name} videoIds={playable.map((t) => t.videoId)} ready={rows.matching === 0} />}
      />
      <TrackList tracks={rows.rows} variant="album" source={context.source} />
      <footer className={detailFooter}>
        <p>From Spotify. Tracks are matched to YouTube Music by title, artist and length.</p>
      </footer>
    </>
  );
}

function ImportAlbumButton({ title, videoIds, ready }: { title: string; videoIds: string[]; ready: boolean }) {
  const ytSignedIn = useSignedIn();
  const navigate = useNavigate();
  const [confirming, setConfirming] = useState(false);
  const create = useMutation({
    mutationFn: () => createPlaylist(title, videoIds, 'Imported from Spotify album with BitChord'),
    onSuccess: (playlistId) => navigate(`/playlist/${encodeURIComponent(`VL${playlistId}`)}`),
  });
  if (!ytSignedIn) return null;
  const label = !ready
    ? 'Save as YouTube Music playlist (matching…)'
    : create.isPending
      ? 'Saving…'
      : create.isError
        ? 'Save failed. Try again'
        : confirming
          ? `Make a private playlist of ${videoIds.length} songs?`
          : 'Save as YouTube Music playlist';
  return (
    <button
      className={confirming ? detailButton.pill : detailButton.circle}
      aria-label={label}
      title={label}
      disabled={!ready || !videoIds.length || create.isPending}
      onClick={() => (confirming ? (setConfirming(false), create.mutate()) : setConfirming(true))}
      onBlur={() => setConfirming(false)}
    >
      <ListPlus size={18} strokeWidth={2.2} />
      {confirming && <span>Make Playlist</span>}
    </button>
  );
}
