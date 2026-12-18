import { useEffect, useRef, type PointerEvent, type MouseEvent } from 'react';
import { bindTaskTouchGuard, bridgeTaskTouchHandoff, isDirectTouch, isTaskPressMovement, TOUCH_CARRY_HOLD_MS, TOUCH_DRAG_HOLD_MS } from '@/lib/taskPress';
import { useCarryStore } from '@/store/carryStore';

// Shared by calendar agenda and Day/Week list rows. A short stationary hold
// arms a temporary drag; a longer stationary hold enters persistent carry.
export function useTaskRowPress(resetKey: string | null, mouseDragHoldMs = 0) {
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
    let armed = !touch;
    let removeGuard: (() => void) | undefined;
    const arm = touch && onDrag ? window.setTimeout(() => {
      armed = true;
      currentTarget.dataset.taskPressReady = 'true';
      navigator.vibrate?.(15);
    }, TOUCH_DRAG_HOLD_MS) : undefined;
    const carry = window.setTimeout(() => {
      suppressTap.current = true;
      cleanup();
      if (!useCarryStore.getState().carried) onCarry();
    }, touch ? TOUCH_CARRY_HOLD_MS : 500);
    function cleanup() {
      clearTimeout(arm); clearTimeout(carry);
      delete currentTarget.dataset.taskPressReady;
      removeGuard?.();
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', finish);
      window.removeEventListener('pointercancel', finish);
      cleanupRef.current = null;
    }
    function cancel() { suppressTap.current = true; cleanup(); }
    function move(ev: globalThis.PointerEvent) {
      if (ev.pointerId !== pointerId || !isTaskPressMovement(ev.clientX, ev.clientY, clientX, clientY)) return;
      suppressTap.current = true;
      const canDrag = Boolean(onDrag && (touch ? armed && Date.now() - start >= TOUCH_DRAG_HOLD_MS : Date.now() - start >= mouseDragHoldMs));
      cleanup();
      if (canDrag) {
        if (touch) bridgeTaskTouchHandoff(pointerId);
        onDrag?.(ev);
      }
    }
    function finish(ev: globalThis.PointerEvent) {
      if (ev.pointerId !== pointerId) return;
      if (ev.type === 'pointercancel') suppressTap.current = true;
      cleanup();
    }
    cleanupRef.current = cleanup;
    if (touch) removeGuard = bindTaskTouchGuard(() => armed && Boolean(onDrag), cancel, { x: clientX, y: clientY });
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
