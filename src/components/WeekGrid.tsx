import { useMemo } from 'react';
import { useTaskStore } from '@/store/taskStore';
import { useTimezoneStore } from '@/store/timezoneStore';
import { TimelineColumn, HOURS, setEffectiveTimelineHours } from '@/components/TimelineColumn';
import { TaskCluster } from '@/utils/taskClustering';
import { shouldShowScheduledTask } from '@/utils/taskVisibility';


function getWeekDays(offset: number, today: string, count: number = 7, dayShift: number = 0) {
  const todayDate = new Date(today + 'T12:00:00');
  if (count === 7) {
    // Full week starting Monday, with optional day-level shift
    const monday = new Date(todayDate);
    monday.setDate(todayDate.getDate() - ((todayDate.getDay() + 6) % 7) + offset * 7 + dayShift);
    return Array.from({ length: 7 }, (_, i) => {
      const d = new Date(monday);
      d.setDate(monday.getDate() + i);
      const dateStr = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      return {
        date: dateStr,
        label: d.toLocaleDateString('en-US', { weekday: 'short' }).toUpperCase(),
        shortLabel: d.toLocaleDateString('en-US', { weekday: 'narrow' }).toUpperCase(),
        day: d.getDate(),
        month: d.toLocaleDateString('en-US', { month: 'short' }),
        isToday: dateStr === today,
      };
    });
  }
  // 3-day view centered on today + offset (dayShift ignored in this mode)
  const center = new Date(todayDate);
  center.setDate(todayDate.getDate() + offset * count);
  return Array.from({ length: count }, (_, i) => {
    const d = new Date(center);
    d.setDate(center.getDate() + i);
    const dateStr = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    return {
      date: dateStr,
      label: d.toLocaleDateString('en-US', { weekday: 'short' }).toUpperCase(),
      shortLabel: d.toLocaleDateString('en-US', { weekday: 'narrow' }).toUpperCase(),
      day: d.getDate(),
      month: d.toLocaleDateString('en-US', { month: 'short' }),
      isToday: dateStr === today,
    };
  });
}

export function formatWeekRange(days: { date: string; day: number; month: string }[]) {
  if (days.length === 0) return '';
  const first = days[0];
  const last = days[days.length - 1];
  if (first.month === last.month) {
    return `${first.month} ${first.day} – ${last.day}`;
  }
  return `${first.month} ${first.day} – ${last.month} ${last.day}`;
}

export function useWeekDays(offset: number, today: string, count: number = 7, dayShift: number = 0) {
  return useMemo(() => getWeekDays(offset, today, count, dayShift), [offset, today, count, dayShift]);
}

interface WeekGridProps {
  weekOffset: number;
  today: string;
  nowMinutes: number;
  hourHeight: number;
  routinesEnabled: boolean;
  label?: string;
  compact?: boolean;
  dayCount?: number;
  dayShift?: number;
  startHour?: number;
  endHour?: number;
  onZoomToCluster?: (cluster: TaskCluster, targetHourHeight: number, scrollToMin: number) => void;
  onZoomToSlot?: (time: string, duration: number, targetScale?: number) => void;
}

export function WeekGrid({
  weekOffset,
  today,
  nowMinutes,
  hourHeight,
  routinesEnabled,
  label,
  compact = false,
  dayCount = 7,
  dayShift = 0,
  startHour,
  endHour,
  onZoomToCluster,
  onZoomToSlot,
}: WeekGridProps) {
  const { tasks } = useTaskStore();
  // Subscribe so the grid re-renders when the configured day window changes.
  useTaskStore((s) => s.dayStartHour);
  useTaskStore((s) => s.dayEndHour);
  if (startHour !== undefined && endHour !== undefined) {
    setEffectiveTimelineHours(startHour, endHour);
  }
  const weekDays = useWeekDays(weekOffset, today, dayCount, dayShift);
  const rangeLabel = label || formatWeekRange(weekDays);

  return (
    <div>

      {/* Timeline */}
      <div className="flex">
        {/* Shared time labels */}
        <div className={`${compact ? 'w-6' : 'w-[3.25rem]'} shrink-0 relative`} style={{ height: HOURS.length * hourHeight }}>
          {HOURS.map((hour, i) => (
            <div
              key={hour}
              className={`paper-hours absolute left-0 right-0 font-mono tracking-[0.18em] text-muted-foreground/60 font-medium text-right pr-1 select-none ${i > 0 ? '-mt-2' : ''} ${
                compact ? 'text-[8px]' : 'text-[9px]'
              }`}
              style={{ top: i * hourHeight }}
            >
              {compact ? `${hour > 12 ? hour - 12 : hour || 12}` : String(hour).padStart(2, '0')}
            </div>
          ))}
        </div>

        {/* Day columns */}
        {weekDays.map((day) => {
          const showCompleted = useTimezoneStore.getState().showCompletedTasks;
          const dayTasks = tasks.filter((t) => t.date === day.date &&
            !t.groupId && // hide Group children — they live inside the Group block
            shouldShowScheduledTask(t, { showCompleted, routinesEnabled }));
          return (
            <div
              key={day.date}
              className={`paper-column flex-1 min-w-0 border-l border-border/25 ${day.isToday ? 'bg-primary/[0.015]' : ''}`}
            >
              <TimelineColumn
                date={day.date}
                tasks={dayTasks}
                nowMinutes={nowMinutes}
                isToday={day.isToday}
                showTimeLabels={false}
                hourHeight={hourHeight}
                startHour={startHour}
                endHour={endHour}
                onZoomToCluster={onZoomToCluster}
                onZoomToSlot={onZoomToSlot}
              />
            </div>
          );
        })}
      </div>
    </div>
  );
}

interface WeekDayHeadersProps {
  weekOffset: number;
  today: string;
  compact?: boolean;
  dayCount?: number;
  dayShift?: number;
  controls?: React.ReactNode;
}

export function WeekDayHeaders({ weekOffset, today, compact = false, dayCount = 7, dayShift = 0, controls }: WeekDayHeadersProps) {
  const weekDays = useWeekDays(weekOffset, today, dayCount, dayShift);
  const goToDay = (date: string) => {
    const s = useTaskStore.getState();
    s.setCurrentDate(date);
    s.setNavigateToDate(date);
    s.setDaySubMode('timeline');
    s.setViewMode('day');
  };

  return (
    <div className="flex bg-background items-end">
      {/* Gutter area — holds nav controls */}
      <div className={`${compact ? 'w-6' : 'w-[3.25rem]'} shrink-0 flex flex-col items-center justify-end pb-1`}>
        {controls}
      </div>
      {weekDays.map((day) => (
        <button key={day.date} className="paper-weekday" aria-current={day.isToday ? 'date' : undefined}
          aria-label={'Open ' + day.date} onClick={() => goToDay(day.date)}>
          <span>{day.label.slice(0,1) + day.label.slice(1).toLowerCase()}</span> {day.day}
        </button>
      ))}
    </div>
  );
}
