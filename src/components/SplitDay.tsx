import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { DayOverviewProps } from '@/components/DayView';
import { TimelineColumn } from '@/components/TimelineColumn';
import { timeToMinutes } from '@/hooks/useCurrentTime';
import { getTaskScheduleTime } from '@/utils/taskVisibility';
import { eventSpansDate, useCalendarStore } from '@/store/calendarStore';
import { calendarEventKey, convertedCalendarEventKeys } from '@/lib/calendarConversion';
import { useTaskStore } from '@/store/taskStore';
import { useScheduledDragStore } from '@/store/scheduledDragStore';
import { computeEffectiveTimelineWindow } from '@/lib/timelineWindow';
import { getTimelineScrollContainer, scrollTimelineTo } from '@/lib/scheduleViewport';
import './splitDay.css';

export function SplitDay({ tasks, date, nowMinutes, isToday, startHour, endHour, expand }: DayOverviewProps) {
  const grid = useRef<HTMLDivElement>(null);
  const [space, setSpace] = useState(500);
  const { events, calendars, deletedEventIds } = useCalendarStore();
  const converted = convertedCalendarEventKeys(useTaskStore(s => s.tasks));
  const timedEvents = events.filter(e => e.time && !e.isAllDay && eventSpansDate(e, date)
    && calendars.some(c => c.visible && c.google_calendar_id === e.calendarId)
    && !deletedEventIds.includes(e.id) && !converted.has(calendarEventKey(e)));
  const bounds = computeEffectiveTimelineWindow(Math.min(11, startHour), Math.max(13, endHour), [
    ...tasks.map(t => ({ time: getTaskScheduleTime(t), duration: t.duration })),
    ...timedEvents.map(e => ({ time: e.time!, duration: e.duration })),
  ]);
  const rows = Math.max(12 - bounds.startHour, bounds.endHour - 12);
  const [fit, setFit] = useState(false);
  // Keep the approved spacious layout for short days, but fit longer
  // configured hours without forcing the user to scroll immediately.
  const activeDrag = useScheduledDragStore(s => s.active);
  const preferredScale = Math.max(fit ? 32 : 48, Math.floor(space / rows));
  const lastScale = useRef(preferredScale);
  if (!activeDrag) lastScale.current = preferredScale;
  const scale = activeDrag ? lastScale.current : preferredScale;

  useEffect(() => {
    const focus = () => expand(nowMinutes);
    const frame = () => {
      setFit(true);
      scrollTimelineTo(0);
    };
    window.addEventListener('fit-to-tasks', frame);
    window.addEventListener('frame-all', frame);
    window.addEventListener('focus-current', focus);
    return () => {
      window.removeEventListener('fit-to-tasks', frame);
      window.removeEventListener('frame-all', frame);
      window.removeEventListener('focus-current', focus);
    };
  }, [expand, nowMinutes]);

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
  }, []);

  // A spread opens the existing full-width Day timeline at the touched time.
  useLayoutEffect(() => {
    const el = grid.current!;
    let pinch: { distance: number; minutes: number } | undefined;
    function track(e: TouchEvent) {
      if (e.touches.length !== 2) { pinch = undefined; return; }
      const [a, b] = Array.from(e.touches);
      const distance = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
      if (!pinch) {
        const rect = el.getBoundingClientRect();
        const from = a.clientX + b.clientX < rect.left + rect.right ? bounds.startHour : 12;
        const hour = from + Math.max(0, (a.clientY + b.clientY - 2 * rect.top) / (2 * scale));
        pinch = { distance, minutes: Math.min(1439, Math.round(hour * 60)) };
      } else if (distance > pinch.distance + 24) {
        expand(pinch.minutes);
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
  }, [bounds.startHour, expand, scale]);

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
          <button type="button" key={label} onClick={() => expand((from + until - 1) * 30)}
            title={'Expand ' + label.toLowerCase()}>{label}</button>
        ))}
      </div>
      <div className="split-day-grid" ref={grid}>
        {panes.map(({ label, from, until }) => {
          const visibleTasks = tasks.filter(task => {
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
                <TimelineColumn date={date} tasks={visibleTasks} nowMinutes={nowMinutes}
                  isToday={isToday} activeTaskIdOverride={activeTaskId} hourHeight={scale} {...bounds} visibleHours={{ from, until }}
                  onZoomToCluster={cluster => expand(cluster.startMin)} />
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}
