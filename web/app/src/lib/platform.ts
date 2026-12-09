export type DesktopWindowAction = 'minimize' | 'toggle-maximize' | 'close' | 'get-state' | 'toggle-always-on-top';

export interface DesktopWindowState {
  maximized: boolean;
  alwaysOnTop: boolean;
}

interface DesktopGlobal {
  bitchordDesktop?: {
    isDesktop?: boolean;
    platform?: string;
    version?: string;
    openYoutubeLogin?: () => Promise<void>;
    windowAction?: (action: DesktopWindowAction) => Promise<DesktopWindowState>;
    onWindowState?: (listener: (state: DesktopWindowState) => void) => () => void;
  };
}

/** True when running inside the Morbit / BitChord Windows desktop executable. */
export function isDesktopApp(): boolean {
  return typeof window !== 'undefined' && Boolean((window as unknown as DesktopGlobal).bitchordDesktop?.isDesktop);
}

/** Opens the in-app YouTube Music sign-in window when running in the desktop executable. */
export function openDesktopYtLogin(): void {
  void (window as unknown as DesktopGlobal).bitchordDesktop?.openYoutubeLogin?.();
}

export function desktopWindowAction(action: DesktopWindowAction): Promise<DesktopWindowState | null> {
  const api = (window as unknown as DesktopGlobal).bitchordDesktop;
  if (!api?.windowAction) return Promise.resolve(null);
  return api.windowAction(action).catch(() => null);
}

export function onDesktopWindowState(listener: (state: DesktopWindowState) => void): () => void {
  const api = (window as unknown as DesktopGlobal).bitchordDesktop;
  if (!api?.onWindowState) return () => {};
  return api.onWindowState(listener);
}

/**
 * Mobile browsers can't install the extension, so they get the Android app
 * banner instead of the install prompt (prompt §1).
 */
export function isMobileBrowser(): boolean {
  if (isDesktopApp()) return false;
  const uaData = (navigator as Navigator & { userAgentData?: { mobile?: boolean } }).userAgentData;
  if (typeof uaData?.mobile === 'boolean') return uaData.mobile;
  return /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);
}
