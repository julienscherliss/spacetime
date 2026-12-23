import { bindTaskTouchGuard, isDirectTouch, isTaskPressMovement, touchIntent, MOUSE_DRAG_SLOP, TOUCH_CARRY_HOLD_MS, TOUCH_DRAG_HOLD_MS } from '@/lib/taskPress';
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { createTimelineDragAutoScroll } from '@/lib/timelineDragAutoScroll';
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
    const touch = isDirectTouch(event.pointerType);
    const startedAt = Date.now();
    const target = event.currentTarget as HTMLElement;
    let removeGuard: (() => void) | undefined;
    let canceled = false;
    const armTimer = touch ? setTimeout(() => {
      target.dataset.taskPressReady = 'true';
      navigator.vibrate?.(15);
    }, TOUCH_DRAG_HOLD_MS) : undefined;
    const edgeScroll = createTimelineDragAutoScroll();
    let dragging = false;
    function cleanup() {
      edgeScroll.stop();
      clearTimeout(armTimer);
      delete target.dataset.taskPressReady;
      removeGuard?.();
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', finish);
      window.removeEventListener('pointercancel', finish);
      stopTracking.current = null;
      if (dragging) useLibraryDragStore.getState().end();
    }

    function move(event: PointerEvent, fromScroll = false) {
      if (event.pointerId !== pointerId) return;
      const { clientX: x, clientY: y } = event;
      if (!dragging && (touch ? isTaskPressMovement(x, y, originX, originY) : Math.hypot(x - originX, y - originY) >= MOUSE_DRAG_SLOP)) {
        if (touch && touchIntent(Date.now() - startedAt, Math.hypot(x - originX, y - originY)) !== 'drag') { canceled = true; cleanup(); return; }
        clearTimeout(armTimer); delete target.dataset.taskPressReady;
        dragging = true;
        useLibraryDragStore.getState().start(item, x, y);
      }
      if (!dragging) return;
      const dropTarget = findDropTarget(x, y);
      const column = dropTarget?.closest<HTMLElement>('[data-timeline-column]');
      if (!fromScroll) edgeScroll.update(column ?? null, x, y,
        () => move(event, true), () => dragging && !canceled && !!stopTracking.current);
      const overSurface = !!dropTarget;
      const targetDate = dropTarget?.closest('[data-timeline-column]')?.getAttribute('data-column-date') ?? null;
      useLibraryDragStore.getState().move(x, y, overSurface, targetDate);
      setDragGhost(overSurface ? null : { x, y });
    }

    function finish(event: PointerEvent) {
      if (event.pointerId !== pointerId) return;
      cleanup();
      setDragGhost(null);
      if (event.type === 'pointercancel' || canceled) return;
      if (!dragging) {
        // Hold-and-release still places Space items. Holding longer must
        // never hijack a drag in progress.
        if (onHold && Date.now() - startedAt >= (touch ? TOUCH_CARRY_HOLD_MS : 400)) onHold();
        else onTap();
        return;
      }
      const { clientX, clientY, pointerType } = event;
      // A list has no precise time axis. Carry the item into Split day
      // and let the user choose a slot before creating or moving anything.
      if (document.elementFromPoint(clientX, clientY)?.closest('[data-day-agenda]')) {
        pickUpForDrop();
        return;
      }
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

    if (touch) removeGuard = bindTaskTouchGuard(
      point => !canceled && (dragging || touchIntent(Date.now() - startedAt,
        Math.hypot(point.clientX - originX, point.clientY - originY)) === 'drag'),
      () => { canceled = true; cleanup(); setDragGhost(null); }, { x: originX, y: originY },
    );
    const onPointerMove = (event: PointerEvent) => move(event);
    stopTracking.current = cleanup;
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', finish);
    window.addEventListener('pointercancel', finish);
  }

  return { dragGhost, onPointerDown };
}
