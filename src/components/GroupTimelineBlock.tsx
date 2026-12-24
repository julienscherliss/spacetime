import { useNoonWrap } from '@/hooks/useNoonWrap';
import { findColumnAtPoint, isSplitDivider, localPlacement, paneStart } from '@/lib/timelineDrop';
import { TaskResizeEdge, type ResizeStart } from './TaskResizeEdge';
import { SCHEDULED_PICKUP_MS, bindTaskTouchGuard, isDirectTouch, TOUCH_DRAG_HOLD_MS, TASK_PRESS_SLOP, MOUSE_DRAG_SLOP, touchIntent } from '@/lib/taskPress';
import { pickUpScheduledTask, useCarryStore } from '@/store/carryStore';
import { useRef, useState, useCallback, useEffect } from 'react';
import { motion } from 'framer-motion';
import { Layers, Check } from 'lucide-react';
import { Task, useTaskStore } from '@/store/taskStore';
import { formatTime12h, timeToMinutes } from '@/hooks/useCurrentTime';
import { useScheduledDragStore } from '@/store/scheduledDragStore';
import { clampTimelineDragPreviewY } from '@/lib/scheduleViewport';
import { START_HOUR, END_HOUR } from '@/components/TimelineColumn';
import { expandTimelineForDrag } from '@/lib/timelineDragWindow';
import { createTimelineDragAutoScroll } from '@/lib/timelineDragAutoScroll';
import { getOccupiedSlots } from '@/utils/collisionDetection';

interface GroupTimelineBlockProps {
  task: Task;
  top: number;
  height: number;
  clippedStartPx?: number;
  isActive: boolean;
  showTimeLabels: boolean;
  formatDuration: (mins: number) => string;
  hourHeight: number;
  isResizingThis: boolean;
  resizePreview: { time: string; duration: number } | null;
  handleResizeStart: ResizeStart;
  onZoomIn?: () => void;
}

const LEFT_INSET_WITH_LABELS = '3.25rem';
const LEFT_INSET_WITHOUT_LABELS = '2px';

/**
 * Compact "stacked" representation of a Group on the main timeline.
 *
 * - Single click → opens the GroupEditPanel.
 * - Double click → completes the entire Group (with confirm pulse).
 * - Drag → moves the Group like any other task block.
 * - Resize handles (top/bottom) → resize the Group span.
 * - Acts as a drop target when the user drags another scheduled task over it
 *   (handled by TimelineColumn's pointerup logic via the data attributes).
 */
