import {
  addDays, addMonths, addWeeks, differenceInCalendarDays, endOfMonth, endOfWeek, format,
  isSameMonth, isSameYear, parseISO, startOfMonth, startOfWeek, subDays,
} from 'date-fns';
import type { AnalyticsFilters, TimeRange } from '@/hooks/useAnalyticsData';

/*
 * Insights moves through time the way Week does: one period at a time with
 * previous and next. The seven fixed ranges are all still reachable — today
 * and yesterday are days, this and last week are weeks, this and last month
 * are months — plus all time and any custom range.
 */

export type PeriodUnit = 'day' | 'week' | 'month' | 'all' | 'custom';

export interface InsightsPeriod {
  unit: PeriodUnit;
  /** Steps from the current day, week or month; 0 is now. */
  offset: number;
  /** Custom range, yyyy-MM-dd. */
  start?: string;
  end?: string;
}

export const currentWeek: InsightsPeriod = { unit: 'week', offset: 0 };

const ymd = (d: Date) => format(d, 'yyyy-MM-dd');

export function resolvePeriod(p: InsightsPeriod, today: Date): { start: Date; end: Date } {
  switch (p.unit) {
    case 'day': { const d = addDays(today, p.offset); return { start: d, end: d }; }
    case 'month': { const d = addMonths(today, p.offset); return { start: startOfMonth(d), end: endOfMonth(d) }; }
    case 'all': return { start: new Date(2000, 0, 1), end: today };
    case 'custom': {
      const start = p.start ? parseISO(p.start) : subDays(today, 6);
      const end = p.end ? parseISO(p.end) : today;
      return start <= end ? { start, end } : { start: end, end: start };
    }
    default: {
      const d = addWeeks(today, p.offset);
      return { start: startOfWeek(d, { weekStartsOn: 1 }), end: endOfWeek(d, { weekStartsOn: 1 }) };
    }
  }
}

/** The period just before, of the same kind: last week for a week, last month for a month. */
export function previousRange(p: InsightsPeriod, today: Date) {
  if (p.unit === 'all') return undefined;
  if (p.unit === 'custom') {
    const { start, end } = resolvePeriod(p, today);
    const days = differenceInCalendarDays(end, start) + 1;
    return { start: subDays(start, days), end: subDays(start, 1) };
  }
  return resolvePeriod({ ...p, offset: p.offset - 1 }, today);
}

/** The filter fields Insights' data hook expects for a period. */
export function periodFilters(p: InsightsPeriod, today: Date): Partial<AnalyticsFilters> {
  if (p.unit === 'all') return { timeRange: 'all-time' as TimeRange, customStart: undefined, customEnd: undefined, compareStart: undefined, compareEnd: undefined };
  const { start, end } = resolvePeriod(p, today);
  const prev = previousRange(p, today)!;
  return {
    timeRange: 'custom', customStart: ymd(start), customEnd: ymd(end),
    compareStart: ymd(prev.start), compareEnd: ymd(prev.end),
  };
}

/** A name for the period: "This week", "Last month", "Week of Nov 23". */
export function periodName(p: InsightsPeriod, today: Date) {
  const { start, end } = resolvePeriod(p, today);
  switch (p.unit) {
    case 'day':
      return p.offset === 0 ? 'Today' : p.offset === -1 ? 'Yesterday' : p.offset === 1 ? 'Tomorrow' : format(start, 'EEEE, MMM d');
    case 'week':
      return p.offset === 0 ? 'This week' : p.offset === -1 ? 'Last week' : p.offset === 1 ? 'Next week' : `Week of ${format(start, 'MMM d')}`;
    case 'month':
      return p.offset === 0 ? 'This month' : p.offset === -1 ? 'Last month'
        : isSameYear(start, today) ? format(start, 'MMMM') : format(start, 'MMMM yyyy');
    case 'all': return 'All time';
    default: return formatRange(start, end);
  }
}

/** The dates under the name: "Dec 7 – 13", "Wednesday, Dec 9", "December 2026". */
export function periodDates(p: InsightsPeriod, today: Date, earliest?: string) {
  const { start, end } = resolvePeriod(p, today);
  if (p.unit === 'day') return format(start, 'EEEE, MMM d');
  if (p.unit === 'month') return format(start, 'MMMM yyyy');
  if (p.unit === 'all') return earliest ? `Since ${format(parseISO(earliest), 'MMM d, yyyy')}` : '';
  if (p.unit === 'custom') return `${differenceInCalendarDays(end, start) + 1} days`;
  return formatRange(start, end);
}

export function formatRange(start: Date, end: Date) {
  if (ymd(start) === ymd(end)) return format(start, 'MMM d');
  if (isSameMonth(start, end)) return `${format(start, 'MMM d')} – ${format(end, 'd')}`;
  if (isSameYear(start, end)) return `${format(start, 'MMM d')} – ${format(end, 'MMM d')}`;
  return `${format(start, 'MMM d, yyyy')} – ${format(end, 'MMM d, yyyy')}`;
}

/** How to refer to the previous period in a sentence. */
export function previousName(p: InsightsPeriod) {
  switch (p.unit) {
    case 'day': return 'the day before';
    case 'week': return 'the week before';
    case 'month': return 'the month before';
    default: return 'the period before';
  }
}

export const unitLabels: Record<PeriodUnit, string> = {
  day: 'Day', week: 'Week', month: 'Month', all: 'All time', custom: 'Custom',
};
