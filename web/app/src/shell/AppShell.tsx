import { ChevronLeft } from 'lucide-react';
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { resumeSession } from '@/party/listenTogether';
import { startPartySync } from '@/party/partySync';
import { useDiscordPresence } from '@/playback/discordPresence';
import { startHistoryReporting } from '@/playback/historyReporting';
import { startLivePresence } from '@/playback/livePresence';
import { Outlet, useLocation, useNavigate } from 'react-router';
import { DownloadModal, DownloadStatusToast } from '@/components/music/DownloadModal';
import { SongInfoModal } from '@/components/music/SongInfoModal';
import { PrefetchLink } from '@/components/PrefetchLink';
import { config } from '@/config';
import { useMornye } from '@/data/mornye/store';
import { startListeningStatsRecorder } from '@/data/stats/listeningStats';
import { useExtension } from '@/extension/useExtension';
import { useT } from '@/i18n';
import { isMobileBrowser } from '@/lib/platform';
import { sizedArtwork } from '@/lib/artwork';
import { usePlayer } from '@/state/player';
import { useUi } from '@/state/ui';
import { useKeyboardShortcuts } from './useKeyboardShortcuts';
import { AudioPipelineModal } from './AudioPipelineModal';
import { Banner, bannerButtonClass } from './Banner';
import { FloatingLyricsPopup } from './FloatingLyricsPopup';
import { MobileTopBar } from './MobileTopBar';
import { PlayerBar } from './PlayerBar';
import { SidePanel } from './SidePanel';
import { Sidebar } from './Sidebar';
import { WindowTitleBar } from './WindowTitleBar';

const mobile = isMobileBrowser();
const ROOT_TABS = new Set(['/home', '/new', '/radio', '/library', '/addons', '/eq', '/settings', '/about']);

/**
 * Pre-renders the tiny 48x48 blurred ambient artwork once per track change into a cached data URL.
 * Eliminates the expensive full-viewport live CSS `filter: blur(44px)` pass on every scroll frame.
 */
function usePreblurredArtwork(artUrl: string | null): string | null {
  const [baked, setBaked] = useState<string | null>(null);

  useEffect(() => {
    if (!artUrl) {
      setBaked(null);
      return;
    }
    let cancelled = false;
    const src = sizedArtwork(artUrl, 64);
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.referrerPolicy = 'no-referrer';
    img.onload = () => {
      if (cancelled) return;
      try {
        const canvas = document.createElement('canvas');
        canvas.width = 48;
        canvas.height = 48;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          setBaked(src);
          return;
        }
        ctx.filter = 'blur(8px) saturate(155%)';
        ctx.drawImage(img, -6, -6, 60, 60);
        setBaked(canvas.toDataURL('image/jpeg', 0.72));
      } catch {
        setBaked(src);
      }
    };
    img.onerror = () => {
      if (!cancelled) setBaked(null);
    };
    img.src = src;
    return () => {
      cancelled = true;
    };
  }, [artUrl]);

  return baked;
}

// It carries am-lyrics; loaded the first time it opens, as the side panel's lyrics are.
const FullScreenPlayer = lazy(() => import('./FullScreenPlayer').then((m) => ({ default: m.FullScreenPlayer })));

/**
 * The app frame (report §1): glass sidebar, the scrolling page, the floating
 * player pill, the side panel, and the bottom band when there is one.
 */
