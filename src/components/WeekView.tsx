import { TASK_PRESS_SLOP, TOUCH_DRAG_HOLD_MS } from '@/lib/taskPress';
import { useScheduleMotion } from '@/hooks/useScheduleMotion';
import { ScheduleRail } from './ScheduleRail';
import { LimboPreview } from './LimboPreview';
import { useWeekPosition } from '@/hooks/useWeekPosition';
import { getScheduleTopOffset, getScheduleViewportHeight, getTimelineMinScale, getTimelineContentTop, getTimelineScrollTop, getTimelineScrollContainer, scrollTimelineTo } from '@/lib/scheduleViewport';
import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { useTrackpadSwipe } from '@/hooks/useTrackpadSwipe';
import { useTouchDragStore } from '@/store/touchDragStore';
import { useScheduledDragStore } from '@/store/scheduledDragStore';
import { useCarryStore } from '@/store/carryStore';
import { motion } from 'framer-motion';
import { useTaskStore } from '@/store/taskStore';
import { useCalendarStore } from '@/store/calendarStore';
import { useCurrentTime } from '@/hooks/useCurrentTime';
import { WeekGrid, WeekDayHeaders, useWeekDays } from '@/components/WeekGrid';
import { BlockedModal } from '@/components/BlockedModal';
import { useTimeScale, useTimelineZoomActions, animatePinchZoom, getEffectiveMax } from '@/hooks/useTimeScale';
import { ChevronLeft, ChevronRight, X, ChevronsRight } from 'lucide-react';
import { FitViewButton } from '@/components/FitViewButton';
import { useIsMobile } from '@/hooks/use-mobile';
import { AllDayEventStrip } from '@/components/AllDayEventStrip';
import { START_HOUR, HOURS, setEffectiveTimelineHours } from '@/components/TimelineColumn';
import { TaskCluster } from '@/utils/taskClustering';
import { useTimezoneStore } from '@/store/timezoneStore';
import { shouldShowScheduledTask } from '@/utils/taskVisibility';
import { computeEffectiveTimelineWindow } from '@/lib/timelineWindow';
import { useEmptyCalendarHint } from '@/lib/emptyCalendarHint';
import { EmptyCalendarHint } from '@/components/EmptyCalendarHint';

