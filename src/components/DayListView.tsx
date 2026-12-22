import { ScheduleRail } from './ScheduleRail';
import { useTaskStudy } from './TaskStudy';
import { useIsMobile } from '@/hooks/use-mobile';
import { ScheduleRows } from './ScheduleRows';
import { useScheduleMotion } from '@/hooks/useScheduleMotion';
import { useTaskRowPress } from '@/hooks/useTaskRowPress';
import { useState, useEffect, useCallback, useRef } from 'react';
import { useTaskStore, Task } from '@/store/taskStore';
import { useTouchDragStore } from '@/store/touchDragStore';
import { useCalendarStore } from '@/store/calendarStore';
import { useCarryStore } from '@/store/carryStore';
import { useLibraryDragStore } from '@/store/libraryDragStore';
import { useDragHandoffStore } from '@/store/dragHandoffStore';
import { useCurrentTime, formatTime12h } from '@/hooks/useCurrentTime';
import { ChevronLeft, ChevronRight, Plus } from 'lucide-react';
import { GroupListRow } from '@/components/GroupListRow';
import { formatMinutes } from '@/lib/analytics';
import { useTimezoneStore } from '@/store/timezoneStore';
import { shouldShowScheduledTask } from '@/utils/taskVisibility';

function addDaysToDate(dateStr: string, days: number): string {
  const d = new Date(dateStr + 'T12:00:00');
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function formatDuration(mins: number): string {
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (h > 0 && m > 0) return `${h}h ${m}m`;
  if (h > 0) return `${h}h`;
  return `${m}m`;
}


const weekdays = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function repeatSummary(task: Task) {
  const rule = task.recurrence;
  if (task.detachedFromSeries) return null;
  if (!rule) return task.isRoutine ? 'Routine' : null;
  switch (rule.type) {
    case 'daily': return 'Every day';
    case 'weekdays': return 'Weekdays';
    case 'weekly':
      if (rule.days.length === 1) return 'Every ' + weekdays[rule.days[0]];
      return rule.days.map(day => weekdays[day].slice(0, 3)).join(', ');
    case 'monthly':
    case 'monthlyNth': return 'Monthly';
    case 'yearly': return 'Yearly';
    case 'custom': return rule.interval === 1 ? 'Every ' + rule.unit.slice(0, -1) : 'Every ' + rule.interval + ' ' + rule.unit;
  }
}

function listDuration(minutes: number) {
  return minutes === 60 ? '60m' : formatMinutes(minutes);
}

function getEndTime(time: string, duration: number): string {
  const [h, m] = time.split(':').map(Number);
  const total = h * 60 + m + duration;
  return `${Math.floor(total / 60).toString().padStart(2, '0')}:${(total % 60).toString().padStart(2, '0')}`;
}

/** "Free time" pseudo-task shown when the current moment falls between two
 *  scheduled tasks. Matches the active-task row styling (left accent bar +
 *  muted background) so it reads as the current block on the schedule. */
function NowMarker({
  nowMinutes,
  startMinutes,
  endMinutes,
}: {
  nowMinutes: number;
  startMinutes: number | null;
  endMinutes: number | null;
}) {
  // Visible start = where the gap starts (or now, if before day's first task)
  const start = startMinutes ?? nowMinutes;
  const end = endMinutes;
  const totalDuration = end !== null ? end - start : null;
  const progress =
    end !== null && end > start
      ? Math.max(0, Math.min(100, ((nowMinutes - start) / (end - start)) * 100))
      : 0;
  const startLabel = formatTime12h(start);

  return (
    <div className="paper-day-row paper-day-free relative w-full text-left" data-current aria-label="Free time">
      {/* Active playhead: vertical accent bar with progress fill (only when bounded) */}
      <div className="paper-day-playhead"><div style={{ height: `${end !== null ? progress : 100}%` }} /></div>
      <span className="paper-list-time">{compactTime(startLabel)}</span>
      <span className="paper-list-title">Free time</span>
      <span className="paper-list-duration">{totalDuration !== null && totalDuration > 0 ? listDuration(totalDuration) : ''}</span>
    </div>
  );
}

export function DayListView() {
  const isMobile = useIsMobile();
  const study = useTaskStudy();
  const {
    tasks, routinesEnabled, generateRecurringInstances, addTask,
    navigateToDate, setNavigateToDate, currentDate, setCurrentDate,
    setEditingTask, setDaySubMode,
    setListReturnZoom, setShowListReturn, completeTask,
  } = useTaskStore();
  const placingFromRail = useCarryStore(s => !!(s.carried?.fromLibrary || s.carried?.fromWaitingRoom));
  const draggingFromRail = useLibraryDragStore(s => s.active);
  useEffect(() => {
    if (!placingFromRail) return;
    setShowListReturn(true);
    setDaySubMode('timeline');
  }, [placingFromRail, setShowListReturn, setDaySubMode]);

  const { dateStr: today, minutes: nowMinutes } = useCurrentTime(15000);
  const showCompletedTasks = useTimezoneStore((s) => s.showCompletedTasks);
  const selectedDate = navigateToDate || currentDate || today;
  const dateMotion = useScheduleMotion(selectedDate, 'date');

  const shiftDay = useCallback((days: number) => {
    setCurrentDate(addDaysToDate(selectedDate, days));
  }, [selectedDate, setCurrentDate]);

  // Swipe
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);
  const [swipeOffset, setSwipeOffset] = useState(0);
  const [swiping, setSwiping] = useState(false);

  useEffect(() => {
    if (navigateToDate) {
      setCurrentDate(navigateToDate);
      setNavigateToDate(null);
    }
  }, [navigateToDate, setNavigateToDate, setCurrentDate]);

  useEffect(() => {
    generateRecurringInstances(selectedDate, selectedDate);
  }, [selectedDate, generateRecurringInstances]);

  const { connected, calendars, fetchEvents } = useCalendarStore();
  useEffect(() => {
    if (connected) fetchEvents(selectedDate, selectedDate);
  }, [selectedDate, connected, calendars, fetchEvents]);

  const dayTasks = tasks
    .filter((t) => t.date === selectedDate && shouldShowScheduledTask(t, { showCompleted: showCompletedTasks, routinesEnabled }))
    // Hide children of Groups from the top-level list — they render inside the group expander.
    .filter((t) => !t.groupId)
    .sort((a, b) => {
      if (!a.time && !b.time) return 0;
      if (!a.time) return 1;
      if (!b.time) return -1;
      return a.time.localeCompare(b.time);
    });

  const isToday = selectedDate === today;
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => { if (list.current) list.current.scrollTop = 0; }, [selectedDate]);

  // Double-tap to complete
  const lastTapRef = useRef<{ id: string; time: number } | null>(null);

  const taskRowPress = useTaskRowPress(selectedDate, 250);
  const handleTaskTap = (taskId: string) => {
    const now = Date.now();
    if (lastTapRef.current && lastTapRef.current.id === taskId && now - lastTapRef.current.time < 400) {
      lastTapRef.current = null;
      const task = tasks.find(t => t.id === taskId);
      if (task?.completed) {
        // Double tap on completed → uncomplete
        useTaskStore.getState().uncompleteTask(taskId);
      } else {
        // Double tap on active → complete
        completeTask(taskId);
      }
      if (navigator.vibrate) navigator.vibrate(20);
      return;
    }
    lastTapRef.current = { id: taskId, time: now };
    // Single tap → edit (delayed to distinguish from double)
    setTimeout(() => {
      if (lastTapRef.current && lastTapRef.current.id === taskId && Date.now() - lastTapRef.current.time >= 380) {
        setEditingTask(taskId);
        lastTapRef.current = null;
      }
    }, 400);
  };

  const handleTimeTap = (task: { time?: string; duration?: number }) => {
    if (!task.time) return;
    setListReturnZoom({ taskTime: task.time, taskDuration: task.duration || 30 });
    setShowListReturn(true);
    setDaySubMode('timeline');
  };

  const handleAddTask = () => {
    setDaySubMode('timeline');
  };

  /** Insert a new task in the gap between two scheduled tasks, then jump to
   *  schedule view with the edit panel open and the "return to list" pill armed. */
  const handleInsertBetween = (prev: Task, next: Task) => {
    if (!prev.time || !next.time || !prev.duration) return;
    const prevEnd = timeStrToMinutes(getEndTime(prev.time, prev.duration));
    const nextStart = timeStrToMinutes(next.time);
    const gap = nextStart - prevEnd;
    if (gap <= 0) return;

    const duration = gap >= 60 ? 60 : gap;
    // Place flush against the second task so the new block ends exactly when
    // `next` begins — mirrors the user's "right before the second task" spec.
    const startMin = nextStart - duration;
    const time = minutesToTimeStr(startMin);

    const newId = addTask({
      title: '',
      date: selectedDate,
      time,
      duration,
      priority: 0,
      type: 'one-time',
    });

    setListReturnZoom({ taskTime: time, taskDuration: duration });
    setShowListReturn(true);
    setDaySubMode('timeline');
    // Open the edit panel after the view swap settles so the panel mounts on top.
    setTimeout(() => setEditingTask(newId), 50);
  };

  /** Insert a 60-minute task ending exactly when the first scheduled task
   *  begins. If the first task starts before 01:00 we clamp to 00:00. */
  const handleInsertBefore = (first: Task) => {
    if (!first.time) return;
    const firstStart = timeStrToMinutes(first.time);
    const duration = Math.min(60, firstStart);
    if (duration <= 0) return;
    const time = minutesToTimeStr(firstStart - duration);
    const newId = addTask({
      title: '',
      date: selectedDate,
      time,
      duration,
      priority: 0,
      type: 'one-time',
    });
    setListReturnZoom({ taskTime: time, taskDuration: duration });
    setShowListReturn(true);
    setDaySubMode('timeline');
    setTimeout(() => setEditingTask(newId), 50);
  };

  /** Insert a 60-minute task starting exactly when the last scheduled task
   *  ends. Clamped so it never spills past midnight. */
  const handleInsertAfter = (last: Task) => {
    if (!last.time || !last.duration) return;
    const lastEnd = timeStrToMinutes(getEndTime(last.time, last.duration));
    const remaining = 24 * 60 - lastEnd;
    const duration = Math.min(60, remaining);
    if (duration <= 0) return;
    const time = minutesToTimeStr(lastEnd);
    const newId = addTask({
      title: '',
      date: selectedDate,
      time,
      duration,
      priority: 0,
      type: 'one-time',
    });
    setListReturnZoom({ taskTime: time, taskDuration: duration });
    setShowListReturn(true);
    setDaySubMode('timeline');
    setTimeout(() => setEditingTask(newId), 50);
  };

  /** Portal into schedule view so the existing timeline drag system can take
   *  over. The list-return pill arms automatically so the user can hop back
   *  when they're done re-arranging. */
  const enterScheduleForDrag = (task: Task, options?: { zoomToTask?: boolean }) => {
    const zoomToTask = options?.zoomToTask ?? true;
    if (zoomToTask && task.time) {
      setListReturnZoom({ taskTime: task.time, taskDuration: task.duration || 30 });
    }
    setShowListReturn(true);
    setDaySubMode('timeline');
  };

  /** Long-press (still) → pick the task up into carry mode so the user can
   *  navigate dates while holding it. Mirrors the timeline carry behaviour. */
  const carryPickup = (task: Task) => {
    if (navigator.vibrate) navigator.vibrate(30);
    useCarryStore.getState().pickup({
      taskId: task.id,
      title: task.title,
      duration: task.duration || 30,
      fromDate: task.date,
      fromTime: task.time,
      pickedUpAt: Date.now(),
    });
  };

  // Swipe handlers
  const handleTouchStart = useCallback((e: React.TouchEvent) => {
    if (useTouchDragStore.getState().dragging) return;
    if (e.touches.length !== 1) return;
    touchStartRef.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
  }, []);

  const handleTouchMove = useCallback((e: React.TouchEvent) => {
    if (useTouchDragStore.getState().dragging || e.defaultPrevented || useCarryStore.getState().carried) { touchStartRef.current = null; setSwiping(false); setSwipeOffset(0); return; }
    if (!touchStartRef.current || e.touches.length !== 1) return;
    const dx = e.touches[0].clientX - touchStartRef.current.x;
    const dy = e.touches[0].clientY - touchStartRef.current.y;
    if (Math.abs(dx) > Math.abs(dy) && Math.abs(dx) > 10) {
      setSwiping(true);
      setSwipeOffset(dx);
    }
  }, []);

  const handleTouchEnd = useCallback(() => {
    if (useTouchDragStore.getState().dragging) {
      setSwipeOffset(0);
      setSwiping(false);
      touchStartRef.current = null;
      return;
    }
    if (!touchStartRef.current) return;
    if (Math.abs(swipeOffset) > 60) {
      shiftDay(swipeOffset > 0 ? -1 : 1);
    }
    setSwipeOffset(0);
    setSwiping(false);
    touchStartRef.current = null;
  }, [swipeOffset, shiftDay]);

  return (
    <div
      className="paper-schedule paper-daylist"
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      onTouchCancel={() => { touchStartRef.current = null; setSwipeOffset(0); setSwiping(false); }}
    >
      {!isMobile && <ScheduleRail start={selectedDate} listView
        previous={() => shiftDay(-1)}
        next={() => shiftDay(1)}
        today={() => setCurrentDate(today)} />}
      <div ref={list} className="day-agenda" data-day-agenda>
      <div className="paper-list-head sticky top-[env(safe-area-inset-top)] z-30 bg-background">
        <div className="py-3 flex items-center justify-between gap-2">
          <h2 className="paper-list-range truncate">
            {new Date(selectedDate + 'T12:00:00').toLocaleDateString('en-US', {
              weekday: 'long',
              month: 'long',
              day: 'numeric',
            })}
          </h2>
          <div className="paper-list-nav flex items-center shrink-0">
            <button
              onClick={() => shiftDay(-1)}
              aria-label="Previous day"
            >
              <ChevronLeft size={14} strokeWidth={1.5} />
            </button>
            <button
              onClick={() => setCurrentDate(today)}
              aria-current={isToday ? 'date' : undefined}
            >
              Today
            </button>
            <button
              onClick={() => shiftDay(1)}
              aria-label="Next day"
            >
              <ChevronRight size={14} strokeWidth={1.5} />
            </button>
          </div>
        </div>
      </div>

      {draggingFromRail && <div className="day-agenda-place" role="status">
        <span>Drop to choose a time</span>
      </div>}
      {/* Task list */}
      <div
        ref={dateMotion} className="day-agenda-rows"
        style={{
          transform: swiping ? `translateX(${swipeOffset * 0.3}px)` : 'none',
        }}
      >
        {dayTasks.length === 0 ? (
          <div className="text-center py-20">
            <p className="paper-list-empty">Nothing scheduled</p>
          </div>
        ) : (
          <div className="day-agenda-items relative flex flex-col">
            <ScheduleRows key={selectedDate} stagger>
            {(() => {
              // Compute insertion index for the standalone NOW marker (only on today).
              // If we're currently inside a task, don't render a standalone marker;
              // that task gets an inline playhead instead.
              let nowIndex = -1;
              if (isToday) {
                const scheduled = dayTasks
                  .map((t, idx) => ({ t, idx }))
                  .filter((x) => !!x.t.time);

                if (scheduled.length > 0) {
                  const currentScheduledTask = scheduled.find(({ t }) => {
                    const start = timeStrToMinutes(t.time!);
                    const end = start + (t.duration || 0);
                    return nowMinutes >= start && nowMinutes < end;
                  });

                  if (!currentScheduledTask) {
                    const firstUpcoming = scheduled.find(({ t }) => timeStrToMinutes(t.time!) > nowMinutes);
                    nowIndex = firstUpcoming ? firstUpcoming.idx : dayTasks.length;
                  }
                } else {
                  nowIndex = 0;
                }
              }
              return dayTasks.map((task, i) => {
              const next = dayTasks[i + 1];
              const gapMinutes = computeGapMinutes(task, next);
              const isFirstScheduled = !!task.time && dayTasks.slice(0, i).every((t) => !t.time);
              const isLastScheduled = !!task.time && dayTasks.slice(i + 1).every((t) => !t.time);
              // When the NowMarker appears here, hide the gap button between this row's
              // previous sibling and this row (the marker replaces it visually).
              const showNowMarkerHere = i === nowIndex;
              const prevTask = i > 0 ? dayTasks[i - 1] : undefined;
              const nowStart = prevTask?.time && prevTask?.duration
                ? timeStrToMinutes(prevTask.time) + prevTask.duration
                : null;
              const nowEnd = task.time ? timeStrToMinutes(task.time) : null;
              // When NowMarker appears AFTER the last row (nothing left today)
              const showNowMarkerAtEnd = i === dayTasks.length - 1 && nowIndex === dayTasks.length;
              const endNowStart = task.time && task.duration ? timeStrToMinutes(task.time) + task.duration : null;
              // The next sibling will render the NowMarker → suppress the gap "+" here.
              const nextRowShowsNowMarker = i + 1 === nowIndex;
              // The current row is the last one and the marker comes after → suppress trailing "+".
              const trailingShowsNowMarker = showNowMarkerAtEnd;
              if (task.type === 'group') {
                return (
                  <div key={task.id}>
                    {showNowMarkerHere && (
                      <NowMarker nowMinutes={nowMinutes} startMinutes={nowStart} endMinutes={nowEnd} />
                    )}
                    {isFirstScheduled && !showNowMarkerHere && (
                      <InsertGapButton
                        gapMinutes={Math.min(60, timeStrToMinutes(task.time!))}
                        onInsert={() => handleInsertBefore(task)}
                        showLabel={false}
                      />
                    )}
                    <GroupListRow
                      group={task}
                      agendaTime={task.time ? compactTime(formatTime12h(task.time)) : 'Anytime'}
                      agendaDuration={task.duration ? listDuration(task.duration) : ''}
                      onGroupTap={(id) => setEditingTask(id)}
                      renderChild={(child) => renderTaskRow(child, true)}
                    />
                    {gapMinutes > 0 && next && !nextRowShowsNowMarker && (
                      <InsertGapButton
                        gapMinutes={gapMinutes}
                        onInsert={() => handleInsertBetween(task, next)}
                      />
                    )}
                    {isLastScheduled && task.time && task.duration && !trailingShowsNowMarker && (
                      <InsertGapButton
                        gapMinutes={Math.min(60, 24 * 60 - timeStrToMinutes(getEndTime(task.time, task.duration)))}
                        onInsert={() => handleInsertAfter(task)}
                        showLabel={false}
                      />
                    )}
                    {showNowMarkerAtEnd && (
                      <NowMarker nowMinutes={nowMinutes} startMinutes={endNowStart} endMinutes={null} />
                    )}
                  </div>
                );
              }
              return (
                <div key={task.id}>
                  {showNowMarkerHere && (
                    <NowMarker nowMinutes={nowMinutes} startMinutes={nowStart} endMinutes={nowEnd} />
                  )}
                  {isFirstScheduled && !showNowMarkerHere && (
                    <InsertGapButton
                      gapMinutes={Math.min(60, timeStrToMinutes(task.time!))}
                      onInsert={() => handleInsertBefore(task)}
                      showLabel={false}
                    />
                  )}
                  {renderTaskRow(task, false)}
                  {gapMinutes > 0 && next && !nextRowShowsNowMarker && (
                    <InsertGapButton
                      gapMinutes={gapMinutes}
                      onInsert={() => handleInsertBetween(task, next)}
                    />
                  )}
                  {isLastScheduled && task.time && task.duration && !trailingShowsNowMarker && (
                    <InsertGapButton
                      gapMinutes={Math.min(60, 24 * 60 - timeStrToMinutes(getEndTime(task.time, task.duration)))}
                      onInsert={() => handleInsertAfter(task)}
                      showLabel={false}
                    />
                  )}
                  {showNowMarkerAtEnd && (
                    <NowMarker nowMinutes={nowMinutes} startMinutes={endNowStart} endMinutes={null} />
                  )}
                </div>
              );
              });
            })()}
            </ScheduleRows>
          </div>
        )}
      </div>

      </div>

      {isMobile && <button
        onClick={handleAddTask}
        aria-label="Add a task to this day"
        className="paper-day-add fixed bottom-[calc(5rem+env(safe-area-inset-bottom,0px))] right-6 z-40 w-12 h-12 rounded-full flex items-center justify-center active:scale-95 transition-transform"
      >
        <Plus size={20} strokeWidth={1.5} />
      </button>}
    </div>
  );

  function renderTaskRow(task: Task, isChild: boolean) {
    const repeat = repeatSummary(task);
    const startMinutes = task.time ? timeStrToMinutes(task.time) : null;
    const endMinutes = task.time && task.duration ? startMinutes! + task.duration : null;
    const isCurrentTask = isToday && !!task.time && !!task.duration && nowMinutes >= startMinutes! && nowMinutes < endMinutes!;
    const currentProgress = isCurrentTask && startMinutes !== null && endMinutes !== null && endMinutes > startMinutes
      ? Math.max(0, Math.min(100, ((nowMinutes - startMinutes) / (endMinutes - startMinutes)) * 100))
      : 0;
    return (
      <div
        className="paper-day-row relative w-full text-left touch-pan-y"
        data-completed={!!task.completed}
        data-current={isCurrentTask || undefined}
        data-child={isChild || undefined}
        onPointerDown={(event) => taskRowPress.begin(event, () => carryPickup(task),
          task.time && task.type !== 'group' ? (ev) => {
            useDragHandoffStore.getState().setHandoff({ taskId: task.id, pointerId: ev.pointerId,
              pointerType: ev.pointerType, clientX: ev.clientX, clientY: ev.clientY, startedAt: Date.now() });
            enterScheduleForDrag(task, { zoomToTask: true });
          } : undefined)}
        onClickCapture={taskRowPress.captureClick}
      >
        {/* Active-task playhead: thin accent left bar with vertical progress fill */}
        {isCurrentTask && (
          <div className="paper-day-playhead"><div style={{ height: `${currentProgress}%` }} /></div>
        )}
          {/* Time column */}
          <button
            onClick={(e) => {
              e.stopPropagation();
              handleTimeTap(task);
            }}
            className="paper-list-time"
          >
            {task.time ? compactTime(formatTime12h(task.time)) : 'Anytime'}
          </button>

          <div className="paper-day-content">
            <div className="day-agenda-line">
              <div className="day-agenda-name">
                <button onClick={() => handleTaskTap(task.id)} className="paper-list-title">
                  {task.title}
                  {task.completed && <span className="paper-list-check" aria-label="Completed" />}
                </button>
                {!task.completed && study?.indicator(task)}
              </div>
              {repeat && <span className="day-agenda-repeat">{repeat}</span>}
            </div>
            {task.description && !isChild && (
              <button onClick={() => handleTaskTap(task.id)} className="paper-day-note">{task.description}</button>
            )}
            {!!task.subtasks?.length && (
              <button onClick={() => handleTaskTap(task.id)} className="paper-day-note">
                {task.subtasks.filter(s => s.completed).length} of {task.subtasks.length} subtasks
              </button>
            )}
          </div>
          <span className="paper-list-duration">{task.duration ? listDuration(task.duration) : ''}</span>
      </div>
    );
  }
}

