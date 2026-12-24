import { useIsMobile } from '@/hooks/use-mobile';
import { useCreationRange } from '@/hooks/useTimelineCreation';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { DayOverviewProps } from '@/components/DayView';
import { TimelineColumn, type ResizePreview } from '@/components/TimelineColumn';
import { timeToMinutes } from '@/hooks/useCurrentTime';
import { getTaskScheduleTime } from '@/utils/taskVisibility';
import { eventSpansDate, useCalendarStore } from '@/store/calendarStore';
import { calendarEventKey, convertedCalendarEventKeys } from '@/lib/calendarConversion';
import { useTaskStore } from '@/store/taskStore';
import { useScheduledDragStore } from '@/store/scheduledDragStore';
import { computeEffectiveTimelineWindow } from '@/lib/timelineWindow';
import { getScheduleTopOffset, getScheduleViewportHeight, getTimelineScrollContainer, getTimelineScrollTop, scrollTimelineTo } from '@/lib/scheduleViewport';
import { getEffectiveMax, HOTKEY_ZOOM_STEP, isTimelineHotkeyBlocked } from '@/hooks/useTimeScale';
import './splitDay.css';

// Enlarge the touch target without stretching the drawing or shifting the
// grab offset. At most a third of each open gap belongs to either neighbor.
function shortTaskPadding(items: { id?: string; time?: string; duration?: number }[], scale: number) {
  const slots = items.filter(item => item.time).map(({ id, time, duration }) => {
    const top = timeToMinutes(time!) * scale / 60;
    const height = (duration || 30) * scale / 60;
    return { id, top, height, bottom: top + (id ? height : Math.max(14, height)) };
  }).sort((a, b) => a.top - b.top);
  const padding = new Map<string, { above: number; below: number }>();
  let previousEnd = 0;
  slots.forEach(({ id, top, height, bottom }, index) => {
    if (id && height < 36) {
      const extra = Math.min(12, (36 - height) / 2);
      const nextStart = slots[index + 1]?.top ?? Infinity;
      padding.set(id, {
        above: Math.max(0, Math.min(extra, (top - previousEnd) / 3)),
        below: previousEnd > bottom ? 0 : Math.max(0, Math.min(extra, (nextStart - bottom) / 3)),
      });
    }
    previousEnd = Math.max(previousEnd, bottom);
  });
  return padding;
}

