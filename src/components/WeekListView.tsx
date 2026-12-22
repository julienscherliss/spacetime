import { ScheduleRows } from './ScheduleRows';
import { useScheduleMotion } from '@/hooks/useScheduleMotion';
import { useTaskRowPress } from '@/hooks/useTaskRowPress';
import { useWeekPosition } from '@/hooks/useWeekPosition';
/**
 * WeekListView — read/scan list view for the week.
 * Stacks 7 day sections, each a sticky header + task rows. Tap row to edit;
 * tap a day header to jump into the day's timeline view. Keeps the same row
 * visual language as DayListView (dot · time · title · duration) but trimmed:
 * intentional drag-into-timeline portal, no inline gap/insert buttons. Optimised for
 * weekly review at a glance.
 */
import { useState, useEffect, useRef, useCallback } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { useTaskStore, Task } from '@/store/taskStore';
import { useCarryStore } from '@/store/carryStore';
import { useDragHandoffStore } from '@/store/dragHandoffStore';
import { useCalendarStore } from '@/store/calendarStore';
import { useCurrentTime, formatTime12h, getWeekBounds } from '@/hooks/useCurrentTime';
import { ChevronLeft, ChevronRight, ChevronsRight } from 'lucide-react';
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

/** Bracketed duration suffix shown next to task titles.
 *  < 2h → "[45]" (minutes only)
 *  ≥ 2h → "[2h 45]" or "[3h]" when no remainder. */
function formatDurationBracket(mins: number): string {
  if (mins < 120) return `[${mins}]`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m > 0 ? `[${h}h ${m}]` : `[${h}h]`;
}

function timeStrToMinutes(time: string): number {
  const [h, m] = time.split(':').map(Number);
  return h * 60 + m;
}

