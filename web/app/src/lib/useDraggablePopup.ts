import { useCallback, useEffect, useRef } from 'react';

const INTERACTIVE_SELECTOR = 'button, a, input, select, textarea, [role="button"], [role="slider"], [role="menuitem"]';

/**
 * 120fps GPU-accelerated drag-anywhere hook for modal / pop-up cards.
 * Mutates `translate3d(x, y, 0)` directly on the DOM element during pointermove
 * (zero React re-renders while dragging) and resets cleanly when the pop-up closes.
 */
export function useDraggablePopup(open: boolean) {
  const cardRef = useRef<HTMLDivElement>(null);
  const offsetRef = useRef({ x: 0, y: 0 });

  useEffect(() => {
    if (!open) {
      offsetRef.current = { x: 0, y: 0 };
      if (cardRef.current) {
        cardRef.current.style.transform = '';
      }
    }
  }, [open]);

  const onDragPointerDown = useCallback((e: React.PointerEvent<HTMLElement>) => {
    if (e.button !== 0) return;
    if ((e.target as HTMLElement | null)?.closest(INTERACTIVE_SELECTOR)) return;
    const card = cardRef.current;
    if (!card) return;

    const handle = e.currentTarget;
    const startX = e.clientX;
    const startY = e.clientY;
    const baseX = offsetRef.current.x;
    const baseY = offsetRef.current.y;
    let moved = false;

    const onMove = (ev: PointerEvent) => {
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      if (!moved) {
        if (Math.hypot(dx, dy) < 4) return;
        moved = true;
        try {
          handle.setPointerCapture(e.pointerId);
        } catch {
          // Ignore
        }
        card.style.willChange = 'transform';
        document.body.style.userSelect = 'none';
      }
      const nextX = Math.round(baseX + dx);
      const nextY = Math.round(baseY + dy);
      offsetRef.current = { x: nextX, y: nextY };
      card.style.transform = `translate3d(${nextX}px, ${nextY}px, 0)`;
    };

    const onUp = (ev: PointerEvent) => {
      if (moved) {
        card.style.willChange = 'auto';
        document.body.style.userSelect = '';
        if (handle.hasPointerCapture(ev.pointerId)) {
          try {
            handle.releasePointerCapture(ev.pointerId);
          } catch {
            // Ignore
          }
        }
      }
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  }, []);

  return { cardRef, onDragPointerDown };
}
