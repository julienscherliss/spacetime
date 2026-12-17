import { useMemo, useState } from 'react';
import { useCalendarStore, eventSpansDate, type CalendarEvent } from '@/store/calendarStore';
import { useTaskStore } from '@/store/taskStore';
import { calendarEventKey, convertedCalendarEventKeys } from '@/lib/calendarConversion';

interface AllDayEventStripProps {
  dates: string[];
  compact?: boolean;
}

const COLLAPSED_ROWS = 3;

function layoutEvents(events: CalendarEvent[], dates: string[]) {
  const spans = events.flatMap(event => {
    const start = dates.findIndex(date => eventSpansDate(event, date));
    if (start < 0) return [];
    let end = start;
    while (end + 1 < dates.length && eventSpansDate(event, dates[end + 1])) end++;
    return [{ event, start, end }];
  });

  // Place each clipped span once. Non-overlapping events share a row, so
  // a busy week only collapses when more than three events actually overlap.
  const rowEnds: number[] = [];
  return spans.sort((a, b) => a.start - b.start || b.end - a.end).map(span => {
    const freeRow = rowEnds.findIndex(end => end < span.start);
    const row = freeRow < 0 ? rowEnds.length : freeRow;
    rowEnds[row] = span.end;
    return { ...span, row };
  });
}

export function AllDayEventStrip({ dates, compact = false }: AllDayEventStripProps) {
  const tasks = useTaskStore((s) => s.tasks);
  const events = useCalendarStore((s) => s.events);
  const calendars = useCalendarStore((s) => s.calendars);
  const completedEventIds = useCalendarStore((s) => s.completedEventIds);
  const deletedEventIds = useCalendarStore((s) => s.deletedEventIds);
  const setEditingEvent = useCalendarStore((s) => s.setEditingEvent);

  const visible = useMemo(() => {
    const visibleIds = new Set(calendars.filter(c => c.visible).map(c => c.google_calendar_id));
    const converted = convertedCalendarEventKeys(tasks);
    return events.filter(event => event.isAllDay && visibleIds.has(event.calendarId)
      && !deletedEventIds.includes(event.id) && !converted.has(calendarEventKey(event)));
  }, [events, deletedEventIds, calendars, tasks]);

  const [expandedRange, setExpandedRange] = useState<string | null>(null);
  const range = dates.join(',');
  const expanded = expandedRange === range;
  const spans = layoutEvents(visible, dates);
  if (!spans.length) return null;
  const hiddenCount = spans.filter(span => span.row >= COLLAPSED_ROWS).length;

  return (
    <div className="paper-all-day" role="group" aria-label="All day" data-compact={compact}>
      <span aria-hidden="true" className="paper-all-day-label font-mono">All day</span>
      <div className="paper-all-day-rows" style={{ gridTemplateColumns: `repeat(${dates.length}, minmax(0, 1fr))` }}>
        {spans.map(({ event, start, end, row }) => (
          (expanded || row < COLLAPSED_ROWS) && (
            <button
              key={calendarEventKey(event)}
              type="button"
              title={event.title}
              className="paper-all-day-event"
              data-completed={completedEventIds.includes(event.id)}
              onClick={() => setEditingEvent(event.id)}
              style={{ gridColumn: `${start + 1} / ${end + 2}`, gridRow: row + 1 }}
            >
              <span>{event.title}</span>
            </button>
          )
        ))}
        {hiddenCount > 0 && (
          <button
            type="button"
            className="paper-all-day-more"
            aria-expanded={expanded}
            onClick={() => setExpandedRange(expanded ? null : range)}
          >
            {expanded ? 'Show less' : `+${hiddenCount} more`}
          </button>
        )}
      </div>
    </div>
  );
}
