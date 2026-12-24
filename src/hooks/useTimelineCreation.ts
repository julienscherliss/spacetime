import { taskHaptic } from '@/native/taskHaptics';
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { minutesToTime, snapTo15 } from '@/hooks/useCurrentTime';
import { TOUCH_DRAG_HOLD_MS, touchIntent } from '@/lib/taskPress';
import { useNoonWrap } from './useNoonWrap';
import { noonOverflow } from '@/lib/timelineDrop';
import { isInsideTimelineViewport } from '@/lib/scheduleViewport';
import { isInDropCooldown, useCarryStore } from '@/store/carryStore';
import { getOccupiedSlots, wouldOverlap } from '@/utils/collisionDetection';
import { useTaskStore } from '@/store/taskStore';
import { useScheduledDragStore } from '@/store/scheduledDragStore';

type Selection = { date: string; start: number; end: number; editing: boolean };
export function useCreationRange() {
  return useState<Selection | null>(null);
}
type Options = {
  date: string;
  startHour: number;
  endHour: number;
  hourHeight: number;
  column: RefObject<HTMLElement>;
  proxy: RefObject<HTMLInputElement>;
  visibleHours?: { from: number; until: number };
  shared?: ReturnType<typeof useCreationRange>;
  group: (slot: { time: string; duration: number }) => void;
};