export function SplitDay({ tasks, date, nowMinutes, isToday, startHour, endHour }: DayOverviewProps) {
  const grid = useRef<HTMLDivElement>(null);
  const [space, setSpace] = useState(500);
  const { events, calendars, deletedEventIds } = useCalendarStore();
  const converted = convertedCalendarEventKeys(useTaskStore(s => s.tasks));
  const timedEvents = events.filter(e => e.time && !e.isAllDay && eventSpansDate(e, date)
    && calendars.some(c => c.visible && c.google_calendar_id === e.calendarId)
    && !deletedEventIds.includes(e.id) && !converted.has(calendarEventKey(e)));
  const isMobile = useIsMobile();
  const schedule = [
    ...tasks.map(t => ({ id: t.id, time: getTaskScheduleTime(t), duration: t.duration })),
    ...timedEvents.map(e => ({ time: e.time!, duration: e.duration })),
  ];
  const bounds = computeEffectiveTimelineWindow(Math.min(11, startHour), Math.max(13, endHour), schedule);
  const rows = Math.max(12 - bounds.startHour, bounds.endHour - 12);
  const [fit, setFit] = useState(false);
  // Keep the approved spacious layout for short days, but fit longer
  // configured hours without forcing the user to scroll immediately.
  const creation = useCreationRange();
  const resize = useState<ResizePreview | null>(null);
  const [preview] = resize;
  const activeDrag = useScheduledDragStore(s => s.active) || !!preview || (creation[0]?.date === date && !creation[0].editing);
  const preferredScale = Math.max(fit ? 32 : 48, Math.floor(space / rows));
  // All zoom requests operate on the same two panes. A minute is relative to
  // that pane's start, not to a hidden full-day column.
  const [zoom, setZoom] = useState<{ date: string; minute: number; scale: number } | null>(null);
  const zoomed = zoom?.date === date ? zoom : null;
  const desiredScale = Math.max(preferredScale, zoomed?.scale ?? 0);
  const lastScale = useRef(desiredScale);
  if (!activeDrag) lastScale.current = desiredScale;
  const scale = activeDrag ? lastScale.current : desiredScale;
  const touchPadding = isMobile ? shortTaskPadding(schedule, scale) : undefined;
  const listReturnZoom = useTaskStore(s => s.listReturnZoom);
  const setListReturnZoom = useTaskStore(s => s.setListReturnZoom);
  const lastScrolled = useRef<typeof zoom>(null);

  const focusAt = useCallback((minute: number, targetScale?: number) => {
    const maxScale = Math.max(getEffectiveMax(), preferredScale * 2);
    setZoom({
      date,
      minute: Math.max(0, Math.min(1439, minute)),
      scale: activeDrag ? scale : Math.max(preferredScale, Math.min(maxScale, targetScale ?? scale * 1.6)),
    });
  }, [date, preferredScale, scale, activeDrag]);

  const resetZoom = useCallback(() => {
    setZoom(null);
    scrollTimelineTo(0, getTimelineScrollContainer(grid.current));
  }, []);

  // Requests from Focus, Month, Week and Day lists must reveal their slot in
  // Split Day too. Consume the transient store request only after mounting.
  useLayoutEffect(() => {
    if (!listReturnZoom) return;
    const start = timeToMinutes(listReturnZoom.taskTime);
    const end = Math.min(start < 720 ? 720 : 1440, start + listReturnZoom.taskDuration);
    const pad = Math.min(240, Math.max(75, listReturnZoom.taskDuration * 1.5));
    focusAt((start + end) / 2, space / Math.max(1, (end - start + 2 * pad) / 60));
    setListReturnZoom(null);
  }, [listReturnZoom, focusAt, space, setListReturnZoom]);

  useLayoutEffect(() => {
    if (!zoomed || lastScrolled.current === zoomed) return;
    lastScrolled.current = zoomed;
    const el = grid.current;
    if (!el) return;
    const port = getTimelineScrollContainer(el);
    const origin = zoomed.minute < 720 ? bounds.startHour * 60 : 720;
    const focalY = el.getBoundingClientRect().top + (zoomed.minute - origin) / 60 * scale;
    const topOffset = getScheduleTopOffset();
    const viewportH = getScheduleViewportHeight(topOffset);
    scrollTimelineTo(getTimelineScrollTop(port) + focalY - topOffset - viewportH / 2, port);
  }, [zoomed, bounds.startHour, scale]);

  useEffect(() => {
    const focus = () => focusAt(nowMinutes);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || e.altKey || isTimelineHotkeyBlocked(e.metaKey || e.ctrlKey)) return;
      const plus = e.key === '+' || e.key === '=';
      const minus = e.key === '-' || e.key === '_';
      if (!plus && !minus && e.key !== '0') return;
      e.preventDefault();
      if (activeDrag) return;
      const next = scale + (plus ? HOTKEY_ZOOM_STEP : -HOTKEY_ZOOM_STEP);
      if (e.key === '0' || next <= preferredScale) { resetZoom(); return; }
      const from = (zoomed?.minute ?? nowMinutes) < 720 ? bounds.startHour : 12;
      const until = from === 12 ? bounds.endHour : 12;
      const top = getScheduleTopOffset();
      const center = top + getScheduleViewportHeight(top) / 2;
      const relative = (center - (grid.current?.getBoundingClientRect().top ?? center)) / scale;
      focusAt(Math.max(from * 60, Math.min(until * 60 - 1, (from + relative) * 60)), next);
    };
    const frame = () => {
      setFit(true);
      resetZoom();
    };
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('fit-to-tasks', frame);
    window.addEventListener('frame-all', frame);
    window.addEventListener('focus-current', focus);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('fit-to-tasks', frame);
      window.removeEventListener('frame-all', frame);
      window.removeEventListener('focus-current', focus);
    };
  }, [focusAt, nowMinutes, resetZoom, zoomed, scale, preferredScale, activeDrag, bounds.startHour, bounds.endHour]);

  const isZoomed = Boolean(zoomed);
  useLayoutEffect(() => {
    const el = grid.current!;
    const header = document.querySelector('[data-schedule-header]');
    const nav = document.querySelector('.paper-bottom-nav');
    const port = getTimelineScrollContainer(el);
    const measure = () => {
      if (port) {
        // Measure the whole grid from its unscrolled origin inside the port.
        const available = port.getBoundingClientRect().bottom - el.getBoundingClientRect().top - port.scrollTop;
        setSpace(available - 16);
      } else {
        const navRect = nav?.getBoundingClientRect();
        const bottom = navRect?.height ? navRect.top : window.innerHeight;
        setSpace(bottom - (el.getBoundingClientRect().top + window.scrollY) - 12);
      }
    };
    const observer = new ResizeObserver(measure);
    if (header) observer.observe(header);
    if (nav) observer.observe(nav);
    if (port) observer.observe(port);
    window.addEventListener('resize', measure);
    measure();
    return () => { observer.disconnect(); window.removeEventListener('resize', measure); };
  }, [isZoomed]);

  // A spread enlarges the split grid around the touched pane; a pinch resets it.
  const pinchContext = useRef({ startHour: bounds.startHour, scale, focusAt, resetZoom });
  pinchContext.current = { startHour: bounds.startHour, scale, focusAt, resetZoom };
  useLayoutEffect(() => {
    const el = grid.current!;
    let pinch: { distance: number; minutes: number; handled: boolean } | undefined;
    function track(e: TouchEvent) {
      if (e.touches.length !== 2) { pinch = undefined; return; }
      const [a, b] = Array.from(e.touches);
      const distance = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
      const context = pinchContext.current;
      if (!pinch) {
        const rect = el.getBoundingClientRect();
        const morning = a.clientX + b.clientX < rect.left + rect.right;
        const from = morning ? context.startHour : 12;
        const until = morning ? 720 : 1440;
        const hour = from + Math.max(0, (a.clientY + b.clientY - 2 * rect.top) / (2 * context.scale));
        pinch = { distance, minutes: Math.min(until - 1, Math.round(hour * 60)), handled: false };
      } else if (!pinch.handled && distance > pinch.distance + 24) {
        pinch.handled = true;
        context.focusAt(pinch.minutes);
      } else if (!pinch.handled && distance < pinch.distance - 24) {
        pinch.handled = true;
        context.resetZoom();
      }
      if (e.cancelable) e.preventDefault();
    }
    el.addEventListener('touchstart', track, { passive: false });
    el.addEventListener('touchmove', track, { passive: false });
    el.addEventListener('touchend', track);
    el.addEventListener('touchcancel', track);
    return () => {
      el.removeEventListener('touchstart', track);
      el.removeEventListener('touchmove', track);
      el.removeEventListener('touchend', track);
      el.removeEventListener('touchcancel', track);
    };
  }, []);

  // Choose the current task once for the whole date so both visible pieces
  // of a noon-spanning task share the same identity and styling.
  const activeTaskId = isToday ? tasks.find(task => {
    if (task.completed || !task.time) return false;
    const start = timeToMinutes(task.time);
    return nowMinutes >= start && nowMinutes < start + (task.duration || 30);
  })?.id ?? null : null;
  const panes = [
    { label: 'Morning', from: bounds.startHour, until: 12 },
    { label: 'Afternoon', from: 12, until: bounds.endHour },
  ];
  return (
    <div className="split-day">
      <div className="split-day-head">
        {panes.map(({ label, from, until }) => (
          <button type="button" key={label} onClick={() => focusAt((from + until) * 30)}
            title={'Expand ' + label.toLowerCase()}>{label}</button>
        ))}
        {zoomed && <button type="button" className="split-day-reset" onClick={resetZoom}>Exit zoom</button>}
      </div>
      <div className="split-day-grid" ref={grid}>
        {panes.map(({ label, from, until }) => {
          const visibleTasks = tasks.filter(task => {
            if (preview?.id === task.id) {
              const start = timeToMinutes(preview.time);
              const offset = preview.edgeOffsetPx * 60 / scale;
              return start + (preview.edge === 'top' ? offset : 0) < until * 60 &&
                start + preview.duration + (preview.edge === 'bottom' ? offset : 0) > from * 60;
            }
            const time = getTaskScheduleTime(task);
            if (!time) return false;
            const start = timeToMinutes(time);
            return start < until * 60 && start + (task.duration || 30) > from * 60;
          });
          // Both columns use the same full-day origin for pointer/drag calculations.
          // Offset the second viewport to noon without changing any task data.
          return (
            <section key={label} data-timeline-pane={from === 12 ? 'end' : 'start'} aria-label={label} style={{ height: (until - from) * scale }}>
              <div className="split-day-track" style={{ top: (bounds.startHour - from) * scale }}>
                <TimelineColumn touchPadding={touchPadding} sharedResize={resize} sharedCreation={creation} date={date} tasks={visibleTasks} nowMinutes={nowMinutes}
                  isToday={isToday} activeTaskIdOverride={activeTaskId} hourHeight={scale} {...bounds} visibleHours={{ from, until }}
                  onZoomToCluster={(_, targetScale, minute) => focusAt(Math.max(from * 60, Math.min(until * 60 - 1, minute)), targetScale)} />
              </div>
              {until === 12 && <div className="split-day-noon"><span>12 PM</span><span className="split-day-noon-line" /></div>}
            </section>
          );
        })}
      </div>
    </div>
  );
}
