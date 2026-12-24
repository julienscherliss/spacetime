import { HuntGuide } from '@/tutorial/HuntGuide';
import { usePracticeBlock } from '@/tutorial/usePracticeBlock';
import { useTutorialStore } from '@/tutorial/tutorialStore';
import { useScheduleMotion } from '@/hooks/useScheduleMotion';
import { SplitDay } from './SplitDay';
import { ScheduleRail } from './ScheduleRail';
import { LimboPreview } from './LimboPreview';
import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { useTrackpadSwipe } from '@/hooks/useTrackpadSwipe';
import { useTaskStore, Task } from '@/store/taskStore';
import { useTimezoneStore } from '@/store/timezoneStore';
import { getLocalDateKeyFromIso, getLocalTimeKeyFromIso, isTaskScheduledForDate, shouldShowScheduledTask } from '@/utils/taskVisibility';
import { useLibraryStore } from '@/store/libraryStore';
import { useCalendarStore } from '@/store/calendarStore';
import { useTouchDragStore } from '@/store/touchDragStore';
import { useScheduledDragStore } from '@/store/scheduledDragStore';
import { useCarryStore } from '@/store/carryStore';
import { useCurrentTime } from '@/hooks/useCurrentTime';
import { setEffectiveTimelineHours } from '@/components/TimelineColumn';
import { BlockedModal } from '@/components/BlockedModal';
import { ChevronLeft, ChevronRight, CornerUpLeft } from 'lucide-react';
import { useIsMobile } from '@/hooks/use-mobile';
import { AllDayEventStrip } from '@/components/AllDayEventStrip';
import { LibraryEditModal } from '@/components/LibraryEditModal';
import { computeEffectiveTimelineWindow } from '@/lib/timelineWindow';
import { useEmptyCalendarHint } from '@/lib/emptyCalendarHint';
import { EmptyCalendarHint } from '@/components/EmptyCalendarHint';