export function AppShell() {
  useKeyboardShortcuts();
  useDiscordPresence();
  // Listen Together: pick a party back up after a reload, and keep the player in step with it.
  useEffect(() => {
    resumeSession();
    return startPartySync();
  }, []);
  // Plays into the account's YouTube Music history (Settings › Share Listening Activity).
  useEffect(() => startHistoryReporting(), []);
  // Local Listening Experience recorder for Library embossed credit cards.
  useEffect(() => startListeningStatsRecorder(() => usePlayer.getState()), []);
  // Counts this tab in the "listening now" figure beside the phone and PC apps.
  useEffect(() => startLivePresence(), []);
  // Hydrate BitChord Offline Music & download engine state on desktop startup.
  useEffect(() => {
    void useMornye.getState().refresh();
  }, []);
  const t = useT();
  const extension = useExtension();
  const bannerDismissed = useUi((s) => s.installBannerDismissed);
  const dismissBanner = useUi((s) => s.dismissInstallBanner);
  const fullScreen = useUi((s) => s.fullScreen);
  const sidePanelWidth = useUi((s) => s.sidePanelWidth);
  const sidebarCollapsed = useUi((s) => s.sidebarCollapsed);
  const ambientArt = usePlayer((s) => s.nowPlaying?.artworkUrl ?? null);
  const preblurredArt = usePreblurredArtwork(ambientArt);
  const location = useLocation();
  const { pathname, search } = location;
  const navigate = useNavigate();
  const scrollRef = useRef<HTMLElement>(null);

  const searchParams = pathname === '/search' ? new URLSearchParams(search) : null;
  const searchQuery = searchParams?.get('q')?.trim() ?? '';
  // Never show Back on Home, Explore, Radio, Library, Settings, Addons, EQ, About, or empty Search landing.
  // Show Back ONLY on drill-down detail pages (album/playlist/artist/library subpage/settings subpage) or Search with an active query.
  const showBackButton =
    (pathname === '/search' && searchQuery.length > 0) ||
    (!ROOT_TABS.has(pathname) && pathname !== '/search');

  const handleGoBack = useCallback(() => {
    if (pathname === '/search' && searchQuery.length > 0) {
      const src = searchParams?.get('source');
      navigate(src ? `/search?source=${encodeURIComponent(src)}` : '/search');
      return;
    }
    const idx = typeof window !== 'undefined' && typeof window.history.state?.idx === 'number'
      ? (window.history.state.idx as number)
      : 0;
    if (idx > 0) {
      navigate(-1);
    } else if (pathname.startsWith('/library/')) {
      navigate('/library');
    } else if (pathname.startsWith('/settings/')) {
      navigate('/settings');
    } else {
      navigate('/home');
    }
  }, [navigate, pathname, searchParams, searchQuery]);

  // Mouse Back button (button 3) & Alt+ArrowLeft return cleanly when Back is available.
  useEffect(() => {
    const onMouseUp = (e: MouseEvent) => {
      if (e.button === 3 && showBackButton && !fullScreen) {
        e.preventDefault();
        handleGoBack();
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.altKey && e.key === 'ArrowLeft' && showBackButton && !fullScreen) {
        e.preventDefault();
        handleGoBack();
      }
    };
    window.addEventListener('mouseup', onMouseUp);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mouseup', onMouseUp);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [showBackButton, fullScreen, handleGoBack]);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: 0 });
  }, [pathname]);

  let banner = null;
  if (mobile) {
    banner = (
      <Banner
        title="BitChord is best on desktop."
        detail="Full Lossless Addons, Library Downloads & Local Music, and 10-Band Studio EQ run natively on BitChord Desktop."
        action={
          <a className={bannerButtonClass} href={config.androidAppUrl} target="_blank" rel="noreferrer">
            Get the App
          </a>
        }
      />
    );
  } else if (extension.state === 'missing' && !bannerDismissed) {
    banner = (
      <Banner
        title="Connect the BitChord bridge for YouTube Music."
        detail="Local Music, Downloads, and BitChord Addons work standalone. Enable the extension for YouTube Music sign-in."
        action={
          <PrefetchLink className={bannerButtonClass} to="/extension">
            Setup Bridge
          </PrefetchLink>
        }
        onDismiss={dismissBanner}
      />
    );
  }

  return (
    <div
      data-app-shell
      data-has-back={showBackButton || undefined}
      className="grid h-full grid-rows-[minmax(0,1fr)_auto]"
      style={
        {
          '--side-panel-width': `${sidePanelWidth}px`,
          '--web-navigation-width': sidebarCollapsed ? '68px' : '248px',
        } as React.CSSProperties
      }
    >
      <WindowTitleBar />
      {/* The side panel slides in from beyond the right edge; never let it scroll the page. */}
      <div className="relative min-h-0 overflow-hidden bg-page">
        {/* Ambient Liquid Glass atmospheric wash (GPU-lightweight downscaled backdrop) */}
        <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden="true">
          <div
            className="absolute inset-0"
            style={{
              background:
                'radial-gradient(64% 58% at 18% 8%, rgba(132, 62, 84, 0.22) 0%, transparent 66%), radial-gradient(52% 48% at 86% 18%, rgba(86, 52, 74, 0.16) 0%, transparent 68%), radial-gradient(60% 50% at 50% 100%, rgba(92, 46, 62, 0.14) 0%, transparent 70%)',
            }}
          />
          {preblurredArt && (
            <img
              key={preblurredArt}
              src={preblurredArt}
              alt=""
              referrerPolicy="no-referrer"
              decoding="async"
              className="absolute inset-0 size-full scale-110 object-cover opacity-[0.17] transition-opacity duration-500"
            />
          )}
        </div>
        <Sidebar />
        <MobileTopBar />
        {/* Context-aware Back (<) button — only on drill-down detail pages and active Search results */}
        {showBackButton && !fullScreen && (
          <button
            type="button"
            onClick={handleGoBack}
            aria-label={t('back')}
            title={`${t('back')} (Alt + ←)`}
            className="liquid-glass-popover app-no-drag fixed top-3 left-[calc(var(--web-navigation-width)+14px)] z-[calc(var(--z-default)+15)] hidden size-8 place-items-center rounded-[10px] text-primary transition-[left,background-color,border-color,color,transform] duration-200 ease-out hover:border-white/30 hover:bg-white/[0.16] active:scale-92 sm:grid"
          >
            <ChevronLeft size={17} strokeWidth={2.3} />
          </button>
        )}
        {/* The page scrolls under the fixed sidebar and the floating player. */}
        <main
          ref={scrollRef}
          id="scrollable-page"
          className="absolute inset-0 overflow-x-hidden overflow-y-auto pl-(--web-navigation-width) transition-[padding-left] duration-250 ease-out data-tint:bg-(--page-tint) data-tint:transition-[background-color,padding-left] data-tint:duration-300 data-tint:ease-in max-sm:pt-(--mobile-top-bar-height) max-sm:pl-0"
        >
          {/* Clears the floating pill: its height, its offset, and some air. */}
          <div key={pathname} className="animate-page-in min-h-full pb-[calc(var(--player-pill-height)+var(--player-bottom-offset)+40px)]">
            <Outlet />
          </div>
        </main>
        <PlayerBar />
        <SidePanel />
      </div>
      {banner}
      {fullScreen && (
        <Suspense fallback={null}>
          <FullScreenPlayer />
        </Suspense>
      )}
      <FloatingLyricsPopup />
      <AudioPipelineModal />
      <DownloadStatusToast />
      <DownloadModal />
      <SongInfoModal />
    </div>
  );
}
