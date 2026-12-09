import {
  Activity,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  Disc3,
  Download,
  Film,
  Info,
  ListEnd,
  ListPlus,
  ListStart,
  Loader2,
  Minus,
  Moon,
  MoreHorizontal,
  Music2,
  Plus,
  Radio,
  RotateCcw,
  Share2,
  SlidersHorizontal,
  Sparkles,
  Star,
  ThumbsDown,
  Trash2,
  UserRound,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import {
  Menu,
  MenuHeader,
  MenuItem,
  MenuQuickActions,
  MenuQuickTile,
  MenuSeparator,
  type MenuPlacement,
} from '@/components/Menu';
import { useSongInfoModal } from '@/components/music/SongInfoModal';
import { hasActiveAddons } from '@/data/addons/store';
import { isVaultVideoId, useMornye } from '@/data/mornye/store';
import {
  useAddToPlaylist,
  useCreatePlaylist,
  useLikeStatus,
  usePlaylistOptions,
  useSetDisliked,
  useSetLiked,
  useSignedIn,
} from '@/data/music/queries';
import type { Track } from '@/data/music/types';
import {
  formatLyricsOffset,
  LYRICS_OFFSET_STEP_MS,
  MAX_LYRICS_OFFSET_MS,
  MIN_LYRICS_OFFSET_MS,
  useLyricsSettings,
} from '@/lyrics/settings';
import {
  formatSleepCountdown,
  formatSleepDuration,
  SLEEP_TIMER_MAX_MINUTES,
  SLEEP_TIMER_PRESETS,
  SLEEP_TIMER_STEP_MINUTES,
  useSleepTimer,
} from '@/playback/sleepTimer';
import { useTrackLog } from '@/playback/trackLog';
import { albumPageFor, artistPageFor } from '@/shell/nowPlayingLinks';
import { useDownloadModal } from '@/state/downloadModal';
import { useLocalLikes } from '@/state/localLikes';
import { isPinnedToOriginal, isTrackPlayingVideo, usePlayer } from '@/state/player';
import { useUi } from '@/state/ui';
import { useHasVideo } from '@/state/video';

type MenuView = 'main' | 'playlists' | 'new-playlist' | 'sleep-timer' | 'sleep-custom' | 'lyrics-offset';

export type TrackMenuContext = 'list' | 'player' | 'queue';

function artistLineOf(track: Track): string {
  return track.artists.map((a) => a.name).filter(Boolean).join(', ');
}

function PlaylistChoices({
  videoId,
  onDone,
  onBack,
  onNew,
}: {
  videoId: string;
  onDone: () => void;
  onBack: () => void;
  onNew: () => void;
}) {
  const options = usePlaylistOptions(videoId, true);
  const add = useAddToPlaylist();
  return (
    <>
      <MenuItem icon={<ChevronLeft size={14} />} onSelect={onBack}>
        Back
      </MenuItem>
      <MenuSeparator />
      <MenuHeader>Add to Playlist</MenuHeader>
      <MenuItem icon={<Plus size={15} />} accent onSelect={onNew}>
        New Playlist…
      </MenuItem>
      <MenuSeparator />
      {options.isPending && (
        <MenuItem disabled onSelect={() => {}}>
          Loading…
        </MenuItem>
      )}
      {options.isError && (
        <MenuItem disabled onSelect={() => {}}>
          Couldn’t load your playlists
        </MenuItem>
      )}
      {options.data?.length === 0 && (
        <MenuItem disabled onSelect={() => {}}>
          No playlists yet
        </MenuItem>
      )}
      {options.data?.map((option) => (
        <MenuItem
          key={option.playlistId}
          onSelect={() => {
            add.mutate({ playlistId: option.playlistId, videoId });
            onDone();
          }}
        >
          {option.title}
        </MenuItem>
      ))}
    </>
  );
}

function NewPlaylistView({
  videoId,
  onDone,
  onBack,
}: {
  videoId: string;
  onDone: () => void;
  onBack: () => void;
}) {
  const [title, setTitle] = useState('');
  const createPlaylist = useCreatePlaylist();
  const submit = async () => {
    const trimmed = title.trim();
    if (!trimmed || createPlaylist.isPending) return;
    try {
      await createPlaylist.mutateAsync({ title: trimmed, videoIds: [videoId] });
      onDone();
    } catch {
      // Keep open so error shows
    }
  };
  return (
    <>
      <MenuItem icon={<ChevronLeft size={14} />} onSelect={onBack}>
        Back
      </MenuItem>
      <MenuSeparator />
      <MenuHeader>New Playlist</MenuHeader>
      <div className="flex flex-col gap-2 px-2 py-1.5">
        <input
          type="text"
          autoFocus
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              void submit();
            }
          }}
          placeholder="Playlist name…"
          className="w-full rounded-[9px] border border-white/14 bg-white/[0.07] px-2.5 py-1.5 text-[13px] text-primary placeholder:text-tertiary focus:border-key focus:outline-none"
        />
        {createPlaylist.isError && <p className="text-[11px] text-destructive">Failed to create playlist.</p>}
        <button
          type="button"
          disabled={!title.trim() || createPlaylist.isPending}
          onClick={() => void submit()}
          className="inline-flex items-center justify-center gap-1.5 rounded-[9px] bg-key px-3 py-1.5 text-[12px] font-semibold text-white transition-opacity hover:brightness-110 disabled:opacity-40"
        >
          {createPlaylist.isPending && <Loader2 size={13} className="animate-spin" />}
          Create &amp; Add
        </button>
      </div>
    </>
  );
}

