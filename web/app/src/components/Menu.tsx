import { Check } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

export type MenuPlacement = 'above-start' | 'above-end' | 'below-start' | 'below-end';

interface MenuProps {
  /** The element the menu opens from. */
  anchor: HTMLElement;
  placement?: MenuPlacement;
  onClose: () => void;
  label: string;
  /** At least as wide as the anchor (a pop-up button's menu). */
  matchWidth?: boolean;
  children: ReactNode;
}

/**
 * iOS-style frosted glass contextual menu (matching Android BitChord IosMenu.kt):
 * dark frosted glass, 248px minimum, crisp hairline separators, quick action tiles,
 * optional subtitles, and spring pop-in animation.
 */
export function Menu({ anchor, placement = 'below-end', onClose, label, matchWidth, children }: MenuProps) {
  const panel = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<React.CSSProperties>({ visibility: 'hidden' });

  useLayoutEffect(() => {
    const rect = anchor.getBoundingClientRect();
    const gap = 8;
    const width = matchWidth ? { minWidth: rect.width } : {};
    const spaceAbove = rect.top - 2 * gap;
    const spaceBelow = window.innerHeight - rect.bottom - 2 * gap;
    const openAbove =
      placement === 'above-start' || placement === 'above-end'
        ? spaceAbove >= 180 || spaceAbove >= spaceBelow
        : spaceBelow < 220 && spaceAbove > spaceBelow;

    if (openAbove) {
      const above = {
        bottom: Math.max(8, window.innerHeight - rect.top + gap),
        maxHeight: Math.max(160, Math.min(580, spaceAbove)),
        ...width,
      };
      setPosition(
        placement === 'above-start'
          ? { left: Math.max(8, Math.min(rect.left, window.innerWidth - 264)), ...above }
          : { right: Math.max(8, window.innerWidth - rect.right), ...above },
      );
    } else {
      const below = {
        top: Math.max(8, rect.bottom + gap),
        maxHeight: Math.max(160, Math.min(580, spaceBelow)),
        ...width,
      };
      setPosition(
        placement === 'below-start'
          ? { left: Math.max(8, Math.min(rect.left, window.innerWidth - Math.max(264, rect.width + 16))), ...below }
          : { right: Math.max(8, window.innerWidth - rect.right), ...below },
      );
    }
  }, [anchor, placement, matchWidth]);

  useEffect(() => {
    panel.current?.querySelector<HTMLElement>('[role^="menuitem"]')?.focus({ preventScroll: true });
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        onClose();
        anchor.focus();
      } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        const tag = (document.activeElement as HTMLElement | null)?.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA') return;
        event.preventDefault();
        const items = [...(panel.current?.querySelectorAll<HTMLElement>('[role^="menuitem"]:not(:disabled)') ?? [])];
        if (!items.length) return;
        const index = items.indexOf(document.activeElement as HTMLElement);
        const next = event.key === 'ArrowDown' ? index + 1 : index - 1;
        items[(next + items.length) % items.length]?.focus();
      }
    };
    const onScroll = (event: Event) => {
      if (!panel.current?.contains(event.target as Node)) onClose();
    };
    document.addEventListener('keydown', onKey, true);
    document.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onClose);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      document.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onClose);
    };
  }, [anchor, onClose]);

  return createPortal(
    <>
      <div className="fixed inset-0 z-[calc(var(--z-modal)+59)]" onPointerDown={onClose} aria-hidden="true" />
      <div
        ref={panel}
        className="liquid-glass-popover fixed z-[calc(var(--z-modal)+60)] max-w-[310px] min-w-[248px] animate-menu-pop overflow-y-auto rounded-[16px] p-1.5"
        style={position}
        role="menu"
        aria-label={label}
      >
        {children}
      </div>
    </>,
    document.body,
  );
}

/** Top row of iOS quick-action glass tiles (Favorite, Dislike, Share). */
export function MenuQuickActions({ children }: { children: ReactNode }) {
  return <div className="grid auto-cols-fr grid-flow-col gap-1.5 px-0.5 pt-0.5 pb-1">{children}</div>;
}

export function MenuQuickTile({
  icon,
  label,
  active,
  disabled,
  onSelect,
}: {
  icon: ReactNode;
  label: string;
  active?: boolean;
  disabled?: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      role="menuitem"
      disabled={disabled}
      onClick={onSelect}
      className={`flex flex-col items-center justify-center gap-1 rounded-[11px] border px-2 py-2 text-center transition-[background-color,transform,color,border-color] duration-150 enabled:active:scale-94 disabled:opacity-45 ${
        active
          ? 'border-[#ff385c]/40 bg-[#ff385c]/16 text-[#ff5a78]'
          : 'border-white/7 bg-white/[0.06] text-primary enabled:hover:bg-white/[0.12]'
      }`}
    >
      <span className="grid size-5 place-items-center">{icon}</span>
      <span className="max-w-full truncate text-[11px] leading-tight font-medium">{label}</span>
    </button>
  );
}

interface MenuItemProps {
  onSelect: () => void;
  icon?: ReactNode;
  /** Secondary subtitle line under the item label (e.g. album or artist name). */
  description?: string | null;
  /** Highlight label/icon in accent colour (e.g. active timer or offset). */
  accent?: boolean;
  /** Shows a checkmark (a radio-style choice); null leaves the space empty. */
  checked?: boolean | null;
  destructive?: boolean;
  disabled?: boolean;
  /** Extra text or chevron at the trailing edge. */
  trailing?: ReactNode;
  children: ReactNode;
}

export function MenuItem({
  onSelect,
  icon,
  description,
  accent,
  checked,
  destructive,
  disabled,
  trailing,
  children,
}: MenuItemProps) {
  return (
    <button
      type="button"
      className={`flex min-h-[34px] w-full items-center gap-2.5 rounded-[10px] px-2.5 py-1.5 text-start type-body transition-colors duration-100 enabled:hover:bg-white/[0.1] focus-visible:bg-white/[0.1] disabled:opacity-45 ${
        destructive ? 'text-destructive' : accent ? 'text-[#ff5a78]' : 'text-primary'
      }`}
      role={checked === undefined ? 'menuitem' : 'menuitemradio'}
      aria-checked={checked === undefined ? undefined : !!checked}
      data-destructive={destructive || undefined}
      disabled={disabled}
      onClick={onSelect}
    >
      {checked !== undefined && (
        <span className="inline-grid w-3.5 flex-none place-items-center text-key">
          {checked && <Check size={14} strokeWidth={2.6} />}
        </span>
      )}
      {icon && (
        <span
          className={`inline-grid w-5 flex-none place-items-center ${
            destructive ? 'text-destructive' : accent ? 'text-[#ff5a78]' : 'text-secondary'
          }`}
        >
          {icon}
        </span>
      )}
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate leading-snug">{children}</span>
        {description && <span className="truncate text-[11px] leading-tight text-tertiary">{description}</span>}
      </span>
      {trailing && <span className="flex-none text-[12px] text-secondary">{trailing}</span>}
    </button>
  );
}

export function MenuSeparator() {
  return <div className="mx-2 my-1 border-t border-white/[0.08]" role="separator" />;
}

/** A non-interactive heading inside a menu. */
export function MenuHeader({ children }: { children: ReactNode }) {
  return (
    <div className="px-2.5 pt-1.5 pb-1 text-[11px] font-semibold tracking-[0.04em] text-tertiary uppercase">
      {children}
    </div>
  );
}
