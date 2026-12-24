import { bindTaskTouchGuard, isDirectTouch, TOUCH_DRAG_HOLD_MS, SCHEDULED_PICKUP_MS, TASK_PRESS_SLOP } from '@/lib/taskPress';
import { useMemo, useState, useRef, useEffect, useCallback } from 'react';
import { AppNav } from '@/components/AppNav';
import { useTaskStore, type Task } from '@/store/taskStore';
import { useLibraryStore } from '@/store/libraryStore';
import { scheduleLibraryItem } from '@/lib/scheduleLibraryItem';
import { resolveTaskIcon } from '@/lib/resolveTaskIcon';
import { useCurrentTime, timeToMinutes, minutesToTime, snapTo15 } from '@/hooks/useCurrentTime';
import {
  getOccupiedSlots,
  findValidPosition,
  clampResize,
} from '@/utils/collisionDetection';
import { TaskEditPanel } from '@/components/TaskEditPanel';
import { useCarryStore, roundCarriedDuration } from '@/store/carryStore';
import { HoldToConfirmRing } from '@/components/HoldToConfirmRing';
import { useLibraryDragStore } from '@/store/libraryDragStore';
import { useTimezoneStore } from '@/store/timezoneStore';
import { isCompletedArchiveTask } from '@/utils/taskVisibility';
import { getIconByName } from '@/lib/iconLibrary';
import {
  Footprints, Users, Camera, Film, Dumbbell, BookOpen, PenLine,
  Home, Plane, HeartHandshake, Phone, Sparkles, Coffee, Utensils,
  Code2, Music, Mail, ShoppingCart, Briefcase, Brush, Calendar,
  ChevronLeft, ChevronRight, Copy,
  type LucideIcon,
} from 'lucide-react';

const COLS = 4;
const SLOT_MIN = 15;
const LABEL_COL_W = 46;
// Pickup ring (mirrors TimelineTaskBlock):
//   0–LOCK_MS:                no movement / no ring
//   LOCK_MS–PICKUP_START_MS:  movement starts in-place drag
//   PICKUP_START_MS–onwards:  ring is visible and filling
//   PICKUP_START_MS + FILL_MS: pickup commits → task goes into inventory
const LOCK_MS = TOUCH_DRAG_HOLD_MS;
const PICKUP_START_MS = 500;
const PICKUP_FILL_MS = SCHEDULED_PICKUP_MS - PICKUP_START_MS;
const MOVE_THRESHOLD_PX = TASK_PRESS_SLOP;

// Day window is configurable via Settings → Advanced. These mirror the store
// and are kept in sync via a top-level subscription so all helpers in this
// module read the live values.
let START_HOUR = useTaskStore.getState().dayStartHour;
let END_HOUR = useTaskStore.getState().dayEndHour;
let ROWS = END_HOUR - START_HOUR;
let SLOTS_PER_DAY = ROWS * COLS;

function _syncSequencerHours(s: { dayStartHour: number; dayEndHour: number }) {
  START_HOUR = s.dayStartHour;
  END_HOUR = s.dayEndHour;
  ROWS = Math.max(1, END_HOUR - START_HOUR);
  SLOTS_PER_DAY = ROWS * COLS;
}
_syncSequencerHours(useTaskStore.getState());
useTaskStore.subscribe((state, prev) => {
  if (state.dayStartHour !== prev.dayStartHour || state.dayEndHour !== prev.dayEndHour) {
    _syncSequencerHours(state);
  }
});

const slotToMin = (slot: number) => START_HOUR * 60 + slot * SLOT_MIN;
const minToSlot = (min: number) => Math.floor((min - START_HOUR * 60) / SLOT_MIN);

function pickIcon(task: Task): LucideIcon {
  const s = `${task.title} ${task.category ?? ''}`.toLowerCase();
  const rules: Array<[RegExp, LucideIcon]> = [
    [/walk|stroll|step/, Footprints],
    [/meet|standup|sync|1:1|call w|interview/, Users],
    [/call|phone|ring/, Phone],
    [/email|inbox|mail/, Mail],
    [/photo|camera|shoot/, Camera],
    [/film|video|edit|cinema/, Film],
    [/gym|workout|run|train|lift|yoga/, Dumbbell],
    [/read|book|study/, BookOpen],
    [/write|draft|journal|notes/, PenLine],
    [/code|dev|ship|deploy|bug/, Code2],
    [/home|clean|laundry|chore/, Home],
    [/travel|trip|flight|airport/, Plane],
    [/wedding|engage|anniversary/, HeartHandshake],
    [/coffee|tea|break/, Coffee],
    [/lunch|dinner|breakfast|eat|food/, Utensils],
    [/music|practice|guitar|piano/, Music],
    [/shop|errand|buy/, ShoppingCart],
    [/design|sketch|paint/, Brush],
    [/work|client|project|focus/, Briefcase],
    [/create|idea|brainstorm/, Sparkles],
  ];
  for (const [rx, Icon] of rules) if (rx.test(s)) return Icon;
  return Calendar;
}

interface CellAssignment {
  task: Task;
  Icon: LucideIcon;
  isStart: boolean;
  isEnd: boolean;
}

type Gesture =
  | {
      kind: 'idle-pending';
      pointerId: number;
      startSlot: number;
      x0: number;
      y0: number;
      t0: number;
      isTouch: boolean;
      holdTimer: ReturnType<typeof setTimeout> | null;
    }
  | { kind: 'create-drag'; pointerId: number; startSlot: number; endSlot: number }
  | {
      kind: 'task-pending';
      pointerId: number;
      taskId: string;
      grabSlot: number;
      x0: number;
      y0: number;
      t0: number;
      isTouch: boolean;
      pickupTimer: ReturnType<typeof setTimeout> | null;
    }
  | {
      kind: 'task-drag';
      pointerId: number;
      taskId: string;
      duration: number;
      grabOffsetSlots: number;
      targetStart: number;
      originStart: number;
      blocked: boolean;
      PreviewIcon: LucideIcon;
    }
  | {
      kind: 'resize';
      pointerId: number;
      taskId: string;
      edge: 'start' | 'end';
      origStart: number;
      origDuration: number;
      previewStart: number;
      previewDuration: number;
    };

interface PreviewState {
  cells: Set<number>;
  blocked: boolean;
  hideTaskId?: string;
  PreviewIcon?: LucideIcon;
  duplicate?: boolean;
  startSlot?: number;
}