// A split day owns one selection. Only the pane containing the earlier
// endpoint mounts an input, even for a backwards drag starting after noon.
export function useTimelineCreation({ date, startHour, endHour, hourHeight, column, proxy, visibleHours, shared, group }: Options) {
  const edge = useNoonWrap();
  const local = useCreationRange();
  const [range, setRange] = shared ?? local;
  const dismiss = useCallback(() => setRange(null), [setRange]);
  const active = range?.date === date ? range : null;
  const owns = active && (!visibleHours || (active.start >= visibleHours.from * 60 && active.start < visibleHours.until * 60));
  const editing = active?.editing && owns ? active : null;
  const editingRef = useRef(false);
  editingRef.current = !!active?.editing;
  const gesture = useRef<{
    x: number; y: number; time: number; anchor: number; touch: boolean; armed: boolean;
    timer?: number; last?: number;
  } | null>(null);

  useEffect(() => {
    const el = column.current;
    if (!el) return;
    const grid = el.closest('.split-day-grid');
    const lower = startHour * 60;
    const upper = endHour * 60;
    function minute(x: number, y: number, update?: () => void) {
      // Each track has the same midnight origin, shifted under a clipped pane.
      const target = grid
        ? Array.from(grid.querySelectorAll<HTMLElement>('[data-timeline-column]')).find(col => isInsideTimelineViewport(col, x, y))
        : el;
      const overflow = !target && grid && gesture.current ? noonOverflow(grid, x, y) : null;
      const value = target ? lower + (y - target.getBoundingClientRect().top) * 60 / hourHeight
        : edge.project(overflow?.wrap, hourHeight, update);
      if (target) edge.stop();
      if (value === null) return null;
      return Math.min(upper, Math.max(lower, snapTo15(value)));
    }
    function clear() {
      if (!gesture.current) return;
      edge.stop();
      window.clearTimeout(gesture.current.timer);
      gesture.current = null;
      setRange(null);
    }
    function show(endpoint: number, editing = false) {
      const g = gesture.current!;
      const start = Math.min(upper - 15, g.anchor, endpoint);
      const end = Math.max(start + 15, g.anchor, endpoint);
      if (editing) {
        const { tasks, routinesEnabled } = useTaskStore.getState();
        if (wouldOverlap(start, end - start, getOccupiedSlots(tasks, date, undefined, routinesEnabled))) {
          clear();
          return;
        }
      }
      if (!editing && g.last === endpoint) return;
      g.last = endpoint;
      setRange({ date, start, end, editing });
    }
    function begin(target: EventTarget | null, x: number, y: number, touch: boolean) {
      if (!(target instanceof Element) || target.closest('[data-task-block],[data-cluster-block],[data-calendar-event], input, button, textarea,[data-touch-ignore],[data-timeline-new-task]')) return;
      if (useCarryStore.getState().carried || useScheduledDragStore.getState().taskId || isInDropCooldown()) return;
      // Allow the old input's blur to save its draft before replacing the
      // shared selection. A second click can start a fresh selection.
      if (editingRef.current) return;
      const anchor = minute(x, y);
      if (anchor === null) return;
      clear();
      gesture.current = { x, y, anchor, touch, armed: !touch, time: Date.now() };
      if (!touch) show(anchor);
      gesture.current.timer = window.setTimeout(() => {
        const g = gesture.current;
        if (!g) return;
        if (touch) {
          g.armed = true;
          taskHaptic('ready');
          show(anchor);
        } else {
          clear();
          group({ time: minutesToTime(anchor), duration: 60 });
        }
      }, touch ? TOUCH_DRAG_HOLD_MS : 1500);
    }
    function move(x: number, y: number, event: MouseEvent | TouchEvent) {
      const g = gesture.current;
      if (!g) return;
      const distance = Math.hypot(x - g.x, y - g.y);
      if (!g.armed) {
        const intent = touchIntent(Date.now() - g.time, distance);
        if (intent === 'navigate') return clear();
        if (intent !== 'drag') return;
        g.armed = true;
        window.clearTimeout(g.timer);
        taskHaptic('ready');
      }
      if (event.cancelable) event.preventDefault();
      if (distance > 4) window.clearTimeout(g.timer);
      function refresh() {
        if (gesture.current !== g) return;
        const end = minute(x, y, refresh);
        if (end !== null) show(end);
      }
      refresh();
    }
    function finish(x: number, y: number) {
      const g = gesture.current;
      if (!g) return;
      const end = minute(x, y);
      edge.stop();
      if (!g.armed || end === null) return clear();
      window.clearTimeout(g.timer);
      show(end, true);
      if (!gesture.current) return;
      gesture.current = null;
      proxy.current?.focus({ preventScroll: true });
    }
    function mouseDown(e: MouseEvent) {
      if (e.button === 0 && !e.defaultPrevented) begin(e.target, e.clientX, e.clientY, false);
    }
    function mouseMove(e: MouseEvent) {
      if (gesture.current?.touch === false) move(e.clientX, e.clientY, e);
    }
    function mouseUp(e: MouseEvent) {
      if (gesture.current?.touch === false && e.button === 0) finish(e.clientX, e.clientY);
    }
    function touchStart(e: TouchEvent) {
      if (e.touches.length !== 1) return clear();
      const t = e.touches[0];
      begin(e.target, t.clientX, t.clientY, true);
    }
    function touchMove(e: TouchEvent) {
      if (!gesture.current?.touch) return;
      if (e.touches.length !== 1) return clear();
      const t = e.touches[0];
      move(t.clientX, t.clientY, e);
    }
    function touchEnd(e: TouchEvent) {
      const g = gesture.current;
      if (!g?.touch) return;
      if (g.armed && e.cancelable) e.preventDefault();
      const t = e.changedTouches?.[0];
      finish(t?.clientX ?? g.x, t?.clientY ?? g.y);
    }
    function interrupt(e: TouchEvent) { if (e.touches.length > 1) clear(); }
    function key(e: KeyboardEvent) { if (e.key === 'Escape') clear(); }
    el.addEventListener('mousedown', mouseDown);
    el.addEventListener('touchstart', touchStart, { passive: true });
    el.addEventListener('touchmove', touchMove, { passive: false });
    el.addEventListener('touchend', touchEnd, { passive: false });
    window.addEventListener('touchstart', interrupt, { passive: true });
    window.addEventListener('touchcancel', clear);
    window.addEventListener('mousemove', mouseMove);
    window.addEventListener('mouseup', mouseUp);
    window.addEventListener('blur', clear);
    window.addEventListener('keydown', key);
    return () => {
      clear();
      el.removeEventListener('mousedown', mouseDown);
      el.removeEventListener('touchstart', touchStart);
      el.removeEventListener('touchmove', touchMove);
      el.removeEventListener('touchend', touchEnd);
      window.removeEventListener('touchstart', interrupt);
      window.removeEventListener('touchcancel', clear);
      window.removeEventListener('mousemove', mouseMove);
      window.removeEventListener('mouseup', mouseUp);
      window.removeEventListener('blur', clear);
      window.removeEventListener('keydown', key);
    };
  }, [column, date, startHour, endHour, hourHeight, group, proxy, setRange, edge]);

  return { editing, preview: editing ? null : active, dismiss };
}
