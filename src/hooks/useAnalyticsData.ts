import { tagHierarchy } from '@/lib/tagHierarchy';
import { calendarEventCategory } from '@/lib/calendarEventTags';
import { calendarEventKey, convertedCalendarEventKeys } from '@/lib/calendarConversion';
import { tagMatches, taskTotals } from '@/lib/analytics';
import { useCurrentTime } from './useCurrentTime';
import { useMemo } from 'react';
import { useTaskStore, Task } from '@/store/taskStore';
import { useLibraryStore, type CategoryDef } from '@/store/libraryStore';
import { useCalendarStore } from '@/store/calendarStore';
import {
  startOfWeek, endOfWeek, startOfMonth, endOfMonth,
  subDays, subWeeks, subMonths, format, parseISO, isWithinInterval,
  eachDayOfInterval, differenceInDays,
} from 'date-fns';

export type TimeRange = 'today' | 'yesterday' | 'this-week' | 'last-week' | 'this-month' | 'last-month' | 'all-time' | 'custom';
export type DataType = 'scheduled-time' | 'completed-time' | 'task-count' | 'completion-rate';

export interface AnalyticsFilters {
  timeRange: TimeRange;
  customStart?: string;
  customEnd?: string;
  dataType: DataType;
  tags: string[];
  completedOnly: boolean;
  incompleteOnly: boolean;
  routinesOnly: boolean;
  recurringOnly: boolean;
  compareMode: 'none' | 'previous-period' | 'planned-vs-completed';
  /** Optional explicit comparison range (yyyy-MM-dd); defaults to the same number of days before. */
  compareStart?: string;
  compareEnd?: string;
}

export const defaultFilters: AnalyticsFilters = {
  timeRange: 'this-week',
  dataType: 'scheduled-time',
  tags: [],
  completedOnly: false,
  incompleteOnly: false,
  routinesOnly: false,
  recurringOnly: false,
  compareMode: 'none',
};

function getDateRange(filters: AnalyticsFilters, today: Date): { start: Date; end: Date } {
  switch (filters.timeRange) {
    case 'today':
      return { start: today, end: today };
    case 'yesterday':
      return { start: subDays(today, 1), end: subDays(today, 1) };
    case 'this-week':
      return { start: startOfWeek(today, { weekStartsOn: 1 }), end: endOfWeek(today, { weekStartsOn: 1 }) };
    case 'last-week': {
      const lw = subWeeks(today, 1);
      return { start: startOfWeek(lw, { weekStartsOn: 1 }), end: endOfWeek(lw, { weekStartsOn: 1 }) };
    }
    case 'this-month':
      return { start: startOfMonth(today), end: endOfMonth(today) };
    case 'last-month': {
      const lm = subMonths(today, 1);
      return { start: startOfMonth(lm), end: endOfMonth(lm) };
    }
    case 'all-time':
      return { start: new Date(2000, 0, 1), end: today };
    case 'custom':
      return {
        start: filters.customStart ? parseISO(filters.customStart) : subDays(today, 7),
        end: filters.customEnd ? parseISO(filters.customEnd) : today,
      };
    default:
      return { start: startOfWeek(today, { weekStartsOn: 1 }), end: endOfWeek(today, { weekStartsOn: 1 }) };
  }
}

function getPreviousPeriodRange(start: Date, end: Date): { start: Date; end: Date } {
  const days = differenceInDays(end, start) + 1;
  return { start: subDays(start, days), end: subDays(start, 1) };
}

function filterTasks(tasks: Task[], filters: AnalyticsFilters, categories: CategoryDef[], start: Date, end: Date): Task[] {
  return tasks.filter(t => {
    const d = parseISO(t.date);
    if (!isWithinInterval(d, { start, end })) return false;
    if (filters.tags.length > 0 && !filters.tags.some(tag => tagMatches(t.category, tag, categories))) return false;
    if (filters.completedOnly && !t.completed) return false;
    if (filters.incompleteOnly && t.completed) return false;
    if (filters.routinesOnly && !t.isRoutine) return false;
    if (filters.recurringOnly && t.type !== 'recurring') return false;
    return true;
  });
}