export default function Sequencer({ embedded = false }: { embedded?: boolean } = {}) {
  const tasks = useTaskStore((s) => s.tasks);
  const showCompletedTasks = useTimezoneStore((s) => s.showCompletedTasks);
  // Hide a task's grid footprint while it sits in the inventory.
  const carriedTaskId = useCarryStore((s) => s.carried?.taskId ?? null);
  // Re-render when the configured day window changes.
  useTaskStore((s) => s.dayStartHour);
  useTaskStore((s) => s.dayEndHour);
  const setEditingTask = useTaskStore((s) => s.setEditingTask);
  const addTask = useTaskStore((s) => s.addTask);
  const updateTask = useTaskStore((s) => s.updateTask);
  const moveTask = useTaskStore((s) => s.moveTask);
  const reorderTask = useTaskStore((s) => s.reorderTask);
  const resizeTask = useTaskStore((s) => s.resizeTask);
  const routinesEnabled = useTaskStore((s) => s.routinesEnabled);
  const categories = useLibraryStore((s) => s.categories);
  const { minutes: nowMin, dateStr: today } = useCurrentTime(15000);
  const navigateToDate = useTaskStore((s) => s.navigateToDate);
  const setNavigateToDate = useTaskStore((s) => s.setNavigateToDate);
  const currentDate = useTaskStore((s) => s.currentDate);
  const setCurrentDate = useTaskStore((s) => s.setCurrentDate);
  const [dateStr, _setDateStr] = useState<string>(navigateToDate || currentDate || today);
  const setDateStr = useCallback((d: string) => {
    _setDateStr(d);
    setCurrentDate(d);
  }, [setCurrentDate]);
  useEffect(() => {
    if (navigateToDate) {
      _setDateStr(navigateToDate);
      setCurrentDate(navigateToDate);
      setNavigateToDate(null);
    }
  }, [navigateToDate, setNavigateToDate, setCurrentDate]);

  const shiftDay = useCallback((delta: number) => {
    const d = new Date(dateStr + 'T12:00:00');
    d.setDate(d.getDate() + delta);
    setDateStr(d.toISOString().split('T')[0]);
  }, [dateStr, setDateStr]);

  // Desktop (sm+) flips the grid 90°: hours become columns, 15-min quarters
  // become rows. The slotIdx semantics stay identical; only the geometry
  // (axis mapping in hit-testing and CSS grid placement) changes.
  const [horizontal, setHorizontal] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.matchMedia('(min-width: 640px)').matches : false
  );
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mq = window.matchMedia('(min-width: 640px)');
    const onChange = () => setHorizontal(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  const cells = useMemo(() => {
    const arr: (CellAssignment | null)[] = Array(SLOTS_PER_DAY).fill(null);
    const dayStartMin = START_HOUR * 60;
    for (const t of tasks) {
      if (t.date !== dateStr) continue;
      // While a task is in the inventory (carry mode), hide its scheduled
      // footprint on the grid so the slot reads as empty until it's dropped.
      if (carriedTaskId && t.id === carriedTaskId) continue;
      const isCompletedArchive = isCompletedArchiveTask(t);
      if ((t.archivedAt && !(showCompletedTasks && isCompletedArchive)) || t.inWaitingRoom || t.groupId) continue;
      if (!t.time) continue;
      const start = timeToMinutes(t.time);
      const dur = t.duration ?? 30;
      if (dur <= 0) continue;
      const end = start + dur;
      const fromSlot = Math.floor((start - dayStartMin) / SLOT_MIN);
      const toSlot = Math.ceil((end - dayStartMin) / SLOT_MIN) - 1;
      if (toSlot < 0 || fromSlot >= SLOTS_PER_DAY) continue;
      const Icon = resolveTaskIcon(t, categories) ?? pickIcon(t);
      const lo = Math.max(0, fromSlot);
      const hi = Math.min(SLOTS_PER_DAY - 1, toSlot);
      for (let i = lo; i <= hi; i++) {
        arr[i] = { task: t, Icon, isStart: i === fromSlot, isEnd: i === toSlot };
      }
    }
    return arr;
  }, [tasks, dateStr, categories, showCompletedTasks, carriedTaskId]);

  const completedOnDay = useMemo(() => {
    const day = tasks.filter((t) => {
      if (t.date !== dateStr) return false;
      if (t.inWaitingRoom || t.groupId || !t.time) return false;
      const isCompletedArchive = isCompletedArchiveTask(t);
      if (t.archivedAt && !(showCompletedTasks && isCompletedArchive)) return false;
      return true;
    });
    return { done: day.filter((t) => t.completed).length, total: day.length };
  }, [tasks, dateStr, showCompletedTasks]);

  const visible = nowMin >= START_HOUR * 60 && nowMin <= END_HOUR * 60;
  const playFrac = Math.max(0, Math.min(1, (nowMin - START_HOUR * 60) / ((END_HOUR - START_HOUR) * 60)));

  const gridRef = useRef<HTMLDivElement>(null);
  const [gridSize, setGridSize] = useState({ w: 0, h: 0 });
  useEffect(() => {
    if (!gridRef.current) return;
    const ro = new ResizeObserver(() => {
      if (gridRef.current) setGridSize({ w: gridRef.current.offsetWidth, h: gridRef.current.offsetHeight });
    });
    ro.observe(gridRef.current);
    const el = gridRef.current;
    setGridSize({ w: el.offsetWidth, h: el.offsetHeight });
    return () => ro.disconnect();
  }, []);

  // ─── Interaction state ─────────────────────────────────
  const gestureRef = useRef<Gesture | null>(null);
  const [preview, setPreview] = useState<PreviewState | null>(null);
  // Pickup ring: visual + progress while the user holds on a scheduled task.
  // Rendered inside the target Cell so it is centered and covers the icon.
  const [pickupRing, setPickupRing] = useState<{ slotIdx: number; progress: number } | null>(null);
  const pickupRafRef = useRef<number | null>(null);
  const pickupStartRef = useRef<number | null>(null);
  const pickupCommittedRef = useRef(false);
  // Duplicate-mode state: while in a task-drag, hovering on the same target
  // for 2s flips the drop action from "move" to "duplicate". Any movement
  // to a different slot reverts to "move" and re-arms the timer.
  const dupTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dupModeRef = useRef<boolean>(false);

  // Double-tap to complete (mirrors TimelineTaskBlock). A tap on a scheduled
  // task is deferred ~250ms; a second tap within that window completes (or
  // uncompletes) the task instead of opening the edit panel.
  const clickTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const handleTaskDoubleComplete = useCallback((taskId: string) => {
    const t = useTaskStore.getState().tasks.find((x) => x.id === taskId);
    if (!t) return;
    if (navigator.vibrate) navigator.vibrate(20);
    if (t.completed) {
      useTaskStore.getState().uncompleteTask(taskId);
    } else {
      useTaskStore.getState().completeTask(taskId);
    }
  }, []);

  // Stable refs so window listeners attach only once.
  const handlePointerMoveRef = useRef<(e: PointerEvent) => void>(() => {});
  const handlePointerUpRef = useRef<(e: PointerEvent) => void>(() => {});
  const endGestureRef = useRef<() => void>(() => {});
  const taskTouchGuardRef = useRef<(() => void) | null>(null);

  /** Convert client coordinates into a slot index, or null if outside the grid. */
  const hitTestSlot = useCallback((clientX: number, clientY: number): number | null => {
    const el = gridRef.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    const relX = clientX - rect.left - LABEL_COL_W;
    const relY = clientY - rect.top;
    if (horizontal) {
      // Columns = hours (ROWS of them), rows = quarters (COLS of them)
      const cellW = (rect.width - LABEL_COL_W) / ROWS;
      const rowH = rect.height / COLS;
      if (cellW <= 0 || rowH <= 0) return null;
      const hourIdx = Math.max(0, Math.min(ROWS - 1, Math.floor(relX / cellW)));
      const qIdx = Math.max(0, Math.min(COLS - 1, Math.floor(relY / rowH)));
      return hourIdx * COLS + qIdx;
    }
    const cellW = (rect.width - LABEL_COL_W) / COLS;
    const rowH = rect.height / ROWS;
    if (cellW <= 0 || rowH <= 0) return null;
    const col = Math.max(0, Math.min(COLS - 1, Math.floor(relX / cellW)));
    const row = Math.max(0, Math.min(ROWS - 1, Math.floor(relY / rowH)));
    return row * COLS + col;
  }, [horizontal]);

  const cellsBetween = (a: number, b: number) => {
    const lo = Math.min(a, b);
    const hi = Math.max(a, b);
    const s = new Set<number>();
    for (let i = lo; i <= hi; i++) s.add(i);
    return s;
  };

  const cellsForRange = (startSlot: number, slotCount: number) => {
    const s = new Set<number>();
    for (let i = 0; i < slotCount; i++) {
      const idx = startSlot + i;
      if (idx >= 0 && idx < SLOTS_PER_DAY) s.add(idx);
    }
    return s;
  };

  // ─── Library click-and-drag preview ─────────────────────────────────
  // When the user drags a Library item over the sequencer grid, project the
  // pointer position onto a snapped slot and reuse the existing `preview`
  // cell-highlight system to render a task-block-shaped landing zone.
  const libDragActive = useLibraryDragStore((s) => s.active);
  const libDragItem = useLibraryDragStore((s) => s.item);
  const libDragX = useLibraryDragStore((s) => s.x);
  const libDragY = useLibraryDragStore((s) => s.y);
  useEffect(() => {
    // Only own the preview while a library drag is active. We're careful not
    // to stomp on previews driven by the user's own grid gestures: those run
    // when `gestureRef.current` is set, while library drag runs entirely
    // outside the sequencer's pointer pipeline.
    if (!libDragActive || !libDragItem) {
      if (gestureRef.current == null) setPreview(null);
      return;
    }
    const slot = hitTestSlot(libDragX, libDragY);
    if (slot == null) {
      setPreview(null);
      return;
    }
    const duration = Math.max(SLOT_MIN, libDragItem.duration || 30);
    const slotCount = Math.ceil(duration / SLOT_MIN);
    // Match the actual drop logic: the hovered slot is the START of the block,
    // not its center. Previously we centered the preview on the cursor which
    // caused the dashed block to appear one slot earlier than the eventual drop.
    const desiredStart = Math.max(0, Math.min(SLOTS_PER_DAY - slotCount, slot));
    const occupied = getOccupiedSlots(useTaskStore.getState().tasks, dateStr, undefined, routinesEnabled);
    const { startMin, blocked } = findValidPosition(slotToMin(desiredStart), duration, occupied);
    const startSlot = minToSlot(startMin);
    const PreviewIcon = getIconByName(libDragItem.icon) || undefined;
    setPreview({
      cells: cellsForRange(startSlot, slotCount),
      blocked,
      PreviewIcon: PreviewIcon ?? undefined,
    });
  }, [libDragActive, libDragItem, libDragX, libDragY, hitTestSlot, dateStr, routinesEnabled]);

  // ─── Pointer lifecycle ─────────────────────────────────
  // Track every active pointer on the grid so we can detect multi-touch (pinch/zoom)
  // and cancel any in-progress gesture instead of treating the second finger as input.
  const activePointersRef = useRef<Set<number>>(new Set());

  const endGesture = useCallback(() => {
    taskTouchGuardRef.current?.(); taskTouchGuardRef.current = null;
    const g = gestureRef.current;
    if (g) {
      if ('pickupTimer' in g && g.pickupTimer) clearTimeout(g.pickupTimer);
      if ('holdTimer' in g && g.holdTimer) clearTimeout(g.holdTimer);
    }
    if (dupTimerRef.current) {
      clearTimeout(dupTimerRef.current);
      dupTimerRef.current = null;
    }
    // Cancel any in-flight pickup ring animation.
    if (pickupRafRef.current != null) {
      cancelAnimationFrame(pickupRafRef.current);
      pickupRafRef.current = null;
    }
    pickupStartRef.current = null;
    pickupCommittedRef.current = false;
    setPickupRing(null);
    dupModeRef.current = false;
    gestureRef.current = null;
    setPreview(null);
  }, []);

  const handlePointerMove = useCallback((e: PointerEvent) => {
    const g = gestureRef.current;
    if (!g || e.pointerId !== g.pointerId) return;

    if (g.kind === 'idle-pending') {
      const moved = Math.hypot(e.clientX - g.x0, e.clientY - g.y0) > MOVE_THRESHOLD_PX;
      if (!moved) return;
      // On touch: any movement before the hold timer fires = scroll intent.
      // Release the gesture so the browser can take over and pan the page.
      if (g.isTouch) {
        if (g.holdTimer) clearTimeout(g.holdTimer);
        endGesture();
        return;
      }
      // Mouse: promote to create-drag immediately on movement.
      const slot = hitTestSlot(e.clientX, e.clientY);
      if (slot == null) return;
      gestureRef.current = {
        kind: 'create-drag',
        pointerId: g.pointerId,
        startSlot: g.startSlot,
        endSlot: slot,
      };
      setPreview({ cells: cellsBetween(g.startSlot, slot), blocked: false });
      e.preventDefault();
      return;
    }

    if (g.kind === 'create-drag') {
      const slot = hitTestSlot(e.clientX, e.clientY);
      if (slot == null) return;
      if (slot === g.endSlot) return;
      gestureRef.current = { ...g, endSlot: slot };
      setPreview({ cells: cellsBetween(g.startSlot, slot), blocked: false });
      e.preventDefault();
      return;
    }

    if (g.kind === 'task-pending') {
      const moved = Math.hypot(e.clientX - g.x0, e.clientY - g.y0) > MOVE_THRESHOLD_PX;
      if (!moved) return;
      if (g.isTouch && Date.now() - g.t0 < LOCK_MS) {
        endGesture();
        return;
      }
      // Movement after the short lock window starts an in-place task move;
      // empty-cell pans still scroll. Cancel the pickup ring — the user
      // chose to drag instead of waiting for the hold-to-pick-up commit.
      if (g.pickupTimer) clearTimeout(g.pickupTimer);
      if (pickupRafRef.current != null) {
        cancelAnimationFrame(pickupRafRef.current);
        pickupRafRef.current = null;
      }
      pickupStartRef.current = null;
      setPickupRing(null);
      if (g.isTouch) {
        try { gridRef.current?.setPointerCapture(g.pointerId); } catch {}
      }
      activateTaskDrag(g, e.clientX, e.clientY);
      e.preventDefault();
      return;
    }

    if (g.kind === 'task-drag') {
      const slot = hitTestSlot(e.clientX, e.clientY);
      if (slot == null) return;
      const requestedStart = slot - g.grabOffsetSlots;
      const maxStart = SLOTS_PER_DAY - Math.ceil(g.duration / SLOT_MIN);
      const clamped = Math.max(0, Math.min(maxStart, requestedStart));
      const slots = getOccupiedSlots(tasks, dateStr, g.taskId, routinesEnabled);
      const { startMin, blocked } = findValidPosition(
        slotToMin(clamped),
        g.duration,
        slots,
        START_HOUR * 60,
        END_HOUR * 60
      );
      const finalStartSlot = blocked ? clamped : Math.max(0, minToSlot(startMin));
      // Duplicate mode only applies when the task has been moved off its
      // origin slot. Re-arm the 1s hover timer whenever the landing slot
      // changes; cancel it (and clear dup mode) when back over the origin.
      if (finalStartSlot !== g.targetStart) {
        dupModeRef.current = false;
        if (dupTimerRef.current) {
          clearTimeout(dupTimerRef.current);
          dupTimerRef.current = null;
        }
        if (finalStartSlot !== g.originStart) {
          const taskId = g.taskId;
          dupTimerRef.current = setTimeout(() => {
            const cur = gestureRef.current;
            if (!cur || cur.kind !== 'task-drag' || cur.taskId !== taskId) return;
            dupModeRef.current = true;
            setPreview((p) => (p ? { ...p, duplicate: true } : p));
          }, 1000);
        }
      }
      gestureRef.current = { ...g, targetStart: finalStartSlot, blocked };
      setPreview({
        cells: cellsForRange(finalStartSlot, Math.ceil(g.duration / SLOT_MIN)),
        blocked,
        PreviewIcon: g.PreviewIcon,
        duplicate: dupModeRef.current,
        startSlot: finalStartSlot,
      });
      e.preventDefault();
      return;
    }

    if (g.kind === 'resize') {
      const slot = hitTestSlot(e.clientX, e.clientY);
      if (slot == null) return;
      const slots = getOccupiedSlots(tasks, dateStr, g.taskId, routinesEnabled);
      const { minStart, maxEnd } = clampResize(
        g.taskId,
        g.edge === 'start' ? 'top' : 'bottom',
        g.origStart,
        g.origStart + g.origDuration,
        slots,
        START_HOUR * 60,
        END_HOUR * 60
      );
      let previewStart = g.origStart;
      let previewDuration = g.origDuration;
      if (g.edge === 'start') {
        const targetMin = snapTo15(slotToMin(slot));
        const newStart = Math.max(minStart, Math.min(targetMin, g.origStart + g.origDuration - SLOT_MIN));
        previewStart = newStart;
        previewDuration = g.origStart + g.origDuration - newStart;
      } else {
        const targetEndMin = snapTo15(slotToMin(slot) + SLOT_MIN);
        const newEnd = Math.min(maxEnd, Math.max(targetEndMin, g.origStart + SLOT_MIN));
        previewDuration = newEnd - g.origStart;
      }
      gestureRef.current = { ...g, previewStart, previewDuration };
      const startSlot = minToSlot(previewStart);
      setPreview({
        cells: cellsForRange(startSlot, Math.ceil(previewDuration / SLOT_MIN)),
        blocked: false,
      });
      e.preventDefault();
      return;
    }
  }, [hitTestSlot, tasks, dateStr, routinesEnabled]);

  const activateTaskDrag = useCallback(
    (g: Extract<Gesture, { kind: 'task-pending' }>, clientX: number, clientY: number) => {
      const task = useTaskStore.getState().tasks.find((t) => t.id === g.taskId);
      if (!task || !task.time) return;
      const startMin = timeToMinutes(task.time);
      const duration = task.duration ?? 30;
      const startSlot = minToSlot(startMin);
      const grabOffsetSlots = Math.max(0, g.grabSlot - startSlot);
      const slot = hitTestSlot(clientX, clientY) ?? g.grabSlot;
      const requestedStart = slot - grabOffsetSlots;
      const PreviewIcon = resolveTaskIcon(task, categories) ?? pickIcon(task);
      gestureRef.current = {
        kind: 'task-drag',
        pointerId: g.pointerId,
        taskId: g.taskId,
        duration,
        grabOffsetSlots,
        targetStart: requestedStart,
        originStart: startSlot,
        blocked: false,
        PreviewIcon,
      };
      setPreview({
        cells: cellsForRange(requestedStart, Math.ceil(duration / SLOT_MIN)),
        blocked: false,
        PreviewIcon,
        startSlot: requestedStart,
      });
      // Duplicate mode arms only after the task has been moved to a different
      // slot than its origin (see task-drag handler in handlePointerMove).
      dupModeRef.current = false;
      if (dupTimerRef.current) {
        clearTimeout(dupTimerRef.current);
        dupTimerRef.current = null;
      }
      if (navigator.vibrate) navigator.vibrate(12);
    },
    [hitTestSlot, categories]
  );

  const handlePointerUp = useCallback((e: PointerEvent) => {
    const g = gestureRef.current;
    if (!g || e.pointerId !== g.pointerId) return;

    if (g.kind === 'idle-pending') {
      // Pure tap on empty cell → create a 15-min task at that slot.
      const slots = getOccupiedSlots(tasks, dateStr, undefined, routinesEnabled);
      const { startMin, blocked } = findValidPosition(
        slotToMin(g.startSlot),
        SLOT_MIN,
        slots,
        START_HOUR * 60,
        END_HOUR * 60
      );
      if (!blocked) {
        const id = addTask({
          title: '',
          date: dateStr,
          time: minutesToTime(startMin),
          duration: SLOT_MIN,
          priority: 0,
          type: 'one-time',
        });
        setEditingTask(id);
      }
      endGesture();
      return;
    }

    if (g.kind === 'create-drag') {
      const lo = Math.min(g.startSlot, g.endSlot);
      const hi = Math.max(g.startSlot, g.endSlot);
      const duration = (hi - lo + 1) * SLOT_MIN;
      const slots = getOccupiedSlots(tasks, dateStr, undefined, routinesEnabled);
      const { startMin, blocked } = findValidPosition(
        slotToMin(lo),
        duration,
        slots,
        START_HOUR * 60,
        END_HOUR * 60
      );
      if (!blocked) {
        const id = addTask({
          title: '',
          date: dateStr,
          time: minutesToTime(startMin),
          duration,
          priority: 0,
          type: 'one-time',
        });
        setEditingTask(id);
      }
      endGesture();
      return;
    }

    if (g.kind === 'task-pending') {
      // Released before pickup → treat as tap. Defer to detect a double-tap:
      // a second tap within the window completes (or uncompletes) the task.
      if (g.pickupTimer) clearTimeout(g.pickupTimer);
      const taskId = g.taskId;
      if (clickTimerRef.current) {
        clearTimeout(clickTimerRef.current);
        clickTimerRef.current = null;
        handleTaskDoubleComplete(taskId);
      } else {
        clickTimerRef.current = setTimeout(() => {
          clickTimerRef.current = null;
          setEditingTask(taskId);
        }, 250);
      }
      endGesture();
      return;
    }

    if (g.kind === 'task-drag') {
      if (!g.blocked) {
        const newTime = minutesToTime(slotToMin(g.targetStart));
        if (dupModeRef.current) {
          const orig = useTaskStore.getState().tasks.find((t) => t.id === g.taskId);
          if (orig) {
            addTask({
              title: orig.title,
              category: orig.category,
              description: orig.description,
              icon: orig.icon,
              type: 'one-time',
              priority: orig.originalPriority ?? orig.priority,
              date: dateStr,
              time: newTime,
              duration: orig.duration,
            });
          }
        } else {
          const orig = useTaskStore.getState().tasks.find((t) => t.id === g.taskId);
          if (orig && orig.date !== dateStr) {
            moveTask(g.taskId, dateStr, newTime, undefined, { source: 'sequencer-drag' });
          } else {
            reorderTask(g.taskId, newTime);
          }
        }
      }
      endGesture();
      return;
    }

    if (g.kind === 'resize') {
      const newTime = minutesToTime(g.previewStart);
      const duration = Math.max(SLOT_MIN, g.previewDuration);
      resizeTask(g.taskId, newTime, duration);
      endGesture();
      return;
    }
  }, [tasks, dateStr, routinesEnabled, addTask, moveTask, reorderTask, resizeTask, setEditingTask, endGesture, handleTaskDoubleComplete]);

  // Attach window listeners while a gesture is active.
  useEffect(() => {
    const move = (e: PointerEvent) => handlePointerMoveRef.current(e);
    const up = (e: PointerEvent) => {
      activePointersRef.current.delete(e.pointerId);
      handlePointerUpRef.current(e);
    };
    const cancel = (e: PointerEvent) => {
      activePointersRef.current.delete(e.pointerId);
      endGestureRef.current();
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
      taskTouchGuardRef.current?.(); taskTouchGuardRef.current = null;
      if (pickupRafRef.current !== null) cancelAnimationFrame(pickupRafRef.current);
    };
  }, []);

  // Keep refs current.
  useEffect(() => {
    handlePointerMoveRef.current = handlePointerMove;
    handlePointerUpRef.current = handlePointerUp;
    endGestureRef.current = endGesture;
  }, [handlePointerMove, handlePointerUp, endGesture]);

  /** Grid-level pointerdown — dispatches to the right gesture based on the target. */
  const handleGridPointerDown = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== undefined && e.button !== 0) return;

    // Carry-drop: if the user is currently carrying a task (e.g. picked up
    // from the Library or Waiting Room), a tap on the grid drops it at the
    // tapped slot. We handle this up-front so the normal gestures (create,
    // drag, resize) don't fire and the existing tile is left alone.
    if (useCarryStore.getState().carried) {
      const slot = hitTestSlot(e.clientX, e.clientY);
      if (slot == null) return;
      const carried = useCarryStore.getState().carried!;
      const startMinTarget = slotToMin(slot);
      const dropDuration = roundCarriedDuration(carried.duration);
      const occupied = getOccupiedSlots(
        useTaskStore.getState().tasks,
        dateStr,
        carried.fromLibrary ? undefined : carried.taskId,
        routinesEnabled,
      );
      const { startMin, blocked } = findValidPosition(startMinTarget, dropDuration, occupied);
      if (blocked) return;
      const newTime = minutesToTime(startMin);
      const dropped = useCarryStore.getState().drop();
      if (!dropped) return;
      if (dropped.fromLibrary && dropped.libraryItemId) {
        scheduleLibraryItem(dropped.libraryItemId, dateStr, newTime, dropDuration);
      } else {
        const orig = useTaskStore.getState().tasks.find((t) => t.id === dropped.taskId);
        if (orig && orig.date !== dateStr) {
          moveTask(dropped.taskId, dateStr, newTime, dropDuration, {
            source: 'sequencer-drag',
            isPlacementFromInventory: Boolean(orig.inWaitingRoom),
          });
        } else {
          updateTask(dropped.taskId, {
            date: dateStr,
            time: newTime,
            duration: dropDuration,
            inWaitingRoom: false,
          });
        }
      }
      e.preventDefault();
      return;
    }

    // Multi-touch (pinch zoom etc) — abort any in-progress gesture and ignore the new pointer.
    activePointersRef.current.add(e.pointerId);
    if (activePointersRef.current.size > 1) {
      endGesture();
      return;
    }

    const target = e.target as HTMLElement;
    const slot = hitTestSlot(e.clientX, e.clientY);
    if (slot == null) return;

    // Capture coords up-front — synthetic event may detach by the time setTimeout runs.
    const cx = e.clientX;
    const cy = e.clientY;
    const pointerId = e.pointerId;
    const isTouch = isDirectTouch(e.pointerType);

    // On mouse, capture so a fast drag past the edge still tracks.
    // On touch we deliberately skip capture so the browser can take over for
    // native vertical scroll if the user starts panning before any hold timer fires.
    if (!isTouch) {
      try { e.currentTarget.setPointerCapture(pointerId); } catch {}
    }

    // Resize handle?
    const handle = target.closest('[data-resize-handle]') as HTMLElement | null;
    if (handle) {
      const taskId = handle.getAttribute('data-task-id')!;
      const edge = handle.getAttribute('data-resize-handle') as 'start' | 'end';
      const task = tasks.find((t) => t.id === taskId);
      if (!task || !task.time) return;
      // Resize is an explicit edge grab — capture even on touch.
      if (isTouch) {
        try { e.currentTarget.setPointerCapture(pointerId); } catch {}
      }
      const origStart = timeToMinutes(task.time);
      const origDuration = task.duration ?? 30;
      gestureRef.current = {
        kind: 'resize',
        pointerId,
        taskId,
        edge,
        origStart,
        origDuration,
        previewStart: origStart,
        previewDuration: origDuration,
      };
      setPreview({
        cells: cellsForRange(minToSlot(origStart), Math.ceil(origDuration / SLOT_MIN)),
        blocked: false,
      });
      e.preventDefault();
      return;
    }

    const cell = cells[slot];
    if (cell) {
      // Press on a task → arm tap / hold-to-pick-up / in-place drag.
      // The actual ring + carry pickup is driven by a RAF loop below; we just
      // remember that we're pending so move/up handlers can branch correctly.
      gestureRef.current = {
        kind: 'task-pending',
        pointerId,
        taskId: cell.task.id,
        grabSlot: slot,
        x0: cx,
        y0: cy,
        t0: Date.now(),
        isTouch,
        pickupTimer: null,
      };
      // Kick off the ring animation. It commits to a carry pickup at the end
      // unless the user moves (→ in-place drag) or releases (→ tap-to-edit).
      pickupStartRef.current = performance.now();
      pickupCommittedRef.current = false;
      setPickupRing({ slotIdx: slot, progress: 0 });
      if (isTouch) taskTouchGuardRef.current = bindTaskTouchGuard(
        () => {
          const g = gestureRef.current;
          return Boolean(g && (g.kind === 'task-drag' || (g.kind === 'task-pending' && Date.now() - g.t0 >= LOCK_MS)));
        }, endGesture, { x: cx, y: cy },
      );
      const heldTaskId = cell.task.id;
      const heldDuration = cell.task.duration || 30;
      const heldDate = cell.task.date;
      const heldTime = cell.task.time;
      const heldTitle = cell.task.title;
      const tick = () => {
        if (pickupStartRef.current == null || pickupCommittedRef.current) return;
        const g = gestureRef.current;
        if (!g || g.kind !== 'task-pending') return;
        const elapsed = performance.now() - pickupStartRef.current;
        if (elapsed < PICKUP_START_MS) {
          pickupRafRef.current = requestAnimationFrame(tick);
          return;
        }
        const ringElapsed = elapsed - PICKUP_START_MS;
        const progress = Math.min(1, ringElapsed / PICKUP_FILL_MS);
        setPickupRing((r) => (r ? { ...r, progress } : r));
        if (progress >= 1) {
          // Commit → move task into the inventory (carry store).
          pickupCommittedRef.current = true;
          if (navigator.vibrate) navigator.vibrate(30);
          useCarryStore.getState().pickup({
            taskId: heldTaskId,
            title: heldTitle,
            duration: heldDuration,
            fromDate: heldDate,
            fromTime: heldTime,
            pickedUpAt: Date.now(),
          });
          // Release the gesture so the next tap on the grid is interpreted
          // by the carry-drop branch in handleGridPointerDown.
          endGesture();
          return;
        }
        pickupRafRef.current = requestAnimationFrame(tick);
      };
      pickupRafRef.current = requestAnimationFrame(tick);
      // Don't preventDefault on touch — let the browser scroll until hold activates.
      if (!isTouch) e.preventDefault();
    } else {
      // Press on empty cell → arm tap-to-create / hold-to-extend.
      // On touch, require a 500ms hold before drag-to-extend activates, so a plain
      // pan scrolls the page instead of accidentally creating a task.
      const holdTimer = isTouch
        ? setTimeout(() => {
            const g = gestureRef.current;
            if (!g || g.kind !== 'idle-pending') return;
            try { gridRef.current?.setPointerCapture(g.pointerId); } catch {}
            gestureRef.current = {
              kind: 'create-drag',
              pointerId: g.pointerId,
              startSlot: g.startSlot,
              endSlot: g.startSlot,
            };
            setPreview({ cells: cellsBetween(g.startSlot, g.startSlot), blocked: false });
            if (navigator.vibrate) navigator.vibrate(15);
          }, 500)
        : null;
      gestureRef.current = {
        kind: 'idle-pending',
        pointerId,
        startSlot: slot,
        x0: cx,
        y0: cy,
        t0: Date.now(),
        isTouch,
        holdTimer,
      };
    }
  }, [hitTestSlot, cells, tasks, activateTaskDrag, dateStr, routinesEnabled, addTask, moveTask, updateTask]);

  const dateObj = new Date(dateStr + 'T12:00:00');
  const dateLabel = dateObj.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });

  return (
    <div className={embedded ? "text-foreground" : "min-h-screen pb-20 sm:pb-0 bg-background text-foreground"}>
      {!embedded && <AppNav />}
      {!embedded && <TaskEditPanel />}

      <div className="paper-sequencer mx-auto max-w-md sm:max-w-5xl px-5 pt-4">
        {/* Sticky top section: header + column/row labels */}
        <div className="paper-list-head paper-sequencer sticky top-[env(safe-area-inset-top)] sm:top-12 z-20 bg-background pb-2">
          {/* Header — matches the list and month views */}
          <div className="py-3 flex items-center justify-between gap-2">
            <h1 className="paper-list-range truncate">
              {dateLabel}
            </h1>
            <div className="paper-list-nav flex items-center shrink-0">
              <button
                type="button"
                onClick={() => shiftDay(-1)}
                aria-label="Previous day"
              >
                <ChevronLeft size={14} strokeWidth={1.5} />
              </button>
              <button
                type="button"
                onClick={() => setDateStr(today)}
                disabled={dateStr === today}
                aria-current={dateStr === today ? 'date' : undefined}
              >
                Today
              </button>
              <button
                type="button"
                onClick={() => shiftDay(1)}
                aria-label="Next day"
              >
                <ChevronRight size={14} strokeWidth={1.5} />
              </button>
            </div>
          </div>

          {/* Column / row header */}
          <div
            className="grid"
            style={{
              gridTemplateColumns: horizontal
                ? `46px repeat(${ROWS}, 1fr)`
                : '46px repeat(4, 1fr)',
            }}
          >
            <div />
            {horizontal
              ? Array.from({ length: ROWS }).map((_, rowIdx) => {
                  const hour = START_HOUR + rowIdx;
                  const h12 = hour === 0 ? 12 : hour > 12 ? hour - 12 : hour;
                  const period = hour >= 12 ? 'PM' : 'AM';
                  return (
                    <div
                      key={hour}
                      className="text-[9px] font-mono tracking-[0.18em] text-center pb-2 pt-2 text-muted-foreground/60"
                    >
                      {h12} {period}
                    </div>
                  );
                })
              : [':00', ':15', ':30', ':45'].map((l) => (
                  <div
                    key={l}
                    className="text-[9px] font-mono tracking-[0.18em] text-center pb-2 pt-2 text-muted-foreground/60"
                  >
                    {l}
                  </div>
                ))}
          </div>
        </div>

        {/* Grid */}
        <div className="relative">
          <div
            ref={gridRef}
            className="grid relative select-none"
            style={{
              gridTemplateColumns: horizontal
                ? `46px repeat(${ROWS}, 1fr)`
                : '46px repeat(4, 1fr)',
              gridTemplateRows: horizontal
                ? 'repeat(4, 60px)'
                : `repeat(${ROWS}, 60px)`,
              borderTop: '1px solid hsl(var(--border) / 0.4)',
              touchAction: 'pan-y',
            }}
            onPointerDown={handleGridPointerDown}
            data-sequencer-grid
          >
            {horizontal
              ? // Row-major across the horizontal grid: 4 quarter rows × ROWS hour columns
                Array.from({ length: COLS }).flatMap((_, qIdx) => {
                  const label = [':00', ':15', ':30', ':45'][qIdx];
                  const labelEl = (
                    <div
                      key={`lbl-${qIdx}`}
                      className="flex items-center justify-start pl-1 text-[9px] font-mono tracking-[0.18em] text-muted-foreground/60"
                      style={{ borderBottom: '1px solid hsl(var(--border) / 0.25)' }}
                    >
                      {label}
                    </div>
                  );
                  const cellsRow = Array.from({ length: ROWS }).map((_, hourIdx) => {
                    const slotIdx = hourIdx * COLS + qIdx;
                    const cell = cells[slotIdx];
                    const slotStartMin = (START_HOUR + hourIdx) * 60 + qIdx * SLOT_MIN;
                    const slotEndMin = slotStartMin + SLOT_MIN;
                    const isPast = slotEndMin <= nowMin;
                    const isCurrent = nowMin >= slotStartMin && nowMin < slotEndMin;
                    const inPreview = preview?.cells.has(slotIdx) ?? false;
                    const hidden = !!(preview?.hideTaskId && cell?.task.id === preview.hideTaskId);
                    const isOverdue = !!cell && !cell.task.completed && cell.isEnd && (dateStr < today || (dateStr === today && isPast));
                    return (
                      <Cell
                        key={`c-${slotIdx}`}
                        slotIdx={slotIdx}
                        cell={cell}
                        isPast={isPast}
                        isCurrent={isCurrent}
                        inPreview={inPreview}
                        previewBlocked={preview?.blocked ?? false}
                        PreviewIcon={preview?.PreviewIcon}
                        previewDuplicate={!!preview?.duplicate && preview?.startSlot === slotIdx}
                        hidden={hidden}
                        horizontal={horizontal}
                        isOverdue={isOverdue}
                        pickupSlot={pickupRing?.slotIdx ?? null}
                        pickupProgress={pickupRing?.progress ?? 0}
                      />
                    );
                  });
                  return [labelEl, ...cellsRow];
                })
              : Array.from({ length: ROWS }).map((_, rowIdx) => {
                  const hour = START_HOUR + rowIdx;
                  const h12 = hour === 0 ? 12 : hour > 12 ? hour - 12 : hour;
                  const period = hour >= 12 ? 'PM' : 'AM';
                  return (
                    <RowFragment
                      key={hour}
                      label={`${h12} ${period}`}
                      cells={cells}
                      rowIdx={rowIdx}
                      nowMin={nowMin}
                      preview={preview}
                      dateStr={dateStr}
                      today={today}
                      pickupSlot={pickupRing?.slotIdx ?? null}
                      pickupProgress={pickupRing?.progress ?? 0}
                    />
                  );
                })}
          </div>

          {visible && gridSize.h > 0 && (
            <Playhead
              nowMin={nowMin}
              width={gridSize.w}
              height={gridSize.h}
              labelColW={46}
              horizontal={horizontal}
            />
          )}
        </div>

      </div>
    </div>
  );
}


