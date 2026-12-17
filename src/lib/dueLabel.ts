import { differenceInCalendarDays, startOfWeek } from 'date-fns';

/*
 * Due dates in words people use: "Today", "Tomorrow", "In 3 days",
 * "Saturday", "Next Tuesday", then a date once relative words stop helping.
 * Weeks start on Monday, matching the week grid.
 */

const at = (date: string) => new Date(date + 'T12:00:00');
const weekday = (d: Date) => d.toLocaleDateString('en-US', { weekday: 'long' });
const lowerFirst = (text: string) => (/^(Today|Tomorrow|Yesterday|In |Next |\d+ days)/.test(text) ? text.charAt(0).toLowerCase() + text.slice(1) : text);

function calendarDate(d: Date, today: Date) {
  return d.toLocaleDateString('en-US', d.getFullYear() === today.getFullYear()
    ? { month: 'short', day: 'numeric' }
    : { month: 'short', day: 'numeric', year: 'numeric' });
}

/** When, in words: "Tomorrow", "In 3 days", "Friday", "Next Tuesday", "Dec 29", "2 days ago". */
export function relativeDay(date: string, today: Date = new Date()): string {
  const due = at(date);
  const days = differenceInCalendarDays(due, today);
  if (days === 0) return 'Today';
  if (days === 1) return 'Tomorrow';
  if (days === -1) return 'Yesterday';
  if (days < 0) return days >= -6 ? `${-days} days ago` : calendarDate(due, today);
  if (days <= 3) return `In ${days} days`;
  const weeksApart = Math.round(differenceInCalendarDays(startOfWeek(due, { weekStartsOn: 1 }), startOfWeek(today, { weekStartsOn: 1 })) / 7);
  if (weeksApart === 0) return weekday(due);
  if (weeksApart === 1) return `Next ${weekday(due)}`;
  return calendarDate(due, today);
}

export type DueTone = 'overdue' | 'soon' | 'later';

/**
 * A due date as a short label and how much attention it needs. Future dates
 * read on their own ("Next Tuesday"); today and past dates say "Due".
 */
export function describeDue(date: string, today: Date = new Date()): { text: string; sentence: string; tone: DueTone; days: number } {
  const days = differenceInCalendarDays(at(date), today);
  const when = relativeDay(date, today);
  const sentence = `Due ${lowerFirst(when)}`;
  const tone: DueTone = days < 0 ? 'overdue' : days <= 3 ? 'soon' : 'later';
  return { text: days <= 0 ? sentence : when, sentence, tone, days };
}