function SleepTimerView({
  onBack,
  onCustom,
  onClose,
}: {
  onBack: () => void;
  onCustom: () => void;
  onClose: () => void;
}) {
  const minutes = useSleepTimer((s) => s.minutes);
  const afterTrack = useSleepTimer((s) => s.afterTrack);
  const deadlineMs = useSleepTimer((s) => s.deadlineMs);
  const fadeOut = useSleepTimer((s) => s.fadeOut);
  const { start, startAfterTrack, cancel, setFadeOut } = useSleepTimer.getState();
  const active = afterTrack || deadlineMs !== null;

  return (
    <>
      <MenuItem icon={<ChevronLeft size={14} />} onSelect={onBack}>
        Back
      </MenuItem>
      <MenuSeparator />
      <MenuHeader>Sleep Timer</MenuHeader>
      <MenuItem
        checked={afterTrack}
        onSelect={() => {
          startAfterTrack();
          onClose();
        }}
      >
        After this song
      </MenuItem>
      {SLEEP_TIMER_PRESETS.map((preset) => (
        <MenuItem
          key={preset}
          checked={!afterTrack && minutes === preset}
          onSelect={() => {
            start(preset);
            onClose();
          }}
        >
          {formatSleepDuration(preset)}
        </MenuItem>
      ))}
      <MenuItem
        checked={!afterTrack && minutes !== null && !(SLEEP_TIMER_PRESETS as readonly number[]).includes(minutes)}
        trailing={<ChevronRight size={14} />}
        onSelect={onCustom}
      >
        Custom…
      </MenuItem>
      <MenuSeparator />
      <MenuItem
        icon={<SlidersHorizontal size={14} />}
        trailing={
          <span
            className={`inline-block rounded-full px-2 py-0.5 text-[10px] font-semibold ${
              fadeOut ? 'bg-white/15 text-primary' : 'bg-white/8 text-tertiary'
            }`}
          >
            {fadeOut ? '30s ON' : 'OFF'}
          </span>
        }
        onSelect={() => setFadeOut(!fadeOut)}
      >
        Fade out
      </MenuItem>
      {active && (
        <>
          <MenuSeparator />
          <MenuItem
            destructive
            onSelect={() => {
              cancel();
              onClose();
            }}
          >
            Turn off timer
          </MenuItem>
        </>
      )}
    </>
  );
}

