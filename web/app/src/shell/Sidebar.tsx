import {
  Info,
  ListMusic,
  PanelLeftClose,
  PanelLeftOpen,
  Puzzle,
  Settings,
  SlidersHorizontal,
} from 'lucide-react';
import { PrefetchLink, PrefetchNavLink } from '@/components/PrefetchLink';
import { LogoMark } from '@/components/icons/LogoMark';
import {
  AlbumsIcon,
  AllPlaylistsIcon,
  HomeIcon,
  NewIcon,
  RadioIcon,
  SearchIcon,
  type NavIconProps,
} from '@/components/icons/NavIcons';
import { hrefFor } from '@/components/music/links';
import { LIBRARY_SECTIONS } from '@/data/music/library';
import { useLibraryPlaylists, useSignedIn } from '@/data/music/queries';
import { useSpotifyPlaylists } from '@/data/spotify/queries';
import { useSpotifySignedIn } from '@/extension/useSpotifyAuth';
import { useT } from '@/i18n';
import { usePlayer } from '@/state/player';
import { useUi } from '@/state/ui';
import { AccountButton } from './AccountButton';

interface NavItem {
  to: string;
  label: string;
  end?: boolean;
  Icon: (props: NavIconProps) => React.ReactNode;
}

const item =
  'group flex h-9 items-center gap-2.5 mb-0.5 px-2 rounded-nav type-body-reduced text-secondary transition-[background-color,color,transform] duration-150 ease-out hover:bg-white/[0.08] hover:text-primary active:scale-[0.985] aria-[current=page]:bg-white/[0.12] aria-[current=page]:text-primary aria-[current=page]:shadow-[inset_0_1px_0_rgba(255,255,255,0.12)]';
const collapsedItem =
  'group mx-auto mb-1 flex size-10 items-center justify-center rounded-xl text-secondary transition-[background-color,color,transform] duration-150 ease-out hover:bg-white/[0.08] hover:text-primary active:scale-95 aria-[current=page]:bg-white/[0.13] aria-[current=page]:text-primary aria-[current=page]:shadow-[inset_0_1px_0_rgba(255,255,255,0.14)]';
const icon = 'inline-grid size-5 flex-none place-items-center text-secondary group-hover:text-primary group-aria-[current=page]:text-key';
const navLabel = 'min-w-0 truncate';
const sectionHeader = 'mt-4 mb-1 px-2 text-[10.5px] font-semibold tracking-[0.08em] text-tertiary uppercase';
const collapsedDivider = 'mx-2 my-2 h-px bg-white/8';
const list = 'flex flex-col';

function NavList({
  items,
  collapsed,
  onNavigate,
}: {
  items: NavItem[];
  collapsed: boolean;
  onNavigate: () => void;
}) {
  return (
    <ul className={list}>
      {items.map(({ to, label, end, Icon }) => (
        <li key={to}>
          <PrefetchNavLink
            to={to}
            end={end}
            className={collapsed ? collapsedItem : item}
            title={collapsed ? label : undefined}
            aria-label={label}
            onClick={onNavigate}
          >
            <Icon size={20} className={icon} />
            {!collapsed && <span className={navLabel}>{label}</span>}
          </PrefetchNavLink>
        </li>
      ))}
    </ul>
  );
}

function PlaylistsNav({ collapsed, onNavigate }: { collapsed: boolean; onNavigate: () => void }) {
  const t = useT();
  const playlists = useLibraryPlaylists();
  return (
    <>
      {collapsed ? <div className={collapsedDivider} /> : <h2 className={sectionHeader}>{t('playlists')}</h2>}
      <ul className={list}>
        <li>
          <PrefetchNavLink
            to="/library/playlists"
            className={collapsed ? collapsedItem : item}
            title={collapsed ? LIBRARY_SECTIONS.playlists.title : undefined}
            aria-label={LIBRARY_SECTIONS.playlists.title}
            onClick={onNavigate}
          >
            <AllPlaylistsIcon size={20} className={icon} />
            {!collapsed && <span className={navLabel}>{LIBRARY_SECTIONS.playlists.title}</span>}
          </PrefetchNavLink>
        </li>
        {!collapsed &&
          playlists.data?.map((playlist) => (
            <li key={playlist.id}>
              <PrefetchNavLink to={hrefFor(playlist) ?? '/library/playlists'} className={item} onClick={onNavigate}>
                <span className={icon}>
                  <ListMusic size={15} strokeWidth={1.9} />
                </span>
                <span className={navLabel}>{playlist.title}</span>
              </PrefetchNavLink>
            </li>
          ))}
      </ul>
    </>
  );
}