export interface TagBreakdown {
  path?: string[];
  tag: string;
  label: string;
  scheduledMinutes: number;
  completedMinutes: number;
  taskCount: number;
  completedCount: number;
}

export interface DayBreakdown {
  date: string;
  label: string;
  scheduledMinutes: number;
  completedMinutes: number;
  taskCount: number;
  completedCount: number;
}

export interface HeatmapCell {
  date: string;
  /** Scheduled minutes. */
  value: number;
  /** Completed minutes. */
  completed: number;
  dayOfWeek: number;
  weekIndex: number;
}

export interface AnalyticsData {
  range: { start: Date; end: Date };
  prevRange: { start: Date; end: Date };
  tasks: Task[];
  prevTasks: Task[];
  tagBreakdown: TagBreakdown[];
  dayBreakdown: DayBreakdown[];
  prevDayBreakdown: DayBreakdown[];
  heatmap: HeatmapCell[];
  totals: {
    scheduledMinutes: number;
    completedMinutes: number;
    taskCount: number;
    completedCount: number;
    completionRate: number;
  };
  prevTotals: {
    scheduledMinutes: number;
    completedMinutes: number;
    taskCount: number;
    completedCount: number;
    completionRate: number;
  };
  allTags: string[];
}

function buildDayBreakdown(tasks: Task[], start: Date, end: Date): DayBreakdown[] {
  const days = eachDayOfInterval({ start, end });
  // Index once so long ranges and large histories stay linear.
  const byDate = new Map<string, Task[]>();
  for (const t of tasks) {
    const list = byDate.get(t.date);
    if (list) list.push(t); else byDate.set(t.date, [t]);
  }
  return days.map(d => {
    const dateStr = format(d, 'yyyy-MM-dd');
    const dayTasks = byDate.get(dateStr) ?? [];
    return {
      date: dateStr,
      label: format(d, 'EEE dd'),
      ...taskTotals(dayTasks),
    };
  });
}

// Charts, drill-downs and goals use the same scheduled work. A converted
// calendar event is represented by its task, even after moving or deleting it.
export function useAnalyticsTasks(): Task[] {
  const allTasks = useTaskStore(s => s.tasks);
  const calendarEvents = useCalendarStore(s => s.events);
  const completedEventIds = useCalendarStore(s => s.completedEventIds);
  const deletedEventIds = useCalendarStore(s => s.deletedEventIds);
  const eventCategories = useCalendarStore(s => s.eventCategories);

  return useMemo(() => {
    const converted = convertedCalendarEventKeys(allTasks);
    const calendarAsTasks: Task[] = calendarEvents
      .filter(e => !converted.has(calendarEventKey(e)) && completedEventIds.includes(e.id)
        && !deletedEventIds.includes(e.id) && calendarEventCategory(e, eventCategories))
      .map(e => ({
        id: `cal-${e.id}`, title: e.title, date: e.date, time: e.time,
        duration: e.duration || 30, completed: true, category: calendarEventCategory(e, eventCategories),
        priority: 0, originalPriority: 0, moveCount: 0, type: 'one-time', createdAt: e.date,
      }));
    const tasks = allTasks.filter(t => !t.inWaitingRoom && t.archiveReason !== 'deleted' && t.archiveReason !== 'archived');
    // Group containers and their children occupy the same time slot.
    const groupsWithChildren = new Set(tasks.map(t => t.groupId).filter(Boolean));
    return [...tasks.filter(t => !groupsWithChildren.has(t.id)), ...calendarAsTasks];
  }, [allTasks, calendarEvents, completedEventIds, deletedEventIds, eventCategories]);
}

