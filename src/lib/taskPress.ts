// A moving finger is a scroll until it has deliberately rested on a task.
// These timings are shared by the timeline, agenda, and task-source lists.
export const TOUCH_DRAG_HOLD_MS = 300;
// Scheduled tasks need a longer stationary press so a slow drag still wins.
export const SCHEDULED_PICKUP_MS = 1500;
export const TOUCH_CARRY_HOLD_MS = 1000;
export const TASK_PRESS_SLOP = 8;

export const MOUSE_DRAG_SLOP = 5;

// A quick swipe wins, including on packed days. A rested finger can drift
// a few pixels into a deliberate drag before the full hold has elapsed.
export function touchIntent(elapsed: number, distance: number) {
  if (elapsed >= TOUCH_DRAG_HOLD_MS) return 'drag';
  if (distance < TASK_PRESS_SLOP) return 'pending';
  if (elapsed >= 160 && distance <= Math.min(18, elapsed * .08)) return 'drag';
  return 'navigate';
}

export function isDirectTouch(pointerType: string) {
  return pointerType === 'touch' || pointerType === 'pen';
}

export function isTaskPressMovement(x: number, y: number, originX: number, originY: number) {
  return Math.hypot(x - originX, y - originY) >= TASK_PRESS_SLOP;
}

// Let native scrolling/pinch work before the hold is armed. On a deliberate
// hold, cancel the first touchmove before native panning takes over. A pointer
// cancel still always abandons the gesture. The listener is press-scoped.
export function bindTaskTouchGuard(shouldClaim: (touch: Touch) => boolean, cancel: () => void, origin?: { x: number; y: number }) {
  const move = (event: TouchEvent) => {
    if (event.touches.length !== 1) { cancel(); return; }
    if (shouldClaim(event.touches[0])) {
      if (event.cancelable) event.preventDefault();
    } else if (origin && isTaskPressMovement(event.touches[0].clientX, event.touches[0].clientY, origin.x, origin.y)) {
      cancel();
    }
  };
  const start = (event: TouchEvent) => { if (event.touches.length > 1) cancel(); };
  window.addEventListener('touchmove', move, { capture: true, passive: false });
  window.addEventListener('touchstart', start, { capture: true, passive: true });
  return () => {
    window.removeEventListener('touchmove', move, true);
    window.removeEventListener('touchstart', start, true);
  };
}

// The agenda unmounts before the timeline receives its synthetic pointerdown.
// Briefly bridge that transition so a deliberately armed move is not mistaken
// for a new pan. Always release on gesture end or timeout.
export function bridgeTaskTouchHandoff(pointerId: number) {
  const removeGuard = bindTaskTouchGuard(() => true, finish);
  const timeout = window.setTimeout(finish, 1500);
  function onPointerEnd(event: PointerEvent) { if (event.pointerId === pointerId) finish(); }
  function finish() {
    window.clearTimeout(timeout);
    removeGuard();
    window.removeEventListener('pointerup', onPointerEnd);
    window.removeEventListener('pointercancel', onPointerEnd);
    window.removeEventListener('touchend', finish);
    window.removeEventListener('touchcancel', finish);
  }
  window.addEventListener('pointerup', onPointerEnd);
  window.addEventListener('pointercancel', onPointerEnd);
  window.addEventListener('touchend', finish);
  window.addEventListener('touchcancel', finish);
}