export function GroupTimelineBlock({
  task,
  top,
  height,
  clippedStartPx = 0,
  isActive,
  showTimeLabels,
  formatDuration,
  hourHeight,
  isResizingThis,
  resizePreview,
  handleResizeStart,
  onZoomIn,
}: GroupTimelineBlockProps) {
  const setEditingTask = useTaskStore((s) => s.setEditingTask);
  const completeGroup = useTaskStore((s) => s.completeGroup);
  const childCount = useTaskStore((s) =>
    s.tasks.filter((t) => t.groupId === task.id && !t.archivedAt).length,
  );
  const completedCount = useTaskStore((s) =>
    s.tasks.filter((t) => t.groupId === task.id && !t.archivedAt && t.completed).length,
  );

  const isDraggingThis = useScheduledDragStore((s) => s.active && s.taskId === task.id);
  const dragHoverTargetId = useScheduledDragStore((s) =>
    s.active && s.taskId !== task.id ? s.dropTargetGroupId : null,
  );
  const isDropHover = dragHoverTargetId === task.id;

  const [confirming, setConfirming] = useState(false);
  const clickTimer = useRef<number | null>(null);
  const elRef = useRef<HTMLDivElement | null>(null);
  const noon = useNoonWrap();
  const edgeScroll = useRef<ReturnType<typeof createTimelineDragAutoScroll> | null>(null);
  useEffect(() => () => edgeScroll.current?.stop(), [task.id]);

  // ── Drag-to-move (mirrors TimelineTaskBlock's simpler path) ──────────────
  const pointerStartRef = useRef<{ x: number; y: number; pointerId: number; touch: boolean; startedAt: number } | null>(null);
  const dragActivated = useRef(false);
  const lastProjection = useRef<PointerEvent | null>(null);
  const touchGuard = useRef<(() => void) | null>(null);
  const isCarried = useCarryStore(s => s.carried?.taskId === task.id);
  const pickupTimer = useRef<number>();
  const readyTimer = useRef<number | null>(null);
  const releaseGuard = () => {
    noon.stop();
    window.clearTimeout(pickupTimer.current);
    touchGuard.current?.(); touchGuard.current = null;
    if (readyTimer.current !== null) clearTimeout(readyTimer.current);
    readyTimer.current = null;
    if (elRef.current) delete elRef.current.dataset.taskPressReady;
  };
  useEffect(() => () => { releaseGuard(); if (useScheduledDragStore.getState().taskId === task.id) useScheduledDragStore.getState().cancel(); }, [task.id]);
  const grabOffsetRef = useRef(0);
  const suppressClickRef = useRef(false);

  const handlePointerDown = useCallback(
    (e: React.PointerEvent) => {
      if (isResizingThis || e.isPrimary === false || (e.pointerType === 'mouse' && e.button !== 0) || useCarryStore.getState().carried) return;
      const target = e.target as HTMLElement;
      if (target.closest('button, input, textarea, [data-touch-ignore], [data-task-resize]')) return;

      releaseGuard();
      suppressClickRef.current = false;
      const touch = isDirectTouch(e.pointerType);
      pointerStartRef.current = { x: e.clientX, y: e.clientY, pointerId: e.pointerId, touch, startedAt: Date.now() };
      if (touch) {
        readyTimer.current = window.setTimeout(() => {
          if (elRef.current) elRef.current.dataset.taskPressReady = 'true';
          navigator.vibrate?.(15);
        }, TOUCH_DRAG_HOLD_MS);
        touchGuard.current = bindTaskTouchGuard(
          point => {
            const start = pointerStartRef.current;
            return !!start && (dragActivated.current || touchIntent(Date.now() - start.startedAt,
              Math.hypot(point.clientX - start.x, point.clientY - start.y)) === 'drag');
          },
          () => { releaseGuard(); pointerStartRef.current = null; suppressClickRef.current = true; if (useScheduledDragStore.getState().taskId === task.id) useScheduledDragStore.getState().cancel(); }, { x: e.clientX, y: e.clientY },
        );
      }
      dragActivated.current = false;
      lastProjection.current = null;
      const rect = elRef.current?.getBoundingClientRect();
      grabOffsetRef.current = rect ? e.clientY - rect.top + clippedStartPx : 0;

      // Prime the scheduled drag store but don't activate yet.
      useScheduledDragStore.getState().startDrag({
        pointerId: e.pointerId,
        taskId: task.id,
        sourceDate: task.date,
        originalTime: task.time || '09:00',
        duration: task.duration || 30,
        grabOffsetY: grabOffsetRef.current,
      });
      pickupTimer.current = window.setTimeout(() => {
        const drag = useScheduledDragStore.getState();
        if (!pointerStartRef.current || drag.active || drag.taskId !== task.id) return;
        pointerStartRef.current = null;
        suppressClickRef.current = true;
        releaseGuard();
        drag.cancel();
        pickUpScheduledTask(task);
      }, SCHEDULED_PICKUP_MS);
    },
    [isResizingThis, task, clippedStartPx],
  );

  // Global pointermove / up while a press is in progress on this group
  useEffect(() => {
    const handleMove = (e: PointerEvent, fromScroll = false) => {
      if (!pointerStartRef.current || e.pointerId !== pointerStartRef.current.pointerId) return;
      const dx = e.clientX - pointerStartRef.current.x;
      const dy = e.clientY - pointerStartRef.current.y;
      const distance = Math.hypot(dx, dy);

      if (pointerStartRef.current.touch && !dragActivated.current && touchIntent(Date.now() - pointerStartRef.current.startedAt, distance) !== 'drag') {
        if (distance >= TASK_PRESS_SLOP) {
          releaseGuard(); pointerStartRef.current = null; suppressClickRef.current = true;
          useScheduledDragStore.getState().cancel();
        }
        return;
      }
      const s = useScheduledDragStore.getState();
      if (!s.active) {
        if (distance < (pointerStartRef.current.touch ? TASK_PRESS_SLOP : MOUSE_DRAG_SLOP)) return;
        window.clearTimeout(pickupTimer.current);
        useScheduledDragStore.getState().activate();
        dragActivated.current = true;
        suppressClickRef.current = true;
      }

      lastProjection.current = e;
      const previewY = clampTimelineDragPreviewY(e.clientX, e.clientY);
      const col = findColumnAtPoint(e.clientX, previewY, true);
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
      if (col) {
        const pointerMin = wrapMinute ?? START_HOUR * 60 + (previewY - col.element.getBoundingClientRect().top) * 60 / hourHeight;
        const taskDuration = task.duration || 30;
        const rawMinutes = paneStart(col.element, pointerMin - s.grabOffsetY * 60 / hourHeight, timeToMinutes(task.time || '09:00'), taskDuration);
        const dragWindow = expandTimelineForDrag(rawMinutes, taskDuration, hourHeight, START_HOUR, END_HOUR);
        const snapped = dragWindow.minutes;
        const allTasks = useTaskStore.getState().tasks;
        const routinesOn = useTaskStore.getState().routinesEnabled;
        const occupied = getOccupiedSlots(allTasks, col.date, task.id, routinesOn);
        const { startMin: clamped, blocked } = localPlacement(col.element, snapped, taskDuration, occupied, dragWindow.startHour * 60, dragWindow.endHour * 60);

        // Priority-constraint violations are no longer marked as blocked during
        // drag — the drop triggers the Reflection prompt instead.
        const moveBlocked = blocked;

        useScheduledDragStore.getState().updatePosition(clamped);
        useScheduledDragStore.getState().setTargetDate(col.date);
        useScheduledDragStore.getState().setBlocked(moveBlocked);
      } else if (!isSplitDivider(e.clientX, e.clientY)) useScheduledDragStore.setState({ currentMinutes: null });
    };

    const handleUp = (e: PointerEvent) => {
      if (!pointerStartRef.current || e.pointerId !== pointerStartRef.current.pointerId) return;
      if (dragActivated.current) {
        const prev = lastProjection.current;
        if (prev?.clientX !== e.clientX || prev.clientY !== e.clientY) handleMove(e, true);
        if (!findColumnAtPoint(e.clientX, e.clientY, false, useScheduledDragStore.getState())) useScheduledDragStore.getState().cancel();
      }
      edgeScroll.current?.stop();
      releaseGuard();
      pointerStartRef.current = null;
      const s = useScheduledDragStore.getState();
      if (!s.active) {
        // Treat as a click — let the onClick fire normally.
        useScheduledDragStore.getState().cancel();
      }
      // If active, TimelineColumn's global pointerup commits the drop.
      // Reset suppressClick after the click event has fired.
      setTimeout(() => {
        suppressClickRef.current = false;
      }, 50);
    };

    const handleCancel = (e: PointerEvent) => {
      if (!pointerStartRef.current || e.pointerId !== pointerStartRef.current.pointerId) return;
      edgeScroll.current?.stop();
      releaseGuard();
      pointerStartRef.current = null;
      suppressClickRef.current = true;
      useScheduledDragStore.getState().cancel();
      setTimeout(() => {
        suppressClickRef.current = false;
      }, 50);
    };

    const abort = () => {
      if (!pointerStartRef.current) return;
      releaseGuard();
      edgeScroll.current?.stop();
      pointerStartRef.current = null;
      suppressClickRef.current = true;
      useScheduledDragStore.getState().cancel();
    };
    const escape = (e: KeyboardEvent) => { if (e.key === 'Escape') abort(); };
    window.addEventListener('blur', abort);
    window.addEventListener('keydown', escape);
    const onPointerMove = (event: PointerEvent) => handleMove(event);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', handleUp, true);
    window.addEventListener('pointercancel', handleCancel);
    return () => {
      window.removeEventListener('blur', abort);
      window.removeEventListener('keydown', escape);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', handleUp, true);
      window.removeEventListener('pointercancel', handleCancel);
    };
  }, [hourHeight, task.id, task.date, task.duration]);

  const handleClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (suppressClickRef.current) return;
    if (clickTimer.current !== null) {
      window.clearTimeout(clickTimer.current);
      clickTimer.current = null;
      return;
    }
    clickTimer.current = window.setTimeout(() => {
      clickTimer.current = null;
      if (childCount > 0 && onZoomIn) {
        onZoomIn();
      } else {
        setEditingTask(task.id);
      }
    }, 220);
  };

  const handleDoubleClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    e.preventDefault();
    if (suppressClickRef.current) return;
    if (clickTimer.current !== null) {
      window.clearTimeout(clickTimer.current);
      clickTimer.current = null;
    }
    setConfirming(true);
    window.setTimeout(() => {
      completeGroup(task.id);
    }, 180);
  };

  const isShort = height < 36;

  return (
    <div
      ref={elRef}
      data-task-block
      data-origin={isCarried || undefined}
      data-carrying={isCarried || undefined}
      data-group-block
      data-group-id={task.id}
      data-paper-task="minimal"
      data-current={isActive && !task.completed ? 'true' : undefined}
      data-completed={task.completed ? 'true' : undefined}
      onPointerDown={handlePointerDown}
      onContextMenu={(e) => e.preventDefault()}
      className={`absolute right-1 group select-none ${
        isActive ? 'z-[15]' : 'z-10'
      } ${isDraggingThis ? 'opacity-0' : 'opacity-100'} cursor-grab active:cursor-grabbing`}
      style={{
        top,
        height,
        left: showTimeLabels ? LEFT_INSET_WITH_LABELS : LEFT_INSET_WITHOUT_LABELS,
        touchAction: 'pan-y',
        WebkitUserSelect: 'none',
      }}
    >
      {/* Main block — div (not button) so pointer drag works cleanly */}
      <motion.div
        role="button"
        tabIndex={0}
        onClick={handleClick}
        onDoubleClick={handleDoubleClick}
        animate={confirming ? { scale: 0.96 } : { scale: 1 }}
        transition={{ duration: 0.15 }}
        className="paper-block absolute inset-0 rounded-[5px] text-left overflow-hidden transition-colors"
        style={{
          paddingLeft: 'var(--ui-space-md)',
          paddingRight: 'var(--ui-space-md)',
          ...(confirming
            ? { background: 'var(--paper-ink)', color: 'var(--paper-fill)' }
            : isDropHover
            ? { outline: '2px solid var(--paper-now)' }
            : {}),
        }}
        title={`${task.title} — click to zoom in, double-click to complete, drag tasks here to add`}
      >
        <div className={`h-full w-full flex ${isShort ? 'items-center justify-between gap-2' : 'items-start justify-between gap-2 py-1.5'}`}>
          <div className="flex items-center gap-1.5 min-w-0 flex-1">
            <Layers
              size={14}
              strokeWidth={1.6}
              className={`shrink-0 ${confirming ? '' : 'opacity-55'}`}
              aria-hidden
            />
            <span
              className="paper-title paper-label min-w-0 flex-1"
              style={{
                fontSize: 'var(--ui-task-title)',
                lineHeight: 'var(--ui-leading-tight)',
              }}
            >
              {task.title}
            </span>
          </div>
          <span
            className="shrink-0 tabular-nums font-mono"
            style={{ fontSize: '12px', color: confirming ? 'var(--paper-fill)' : 'var(--paper-dim)', opacity: confirming ? 0.8 : 1 }}
          >
            {childCount === 0 ? 'Empty' : `${completedCount}/${childCount}`}
          </span>
        </div>

        {confirming && (
          <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
            <Check size={18} strokeWidth={2} />
          </div>
        )}
      </motion.div>

      <TaskResizeEdge task={task} height={height} resizing={isResizingThis} onStart={handleResizeStart} />

      {isResizingThis && resizePreview && (
        <div className="absolute -right-1 top-1/2 -translate-y-1/2 translate-x-full z-30 px-2 py-1 rounded-sm bg-card border border-border shadow-sm pointer-events-none">
          <span className="text-[10px] font-mono text-foreground/70 whitespace-nowrap">
            {formatTime12h(resizePreview.time)} · {formatDuration(resizePreview.duration)}
          </span>
        </div>
      )}
    </div>
  );
}