export function useAnalyticsData(filters: AnalyticsFilters): AnalyticsData {
  const combinedTasks = useAnalyticsTasks();
  const categories = useLibraryStore(s => s.categories);
  const { dateStr } = useCurrentTime();

  return useMemo(() => {
    const range = getDateRange(filters, parseISO(dateStr));
    if (filters.timeRange === 'all-time') {
      // All time begins with the first scheduled day, not an arbitrary year.
      const first = combinedTasks.reduce<string | null>((min, t) => t.date && (!min || t.date < min) ? t.date : min, null);
      if (first && parseISO(first) > range.start && parseISO(first) <= range.end) range.start = parseISO(first);
    }
    const prevRange = filters.compareStart && filters.compareEnd
      ? { start: parseISO(filters.compareStart), end: parseISO(filters.compareEnd) }
      : getPreviousPeriodRange(range.start, range.end);

    const tasks = filterTasks(combinedTasks, filters, categories, range.start, range.end);
    const prevTasks = filterTasks(combinedTasks, filters, categories, prevRange.start, prevRange.end);

    const allTags = [...new Set(combinedTasks.map(t => t.category || '').filter(Boolean))];

    // Tag breakdown
    const tagMap = new Map<string, TagBreakdown>();
    const hierarchy = tagHierarchy(categories);
    const labelFor = (tag: string) => tag === 'untagged' ? 'Untagged' : hierarchy.label(tag);
    tasks.forEach(t => {
      const tag = t.category || 'untagged';
      const existing = tagMap.get(tag) || {
        tag,
        path: hierarchy.path(tag),
        label: labelFor(tag),
        scheduledMinutes: 0, completedMinutes: 0, taskCount: 0, completedCount: 0,
      };
      existing.scheduledMinutes += t.duration ?? 30;
      if (t.completed) {
        existing.completedMinutes += t.duration ?? 30;
        existing.completedCount++;
      }
      existing.taskCount++;
      tagMap.set(tag, existing);
    });
    const tagBreakdown = [...tagMap.values()].sort((a, b) => b.scheduledMinutes - a.scheduledMinutes);

    // Day breakdowns for current and previous period
    const dayBreakdown = buildDayBreakdown(tasks, range.start, range.end);
    const prevDayBreakdown = buildDayBreakdown(prevTasks, prevRange.start, prevRange.end);

    // Heatmap (last 12 weeks)
    const heatmapStart = startOfWeek(subDays(range.end, 77), { weekStartsOn: 1 });
    const heatmapTasks = filterTasks(combinedTasks, filters, categories, heatmapStart, range.end);
    const heatmapDays = eachDayOfInterval({ start: heatmapStart, end: range.end });
    const heatmapByDate = new Map<string, Task[]>();
    for (const t of heatmapTasks) {
      const list = heatmapByDate.get(t.date);
      if (list) list.push(t); else heatmapByDate.set(t.date, [t]);
    }
    const heatmap: HeatmapCell[] = heatmapDays.map(d => {
      const dateStr = format(d, 'yyyy-MM-dd');
      const dayTasks = heatmapByDate.get(dateStr) ?? [];
      return {
        date: dateStr,
        value: dayTasks.reduce((sum, t) => sum + (t.duration ?? 30), 0),
        completed: dayTasks.reduce((sum, t) => sum + (t.completed ? t.duration ?? 30 : 0), 0),
        dayOfWeek: d.getDay() === 0 ? 6 : d.getDay() - 1,
        weekIndex: Math.floor(differenceInDays(d, heatmapStart) / 7),
      };
    });

    return {
      range,
      prevRange,
      tasks,
      prevTasks,
      tagBreakdown,
      dayBreakdown,
      prevDayBreakdown,
      heatmap,
      totals: taskTotals(tasks),
      prevTotals: taskTotals(prevTasks),
      allTags,
    };
  }, [combinedTasks, categories, filters, dateStr]);
}