export function WeekListView() {
  const reduced = useReducedMotion();
  const {
    tasks, routinesEnabled, generateRecurringInstances,
    setEditingTask, setDaySubMode, setWeekSubMode, setNavigateToDate, setViewMode,
    setListReturnZoom, setShowListReturn,
  } = useTaskStore();
  const { dateStr: today, minutes: nowMinutes } = useCurrentTime(30000);
  const showCompletedTasks = useTimezoneStore((s) => s.showCompletedTasks);

  // Week navigation: anchor on a date, derive the Mon→Sun bounds.
  const {weekOffset, setWeekOffset, dayShift, setDayShift} = useWeekPosition();
  const { start: weekStart } = getWeekBounds(addDaysToDate(today, weekOffset * 7));

  // Build the array of 7 ISO date strings for this week, offset by dayShift.
  const weekDays: string[] = [];
  {
    let cur = addDaysToDate(weekStart, dayShift);
    for (let i = 0; i < 7; i++) {
      weekDays.push(cur);
      cur = addDaysToDate(cur, 1);
    }
  }
  const rangeStart = weekDays[0];
  const dateMotion = useScheduleMotion(rangeStart, 'date');
  const rangeEnd = weekDays[weekDays.length - 1];

  useEffect(() => {
    generateRecurringInstances(rangeStart, rangeEnd);
  }, [rangeStart, rangeEnd, generateRecurringInstances]);

  const { connected, calendars, fetchEvents } = useCalendarStore();
  useEffect(() => {
    if (connected) fetchEvents(rangeStart, rangeEnd);
  }, [rangeStart, rangeEnd, connected, calendars, fetchEvents]);

  // Double-tap to complete (per-row)
  const lastTapRef = useRef<{ id: string; time: number } | null>(null);
  const taskRowPress = useTaskRowPress(rangeStart, 250);
  const handleTaskTap = useCallback((taskId: string) => {
    const now = Date.now();
    if (lastTapRef.current && lastTapRef.current.id === taskId && now - lastTapRef.current.time < 400) {
      lastTapRef.current = null;
      const task = tasks.find(t => t.id === taskId);
      if (task?.completed) useTaskStore.getState().uncompleteTask(taskId);
      else useTaskStore.getState().completeTask(taskId);
      if (navigator.vibrate) navigator.vibrate(20);
      return;
    }
    lastTapRef.current = { id: taskId, time: now };
    setTimeout(() => {
      if (lastTapRef.current && lastTapRef.current.id === taskId && Date.now() - lastTapRef.current.time >= 380) {
        setEditingTask(taskId);
        lastTapRef.current = null;
      }
    }, 400);
  }, [tasks, setEditingTask]);

  const jumpToDay = (date: string) => {
    setNavigateToDate(date);
    setDaySubMode('timeline');
    setViewMode('day');
  };

  /** Tapping the time chip or dragging a row portals into the week schedule
   *  view. Mirrors DayListView's behavior, swapped for week. */
  const enterWeekScheduleForTask = (task: Task) => {
    setNavigateToDate(task.date);
    if (task.time) {
      setListReturnZoom({ taskTime: task.time, taskDuration: task.duration || 30 });
    }
    setShowListReturn(true);
    setWeekSubMode('timeline');
    setViewMode('week');
  };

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

  const tasksFor = (date: string) =>
    tasks
      .filter((t) => t.date === date && shouldShowScheduledTask(t, { showCompleted: showCompletedTasks, routinesEnabled }))
      .filter((t) => !t.groupId)
      .sort((a, b) => {
        if (!a.time && !b.time) return 0;
        if (!a.time) return 1;
        if (!b.time) return -1;
        return a.time.localeCompare(b.time);
      });

  // Week label like "Apr 21 – Apr 27"
  const weekLabel = (() => {
    const s = new Date(rangeStart + 'T12:00:00');
    const e = new Date(rangeEnd + 'T12:00:00');
    const sameMonth = s.getMonth() === e.getMonth();
    const sFmt = s.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    const eFmt = sameMonth
      ? e.toLocaleDateString('en-US', { day: 'numeric' })
      : e.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    return `${sFmt} – ${eFmt}`;
  })();

  /** Compact task row: STATUS/TIME chip · title.
   *  - Completed → DONE
   *  - Has a time → "4:00 P"
   *  - Untimed/incomplete → TODO
   *  Past + uncompleted days fade their TODOs to muted; today's tasks pop. */
  const renderRow = (task: Task, dateStr: string) => {
    const isPast = dateStr < today;
    const isTodayDate = dateStr === today;
    const isCurrentTask =
      isTodayDate && !!task.time && !!task.duration &&
      nowMinutes >= timeStrToMinutes(task.time!) &&
      nowMinutes < timeStrToMinutes(task.time!) + task.duration!;

    // "10 am", "3:30 pm"; untimed tasks leave the column empty.
    const timeLabel = task.time ? formatTime12h(task.time).replace(':00', '').toLowerCase() : '';

    return (
      <div
        key={task.id}
        className="paper-list-row select-none touch-pan-y"
        data-completed={!!task.completed}
        data-current={isCurrentTask || undefined}
        data-past={isPast || undefined}
        onPointerDown={(event) => taskRowPress.begin(event, () => carryPickup(task),
          task.time && task.type !== 'group' ? (ev) => {
            useDragHandoffStore.getState().setHandoff({ taskId: task.id, pointerId: ev.pointerId,
              pointerType: ev.pointerType, clientX: ev.clientX, clientY: ev.clientY, startedAt: Date.now() });
            enterWeekScheduleForTask(task);
          } : undefined)}
        onClickCapture={taskRowPress.captureClick}
      >
        {/* Time — tap to see it on the week grid */}
        <button
          onClick={(e) => {
            e.stopPropagation();
            if (task.time) enterWeekScheduleForTask(task);
          }}
          className="paper-list-time"
          tabIndex={task.time ? 0 : -1}
          aria-label={task.time ? `Show ${task.title} at ${timeLabel} on the week grid` : undefined}
        >
          {timeLabel}
        </button>
        {/* Title — tap to edit, double-tap to complete */}
        <button onClick={() => handleTaskTap(task.id)} className="paper-list-title">
          {task.title}
          {task.completed && <span className="paper-list-check" aria-label="Completed" />}
        </button>
        <span className="paper-list-duration">{task.duration ? formatMinutes(task.duration) : ''}</span>
      </div>
    );
  };

  return (
    <div className="max-w-3xl mx-auto px-6 sm:px-4 pt-[env(safe-area-inset-top)] md:pt-0">
      {/* Sticky week header */}
      <div className="paper-list-head sticky top-[env(safe-area-inset-top)] sm:top-12 z-30 bg-background">
        <div className="py-3 flex items-center justify-between gap-2">
          <h2 className="paper-list-range truncate">
            {weekLabel}
          </h2>
          <div className="paper-list-nav flex items-center shrink-0">
            <button
              onClick={() => setWeekOffset(o => o - 1)}
              aria-label="Previous week"
            >
              <ChevronLeft size={14} strokeWidth={1.5} />
            </button>
            <button
              onClick={() => { setWeekOffset(0); setDayShift(0); }}
              aria-current={today >= rangeStart && today <= rangeEnd ? 'date' : undefined}
            >
              Today
            </button>
            <button
              onClick={() => setDayShift((s) => (s === 0 ? 3 : 0))}
              title={dayShift === 0 ? 'Shift forward 3 days' : 'Shift back 3 days'}
              aria-label={dayShift === 0 ? 'Shift forward 3 days' : 'Shift back 3 days'}
              aria-pressed={dayShift !== 0}
            >
              <ChevronsRight size={14} strokeWidth={1.5} />
            </button>
            <button
              onClick={() => setWeekOffset(o => o + 1)}
              aria-label="Next week"
            >
              <ChevronRight size={14} strokeWidth={1.5} />
            </button>
          </div>
        </div>
      </div>

      {/* Day sections — large day number anchors each block. Weekday/month sit
          right-aligned at the top of the section. Tasks indent under the number
          column so the date stays visually dominant. Empty days still appear
          (faded) so the week's rhythm is preserved. */}
      <div ref={dateMotion} className="paper-list pt-6 pb-12">
        {weekDays.map((date, dayIdx) => {
          const dayTasks = tasksFor(date);
          const isToday = date === today;
          const isPast = date < today;
          const dayDate = new Date(date + 'T12:00:00');
          const isEmpty = dayTasks.length === 0;

          return (
            <motion.section
              key={date}
              initial={reduced ? false : { opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              transition={reduced ? { duration: 0 } : { delay: dayIdx * 0.02 }}
            >
              {/* "Wed 9", with Week's orange dot for today. */}
              <button
                onClick={() => jumpToDay(date)}
                className="paper-list-day"
                aria-current={isToday ? 'date' : undefined}
                data-past={isPast || undefined}
              >
                <span>{dayDate.toLocaleDateString('en-US', { weekday: 'short' })} {dayDate.getDate()}</span>
              </button>

              {/* Task rows — indented under the date number, kept compact */}
              {!isEmpty && (
                <div className="paper-list-rows relative">
                  <ScheduleRows>{dayTasks.map((task) => renderRow(task, date))}</ScheduleRows>
                </div>
              )}
            </motion.section>
          );
        })}
      </div>
    </div>
  );
}