function SleepTimerCustomView({ onBack, onClose }: { onBack: () => void; onClose: () => void }) {
  const current = useSleepTimer((s) => s.minutes);
  const [mins, setMins] = useState(current ?? 25);
  const { start } = useSleepTimer.getState();

  const nudge = (delta: number) => {
    setMins((m) => Math.max(SLEEP_TIMER_STEP_MINUTES, Math.min(SLEEP_TIMER_MAX_MINUTES, m + delta)));
  };

  return (
    <>
      <MenuItem icon={<ChevronLeft size={14} />} onSelect={onBack}>
        Sleep Timer
      </MenuItem>
      <MenuSeparator />
      <MenuHeader>Custom Duration</MenuHeader>
      <div className="flex flex-col gap-3 px-2.5 py-2">
        <div className="flex items-center justify-between">
          <button
            type="button"
            onClick={() => nudge(-SLEEP_TIMER_STEP_MINUTES)}
            className="grid size-7 place-items-center rounded-full bg-white/10 text-primary hover:bg-white/18"
            aria-label="Decrease 5 minutes"
          >
            <Minus size={14} />
          </button>
          <span className="text-[16px] font-semibold tabular-nums text-primary">{formatSleepDuration(mins)}</span>
          <button
            type="button"
            onClick={() => nudge(SLEEP_TIMER_STEP_MINUTES)}
            className="grid size-7 place-items-center rounded-full bg-white/10 text-primary hover:bg-white/18"
            aria-label="Increase 5 minutes"
          >
            <Plus size={14} />
          </button>
        </div>
        <input
          type="range"
          min={SLEEP_TIMER_STEP_MINUTES}
          max={SLEEP_TIMER_MAX_MINUTES}
          step={SLEEP_TIMER_STEP_MINUTES}
          value={mins}
          onChange={(e) => setMins(Number(e.target.value))}
          className="h-1.5 w-full cursor-pointer accent-key"
          aria-label="Custom sleep timer minutes"
        />
        <div className="flex justify-between text-[10px] text-tertiary">
          <span>5 min</span>
          <span>12h</span>
        </div>
        <button
          type="button"
          onClick={() => {
            start(mins);
            onClose();
          }}
          className="rounded-[9px] bg-key py-1.5 text-[12px] font-semibold text-white hover:brightness-110"
        >
          Start Timer
        </button>
      </div>
    </>
  );
}

function LyricsOffsetView({ onBack }: { onBack: () => void }) {
  const offsetMs = useLyricsSettings((s) => s.offsetMs);
  const setOffsetMs = useLyricsSettings((s) => s.setOffsetMs);

  return (
    <>
      <MenuItem icon={<ChevronLeft size={14} />} onSelect={onBack}>
        Back
      </MenuItem>
      <MenuSeparator />
      <MenuHeader>Lyrics Offset</MenuHeader>
      <div className="flex flex-col gap-2.5 px-2.5 py-2">
        <div className="flex items-center justify-between">
          <button
            type="button"
            onClick={() => setOffsetMs(offsetMs - LYRICS_OFFSET_STEP_MS)}
            className="grid size-7 place-items-center rounded-full bg-white/10 text-primary hover:bg-white/18"
            aria-label="Earlier by 0.1s"
          >
            <Minus size={14} />
          </button>
          <span className="text-[16px] font-semibold tabular-nums text-primary">{formatLyricsOffset(offsetMs)}</span>
          <button
            type="button"
            onClick={() => setOffsetMs(offsetMs + LYRICS_OFFSET_STEP_MS)}
            className="grid size-7 place-items-center rounded-full bg-white/10 text-primary hover:bg-white/18"
            aria-label="Later by 0.1s"
          >
            <Plus size={14} />
          </button>
        </div>
        <input
          type="range"
          min={MIN_LYRICS_OFFSET_MS}
          max={MAX_LYRICS_OFFSET_MS}
          step={LYRICS_OFFSET_STEP_MS}
          value={offsetMs}
          onChange={(e) => setOffsetMs(Number(e.target.value))}
          className="h-1.5 w-full cursor-pointer accent-key"
          aria-label="Lyrics sync offset"
        />
        <div className="flex items-center justify-between text-[10px] text-tertiary">
          <span>-5.0 s (earlier)</span>
          <span>+5.0 s (later)</span>
        </div>
        <button
          type="button"
          disabled={offsetMs === 0}
          onClick={() => setOffsetMs(0)}
          className="rounded-[9px] bg-white/10 py-1.5 text-[12px] font-medium text-primary hover:bg-white/16 disabled:opacity-40"
        >
          Reset to 0.0 s
        </button>
      </div>
    </>
  );
}

