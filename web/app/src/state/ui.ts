import { create } from 'zustand';

export type SidePanel = 'info' | 'eq' | 'up-next' | 'lyrics' | null;

export const MIN_SIDE_PANEL_WIDTH = 290;
export const MAX_SIDE_PANEL_WIDTH = 640;
export const DEFAULT_SIDE_PANEL_WIDTH = 360;

const BANNER_KEY = 'bitchord:install-banner-dismissed';
const PANEL_WIDTH_KEY = 'morbit:side-panel-width';
const SIDEBAR_COLLAPSED_KEY = 'bitchord:sidebar-collapsed';

function loadSidebarCollapsed(): boolean {
  if (typeof localStorage === 'undefined') return false;
  try {
    return localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === '1';
  } catch {
    return false;
  }
}

function clampPanelWidth(px: number): number {
  if (!Number.isFinite(px)) return DEFAULT_SIDE_PANEL_WIDTH;
  return Math.round(Math.max(MIN_SIDE_PANEL_WIDTH, Math.min(MAX_SIDE_PANEL_WIDTH, px)));
}

function loadPanelWidth(): number {
  if (typeof localStorage === 'undefined') return DEFAULT_SIDE_PANEL_WIDTH;
  try {
    const raw = Number(localStorage.getItem(PANEL_WIDTH_KEY));
    return raw > 0 ? clampPanelWidth(raw) : DEFAULT_SIDE_PANEL_WIDTH;
  } catch {
    return DEFAULT_SIDE_PANEL_WIDTH;
  }
}

function loadBannerDismissed(): boolean {
  if (typeof sessionStorage === 'undefined') return false;
  try {
    return sessionStorage.getItem(BANNER_KEY) === '1';
  } catch {
    return false;
  }
}

interface UiState {
  /** The right-hand Studio Inspector panel (Audio Info, 10-Band EQ, Lyrics, or Queue). */
  sidePanel: SidePanel;
  /** User-resizable side panel width in px (290..640). */
  sidePanelWidth: number;
  /** Floating draggable/resizable lyrics pop-up over Home & all pages. */
  floatingLyrics: boolean;
  toggleSidePanel: (panel: Exclude<SidePanel, null>) => void;
  setSidePanel: (panel: SidePanel) => void;
  closeSidePanel: () => void;
  setSidePanelWidth: (px: number) => void;
  setFloatingLyrics: (open: boolean) => void;
  popOutLyrics: () => void;
  dockLyrics: () => void;
  /** The full-screen player: artwork, controls and lyrics over the artwork's mesh (report §7). */
  fullScreen: boolean;
  setFullScreen: (open: boolean) => void;
  /** Android-style Audio Pipeline inspection dialog (opened from High quality / Lossless badge or PlayerBar). */
  audioPipelineOpen: boolean;
  setAudioPipelineOpen: (open: boolean) => void;
  /** Desktop sidebar minimized to compact icon/logo-only rail. */
  sidebarCollapsed: boolean;
  setSidebarCollapsed: (collapsed: boolean) => void;
  toggleSidebarCollapsed: () => void;
  /** The sidebar as a drawer, below 484px where it's otherwise hidden. */
  drawerOpen: boolean;
  setDrawerOpen: (open: boolean) => void;
  /** The extension install banner, dismissed for this tab only. */
  installBannerDismissed: boolean;
  dismissInstallBanner: () => void;
}

export const useUi = create<UiState>()((set) => ({
  sidePanel: null,
  sidePanelWidth: loadPanelWidth(),
  floatingLyrics: false,
  toggleSidePanel: (panel) =>
    set((s) => {
      if (panel === 'lyrics' && s.floatingLyrics) {
        return { floatingLyrics: false, sidePanel: 'lyrics' };
      }
      return { sidePanel: s.sidePanel === panel ? null : panel };
    }),
  setSidePanel: (sidePanel) =>
    set((s) => ({
      sidePanel,
      floatingLyrics: sidePanel === 'lyrics' ? false : s.floatingLyrics,
    })),
  closeSidePanel: () => set({ sidePanel: null }),
  setSidePanelWidth: (px) => {
    const clamped = clampPanelWidth(px);
    if (typeof localStorage !== 'undefined') {
      try {
        localStorage.setItem(PANEL_WIDTH_KEY, String(clamped));
      } catch {
        // Ignore storage quota
      }
    }
    set({ sidePanelWidth: clamped });
  },
  setFloatingLyrics: (floatingLyrics) =>
    set((s) => ({
      floatingLyrics,
      sidePanel: floatingLyrics && s.sidePanel === 'lyrics' ? null : s.sidePanel,
    })),
  popOutLyrics: () =>
    set((s) => ({
      floatingLyrics: true,
      sidePanel: s.sidePanel === 'lyrics' ? null : s.sidePanel,
    })),
  dockLyrics: () => set({ floatingLyrics: false, sidePanel: 'lyrics' }),
  fullScreen: false,
  setFullScreen: (fullScreen) => set({ fullScreen }),
  audioPipelineOpen: false,
  setAudioPipelineOpen: (audioPipelineOpen) => set({ audioPipelineOpen }),
  sidebarCollapsed: loadSidebarCollapsed(),
  setSidebarCollapsed: (sidebarCollapsed) => {
    if (typeof localStorage !== 'undefined') {
      try {
        localStorage.setItem(SIDEBAR_COLLAPSED_KEY, sidebarCollapsed ? '1' : '0');
      } catch {
        // Ignore
      }
    }
    set({ sidebarCollapsed });
  },
  toggleSidebarCollapsed: () =>
    set((s) => {
      const next = !s.sidebarCollapsed;
      if (typeof localStorage !== 'undefined') {
        try {
          localStorage.setItem(SIDEBAR_COLLAPSED_KEY, next ? '1' : '0');
        } catch {
          // Ignore
        }
      }
      return { sidebarCollapsed: next };
    }),
  drawerOpen: false,
  setDrawerOpen: (drawerOpen) => set({ drawerOpen }),
  installBannerDismissed: loadBannerDismissed(),
  dismissInstallBanner: () => {
    if (typeof sessionStorage !== 'undefined') {
      try {
        sessionStorage.setItem(BANNER_KEY, '1');
      } catch {
        // Ignore
      }
    }
    set({ installBannerDismissed: true });
  },
}));

// For browser-driven tests, next to __bcPlayer.
if (import.meta.env.DEV) Object.assign(window, { __bcUi: useUi });
