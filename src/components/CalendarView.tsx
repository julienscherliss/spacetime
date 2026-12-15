import { useMemo, useState, useEffect, useRef, useCallback } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { useTaskStore, Task } from '@/store/taskStore';
import { useCarryStore } from '@/store/carryStore';
import { useDragHandoffStore } from '@/store/dragHandoffStore';

import { formatMinutes } from '@/lib/analytics';
import { useIsMobile } from '@/hooks/use-mobile';
import { getLocalDateKeyFromIso } from '@/utils/taskVisibility';
import { useCurrentTime, formatTime12h } from '@/hooks/useCurrentTime';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';


export function CalendarView() {
  const {
    tasks, routinesEnabled, setEditingTask, generateRecurringInstances,
    setViewMode, setNavigateToDate, setDaySubMode,
    setListReturnZoom, setShowListReturn, completeTask, uncompleteTask,
  } = useTaskStore();
  const isMobile = useIsMobile();
  const { dateStr: today } = useCurrentTime();
  const [currentMonth, setCurrentMonth] = useState(() => new Date(today + 'T12:00:00'));
  const [selectedDate, setSelectedDate] = useState<string | null>(() => today);

  // Swipe state
  const containerRef = useRef<HTMLDivElement>(null);
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);
  const swipeOffsetRef = useRef(0);
  const [swipeOffset, setSwipeOffset] = useState(0);
  const [swiping, setSwiping] = useState(false);
  const swipeAxisRef = useRef<'horizontal' | 'vertical' | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length !== 1) return;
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
        setSwiping(true);
        swipeOffsetRef.current = dx;
        setSwipeOffset(dx);
      }
      if (swipeAxisRef.current === 'vertical' && Math.abs(dy) > 10) {
        e.preventDefault();
        setSwiping(true);
        swipeOffsetRef.current = dy;
        setSwipeOffset(dy);
      }
    };

    const onTouchEnd = (e: TouchEvent) => {
      if (!touchStartRef.current) return;
      const dx = swipeOffsetRef.current;

      if (swipeAxisRef.current === 'horizontal' && Math.abs(dx) > 60) {
        // Swipe right → previous month, swipe left → next month
        if (dx > 0) {
          setCurrentMonth(m => new Date(m.getFullYear(), m.getMonth() - 1));
        } else {
          setCurrentMonth(m => new Date(m.getFullYear(), m.getMonth() + 1));
        }
      }

      if (swipeAxisRef.current === 'vertical') {
        const dy = e.changedTouches[0].clientY - touchStartRef.current.y;
        if (Math.abs(dy) > 60) {
          // Swipe up → next month, swipe down → previous month
          if (dy < 0) {
            setCurrentMonth(m => new Date(m.getFullYear(), m.getMonth() + 1));
          } else {
            setCurrentMonth(m => new Date(m.getFullYear(), m.getMonth() - 1));
          }
        }
      }

      setSwipeOffset(0);
      setSwiping(false);
      swipeOffsetRef.current = 0;
      touchStartRef.current = null;
      swipeAxisRef.current = null;
    };

    el.addEventListener('touchstart', onTouchStart, { passive: true });
    el.addEventListener('touchmove', onTouchMove, { passive: false });
    el.addEventListener('touchend', onTouchEnd, { passive: true });
    return () => {
      el.removeEventListener('touchstart', onTouchStart);
      el.removeEventListener('touchmove', onTouchMove);
      el.removeEventListener('touchend', onTouchEnd);
    };
  }, []);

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

  const filteredTasks = useMemo(() => {
    if (routinesEnabled) return tasks;
    return tasks.filter((t) => t.type !== 'recurring');
  }, [tasks, routinesEnabled]);

  const taskCountByDate = useMemo(() => {
    const counts: Record<string, number> = {};
    filteredTasks.forEach((t) => {
      if (!t.completed) counts[t.date] = (counts[t.date] || 0) + 1;
    });
    return counts;
  }, [filteredTasks]);

  const maxTasks = Math.max(1, ...Object.values(taskCountByDate));

  const selectedTasks = selectedDate
    ? filteredTasks.filter((t) => t.date === selectedDate).sort((a, b) => (a.time || '').localeCompare(b.time || ''))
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


  return (
    <div
      ref={containerRef}
      className={`paper-month mx-auto px-3 sm:px-4 py-4 ${isMobile ? 'min-h-[calc(100vh-8rem)]' : ''}`}
    >
      <div className="paper-month-cal">
      {/* Header */}
      <div className="paper-list-head flex items-center justify-between mb-4">
        <h2 className="paper-list-range">
          {currentMonth.toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}
        </h2>
        <div className="paper-list-nav flex items-center">
          <button
            onClick={() => setCurrentMonth(new Date(currentMonth.getFullYear(), currentMonth.getMonth() - 1))}
            aria-label="Previous month"
          >
            <ChevronLeft size={14} strokeWidth={1.5} />
          </button>
          <button
            onClick={() => { setCurrentMonth(new Date()); setSelectedDate(today); }}
          >
            Today
          </button>
          <button
            onClick={() => setCurrentMonth(new Date(currentMonth.getFullYear(), currentMonth.getMonth() + 1))}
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
      <div className="paper-month-grid grid grid-cols-7">
        {calendarData.map((day, i) => {
          const count = taskCountByDate[day.date] || 0;
          const isToday = day.date === today;
          const isSelected = day.date === selectedDate;

          return (
            <button
              key={i}
              onClick={() => {
                if (isSelected) {
                  // Second tap on selected date → navigate to day view
                  setNavigateToDate(day.date);
                  setViewMode('day');
                  setSelectedDate(null);
                } else {
                  setSelectedDate(day.date);
                }
              }}
              className="paper-month-day"
              data-outside={!day.inMonth || undefined}
              aria-current={isToday ? 'date' : undefined}
              aria-pressed={isSelected}
              aria-label={`${new Date(day.date + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })}${count ? `, ${count} task${count === 1 ? '' : 's'}` : ''}`}
            >
              <span className="paper-month-num">{day.day}</span>
              {count > 0 && <span className="paper-month-count" aria-hidden="true">{count}</span>}
            </button>
          );
        })}
      </div>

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
          >
            <div>
              <div className="paper-month-agenda-head">
                <h3>
                  <span>{new Date(selectedDate + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'long' })}</span>
                  {new Date(selectedDate + 'T12:00:00').toLocaleDateString('en-US', { month: 'long', day: 'numeric' })}
                </h3>
                <button onClick={() => setSelectedDate(null)} className="paper-month-close" aria-label="Close day">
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
