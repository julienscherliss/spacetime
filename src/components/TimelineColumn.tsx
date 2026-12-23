import type { ResizeEdge, ResizeStart } from './TaskResizeEdge';
import { isPractice, practiceTitles, useTutorialStore } from '@/tutorial/tutorialStore';
import { showTimelineTask } from '@/lib/timelineMotion';
import { calendarEventCategory } from '@/lib/calendarEventTags';
import { taskTitleFields, finishTaskCapture } from '@/lib/titleCapture';
import { useNaturalTitleMeta } from '@/hooks/useNaturalTitleMeta';
import { NaturalMetaChips } from '@/components/NaturalMetaChips';
import { useRef, useState, useCallback, useEffect, Fragment, useMemo } from 'react';
import { TagAutocomplete, trailingTagQuery } from '@/components/TagAutocomplete';
import { DateAutocomplete } from '@/components/DateAutocomplete';
import { CategoryDef } from '@/store/libraryStore';
import { useEntryHint, incrementEntryCount } from '@/hooks/useEntryHint';
import { useTaskStore, Task } from '@/store/taskStore';
import { useCalendarStore, CalendarEvent, eventSpansDate } from '@/store/calendarStore';
import { calendarEventKey, convertedCalendarEventKeys } from '@/lib/calendarConversion';
import { useLibraryStore } from '@/store/libraryStore';
import { scheduleLibraryItem } from '@/lib/scheduleLibraryItem';
import { useTouchDragStore } from '@/store/touchDragStore';
import { useLibraryDragStore } from '@/store/libraryDragStore';
import { useTimezoneStore, getTodayInTz } from '@/store/timezoneStore';
import { useScheduledDragStore } from '@/store/scheduledDragStore';
import { useCarryStore, isInScrollCooldown, isInDropCooldown, roundCarriedDuration } from '@/store/carryStore';
import { PriorityBadge } from '@/components/PriorityBadge';
import { TimelineTaskBlock } from '@/components/TimelineTaskBlock';
import { GroupTimelineBlock } from '@/components/GroupTimelineBlock';
import { GroupNamePrompt } from '@/components/GroupNamePrompt';
import { CondensedTaskBlock } from '@/components/CondensedTaskBlock';
import { timeToMinutes, minutesToTime, snapTo15, formatTime12h, formatHour12h, getWeekBounds } from '@/hooks/useCurrentTime';
import { Check, Copy, Layers, Link, XCircle, Info } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { getOccupiedSlots, findValidPosition, clampResize, wouldOverlap, getRoutineConflicts, getCalendarConflicts } from '@/utils/collisionDetection';
import { clusterTasks, TaskCluster, getZoomForCluster } from '@/utils/taskClustering';
import { requestPendingMove } from '@/store/reflectionStore';
import { getIconByName } from '@/lib/iconLibrary';
import { getTaskScheduleTime, isLimboTask } from '@/utils/taskVisibility';
import { suggestGroupTitle } from '@/lib/suggestGroupTitle';
import { isInsideTimelineViewport } from '@/lib/scheduleViewport';
import { computeEffectiveTimelineWindow } from '@/lib/timelineWindow';
import { useDayWindowPromptStore } from '@/store/dayWindowPromptStore';
import { useGoalsStore } from '@/store/goalsStore';
import { getOverBudgetGoalIdsForPlacement } from '@/lib/budgetCheck';
import { useBudgetPulseStore } from '@/store/budgetPulseStore';

// ---------------------------------------------------------------------------
// Lane assignment for overlapping timed tasks.
// When two or more tasks overlap in time, we split the column into vertical
// lanes so they render SIDE-BY-SIDE instead of stacking on top of each other.
// This keeps the "conflict" badge meaningful (overlap is still discouraged
// and flagged) while making the overlap visually explicit.
// ---------------------------------------------------------------------------
function computeTaskLanes(tasks: Task[]): Map<string, { lane: number; count: number }> {
  const result = new Map<string, { lane: number; count: number }>();
  const timed = tasks
    .filter((t) => !!t.time)
    .map((t) => ({
      id: t.id,
      start: timeToMinutes(t.time!),
      end: timeToMinutes(t.time!) + (t.duration || 30),
    }))
    .sort((a, b) => a.start - b.start || a.end - b.end);

  let group: typeof timed = [];
  let groupEnd = -Infinity;

  const flush = () => {
    if (group.length === 0) return;
    if (group.length === 1) {
      result.set(group[0].id, { lane: 0, count: 1 });
      return;
    }
    const laneEnds: number[] = [];
    const assigned: Array<{ id: string; lane: number }> = [];
    for (const item of group) {
      let lane = laneEnds.findIndex((end) => end <= item.start);
      if (lane === -1) {
        lane = laneEnds.length;
        laneEnds.push(item.end);
      } else {
        laneEnds[lane] = item.end;
      }
      assigned.push({ id: item.id, lane });
    }
    const count = laneEnds.length;
    for (const a of assigned) result.set(a.id, { lane: a.lane, count });
  };

  for (const item of timed) {
    if (item.start < groupEnd) {
      group.push(item);
      groupEnd = Math.max(groupEnd, item.end);
    } else {
      flush();
      group = [item];
      groupEnd = item.end;
    }
  }
  flush();

  return result;
}

export const DEFAULT_HOUR_HEIGHT = 56;
export const HOUR_HEIGHT = DEFAULT_HOUR_HEIGHT;
// Day window is user-configurable via Settings → Advanced. These exports are
// live bindings — they update whenever the store changes, and components that
// subscribe to `dayStartHour`/`dayEndHour` will re-render with fresh values.
export let START_HOUR = useTaskStore.getState().dayStartHour;
export let END_HOUR = useTaskStore.getState().dayEndHour;
export let HOURS: number[] = Array.from({ length: END_HOUR - START_HOUR }, (_, i) => START_HOUR + i);

function _syncHoursFromStore(s: { dayStartHour: number; dayEndHour: number }) {
  START_HOUR = s.dayStartHour;
  END_HOUR = s.dayEndHour;
  HOURS = Array.from({ length: Math.max(0, END_HOUR - START_HOUR) }, (_, i) => START_HOUR + i);
}
export function setEffectiveTimelineHours(startHour: number, endHour: number) {
  const s = Math.max(0, Math.min(23, Math.floor(startHour)));
  const e = Math.max(s + 1, Math.min(24, Math.floor(endHour)));
  if (START_HOUR === s && END_HOUR === e) return;
  START_HOUR = s;
  END_HOUR = e;
  HOURS = Array.from({ length: Math.max(0, END_HOUR - START_HOUR) }, (_, i) => START_HOUR + i);
}
_syncHoursFromStore(useTaskStore.getState());
useTaskStore.subscribe((state, prev) => {
  if (state.dayStartHour !== prev.dayStartHour || state.dayEndHour !== prev.dayEndHour) {
    _syncHoursFromStore(state);
  }
});

interface TimelineColumnProps {
  date: string;
  tasks: Task[];
  nowMinutes: number;
  isToday: boolean;
  /** Split Day shares one active task across its two visual panes. */
  activeTaskIdOverride?: string | null;
  showTimeLabels?: boolean;
  hourHeight?: number;
  startHour?: number;
  endHour?: number;
  visibleHours?: { from: number; until: number };
  onZoomToCluster?: (cluster: TaskCluster, targetHourHeight: number, scrollToMin: number) => void;
  onZoomToSlot?: (time: string, duration: number, targetScale?: number) => void;
}

function formatDuration(mins: number): string {
  if (mins < 60) return `${mins}m`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m > 0 ? `${h}h ${m}m` : `${h}h`;
}

