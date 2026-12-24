import { useEffect, useRef, type PointerEvent, type MouseEvent } from 'react';
import { startTaskPressFeedback, SCHEDULED_PICKUP_MS, bindTaskTouchGuard, bridgeTaskTouchHandoff, isDirectTouch, MOUSE_DRAG_SLOP, TASK_PRESS_SLOP, TOUCH_DRAG_HOLD_MS } from '@/lib/taskPress';
import { useCarryStore } from '@/store/carryStore';

// Shared by calendar agenda and Day/Week list rows. A stationary hold picks up the row.
export function useTaskRowPress(resetKey: string | null) {
  const cleanupRef = useRef<(() => void) | null>(null);
  const suppressTap = useRef(false);
  useEffect(() => () => cleanupRef.current?.(), [resetKey]);

  function begin(event: PointerEvent<HTMLElement>, onCarry: () => void, onDrag?: (event: globalThis.PointerEvent) => void) {
    if (event.isPrimary === false) { cleanupRef.current?.(); suppressTap.current = true; return; }
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    cleanupRef.current?.();
    suppressTap.current = false;
    if (useCarryStore.getState().carried) return;
    const { clientX, clientY, pointerId, pointerType, currentTarget } = event;
    const touch = isDirectTouch(pointerType);
    const start = Date.now();
    const armed = () => !touch || Date.now() - start >= TOUCH_DRAG_HOLD_MS;
    let removeGuard: (() => void) | undefined;
    const clearFeedback = startTaskPressFeedback(currentTarget, touch);
    const carry = window.setTimeout(() => {
      suppressTap.current = true;
      cleanup();
      if (!useCarryStore.getState().carried) onCarry();
    }, SCHEDULED_PICKUP_MS);
    function cleanup() {
      clearFeedback(); clearTimeout(carry);
      removeGuard?.();
      window.removeEventListener('blur', cancel);
      window.removeEventListener('keydown', escape);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', finish);
      window.removeEventListener('pointercancel', finish);
      cleanupRef.current = null;
    }
    function escape(event: KeyboardEvent) { if (event.key === 'Escape') cancel(); }
    function cancel() { suppressTap.current = true; cleanup(); }
    function move(ev: globalThis.PointerEvent) {
      const distance = Math.hypot(ev.clientX - clientX, ev.clientY - clientY);
      if (ev.pointerId !== pointerId || distance < (touch ? TASK_PRESS_SLOP : MOUSE_DRAG_SLOP)) return;
      suppressTap.current = true;
      const canDrag = Boolean(onDrag && armed());
      cleanup();
      if (canDrag) {
        if (touch) bridgeTaskTouchHandoff(pointerId);
        onDrag?.(ev);
      }
    }
    function finish(ev: globalThis.PointerEvent) {
      if (ev.pointerId !== pointerId) return;
      if (ev.type === 'pointercancel' || (touch && armed())) suppressTap.current = true;
      cleanup();
    }
    cleanupRef.current = cleanup;
    window.addEventListener('blur', cancel);
    window.addEventListener('keydown', escape);
    if (touch) removeGuard = bindTaskTouchGuard(() => Boolean(onDrag) && armed(), cancel, { x: clientX, y: clientY });
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', finish);
    window.addEventListener('pointercancel', finish);
  }

  function captureClick(event: MouseEvent<HTMLElement>) {
    if (suppressTap.current || useCarryStore.getState().carried) {
      suppressTap.current = false;
      event.preventDefault(); event.stopPropagation();
    }
  }
  return { begin, captureClick };
}