function ChromeBtn({ children, onClick, ariaLabel }: { children: React.ReactNode; onClick?: () => void; ariaLabel?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={ariaLabel}
      className="h-9 w-9 rounded-md flex items-center justify-center border border-border text-foreground hover:bg-muted/40 transition-colors"
    >
      {children}
    </button>
  );
}

function RowFragment({
  label, cells, rowIdx, nowMin, preview, dateStr, today, pickupSlot, pickupProgress,
}: {
  label: string;
  cells: (CellAssignment | null)[];
  rowIdx: number;
  nowMin: number;
  preview: PreviewState | null;
  dateStr: string;
  today: string;
  pickupSlot: number | null;
  pickupProgress: number;
}) {
  return (
    <>
      <div
        className="flex items-center justify-start pl-1 text-[10px] font-mono tracking-[0.18em] text-muted-foreground/60"
        style={{ borderBottom: '1px solid hsl(var(--border) / 0.25)' }}
      >
        {label}
      </div>
      {Array.from({ length: COLS }).map((_, colIdx) => {
        const slotIdx = rowIdx * COLS + colIdx;
        const cell = cells[slotIdx];
        const slotStartMin = (START_HOUR + rowIdx) * 60 + colIdx * SLOT_MIN;
        const slotEndMin = slotStartMin + SLOT_MIN;
        const isPast = slotEndMin <= nowMin;
        const isCurrent = nowMin >= slotStartMin && nowMin < slotEndMin;
        const inPreview = preview?.cells.has(slotIdx) ?? false;
        const hidden = !!(preview?.hideTaskId && cell?.task.id === preview.hideTaskId);
        const isOverdue = !!cell && !cell.task.completed && cell.isEnd && (dateStr < today || (dateStr === today && isPast));
        return (
          <Cell
            key={colIdx}
            slotIdx={slotIdx}
            cell={cell}
            isPast={isPast}
            isCurrent={isCurrent}
            inPreview={inPreview}
            previewBlocked={preview?.blocked ?? false}
            PreviewIcon={preview?.PreviewIcon}
            previewDuplicate={!!preview?.duplicate && preview?.startSlot === slotIdx}
            hidden={hidden}
            isOverdue={isOverdue}
            pickupSlot={pickupSlot}
            pickupProgress={pickupProgress}
          />
        );
      })}
    </>
  );
}

