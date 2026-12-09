import { Menu } from 'lucide-react';
import { PrefetchLink } from '@/components/PrefetchLink';
import { LogoMark } from '@/components/icons/LogoMark';
import { usePlayer } from '@/state/player';
import { useUi } from '@/state/ui';

/** Below 484px the sidebar folds into this bar and a drawer (report §11). */
export function MobileTopBar() {
  const setDrawerOpen = useUi((s) => s.setDrawerOpen);
  const playing = usePlayer((s) => s.status === 'playing' || s.status === 'buffering');
  return (
    <header className="hidden max-sm:absolute max-sm:inset-x-0 max-sm:top-0 max-sm:z-[calc(var(--z-web-chrome)-2)] max-sm:grid max-sm:h-(--mobile-top-bar-height) max-sm:grid-cols-[44px_1fr_44px] max-sm:items-center max-sm:px-3.5 max-sm:glass-material">
      <button className="grid size-11 place-items-center rounded-full" aria-label="Open menu" onClick={() => setDrawerOpen(true)}>
        <Menu size={22} strokeWidth={2} />
      </button>
      <PrefetchLink
        to="/home"
        className="inline-flex items-center gap-2 justify-self-center rounded-[10px] transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] hover:scale-105 active:scale-95"
        aria-label="BitChord Home"
      >
        <LogoMark badge size={28} playing={playing} />
        <span className="text-[14px] font-bold tracking-[-0.02em] text-primary">BitChord</span>
      </PrefetchLink>
      <span className="w-11" />
    </header>
  );
}