// ─── Helpers ───────────────────────────────────────────

/** "10:00 AM" → "10 AM", "3:30 PM" → "3:30 PM". */
function compactTime(label: string): string {
  return label.replace(':00', '');
}

function timeStrToMinutes(time: string): number {
  const [h, m] = time.split(':').map(Number);
  return h * 60 + m;
}

function minutesToTimeStr(mins: number): string {
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}`;
}

function computeGapMinutes(prev: Task, next: Task | undefined): number {
  if (!next || !prev.time || !next.time || !prev.duration) return 0;
  const prevEnd = timeStrToMinutes(getEndTime(prev.time, prev.duration));
  const nextStart = timeStrToMinutes(next.time);
  return nextStart - prevEnd;
}

/** Subtle inline insert affordance — sits flush on the divider between two
 *  rows so it doesn't add vertical rhythm. A small "+" on the left, no label
 *  by default; on hover it reveals the gap duration. */
function InsertGapButton({ gapMinutes, onInsert, showLabel = true }: { gapMinutes: number; onInsert: () => void; showLabel?: boolean }) {
  return (
    <div className="relative h-0">
      <button
        onClick={onInsert}
        aria-label={`Insert task in ${formatDuration(gapMinutes)} gap`}
        className="day-insert group absolute left-0 -top-2 z-10 flex items-center gap-1.5 pl-2 pr-2 h-4 text-left"
      >
        <div className="w-3.5 h-3.5 rounded-full bg-background border border-border/50 group-hover:border-primary/60 group-hover:bg-primary/10 flex items-center justify-center transition-colors">
          <Plus size={8} strokeWidth={2} className="text-muted-foreground/50 group-hover:text-primary transition-colors" />
        </div>
        {showLabel && (
          <span className="text-[9px] font-mono text-muted-foreground/0 group-hover:text-muted-foreground/60 tracking-wider transition-colors">
            {formatDuration(gapMinutes)}
          </span>
        )}
      </button>
    </div>
  );
}

