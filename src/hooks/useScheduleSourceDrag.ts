import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { scrollTimelineAtDragEdge } from '@/lib/scheduleViewport';
import { useCarryStore } from '@/store/carryStore';
import { useLibraryDragStore, type LibraryDragItem } from '@/store/libraryDragStore';

interface Options {
  item: LibraryDragItem;
  onTap: () => void;
  onHold?: () => void;
  pickUpForDrop: () => void;
}

function findDropTarget(x: number, y: number) {
  const element = document.elementFromPoint(x, y);
  if (element?.closest('[data-library-panel]')) return null;
  return element?.closest('[data-timeline-column], [data-sequencer-grid]') ? element : null;
}

export function useScheduleSourceDrag({ item, onTap, onHold, pickUpForDrop }: Options) {
  const [dragGhost, setDragGhost] = useState<{ x: number; y: number } | null>(null);
  const stopTracking = useRef<(() => void) | null>(null);
  const dropFrame = useRef<number | null>(null);

  useEffect(() => () => {
    stopTracking.current?.();
    if (dropFrame.current !== null) cancelAnimationFrame(dropFrame.current);
  }, []);

  function onPointerDown(event: ReactPointerEvent) {
    if (event.button !== 0 || event.isPrimary === false || (event.target as Element).closest('[data-touch-ignore]')) return;
    if (stopTracking.current || dropFrame.current !== null) return;

    const { clientX: originX, clientY: originY, pointerId } = event;
    let dragging = false;
    let held = false;
    const holdTimer = onHold ? setTimeout(() => {
      held = true;
      onHold();
    }, 400) : undefined;

    function cleanup() {
      clearTimeout(holdTimer);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', finish);
      window.removeEventListener('pointercancel', finish);
      stopTracking.current = null;
      if (dragging) useLibraryDragStore.getState().end();
    }

    function move(event: PointerEvent) {
      if (event.pointerId !== pointerId || held) return;
      const { clientX: x, clientY: y } = event;
      if (!dragging && Math.hypot(x - originX, y - originY) > 6) {
        clearTimeout(holdTimer);
        dragging = true;
        useLibraryDragStore.getState().start(item, x, y);
      }
      if (!dragging) return;
      let dropTarget = findDropTarget(x, y);
      const column = dropTarget?.closest<HTMLElement>('[data-timeline-column]');
      if (column) {
        scrollTimelineAtDragEdge(column, y);
        dropTarget = findDropTarget(x, y);
      }
      const overSurface = !!dropTarget;
      const targetDate = dropTarget?.closest('[data-timeline-column]')?.getAttribute('data-column-date') ?? null;
      useLibraryDragStore.getState().move(x, y, overSurface, targetDate);
      setDragGhost(overSurface ? null : { x, y });
    }

    function finish(event: PointerEvent) {
      if (event.pointerId !== pointerId) return;
      cleanup();
      setDragGhost(null);
      if (event.type === 'pointercancel' || held) return;
      if (!dragging) {
        onTap();
        return;
      }
      const { clientX, clientY, pointerType } = event;
      if (!findDropTarget(clientX, clientY)) return;

      // Let the existing carry handler place the task with normal grid snapping and collision rules.
      dropFrame.current = requestAnimationFrame(() => {
        dropFrame.current = null;
        const target = findDropTarget(clientX, clientY);
        if (!target || typeof PointerEvent !== 'function') return;
        pickUpForDrop();
        const pickedUp = useCarryStore.getState().carried;
        if (pickedUp?.taskId !== item.id) return;
        const options: PointerEventInit = {
          clientX, clientY, pointerType: pointerType || 'mouse',
          bubbles: true, cancelable: true, isPrimary: true, pointerId: 9999,
        };
        try {
          target.dispatchEvent(new PointerEvent('pointerdown', options));
          target.dispatchEvent(new PointerEvent('pointerup', options));
        } finally {
          if (useCarryStore.getState().carried === pickedUp) useCarryStore.getState().cancel();
        }
      });
    }

    stopTracking.current = cleanup;
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', finish);
    window.addEventListener('pointercancel', finish);
  }

  return { dragGhost, onPointerDown };
}