function TrackMenuItems({
  track,
  context,
  onClose,
  onRemoveFromPlaylist,
}: {
  track: Track;
  context: TrackMenuContext;
  onClose: () => void;
  onRemoveFromPlaylist?: () => void;
}) {
  const [view, setView] = useState<MenuView>('main');
  const [sharedCopied, setSharedCopied] = useState(false);
  const [logCopied, setLogCopied] = useState(false);
  const [switchStatus, setSwitchStatus] = useState<'idle' | 'busy' | 'none'>('idle');
  const [, setTick] = useState(0);

  const navigate = useNavigate();
  const signedIn = useSignedIn();
  const isOffline = isVaultVideoId(track.videoId);
  const isYtTrack = !isOffline && !track.videoId.startsWith('spotify:') && !track.videoId.startsWith('addon:');
  const canUseYtAccount = signedIn && isYtTrack;

  const ytLike = useLikeStatus(canUseYtAccount ? track.videoId : null);
  const setLiked = useSetLiked();
  const setDisliked = useSetDisliked();
  const localLiked = useLocalLikes((s) => Boolean(s.likedIds[track.videoId]));

  const nowPlaying = usePlayer((s) => s.nowPlaying);
  const automix = usePlayer((s) => s.automix);
  const isPlayingTrack = nowPlaying?.videoId === track.videoId;
  const hasVideo = useHasVideo(isPlayingTrack ? track.videoId : undefined);
  const isVideoMode = hasVideo || (isPlayingTrack && isTrackPlayingVideo(track.videoId));

  const vault = useMornye((s) => s.vault);
  const jobs = useMornye((s) => s.jobs);

  const sleepDeadline = useSleepTimer((s) => s.deadlineMs);
  const sleepAfterTrack = useSleepTimer((s) => s.afterTrack);
  const lyricsOffsetMs = useLyricsSettings((s) => s.offsetMs);

  // Live 1s countdown refresh while the sleep timer is ticking and menu is open.
  useEffect(() => {
    if (sleepDeadline === null) return;
    const id = setInterval(() => setTick((t) => t + 1), 1000);
    return () => clearInterval(id);
  }, [sleepDeadline]);

  if (view === 'playlists') {
    return (
      <PlaylistChoices
        videoId={track.videoId}
        onDone={onClose}
        onBack={() => setView('main')}
        onNew={() => setView('new-playlist')}
      />
    );
  }
  if (view === 'new-playlist') {
    return <NewPlaylistView videoId={track.videoId} onDone={onClose} onBack={() => setView('playlists')} />;
  }
  if (view === 'sleep-timer') {
    return <SleepTimerView onBack={() => setView('main')} onCustom={() => setView('sleep-custom')} onClose={onClose} />;
  }
  if (view === 'sleep-custom') {
    return <SleepTimerCustomView onBack={() => setView('sleep-timer')} onClose={onClose} />;
  }
  if (view === 'lyrics-offset') {
    return <LyricsOffsetView onBack={() => setView('main')} />;
  }

  const liked = canUseYtAccount ? ytLike.data === 'LIKE' : localLiked;
  const disliked = canUseYtAccount && ytLike.data === 'DISLIKE';
  const artistLine = artistLineOf(track);

  const activeJob = jobs.find(
    (j) =>
      (j.status === 'queued' || j.status === 'downloading' || j.status === 'probing') &&
      j.title.toLowerCase() === track.title.toLowerCase(),
  );
  const savedInVault =
    isOffline ||
    vault.some(
      (v) =>
        v.title.toLowerCase() === track.title.toLowerCase() &&
        (!artistLine || v.artist.toLowerCase().includes(track.artists[0]?.name.toLowerCase() ?? '')),
    );

  const streamMode = isPlayingTrack ? nowPlaying?.stream?.mode : null;
  const pinnedOriginal = isPlayingTrack && isPinnedToOriginal(track.videoId);
  const showRevertOriginal = context === 'player' && isPlayingTrack && streamMode === 'addon';
  const showUpgradeQuality = context === 'player' && isPlayingTrack && pinnedOriginal && hasActiveAddons();

  const sleepTrailing = sleepAfterTrack
    ? 'End of song'
    : sleepDeadline !== null
      ? formatSleepCountdown(Math.max(0, sleepDeadline - performance.now()))
      : null;

  const { playNext, addToQueue, startRadio, revertToOriginal, upgradeQuality, switchAudioVideoVersion } =
    usePlayer.getState();

  const handleShare = async () => {
    const shareText = isYtTrack
      ? `https://music.youtube.com/watch?v=${track.videoId}`
      : [track.title, artistLine].filter(Boolean).join(' — ');
    try {
      await navigator.clipboard.writeText(shareText);
      setSharedCopied(true);
      setTimeout(() => onClose(), 550);
    } catch {
      onClose();
    }
  };

  const handleOpenAlbum = async () => {
    onClose();
    const href = await albumPageFor(
      track.videoId,
      track.album,
      [track.title, artistLine].filter(Boolean).join(' '),
    );
    useUi.getState().setFullScreen(false);
    void navigate(href);
  };

  const handleOpenArtist = async () => {
    const firstArtist = track.artists[0];
    if (!firstArtist) return;
    onClose();
    const href = await artistPageFor(track.videoId, firstArtist);
    useUi.getState().setFullScreen(false);
    void navigate(href);
  };

  const handleSwitchVersion = async () => {
    if (switchStatus === 'busy') return;
    setSwitchStatus('busy');
    const switched = await switchAudioVideoVersion();
    if (switched) {
      onClose();
    } else {
      setSwitchStatus('none');
    }
  };

  const handleCopyLog = async () => {
    const allLines = useTrackLog.getState().lines;
    const filtered = allLines.filter((l) => l.about === track.videoId);
    const lines = filtered.length > 0 ? filtered : allLines.slice(-60);
    const text = lines
      .map((l) => `[${(l.t / 1000).toFixed(2)}s] ${l.level.toUpperCase()} ${l.about ? `[${l.about}] ` : ''}${l.message}`)
      .join('\n');
    try {
      await navigator.clipboard.writeText(text || `No track log recorded for ${track.videoId}`);
      setLogCopied(true);
      setTimeout(() => onClose(), 550);
    } catch {
      onClose();
    }
  };

  return (
    <>
      {/* 1. Top Quick Action Tiles (Favorite / Dislike / Share — 1:1 Android IosMenu) */}
      <MenuQuickActions>
        <MenuQuickTile
          icon={<Star size={16} fill={liked ? 'currentColor' : 'none'} />}
          label={liked ? 'Liked' : 'Favorite'}
          active={liked}
          disabled={canUseYtAccount && ytLike.isPending}
          onSelect={() => {
            if (canUseYtAccount) {
              setLiked.mutate({ videoId: track.videoId, liked: !liked });
            } else {
              useLocalLikes.getState().toggle(track.videoId);
            }
            onClose();
          }}
        />
        {canUseYtAccount && (
          <MenuQuickTile
            icon={<ThumbsDown size={15} fill={disliked ? 'currentColor' : 'none'} />}
            label={disliked ? 'Disliked' : 'Dislike'}
            active={disliked}
            disabled={ytLike.isPending}
            onSelect={() => {
              setDisliked.mutate({ videoId: track.videoId, disliked: !disliked });
              onClose();
            }}
          />
        )}
        <MenuQuickTile
          icon={sharedCopied ? <Check size={16} /> : <Share2 size={15} />}
          label={sharedCopied ? 'Copied!' : 'Share'}
          active={sharedCopied}
          onSelect={() => void handleShare()}
        />
      </MenuQuickActions>

      {/* 2. Player Recording Group (Revert/Upgrade + Switch Video/Audio) */}
      {context === 'player' && isPlayingTrack && isYtTrack && (
        <>
          <MenuSeparator />
          {showRevertOriginal && (
            <MenuItem
              icon={<RotateCcw size={15} />}
              onSelect={() => {
                revertToOriginal();
                onClose();
              }}
            >
              Revert to Original
            </MenuItem>
          )}
          {showUpgradeQuality && (
            <MenuItem
              icon={<Sparkles size={15} />}
              accent
              onSelect={() => {
                upgradeQuality();
                onClose();
              }}
            >
              Upgrade Quality
            </MenuItem>
          )}
          <MenuItem
            icon={
              switchStatus === 'busy' ? (
                <Loader2 size={15} className="animate-spin" />
              ) : isVideoMode ? (
                <Music2 size={15} />
              ) : (
                <Film size={15} />
              )
            }
            disabled={switchStatus === 'busy'}
            description={switchStatus === 'none' ? 'No alternate version found' : undefined}
            onSelect={() => void handleSwitchVersion()}
          >
            {switchStatus === 'busy'
              ? 'Finding version…'
              : isVideoMode
                ? 'Switch to Audio'
                : 'Switch to Video'}
          </MenuItem>
        </>
      )}

      {/* 3. Playlist Group */}
      {(canUseYtAccount || onRemoveFromPlaylist) && (
        <>
          <MenuSeparator />
          {canUseYtAccount && (
            <MenuItem
              icon={<ListPlus size={15} />}
              trailing={<ChevronRight size={14} />}
              onSelect={() => setView('playlists')}
            >
              Add to Playlist
            </MenuItem>
          )}
          {onRemoveFromPlaylist && (
            <MenuItem
              icon={<Trash2 size={15} />}
              destructive
              onSelect={() => {
                onRemoveFromPlaylist();
                onClose();
              }}
            >
              Remove from Playlist
            </MenuItem>
          )}
        </>
      )}

      {/* 4. Queue & Offline Download Group */}
      <MenuSeparator />
      {isYtTrack && (
        <MenuItem
          icon={<Radio size={15} />}
          onSelect={() => {
            onClose();
            void startRadio(track);
          }}
        >
          Start Radio
        </MenuItem>
      )}
      {context !== 'queue' && (
        <>
          <MenuItem icon={<ListStart size={15} />} onSelect={() => (onClose(), playNext([track]))}>
            Play Next
          </MenuItem>
          <MenuItem icon={<ListEnd size={15} />} onSelect={() => (onClose(), addToQueue([track]))}>
            Add to Queue
          </MenuItem>
        </>
      )}
      {activeJob ? (
        <MenuItem
          icon={<Loader2 size={15} className="animate-spin text-[#08b66e]" />}
          trailing={`${Math.round(activeJob.progress)}%`}
          disabled
          onSelect={() => {}}
        >
          Downloading…
        </MenuItem>
      ) : savedInVault ? (
        <MenuItem icon={<Check size={15} className="text-[#3ae89d]" />} disabled onSelect={() => {}}>
          Saved in Downloads
        </MenuItem>
      ) : (
        <MenuItem
          icon={<Download size={15} />}
          onSelect={() => {
            onClose();
            useDownloadModal.getState().openFor(track);
          }}
        >
          Download…
        </MenuItem>
      )}

      {/* 5. Navigation & Song Info Group */}
      <MenuSeparator />
      {isYtTrack && (
        <MenuItem
          icon={<Disc3 size={15} />}
          description={track.album?.name ?? null}
          onSelect={() => void handleOpenAlbum()}
        >
          Open Album
        </MenuItem>
      )}
      {track.artists.length > 0 && (
        <MenuItem
          icon={<UserRound size={15} />}
          description={artistLine}
          onSelect={() => void handleOpenArtist()}
        >
          Open Artist
        </MenuItem>
      )}
      <MenuItem
        icon={<Info size={15} />}
        onSelect={() => {
          onClose();
          useSongInfoModal.getState().openFor(track);
        }}
      >
        Song Info
      </MenuItem>

      {/* 6. Player Controls Group (Sleep Timer, Automix Overview, Lyrics Offset, Copy Log) */}
      {context === 'player' && (
        <>
          <MenuSeparator />
          <MenuItem
            icon={<Moon size={15} />}
            accent={sleepTrailing !== null}
            trailing={
              <span className="inline-flex items-center gap-1 tabular-nums">
                {sleepTrailing && <span className="text-[#ff5a78]">{sleepTrailing}</span>}
                <ChevronRight size={14} />
              </span>
            }
            onSelect={() => setView('sleep-timer')}
          >
            Sleep Timer
          </MenuItem>
          {automix && (
            <MenuItem
              icon={<Activity size={15} />}
              onSelect={() => {
                onClose();
                useUi.getState().setFullScreen(false);
                useUi.getState().setSidePanel('info');
              }}
            >
              Automix Overview
            </MenuItem>
          )}
          <MenuItem
            icon={<Clock size={15} />}
            accent={lyricsOffsetMs !== 0}
            trailing={
              <span className="inline-flex items-center gap-1 tabular-nums">
                {lyricsOffsetMs !== 0 && (
                  <span className="text-[#ff5a78]">{formatLyricsOffset(lyricsOffsetMs)}</span>
                )}
                <ChevronRight size={14} />
              </span>
            }
            onSelect={() => setView('lyrics-offset')}
          >
            Lyrics Offset
          </MenuItem>
          <MenuItem
            icon={logCopied ? <Check size={15} /> : <Copy size={15} />}
            accent={logCopied}
            onSelect={() => void handleCopyLog()}
          >
            {logCopied ? 'Log Copied!' : 'Copy Log'}
          </MenuItem>
        </>
      )}
    </>
  );
}

