import { useTaskStudy } from './TaskStudy';
import { TaskResizeEdge, type ResizeStart } from './TaskResizeEdge';
import { isPractice, useTutorialStore, WELCOME } from '@/tutorial/tutorialStore';
import { useTaskTap } from '@/hooks/useTaskTap';
import { SCHEDULED_PICKUP_MS, bindTaskTouchGuard, isDirectTouch, TOUCH_DRAG_HOLD_MS, MOUSE_DRAG_SLOP, touchIntent, TASK_PRESS_SLOP } from '@/lib/taskPress';
import { motionAllowed } from '@/hooks/useScheduleMotion';
import { MutableRefObject, useLayoutEffect, useRef, useCallback, useEffect, useState } from 'react';
import { Check } from 'lucide-react';
import { useTimezoneStore, getTodayInTz } from '@/store/timezoneStore';
import { Task, useTaskStore, isTaskStillRecurring } from '@/store/taskStore';
import { useNoonWrap } from '@/hooks/useNoonWrap';
import { findColumnAtPoint, isSplitDivider, localPlacement, paneStart } from '@/lib/timelineDrop';
import { formatTime12h, timeToMinutes } from '@/hooks/useCurrentTime';
import { useScheduledDragStore } from '@/store/scheduledDragStore';
import { pickUpScheduledTask, useCarryStore } from '@/store/carryStore';
import { useDragHandoffStore } from '@/store/dragHandoffStore';
import { useColorSchemeStore } from '@/store/colorSchemeStore';
import { END_HOUR, START_HOUR } from '@/components/TimelineColumn';
import { getOccupiedSlots } from '@/utils/collisionDetection';
import { TASK_TEXT_FIT_PX, TASK_TEXT_FIT_PX_COMFORT } from '@/utils/taskClustering';
import { resolveTaskIcon } from '@/lib/resolveTaskIcon';
import { useLibraryStore } from '@/store/libraryStore';
import { clampTimelineDragPreviewY } from '@/lib/scheduleViewport';
import { expandTimelineForDrag } from '@/lib/timelineDragWindow';
import { createTimelineDragAutoScroll } from '@/lib/timelineDragAutoScroll';
import type { BudgetPulseMode } from '@/store/budgetPulseStore';


interface TimelineTaskBlockProps {
  task: Task;
  top: number;
  height: number;
  /** Pixels of the original task above a clipped continuation. */
  clippedStartPx?: number;
  isActive: boolean;
  isLocked: boolean;
  showUnlinkedOutline: boolean;
  isResizingThis: boolean;
  showTimeLabels: boolean;
  nowMinutes: number;
  resizePreview: { time: string; duration: number } | null;
  didDragRef: MutableRefObject<boolean>;
  dragOffsetRef: MutableRefObject<number>;
  completeTask: (taskId: string) => void;
  handleTaskClick: (taskId: string) => void;
  handleResizeStart: ResizeStart;
  setDragMsg: (message: string) => void;
  formatDuration: (mins: number) => string;
  hourHeight: number;
  startHour: number;
  hasRoutineConflict?: boolean;
  touchPadding?: { above: number; below: number };
  isCompact?: boolean;
  onZoomIn?: () => void;
  /** Lane index (0-based) when this task shares its time slot with others. */
  laneIndex?: number;
  /** Total number of lanes in the overlap group. 1 = full width. */
  laneCount?: number;
  /** When true, render only a small icon glyph (used when the block is too
   *  narrow to fit any legible text). */
  iconOnly?: boolean;
  /** Extra left offset in pixels when nested inside an expanded Group frame. */
  leftInsetPx?: number;
  /** Pulses orange when this task causes a weekly budget to go over limit. */
  budgetPulseMode?: BudgetPulseMode | null;
}

const GROUP_DWELL_MS = 450;

function IconOnlyGlyph({ task }: { task: Task }) {
  const categories = useLibraryStore((s) => s.categories);
  const Icon = resolveTaskIcon(task, categories);
  const isCompleted = !!task.completed;
  if (isCompleted) {
    return (
      <Check
        size={12}
        strokeWidth={2}
        className="text-current opacity-75"
        aria-label={task.title}
      />
    );
  }
  if (Icon) {
    return (
      <Icon
        size={12}
        strokeWidth={1.75}
        className="text-current opacity-80"
        aria-label={task.title}
      />
    );
  }
  // Neutral compact marker when there is no room for a title.
  return (
    <span
      aria-label={task.title}
      className="rounded-full bg-current opacity-60"
      style={{ width: 10, height: 2 }}
    />
  );
}