function addDaysToDate(dateStr: string, days: number): string {
  const d = new Date(dateStr + 'T12:00:00');
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export interface DayOverviewProps {
  tasks: Task[];
  date: string;
  nowMinutes: number;
  isToday: boolean;
  startHour: number;
  endHour: number;
}

export function DayView() {
  const { tasks, routinesEnabled, generateRecurringInstances, navigateToDate, setNavigateToDate,
    currentDate, setCurrentDate,
    showListReturn, setShowListReturn, setDaySubMode } = useTaskStore();
  const libraryItems = useLibraryStore((s) => s.items);
  const dayStartHour = useTaskStore((s) => s.dayStartHour);
  const dayEndHour = useTaskStore((s) => s.dayEndHour);
  const scheduledDragActive = useScheduledDragStore((s) => s.active);
  const scheduledDragTargetDate = useScheduledDragStore((s) => s.targetDate);
  const scheduledDragMinutes = useScheduledDragStore((s) => s.currentMinutes);
  const scheduledDragDuration = useScheduledDragStore((s) => s.duration);
  const scheduledDragExpandedStart = useScheduledDragStore((s) => s.expandedStartHour);
  const scheduledDragExpandedEnd = useScheduledDragStore((s) => s.expandedEndHour);
  const showCompletedSetting = useTimezoneStore((s) => s.showCompletedTasks);
  const isMobile = useIsMobile();
  const { minutes: nowMinutes, dateStr: today } = useCurrentTime(15000);
  const [selectedDate, _setSelectedDate] = useState(navigateToDate || currentDate || today);
  const dateMotion = useScheduleMotion(selectedDate, 'date');
  const completedLibraryTasks = useMemo(() => {
    if (!showCompletedSetting) return [] as Task[];
    return libraryItems
      .filter((item) => item.completed && item.completedAt && getLocalDateKeyFromIso(item.completedAt) === selectedDate)
      .map((item) => ({
        id: `lib:${item.id}`,
        title: item.title,
        description: item.note || '',
        category: item.category || '',
        subtasks: item.subtasks as any,
        attachments: item.attachments as any,
        type: 'one-time' as const,
        priority: 0 as const,
        originalPriority: 0 as const,
        date: getLocalDateKeyFromIso(item.completedAt!) || selectedDate,
        time: getLocalTimeKeyFromIso(item.completedAt!),
        duration: item.defaultDuration || 30,
        completed: true,
        createdAt: item.createdAt,
        moveCount: 0,
        archivedAt: item.completedAt!,
        archiveReason: 'completed' as const,
        icon: item.icon,
      }));
  }, [libraryItems, selectedDate, showCompletedSetting]);
  const dayTasks = [
    ...tasks.filter((t) => isTaskScheduledForDate(t, selectedDate) &&
    !t.groupId && // hide Group children — they live inside the Group block
    shouldShowScheduledTask(t, { showCompleted: showCompletedSetting, routinesEnabled })),
    ...completedLibraryTasks,
  ];
  const guideActive = useTutorialStore(s => s.active);
  const practice = usePracticeBlock(selectedDate, today, dayStartHour, dayEndHour, dayTasks);
  const activeDragForView = scheduledDragActive && scheduledDragTargetDate === selectedDate
    ? {
        minutes: scheduledDragMinutes,
        duration: scheduledDragDuration,
        expandedStartHour: scheduledDragExpandedStart,
        expandedEndHour: scheduledDragExpandedEnd,
      }
    : null;
  const effectiveWindow = computeEffectiveTimelineWindow(dayStartHour, dayEndHour, dayTasks, activeDragForView);
  setEffectiveTimelineHours(effectiveWindow.startHour, effectiveWindow.endHour);

  const selectedDateRef = useRef(selectedDate);
  const setSelectedDate = useCallback((dateOrFn: string | ((prev: string) => string)) => {
    const next = typeof dateOrFn === 'function' ? dateOrFn(selectedDateRef.current) : dateOrFn;
    selectedDateRef.current = next;
    _setSelectedDate(next);
    // Store updates must happen in the event/effect, not a React state updater
    // which React can execute while rendering another subscribed component.
    setCurrentDate(next);
  }, [setCurrentDate]);

  useEffect(() => {
    if (navigateToDate) {
      setSelectedDate(navigateToDate);
      setNavigateToDate(null);
    }
  }, [navigateToDate, setNavigateToDate, setSelectedDate]);

  // Swipe state
  const touchStartRef = useRef<{ x: number; y: number; time: number; horizontal?: boolean; dx?: number } | null>(null);
  const [swipeOffset, setSwipeOffset] = useState(0);
  const [swiping, setSwiping] = useState(false);

  useEffect(() => {
    generateRecurringInstances(selectedDate, selectedDate);
  }, [selectedDate, generateRecurringInstances]);

  const { connected, calendars, fetchEvents } = useCalendarStore();
  useEffect(() => {
    if (connected) fetchEvents(selectedDate, selectedDate);
  }, [selectedDate, connected, calendars, fetchEvents]);
  // Trackpad horizontal swipe for day navigation
  const dayContainerRef = useRef<HTMLDivElement>(null);
  useTrackpadSwipe({
    direction: 'horizontal',
    containerRef: dayContainerRef,
    threshold: 200,
    onSwipePositive: useCallback(() => setSelectedDate(d => addDaysToDate(d, -1)), []),
    onSwipeNegative: useCallback(() => setSelectedDate(d => addDaysToDate(d, 1)), []),
  });

  const resetSwipeGesture = useCallback(() => {
    setSwipeOffset(0);
    setSwiping(false);
    touchStartRef.current = null;
  }, []);

  // A fresh swipe can change dates while carrying a scheduled task.
  // The original pickup press itself must never navigate.
  const carryAtTouchStart = useRef<string | null>(null);
  const isNavigationGestureBlocked = useCallback((target?: EventTarget | null) => {
    const el = target as HTMLElement | null;
    if (el?.closest('button, input, textarea, select, [data-touch-ignore]')) {
      return true;
    }

    const scheduledDrag = useScheduledDragStore.getState();
    return Boolean(
      useTouchDragStore.getState().dragging ||
      (useCarryStore.getState().carried?.taskId ?? null) !== carryAtTouchStart.current ||
      scheduledDrag.active
    );
  }, []);

  // Swipe gesture handlers
  const handleTouchStart = useCallback((e: React.TouchEvent) => {
    const carried = useCarryStore.getState().carried;
    carryAtTouchStart.current = carried?.fromTime ? carried.taskId : null;
    if (e.touches.length !== 1 || isNavigationGestureBlocked(e.target)) {
      resetSwipeGesture();
      return;
    }
    touchStartRef.current = {
      x: e.touches[0].clientX,
      y: e.touches[0].clientY,
      time: Date.now(),
    };
  }, [isNavigationGestureBlocked, resetSwipeGesture]);

  const handleTouchMove = useCallback((e: React.TouchEvent) => {
    if (e.defaultPrevented || isNavigationGestureBlocked(e.target)) {
      resetSwipeGesture();
      return;
    }
    if (!touchStartRef.current || e.touches.length !== 1) return;
    const dx = e.touches[0].clientX - touchStartRef.current.x;
    const dy = e.touches[0].clientY - touchStartRef.current.y;
    const start = touchStartRef.current;
    if (!start.horizontal) {
      if (Math.hypot(dx, dy) < 8) return;
      if (Math.abs(dx) <= Math.abs(dy)) return resetSwipeGesture();
      start.horizontal = true;
    }
    start.dx = dx;
    if (start.horizontal) {
      setSwiping(true);
      setSwipeOffset(dx);
    }
  }, [isNavigationGestureBlocked, resetSwipeGesture]);

  const handleTouchEnd = useCallback((e: React.TouchEvent) => {
    if (e.defaultPrevented || isNavigationGestureBlocked(e.target)) {
      resetSwipeGesture();
      return;
    }
    if (!touchStartRef.current) return;
    const threshold = 60;
    const dx = touchStartRef.current.dx ?? 0;
    if (Math.abs(dx) > threshold) {
      if (dx > 0) {
        setSelectedDate(d => addDaysToDate(d, -1));
      } else {
        setSelectedDate(d => addDaysToDate(d, 1));
      }
    }
    resetSwipeGesture();
  }, [isNavigationGestureBlocked, resetSwipeGesture, swipeOffset]);

  const goToToday = () => setSelectedDate(today);

  const isToday = selectedDate === today;

  const { visible: showEmptyHint, handleGridInteract } = useEmptyCalendarHint({
    isEmpty: dayTasks.length === 0,
    tasks,
    today,
    viewKey: selectedDate,
  });

  return (
    <div
      ref={dayContainerRef}
      className="paper-schedule paper-day mx-auto px-3 sm:px-4"
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      onTouchCancel={resetSwipeGesture}
    >
      {!isMobile && <ScheduleRail start={selectedDate}
        previous={() => setSelectedDate(d => addDaysToDate(d, -1))}
        next={() => setSelectedDate(d => addDaysToDate(d, 1))} today={goToToday}/>}
      <div className="paper-grid pt-[env(safe-area-inset-top)] md:pt-0">
      {/* Sticky header: title + controls pinned together */}
      <div data-schedule-header className="sticky top-[env(safe-area-inset-top)] sm:top-12 z-30 bg-background border-b border-border/30">
        <div className="paper-date py-3 flex items-center justify-between gap-2">
          <h2 className="text-base sm:text-lg font-display font-bold text-foreground tracking-tight truncate">
            {new Date(selectedDate + 'T12:00:00').toLocaleDateString('en-US', {
              weekday: 'long',
              month: 'long',
              day: 'numeric',
            })}
          </h2>
          <div className="flex items-center gap-1 shrink-0">
            <button
              onClick={() => setSelectedDate(d => addDaysToDate(d, -1))}
              className="p-2 rounded-sm border border-border text-muted-foreground hover:text-foreground transition-colors"
            >
              <ChevronLeft size={14} strokeWidth={1.5} />
            </button>
            <button
              onClick={goToToday}
              className={`px-2.5 py-1.5 rounded-sm border border-border text-[10px] font-mono tracking-widest transition-colors ${
                isToday ? 'text-primary' : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              Today
            </button>
            <button
              onClick={() => setSelectedDate(d => addDaysToDate(d, 1))}
              className="p-2 rounded-sm border border-border text-muted-foreground hover:text-foreground transition-colors"
            >
              <ChevronRight size={14} strokeWidth={1.5} />
            </button>
          </div>
        </div>

        <HuntGuide date={selectedDate} today={today} mobile={isMobile} navigate={setSelectedDate} hasBlock={!!practice} tasks={dayTasks} />
        <div className="paper-fit flex items-center gap-1">
          {showListReturn && (
            <button
              onClick={() => {
                setShowListReturn(false);
                setDaySubMode('list');
              }}
              className="flex items-center gap-1 px-2 py-1 rounded-md bg-muted/60 border border-border/40 text-[10px] font-mono text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
            >
              <CornerUpLeft size={10} />
              <span className="tracking-wider">LIST</span>
            </button>
          )}
        </div>
        {isMobile && <LimboPreview compact />}
        {/* Keep all-day events with the pinned header so it cannot cover them on scroll. */}
        <div className="max-h-[28dvh] overflow-y-auto overscroll-contain">
          <AllDayEventStrip dates={[selectedDate]} />
        </div>
      </div>

      {/* On desktop, only the hourly grid scrolls. Mobile retains page scrolling. */}
      <div ref={dateMotion} className="paper-timeline-scroll" data-timeline-scroll={isMobile ? undefined : ''} tabIndex={isMobile ? undefined : 0} role={isMobile ? undefined : 'region'} aria-label={isMobile ? undefined : 'Hourly timeline'}>
      <div
        className="relative"
        onPointerDown={(e) => {
          const target = e.target as HTMLElement;
          if (!target.closest('button, input, textarea, a')) {
            handleGridInteract();
          }
        }}
        style={{
          transform: swiping ? `translateX(${swipeOffset * 0.3}px)` : 'none',
          overflow: swiping ? 'hidden' : 'visible',
          isolation: 'isolate',
        }}
      >
        <SplitDay date={selectedDate} tasks={practice ? [...dayTasks, practice] : dayTasks} nowMinutes={nowMinutes} isToday={isToday}
          startHour={effectiveWindow.startHour} endHour={effectiveWindow.endHour} />
        <EmptyCalendarHint visible={showEmptyHint && !guideActive} isMobile={isMobile} />
      </div>
      </div>

      </div>

      <BlockedModal taskId="" open={false} onClose={() => {}} />
      <TimelineLibraryEditPortal />
    </div>
  );
}

function TimelineLibraryEditPortal() {
  const editingItemId = useLibraryStore((s) => s.editingItemId);
  const setEditingItemId = useLibraryStore((s) => s.setEditingItemId);
  const item = useLibraryStore((s) =>
    editingItemId ? s.items.find((i) => i.id === editingItemId) ?? null : null
  );
  if (!item) return null;
  return <LibraryEditModal item={item} onClose={() => setEditingItemId(null)} />;
}