/**
 * The ⋯ contextual menu button — full 1:1 port of Android BitChord's SongActionsMenu.
 */
export function TrackMenu({
  track,
  className,
  placement,
  context = 'list',
  onRemoveFromPlaylist,
  onOpenChange,
}: {
  track: Track;
  className?: string;
  /** Where the menu opens from the button; the player's sit at the bottom of the window. */
  placement?: MenuPlacement;
  /** 'player' enables Sleep Timer, Lyrics Offset, Switch Video/Audio, Revert/Upgrade, Copy Log. */
  context?: TrackMenuContext;
  /** Optional handler shown when inside a user-editable playlist. */
  onRemoveFromPlaylist?: () => void;
  /** Told when the menu opens and closes; most mounts don't need to know. */
  onOpenChange?: (open: boolean) => void;
}) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const close = useCallback(() => setAnchor(null), []);
  useEffect(() => {
    onOpenChange?.(anchor !== null);
  }, [anchor, onOpenChange]);
  return (
    <>
      <button
        type="button"
        className={className}
        aria-label={`More options for ${track.title}`}
        aria-haspopup="menu"
        aria-expanded={anchor !== null}
        data-open={anchor !== null || undefined}
        onClick={(event) => {
          event.stopPropagation();
          setAnchor(anchor ? null : event.currentTarget);
        }}
        onDoubleClick={(event) => event.stopPropagation()}
      >
        <MoreHorizontal size={18} strokeWidth={2} />
      </button>
      {anchor && (
        <Menu anchor={anchor} placement={placement} onClose={close} label={track.title}>
          <TrackMenuItems
            track={track}
            context={context}
            onClose={close}
            onRemoveFromPlaylist={onRemoveFromPlaylist}
          />
        </Menu>
      )}
    </>
  );
}