export function TimelineTaskBlock({
  task,
  top,
  height,
  clippedStartPx = 0,
  isActive: isCurrent,
  isLocked: lockedByParent,
  showUnlinkedOutline,
  isResizingThis,
  showTimeLabels,
  nowMinutes,
  resizePreview,
  didDragRef,
  dragOffsetRef,
  completeTask,
  handleTaskClick,
  handleResizeStart,
  setDragMsg,
  formatDuration,
  hourHeight,
  startHour,
  hasRoutineConflict = false,
  touchPadding,
  isCompact = false,
  onZoomIn,
  laneIndex = 0,
  laneCount = 1,
  iconOnly = false,
  leftInsetPx = 0,
  budgetPulseMode = null,
}: TimelineTaskBlockProps) {
  const study = useTaskStudy();
  const isLocked = lockedByParent || !!study?.locked.has(task.id);
  const indicator = study && !task.completed ? study.indicator(task) : null;
  const practice = isPractice(task.id);
  const isActive = isCurrent && !practice;
  const checkInsRollout = useTimezoneStore((s) => s.checkInsRollout);
  const timezone = useTimezoneStore((s) => s.timezone);
  const taskMinutes = task.time ? parseInt(task.time.split(':')[0], 10) * 60 + parseInt(task.time.split(':')[1], 10) : 0;
  const taskEndMinutes = taskMinutes + (task.duration || 30);
  // Visual lock & priority styling is disabled when Check-ins replace legacy mobility.
  const lockedVisuals = !checkInsRollout && task.priority >= 3;
  const fixedVisuals = !checkInsRollout && task.priority === 2;
  const todayStr = getTodayInTz(timezone);
  const isPastDate = task.date < todayStr;
  const isTodayDate = task.date === todayStr;
  const isOverdue = !practice && !task.completed && !!task.time && (isPastDate || (isTodayDate && taskEndMinutes <= nowMinutes));
  const isDraggingThis = useScheduledDragStore((s) => s.active && s.taskId === task.id);
  const isBundleTarget = useScheduledDragStore((s) => s.active && s.bundleTargetId === task.id);
  const isCarried = useCarryStore((s) => s.carried?.taskId === task.id);

  // Each priority renders directly from its scheme stroke + fill so editing
  // the scheme has a 1:1 visible effect on tasks.
  // FLEX(0) + SEMI(1): subtle stroke + soft fill tint, light text.
  // FIXED(2) + LOCK(3): full filled treatment, white/light text.
  const flexVisuals = !checkInsRollout && task.priority === 0;
  const semiVisuals = !checkInsRollout && task.priority === 1;

  // Keep the stored rendering preference for compatibility; minimal mode
  // uses neutral task blocks with no priority indicator.
  const dotMode = useColorSchemeStore((s) => s.dotMode);

  const pointerStartRef = useRef<{ x: number; y: number; pointerId: number; time: number; touch: boolean } | null>(null);
  const elRef = useRef<HTMLDivElement | null>(null);
  const lastResize = useRef<Keyframe | null>(null);
  useLayoutEffect(() => {
    const from = lastResize.current;
    const box = { top: top + 'px', height: height + 'px' };
    lastResize.current = isResizingThis ? box : null;
    if (isResizingThis || !from || !elRef.current?.animate || !motionAllowed()) return;
    const settle = elRef.current.animate([from, box], { duration: 100, easing: 'ease-out' });
    return () => settle.cancel();
  }, [isResizingThis, top, height]);
  const noon = useNoonWrap();
  const edgeScroll = useRef<ReturnType<typeof createTimelineDragAutoScroll> | null>(null);
  useEffect(() => () => edgeScroll.current?.stop(), [task.id]);
  const touchGuardRef = useRef<(() => void) | null>(null);
  const fromHandoffRef = useRef(false);
  const pendingHandoff = useRef(false);
  const pickupTimer = useRef<number>();
  const readyTimer = useRef<number>();
  const [dragReady, setDragReady] = useState(false);
  const dragActivated = useRef(false);
  const lastProjection = useRef<PointerEvent | null>(null);
  const hover = useRef<{ id: string; x: number; y: number; timer: number; armed: boolean }>();
  const clearHover = () => {
    window.clearTimeout(hover.current?.timer);
    hover.current = undefined;
  };
  const releaseTouchGuard = () => {
    touchGuardRef.current?.();
    touchGuardRef.current = null;
    noon.stop();
    window.clearTimeout(pickupTimer.current);
    window.clearTimeout(readyTimer.current);
    clearHover();
  };
  useEffect(() => () => {
    releaseTouchGuard();
    if (pointerStartRef.current && useScheduledDragStore.getState().taskId === task.id) useScheduledDragStore.getState().cancel();
  }, [task.id]);

  // Leave ordinary touch gestures to the calendar. Two fingers cancel any
  // pending task press so pinch zoom cannot pick up a task.
  const handleTouchStartMulti = useCallback((e: React.TouchEvent) => {
    if (e.touches.length > 1 && pointerStartRef.current) {
      releaseTouchGuard(); setDragReady(false);
      pointerStartRef.current = null;
      if (useScheduledDragStore.getState().taskId === task.id) useScheduledDragStore.getState().cancel();
      dragActivated.current = false;
    }
  }, [task.id]);

  const handlePointerDown = useCallback((e: React.PointerEvent) => {
    if (isResizingThis || e.isPrimary === false || (e.pointerType === 'mouse' && e.button !== 0)) return;
    const target = e.target as HTMLElement;
    if (target.closest('button, input, textarea, [data-touch-ignore], [data-task-resize]')) return;
    if (useCarryStore.getState().carried) return;

    const touch = isDirectTouch(e.pointerType);
    const handoff = fromHandoffRef.current;
    fromHandoffRef.current = false;
    pendingHandoff.current = handoff;
    pointerStartRef.current = { x: e.clientX, y: e.clientY, pointerId: e.pointerId,
      time: Date.now() - (handoff ? TOUCH_DRAG_HOLD_MS : 0), touch };
    releaseTouchGuard();
    dragActivated.current = false;
    lastProjection.current = null;
    setDragReady(false);

    const blockRect = elRef.current?.getBoundingClientRect();
    const grabOffset = blockRect ? e.clientY - blockRect.top + clippedStartPx : 0;
    dragOffsetRef.current = grabOffset;

    // Locked tasks: tap-to-edit only, never edit after a swipe.
    if (isLocked) {
      const start = pointerStartRef.current;
      const cleanup = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onCancel);
        pointerStartRef.current = null;
      };
      const onMove = (ev: PointerEvent) => {
        if (ev.pointerId === start.pointerId && Math.hypot(ev.clientX - start.x, ev.clientY - start.y) >= TASK_PRESS_SLOP) cleanup();
      };
      const onUp = (ev: PointerEvent) => {
        if (ev.pointerId !== start.pointerId) return;
        const shouldEdit = Boolean(pointerStartRef.current);
        cleanup();
        if (shouldEdit) handleTaskClick(task.id);
      };
      const onCancel = (ev: PointerEvent) => { if (ev.pointerId === start.pointerId) cleanup(); };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onCancel);
      return;
    }

    if (touch) touchGuardRef.current = bindTaskTouchGuard(
      point => {
        const start = pointerStartRef.current;
        return !!start && (dragActivated.current || touchIntent(Date.now() - start.time,
          Math.hypot(point.clientX - start.x, point.clientY - start.y)) === 'drag');
      },
      () => {
        releaseTouchGuard(); setDragReady(false);
        pointerStartRef.current = null;
        if (useScheduledDragStore.getState().taskId === task.id) useScheduledDragStore.getState().cancel();
      }, { x: e.clientX, y: e.clientY },
    );

    // Prepare drag store (not yet active)
    useScheduledDragStore.getState().startDrag({
      pointerId: e.pointerId,
      taskId: task.id,
      sourceDate: task.date,
      originalTime: task.time || '09:00',
      duration: task.duration || 30,
      grabOffsetY: grabOffset,
      isLinkedTask: !!(task.linked && task.linkedGroupId),
    });

    if (!handoff && !practice && !task.id.startsWith('lib:')) {
      pickupTimer.current = window.setTimeout(() => {
        const drag = useScheduledDragStore.getState();
        if (!pointerStartRef.current || drag.active || drag.taskId !== task.id) return;
        pointerStartRef.current = null;
        releaseTouchGuard();
        setDragReady(false);
        drag.cancel();
        pickUpScheduledTask(task);
      }, SCHEDULED_PICKUP_MS);
    }
    if (touch && !handoff && task.id !== WELCOME) {
      readyTimer.current = window.setTimeout(() => {
        setDragReady(true);
        navigator.vibrate?.(15);
      }, TOUCH_DRAG_HOLD_MS);
    }
  }, [isLocked, isResizingThis, task, practice, dragOffsetRef, handleTaskClick, clippedStartPx]);

  // Consume a drag handoff from DayListView: when the user starts dragging a
  // task in list view, we portal them into the timeline and replay a
  // synthetic pointerdown on this block itself. Starting from the actual block
  // rect avoids using stale list-view coordinates after the view swap.
  useEffect(() => {
    const handoff = useDragHandoffStore.getState().handoff;
    if (!handoff || handoff.taskId !== task.id) return;
    if (Date.now() - handoff.startedAt > 1500) return;
    const el = elRef.current;
    if (!el) return;
    // Mark consumed immediately to avoid re-firing on re-renders.
    useDragHandoffStore.getState().setHandoff(null);
    // Defer one frame so layout is committed and getBoundingClientRect is real.
    let ended = false;
    const endEarly = (event: PointerEvent) => { if (event.pointerId === handoff.pointerId) ended = true; };
    window.addEventListener('pointerup', endEarly);
    window.addEventListener('pointercancel', endEarly);
    const removeEarly = () => { window.removeEventListener('pointerup', endEarly); window.removeEventListener('pointercancel', endEarly); };
    const raf = requestAnimationFrame(() => {
      removeEarly();
      if (ended) return;
      const rect = el.getBoundingClientRect();
      const clientX = rect.left + rect.width / 2;
      const clientY = rect.top + Math.min(rect.height / 2, 24);
      const synthetic = new PointerEvent('pointerdown', {
        bubbles: true,
        cancelable: true,
        pointerId: handoff.pointerId,
        pointerType: handoff.pointerType || 'mouse',
        isPrimary: true,
        clientX,
        clientY,
        button: 0,
        buttons: 1,
      });
      fromHandoffRef.current = true;
      el.dispatchEvent(synthetic);
    });
    return () => { cancelAnimationFrame(raf); removeEarly(); };
  }, [task.id]);

  // Global pointermove/pointerup when drag is pending or active
  useEffect(() => {
    if (!pointerStartRef.current) return;
    const store = useScheduledDragStore.getState();
    if (store.taskId !== task.id) return;

    const handleMove = (e: PointerEvent, fromScroll = false) => {
      if (!pointerStartRef.current || e.pointerId !== pointerStartRef.current.pointerId) return;
      const dx = e.clientX - pointerStartRef.current.x;
      const dy = e.clientY - pointerStartRef.current.y;
      const distance = Math.hypot(dx, dy);
      const elapsed = Date.now() - pointerStartRef.current.time;

      if (task.id === WELCOME) {
        if (distance >= TASK_PRESS_SLOP) {
          pointerStartRef.current = null;
          useScheduledDragStore.getState().cancel();
        }
        return;
      }

      if (!dragActivated.current) {
        const touch = pointerStartRef.current.touch;
        if (touch && touchIntent(elapsed, distance) === 'navigate') {
          releaseTouchGuard();
          setDragReady(false);
          pointerStartRef.current = null;
          useScheduledDragStore.getState().cancel();
          return;
        }
        if (distance < (touch ? TASK_PRESS_SLOP : MOUSE_DRAG_SLOP)) return;
        window.clearTimeout(pickupTimer.current);
        window.clearTimeout(readyTimer.current);
        dragActivated.current = true;
        setDragReady(false);
        useScheduledDragStore.getState().activate();
        didDragRef.current = true;
      }

      // Find which column the pointer is over
      const dragState = useScheduledDragStore.getState();
      lastProjection.current = e;
      const previewY = clampTimelineDragPreviewY(e.clientX, e.clientY);
      const col = findColumnAtPoint(e.clientX, previewY, dragState.active);
      const wrapMinute = noon.project(col?.wrap, hourHeight, () => handleMove(e, true));
      if (col?.wrap) edgeScroll.current?.stop();
      else if (!fromScroll) {
        edgeScroll.current ??= createTimelineDragAutoScroll();
        edgeScroll.current.update(col?.element ?? null, e.clientX, e.clientY,
          () => handleMove(e, true), () => {
            const drag = useScheduledDragStore.getState();
            return !!pointerStartRef.current && drag.active && drag.taskId === task.id;
          });
      }
      if (!col) {
        clearHover();
        useScheduledDragStore.setState({
          currentMinutes: isSplitDivider(e.clientX, e.clientY) ? dragState.currentMinutes : null,
          bundleTargetId: null, dropTargetGroupId: null, relinkMode: false, relinkTargetId: null, reorderGroupOrder: null,
        });
        return;
      }
      if (col) {
        const pointerMin = wrapMinute ?? START_HOUR * 60 + (previewY - col.element.getBoundingClientRect().top) * 60 / hourHeight;
        const taskDuration = task.duration || 30;
        const { tasks: allTasks, routinesEnabled: routinesOn } = useTaskStore.getState();
        const rawMinutes = paneStart(col.element, pointerMin - dragState.grabOffsetY * 60 / hourHeight, taskMinutes, taskDuration);
        const copy = !pointerStartRef.current.touch && e.altKey && !practice && !task.id.startsWith('lib:');
        const series = !pointerStartRef.current.touch && e.shiftKey && dragState.isLinkedTask && !copy;
        const dragWindow = expandTimelineForDrag(rawMinutes, taskDuration, hourHeight, START_HOUR, END_HOUR);
        const snapped = dragWindow.minutes;

        // Require a deliberate pause over the same block. Leaving the target,
        // crossing the divider or holding a modifier resets the dwell.
        const target = col.wrap || copy || series || practice ? undefined : allTasks.find(t => {
          if (t.id === task.id || !t.time || t.date !== col.date || t.completed || t.archivedAt || t.inWaitingRoom) return false;
          const start = timeToMinutes(t.time);
          return pointerMin >= start && pointerMin < start + (t.duration || 30);
        });
        if (!target) clearHover();
        else if (target.id !== hover.current?.id || Math.hypot(e.clientX - hover.current.x, e.clientY - hover.current.y) > 6) {
          clearHover();
          const timer = window.setTimeout(() => {
            if (!hover.current || !pointerStartRef.current || !useScheduledDragStore.getState().active) return;
            hover.current.armed = true;
            handleMove(e, true);
          }, GROUP_DWELL_MS);
          hover.current = { id: target.id, x: e.clientX, y: e.clientY, timer, armed: false };
        }
        const deliberate = !!hover.current?.armed;
        let relinkTarget: string | null = null;
        if (!task.linked && deliberate) {
          const dragStart = snapped;
          const dragEnd = snapped + taskDuration;
          for (const t of allTasks) {
            if (t.id === task.id || t.completed || t.archivedAt) continue;
            if (t.date !== col.date || !t.time) continue;
            if (t.id === target?.id && (t.linked || isTaskStillRecurring(t)) && t.title === task.title && (t.duration || 30) === taskDuration) {
              const tStartMin = parseInt(t.time.split(':')[0]) * 60 + parseInt(t.time.split(':')[1]);
              const tEnd = tStartMin + (t.duration || 30);
              if (dragStart < tEnd && dragEnd > tStartMin) {
                relinkTarget = t.id;
                break;
              }
            }
          }
        }

        if (relinkTarget) {
          // Snap to target's position, skip collision detection
          const target = allTasks.find(t => t.id === relinkTarget)!;
          const targetMin = parseInt(target.time!.split(':')[0]) * 60 + parseInt(target.time!.split(':')[1]);
          useScheduledDragStore.getState().updatePosition(targetMin);
          useScheduledDragStore.getState().setTargetDate(col.date);
          useScheduledDragStore.getState().setBlocked(false);
          useScheduledDragStore.getState().setCopyMode(false);
          useScheduledDragStore.getState().setUnlinkMode(false);
          useScheduledDragStore.getState().setBundleTarget(null);
          useScheduledDragStore.getState().setDropTargetGroup(null);
          useScheduledDragStore.getState().setRelinkMode(true, relinkTarget);
        } else {
          let ownGroupReorder: { order: number; slotStartMin: number } | null = null;
          let dropGroup: Task | null = null;
          let bundleTarget: Task | null = null;

          if (!copy && !series && task.groupId) {
            const parentGroup = allTasks.find((g) => g.id === task.groupId && g.type === 'group');
            if (parentGroup && parentGroup.date === col.date && parentGroup.time) {
              const gStart = parseInt(parentGroup.time.split(':')[0]) * 60 + parseInt(parentGroup.time.split(':')[1]);
              const gEnd = gStart + (parentGroup.duration || 30);
              if (pointerMin >= gStart && pointerMin < gEnd) {
                const siblings = allTasks
                  .filter((c) => c.groupId === parentGroup.id && !c.archivedAt)
                  .sort((a, b) => (a.groupOrder ?? 0) - (b.groupOrder ?? 0));
                let cursor = gStart;
                let matchedIdx = siblings.length - 1;
                let matchedStart = gStart;
                for (let i = 0; i < siblings.length; i++) {
                  const sDur = siblings[i].duration || 15;
                  if (pointerMin >= cursor && pointerMin < cursor + sDur) {
                    matchedIdx = i;
                    matchedStart = cursor;
                    break;
                  }
                  cursor += sDur;
                }
                ownGroupReorder = { order: matchedIdx, slotStartMin: matchedStart };
              }
            }
          }

          if (deliberate && !ownGroupReorder && task.type !== 'group' && !isTaskStillRecurring(task)) {
            for (const t of allTasks) {
              if (t.id === task.id || t.completed || t.archivedAt) continue;
              if (t.date !== col.date || !t.time) continue;
              const tStartMin = parseInt(t.time.split(':')[0]) * 60 + parseInt(t.time.split(':')[1]);
              const tEnd = tStartMin + (t.duration || 30);
              if (pointerMin < tStartMin || pointerMin >= tEnd) continue;
              if (t.type === 'group' && task.groupId !== t.id) {
                dropGroup = t;
                break;
              }
            }
            if (!dropGroup && !task.groupId) {
              for (const t of allTasks) {
                if (t.id === task.id || t.completed || t.archivedAt) continue;
                if (t.date !== col.date || !t.time) continue;
                if (t.groupId || t.type === 'group' || isTaskStillRecurring(t)) continue;
                const tStartMin = parseInt(t.time.split(':')[0]) * 60 + parseInt(t.time.split(':')[1]);
                const tEnd = tStartMin + (t.duration || 30);
                if (pointerMin >= tStartMin && pointerMin < tEnd) {
                  bundleTarget = t;
                  break;
                }
              }
            }
          }

          if (ownGroupReorder) {
            useScheduledDragStore.getState().updatePosition(ownGroupReorder.slotStartMin);
            useScheduledDragStore.getState().setTargetDate(col.date);
            useScheduledDragStore.getState().setBlocked(false);
            useScheduledDragStore.getState().setCopyMode(false);
            useScheduledDragStore.getState().setUnlinkMode(false);
            useScheduledDragStore.getState().setRelinkMode(false, null);
            useScheduledDragStore.getState().setBundleTarget(null);
            useScheduledDragStore.getState().setDropTargetGroup(null);
            useScheduledDragStore.getState().setReorderGroupOrder(ownGroupReorder.order);
          } else if (dropGroup) {
            const targetMin = parseInt(dropGroup.time!.split(':')[0]) * 60 + parseInt(dropGroup.time!.split(':')[1]);
            useScheduledDragStore.getState().updatePosition(targetMin);
            useScheduledDragStore.getState().setTargetDate(col.date);
            useScheduledDragStore.getState().setBlocked(false);
            useScheduledDragStore.getState().setCopyMode(false);
            useScheduledDragStore.getState().setUnlinkMode(false);
            useScheduledDragStore.getState().setRelinkMode(false, null);
            useScheduledDragStore.getState().setBundleTarget(null);
            useScheduledDragStore.getState().setReorderGroupOrder(null);
            useScheduledDragStore.getState().setDropTargetGroup(dropGroup.id);
          } else if (bundleTarget) {
            const targetMin = parseInt(bundleTarget.time!.split(':')[0]) * 60 + parseInt(bundleTarget.time!.split(':')[1]);
            useScheduledDragStore.getState().updatePosition(targetMin);
            useScheduledDragStore.getState().setTargetDate(col.date);
            useScheduledDragStore.getState().setBlocked(false);
            useScheduledDragStore.getState().setCopyMode(false);
            useScheduledDragStore.getState().setUnlinkMode(false);
            useScheduledDragStore.getState().setRelinkMode(false, null);
            useScheduledDragStore.getState().setDropTargetGroup(null);
            useScheduledDragStore.getState().setReorderGroupOrder(null);
            useScheduledDragStore.getState().setBundleTarget(bundleTarget.id);
          } else {
            useScheduledDragStore.getState().setBundleTarget(null);
            useScheduledDragStore.getState().setDropTargetGroup(null);
            useScheduledDragStore.getState().setReorderGroupOrder(null);
            // Normal collision detection across at least the current + target drag range
            const occupiedSlots = getOccupiedSlots(allTasks, col.date, copy ? undefined : task.id, routinesOn);
            const { startMin: clampedMin, blocked } = localPlacement(
              col.element, snapped,
              taskDuration,
              occupiedSlots,
              dragWindow.startHour * 60,
              dragWindow.endHour * 60,
            );

            // NOTE: We intentionally no longer mark priority-constraint violations
            // as "blocked" during drag. The drop is allowed to proceed and the
            // Reflection prompt takes over. Only physical collisions stay red.
            const moveBlocked = blocked;

            useScheduledDragStore.getState().updatePosition(clampedMin);
            useScheduledDragStore.getState().setTargetDate(col.date);
            useScheduledDragStore.getState().setBlocked(moveBlocked);
            useScheduledDragStore.getState().setRelinkMode(false, null);

            useScheduledDragStore.getState().setCopyMode(copy && !moveBlocked);
            useScheduledDragStore.getState().setUnlinkMode(dragState.isLinkedTask && !series && !copy);
          }
        }
      }
    };

    const handleUp = (e: PointerEvent) => {
      if (!pointerStartRef.current || e.pointerId !== pointerStartRef.current.pointerId) return;
      // Capture runs before the column's drop listener. Recompute from the
      // actual release point even when the final move event was coalesced.
      const wasDragging = dragActivated.current;
      // Expanding the window can shift the time origin. Preserve the last
      // preview unless the release differs from the projected pointer.
      const prev = lastProjection.current;
      if (wasDragging && (prev?.clientX !== e.clientX || prev.clientY !== e.clientY ||
        prev.altKey !== e.altKey || prev.shiftKey !== e.shiftKey)) handleMove(e, true);
      edgeScroll.current?.stop();
      releaseTouchGuard();
      setDragReady(false);
      if (wasDragging && !findColumnAtPoint(e.clientX, e.clientY, false, useScheduledDragStore.getState())) {
        pointerStartRef.current = null;
        useScheduledDragStore.getState().cancel();
        didDragRef.current = false;
        return;
      }
      const s = useScheduledDragStore.getState();
      if (!s.active) {
        useScheduledDragStore.getState().cancel();
        if (pendingHandoff.current || (pointerStartRef.current.touch && Date.now() - pointerStartRef.current.time >= TOUCH_DRAG_HOLD_MS)) { pointerStartRef.current = null; return; }
        handleTap();
      }
      pointerStartRef.current = null;
      setTimeout(() => { didDragRef.current = false; }, 50);
    };

    const handleCancel = (e: PointerEvent) => {
      if (!pointerStartRef.current || e.pointerId !== pointerStartRef.current.pointerId) return;
      edgeScroll.current?.stop();
      releaseTouchGuard();
      setDragReady(false);
      useScheduledDragStore.getState().cancel();
      pointerStartRef.current = null;
      didDragRef.current = false;
    };

    const abort = () => {
      if (!pointerStartRef.current) return;
      edgeScroll.current?.stop();
      releaseTouchGuard();
      setDragReady(false);
      pointerStartRef.current = null;
      didDragRef.current = false;
      useScheduledDragStore.getState().cancel();
    };
    const escape = (ev: KeyboardEvent) => { if (ev.key === 'Escape') abort(); };
    const onPointerMove = (event: PointerEvent) => handleMove(event);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', handleUp, true);
    window.addEventListener('blur', abort);
    window.addEventListener('keydown', escape);
    window.addEventListener('pointercancel', handleCancel);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', handleUp, true);
      window.removeEventListener('blur', abort);
      window.removeEventListener('keydown', escape);
      window.removeEventListener('pointercancel', handleCancel);
    };
  });

  // Clear ref when drag ends externally
  const dragTaskId = useScheduledDragStore((s) => s.taskId);
  useEffect(() => {
    if (dragTaskId !== task.id && !isLocked && pointerStartRef.current) {
      pointerStartRef.current = null;
      releaseTouchGuard(); setDragReady(false);
    }
  }, [dragTaskId, task.id, isLocked]);

  const comfortMode = useTimezoneStore((s) => s.comfortMode);
  const titleThreshold = comfortMode ? TASK_TEXT_FIT_PX_COMFORT : TASK_TEXT_FIT_PX;
  const metaThreshold = titleThreshold + (comfortMode ? 14 : 13);
  const footerThreshold = titleThreshold + (comfortMode ? 6 : 5);

  const shortLabelFits = !iconOnly && height >= 12 && (isCompact || height < titleThreshold);
  const canShowTitle = !isCompact && height >= titleThreshold;
  const titleLines = height >= titleThreshold + 54 ? 3 : height >= titleThreshold + 29 ? 2 : 1;
  const canShowActiveMeta = !isCompact && height > metaThreshold;
  const canShowFooter = !isCompact && height > footerThreshold;

  // Double-click/tap to complete
  const handleDoubleComplete = useCallback(() => {
    if (isPractice(task.id)) {
      useTutorialStore.getState().completePractice(task.id);
      return;
    }
    if (navigator.vibrate) navigator.vibrate(20);
    if (task.id.startsWith('lib:')) {
      const library = useLibraryStore.getState();
      const id = task.id.slice(4);
      if (task.completed) library.uncompleteItem(id);
      else library.completeItem(id);
    } else if (task.completed) {
      useTaskStore.getState().uncompleteTask(task.id);
    } else {
      completeTask(task.id);
    }
  }, [completeTask, task.id, task.completed]);
  const handleTap = useTaskTap(task.id, () => {
    if (isCompact && onZoomIn) onZoomIn();
    else if (!isPractice(task.id)) handleTaskClick(task.id);
  }, handleDoubleComplete);

  return (
    <div
      ref={elRef}
      data-task-block
      role={practice ? 'button' : undefined}
      tabIndex={practice ? 0 : undefined}
      aria-label={practice ? (task.id === WELCOME ? 'Complete Welcome to Spacetime' : 'Move practice task one hour') : undefined}
      onKeyDown={practice ? e => {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        e.preventDefault();
        e.stopPropagation();
        if (task.id === WELCOME) handleDoubleComplete();
        else {
          const hour = Math.floor(taskMinutes / 60);
          const next = hour + 1 < useTaskStore.getState().dayEndHour ? hour + 1 : hour - 1;
          useTutorialStore.getState().move(task.id, task.time, String(next).padStart(2, '0') + ':00');
        }
      } : undefined}
      data-origin={isDraggingThis || isCarried || undefined}
      aria-hidden={isDraggingThis || isCarried || undefined}
      data-carrying={isCarried || undefined}
      data-task-id={task.id}
      data-short-touch={touchPadding ? true : undefined}
      data-paper-task={dotMode ? 'minimal' : 'color'}
      data-current={isActive && !task.completed}
      data-overdue={isOverdue || undefined}
      data-completed={!!task.completed}
      data-icon-only={iconOnly || undefined}
      data-priority={checkInsRollout ? 0 : task.priority}
      title={[
        task.title,
        task.description,
        task.time && formatTime12h(task.time),
        checkInsRollout ? null : ['Flexible','Semi-flexible','Fixed','Locked'][task.priority],
      ].filter(Boolean).join(' · ')}
      onPointerDown={handlePointerDown}
      onTouchStart={handleTouchStartMulti}
      
      className={`absolute ${laneCount > 1 ? '' : 'right-1'} group select-none transition-[opacity,box-shadow] duration-200 ${
        isLocked
          ? 'cursor-default'
          : isResizingThis
            ? 'cursor-ns-resize'
            : 'cursor-grab active:cursor-grabbing'
      } ${
        isActive
          ? 'z-[20]'
          : hasRoutineConflict
            ? 'z-[16]'
            : flexVisuals
              ? 'z-[14]' // FLEX stacks highest where blocks overlap
              : semiVisuals
                ? 'z-[13]'
                : fixedVisuals
                  ? 'z-[12]'
                  : lockedVisuals
                    ? 'z-[11]' // LOCK sits flat at the bottom of the stack
                    : 'z-10'
      }`}
      style={(() => {
        const leftBase = leftInsetPx > 0
          ? (showTimeLabels ? `calc(3.25rem + ${leftInsetPx}px)` : `${2 + leftInsetPx}px`)
          : (showTimeLabels ? '3.25rem' : '2px');
        const rightBase = '0.25rem'; // matches `right-1`
        const laneGapPx = 3;
        const baseStyle: React.CSSProperties = {
          top,
          height,
          left: leftBase,
          touchAction: 'pan-y',
          WebkitUserSelect: 'none',
          WebkitTouchCallout: 'none',
          userSelect: 'none',
          transition: 'box-shadow 120ms, transform 120ms ease-out',
          transform: dragReady && !dragActivated.current ? 'translateY(-3px)' : undefined,
          boxShadow: dragReady && !dragActivated.current ? '0 4px 12px hsl(var(--primary) / 0.12)' : undefined,
        };
        if (touchPadding) {
          Object.assign(baseStyle, {
            '--touch-above': -touchPadding.above + 'px',
            '--touch-below': -touchPadding.below + 'px',
          });
        }
        if (laneCount > 1) {
          // Split the horizontal space between leftBase and rightBase into
          // `laneCount` columns and place this block into `laneIndex`.
          const laneWidthExpr = `((100% - ${leftBase} - ${rightBase}) / ${laneCount})`;
          baseStyle.left = `calc(${leftBase} + ${laneIndex} * ${laneWidthExpr})`;
          baseStyle.width = `calc(${laneWidthExpr} - ${laneGapPx}px)`;
          baseStyle.right = 'auto';
        }
        return baseStyle;
      })()}
    >
      <div
        data-budget-block-pulse={budgetPulseMode || undefined}
        className={`paper-block h-full rounded-[2px] transition-[background-color,border-color,box-shadow,outline-color] duration-200 ${
          task.completed
            ? ''
            : dotMode
              ? 'bg-card'
              : lockedVisuals || fixedVisuals
                ? ''
                : showUnlinkedOutline && !isActive && !hasRoutineConflict
                  ? 'bg-card border-dashed'
                  : 'bg-card'
        } ${isOverdue && !hasRoutineConflict ? '' : ''}`}
        style={{
          backgroundColor: task.completed
            ? 'hsl(var(--surface-inset))'
            : dotMode
              ? 'hsl(var(--muted))'
              : lockedVisuals
                ? 'hsl(var(--locked-fill))'
                : fixedVisuals
                  ? 'hsl(var(--fixed-fill))'
                  : semiVisuals
                    ? `hsl(var(--priority-1-fill))`
                    : flexVisuals
                      ? `hsl(var(--priority-0-fill))`
                      : undefined,
          border: isBundleTarget
            ? '1.5px solid var(--paper-now)'
            : task.completed
            ? '1px solid hsl(0 0% 0% / 0.14)'
            : dotMode
              ? '1.5px solid hsl(var(--background))'
              : lockedVisuals
                ? '1.5px solid hsl(var(--locked-stroke))'
                : fixedVisuals
                  ? '1.5px solid hsl(var(--fixed-stroke))'
                  : semiVisuals && !isActive && !hasRoutineConflict
                    ? `1.5px solid hsl(var(--priority-1))`
                    : flexVisuals && !isActive && !hasRoutineConflict
                      ? `1px solid hsl(var(--priority-0))`
                      : isActive
                        ? '1px solid hsl(var(--primary) / 0.2)'
                        : hasRoutineConflict
                          ? '1px solid hsl(var(--routine-conflict) / 0.5)'
                          : isOverdue
                            ? '1px solid hsl(var(--destructive) / 0.3)'
                            : showUnlinkedOutline
                              ? '1px dashed hsl(var(--border) / 0.6)'
                              : '1px solid hsl(var(--task-border))',
          // Tasks rest flat in every style: no drop, hover or priority
          // elevation. Only a task being picked up or dragged lifts (the
          // pre-drag lift on the wrapper above and the drag ghosts).
          boxShadow: 'none',
        }}
      >

        <div
          className={`h-full overflow-hidden ${iconOnly || isCompact || shortLabelFits ? 'flex items-center justify-center' : 'flex flex-col justify-between py-1'}`}
          style={{ paddingLeft: iconOnly ? 4 : 'var(--ui-space-md)', paddingRight: iconOnly ? 4 : 'var(--ui-space-md)' }}
        >
          {iconOnly ? (
            <IconOnlyGlyph task={task} />
          ) : shortLabelFits ? (
            <span
              className={indicator ? "paper-title study-compact-title" : "paper-title paper-label w-full text-left font-normal"}
              style={{
                fontSize: height >= 20 ? 'var(--ui-task-title)' : height >= 14 ? '13px' : '11.5px',
                lineHeight: 1.05,
              }}
            >
              {indicator ? <><span className="paper-label">{task.title}</span>{indicator}</> : task.title}
            </span>
          ) : isCompact ? (
            <div className="h-[2px] w-full rounded-full bg-foreground/20" title={task.title} />
          ) : (
            <>
              <div className="flex items-start justify-between">
                <div className="flex-1 min-w-0">
                  {canShowTitle && (
                      <div
                        className={`paper-title font-mono leading-tight flex items-start gap-1.5 ${
                          task.completed
                            ? 'line-through text-muted-foreground/70'
                            : dotMode
                              ? (isOverdue ? 'text-destructive/70 font-medium' : 'text-foreground/80')
                              : lockedVisuals
                                ? 'font-medium'
                                : fixedVisuals
                                  ? 'font-medium'
                                  : isOverdue
                                    ? 'text-destructive/70 font-medium'
                                    : isActive
                                      ? 'text-foreground font-medium'
                                      : 'text-foreground/75'
                        }`}
                        style={{
                          fontSize: 'var(--ui-task-title)',
                          lineHeight: 'var(--ui-leading-tight)',
                          ...(!dotMode && lockedVisuals && !task.completed
                            ? { color: 'hsl(var(--locked-text))' }
                            : !dotMode && fixedVisuals && !task.completed
                              ? { color: 'hsl(var(--fixed-text))' }
                              : {}),
                        }}
                      >
                      <span className="paper-label" style={{ maxBlockSize: titleLines + 'lh' }}>{task.title}</span>
                      {indicator}
                    </div>
                  )}
                  {canShowActiveMeta && isActive && (
                    <div className="paper-remaining flex items-center gap-1.5 mt-0.5">
                      <span
                        className={`font-mono ${dotMode ? 'text-foreground/70' : 'text-white'}`}
                        style={{ fontSize: 'var(--ui-task-meta)' }}
                      >
                        {formatDuration(Math.max(0, taskMinutes + (task.duration || 30) - nowMinutes))} left
                      </span>
                    </div>
                  )}
                </div>
              </div>
              {canShowFooter && (
                <div className="flex items-center gap-1 mt-auto">
                  {hasRoutineConflict && (
                    <span className="font-mono tracking-wider uppercase text-[hsl(var(--routine-conflict-foreground))]" style={{ fontSize: 'var(--ui-task-badge)' }} title="Conflicts with routine">
                      ⚠ CONFLICT
                    </span>
                  )}
                </div>
              )}
            </>
          )}
        </div>

        {isResizingThis && resizePreview && (
          <div className="absolute -right-1 top-1/2 -translate-y-1/2 translate-x-full z-30 px-2 py-1 rounded-sm bg-card border border-border shadow-sm pointer-events-none">
            <span className="text-[10px] font-mono text-foreground/70 whitespace-nowrap">
              {formatTime12h(resizePreview.time)} – {formatTime12h(taskMinutes + resizePreview.duration)} · {formatDuration(resizePreview.duration)}
            </span>
          </div>
        )}

        {isActive && task.time && (
          <div
            className="absolute bottom-0 left-0 right-0 bg-primary/[0.04] pointer-events-none rounded-b-[2px]"
            style={{
              height: `${Math.min(100, ((nowMinutes - taskMinutes) / (task.duration || 30)) * 100)}%`,
            }}
          />
        )}

        {!isLocked && !practice && (
          <TaskResizeEdge task={task} height={height} compact={isCompact} resizing={isResizingThis} onStart={handleResizeStart} />
        )}
      </div>
    </div>
  );
}