function Cell({
  slotIdx, cell, isPast, isCurrent, inPreview, previewBlocked, PreviewIcon, previewDuplicate, hidden,
  horizontal = false, isOverdue = false, pickupSlot = null, pickupProgress = 0,
}: {
  slotIdx: number;
  cell: CellAssignment | null;
  isPast: boolean;
  isCurrent: boolean;
  inPreview: boolean;
  previewBlocked: boolean;
  PreviewIcon?: LucideIcon;
  previewDuplicate?: boolean;
  hidden: boolean;
  horizontal?: boolean;
  isOverdue?: boolean;
  pickupSlot?: number | null;
  pickupProgress?: number;
}) {
  const occupied = !!cell && !hidden;
  const completed = cell?.task.completed;
  const isPickupTarget = slotIdx === pickupSlot;

  const [tipVisible, setTipVisible] = useState(false);
  const tipTimers = useRef<{ show?: ReturnType<typeof setTimeout>; hide?: ReturnType<typeof setTimeout> }>({});

  useEffect(() => {
    return () => {
      if (tipTimers.current.show) clearTimeout(tipTimers.current.show);
      if (tipTimers.current.hide) clearTimeout(tipTimers.current.hide);
    };
  }, []);

  const handleMouseEnter = useCallback(() => {
    if (!occupied || inPreview || hidden) return;
    tipTimers.current.show = setTimeout(() => {
      setTipVisible(true);
      tipTimers.current.hide = setTimeout(() => setTipVisible(false), 2000);
    }, 250);
  }, [occupied, inPreview, hidden]);

  const handleMouseLeave = useCallback(() => {
    if (tipTimers.current.show) clearTimeout(tipTimers.current.show);
    if (tipTimers.current.hide) clearTimeout(tipTimers.current.hide);
    setTipVisible(false);
  }, []);
  const showHoldRing = isPickupTarget && pickupProgress > 0;

  const previewBg = inPreview
    ? previewBlocked
      ? 'hsl(var(--destructive) / 0.18)'
      : 'color-mix(in srgb, var(--paper-ink) 10%, transparent)'
    : null;
  const previewBorder = inPreview
    ? previewBlocked
      ? '1px dashed hsl(var(--destructive) / 0.7)'
      : '1px dashed color-mix(in srgb, var(--paper-ink) 55%, transparent)'
    : null;

  // Paper blocks like the grid: warm white, completed work receding, the current
  // quarter-hour outlined in orange. Overdue keeps a faint warning tint.
  const cellBg = completed
    ? 'color-mix(in srgb, var(--paper-fill) 32%, hsl(var(--background)))'
    : isOverdue
      ? 'color-mix(in srgb, var(--paper-now) 8%, var(--paper-fill))'
      : occupied
        ? 'var(--paper-fill)'
        : 'transparent';

  const cellBorder = '1px solid transparent';

  const cellShadow = !inPreview && isCurrent && occupied
    ? 'inset 0 0 0 1.5px var(--paper-now)'
    : 'none';

  return (
    <div className="p-[3px]" data-slot-idx={slotIdx}>
      <div
        data-tooltip={occupied && !inPreview ? cell?.task.title : undefined}
        role={occupied && !inPreview ? 'img' : undefined}
        aria-label={occupied && !inPreview && cell ? `${cell.task.title}${completed ? ', done' : ''}${isCurrent ? ', now' : ''}` : undefined}
        className={`cell-tooltip relative w-full h-full rounded-sm flex items-center justify-center transition-all duration-150 ${occupied && !inPreview ? 'cell-tooltip' : ''} ${tipVisible ? 'show-tip' : ''}`}
        onMouseEnter={handleMouseEnter}
        onMouseLeave={handleMouseLeave}
        style={{
          background: previewBg ?? cellBg,
          border: previewBorder ?? cellBorder,
          boxShadow: cellShadow,
          cursor: occupied ? 'grab' : 'default',
          touchAction: 'pan-y',
          opacity: hidden ? 0 : 1,
        }}
      >
        {isPickupTarget ? null : inPreview && PreviewIcon ? (
          <PreviewIcon
            size={22}
            strokeWidth={1.4}
            className="text-primary pointer-events-none"
            style={{ opacity: previewBlocked ? 0.28 : 0.42 }}
          />
        ) : cell && !hidden ? (
          // One label per continuous task: the icon marks where it starts and
          // the remaining quarter-hours show only a faint subdivision mark.
          cell.isStart ? (
            <cell.Icon
              size={20}
              strokeWidth={1.4}
              aria-hidden="true"
              className="pointer-events-none"
              style={{ color: isOverdue ? 'var(--paper-now)' : 'var(--paper-ink)', opacity: completed ? 0.35 : isPast ? 0.55 : 1 }}
            />
          ) : (
            <span aria-hidden="true" className="block rounded-full pointer-events-none"
              style={{ width: 4, height: 4, background: 'var(--paper-dim)', opacity: completed ? 0.25 : 0.4 }} />
          )
        ) : (
          <span
            className="block rounded-full bg-foreground/[0.12] pointer-events-none"
            style={{ width: 3, height: 3 }}
          />
        )}
        {showHoldRing && (
          <div className="absolute inset-0 flex items-center justify-center z-30 pointer-events-none">
            <div className="bg-background/70 backdrop-blur-sm rounded-[2px] absolute inset-0" />
            <div className="relative z-10">
              <HoldToConfirmRing progress={pickupProgress} size={32} strokeWidth={2.5} label="Hold to pick up" />
            </div>
          </div>
        )}
        {inPreview && previewDuplicate && (
          <div
            className="absolute top-0.5 right-0.5 rounded-full bg-primary text-primary-foreground flex items-center justify-center pointer-events-none"
            style={{ width: 16, height: 16 }}
            aria-label="Duplicate"
          >
            <Copy size={10} strokeWidth={2.5} />
          </div>
        )}
        {cell && !hidden && cell.isStart && (
          <div
            data-resize-handle="start"
            data-task-id={cell.task.id}
            className={horizontal
              ? "absolute top-0 left-0 right-0 h-3 cursor-ns-resize z-10"
              : "absolute left-0 top-0 bottom-0 w-3 cursor-ew-resize z-10"}
            style={{ touchAction: 'none' }}
          />
        )}
        {cell && !hidden && cell.isEnd && (
          <div
            data-resize-handle="end"
            data-task-id={cell.task.id}
            className={horizontal
              ? "absolute bottom-0 left-0 right-0 h-3 cursor-ns-resize z-10"
              : "absolute right-0 top-0 bottom-0 w-3 cursor-ew-resize z-10"}
            style={{ touchAction: 'none' }}
          />
        )}
      </div>
    </div>
  );
}