export function CalendarEventBlocks({ date, hourHeight, showTimeLabels, visibleHours }: {
  date: string; hourHeight: number; showTimeLabels: boolean; visibleHours?: TimelineColumnProps['visibleHours'];
}) {
  const allEvents = useCalendarStore((s) => s.events);
  const tasks = useTaskStore((s) => s.tasks);
  const converted = useMemo(() => convertedCalendarEventKeys(tasks), [tasks]);
  const calendars = useCalendarStore((s) => s.calendars);
  const completedEventIds = useCalendarStore((s) => s.completedEventIds);
  const deletedEventIds = useCalendarStore((s) => s.deletedEventIds);
  const eventCategories = useCalendarStore((s) => s.eventCategories);
  const completeEvent = useCalendarStore((s) => s.completeEvent);
  const uncompleteEvent = useCalendarStore((s) => s.uncompleteEvent);
  const setEditingEvent = useCalendarStore((s) => s.setEditingEvent);
  const visibleCalIds = new Set(calendars.filter(c => c.visible).map(c => c.google_calendar_id));
  const events = allEvents.filter(e => !deletedEventIds.includes(e.id) && !converted.has(calendarEventKey(e)) && visibleCalIds.has(e.calendarId) && eventSpansDate(e, date));
  const timeLabelsLeft = showTimeLabels ? '3.25rem' : '2px';
  const clickTimerRef = useRef<{ eventId: string; timer: ReturnType<typeof setTimeout> } | null>(null);
  const [flashId, setFlashId] = useState<string | null>(null);

  if (events.length === 0) return null;

  const handleClick = (eventId: string) => {
    const pending = clickTimerRef.current;
    if (pending) {
      clearTimeout(pending.timer);
      clickTimerRef.current = null;
      if (pending.eventId === eventId) {
        // Double-click the same event to toggle its local completion.
        if (useCalendarStore.getState().isEventCompleted(eventId)) {
          uncompleteEvent(eventId);
          setFlashId(null);
        } else {
          completeEvent(eventId);
          setFlashId(eventId);
          if (navigator.vibrate) navigator.vibrate(20);
          setTimeout(() => setFlashId(null), 600);
        }
        return;
      }
    }
    clickTimerRef.current = { eventId, timer: setTimeout(() => {
      clickTimerRef.current = null;
      setEditingEvent(eventId);
    }, 250) };
  };

  return (
    <>
      {events.filter(e => e.time && !e.isAllDay).map((event) => {
        const mins = timeToMinutes(event.time!);
        const end = mins + (event.duration || 30);
        const from = visibleHours ? Math.max(mins, visibleHours.from * 60) : mins;
        const until = visibleHours ? Math.min(end, visibleHours.until * 60) : end;
        if (until <= from) return null;
        const top = (from / 60 - START_HOUR) * hourHeight;
        const height = Math.max(((until - from) / 60) * hourHeight, 14);
        const isCompleted = completedEventIds.includes(event.id);
        const category = calendarEventCategory(event, eventCategories);
        const exactTime = formatTime12h(event.time!);
        const offGrid = mins % 15 !== 0;
        // When there isn't enough vertical room for metadata, share the
        // title row. The complete title and time are always in the tooltip.
        const compact = height < 56;
        const description = [event.title, exactTime, category, isCompleted ? 'Completed' : null].filter(Boolean).join(' · ');

        return (
          <div
            key={`gcal-${event.id}-${date}`}
            data-task-block
            data-calendar-event
            data-completed={isCompleted}
            data-off-grid={offGrid}
            data-compact={compact}
            role="button"
            tabIndex={0}
            aria-label={description}
            title={description}
            className="absolute right-1 z-[5] cursor-pointer group select-none"
            style={{ top, height, left: timeLabelsLeft }}
            onClick={() => handleClick(event.id)}
            onKeyDown={e => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                e.stopPropagation();
                setEditingEvent(event.id);
              }
            }}
          >
            <div className="paper-calendar-event h-full overflow-hidden relative">
              <div className="paper-event-content h-full min-w-0 overflow-hidden">
                <span
                  className="paper-event-title"
                  style={{
                    fontSize: height < 24 ? `min(var(--ui-task-title), ${height >= 20 ? 16 : height >= 16 ? 13 : 11.5}px)` : undefined,
                    lineHeight: compact ? 1.05 : undefined,
                    WebkitLineClamp: height >= 80 ? 2 : 1,
                  }}
                >
                  {event.title}
                </span>
                <span className="paper-event-time" aria-hidden="true">{exactTime}</span>
              </div>
              <AnimatePresence>
                {flashId === event.id && (
                  <motion.div
                    initial={{ opacity: 0, scale: 0.5 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={{ opacity: 0, scale: 0.5 }}
                    className="absolute inset-0 flex items-center justify-center bg-primary/10 rounded-[2px]"
                  >
                    <Check size={18} className="text-primary" strokeWidth={2.5} />
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          </div>
        );
      })}
    </>
  );
}

function CompletedTaskBlock({ task, top, height, showTimeLabels, laneIndex = 0, laneCount = 1 }: {
  task: Task; top: number; height: number; showTimeLabels: boolean; laneIndex?: number; laneCount?: number;
}) {
  const { setEditingTask, uncompleteTask } = useTaskStore();
  const clickTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [flash, setFlash] = useState(false);

  const handleClick = useCallback(() => {
    // Completed library-item blocks are synthesized (id prefix `lib:`) and
    // don't exist in the task store — route their actions to libraryStore.
    const isLibBlock = task.id.startsWith('lib:');
    const libId = isLibBlock ? task.id.slice(4) : '';
    if (clickTimerRef.current) {
      clearTimeout(clickTimerRef.current);
      clickTimerRef.current = null;
      setFlash(true);
      if (navigator.vibrate) navigator.vibrate(20);
      setTimeout(() => {
        if (isLibBlock) {
          useLibraryStore.getState().uncompleteItem(libId);
        } else {
          uncompleteTask(task.id);
        }
        setFlash(false);
      }, 400);
    } else {
      clickTimerRef.current = setTimeout(() => {
        clickTimerRef.current = null;
        if (isLibBlock) {
          useLibraryStore.getState().setEditingItemId(libId);
        } else {
          setEditingTask(task.id);
        }
      }, 250);
    }
  }, [task.id, setEditingTask, uncompleteTask]);

  return (
    <div
      data-task-block
      className={`absolute ${laneCount > 1 ? '' : 'right-1'} z-[18] pointer-events-auto cursor-pointer`}
      style={(() => {
        const leftBase = showTimeLabels ? '3.25rem' : '2px';
        const rightBase = '0.25rem';
        const laneGapPx = 3;
        const base: React.CSSProperties = { top, height, left: leftBase };
        if (laneCount > 1) {
          const laneWidthExpr = `((100% - ${leftBase} - ${rightBase}) / ${laneCount})`;
          base.left = `calc(${leftBase} + ${laneIndex} * ${laneWidthExpr})`;
          base.width = `calc(${laneWidthExpr} - ${laneGapPx}px)`;
          base.right = 'auto';
        }
        return base;
      })()}
      onClick={handleClick}
    >
      <div
        className="h-full rounded-[3px] border px-2 py-1 overflow-hidden relative"
        style={{
          backgroundColor: 'hsl(var(--background))',
          border: '1px solid hsl(var(--border) / 0.9)',
          boxShadow: 'inset 0 1px 2px hsl(var(--foreground) / 0.10), inset 0 2px 6px hsl(var(--foreground) / 0.08), inset 0 8px 14px -4px hsl(var(--foreground) / 0.06), inset 0 -1px 1px hsl(0 0% 100% / 0.7)',
        }}
      >
        <div className="flex items-center gap-1.5">
          <Check size={10} className="text-muted-foreground/70 shrink-0" />
          <span className="font-mono text-muted-foreground/80 line-through truncate" style={{ fontSize: 'var(--ui-task-meta)' }}>
            {task.title}
          </span>
        </div>
        {height > 28 && task.time && (
          <div className="font-mono text-muted-foreground/60 mt-0.5 line-through" style={{ fontSize: 'var(--ui-text-xs)' }}>
            {formatTime12h(task.time)} · {formatDuration(task.duration || 30)}
          </div>
        )}
        <AnimatePresence>
          {flash && (
            <motion.div
              initial={{ opacity: 0, scale: 0.5 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.5 }}
              className="absolute inset-0 flex items-center justify-center bg-primary/10 rounded-[3px]"
            >
              <XCircle size={16} className="text-primary" strokeWidth={2} />
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}

export function TimelineColumn({
  date,
  tasks: incomingTasks,
  nowMinutes,
  isToday,
  activeTaskIdOverride,
  showTimeLabels = true,
  hourHeight: hourHeightProp,
  startHour: startHourProp,
  endHour: endHourProp,
  visibleHours,
  onZoomToCluster,
  onZoomToSlot,
}: TimelineColumnProps) {
  // Older sync snapshots can contain the same ID twice. Both copies would
  // take the last lane assigned to that ID and leave the first lane blank.
  const tasks = useMemo(() => Array.from(new Map(incomingTasks.map(t => [t.id, t])).values()), [incomingTasks]);
  const HOUR_HEIGHT = hourHeightProp ?? DEFAULT_HOUR_HEIGHT;
  // Subscribe so the column re-renders when the day window changes.
  const storeDayStart = useTaskStore((s) => s.dayStartHour);
  const storeDayEnd = useTaskStore((s) => s.dayEndHour);
  if (startHourProp !== undefined && endHourProp !== undefined) {
    setEffectiveTimelineHours(startHourProp, endHourProp);
  } else {
    const drag = useScheduledDragStore.getState();
    const win = computeEffectiveTimelineWindow(storeDayStart, storeDayEnd, tasks,
      drag.active && drag.targetDate === date ? {
        minutes: drag.currentMinutes,
        duration: drag.duration,
        expandedStartHour: drag.expandedStartHour,
        expandedEndHour: drag.expandedEndHour,
      } : null);
    setEffectiveTimelineHours(win.startHour, win.endHour);
  }
  const { setEditingTask, reorderTask, moveTask, resizeTask, completeTask, canMoveTask, addTask, routinesEnabled, createEmptyGroup, createGroupFromTasks, bundleTaskIntoGroup, removeTaskFromGroup, reorderGroupChild } = useTaskStore();
  const allStoreTasks = useTaskStore((s) => s.tasks);
  const goals = useGoalsStore((s) => s.goals);
  const colRef = useRef<HTMLDivElement>(null);
  const [columnWidthPx, setColumnWidthPx] = useState<number | undefined>(undefined);
  const [dragOverTime, setDragOverTime] = useState<string | null>(null);
  const [dragOverDuration, setDragOverDuration] = useState<number>(30);
  const [dragValid, setDragValid] = useState(true);
  const [dragMsg, setDragMsg] = useState('');
  const [dragMsgTop, setDragMsgTop] = useState<number | null>(null);

  const didDragRef = useRef(false);
  const dragOffsetRef = useRef(0);

  const [resizing, setResizing] = useState<{
    id: string;
    edge: ResizeEdge;
    startY: number;
    origTime: string;
    origDuration: number;
  } | null>(null);

  const [resizePreview, setResizePreview] = useState<{
    edge: 'top' | 'bottom';
    edgeOffsetPx: number;
    time: string;
    duration: number;
  } | null>(null);
  const resizeCommitRef = useRef<{ time: string; duration: number } | null>(null);

  const [creating, setCreating] = useState<{
    startMin: number;
    currentMin: number;
  } | null>(null);
  const [newTaskInput, setNewTaskInput] = useState<{
    time: string;
    duration: number;
    top: number;
    height: number;
  } | null>(null);
  const [newTaskTitle, setNewTaskTitle] = useState('');
  const [newTaskCategory, setNewTaskCategory] = useState<string | undefined>();
  const [newTaskDueDate, setNewTaskDueDate] = useState<string | undefined>();
  // Refs mirror the latest category/dueDate/title so handleNewTaskSubmit can
  // read them synchronously even when invoked right after a setState (e.g. from
  // TagAutocomplete's Enter-to-select path) before React has committed.
  const newTaskTitleRef = useRef('');
  const newTaskCategoryRef = useRef<string | undefined>();
  const newTaskDueDateRef = useRef<string | undefined>();
  const newTaskRef = useRef<HTMLInputElement>(null);
  const proxyInputRef = useRef<HTMLInputElement>(null);
  const { hint: entryHint } = useEntryHint();
  const compactEntry = !!columnWidthPx && columnWidthPx < 120;

  // Hold-to-create-Group: 1.5s pointer hold on empty timeline opens a name prompt.
  const [groupPromptSlot, setGroupPromptSlot] = useState<{ time: string; duration: number } | null>(null);
  const [bundlePrompt, setBundlePrompt] = useState<{ taskIds: string[]; contextLabel: string; defaultName: string } | null>(null);
  const groupHoldTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const groupHoldStartRef = useRef<{ x: number; y: number; startMin: number } | null>(null);

  const cancelGroupHoldTimer = useCallback(() => {
    if (groupHoldTimerRef.current) {
      clearTimeout(groupHoldTimerRef.current);
      groupHoldTimerRef.current = null;
    }
    groupHoldStartRef.current = null;
  }, []);

  const libraryCategories = useLibraryStore((s) => s.categories);
  const {
    parsed: parsedNewTask,
    dismissSpan: dismissNewTaskSpan,
    resetIgnored: resetNewTaskIgnored,
    reparse: reparseNewTask,
  } = useNaturalTitleMeta(newTaskTitle, libraryCategories);

  // When the real input mounts, steal focus from the proxy input
  const autoZoomedInputRef = useRef(false);
  useEffect(() => {
    if (newTaskInput && newTaskRef.current) {
      newTaskRef.current.focus();
    }
    if (!newTaskInput) {
      resetNewTaskIgnored();
      autoZoomedInputRef.current = false;
    }
  }, [newTaskInput, resetNewTaskIgnored]);

  useEffect(() => {
    if (!newTaskInput || autoZoomedInputRef.current) return;
    const activeDuration = parsedNewTask.duration ?? newTaskInput.duration;
    if (activeDuration <= 15) {
      autoZoomedInputRef.current = true;
      onZoomToSlot?.(parsedNewTask.time ?? newTaskInput.time, activeDuration);
    }
  }, [newTaskInput, parsedNewTask.duration, parsedNewTask.time, onZoomToSlot]);

  // Keep refs in sync with state for synchronous reads inside handleNewTaskSubmit
  // (e.g. when TagAutocomplete fires submit immediately after setState).
  useEffect(() => { newTaskTitleRef.current = newTaskTitle; }, [newTaskTitle]);
  useEffect(() => { newTaskCategoryRef.current = newTaskCategory; }, [newTaskCategory]);
  useEffect(() => { newTaskDueDateRef.current = newTaskDueDate; }, [newTaskDueDate]);

  const resizingOverBudgetGoalIds = useMemo(() => {
    if (!resizing || !resizePreview) return [];
    const resizingTask = allStoreTasks.find((t) => t.id === resizing.id);
    return getOverBudgetGoalIdsForPlacement({
      tasks: allStoreTasks,
      goals,
      date,
      category: resizingTask?.category,
      duration: resizePreview.duration,
      excludeTaskId: resizing.id,
    });
  }, [resizing, resizePreview, allStoreTasks, goals, date]);

  const newTaskOverBudgetGoalIds = useMemo(() => {
    if (!newTaskInput) return [];
    const activeCat = newTaskCategory ?? parsedNewTask.category;
    const activeDur = parsedNewTask.duration ?? newTaskInput.duration;
    return getOverBudgetGoalIdsForPlacement({
      tasks: allStoreTasks,
      goals,
      date,
      category: activeCat,
      duration: activeDur,
    });
  }, [newTaskInput, newTaskCategory, parsedNewTask.category, parsedNewTask.duration, allStoreTasks, goals, date]);

  const ownedPreviewPulseRef = useRef(false);
  useEffect(() => {
    const activeIds =
      resizingOverBudgetGoalIds.length > 0
        ? resizingOverBudgetGoalIds
        : newTaskOverBudgetGoalIds;
    if (activeIds.length > 0) {
      ownedPreviewPulseRef.current = true;
      useBudgetPulseStore.getState().setPreviewPulse({
        weekStart: getWeekBounds(date).start,
        goalIds: activeIds,
        taskId: resizing?.id ?? null,
      });
    } else if (ownedPreviewPulseRef.current) {
      ownedPreviewPulseRef.current = false;
      useBudgetPulseStore.getState().setPreviewPulse(null);
    }
    return () => {
      if (ownedPreviewPulseRef.current) {
        ownedPreviewPulseRef.current = false;
        useBudgetPulseStore.getState().setPreviewPulse(null);
      }
    };
  }, [resizingOverBudgetGoalIds, newTaskOverBudgetGoalIds, date, resizing?.id]);

  const showCompletedTasks = useTimezoneStore((s) => s.showCompletedTasks);
  const timezone = useTimezoneStore((s) => s.timezone);
  const todayStr = getTodayInTz(timezone);
  const isPastDay = date < todayStr;

  const activeTasks = tasks.filter((t) => !t.completed && t.time);
  const completedTasks = showCompletedTasks ? tasks.filter((t) => t.completed && getTaskScheduleTime(t)) : [];
  // Keep original task times for editing and drag math. Only the displayed
  // rectangle is trimmed when a task continues into another pane.
  function taskRect(top: number, height: number) {
    if (!visibleHours) return { top, height };
    const start = Math.max(top, (visibleHours.from - START_HOUR) * HOUR_HEIGHT);
    const end = Math.min(top + height, (visibleHours.until - START_HOUR) * HOUR_HEIGHT);
    return { top: start, height: Math.max(0, end - start) };
  }
  const nowTop = ((nowMinutes - START_HOUR * 60) / 60) * HOUR_HEIGHT;
  const showNow = isToday && (!visibleHours || (nowMinutes >= visibleHours.from * 60 && nowMinutes < visibleHours.until * 60));

  // Count tasks in waiting room for past days (these are filtered out of `tasks` prop)
  const waitingRoomCount = isPastDay
    ? allStoreTasks.filter(t => t.inWaitingRoom && t.date === date && !t.archivedAt).length
    : 0;

  // Compute routine conflict IDs when routines are enabled
  const routineConflictIds = useMemo(() => {
    if (!routinesEnabled) return new Set<string>();
    return getRoutineConflicts(allStoreTasks, date);
  }, [allStoreTasks, date, routinesEnabled]);

  // Compute calendar conflict IDs — tasks overlapping timed Google Calendar events
  const allCalendarEvents = useCalendarStore((s) => s.events);
  const visibleCalendars = useCalendarStore((s) => s.calendars);
  const deletedCalendarEventIds = useCalendarStore((s) => s.deletedEventIds);
  const calendarConflictIds = useMemo(() => {
    const visibleIds = new Set(visibleCalendars.filter(c => c.visible).map(c => c.google_calendar_id));
    const converted = convertedCalendarEventKeys(allStoreTasks);
    const visibleEvents = allCalendarEvents.filter(e =>
      visibleIds.has(e.calendarId) && !deletedCalendarEventIds.includes(e.id) && !converted.has(calendarEventKey(e))
    );
    return getCalendarConflicts(allStoreTasks, visibleEvents, date);
  }, [allStoreTasks, allCalendarEvents, visibleCalendars, deletedCalendarEventIds, date]);

  const activeTaskId = activeTaskIdOverride !== undefined ? activeTaskIdOverride : isToday
    ? activeTasks.find((t) => {
        if (!t.time) return false;
        const start = timeToMinutes(t.time);
        const end = start + (t.duration || 30);
        return nowMinutes >= start && nowMinutes < end;
      })?.id || null
    : null;

  const getMinutesFromY = useCallback((clientY: number) => {
    if (!colRef.current) return 0;
    const rect = colRef.current.getBoundingClientRect();
    const y = clientY - rect.top;
    return START_HOUR * 60 + (y / HOUR_HEIGHT) * 60;
  }, [HOUR_HEIGHT]);

  useEffect(() => {
    const el = colRef.current;
    if (!el) return;

    const measure = () => {
      const rect = el.getBoundingClientRect();
      const leftInset = showTimeLabels ? 52 : 2;
      setColumnWidthPx(Math.max(rect.width - leftInset - 4, 0));
    };

    measure();

    const observer = new ResizeObserver(measure);
    observer.observe(el);

    return () => observer.disconnect();
  }, [showTimeLabels]);

  const handleDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    const mins = getMinutesFromY(e.clientY - dragOffsetRef.current);
    const snapped = snapTo15(mins);
    const taskDurationStr = e.dataTransfer.types.includes('taskduration') ? '30' : '30';
    const duration = parseInt(taskDurationStr, 10);
    const allTasks = useTaskStore.getState().tasks;
    const occupiedSlots = getOccupiedSlots(allTasks, date, undefined, routinesEnabled);
    const overlap = wouldOverlap(snapped, duration, occupiedSlots);
    setDragOverTime(minutesToTime(snapped));
    setDragValid(!overlap);
  }, [getMinutesFromY, date]);

  const handleDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    const taskId = e.dataTransfer.getData('taskId');
    const taskDuration = parseInt(e.dataTransfer.getData('taskDuration') || '30', 10);
    const libraryTaskId = e.dataTransfer.getData('libraryTaskId');
    const sourceDate = e.dataTransfer.getData('sourceDate');

    // ── Drop INTO a Group (Library + scheduled task path) ──
    const dropTargetEl = document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null;
    const groupEl = dropTargetEl?.closest('[data-group-block]') as HTMLElement | null;
    const dropGroupId = groupEl?.getAttribute('data-group-id') || null;

    if (dropGroupId && dropGroupId !== taskId) {
      const { addTaskToGroup } = useTaskStore.getState();
      if (libraryTaskId) {
        const dur = parseInt(e.dataTransfer.getData('libraryDuration') || '30', 10);
        scheduleLibraryItem(libraryTaskId, date, '09:00', dur, dropGroupId);
        setDragOverTime(null);
        return;
      }
      if (taskId) {
        const ok = addTaskToGroup(taskId, dropGroupId);
        if (!ok) {
          setDragMsg("Couldn't add to Group");
          setTimeout(() => setDragMsg(''), 2000);
        }
        setDragOverTime(null);
        return;
      }
    }

    const mins = getMinutesFromY(e.clientY - dragOffsetRef.current);
    const duration = libraryTaskId
      ? parseInt(e.dataTransfer.getData('libraryDuration') || '30', 10)
      : taskDuration;
    const snapped = Math.max(0, Math.min(24 * 60 - duration, snapTo15(mins)));

    // Collision check
    const allTasks = useTaskStore.getState().tasks;
    const excludeId = taskId || undefined;
    const occupiedSlots = getOccupiedSlots(allTasks, date, excludeId, routinesEnabled);
    const { startMin, blocked } = findValidPosition(
      snapped,
      duration,
      occupiedSlots,
      Math.min(START_HOUR * 60, snapped),
      Math.max(END_HOUR * 60, snapped + duration),
    );

    if (blocked) {
      setDragMsg('No space available');
      setDragValid(false);
      setTimeout(() => { setDragMsg(''); setDragValid(true); }, 2000);
      setDragOverTime(null);
      return;
    }

    const newTime = minutesToTime(startMin);

    if (libraryTaskId) {
      scheduleLibraryItem(libraryTaskId, date, newTime, duration);
      useDayWindowPromptStore.getState().notifyIfOutsideDayWindow(startMin, duration);
      setDragOverTime(null);
      return;
    }

    if (!taskId) { setDragOverTime(null); return; }

    if (sourceDate && sourceDate !== date) {
      const validation = canMoveTask(taskId, date, newTime);
      if (!validation.allowed) {
        const violation = 'reason' in validation ? validation.reason : 'Cannot move';
        const opened = requestPendingMove({ taskId, newDate: date, newTime, violation });
        if (!opened) {
          // Another prompt was already open — silently swallow this attempt.
        }
        setDragOverTime(null);
        return;
      }
      moveTask(taskId, date, newTime);
      useDayWindowPromptStore.getState().notifyIfOutsideDayWindow(startMin, duration);
    } else {
      reorderTask(taskId, newTime);
      useDayWindowPromptStore.getState().notifyIfOutsideDayWindow(startMin, duration);
    }
    setDragOverTime(null);
  }, [date, getMinutesFromY, canMoveTask, moveTask, reorderTask]);

  // Resize — completely silent, no dialogs.
  // LOCKED tasks are allowed to resize via the timing handles (duration only);
  // this never triggers the Reflection prompt because resizeTask bypasses it.
  const handleResizeStart = useCallback<ResizeStart>((e, task, edge) => {
    e.stopPropagation();
    if (useCarryStore.getState().carried || ('touches' in e ? e.touches.length !== 1 : e.button !== 0)) return;
    if (!('touches' in e)) e.preventDefault();
    didDragRef.current = true;
    const clientY = 'touches' in e ? e.touches[0].clientY : e.clientY;
    resizeCommitRef.current = null;
    setResizing({
      id: task.id,
      edge,
      startY: clientY,
      origTime: task.time || '09:00',
      origDuration: task.duration || 30,
    });
  }, []);

  useEffect(() => {
    if (!resizing) return;
    const handleMove = (clientY: number) => {
      const deltaY = clientY - resizing.startY;
      const deltaMinutes = (deltaY / HOUR_HEIGHT) * 60;

      // Get collision bounds. When resizing a Group container, its own children
      // should not block the resize. When resizing a child inside a Group, its
      // parent Group and siblings should not block the resize.
      const allTasks = useTaskStore.getState().tasks;
      const resizingTask = allTasks.find((t) => t.id === resizing.id);
      const isGroupChild = !!resizingTask?.groupId;
      const occupiedSlots = getOccupiedSlots(allTasks, date, resizing.id, routinesEnabled).filter((slot) => {
        if (resizingTask?.type === 'group') {
          const child = allTasks.find((t) => t.id === slot.id);
          return child?.groupId !== resizing.id;
        }
        if (resizingTask?.groupId) {
          if (slot.id === resizingTask.groupId) return false;
          const sibling = allTasks.find((t) => t.id === slot.id);
          return sibling?.groupId !== resizingTask.groupId;
        }
        return true;
      });
      const origStartMin = timeToMinutes(resizing.origTime);
      const origEndMin = origStartMin + resizing.origDuration;
      // Re-evaluate from the original press, so crossing back over it
      // switches ends without moving or shrinking the original block.
      const auto = resizing.edge === 'auto';
      const edge = resizing.edge === 'auto' ? (deltaY < 0 ? 'top' : 'bottom') : resizing.edge;
      const bounds = clampResize(resizing.id, edge, origStartMin, origEndMin, occupiedSlots, 0, 24 * 60);
      const stepSnap = isGroupChild ? (m: number) => Math.round(m / 5) * 5 : snapTo15;
      const minDur = isGroupChild ? 5 : 15;

      if (auto) {
        const upward = edge === 'top';
        const room = Math.max(0, upward ? origStartMin - bounds.minStart : bounds.maxEnd - origEndMin);
        const extension = Math.min(room, stepSnap(Math.abs(deltaMinutes)));
        const visual = Math.min(room, Math.abs(deltaMinutes));
        const time = upward ? minutesToTime(origStartMin - extension) : resizing.origTime;
        resizeCommitRef.current = { time, duration: resizing.origDuration + extension };
        setResizePreview({
          ...resizeCommitRef.current, edge,
          edgeOffsetPx: (visual - extension) * (upward ? -1 : 1) * HOUR_HEIGHT / 60,
        });
      } else if (edge === 'bottom') {
        const newDuration = stepSnap(resizing.origDuration + deltaMinutes);
        const clamped = Math.max(minDur, newDuration);
        // Clamp end to not exceed next task
        const newEnd = origStartMin + clamped;
        const clampedEnd = Math.min(newEnd, bounds.maxEnd);
        const finalDuration = Math.max(minDur, clampedEnd - origStartMin);
        resizeCommitRef.current = { time: resizing.origTime, duration: finalDuration };
        const visualEnd = Math.max(origStartMin + minDur, Math.min(bounds.maxEnd, origEndMin + deltaMinutes));
        setResizePreview({ ...resizeCommitRef.current, edge, edgeOffsetPx: (visualEnd - origStartMin - finalDuration) * HOUR_HEIGHT / 60 });
      } else {
        const origStart = timeToMinutes(resizing.origTime);
        const newStart = stepSnap(origStart + deltaMinutes);
        // Clamp start to not go past previous task
        const clampedStart = Math.max(newStart, bounds.minStart);
        const newDuration = resizing.origDuration + (origStart - clampedStart);
        if (newDuration >= minDur) {
          resizeCommitRef.current = { time: minutesToTime(clampedStart), duration: newDuration };
          const visualStart = Math.min(origEndMin - minDur, Math.max(bounds.minStart, origStart + deltaMinutes));
          setResizePreview({ ...resizeCommitRef.current, edge, edgeOffsetPx: (visualStart - clampedStart) * HOUR_HEIGHT / 60 });
        }
      }
    };
    const handleMouseMove = (e: MouseEvent) => handleMove(e.clientY);
    const handleTouchMove = (e: TouchEvent) => {
      if (e.touches.length !== 1) return handleCancel();
      e.preventDefault();
      handleMove(e.touches[0].clientY);
    };
    const handleCancel = () => {
      resizeCommitRef.current = null;
      handleUp();
    };
    const handleUp = () => {
      const commit = resizeCommitRef.current;
      resizeCommitRef.current = null;
      if (commit && (commit.time !== resizing.origTime || commit.duration !== resizing.origDuration)) {
        resizeTask(resizing.id, commit.time, commit.duration);
        useDayWindowPromptStore.getState().notifyIfOutsideDayWindow(timeToMinutes(commit.time), commit.duration);
      }
      setResizing(null);
      setResizePreview(null);
      setTimeout(() => { didDragRef.current = false; }, 50);
    };
    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleUp);
    window.addEventListener('touchmove', handleTouchMove, { passive: false });
    window.addEventListener('touchend', handleUp);
    window.addEventListener('touchcancel', handleCancel);
    window.addEventListener('blur', handleCancel);
    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleUp);
      window.removeEventListener('touchmove', handleTouchMove);
      window.removeEventListener('touchend', handleUp);
      window.removeEventListener('touchcancel', handleCancel);
      window.removeEventListener('blur', handleCancel);
    };
  }, [resizing, resizeTask, HOUR_HEIGHT, date, routinesEnabled]);

  // Drag-to-create: mouse handlers
  const handleCreateMouseDown = useCallback((e: React.MouseEvent) => {
    if ((e.target as HTMLElement).closest('[data-task-block]') || (e.target as HTMLElement).closest('[data-cluster-block]')) return;
    if (newTaskInput) return;
    if (useCarryStore.getState().carried) return;
    if (isInDropCooldown()) return;
    const mins = getMinutesFromY(e.clientY);
    const snapped = snapTo15(mins);
    setCreating({ startMin: snapped, currentMin: snapped });

    // Arm the hold-to-create-Group timer. If the user holds for 1.5s without
    // dragging more than 4px in any direction, we promote the gesture to a
    // "new Group" prompt instead of a normal task drag-create.
    cancelGroupHoldTimer();
    groupHoldStartRef.current = { x: e.clientX, y: e.clientY, startMin: snapped };
    groupHoldTimerRef.current = setTimeout(() => {
      const start = groupHoldStartRef.current;
      groupHoldTimerRef.current = null;
      if (!start) return;
      // Default Group span: 60 min, snapped to the slot the user pressed on.
      const time = minutesToTime(start.startMin);
      setCreating(null);
      setGroupPromptSlot({ time, duration: 60 });
      if (navigator.vibrate) navigator.vibrate(20);
    }, 1500);
  }, [getMinutesFromY, newTaskInput, cancelGroupHoldTimer]);

  // Drag-to-create: touch handlers
  // Strategy: require a 500ms hold before activating create mode.
  // If the finger moves >8px before the timer fires, it's a scroll — cancel.
  const createTouchRef = useRef<{ startMin: number; startY: number; startX: number; activated: boolean } | null>(null);
  const createTouchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Use native (non-passive) touch listeners for drag-to-create so we can
  // call preventDefault() once the hold activates and stop the page from scrolling.
  useEffect(() => {
    const el = colRef.current;
    if (!el) return;

    // We read these from refs so the listeners don't need to be re-attached on every state change.
    const getMinutes = getMinutesFromY;

    const onTouchStart = (e: TouchEvent) => {
      // Ignore multi-touch (pinch zoom)
      if (e.touches.length > 1) {
        if (createTouchTimer.current) clearTimeout(createTouchTimer.current);
        createTouchTimer.current = null;
        createTouchRef.current = null;
        setCreating(null);
        return;
      }
      const target = e.target as HTMLElement;
      if (target.closest('[data-task-block]') || target.closest('[data-cluster-block]') || target.closest('input') || target.closest('button')) return;
      if (useCarryStore.getState().carried) return;
      if (isInDropCooldown()) return;
      const touch = e.touches[0];
      // Offset touch point upward slightly — iOS reports contact below visual tap point
      const mins = getMinutes(touch.clientY - 8);
      const snapped = snapTo15(mins);
      createTouchRef.current = { startMin: snapped, startY: touch.clientY, startX: touch.clientX, activated: false };
      createTouchTimer.current = setTimeout(() => {
        if (createTouchRef.current) {
          createTouchRef.current.activated = true;
          setCreating({ startMin: createTouchRef.current.startMin, currentMin: createTouchRef.current.startMin });
        }
      }, 500);
    };

    const onTouchMove = (e: TouchEvent) => {
      // Cancel on multi-touch (pinch zoom)
      if (e.touches.length > 1) {
        if (createTouchTimer.current) clearTimeout(createTouchTimer.current);
        createTouchTimer.current = null;
        createTouchRef.current = null;
        setCreating(null);
        return;
      }
      if (!createTouchRef.current) return;
      const touch = e.touches[0];
      const dx = Math.abs(touch.clientX - createTouchRef.current.startX);
      const dy = Math.abs(touch.clientY - createTouchRef.current.startY);

      if (!createTouchRef.current.activated) {
        if (dx > 8 || dy > 8) {
          if (createTouchTimer.current) clearTimeout(createTouchTimer.current);
          createTouchTimer.current = null;
          createTouchRef.current = null;
          setCreating(null);
        }
        return; // allow native scroll
      }

      // Activated — horizontal swipe cancels
      if (dx > dy && dx > 15) {
        createTouchRef.current = null;
        setCreating(null);
        return;
      }

      // ** Block scrolling now that we're in create mode **
      e.preventDefault();
      const mins = getMinutes(touch.clientY);
      const snapped = snapTo15(mins);
      (createTouchRef.current as any).lastMin = snapped;
      setCreating({ startMin: createTouchRef.current.startMin, currentMin: snapped });
    };

    const onTouchEnd = () => {
      if (createTouchTimer.current) {
        clearTimeout(createTouchTimer.current);
        createTouchTimer.current = null;
      }
      if (!createTouchRef.current) return;
      if (createTouchRef.current.activated) {
        // We need the latest creating state — read from the DOM-schedule ref workaround:
        // Since we can't read React state here reliably, compute from the ref.
        const ref = createTouchRef.current;
        // The creating state was set in onTouchMove; the last currentMin came from there.
        // We'll use a small trick: store currentMin on the ref too.
        const startMin = Math.min(ref.startMin, (ref as any).lastMin ?? ref.startMin);
        const endMin = Math.max(ref.startMin, (ref as any).lastMin ?? ref.startMin);
        const duration = Math.max(15, endMin - startMin);
        const time = minutesToTime(startMin);
        const top = ((startMin - START_HOUR * 60) / 60) * HOUR_HEIGHT;
        const height = (duration / 60) * HOUR_HEIGHT;
        setCreating(null);
        setNewTaskTitle('');
        setNewTaskCategory(undefined);
        setNewTaskInput({ time, duration, top, height });
        // Focus proxy input synchronously within touchend to open iOS keyboard
        proxyInputRef.current?.focus();
      } else {
        setCreating(null);
      }
      createTouchRef.current = null;
    };

    // Attach with { passive: false } so preventDefault() works on touchmove
    el.addEventListener('touchstart', onTouchStart, { passive: true });
    el.addEventListener('touchmove', onTouchMove, { passive: false });
    el.addEventListener('touchend', onTouchEnd, { passive: true });

    return () => {
      el.removeEventListener('touchstart', onTouchStart);
      el.removeEventListener('touchmove', onTouchMove);
      el.removeEventListener('touchend', onTouchEnd);
    };
  }, [getMinutesFromY, HOUR_HEIGHT]);

  useEffect(() => {
    if (!creating) return;
    const handleMouseMove = (e: MouseEvent) => {
      const mins = getMinutesFromY(e.clientY);
      const snapped = snapTo15(mins);
      // Any meaningful movement cancels the hold-to-create-Group timer.
      const start = groupHoldStartRef.current;
      if (start) {
        const dx = Math.abs(e.clientX - start.x);
        const dy = Math.abs(e.clientY - start.y);
        if (dx > 4 || dy > 4) cancelGroupHoldTimer();
      }
      setCreating(prev => prev ? { ...prev, currentMin: snapped } : null);
    };
    const handleMouseUp = () => {
      cancelGroupHoldTimer();
      if (!creating) return;
      const startMin = Math.min(creating.startMin, creating.currentMin);
      const endMin = Math.max(creating.startMin, creating.currentMin);
      const duration = Math.max(15, endMin - startMin);
      const time = minutesToTime(startMin);
      const top = ((startMin - START_HOUR * 60) / 60) * HOUR_HEIGHT;
      const height = (duration / 60) * HOUR_HEIGHT;
      setCreating(null);
      setNewTaskTitle('');
      setNewTaskCategory(undefined);
      setNewTaskInput({ time, duration, top, height });
      proxyInputRef.current?.focus();
    };
    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };
  }, [creating, getMinutesFromY, HOUR_HEIGHT, cancelGroupHoldTimer]);

  const handleNewTaskSubmit = useCallback((selection?: { title?: string; category?: string; dueDate?: string }) => {
    // Read from refs so values set synchronously (e.g. by TagAutocomplete just
    // before invoking submit) are visible even if React hasn't re-rendered yet.
    const rawTitle = selection?.title ?? (newTaskTitleRef.current || newTaskTitle);
    const typed = reparseNewTask(rawTitle);
    const cleanTitle = typed.title;
    if (!newTaskInput || !cleanTitle) {
      setNewTaskInput(null);
      setNewTaskCategory(undefined);
      setNewTaskDueDate(undefined);
      resetNewTaskIgnored();
      return;
    }

    const category = selection?.category ?? newTaskCategoryRef.current ?? newTaskCategory ?? typed.category;
    const dueDate = selection?.dueDate ?? newTaskDueDateRef.current ?? newTaskDueDate ?? typed.dueDate;
    const duration = typed.duration ?? newTaskInput.duration;
    let time = typed.time ?? newTaskInput.time;

    // Collision check before creating
    const allTasks = useTaskStore.getState().tasks;
    const occupiedSlots = getOccupiedSlots(allTasks, date, undefined, routinesEnabled);
    const startMin = timeToMinutes(time);
    if (wouldOverlap(startMin, duration, occupiedSlots)) {
      const { startMin: validStart, blocked } = findValidPosition(startMin, duration, occupiedSlots);
      if (blocked) {
        setDragMsg('No space available');
        setTimeout(() => setDragMsg(''), 2000);
        setNewTaskInput(null);
        setNewTaskCategory(undefined);
        setNewTaskDueDate(undefined);
        resetNewTaskIgnored();
        return;
      }
      time = minutesToTime(validStart);
    }
    const id = addTask({
      ...taskTitleFields(cleanTitle),
      date,
      time,
      duration,
      priority: 0,
      type: 'one-time',
      category,
      dueDate,
    });
    showTimelineTask(id, 'create');
    void finishTaskCapture(id);
    incrementEntryCount();
    setNewTaskInput(null);
    setNewTaskTitle('');
    setNewTaskCategory(undefined);
    setNewTaskDueDate(undefined);
    resetNewTaskIgnored();
  }, [newTaskInput, newTaskTitle, newTaskCategory, newTaskDueDate, date, addTask, reparseNewTask, resetNewTaskIgnored, routinesEnabled]);

  const creatingPreview = creating ? (() => {
    const startMin = Math.min(creating.startMin, creating.currentMin);
    const endMin = Math.max(creating.startMin, creating.currentMin);
    const duration = Math.max(15, endMin - startMin);
    const top = ((startMin - START_HOUR * 60) / 60) * HOUR_HEIGHT;
    const height = (duration / 60) * HOUR_HEIGHT;
    return { top, height, time: minutesToTime(startMin), duration };
  })() : null;

  const timeLabelsWidth = showTimeLabels ? '3.25rem' : '0';

  const handleTaskClick = useCallback((taskId: string) => {
    if (didDragRef.current) return;
    // Don't open edit panel if in carry mode
    if (useCarryStore.getState().carried) return;
    // Completed library-item blocks aren't in the task store — open the
    // library edit modal instead.
    if (taskId.startsWith('lib:')) {
      useLibraryStore.getState().setEditingItemId(taskId.slice(4));
      return;
    }
    setEditingTask(taskId);
  }, [setEditingTask]);

  // --- Tap-to-drop for carry mode ---
  const carryTapRef = useRef<{ x: number; y: number } | null>(null);

  const handleCarryPointerDown = useCallback((e: React.PointerEvent) => {
    if (!useCarryStore.getState().carried) return;
    carryTapRef.current = { x: e.clientX, y: e.clientY };
  }, []);

  const handleCarryPointerUp = useCallback((e: React.PointerEvent) => {
    const carried = useCarryStore.getState().carried;
    if (!carried || !carryTapRef.current) {
      carryTapRef.current = null;
      return;
    }

    // Check it's a clean tap (not scroll)
    const dx = Math.abs(e.clientX - carryTapRef.current.x);
    const dy = Math.abs(e.clientY - carryTapRef.current.y);
    carryTapRef.current = null;

    if (dx > 10 || dy > 10) return; // finger moved too much
    if (isInScrollCooldown()) return; // just finished scrolling

    // Calculate target time from tap position
    const mins = getMinutesFromY(e.clientY);

    // Round carried duration to nearest 15-min (≥15) so dropped tasks always
    // land on a clean grid increment, regardless of where they came from.
    const dropDuration = roundCarriedDuration(carried.duration);
    const snapped = Math.max(0, Math.min(24 * 60 - dropDuration, snapTo15(mins)));

    // Collision check for carry drop
    const allTasks = useTaskStore.getState().tasks;
    const excludeId = carried.fromLibrary ? undefined : carried.taskId;
    const occupiedSlots = getOccupiedSlots(allTasks, date, excludeId, routinesEnabled);
    const { startMin, blocked } = findValidPosition(
      snapped,
      dropDuration,
      occupiedSlots,
      Math.min(START_HOUR * 60, snapped),
      Math.max(END_HOUR * 60, snapped + dropDuration),
    );

    if (blocked) {
      setDragMsg('No space available');
      setTimeout(() => setDragMsg(''), 2000);
      return;
    }

    const newTime = minutesToTime(startMin);

    // Perform the drop
    const dropped = useCarryStore.getState().drop();
    if (!dropped) return;
    if (isPractice(dropped.taskId)) {
      if (date === dropped.fromDate) useTutorialStore.getState().move(dropped.taskId, dropped.fromTime, newTime);
      return;
    }

    if (dropped.fromLibrary && dropped.libraryItemId) {
      if (!scheduleLibraryItem(dropped.libraryItemId, date, newTime, dropDuration)) return;
      useDayWindowPromptStore.getState().notifyIfOutsideDayWindow(startMin, dropDuration);
    } else if (dropped.fromWaitingRoom) {
      const task = allTasks.find(task => task.id === dropped.taskId);
      if (!task || !isLimboTask(task)) return;
      const { updateTask } = useTaskStore.getState();
      updateTask(dropped.taskId, {
        inWaitingRoom: false,
        date,
        time: newTime,
        duration: dropDuration,
      });
      useDayWindowPromptStore.getState().notifyIfOutsideDayWindow(startMin, dropDuration);
    } else {
      // Regular scheduled task (incl. tasks picked up from a Group)
      if (dropped.fromDate !== date) {
        const validation = canMoveTask(dropped.taskId, date, newTime);
        if (!validation.allowed) {
          const violation = 'reason' in validation ? validation.reason : 'Cannot move';
          requestPendingMove({ taskId: dropped.taskId, newDate: date, newTime, newDuration: dropDuration, violation });
          return;
        }
        moveTask(dropped.taskId, date, newTime, dropDuration);
        useDayWindowPromptStore.getState().notifyIfOutsideDayWindow(startMin, dropDuration);
      } else {
        reorderTask(dropped.taskId, newTime, dropDuration);
        useDayWindowPromptStore.getState().notifyIfOutsideDayWindow(startMin, dropDuration);
      }
    }
  }, [date, getMinutesFromY, canMoveTask, moveTask, reorderTask]);

  // Touch drop handler — listens for touchend globally when a touch drag is active
  useEffect(() => {
    const handleGlobalTouchEnd = (e: TouchEvent) => {
      const { dragging } = useTouchDragStore.getState();
      if (!dragging || !colRef.current) return;

      const touch = e.changedTouches[0];
      const rect = colRef.current.getBoundingClientRect();

      // Check if the finger ended over the visible portion of this column.
      if (
        isInsideTimelineViewport(colRef.current, touch.clientX, touch.clientY) &&
        touch.clientX >= rect.left &&
        touch.clientX <= rect.right &&
        touch.clientY >= rect.top &&
        touch.clientY <= rect.bottom
      ) {
        // ── Drop INTO a Group? ──
        const dropEl = document.elementFromPoint(touch.clientX, touch.clientY) as HTMLElement | null;
        const groupEl = dropEl?.closest('[data-group-block]') as HTMLElement | null;
        const dropGroupId = groupEl?.getAttribute('data-group-id') || null;

        if (dropGroupId && (dragging.type !== 'task' || dropGroupId !== dragging.id)) {
          const { addTaskToGroup } = useTaskStore.getState();
          if (dragging.type === 'library') {
            scheduleLibraryItem(dragging.id, date, '09:00', dragging.duration, dropGroupId);
          } else if (dragging.type === 'waitingRoom') {
            const { updateTask } = useTaskStore.getState();
            updateTask(dragging.id, { inWaitingRoom: false, date, time: '09:00' } as any);
            const ok = addTaskToGroup(dragging.id, dropGroupId);
            if (!ok) {
              setDragMsg("Couldn't add to Group");
              setTimeout(() => setDragMsg(''), 2000);
            }
          } else if (dragging.type === 'task') {
            const ok = addTaskToGroup(dragging.id, dropGroupId);
            if (!ok) {
              setDragMsg("Couldn't add to Group");
              setTimeout(() => setDragMsg(''), 2000);
            }
          }
          useTouchDragStore.getState().endDrag();
          return;
        }

        // Use dragOffset to place task at its top edge, not finger position
        const y = touch.clientY - rect.top - dragOffsetRef.current;
        const mins = START_HOUR * 60 + (y / HOUR_HEIGHT) * 60;
        const duration = dragging.duration || 30;
        const snapped = Math.max(0, Math.min(24 * 60 - duration, snapTo15(mins)));

        // Collision check for touch drop
        const allTasks = useTaskStore.getState().tasks;
        const excludeId = dragging.type === 'task' ? dragging.id : undefined;
        const occupiedSlots = getOccupiedSlots(allTasks, date, excludeId, routinesEnabled);
        const { startMin, blocked } = findValidPosition(
          snapped,
          duration,
          occupiedSlots,
          Math.min(START_HOUR * 60, snapped),
          Math.max(END_HOUR * 60, snapped + duration),
        );

        if (blocked) {
          setDragMsg('No space available');
          setDragValid(false);
          setTimeout(() => { setDragMsg(''); setDragValid(true); }, 2000);
          useTouchDragStore.getState().endDrag();
          return;
        }

        const newTime = minutesToTime(startMin);

        if (dragging.type === 'library') {
          scheduleLibraryItem(dragging.id, date, newTime, duration);
          useDayWindowPromptStore.getState().notifyIfOutsideDayWindow(startMin, duration);
        } else if (dragging.type === 'waitingRoom') {
          const { updateTask } = useTaskStore.getState();
          updateTask(dragging.id, {
            inWaitingRoom: false,
            date,
            time: newTime,
          } as any);
          useDayWindowPromptStore.getState().notifyIfOutsideDayWindow(startMin, duration);
        } else if (dragging.type === 'task') {
          if (dragging.sourceDate && dragging.sourceDate !== date) {
            const validation = canMoveTask(dragging.id, date, newTime);
            if (!validation.allowed) {
              const violation = 'reason' in validation ? validation.reason : 'Cannot move';
              requestPendingMove({ taskId: dragging.id, newDate: date, newTime, violation });
            } else {
              moveTask(dragging.id, date, newTime);
              useDayWindowPromptStore.getState().notifyIfOutsideDayWindow(startMin, duration);
            }
          } else {
            reorderTask(dragging.id, newTime);
            useDayWindowPromptStore.getState().notifyIfOutsideDayWindow(startMin, duration);
          }
        }

        useTouchDragStore.getState().endDrag();
      }
    };

    window.addEventListener('touchend', handleGlobalTouchEnd);
    return () => window.removeEventListener('touchend', handleGlobalTouchEnd);
  }, [date, HOUR_HEIGHT, canMoveTask, moveTask, reorderTask]);

  // Track touch drag ghost position over this column for live drop preview
  const touchDragging = useTouchDragStore((s) => s.dragging);
  const touchGhostPos = useTouchDragStore((s) => s.ghostPos);

  const touchDropPreview = (() => {
    if (!touchDragging || !touchGhostPos || !colRef.current) return null;
    if (!isInsideTimelineViewport(colRef.current, touchGhostPos.x, touchGhostPos.y)) return null;
    const rect = colRef.current.getBoundingClientRect();
    if (touchGhostPos.x < rect.left || touchGhostPos.x > rect.right) return null;
    const y = touchGhostPos.y - rect.top - dragOffsetRef.current;
    const mins = START_HOUR * 60 + (y / HOUR_HEIGHT) * 60;
    const snapped = snapTo15(mins);
    const duration = touchDragging.duration || 30;
    const top = ((snapped - START_HOUR * 60) / 60) * HOUR_HEIGHT;
    const height = Math.max((duration / 60) * HOUR_HEIGHT, 22);
    const draggingCat = touchDragging.type === 'library'
      ? useLibraryStore.getState().items.find((i) => i.id === touchDragging.id)?.category
      : useTaskStore.getState().tasks.find((t) => t.id === touchDragging.id)?.category;
    const overBudgetGoalIds = getOverBudgetGoalIdsForPlacement({
      tasks: allStoreTasks,
      goals,
      date,
      category: draggingCat,
      duration,
      excludeTaskId: touchDragging.type === 'task' ? touchDragging.id : undefined,
    });
    return { top, height, time: minutesToTime(snapped), duration, overBudgetGoalIds };
  })();

  // ─── Library drag preview ─────────────────────────────────
  // When the user click-and-drags a Library item over this timeline column,
  // render a styled task-block-shaped preview at the snapped slot so they can
  // see exactly where the task will land before releasing.
  const libDragActive = useLibraryDragStore((s) => s.active);
  const libDragItem = useLibraryDragStore((s) => s.item);
  const libDragX = useLibraryDragStore((s) => s.x);
  const libDragY = useLibraryDragStore((s) => s.y);

  const libraryDropPreview = (() => {
    if (!libDragActive || !libDragItem || !colRef.current) return null;
    if (!isInsideTimelineViewport(colRef.current, libDragX, libDragY)) return null;
    const rect = colRef.current.getBoundingClientRect();
    if (libDragX < rect.left || libDragX > rect.right) return null;
    if (libDragY < rect.top || libDragY > rect.bottom) return null;
    const y = libDragY - rect.top;
    const mins = START_HOUR * 60 + (y / HOUR_HEIGHT) * 60;
    const duration = Math.max(15, libDragItem.duration || 30);
    // Anchor the block's START at the pointer (matches the actual drop logic,
    // which uses snapTo15(mins) as the start time).
    const snapped = Math.max(0, Math.min(24 * 60 - duration, snapTo15(mins)));
    const top = ((snapped - START_HOUR * 60) / 60) * HOUR_HEIGHT;
    const height = Math.max((duration / 60) * HOUR_HEIGHT, 22);
    // Collision check
    const occupied = getOccupiedSlots(useTaskStore.getState().tasks, date);
    const { blocked } = findValidPosition(
      snapped,
      duration,
      occupied,
      Math.min(START_HOUR * 60, snapped),
      Math.max(END_HOUR * 60, snapped + duration),
    );
    const overBudget = !blocked && getOverBudgetGoalIdsForPlacement({
      tasks: allStoreTasks,
      goals,
      date,
      category: libDragItem.category,
      duration,
    }).length > 0;
    return {
      top,
      height,
      time: minutesToTime(snapped),
      duration,
      title: libDragItem.title,
      blocked,
      overBudget,
      Icon: getIconByName(libDragItem.icon) || null,
    };
  })();

  // Scheduled drag: handle drop when pointer is released
  const scheduledDragActive = useScheduledDragStore((s) => s.active);
  const scheduledDragTaskId = useScheduledDragStore((s) => s.taskId);
  const scheduledDragMinutes = useScheduledDragStore((s) => s.currentMinutes);
  const scheduledDragDuration = useScheduledDragStore((s) => s.duration);
  const scheduledDragTargetDate = useScheduledDragStore((s) => s.targetDate);
  const scheduledDragUnlinkMode = useScheduledDragStore((s) => s.unlinkMode);
  const scheduledDragIsLinked = useScheduledDragStore((s) => s.isLinkedTask);
  const scheduledDragBlocked = useScheduledDragStore((s) => s.blocked);
  const scheduledDragCopyMode = useScheduledDragStore((s) => s.copyMode);
  const scheduledDragRelinkMode = useScheduledDragStore((s) => s.relinkMode);
  const scheduledDragRelinkTargetId = useScheduledDragStore((s) => s.relinkTargetId);
  const scheduledDragBundleTargetId = useScheduledDragStore((s) => s.bundleTargetId);
  const scheduledDragDropGroupId = useScheduledDragStore((s) => s.dropTargetGroupId);

  // Scheduled drag: single global drop handler — only the column matching targetDate processes it
  useEffect(() => {
    if (!scheduledDragActive) return;
    const handleUp = (e: PointerEvent) => {
      const state = useScheduledDragStore.getState();
      if (!state.active || state.currentMinutes === null || !state.taskId) {
        return; // let another column or cancel handle it
      }

      if (colRef.current && !isInsideTimelineViewport(colRef.current, e.clientX, e.clientY)) {
        // Split Day has two columns on the same date. A release in the
        // other visible pane belongs to that pane, not to this listener.
        if (visibleHours && Array.from(document.querySelectorAll<HTMLElement>('[data-timeline-pane] [data-timeline-column]'))
          .some(col => col !== colRef.current && isInsideTimelineViewport(col, e.clientX, e.clientY))) return;
        useScheduledDragStore.getState().cancel();
        return;
      }

      if (isPractice(state.taskId)) {
        if (state.targetDate !== date) return;
        useScheduledDragStore.getState().endDrag();
        if (!state.blocked && !state.bundleTargetId && !state.dropTargetGroupId) {
          useTutorialStore.getState().move(state.taskId, state.originalTime, minutesToTime(state.currentMinutes));
        }
        return;
      }

      // ── Drop INTO a Group ────────────────────────────────────────────────
      // If the pointer is currently over a Group block, add the dragged task
      // to that Group instead of repositioning it on the timeline.
      if (state.dropTargetGroupId && state.dropTargetGroupId !== state.taskId) {
        const groupId = state.dropTargetGroupId;
        // Only one column should handle this — the one whose date matches the group's date.
        const group = useTaskStore.getState().tasks.find((t) => t.id === groupId);
        if (!group || group.date !== date) return;
        const ok = useTaskStore.getState().bundleTaskIntoGroup(state.taskId, groupId);
        if (!ok && state.currentMinutes !== null) {
          setDragMsgTop(((state.currentMinutes - START_HOUR * 60) / 60) * HOUR_HEIGHT);
          setDragMsg("Couldn't add to Group");
          setTimeout(() => { setDragMsg(''); setDragMsgTop(null); }, 2000);
        }
        useScheduledDragStore.getState().endDrag();
        return;
      }

      // Only the column that matches targetDate should process the drop
      if (state.targetDate !== date) return;

      // ── Bundle two loose tasks into a named Group ──────────────────────
      if (state.bundleTargetId && state.bundleTargetId !== state.taskId) {
        const allTasks = useTaskStore.getState().tasks;
        const dragged = allTasks.find((t) => t.id === state.taskId);
        const target = allTasks.find((t) => t.id === state.bundleTargetId);
        useScheduledDragStore.getState().endDrag();
        if (dragged && target) {
          setBundlePrompt({
            taskIds: [target.id, dragged.id],
            contextLabel: `Group "${target.title}" + "${dragged.title}"`,
            defaultName: suggestGroupTitle({
              tasks: [target, dragged],
              categories: libraryCategories,
              time: target.time ?? dragged.time,
            }),
          });
        }
        return;
      }

      // ── Completed library-item block (id prefix `lib:`) ─────────────────
      // These are synthesized in DayView from library items completed as
      // one-off events. They don't live in the task store, so `reorderTask`
      // can't move them — rewrite the library item's `completedAt` directly.
      if (state.taskId.startsWith('lib:')) {
        if (state.currentMinutes === null) {
          useScheduledDragStore.getState().cancel();
          return;
        }
        const libId = state.taskId.slice(4);
        const newTime = minutesToTime(state.currentMinutes);
        const [h, m] = newTime.split(':').map(Number);
        const [y, mo, d] = (state.targetDate || date).split('-').map(Number);
        const iso = new Date(y, (mo || 1) - 1, d || 1, h || 0, m || 0, 0, 0).toISOString();
        useLibraryStore.getState().setItemCompletedAt(libId, iso);
        useScheduledDragStore.getState().endDrag();
        return;
      }

      // Block drop if collision detected
      if (state.blocked) {
        // Distinguish constraint violation (priority) from physical collision.
        if (state.sourceDate && state.sourceDate !== state.targetDate) {
          const validation = canMoveTask(state.taskId, state.targetDate, state.currentMinutes !== null ? minutesToTime(state.currentMinutes) : undefined);
          if (!validation.allowed && state.currentMinutes !== null) {
            const violation = 'reason' in validation ? validation.reason : 'Cannot move';
            const newTime = minutesToTime(state.currentMinutes);
            requestPendingMove({ taskId: state.taskId, newDate: state.targetDate, newTime, violation });
            useScheduledDragStore.getState().endDrag();
            return;
          }
        }
        if (state.currentMinutes !== null) {
          setDragMsgTop(((state.currentMinutes - START_HOUR * 60) / 60) * HOUR_HEIGHT);
        }
        setDragMsg('No space available');
        setTimeout(() => { setDragMsg(''); setDragMsgTop(null); }, 2000);
        useScheduledDragStore.getState().cancel();
        return;
      }

      const newTime = minutesToTime(state.currentMinutes);

      // Copy mode: duplicate the task at the new position instead of moving
      if (state.copyMode) {
        const sourceTask = useTaskStore.getState().tasks.find(t => t.id === state.taskId);
        if (sourceTask) {
          addTask({
            title: sourceTask.title,
            date: state.targetDate || sourceTask.date,
            time: newTime,
            duration: sourceTask.duration || 30,
            priority: sourceTask.priority as any,
            type: sourceTask.type,
            category: sourceTask.category,
            description: sourceTask.description,
            subtasks: sourceTask.subtasks,
            recurrence: sourceTask.recurrence,
            isRoutine: sourceTask.isRoutine,
            dueDate: sourceTask.dueDate,
          });
          useDayWindowPromptStore.getState().notifyIfOutsideDayWindow(state.currentMinutes, sourceTask.duration || 30);
        }
        useScheduledDragStore.getState().endDrag();
        return;
      }

      // If unlink mode is active, detach this single occurrence before moving
      if (state.unlinkMode) {
        const { updateTask, tasks: allTasks } = useTaskStore.getState();
        // Record the vacated slot on the parent's recurrence exceptions so the
        // pattern doesn't regenerate a duplicate at the original date/time.
        const src = allTasks.find((t) => t.id === state.taskId);
        if (src) {
          const parentId = src.recurrenceParentId;
          const seriesId = src.seriesId;
          const vacatedDate = src.originalDate || src.date;
          const parent = allTasks.find((t) =>
            !!t.recurrence &&
            !t.isRecurrenceInstance &&
            (t.id === parentId || (seriesId && (t.seriesId === seriesId || t.id === seriesId)))
          );
          if (parent && vacatedDate) {
            const prev = new Set(parent.recurrenceExceptions || []);
            prev.add(vacatedDate);
            updateTask(parent.id, { recurrenceExceptions: Array.from(prev).sort() });
          }
        }
        updateTask(state.taskId, {
          linked: false,
          linkedGroupId: undefined,
          detachedFromSeries: true,
          recurrence: undefined,
          type: 'one-time',
          isRecurrenceInstance: false,
          recurrenceParentId: undefined,
          seriesId: undefined,
          isRoutine: false,
          originalDate: undefined,
        });
      }

      // Relink mode: adopt target's series/group, keep original position
      if (state.relinkMode && state.relinkTargetId) {
        const targetTask = useTaskStore.getState().tasks.find(t => t.id === state.relinkTargetId);
        const { updateTask } = useTaskStore.getState();
        if (targetTask) {
          const groupId = targetTask.linkedGroupId || targetTask.seriesId || targetTask.id;
          const sId = targetTask.seriesId || targetTask.id;
          updateTask(state.taskId, {
            linked: true,
            linkedGroupId: groupId,
            seriesId: sId,
            detachedFromSeries: false,
            recurrence: targetTask.recurrence,
            type: targetTask.type || 'recurring',
            recurrenceParentId: targetTask.recurrenceParentId || targetTask.id,
            isRecurrenceInstance: true,
            isRoutine: targetTask.isRoutine || false,
          });
          // Also ensure target is linked with same group
          if (!targetTask.linkedGroupId) {
            updateTask(targetTask.id, {
              linked: true,
              linkedGroupId: groupId,
            });
          }
        }
        useScheduledDragStore.getState().endDrag();
        return;
      }

      const draggedTask = useTaskStore.getState().tasks.find((t) => t.id === state.taskId);
      const effectiveDuration = draggedTask?.duration || state.duration || 30;
      if (draggedTask?.groupId && state.reorderGroupOrder !== null) {
        reorderGroupChild(state.taskId, state.reorderGroupOrder);
      } else if (draggedTask?.groupId) {
        removeTaskFromGroup(state.taskId, state.targetDate || date, newTime);
        useDayWindowPromptStore.getState().notifyIfOutsideDayWindow(state.currentMinutes, effectiveDuration);
      } else if (state.sourceDate && state.sourceDate !== state.targetDate) {
        const validation = canMoveTask(state.taskId, state.targetDate, state.currentMinutes !== null ? minutesToTime(state.currentMinutes) : undefined);
        if (!validation.allowed) {
          const violation = 'reason' in validation ? validation.reason : 'Cannot move';
          requestPendingMove({ taskId: state.taskId, newDate: state.targetDate, newTime, violation });
          useScheduledDragStore.getState().endDrag();
          return;
        }
        moveTask(state.taskId, state.targetDate, newTime);
        useDayWindowPromptStore.getState().notifyIfOutsideDayWindow(state.currentMinutes, effectiveDuration);
      } else {
        reorderTask(state.taskId, newTime);
        useDayWindowPromptStore.getState().notifyIfOutsideDayWindow(state.currentMinutes, effectiveDuration);
      }
      useScheduledDragStore.getState().endDrag();
    };
    window.addEventListener('pointerup', handleUp);
    return () => window.removeEventListener('pointerup', handleUp);
  }, [scheduledDragActive, date, canMoveTask, moveTask, reorderTask]);

  return (
    <div
      ref={colRef}
      data-timeline-column
      data-column-date={date}
      className="relative select-none"
      style={{ height: HOURS.length * HOUR_HEIGHT, WebkitUserSelect: 'none', WebkitTouchCallout: 'none' } as React.CSSProperties}
      onDragOver={handleDragOver}
      onDragLeave={() => setDragOverTime(null)}
      onDrop={handleDrop}
      onMouseDown={handleCreateMouseDown}
      onPointerDown={handleCarryPointerDown}
      onPointerUp={handleCarryPointerUp}
      /* touch create handlers are native — see useEffect above */
    >
      {/* Hour grid lines + labels */}
      {HOURS.map((hour, i) => visibleHours && (hour < visibleHours.from || hour >= visibleHours.until) ? null : (
        <div
          key={hour}
          data-hour={visibleHours ? hour : undefined}
          className="absolute left-0 right-0 flex items-start"
          style={{ top: i * HOUR_HEIGHT }}
        >
          {showTimeLabels && (
            <div className="w-[3.25rem] shrink-0 font-mono text-muted-foreground/70 font-medium text-right pr-2 select-none" style={{ fontSize: 'var(--ui-text-base)', marginTop: i === 0 ? 0 : '-0.5rem' }}>
              {formatHour12h(hour)}
            </div>
          )}
          <div className="paper-hourline flex-1 border-t border-border/50" />
        </div>
      ))}

      {/* 30-min: grid line + gutter marker — fade in 36–56px */}
      {HOUR_HEIGHT >= 36 && HOURS.map((hour, i) => {
        const t = Math.min(1, (HOUR_HEIGHT - 36) / 20);
        const lineOpacity = t * 0.25;
        const markerOpacity = t * 0.4;
        const topPos = i * HOUR_HEIGHT + HOUR_HEIGHT / 2;
        return (
          <Fragment key={`h30-${hour}`}>
            {/* Full-width grid line */}
            <div
              className="paper-subline absolute right-0 border-t border-border"
              style={{ top: topPos, left: timeLabelsWidth, opacity: lineOpacity, transition: 'opacity 0.15s ease' }}
            />
            {/* Gutter marker — right-aligned to time label column */}
            {showTimeLabels && (
              <div
                className="paper-subline absolute border-t border-muted-foreground/70"
                style={{ top: topPos, left: 'calc(3.25rem - 16px)', width: 12, opacity: markerOpacity, transition: 'opacity 0.15s ease' }}
              />
            )}
          </Fragment>
        );
      })}

      {/* 15-min: grid lines + gutter markers — fade in 64–96px */}
      {HOUR_HEIGHT >= 64 && HOURS.map((hour, i) => {
        const t = Math.min(1, (HOUR_HEIGHT - 64) / 32);
        const lineOpacity = t * 0.15;
        const markerOpacity = t * 0.3;
        return (
          <Fragment key={`q-${hour}`}>
            {[1, 3].map((q) => {
              const topPos = i * HOUR_HEIGHT + (HOUR_HEIGHT * q) / 4;
              return (
                <Fragment key={q}>
                  {/* Full-width grid line */}
                  <div
                    className="paper-subline absolute right-0 border-t border-border"
                    style={{ top: topPos, left: timeLabelsWidth, opacity: lineOpacity, transition: 'opacity 0.15s ease' }}
                  />
                  {/* Gutter marker */}
                  {showTimeLabels && (
                    <div
                      className="paper-subline absolute border-t border-muted-foreground/70"
                      style={{ top: topPos, left: 'calc(3.25rem - 12px)', width: 8, opacity: markerOpacity, transition: 'opacity 0.15s ease' }}
                    />
                  )}
                </Fragment>
              );
            })}
          </Fragment>
        );
      })}

      {/* Now line */}
      {showNow && nowTop > 0 && nowTop < HOURS.length * HOUR_HEIGHT && (
        <div
          className="paper-now absolute right-0 z-30 pointer-events-none"
          style={{ top: nowTop, left: timeLabelsWidth }}
        >
          <div className="h-[1.5px] bg-primary" />
          <div className="absolute -left-[3px] -top-[2.5px] w-[6px] h-[6px] rounded-full bg-primary" />
        </div>
      )}

      {/* Drop target indicator — shows a preview block */}
      {dragOverTime && (
        <div
          data-timeline-preview
          className="absolute right-1 z-20 pointer-events-none"
          style={{
            top: ((timeToMinutes(dragOverTime) - START_HOUR * 60) / 60) * HOUR_HEIGHT,
            height: Math.max((dragOverDuration / 60) * HOUR_HEIGHT, 22),
            left: showTimeLabels ? '3.25rem' : '2px',
          }}
        >
          <div
            data-blocked={!dragValid || undefined}
            className={`paper-create-preview paper-drop-slot h-full rounded-[2px] border border-solid ${dragValid ? 'border-primary/40 bg-primary/[0.06]' : 'border-destructive/40 bg-destructive/[0.04]'}`}
          >
            <div className="py-1" style={{ paddingLeft: 'var(--ui-space-md)', paddingRight: 'var(--ui-space-md)' }}>
              <span className={`paper-create-meta text-[10px] font-mono tracking-wider ${dragValid ? 'text-primary/50' : 'text-destructive/60'}`}>
                {formatTime12h(dragOverTime)} · {formatDuration(dragOverDuration)}
              </span>
            </div>
          </div>
        </div>
      )}

      {/* Touch drag drop preview */}
      {touchDropPreview && (
        <div
          data-timeline-preview
          className="absolute right-1 z-20 pointer-events-none"
          style={{
            top: touchDropPreview.top,
            height: touchDropPreview.height,
            left: showTimeLabels ? '3.25rem' : '2px',
          }}
        >
          <div
            data-budget-block-pulse={touchDropPreview.overBudgetGoalIds.length > 0 ? 'active' : undefined}
            className="paper-create-preview paper-drop-slot h-full rounded-[2px] border border-solid border-primary/40 bg-primary/[0.06]"
          >
            <div className="py-1" style={{ paddingLeft: 'var(--ui-space-md)', paddingRight: 'var(--ui-space-md)' }}>
              <span className="paper-create-meta text-[10px] font-mono text-primary/50">
                {formatTime12h(touchDropPreview.time)} · {formatDuration(touchDropPreview.duration)}
              </span>
            </div>
          </div>
        </div>
      )}

      {/* Library click-and-drag drop preview — styled like a real task block */}
      {libraryDropPreview && (
        <div
          data-timeline-preview
          className="absolute right-1 z-30 pointer-events-none"
          style={{
            top: libraryDropPreview.top,
            height: libraryDropPreview.height,
            left: showTimeLabels ? '3.25rem' : '2px',
          }}
        >
          <div
            data-blocked={libraryDropPreview.blocked || undefined}
            data-budget-block-pulse={libraryDropPreview.overBudget ? 'active' : undefined}
            className={`paper-drop-preview h-full rounded-[3px] border border-solid flex items-start gap-1.5 py-1 backdrop-blur-sm ${
              libraryDropPreview.blocked
                ? 'border-destructive/60 bg-destructive/[0.08]'
                : 'border-primary/70 bg-primary/[0.12]'
            }`}
            style={{ paddingLeft: 'var(--ui-space-md)', paddingRight: 'var(--ui-space-md)' }}
          >
            {libraryDropPreview.Icon && (
              <libraryDropPreview.Icon
                size={12}
                className={libraryDropPreview.blocked ? 'mt-1 text-destructive/70 shrink-0' : 'mt-1 text-muted-foreground shrink-0'}
              />
            )}
            <div className="flex-1 min-w-0">
              <div
                className={`paper-create-title text-[11px] font-mono font-medium truncate leading-tight ${
                  libraryDropPreview.blocked ? 'text-destructive/80' : 'text-primary'
                }`}
              >
                {libraryDropPreview.title}
              </div>
              <div
                className={`paper-create-meta text-[9px] font-mono tracking-wider truncate mt-0.5 ${
                  libraryDropPreview.blocked ? 'text-destructive/60' : 'text-primary/60'
                }`}
              >
                {formatTime12h(libraryDropPreview.time)} · {formatDuration(libraryDropPreview.duration)}
              </div>
            </div>
          </div>
        </div>
      )}

      {dragMsg && (
        <div
          className="absolute left-1/2 -translate-x-1/2 z-40 px-3 py-1.5 rounded-sm bg-card border border-destructive/20 shadow-sm flex items-center gap-2"
          style={{ top: dragMsgTop != null ? Math.max(0, dragMsgTop - 20) : 12 }}
        >
          <span className="text-[10px] font-mono text-destructive tracking-wider">{dragMsg}</span>
          {(dragMsg.includes('Cannot move') || dragMsg.includes('locked') || dragMsg.includes('outside')) && (
            <button
              onClick={() => {
                // Open help panel to task-mobility section
                const event = new CustomEvent('open-help', { detail: { section: 'task-mobility' } });
                window.dispatchEvent(event);
              }}
              className="text-destructive/50 hover:text-destructive transition-colors shrink-0"
            >
              <Info size={12} strokeWidth={2} />
            </button>
          )}
        </div>
      )}

      {/* Task blocks — cluster-aware rendering */}
      {(() => {
        const sortedTasks = activeTasks
          .slice()
          .sort((a, b) => {
            const aIsRoutine = a.isRoutine !== false && a.type === 'recurring';
            const bIsRoutine = b.isRoutine !== false && b.type === 'recurring';
            if (aIsRoutine && !bIsRoutine) return -1;
            if (!aIsRoutine && bIsRoutine) return 1;
            return 0;
          });

        const comfortMode = useTimezoneStore.getState().comfortMode;
        const clusters = clusterTasks(sortedTasks, HOUR_HEIGHT, routineConflictIds, {
          comfortMode,
          columnWidthPx,
        });

        // Lane assignment for side-by-side rendering of overlapping tasks.
        // Include completed tasks (rendered separately below) so a completed
        // block overlapping an active — or another completed — block also
        // splits into a lane instead of stacking.
        const completedForLanes = completedTasks
          .map((t) => {
            const displayTime = getTaskScheduleTime(t);
            return displayTime ? ({ ...t, time: displayTime } as Task) : null;
          })
          .filter((t): t is Task => !!t);
        const laneMap = computeTaskLanes([...sortedTasks, ...completedForLanes]);

        return clusters.map((cluster, ci) => {
          if (cluster.type === 'condensed' && cluster.tasks.length > 1) {
            return (
              <CondensedTaskBlock
                key={`cluster-${ci}`}
                cluster={cluster}
                hourHeight={HOUR_HEIGHT}
                showTimeLabels={showTimeLabels}
                onTap={(c) => {
                  if (onZoomToCluster) {
                    const viewportH = window.innerHeight * 0.7;
                    const targetZoom = getZoomForCluster(c, viewportH);
                    const centerMin = (c.startMin + c.endMin) / 2;
                    onZoomToCluster(c, targetZoom, centerMin);
                  }
                }}
              />
            );
          }

          // Single tasks — render normally
          return cluster.tasks.map((savedTask) => {
            const task = resizing?.id === savedTask.id && resizePreview
              ? { ...savedTask, time: resizePreview.time, duration: resizePreview.duration } : savedTask;
            if (!task.time) return null;
            const taskMinutes = timeToMinutes(task.time);
            // The label and commit use snapped values. Only the edge tracks between them.
            const offset = resizing?.id === task.id && task.type !== 'group' ? resizePreview?.edgeOffsetPx ?? 0 : 0;
            const top = ((taskMinutes - START_HOUR * 60) / 60) * HOUR_HEIGHT + (resizePreview?.edge === 'top' ? offset : 0);
            const height = resizing?.id === task.id && resizePreview
              ? (resizePreview.duration / 60) * HOUR_HEIGHT + (resizePreview.edge === 'top' ? -offset : offset)
              : cluster.displayHeightPx ?? ((task.duration || 30) / 60) * HOUR_HEIGHT;
            const isActive = task.id === activeTaskId;
            const isResizingThis = resizing?.id === task.id;
            // LOCK no longer prevents drag — drop triggers Reflection prompt instead.
            const isLocked = false;
            const showUnlinkedOutline = false;
            const hasConflict = routineConflictIds.has(task.id) || calendarConflictIds.has(task.id);
            const laneInfo = laneMap.get(task.id);
            const laneIndex = laneInfo?.lane ?? 0;
            const laneCount = laneInfo?.count ?? 1;
            // Effective lane width: when tasks split into lanes, each lane
            // gets ~1/laneCount of the column. If that's too narrow to fit
            // any legible text, fall back to an icon-only glyph.
            const perLanePx = columnWidthPx ? (columnWidthPx / Math.max(1, laneCount)) : Infinity;
            const iconOnly = perLanePx < 44;

            // Groups collapse into a single named block when zoomed out and expand
            // inline into individual tasks once zoomed in enough for text to fit.
            if ((task as Task).type === 'group') {
              const groupChildren = allStoreTasks
                .filter((c) => c.groupId === task.id && !c.archivedAt)
                .sort((a, b) => (a.groupOrder ?? 0) - (b.groupOrder ?? 0));
              const minChildDuration = groupChildren.length > 0
                ? Math.min(...groupChildren.map((c) => c.duration || 15))
                : 0;
              const fitThresholdPx = comfortMode ? 26 : 21;
              // Anchor the expand threshold at >= 15m so shifting an item to 5m/10m never collapses the Group.
              const expandBasisDuration = Math.max(15, minChildDuration);
              const neededExpandScale = minChildDuration > 0 ? (fitThresholdPx * 60) / expandBasisDuration : 0;
              const groupExpanded = groupChildren.length > 0 && !isResizingThis && HOUR_HEIGHT >= neededExpandScale - 0.5;

              if (groupExpanded) {
                const completedChildren = groupChildren.filter((c) => c.completed).length;
                const isGroupDropHover = scheduledDragActive && scheduledDragDropGroupId === task.id && scheduledDragTaskId !== task.id;
                let fallbackOffset = 0;
                const railLeft = showTimeLabels ? '3.25rem' : '2px';
                const anchorAbove = top >= 26;
                const tabTop = anchorAbove ? top - 2 : 0;
                return (
                  <Fragment key={task.id}>
                    <div
                      data-group-expanded
                      data-group-block
                      data-group-id={task.id}
                      className="absolute right-1 z-[8] rounded-r-sm border-l-2 transition-colors"
                      style={{
                        top,
                        height,
                        left: railLeft,
                        borderLeftColor: isGroupDropHover
                          ? 'var(--paper-now)'
                          : 'color-mix(in srgb, var(--paper-ink) 32%, transparent)',
                        backgroundColor: isGroupDropHover
                          ? 'color-mix(in srgb, var(--paper-now) 7%, transparent)'
                          : 'color-mix(in srgb, var(--paper-ink) 2.5%, transparent)',
                      }}
                    />
                    <button
                      type="button"
                      data-group-label
                      onClick={(e) => {
                        e.stopPropagation();
                        setEditingTask(task.id);
                      }}
                      className="absolute z-[25] inline-flex items-center gap-1.5 whitespace-nowrap rounded-[5px] transition-colors"
                      style={{
                        top: tabTop,
                        transform: anchorAbove ? 'translateY(-100%)' : undefined,
                        left: showTimeLabels ? 'calc(3.25rem + 6px)' : '8px',
                        maxWidth: showTimeLabels ? 'calc(100% - 3.25rem - 12px)' : 'calc(100% - 14px)',
                        padding: '3px 8px',
                        background: 'var(--paper-fill)',
                        border: '1px solid var(--paper-line)',
                        boxShadow: '0 2px 8px rgb(25 25 23 / 0.12)',
                        fontFamily: 'var(--paper-font)',
                        fontSize: '13px',
                        lineHeight: 1.2,
                        color: 'var(--paper-ink)',
                      }}
                      title={`Edit or ungroup "${task.title}"`}
                    >
                      <Layers size={13} strokeWidth={1.6} className="shrink-0" style={{ color: 'var(--paper-ink)' }} />
                      <span className="min-w-0 truncate font-normal tracking-[-0.015em]">{task.title}</span>
                      <span className="shrink-0 font-mono text-[11px]" style={{ color: 'var(--paper-dim)' }}>
                        {completedChildren}/{groupChildren.length}
                      </span>
                    </button>
                    {groupChildren.map((child) => {
                      const isResizingChild = resizing?.id === child.id;
                      const activeChild = isResizingChild && resizePreview
                        ? { ...child, time: resizePreview.time, duration: resizePreview.duration } : child;
                      const childStartMin = activeChild.time ? timeToMinutes(activeChild.time) : (taskMinutes + fallbackOffset);
                      const childDur = activeChild.duration || 15;
                      fallbackOffset += child.duration || 15;
                      const edge = isResizingChild ? resizePreview?.edgeOffsetPx ?? 0 : 0;
                      const childTop = ((childStartMin - START_HOUR * 60) / 60) * HOUR_HEIGHT + (resizePreview?.edge === 'top' ? edge : 0);
                      const childHeight = (childDur / 60) * HOUR_HEIGHT + (resizePreview?.edge === 'top' ? -edge : edge);
                      const childHasConflict = routineConflictIds.has(child.id) || calendarConflictIds.has(child.id);
                      return (
                        <TimelineTaskBlock
                          key={child.id}
                          task={activeChild}
                          top={childTop}
                          height={childHeight}
                          isActive={child.id === activeTaskId}
                          isLocked={false}
                          showUnlinkedOutline={false}
                          isResizingThis={isResizingChild}
                          showTimeLabels={showTimeLabels}
                          nowMinutes={nowMinutes}
                          resizePreview={isResizingChild ? resizePreview : null}
                          didDragRef={didDragRef}
                          dragOffsetRef={dragOffsetRef}
                          completeTask={completeTask}
                          handleTaskClick={handleTaskClick}
                          handleResizeStart={handleResizeStart}
                          setDragMsg={setDragMsg}
                          formatDuration={formatDuration}
                          hourHeight={HOUR_HEIGHT}
                          startHour={START_HOUR}
                          hasRoutineConflict={childHasConflict}
                          leftInsetPx={6}
                        />
                      );
                    })}
                  </Fragment>
                );
              }

              return (
                <GroupTimelineBlock
                  key={task.id}
                  task={task as Task}
                  {...taskRect(top, height)}
                  clippedStartPx={Math.max(0, taskRect(top, height).top - top)}
                  isActive={isActive}
                  showTimeLabels={showTimeLabels}
                  formatDuration={formatDuration}
                  hourHeight={HOUR_HEIGHT}
                  isResizingThis={isResizingThis}
                  resizePreview={resizePreview}
                  handleResizeStart={handleResizeStart}
                  onZoomIn={groupChildren.length > 0 && onZoomToSlot ? () => {
                    const targetScale = Math.max(neededExpandScale + 8, 112);
                    onZoomToSlot(task.time || '09:00', minChildDuration, targetScale);
                  } : undefined}
                />
              );
            }

            return (
              <TimelineTaskBlock
                key={task.id}
                task={task as Task}
                {...taskRect(top, height)}
                clippedStartPx={Math.max(0, taskRect(top, height).top - top)}
                isActive={isActive}
                isLocked={isLocked}
                showUnlinkedOutline={showUnlinkedOutline}
                isResizingThis={isResizingThis}
                showTimeLabels={showTimeLabels}
                nowMinutes={nowMinutes}
                resizePreview={resizePreview}
                didDragRef={didDragRef}
                dragOffsetRef={dragOffsetRef}
                completeTask={completeTask}
                handleTaskClick={handleTaskClick}
                handleResizeStart={handleResizeStart}
                setDragMsg={setDragMsg}
                formatDuration={formatDuration}
                hourHeight={HOUR_HEIGHT}
                startHour={START_HOUR}
                hasRoutineConflict={hasConflict}
                laneIndex={laneIndex}
                laneCount={laneCount}
                iconOnly={iconOnly}
                isCompact={cluster.titleFits === false}
                budgetPulseMode={isResizingThis && resizingOverBudgetGoalIds.length > 0 ? 'active' : undefined}
                onZoomIn={!visibleHours && cluster.titleFits === false && onZoomToCluster ? () => {
                  const viewportH = window.innerHeight * 0.7;
                  const singleCluster: TaskCluster = {
                    type: 'single',
                    tasks: [task],
                    startMin: timeToMinutes(task.time!),
                    endMin: timeToMinutes(task.time!) + (task.duration || 30),
                  };
                  const targetZoom = getZoomForCluster(singleCluster, viewportH);
                  const centerMin = (singleCluster.startMin + singleCluster.endMin) / 2;
                  onZoomToCluster(singleCluster, targetZoom, centerMin);
                } : undefined}
              />
            );
          });
        });
      })()}

      {/* Completed task blocks — ghosted with strikethrough */}
      {(() => {
        // Recompute lanes across active + completed so an overlap between two
        // completed blocks (or a completed and an active) also splits.
        const completedForLanes = completedTasks
          .map((t) => {
            const displayTime = getTaskScheduleTime(t);
            return displayTime ? ({ ...t, time: displayTime } as Task) : null;
          })
          .filter((t): t is Task => !!t);
        const completedLaneMap = computeTaskLanes([...activeTasks, ...completedForLanes]);

        return completedTasks.map((task) => {
          const displayTime = getTaskScheduleTime(task);
          if (!displayTime) return null;
          const taskMinutes = timeToMinutes(displayTime);
          const top = ((taskMinutes - START_HOUR * 60) / 60) * HOUR_HEIGHT;
          const height = Math.max(((task.duration || 30) / 60) * HOUR_HEIGHT, 18);
          const displayTask = displayTime === task.time ? task : { ...task, time: displayTime };
          const info = completedLaneMap.get(task.id);
          const laneCount = info?.count ?? 1;
          const laneIndex = info?.lane ?? 0;
          const perLanePx = columnWidthPx ? (columnWidthPx / Math.max(1, laneCount)) : Infinity;
          const iconOnly = perLanePx < 44;
          return (
            <TimelineTaskBlock
              key={`completed-${task.id}`}
              task={displayTask as Task}
              {...taskRect(top, height)}
              isActive={false}
              isLocked={false}
              showUnlinkedOutline={false}
              isResizingThis={false}
              showTimeLabels={showTimeLabels}
              nowMinutes={nowMinutes}
              resizePreview={null}
              didDragRef={didDragRef}
              dragOffsetRef={dragOffsetRef}
              completeTask={completeTask}
              handleTaskClick={handleTaskClick}
              handleResizeStart={handleResizeStart}
              setDragMsg={setDragMsg}
              formatDuration={formatDuration}
              hourHeight={HOUR_HEIGHT}
              startHour={START_HOUR}
              hasRoutineConflict={false}
              laneIndex={laneIndex}
              laneCount={laneCount}
              iconOnly={iconOnly}
            />
          );
        });
      })()}

      {/* Waiting room note for past days */}
      {isPastDay && waitingRoomCount > 0 && (
        <div
          className="absolute z-20 cursor-pointer group"
          style={{
            bottom: 4,
            left: showTimeLabels ? '3.25rem' : '2px',
            right: 4,
          }}
          onClick={() => window.dispatchEvent(new Event('toggle-waiting-room'))}
        >
          <div className="flex items-center gap-1.5 px-2 py-1.5 rounded-sm bg-muted/30 border border-border/30 hover:border-primary/30 hover:bg-muted/50 transition-colors">
            <span className="text-[9px] font-mono text-muted-foreground/50 tracking-wider group-hover:text-primary/60 transition-colors">
              {waitingRoomCount} task{waitingRoomCount > 1 ? 's' : ''} → LIMBO
            </span>
          </div>
        </div>
      )}

      {/* Google Calendar events */}
      <CalendarEventBlocks visibleHours={visibleHours} date={date} hourHeight={HOUR_HEIGHT} showTimeLabels={showTimeLabels} />

      {/* Free time label */}
      {showNow && !activeTaskId && nowTop > 0 && nowTop < HOURS.length * HOUR_HEIGHT && (
        <div
          className="absolute z-20 pointer-events-none"
          style={{ top: nowTop + 4, left: showTimeLabels ? '3.25rem' : '2px' }}
        >
          <span className="text-[10px] font-mono text-muted-foreground/25 tracking-widest">FREE</span>
        </div>
      )}

      {/* Drag-to-create preview */}
      {creatingPreview && (
        <div
          data-timeline-preview
          className="absolute right-1 z-20 pointer-events-none"
          style={{
            top: creatingPreview.top,
            height: creatingPreview.height,
            left: showTimeLabels ? '3.25rem' : '2px',
          }}
        >
          <div className="paper-create-preview h-full rounded-[2px] border border-primary/30 bg-primary/[0.06] border-dashed">
            <div className="py-1" style={{ paddingLeft: 'var(--ui-space-md)', paddingRight: 'var(--ui-space-md)' }}>
              <span className="paper-create-meta text-[10px] font-mono text-primary/60">
                {formatTime12h(creatingPreview.time)} · {formatDuration(creatingPreview.duration)}
              </span>
            </div>
          </div>
        </div>
      )}

      {/* New task inline input */}
      {newTaskInput && (() => {
        const activeTime = parsedNewTask.time ?? newTaskInput.time;
        const activeDuration = parsedNewTask.duration ?? newTaskInput.duration;
        const effectiveTop = ((timeToMinutes(activeTime) - START_HOUR * 60) / 60) * HOUR_HEIGHT;
        const effectiveHeight = (activeDuration / 60) * HOUR_HEIGHT;
        const hasVisibleNaturalMeta = parsedNewTask.spans.some(
          (s) => !(s.kind === 'tag' && newTaskCategory) && !(s.kind === 'date' && newTaskDueDate),
        );
        const hasInlineMeta = Boolean(newTaskCategory || newTaskDueDate || hasVisibleNaturalMeta);
        return (
        <div
          data-timeline-new-task
          className="absolute right-1 z-30"
          style={{
            top: effectiveTop,
            height: 'auto',
            minHeight: Math.max(effectiveHeight, 32),
            left: showTimeLabels ? '3.25rem' : '2px',
          }}
        >
          <div
            data-budget-block-pulse={newTaskOverBudgetGoalIds.length > 0 ? 'active' : undefined}
            className="paper-create-box relative rounded-[2px] border border-primary/40 bg-card shadow-sm flex items-start py-1.5 gap-1.5"
            style={{
              minHeight: Math.max(effectiveHeight, 32),
              paddingLeft: 'var(--ui-space-md)',
              paddingRight: 'var(--ui-space-md)',
            }}
          >
            <div className="flex-1 min-w-0 relative">
              <input
                ref={newTaskRef}
                value={newTaskTitle}
                onChange={(e) => setNewTaskTitle(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleNewTaskSubmit();
                  if (e.key === 'Escape') { setNewTaskInput(null); setNewTaskCategory(undefined); }
                }}
                onBlur={(e) => {
                  if (e.relatedTarget?.closest?.('[data-tag-autocomplete]')) return;
                  if (e.relatedTarget?.closest?.('[data-date-autocomplete]')) return;
                  if (e.relatedTarget?.closest?.('[data-meta-chip]')) return;
                  // Don't submit while a tag/date autocomplete is mid-completion
                  // (#foo or @bar at end of input). Selecting a suggestion will
                  // continue the flow; submitting here would create a duplicate.
                  if (/@\S*$/.test(newTaskTitle) || trailingTagQuery(newTaskTitle)) return;
                  handleNewTaskSubmit();
                }}
                aria-label="Task name"
                aria-description={entryHint || undefined}
                title={entryHint || undefined}
                placeholder={compactEntry ? 'Task' : 'Task name'}
                className="paper-create-title block w-full bg-transparent text-[12px] font-mono text-foreground placeholder:text-muted-foreground/30 focus:outline-none leading-tight"
              />
              {hasInlineMeta && (
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 mt-0.5">
                  {newTaskCategory && (
                    <span className="paper-create-tag break-words min-w-0 text-[10px] font-mono text-primary/60">
                      {(libraryCategories.find(c => c.value === newTaskCategory)?.label ?? newTaskCategory).split('/').pop()!.trim()}
                    </span>
                  )}
                  {newTaskDueDate && (
                    <span className="paper-create-tag break-words min-w-0 text-[10px] font-mono text-primary/60">@{newTaskDueDate}</span>
                  )}
                  <NaturalMetaChips
                    compact
                    spans={parsedNewTask.spans}
                    onDismiss={dismissNewTaskSpan}
                    hideTag={!!newTaskCategory}
                    hideDate={!!newTaskDueDate}
                  />
                </div>
              )}
              <TagAutocomplete
                inputValue={newTaskTitle}
                inputRef={newTaskRef as React.RefObject<HTMLInputElement>}
                onSelectTag={(cat: CategoryDef, cleaned: string) => {
                  // Update refs synchronously so submit (potentially fired in
                  // the same tick) sees the chosen category, not stale state.
                  newTaskTitleRef.current = cleaned;
                  newTaskCategoryRef.current = cat.value;
                  setNewTaskTitle(cleaned);
                  setNewTaskCategory(cat.value);
                }}
                onSubmitAfterSelect={handleNewTaskSubmit}
              />
              <DateAutocomplete
                inputValue={newTaskTitle}
                inputRef={newTaskRef as React.RefObject<HTMLInputElement>}
                onSelectDate={(dateStr: string, cleaned: string) => {
                  newTaskTitleRef.current = cleaned;
                  newTaskDueDateRef.current = dateStr;
                  setNewTaskTitle(cleaned);
                  setNewTaskDueDate(dateStr);
                }}
                onSubmitAfterSelect={handleNewTaskSubmit}
              />
            </div>
          </div>
        </div>
        );
      })()}

      {/* Scheduled task drag overlay — blue=linked, red=unlink */}
      {scheduledDragActive && scheduledDragMinutes !== null && scheduledDragTargetDate === date && (() => {
        const dropGroup = scheduledDragDropGroupId
          ? allStoreTasks.find((t) => t.id === scheduledDragDropGroupId)
          : undefined;
        const draggedSourceTask = scheduledDragTaskId
          ? allStoreTasks.find((t) => t.id === scheduledDragTaskId)
          : undefined;
        const previewTitle = isPractice(scheduledDragTaskId) ? practiceTitles[scheduledDragTaskId] : draggedSourceTask?.title;
        const previewDuration = dropGroup ? (dropGroup.duration || 30) : (scheduledDragDuration || 30);
        const previewTop = ((scheduledDragMinutes - START_HOUR * 60) / 60) * HOUR_HEIGHT;
        const previewHeight = (previewDuration / 60) * HOUR_HEIGHT;
        // Unlike CSS clipping of the full rectangle, this gives each half a
        // complete preview card with its own visible title and active state.
        const fragment = visibleHours ? taskRect(previewTop, previewHeight) : { top: previewTop, height: Math.max(previewHeight, 22) };
        if (fragment.height <= 0) return null;
        const ordinaryMove = !scheduledDragBlocked && !scheduledDragBundleTargetId && !dropGroup && !scheduledDragRelinkMode;
        const splitPreview = !!visibleHours && ordinaryMove;
        const previewCurrent = splitPreview && isToday && !draggedSourceTask?.completed &&
          nowMinutes >= scheduledDragMinutes && nowMinutes < scheduledDragMinutes + previewDuration;
        const scheduledOverBudget =
          !scheduledDragBlocked &&
          !scheduledDragBundleTargetId &&
          !dropGroup &&
          !!draggedSourceTask &&
          getOverBudgetGoalIdsForPlacement({
            tasks: allStoreTasks,
            goals,
            date,
            category: draggedSourceTask.category,
            duration: scheduledDragDuration || draggedSourceTask.duration || 30,
            excludeTaskId: scheduledDragCopyMode ? undefined : draggedSourceTask.id,
          }).length > 0;
        // Ordinary moves use the exact same snapped start as the drop handler.
        // Keep the explicit instructions for copy, linked moves and conflicts.
        const moving = ordinaryMove && !scheduledDragCopyMode && !scheduledDragIsLinked;
        if (moving) {
          const current = isToday && !draggedSourceTask?.completed &&
            nowMinutes >= scheduledDragMinutes && nowMinutes < scheduledDragMinutes + previewDuration;
          return (
            <div
              data-timeline-preview
              data-scheduled-drag-fragment
              data-drag-task-id={scheduledDragTaskId ?? undefined}
              data-current={current || undefined}
              className="absolute right-1 z-[25] pointer-events-none"
              style={{ ...fragment, left: showTimeLabels ? '3.25rem' : '2px' }}
            >
              <div className="paper-drag-target paper-moving-task"
                data-compact={fragment.height < 40 || undefined}
                data-budget-block-pulse={scheduledOverBudget ? 'active' : undefined}>
                {previewTitle && <span className="paper-label">{previewTitle}</span>}
                <span className="paper-moving-time">{formatTime12h(scheduledDragMinutes)}</span>
              </div>
            </div>
          );
        }
        return (
        <div
          data-timeline-preview
          data-scheduled-drag-fragment
          data-drag-task-id={scheduledDragTaskId ?? undefined}
          data-current={previewCurrent ? true : undefined}
          className="absolute right-1 z-[25] pointer-events-none"
          style={{
            ...fragment,
            left: showTimeLabels ? '3.25rem' : '2px',
          }}
        >
          <div
            data-budget-block-pulse={scheduledOverBudget ? 'active' : undefined}
            className={`paper-drag-target h-full rounded-[2px] border border-solid transition-colors duration-200 relative ${splitPreview ? 'paper-split-drag-target overflow-hidden' : ''} ${
              scheduledDragBlocked
                ? 'border-destructive/50 bg-destructive/[0.12]'
                : scheduledDragBundleTargetId || dropGroup
                  ? ''
                : scheduledDragRelinkMode
                  ? 'border-primary/50 bg-primary/[0.08]'
                : scheduledDragCopyMode
                  ? 'border-primary/50 bg-primary/[0.08]'
                  : scheduledDragUnlinkMode
                    ? 'border-destructive/60 bg-destructive/[0.04]'
                    : scheduledDragIsLinked
                      ? 'border-primary/50 bg-primary/[0.06]'
                      : ''
            }`}
            style={!scheduledDragBlocked && (scheduledDragBundleTargetId || dropGroup) ? {
              borderColor: 'var(--paper-now)',
              backgroundColor: 'color-mix(in srgb, var(--paper-now) 9%, var(--paper-fill))',
            } : undefined}
          >
            <div className={`flex ${splitPreview ? 'flex-col items-start content-start overflow-hidden' : 'flex-wrap content-center items-center'} gap-x-1.5 gap-y-0 h-full py-1 ${
              scheduledDragBlocked ? 'justify-center flex-col' : scheduledDragRelinkMode || scheduledDragBundleTargetId || dropGroup ? 'justify-center flex-col' : ''
            }`} style={{ paddingLeft: 'var(--ui-space-md)', paddingRight: !scheduledDragBlocked && !scheduledDragRelinkMode && !scheduledDragBundleTargetId && !dropGroup ? '24px' : 'var(--ui-space-md)' }}>
              {splitPreview && previewTitle && <span className="paper-split-drag-title paper-label">{previewTitle}</span>}
              {(!splitPreview || fragment.height >= 42 || scheduledDragCopyMode) && <span className={`paper-create-meta text-[10px] leading-none whitespace-nowrap font-mono transition-colors duration-200 ${
                scheduledDragBlocked
                  ? 'text-destructive/70'
                  : scheduledDragBundleTargetId || dropGroup
                    ? ''
                  : scheduledDragRelinkMode
                    ? 'text-primary/70'
                  : scheduledDragCopyMode
                    ? 'text-primary/70'
                    : scheduledDragUnlinkMode
                      ? 'text-destructive/70'
                      : scheduledDragIsLinked
                        ? 'text-primary/60'
                        : 'text-muted-foreground/50'
              }`}>
                {scheduledDragBlocked || scheduledDragRelinkMode || scheduledDragBundleTargetId || dropGroup ? '' : scheduledDragCopyMode ? 'COPY HERE' : formatTime12h(minutesToTime(Math.max(scheduledDragMinutes, (visibleHours?.from ?? 0) * 60)))}
              </span>}
              {!scheduledDragBlocked && dropGroup && (
                <span className="inline-flex items-center gap-1.5 text-[13px] tracking-[-0.01em]" style={{ color: 'var(--paper-now)', fontFamily: 'var(--paper-font)' }}>
                  <Layers size={14} />
                  Add to {dropGroup.title}
                </span>
              )}
              {!scheduledDragBlocked && !dropGroup && scheduledDragBundleTargetId && (
                <span className="inline-flex items-center gap-1.5 text-[13px] tracking-[-0.01em]" style={{ color: 'var(--paper-now)', fontFamily: 'var(--paper-font)' }}>
                  <Layers size={14} />
                  Group
                </span>
              )}
              {!scheduledDragBlocked && !dropGroup && !scheduledDragBundleTargetId && scheduledDragRelinkMode && (
                <>
                  <Link size={16} className="text-primary/70" />
                  {Math.max(((scheduledDragDuration || 30) / 60) * HOUR_HEIGHT, 22) > 40 && (
                    <span className="text-[8px] font-mono tracking-wider uppercase text-primary/50">
                      relink to series
                    </span>
                  )}
                </>
              )}
              {!scheduledDragBlocked && !dropGroup && !scheduledDragCopyMode && !scheduledDragRelinkMode && scheduledDragIsLinked && (
                <span className={`text-[8px] leading-none whitespace-nowrap font-mono tracking-wider uppercase transition-colors duration-200 ${
                  scheduledDragUnlinkMode
                    ? 'text-destructive/50'
                    : 'text-primary/40'
                }`}>
                  {scheduledDragUnlinkMode ? 'move this only' : 'move linked'}
                </span>
              )}
            </div>
            {/* Copy icon on far right */}
            {!scheduledDragBlocked && !dropGroup && !scheduledDragBundleTargetId && !scheduledDragIsLinked && !scheduledDragRelinkMode && (
              <div className={`absolute right-1.5 top-1/2 -translate-y-1/2 transition-colors duration-150 ${
                scheduledDragCopyMode ? 'text-primary/70' : 'text-muted-foreground/25'
              }`}>
                <Copy size={14} />
              </div>
            )}
            {/* Move-linked option on the far right for linked tasks */}
            {!scheduledDragBlocked && scheduledDragIsLinked && !scheduledDragRelinkMode && (
              <div className={`absolute right-1.5 top-1/2 -translate-y-1/2 transition-colors duration-150 ${
                scheduledDragUnlinkMode ? 'text-muted-foreground/25' : 'text-primary/70'
              }`}>
                <Link size={14} />
              </div>
            )}
          </div>
        </div>
        );
      })()}

      {/* Hidden proxy input — focused synchronously on touchend to open mobile keyboard */}
      <input
        ref={proxyInputRef}
        aria-hidden
        tabIndex={-1}
        className="absolute opacity-0 w-0 h-0 pointer-events-none"
        style={{ top: 0, left: 0 }}
        onInput={(e) => {
          // Forward any typing that happens before real input mounts
          const val = (e.target as HTMLInputElement).value;
          setNewTaskTitle(val);
          (e.target as HTMLInputElement).value = '';
        }}
      />

      <GroupNamePrompt
        open={!!groupPromptSlot || !!bundlePrompt}
        contextLabel={bundlePrompt ? bundlePrompt.contextLabel : 'NEW GROUP'}
        defaultName={
          bundlePrompt
            ? bundlePrompt.defaultName
            : groupPromptSlot
              ? suggestGroupTitle({ tasks: [], categories: libraryCategories, time: groupPromptSlot.time })
              : ''
        }
        confirmLabel="CREATE GROUP"
        onCancel={() => {
          setGroupPromptSlot(null);
          setBundlePrompt(null);
        }}
        onConfirm={(name) => {
          if (bundlePrompt) {
            createGroupFromTasks(bundlePrompt.taskIds, name);
          } else if (groupPromptSlot) {
            createEmptyGroup({
              name,
              date,
              time: groupPromptSlot.time,
              duration: groupPromptSlot.duration,
            });
          }
          setGroupPromptSlot(null);
          setBundlePrompt(null);
        }}
      />
    </div>
  );
}
