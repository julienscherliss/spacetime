import { taskHaptic } from '@/native/taskHaptics';

// A moving finger is a scroll until it has deliberately rested on a task.
// These timings are shared by the timeline, agenda, and task-source lists.
export const TOUCH_DRAG_HOLD_MS = 300;
// Scheduled tasks need a longer stationary press so a slow drag still wins.
export const SCHEDULED_PICKUP_MS = 1200;
export const TASK_PRESS_SLOP = 8;

export const MOUSE_DRAG_SLOP = 5;

// Only the pressed row fades. Clear immediately on cancellation or drag,
// including when the initiating row unmounts during a view handoff.
export function startTaskPressFeedback(target: HTMLElement, touch: boolean, canPickUp = true) {
  const timer = window.setTimeout(() => {
    if (canPickUp) {
      target.style.setProperty('--pickup-fade', (SCHEDULED_PICKUP_MS - TOUCH_DRAG_HOLD_MS) + 'ms');
      target.dataset.taskPressReady = 'true';
    }
    if (touch) taskHaptic('ready');
  }, TOUCH_DRAG_HOLD_MS);
  return () => {
    window.clearTimeout(timer);
    delete target.dataset.taskPressReady;
    target.style.removeProperty('--pickup-fade');
  };
}

// Let slow swipes win too. Once a finger leaves the resting area before
// the hold, callers abandon the press for the rest of that gesture.
export function touchIntent(elapsed: number, distance: number) {
  if (elapsed >= TOUCH_DRAG_HOLD_MS) return 'drag';
  return distance < TASK_PRESS_SLOP ? 'pending' : 'navigate';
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
