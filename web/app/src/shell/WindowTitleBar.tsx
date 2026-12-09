import { useEffect, useState } from 'react';
import { desktopWindowAction, isDesktopApp, onDesktopWindowState } from '@/lib/platform';

/**
 * Seamless frameless desktop chrome:
 * - Invisible top drag strip so the window moves effortlessly from any empty top area
 * - Instant, GPU-smooth Minimize / Maximize / Close buttons integrated cleanly into the surface
 */
export function WindowTitleBar() {
  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    if (!isDesktopApp()) return;
    void desktopWindowAction('get-state').then((st) => {
      if (st) setMaximized(st.maximized);
    });
    return onDesktopWindowState((st) => setMaximized(st.maximized));
  }, []);

  if (!isDesktopApp()) return null;

  const handleToggleMaximize = () => {
    // Optimistic icon swap on first frame for instant responsiveness; IPC confirms state.
    setMaximized((prev) => !prev);
    void desktopWindowAction('toggle-maximize').then((st) => {
      if (st) setMaximized(st.maximized);
    });
  };

  return (
    <>
      {/* Seamless top drag strip (starts after sidebar so sidebar header collapse button stays clickable) */}
      <div
        className="app-drag pointer-events-auto fixed top-0 right-[132px] left-(--web-navigation-width) z-[calc(var(--z-web-chrome)+1)] h-8 max-sm:left-0"
        onDoubleClick={handleToggleMaximize}
        aria-hidden="true"
      />

      {/* Flush, borderless Window Controls integrated directly into the app surface */}
      <div
        className="app-no-drag fixed top-0 right-0 z-[calc(var(--z-modal)+40)] flex h-9 items-center"
        role="group"
        aria-label="Window controls"
      >
        <button
          type="button"
          onClick={() => void desktopWindowAction('minimize')}
          aria-label="Minimize"
          title="Minimize"
          className="group grid h-9 w-11 place-items-center text-white/60 transition-colors duration-120 ease-out hover:bg-white/[0.08] hover:text-white active:bg-white/[0.13]"
        >
          <svg
            width="11"
            height="11"
            viewBox="0 0 11 11"
            fill="none"
            aria-hidden="true"
            className="transition-transform duration-120 ease-out group-active:scale-85"
          >
            <path d="M1.5 5.5H9.5" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
          </svg>
        </button>

        <button
          type="button"
          onClick={handleToggleMaximize}
          aria-label={maximized ? 'Restore window' : 'Maximize window'}
          title={maximized ? 'Restore' : 'Maximize'}
          className="group grid h-9 w-11 place-items-center text-white/60 transition-colors duration-120 ease-out hover:bg-white/[0.08] hover:text-white active:bg-white/[0.13]"
        >
          {maximized ? (
            <svg
              width="11"
              height="11"
              viewBox="0 0 11 11"
              fill="none"
              aria-hidden="true"
              className="transition-transform duration-120 ease-out group-active:scale-85"
            >
              <rect x="1.75" y="3.25" width="5.75" height="5.75" rx="0.9" stroke="currentColor" strokeWidth="1.15" />
              <path
                d="M3.5 3.25V2.3C3.5 1.85 3.85 1.5 4.3 1.5H8.4C8.85 1.5 9.2 1.85 9.2 2.3V6.4C9.2 6.85 8.85 7.2 8.4 7.2H7.5"
                stroke="currentColor"
                strokeWidth="1.1"
                strokeLinecap="round"
              />
            </svg>
          ) : (
            <svg
              width="11"
              height="11"
              viewBox="0 0 11 11"
              fill="none"
              aria-hidden="true"
              className="transition-transform duration-120 ease-out group-active:scale-85"
            >
              <rect x="1.75" y="1.75" width="7.5" height="7.5" rx="1" stroke="currentColor" strokeWidth="1.15" />
            </svg>
          )}
        </button>

        <button
          type="button"
          onClick={() => void desktopWindowAction('close')}
          aria-label="Close"
          title="Close"
          className="group grid h-9 w-11 place-items-center text-white/60 transition-colors duration-120 ease-out hover:bg-[#e81123]/92 hover:text-white active:bg-[#c50f1f]"
        >
          <svg
            width="11"
            height="11"
            viewBox="0 0 11 11"
            fill="none"
            aria-hidden="true"
            className="transition-transform duration-120 ease-out group-active:scale-85"
          >
            <path d="M2.2 2.2L8.8 8.8M8.8 2.2L2.2 8.8" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
          </svg>
        </button>
      </div>
    </>
  );
}