export function WeekView() {
  const { tasks, routinesEnabled, generateRecurringInstances } = useTaskStore();
  const dayStartHour = useTaskStore((s) => s.dayStartHour);
  const dayEndHour = useTaskStore((s) => s.dayEndHour);
  const scheduledDragActive = useScheduledDragStore((s) => s.active);
  const scheduledDragTargetDate = useScheduledDragStore((s) => s.targetDate);
  const scheduledDragMinutes = useScheduledDragStore((s) => s.currentMinutes);
  const scheduledDragDuration = useScheduledDragStore((s) => s.duration);
  const scheduledDragExpandedStart = useScheduledDragStore((s) => s.expandedStartHour);
  const scheduledDragExpandedEnd = useScheduledDragStore((s) => s.expandedEndHour);
  const { minutes: nowMinutes, dateStr: today } = useCurrentTime(15000);
  const scrollRef = useRef<HTMLDivElement>(null);
  const isMobile = useIsMobile();
  const {weekOffset, setWeekOffset, dayShift, setDayShift} = useWeekPosition(isMobile);
  const showCompletedTasks = useTimezoneStore((s) => s.showCompletedTasks);

  const touchStartRef = useRef<{ x: number; y: number; edgeStart?: number; dx?: number } | null>(null);
  const [swipeOffset, setSwipeOffset] = useState(0);
  const [swiping, setSwiping] = useState(false);

  const dayCount = isMobile ? 3 : 7;
  const week = useWeekDays(weekOffset, today, dayCount, dayShift);
  const dateMotion = useScheduleMotion(week[0]?.date ?? '', 'date');
  const visibleDateList = useMemo(() => week.map((d) => d.date), [week]);
  const visibleDateSet = useMemo(() => new Set(visibleDateList), [visibleDateList]);
  const visibleTasks = tasks.filter(t =>
    visibleDateSet.has(t.date) && shouldShowScheduledTask(t, { showCompleted: showCompletedTasks, routinesEnabled })
  );
  const activeDragForView = scheduledDragActive && scheduledDragTargetDate && visibleDateSet.has(scheduledDragTargetDate)
    ? {
        minutes: scheduledDragMinutes,
        duration: scheduledDragDuration,
        expandedStartHour: scheduledDragExpandedStart,
        expandedEndHour: scheduledDragExpandedEnd,
      }
    : null;
  const effectiveWindow = computeEffectiveTimelineWindow(dayStartHour, dayEndHour, visibleTasks, activeDragForView);
  setEffectiveTimelineHours(effectiveWindow.startHour, effectiveWindow.endHour);

  const { visible: showEmptyHint, handleGridInteract } = useEmptyCalendarHint({
    isEmpty: visibleTasks.length === 0,
    tasks,
    today,
    viewKey: `${week[0]?.date ?? ''}:${dayShift}`,
  });

  const getMinScale = useCallback(
    () => getTimelineMinScale(HOURS.length, scrollRef.current, getEffectiveMax()),
    [],
  );

  const {
    hourHeight, minScale, setScale, resetZoom,
    bindScrollZoom, bindPinchZoom,
  } = useTimeScale('week', getMinScale, effectiveWindow.endHour - effectiveWindow.startHour, scrollRef);

  // Cluster zoom state
  const [clusterZoomed, setClusterZoomed] = useState(false);
  const preClusterScaleRef = useRef<number | null>(null);
  const preClusterScrollRef = useRef<number | null>(null);
  const zoomCancelRef = useRef<(() => void) | null>(null);

  const getTimelineDocTop = useCallback(() => {
    if (!scrollRef.current) return 0;
    return getTimelineContentTop(scrollRef.current);
  }, []);

  const handleZoomToCluster = useCallback((cluster: TaskCluster, targetHourHeight: number, scrollToMin: number) => {
    zoomCancelRef.current?.();

    preClusterScaleRef.current = hourHeight;
    preClusterScrollRef.current = getTimelineScrollTop();

    const stickyOffset = getScheduleTopOffset();
    const viewportH = getScheduleViewportHeight(stickyOffset);

    setClusterZoomed(true);

    zoomCancelRef.current = animatePinchZoom({
      fromScale: hourHeight,
      toScale: targetHourHeight,
      focalMin: scrollToMin,
      focalViewportY: stickyOffset + viewportH / 2,
      timelineDocTop: getTimelineDocTop(),
      duration: 300,
      setScale,
      minScale,
      onComplete: () => { zoomCancelRef.current = null; },
    });
  }, [hourHeight, minScale, setScale, getTimelineDocTop]);

  const handleExitClusterZoom = useCallback(() => {
    zoomCancelRef.current?.();

    if (preClusterScaleRef.current === null) {
      setClusterZoomed(false);
      return;
    }
    const restoreScale = preClusterScaleRef.current;
    const restoreScroll = preClusterScrollRef.current ?? 0;

    const stickyOffset = getScheduleTopOffset();
    const viewportH = getScheduleViewportHeight(stickyOffset);
    const timelineDocTop = getTimelineDocTop();
    const centerDocY = restoreScroll + stickyOffset + viewportH / 2;
    const centerMin = START_HOUR * 60 + ((centerDocY - timelineDocTop) / restoreScale) * 60;

    zoomCancelRef.current = animatePinchZoom({
      fromScale: hourHeight,
      toScale: restoreScale,
      focalMin: centerMin,
      focalViewportY: stickyOffset + viewportH / 2,
      timelineDocTop,
      duration: 300,
      setScale,
      minScale,
      onComplete: () => {
        zoomCancelRef.current = null;
        setClusterZoomed(false);
        preClusterScaleRef.current = null;
        preClusterScrollRef.current = null;
      },
    });
  }, [hourHeight, minScale, setScale, getTimelineDocTop]);

  const { handleZoomToSlot } = useTimelineZoomActions({
    hourHeight,
    minScale,
    setScale,
    getTimelineDocTop,
    visibleDates: visibleDateList,
    zoomCancelRef,
  });

  useEffect(() => {
    const start = week[0]?.date;
    const end = week[week.length - 1]?.date;
    if (start && end) {
      generateRecurringInstances(start, end);
    }
  }, [week, generateRecurringInstances]);

  const { connected, calendars, fetchEvents } = useCalendarStore();
  useEffect(() => {
    const start = week[0]?.date;
    const end = week[week.length - 1]?.date;
    if (connected && start && end) fetchEvents(start, end);
  }, [week, connected, calendars, fetchEvents]);

  // Bind zoom gestures to the timeline scrollport on desktop, page on mobile
  useEffect(() => {
    const el = getTimelineScrollContainer(scrollRef.current) ?? document.documentElement;
    const cleanScroll = bindScrollZoom(el);
    const cleanPinch = bindPinchZoom(el);
    return () => { cleanScroll?.(); cleanPinch?.(); };
  }, [bindScrollZoom, bindPinchZoom, isMobile]);

  // Trackpad horizontal swipe for week navigation
  const weekContainerRef = useRef<HTMLDivElement>(null);
  useTrackpadSwipe({
    direction: 'horizontal',
    containerRef: weekContainerRef,
    threshold: 200,
    onSwipePositive: useCallback(() => setWeekOffset(o => o - 1), []),
    onSwipeNegative: useCallback(() => setWeekOffset(o => o + 1), []),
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

  const handleTouchStart = useCallback((e: React.TouchEvent) => {
    const carried = useCarryStore.getState().carried;
    carryAtTouchStart.current = carried?.fromTime ? carried.taskId : null;
    if (e.touches.length !== 1 || isNavigationGestureBlocked(e.target)) {
      resetSwipeGesture();
      return;
    }
    touchStartRef.current = {
      x: e.touches[0].clientX, y: e.touches[0].clientY,
      edgeStart: (e.target as Element).closest('[data-task-resize]') ? Date.now() : undefined,
    };
  }, [isNavigationGestureBlocked, resetSwipeGesture]);

  const handleTouchMove = useCallback((e: React.TouchEvent) => {
    if (e.defaultPrevented || isNavigationGestureBlocked(e.target)) {
      resetSwipeGesture();
      return;
    }
    const start = touchStartRef.current;
    if (!start || e.touches.length !== 1) return;
    const dx = e.touches[0].clientX - start.x;
    const dy = e.touches[0].clientY - start.y;
    // A vertical scroll or an armed edge owns the rest of the gesture,
    // even if the finger later travels horizontally across several days.
    if (start.dx === undefined) {
      if (start.edgeStart !== undefined && Date.now() - start.edgeStart >= TOUCH_DRAG_HOLD_MS) return resetSwipeGesture();
      if (Math.hypot(dx, dy) < TASK_PRESS_SLOP) return;
      if (Math.abs(dx) <= Math.abs(dy)) return resetSwipeGesture();
    }
    start.dx = dx;
    setSwiping(true);
    setSwipeOffset(dx);
  }, [isNavigationGestureBlocked, resetSwipeGesture]);

  const handleTouchEnd = useCallback((e: React.TouchEvent) => {
    if (e.defaultPrevented || isNavigationGestureBlocked(e.target)) {
      resetSwipeGesture();
      return;
    }
    const dx = touchStartRef.current?.dx ?? 0;
    if (Math.abs(dx) > 60) {
      if (dx > 0) {
        setWeekOffset(o => o - 1);
      } else {
        setWeekOffset(o => o + 1);
      }
    }
    resetSwipeGesture();
  }, [isNavigationGestureBlocked, resetSwipeGesture, setWeekOffset]);

  const goToCurrentWeek = () => { setWeekOffset(0); setDayShift(0); };
  const isCurrentWeek = weekOffset === 0;

  // Week range label, e.g. "Jun 16 – Jun 22"
  const weekRangeLabel = (() => {
    if (week.length === 0) return '';
    const startDate = new Date(week[0].date + 'T12:00:00');
    const endDate = new Date(week[week.length - 1].date + 'T12:00:00');
    const startMonth = startDate.toLocaleDateString('en-US', { month: 'short' });
    const endMonth = endDate.toLocaleDateString('en-US', { month: 'short' });
    const startDay = startDate.getDate();
    const endDay = endDate.getDate();
    return startMonth === endMonth
      ? `${startMonth} ${startDay} – ${endDay}`
      : `${startMonth} ${startDay} – ${endMonth} ${endDay}`;
  })();

  // Navigation controls placed in the sticky header gutter
  return (
    <div
      ref={weekContainerRef}
      className="paper-schedule paper-week w-full px-2 sm:px-3 lg:px-4"
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      onTouchCancel={resetSwipeGesture}
    >
      {!isMobile && <ScheduleRail start={week[0].date} end={week[week.length-1].date}
        previous={() => setWeekOffset(o => o - 1)} next={() => setWeekOffset(o => o + 1)}
        today={goToCurrentWeek} shift={() => setDayShift(s => s === 0 ? 3 : 0)} shifted={dayShift !== 0}/>}
      <div className="paper-grid pt-[env(safe-area-inset-top)] md:pt-0">
      {/* Sticky header: title row + weekday headers pinned together */}
      <div data-schedule-header className="sticky top-[env(safe-area-inset-top)] sm:top-12 z-30 bg-background border-b border-border/30">
        <div className="paper-date py-3 flex items-center justify-between gap-2">
          <h2 className="text-base sm:text-lg font-display font-bold text-foreground tracking-tight truncate">
            {weekRangeLabel}
          </h2>
          <div className="flex items-center gap-1 shrink-0">
            <button
              onClick={() => setWeekOffset(o => o - 1)}
              className="p-2 rounded-sm border border-border text-muted-foreground hover:text-foreground transition-colors"
            >
              <ChevronLeft size={14} strokeWidth={1.5} />
            </button>
            <button
              onClick={goToCurrentWeek}
              className={`px-2.5 py-1.5 rounded-sm border border-border text-[10px] font-mono tracking-widest transition-colors ${
                isCurrentWeek ? 'text-primary' : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              Today
            </button>
            {!isMobile && (
              <button
                onClick={() => setDayShift(s => (s === 0 ? 3 : 0))}
                title={dayShift === 0 ? 'Shift forward 3 days' : 'Shift back 3 days'}
                aria-label={dayShift === 0 ? 'Shift forward 3 days' : 'Shift back 3 days'}
                className={`p-2 rounded-sm border border-border transition-colors ${
                  dayShift !== 0 ? 'text-primary' : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                <ChevronsRight size={14} strokeWidth={1.5} />
              </button>
            )}
            <button
              onClick={() => setWeekOffset(o => o + 1)}
              className="p-2 rounded-sm border border-border text-muted-foreground hover:text-foreground transition-colors"
            >
              <ChevronRight size={14} strokeWidth={1.5} />
            </button>
          </div>
        </div>
        <div className="flex items-center justify-between">
          <div className="flex-1 min-w-0">
            <WeekDayHeaders
              weekOffset={weekOffset}
              today={today}
              compact={isMobile}
              dayCount={dayCount}
              dayShift={dayShift}
              controls={null}
            />
          </div>
          <div className="paper-fit flex items-center gap-1 pr-1 shrink-0 self-center">
            {clusterZoomed && (
              <button
                onClick={handleExitClusterZoom}
                className="flex items-center gap-1 px-2 py-1 rounded-md bg-muted/60 border border-border/40 text-[10px] font-mono text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
              >
                <X size={10} />
                <span className="tracking-wider">EXIT ZOOM</span>
              </button>
            )}
            <FitViewButton
              tasks={visibleTasks}
              scrollRef={scrollRef as React.RefObject<HTMLElement>}
              hourHeight={hourHeight}
              minScale={minScale}
              setScale={setScale}
              resetZoom={resetZoom}
              nowMinutes={nowMinutes}
              hideButton={isMobile}
            />
          </div>
        </div>
        {isMobile && <LimboPreview compact />}
        {/* Keep all-day events with the pinned header so it cannot cover them on scroll. */}
        <div className="max-h-[28dvh] overflow-y-auto overscroll-contain">
          <AllDayEventStrip dates={week.map((day) => day.date)} compact={isMobile} />
        </div>
      </div>

      {/* On desktop, only the hourly grid scrolls. Mobile retains page scrolling. */}
      <div ref={dateMotion} className="paper-timeline-scroll" data-timeline-scroll={isMobile ? undefined : ''} tabIndex={isMobile ? undefined : 0} role={isMobile ? undefined : 'region'} aria-label={isMobile ? undefined : 'Hourly timeline'}>
      <div
        ref={scrollRef}
        className="relative"
        onPointerDown={(e) => {
          const target = e.target as HTMLElement;
          if (!target.closest('button, input, textarea, a')) {
            handleGridInteract();
          }
        }}
        style={{
          transform: swiping ? `translateX(${swipeOffset * 0.2}px)` : 'none',
          overflow: swiping ? 'hidden' : 'visible',
          isolation: 'isolate',
        }}
      >
        <WeekGrid
          weekOffset={weekOffset}
          today={today}
          nowMinutes={nowMinutes}
          hourHeight={hourHeight}
          routinesEnabled={routinesEnabled}
          compact={isMobile}
          dayCount={dayCount}
          dayShift={dayShift}
          startHour={effectiveWindow.startHour}
          endHour={effectiveWindow.endHour}
          onZoomToCluster={handleZoomToCluster}
          onZoomToSlot={handleZoomToSlot}
        />
        <EmptyCalendarHint visible={showEmptyHint} isMobile={isMobile} compactGutter={isMobile} />
      </div>
      </div>

      </div>
      <BlockedModal taskId="" open={false} onClose={() => {}} />
    </div>
  );
}
