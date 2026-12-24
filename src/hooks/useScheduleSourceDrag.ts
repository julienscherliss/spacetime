import { taskHaptic } from '@/native/taskHaptics';
import { bindTaskTouchGuard, isDirectTouch, isTaskPressMovement, touchIntent, MOUSE_DRAG_SLOP, SCHEDULED_PICKUP_MS, TOUCH_DRAG_HOLD_MS, startTaskPressFeedback } from '@/lib/taskPress';
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { createTimelineDragAutoScroll } from '@/lib/timelineDragAutoScroll';
import { useCarryStore } from '@/store/carryStore';
import { useLibraryDragStore, type LibraryDragItem } from '@/store/libraryDragStore';

export const SPACE_SWIPE_PX = 80;

interface Options {
  onSwipeRight?: () => void;
  onSwipeLeft?: () => void;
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

export function useScheduleSourceDrag({ item, onTap, onHold, pickUpForDrop, onSwipeRight, onSwipeLeft }: Options) {
  const [swipeOffset, setSwipeOffset] = useState(0);
  const [dragGhost, setDragGhost] = useState<{ x: number; y: number } | null>(null);
  const stopTracking = useRef<(() => void) | null>(null);
  const dropFrame = useRef<number | null>(null);

  useEffect(() => () => {
    stopTracking.current?.();
    if (dropFrame.current !== null) cancelAnimationFrame(dropFrame.current);
  }, [item.id]);

  function onPointerDown(event: ReactPointerEvent) {
    if (event.button !== 0 || event.isPrimary === false || (event.target as Element).closest('[data-touch-ignore]')) return;
    if (stopTracking.current || dropFrame.current !== null || useCarryStore.getState().carried) return;

    const { clientX: originX, clientY: originY, pointerId } = event;
    const touch = isDirectTouch(event.pointerType);
    const startedAt = Date.now();
    const target = event.currentTarget as HTMLElement;
    let removeGuard: (() => void) | undefined;
    let canceled = false;
    const clearFeedback = startTaskPressFeedback(target, touch, !!onHold);
    const pickup = onHold && window.setTimeout(() => {
      cleanup();
      if (!useCarryStore.getState().carried) onHold();
    }, SCHEDULED_PICKUP_MS);
    let swipe = 0;
    let ticked = false;
    function disarm() {
      window.clearTimeout(pickup);
      clearFeedback();
    }
    // Both native touchmove and pointermove can arrive first. Lock the
    // direction once, before a resting press can turn into a drag.
    function trackSwipe(x: number, y: number) {
      const dx = x - originX;
      const dy = y - originY;
      if (!swipe) {
        if (!touch || dragging || Date.now() - startedAt >= TOUCH_DRAG_HOLD_MS ||
            !isTaskPressMovement(x, y, originX, originY) || Math.abs(dx) <= Math.abs(dy) * 1.5 ||
            !(dx > 0 ? onSwipeRight : onSwipeLeft)) return false;
        swipe = Math.sign(dx);
        disarm();
      }
      const travel = Math.max(0, swipe * dx);
      if (travel >= SPACE_SWIPE_PX && !ticked) {
        ticked = true;
        taskHaptic('threshold');
      }
      setSwipeOffset(swipe * Math.min(travel, SPACE_SWIPE_PX + 18));
      return true;
    }
    const edgeScroll = createTimelineDragAutoScroll();
    let dragging = false;
    function cleanup() {
      edgeScroll.stop();
      disarm();
      if (swipe) setSwipeOffset(0);
      window.removeEventListener('blur', cancel);
      window.removeEventListener('keydown', escape);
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
      if (trackSwipe(x, y)) return;
      if (!dragging && (touch ? isTaskPressMovement(x, y, originX, originY) : Math.hypot(x - originX, y - originY) >= MOUSE_DRAG_SLOP)) {
        if (touch && touchIntent(Date.now() - startedAt, Math.hypot(x - originX, y - originY)) !== 'drag') { canceled = true; cleanup(); return; }
        disarm();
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

    function escape(event: KeyboardEvent) { if (event.key === 'Escape') cancel(); }
    function cancel() {
      canceled = true;
      cleanup();
      setDragGhost(null);
    }

    function finish(event: PointerEvent) {
      if (event.pointerId !== pointerId) return;
      cleanup();
      setDragGhost(null);
      if (event.type === 'pointercancel' || canceled) return;
      if (swipe) {
        const dx = event.clientX - originX;
        if (swipe * dx >= SPACE_SWIPE_PX && Math.abs(dx) > Math.abs(event.clientY - originY) * 1.5) {
          if (swipe > 0) onSwipeRight?.();
          else onSwipeLeft?.();
        }
        return;
      }
      if (!dragging) {
        if (!isTaskPressMovement(event.clientX, event.clientY, originX, originY) &&
            (!onHold || Date.now() - startedAt < TOUCH_DRAG_HOLD_MS)) onTap();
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
      point => !canceled && (dragging || trackSwipe(point.clientX, point.clientY) || touchIntent(Date.now() - startedAt,
        Math.hypot(point.clientX - originX, point.clientY - originY)) === 'drag'),
      cancel, { x: originX, y: originY },
    );
    const onPointerMove = (event: PointerEvent) => move(event);
    stopTracking.current = cleanup;
    window.addEventListener('blur', cancel);
    window.addEventListener('keydown', escape);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', finish);
    window.addEventListener('pointercancel', finish);
  }

  return { dragGhost, onPointerDown, swipeOffset };
}