function SpotifyNav({ collapsed, onNavigate }: { collapsed: boolean; onNavigate: () => void }) {
  const playlists = useSpotifyPlaylists();
  return (
    <>
      {collapsed ? <div className={collapsedDivider} /> : <h2 className={sectionHeader}>Spotify</h2>}
      <ul className={list}>
        <li>
          <PrefetchNavLink
            to="/spotify"
            end
            className={collapsed ? collapsedItem : item}
            title={collapsed ? 'All Spotify Playlists' : undefined}
            aria-label="All Spotify Playlists"
            onClick={onNavigate}
          >
            <AllPlaylistsIcon size={20} className={icon} />
            {!collapsed && <span className={navLabel}>All Spotify Playlists</span>}
          </PrefetchNavLink>
        </li>
        {!collapsed &&
          playlists.data?.map((playlist) => (
            <li key={playlist.id}>
              <PrefetchNavLink to={`/spotify/playlist/${encodeURIComponent(playlist.id)}`} className={item} onClick={onNavigate}>
                <span className={icon}>
                  <ListMusic size={15} strokeWidth={1.9} />
                </span>
                <span className={navLabel}>{playlist.name}</span>
              </PrefetchNavLink>
            </li>
          ))}
      </ul>
    </>
  );
}

/** Android-parity BitChord sidebar: 5 primary tabs (Home, Explore, Radio, Library, Search); Downloads & Local Music live inside Library. */
export function Sidebar() {
  const t = useT();
  const drawerOpen = useUi((s) => s.drawerOpen);
  const setDrawerOpen = useUi((s) => s.setDrawerOpen);
  const sidebarCollapsed = useUi((s) => s.sidebarCollapsed);
  const toggleSidebarCollapsed = useUi((s) => s.toggleSidebarCollapsed);
  const signedIn = useSignedIn();
  const spotifySignedIn = useSpotifySignedIn();
  const playing = usePlayer((s) => s.status === 'playing' || s.status === 'buffering');
  const close = () => setDrawerOpen(false);

  const collapsed = sidebarCollapsed && !drawerOpen;

  const primaryNav: NavItem[] = [
    { to: '/home', label: t('home'), Icon: HomeIcon },
    { to: '/new', label: t('explore'), Icon: NewIcon },
    { to: '/radio', label: t('radio'), Icon: RadioIcon },
    { to: '/library', label: t('library'), Icon: AlbumsIcon },
    { to: '/search', label: t('search'), Icon: SearchIcon },
  ];

  return (
    <>
      <nav
        className="glass-material absolute inset-y-0 left-0 z-(--z-web-chrome) flex w-(--web-navigation-width) flex-col border-r border-white/10 transition-[width] duration-250 ease-out max-sm:w-[min(290px,82vw)] max-sm:-translate-x-full max-sm:shadow-glass max-sm:transition-transform max-sm:duration-(--duration-panel) max-sm:ease-panel max-sm:data-[open=true]:translate-none"
        data-open={drawerOpen}
        data-collapsed={collapsed || undefined}
        aria-label="Main"
      >
        {/* Minimalist Brand Header (draggable on frameless desktop) */}
        <div
          className={`app-drag flex h-16 items-center border-b border-white/8 ${
            collapsed ? 'justify-center px-2' : 'justify-between gap-2 px-4'
          }`}
        >
          <PrefetchLink
            to="/home"
            className="app-no-drag inline-flex items-center gap-2.5 rounded-xl py-1 transition-transform duration-200 hover:scale-[1.03] active:scale-95"
            aria-label="BitChord Home"
            title="BitChord"
            onClick={close}
          >
            <LogoMark badge size={collapsed ? 34 : 32} playing={playing} />
            {!collapsed && <span className="text-[16px] font-bold tracking-[-0.02em] text-primary">BitChord</span>}
          </PrefetchLink>

          {!collapsed && (
            <button
              type="button"
              onClick={toggleSidebarCollapsed}
              aria-label="Minimize sidebar"
              title="Minimize sidebar"
              className="app-no-drag hidden size-8 place-items-center rounded-lg text-secondary transition-colors hover:bg-white/[0.08] hover:text-primary active:scale-95 sm:grid"
            >
              <PanelLeftClose size={17} strokeWidth={1.9} />
            </button>
          )}
        </div>

        <div className={`min-h-0 flex-1 overflow-y-auto py-2.5 [scrollbar-width:none] ${collapsed ? 'px-1.5' : 'px-3'}`}>
          {collapsed && (
            <>
              <button
                type="button"
                onClick={toggleSidebarCollapsed}
                aria-label="Expand sidebar"
                title="Expand sidebar"
                className="mx-auto mb-1 hidden size-10 place-items-center rounded-xl text-secondary transition-colors hover:bg-white/[0.08] hover:text-primary active:scale-95 sm:grid"
              >
                <PanelLeftOpen size={18} strokeWidth={1.9} />
              </button>
              <div className={collapsedDivider} />
            </>
          )}

          {/* Primary Android Navigation (Home, Explore, Radio, Library, Search) */}
          <NavList items={primaryNav} collapsed={collapsed} onNavigate={close} />

          {/* Audio & Sources */}
          {collapsed ? <div className={collapsedDivider} /> : <h2 className={sectionHeader}>{t('sourcesAudio')}</h2>}
          <ul className={list}>
            <li>
              <PrefetchNavLink
                to="/addons"
                className={collapsed ? collapsedItem : item}
                title={collapsed ? t('addons') : undefined}
                aria-label={t('addons')}
                onClick={close}
              >
                <span className={icon}>
                  <Puzzle size={17} strokeWidth={1.9} />
                </span>
                {!collapsed && <span className={navLabel}>{t('addons')}</span>}
              </PrefetchNavLink>
            </li>
            <li>
              <PrefetchNavLink
                to="/eq"
                className={collapsed ? collapsedItem : item}
                title={collapsed ? t('equalizer') : undefined}
                aria-label={t('equalizer')}
                onClick={close}
              >
                <span className={icon}>
                  <SlidersHorizontal size={17} strokeWidth={1.9} />
                </span>
                {!collapsed && <span className={navLabel}>{t('equalizer')}</span>}
              </PrefetchNavLink>
            </li>
          </ul>

          {signedIn && <PlaylistsNav collapsed={collapsed} onNavigate={close} />}
          {spotifySignedIn && <SpotifyNav collapsed={collapsed} onNavigate={close} />}
        </div>

        {/* Footer Attribution & Utilities */}
        <div
          className={`flex border-t border-white/8 py-3 ${
            collapsed ? 'flex-col items-center gap-1.5 px-2' : 'flex-col gap-2 px-3'
          }`}
        >
          <AccountButton collapsed={collapsed} />
          {collapsed ? (
            <>
              <PrefetchNavLink
                to="/about"
                className="grid size-9 place-items-center rounded-xl text-tertiary transition-colors hover:bg-white/[0.08] hover:text-primary aria-[current=page]:bg-white/[0.12] aria-[current=page]:text-primary"
                aria-label={t('aboutBitChord')}
                title={t('aboutBitChord')}
                onClick={close}
              >
                <Info size={16} strokeWidth={1.9} />
              </PrefetchNavLink>
              <PrefetchNavLink
                to="/settings"
                className="grid size-9 place-items-center rounded-xl text-secondary transition-colors hover:bg-white/[0.08] hover:text-primary aria-[current=page]:bg-white/[0.12] aria-[current=page]:text-primary"
                aria-label={t('settings')}
                title={t('settings')}
                onClick={close}
              >
                <Settings size={16} strokeWidth={1.9} />
              </PrefetchNavLink>
            </>
          ) : (
            <div className="flex items-center justify-between px-1">
              <PrefetchNavLink
                to="/about"
                className="inline-flex items-center gap-1.5 rounded-nav px-1.5 py-1 text-[11px] font-medium text-tertiary transition-colors hover:bg-white/[0.08] hover:text-primary aria-[current=page]:text-primary"
                title={t('aboutBitChord')}
                onClick={close}
              >
                <Info size={13} />
                <span className="truncate">{t('aboutBitChord')}</span>
              </PrefetchNavLink>
              <PrefetchNavLink
                to="/settings"
                className="grid size-7 shrink-0 place-items-center rounded-nav text-secondary transition-colors hover:bg-white/[0.08] hover:text-primary aria-[current=page]:bg-white/[0.1] aria-[current=page]:text-primary"
                aria-label={t('settings')}
                title={t('settings')}
                onClick={close}
              >
                <Settings size={16} strokeWidth={1.9} />
              </PrefetchNavLink>
            </div>
          )}
        </div>
      </nav>
      {drawerOpen && <div className="absolute inset-0 z-[calc(var(--z-web-chrome)-1)] hidden bg-scrim max-sm:block" onClick={close} aria-hidden="true" />}
    </>
  );
}