function Playhead({
  nowMin, width, height, labelColW, horizontal = false,
}: { nowMin: number; width: number; height: number; labelColW: number; horizontal?: boolean }) {
  const dayStartMin = START_HOUR * 60;
  const minsIntoDay = nowMin - dayStartMin;
  const currentHourIdx = Math.floor(minsIntoDay / 60);
  const minsIntoHour = minsIntoDay % 60;
  const hourFrac = minsIntoHour / 60;

  let x: number;
  let y: number;
  let segW: number;
  let segH: number;
  if (horizontal) {
    // Hours laid across columns; the playhead is a thin vertical bar
    // inside the current 15-minute slot box.
    const colW = (width - labelColW) / ROWS;
    const rowH = height / COLS;
    const currentQuarterIdx = Math.floor(minsIntoHour / SLOT_MIN);
    x = labelColW + currentHourIdx * colW + hourFrac * colW;
    y = currentQuarterIdx * rowH;
    segW = 1;
    segH = rowH;
  } else {
    const rowH = height / ROWS;
    const gridW = width - labelColW;
    x = labelColW + hourFrac * gridW;
    y = currentHourIdx * rowH;
    segW = 1;
    segH = rowH;
  }

  return (
    <div className="pointer-events-none absolute inset-0">
      {/* Vertical line within the current row */}
      <div
        style={{
          position: 'absolute',
          left: x,
          top: y,
          width: segW,
          height: segH,
          background: 'var(--paper-now, hsl(var(--primary)))',
          opacity: 0.45,
        }}
      />
      {/* Bright dot on the line */}
      <div
        style={{
          position: 'absolute',
          left: x,
          top: y + segH / 2,
          width: 7,
          height: 7,
          borderRadius: 9999,
          background: 'var(--paper-now, hsl(var(--primary)))',
          transform: 'translate(-50%, -50%)',
          boxShadow: 'none',
          transition: 'left 800ms cubic-bezier(0.22, 1, 0.36, 1), top 800ms cubic-bezier(0.22, 1, 0.36, 1)',
        }}
      />
    </div>
  );
}
