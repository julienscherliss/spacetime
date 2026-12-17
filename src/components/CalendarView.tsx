import { useMemo, useState, useEffect, useRef, useCallback } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { useTaskStore, Task } from '@/store/taskStore';
import { useTimezoneStore } from '@/store/timezoneStore';
import { useCarryStore } from '@/store/carryStore';
import { useDragHandoffStore } from '@/store/dragHandoffStore';

import { formatMinutes } from '@/lib/analytics';
import { useIsMobile } from '@/hooks/use-mobile';
import { getLocalDateKeyFromIso, getTaskScheduleDate, shouldShowScheduledTask } from '@/utils/taskVisibility';
import { useCurrentTime, formatTime12h } from '@/hooks/useCurrentTime';
import { useTrackpadSwipe } from '@/hooks/useTrackpadSwipe';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';


export function CalendarView() {
  const {
    tasks, routinesEnabled, setEditingTask, generateRecurringInstances,
    setViewMode, setNavigateToDate, setDaySubMode,
    setListReturnZoom, setShowListReturn, completeTask, uncompleteTask,
  } = useTaskStore();
  const showCompletedTasks = useTimezoneStore((s) => s.showCompletedTasks);
  const isMobile = useIsMobile();
  const { dateStr: today } = useCurrentTime();
  const [currentMonth, setCurrentMonth] = useState(() => new Date(today + 'T12:00:00'));
  const [lockedDate, setLockedDate] = useState<string | null>(null);
  const [hoveredDate, setHoveredDate] = useState<string | null>(null);
  const [showDefaultToday, setShowTodayFallback] = useState(true);
  const selectedDate = lockedDate ?? hoveredDate ?? (showDefaultToday ? today : null);

  // Clicking outside a day cell or the locked agenda unlocks the pinned day.
  useEffect(() => {
    if (!lockedDate) return;
    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest('.paper-month-day, .paper-month-agenda')) return;
      setLockedDate(null);
    };
    document.addEventListener('click', handlePointerDown);
    return () => document.removeEventListener('click', handlePointerDown);
  }, [lockedDate]);

  // Swipe state & month navigation
  const containerRef = useRef<HTMLDivElement>(null);
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);
  const swipeOffsetRef = useRef(0);
  const [swipeOffset, setSwipeOffset] = useState(0);
  const [swiping, setSwiping] = useState(false);
  const swipeAxisRef = useRef<'horizontal' | 'vertical' | null>(null);
  const suppressClickRef = useRef(false);
  const suppressClickTimerRef = useRef<number | null>(null);
  const slideDirRef = useRef<-1 | 0 | 1>(0);

  const stepMonth = useCallback((delta: number) => {
    slideDirRef.current = delta > 0 ? 1 : -1;
    setCurrentMonth((m) => new Date(m.getFullYear(), m.getMonth() + delta, 1));
  }, []);

  // Prevent browser back/forward history swipe while Month view handles horizontal trackpad swipes
  useEffect(() => {
    const html = document.documentElement;
    const prevOverscrollX = html.style.overscrollBehaviorX;
    html.style.overscrollBehaviorX = 'none';
    return () => {
      html.style.overscrollBehaviorX = prevOverscrollX;
    };
  }, []);

  // Trackpad two-finger horizontal swipe for month navigation
  useTrackpadSwipe({
    direction: 'horizontal',
    containerRef,
    threshold: 160,
    cooldown: 500,
    canTrigger: useCallback((_dir: 'positive' | 'negative', e: WheelEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('[role="dialog"], [data-radix-popper-content-wrapper]')) return false;
      if (useCarryStore.getState().carried) return false;
      return true;
    }, []),
    onSwipePositive: useCallback(() => stepMonth(-1), [stepMonth]),
    onSwipeNegative: useCallback(() => stepMonth(1), [stepMonth]),
  });

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const resetTouchSwipe = () => {
      setSwipeOffset(0);
      setSwiping(false);
      swipeOffsetRef.current = 0;
      touchStartRef.current = null;
      swipeAxisRef.current = null;
      if (suppressClickRef.current) {
        if (suppressClickTimerRef.current != null) window.clearTimeout(suppressClickTimerRef.current);
        suppressClickTimerRef.current = window.setTimeout(() => {
          suppressClickRef.current = false;
          suppressClickTimerRef.current = null;
        }, 80);
      }
    };

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length !== 1 || useCarryStore.getState().carried) {
        touchStartRef.current = null;
        return;
      }
      const target = e.target as HTMLElement | null;
      if (target?.closest('[role="dialog"], .paper-list-row, input, textarea, select, [data-touch-ignore]')) {
        touchStartRef.current = null;
        return;
      }
      touchStartRef.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
      swipeAxisRef.current = null;
      swipeOffsetRef.current = 0;
    };

    const onTouchMove = (e: TouchEvent) => {
      if (!touchStartRef.current || e.touches.length !== 1) return;
      const dx = e.touches[0].clientX - touchStartRef.current.x;
      const dy = e.touches[0].clientY - touchStartRef.current.y;
      if (!swipeAxisRef.current && (Math.abs(dx) > 10 || Math.abs(dy) > 10)) {
        swipeAxisRef.current = Math.abs(dx) > Math.abs(dy) ? 'horizontal' : 'vertical';
      }
      if (swipeAxisRef.current === 'horizontal' && Math.abs(dx) > 10) {
        e.preventDefault();
        suppressClickRef.current = true;
        setSwiping(true);
        swipeOffsetRef.current = dx;
        setSwipeOffset(dx);
      }
    };

    const onTouchEnd = () => {
      if (!touchStartRef.current) return;
      const dx = swipeOffsetRef.current;

      if (swipeAxisRef.current === 'horizontal' && Math.abs(dx) > 60) {
        // Swipe right → previous month, swipe left → next month
        stepMonth(dx > 0 ? -1 : 1);
      }

      resetTouchSwipe();
    };

    el.addEventListener('touchstart', onTouchStart, { passive: true });
    el.addEventListener('touchmove', onTouchMove, { passive: false });
    el.addEventListener('touchend', onTouchEnd, { passive: true });
    el.addEventListener('touchcancel', resetTouchSwipe, { passive: true });
    return () => {
      el.removeEventListener('touchstart', onTouchStart);
      el.removeEventListener('touchmove', onTouchMove);
      el.removeEventListener('touchend', onTouchEnd);
      el.removeEventListener('touchcancel', resetTouchSwipe);
      if (suppressClickTimerRef.current != null) window.clearTimeout(suppressClickTimerRef.current);
    };
  }, [stepMonth]);

  const calendarData = useMemo(() => {
    const year = currentMonth.getFullYear();
    const month = currentMonth.getMonth();
    const firstDay = new Date(year, month, 1);
    const lastDay = new Date(year, month + 1, 0);
    const startOffset = (firstDay.getDay() + 6) % 7;

    const days: { date: string; day: number; inMonth: boolean }[] = [];

    for (let i = startOffset - 1; i >= 0; i--) {
      const d = new Date(year, month, -i);
      days.push({ date: getLocalDateKeyFromIso(d.toISOString())!, day: d.getDate(), inMonth: false });
    }

    for (let i = 1; i <= lastDay.getDate(); i++) {
      const d = new Date(year, month, i);
      days.push({ date: getLocalDateKeyFromIso(d.toISOString())!, day: i, inMonth: true });
    }

    const remaining = 42 - days.length;
    for (let i = 1; i <= remaining; i++) {
      const d = new Date(year, month + 1, i);
      days.push({ date: getLocalDateKeyFromIso(d.toISOString())!, day: i, inMonth: false });
    }

    return days;
  }, [currentMonth]);

  useEffect(() => {
    if (calendarData.length > 0) {
      generateRecurringInstances(calendarData[0].date, calendarData[calendarData.length - 1].date);
    }
  }, [calendarData, generateRecurringInstances]);

  const filteredTasks = useMemo(
    () => tasks.filter((t) => shouldShowScheduledTask(t, { showCompleted: showCompletedTasks, routinesEnabled })),
    [tasks, showCompletedTasks, routinesEnabled],
  );

  const taskCountByDate = useMemo(() => {
    const counts: Record<string, number> = {};
    filteredTasks.forEach((t) => {
      const date = getTaskScheduleDate(t);
      if (!t.completed && date) counts[date] = (counts[date] || 0) + 1;
    });
    return counts;
  }, [filteredTasks]);

  const maxTasks = Math.max(1, ...Object.values(taskCountByDate));

  const selectedTasks = selectedDate
    ? filteredTasks
      .filter((t) => getTaskScheduleDate(t) === selectedDate)
      .sort((a, b) => (a.time || '').localeCompare(b.time || ''))
    : [];

  // ─── Interactions matching DayListView ───────────────────
  // Single tap → edit, double tap → toggle complete, long-press → carry,
  // drag → portal into the day timeline with a drag handoff.
  const lastTapRef = useRef<{ id: string; time: number } | null>(null);
  const handleTaskTap = useCallback((taskId: string) => {
    const now = Date.now();
    if (lastTapRef.current && lastTapRef.current.id === taskId && now - lastTapRef.current.time < 400) {
      lastTapRef.current = null;
      const task = tasks.find(t => t.id === taskId);
      if (task?.completed) uncompleteTask(taskId);
      else completeTask(taskId);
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
  }, [tasks, setEditingTask, completeTask, uncompleteTask]);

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

  /** Portal to the day timeline (with optional zoom) so the existing drag
   *  system can take over via the handoff store. */
  const enterScheduleForDrag = (task: Task) => {
    if (task.time) {
      setListReturnZoom({ taskTime: task.time, taskDuration: task.duration || 30 });
    }
    setShowListReturn(true);
    setNavigateToDate(task.date);
    setDaySubMode('timeline');
    setViewMode('day');
  };


  const monthKey = `${currentMonth.getFullYear()}-${currentMonth.getMonth()}`;

  return (
    <div
      ref={containerRef}
      className={`paper-month overscroll-x-none mx-auto px-3 sm:px-4 pt-[max(0.5rem,env(safe-area-inset-top))] pb-4 sm:py-4 ${isMobile ? 'min-h-[calc(100vh-8rem)]' : ''}`}
    >
      <div className="paper-month-cal overflow-x-clip">
      {/* Header */}
      <div className="paper-list-head sticky top-[env(safe-area-inset-top)] md:static z-30 bg-background py-2 md:py-0 flex items-center justify-between mb-3 md:mb-4">
        <h2 className="paper-list-range">
          {currentMonth.toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}
        </h2>
        <div className="paper-list-nav flex items-center">
          <button
            onClick={() => stepMonth(-1)}
            aria-label="Previous month"
          >
            <ChevronLeft size={14} strokeWidth={1.5} />
          </button>
          <button
            onClick={() => { slideDirRef.current = 0; setCurrentMonth(new Date(today + 'T12:00:00')); setLockedDate(null); setShowTodayFallback(true); }}
          >
            Today
          </button>
          <button
            onClick={() => stepMonth(1)}
            aria-label="Next month"
          >
            <ChevronRight size={14} strokeWidth={1.5} />
          </button>
        </div>
      </div>

      {/* Day headers */}
      <div className="paper-month-weekdays grid grid-cols-7">
        {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => (
          <div key={d}>
            {d}
          </div>
        ))}
      </div>

      {/* Calendar grid */}
      <motion.div
        key={monthKey}
        initial={slideDirRef.current === 0 ? false : { opacity: 0.65, x: slideDirRef.current * 24 }}
        animate={{ opacity: 1, x: swiping ? swipeOffset * 0.25 : 0 }}
        transition={swiping ? { duration: 0 } : { duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
        className="paper-month-grid grid grid-cols-7 touch-pan-y"
        onMouseLeave={() => setHoveredDate(null)}
      >
        {calendarData.map((day, i) => {
          const count = taskCountByDate[day.date] || 0;
          const isToday = day.date === today;
          const isLocked = day.date === lockedDate;

          return (
            <button
              key={i}
              onMouseEnter={() => {
                setHoveredDate(day.date);
                setShowTodayFallback(true);
              }}
              onFocus={() => setHoveredDate(day.date)}
              onBlur={() => setHoveredDate(prev => (prev === day.date ? null : prev))}
              onClick={() => {
                if (suppressClickRef.current) return;
                if (isLocked) {
                  // Second tap on locked date → navigate to day view
                  setNavigateToDate(day.date);
                  setViewMode('day');
                  setLockedDate(null);
                } else {
                  setLockedDate(day.date);
                  setShowTodayFallback(true);
                }
              }}
              className="paper-month-day"
              data-outside={!day.inMonth || undefined}
              aria-current={isToday ? 'date' : undefined}
              aria-pressed={isLocked}
              aria-label={`${new Date(day.date + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })}${count ? `, ${count} task${count === 1 ? '' : 's'}` : ''}`}
            >
              <span className="paper-month-num">{day.day}</span>
              {count > 0 && <span className="paper-month-count" aria-hidden="true">{count}</span>}
            </button>
          );
        })}
      </motion.div>

      </div>

      {/* Selected day: the left column on desktop, below the calendar on phones */}
      <AnimatePresence>
        {selectedDate && (
          <motion.div
            key={selectedDate}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.15 }}
            className="paper-month-agenda"
            data-locked={lockedDate ? 'true' : undefined}
          >
            <div>
              <div className="paper-month-agenda-head">
                <h3>
                  <span>{new Date(selectedDate + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'long' })}</span>
                  {new Date(selectedDate + 'T12:00:00').toLocaleDateString('en-US', { month: 'long', day: 'numeric' })}
                </h3>
                <button
                  onClick={() => {
                    if (lockedDate) setLockedDate(null);
                    else setShowTodayFallback(false);
                  }}
                  className="paper-month-close"
                  aria-label={lockedDate ? 'Unlock day' : 'Close day'}
                >
                  <X size={16} strokeWidth={1.5} />
                </button>
              </div>
              {selectedTasks.length === 0 ? (
                <p className="paper-list-empty">Nothing scheduled</p>
              ) : (
                <div className="paper-list-rows">
                  {selectedTasks.map((task) => (
                    <div
                      key={task.id}
                      onPointerDown={(e) => {
                        if (e.pointerType === 'mouse' && e.button !== 0) return;
                        if (useCarryStore.getState().carried) return;
                        const startX = e.clientX;
                        const startY = e.clientY;
                        const pointerId = e.pointerId;
                        let holdTimer: number | null = window.setTimeout(() => {
                          holdTimer = null;
                          cleanup();
                          carryPickup(task);
                        }, 500);
                        const canPortal = !!task.time && task.type !== 'group';
                        const onMove = (ev: PointerEvent) => {
                          const dx = Math.abs(ev.clientX - startX);
                          const dy = Math.abs(ev.clientY - startY);
                          if (dx <= 8 && dy <= 8) return;
                          if (holdTimer != null) {
                            window.clearTimeout(holdTimer);
                            holdTimer = null;
                          }
                          cleanup();
                          if (!canPortal) return;
                          useDragHandoffStore.getState().setHandoff({
                            taskId: task.id,
                            pointerId,
                            clientX: ev.clientX,
                            clientY: ev.clientY,
                            startedAt: Date.now(),
                          });
                          enterScheduleForDrag(task);
                        };
                        const onUp = () => {
                          if (holdTimer != null) {
                            window.clearTimeout(holdTimer);
                            holdTimer = null;
                          }
                          cleanup();
                        };
                        const cleanup = () => {
                          window.removeEventListener('pointermove', onMove);
                          window.removeEventListener('pointerup', onUp);
                          window.removeEventListener('pointercancel', onUp);
                        };
                        window.addEventListener('pointermove', onMove);
                        window.addEventListener('pointerup', onUp);
                        window.addEventListener('pointercancel', onUp);
                      }}
                      onClick={() => handleTaskTap(task.id)}
                      className="paper-list-row cursor-pointer select-none touch-none"
                      data-completed={!!task.completed}
                    >
                      <span className="paper-list-time">{task.time ? formatTime12h(task.time).replace(':00', '').toLowerCase() : ''}</span>
                      <span className="paper-list-title">
                        {task.title}
                        {task.completed && <span className="paper-list-check" aria-label="Completed" />}
                      </span>
                      <span className="paper-list-duration">{task.duration ? formatMinutes(task.duration) : ''}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
