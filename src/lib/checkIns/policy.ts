import type { Task } from '@/store/taskStore';
import { getLocalDayDiff, parseLocalDate } from '@/lib/dateOnly';
import type { CheckInCapabilities, CheckInThreshold, TaskCheckInHistory } from './types';

export const CHECK_IN_POLICY = {
  defaultFirstThreshold: 3 as CheckInThreshold,
  allowedFirstThresholds: [2, 3, 5] as const,
  /** Minimum remaining minutes allowed on parent after extracting a first step. */
  minStepDurationMinutes: 15,
  minRemainderDurationMinutes: 15,
  minPreferredFirstStepOriginalMinutes: 45,
  /** Maximum check-ins per task per local calendar day. */
  maxPerTaskPerLocalDay: 1,
  /** Skip penalty duration in number of future check-ins on the task. */
  skipPenaltyCheckIns: 2,
  /** Maximum seen action IDs kept per task for idempotency. */
  maxSeenActionIds: 40,
} as const;

export const DEFAULT_CHECK_IN_CAPABILITIES: CheckInCapabilities = {
  returnToLibrary: true,
  revisit: true,
  firstStep: true,
  archive: true,
  changeDueDate: true,
};

export function createEmptyTaskHistory(): TaskCheckInHistory {
  return {
    cycleCount: 0,
    checkInIndex: 0,
    lastShownDay: null,
    muted: false,
    previouslyDeferred: false,
    crossedWeeksCount: 0,
    consecutiveSkips: {},
    deprioritizedUntilIndex: {},
    successes: {},
    seenActionIds: [],
    overdueCheckIns: 0,
    lastOfferedActionIds: [],
  };
}

/**
 * Threshold sequence for checkInIndex k (0-based):
 * With N=3 -> 3, 5, 8, 13, 18... (N, N+2, N+5, then +5).
 */
export function getThresholdForCheckInIndex(
  firstThreshold: CheckInThreshold,
  checkInIndex: number,
): number {
  if (checkInIndex <= 0) return firstThreshold;
  if (checkInIndex === 1) return firstThreshold + 2;
  return firstThreshold + 5 + (checkInIndex - 2) * 5;
}

/** Eligible active, independent, scheduled one-time task check (Section 2). */
export function isEligibleTaskForCheckIn(task: Task | undefined | null): boolean {
  if (!task) return false;
  if (task.completed || task.archivedAt) return false;
  if (task.type !== 'one-time') return false;
  if (task.groupId) return false;
  if (task.isRoutine || task.linked || task.recurrence || task.isRecurrenceInstance) return false;
  if (task.inWaitingRoom) return false;
  if (task.sourceCalendarId || task.sourceCalendarEventId) return false;
  return Boolean(task.date);
}

/** Whether moving from fromDate to toDate counts as a later-calendar-date postponement. */
export function isLaterCalendarDate(fromDate: string, toDate: string): boolean {
  return Boolean(fromDate && toDate && toDate > fromDate);
}

/**
 * Week key (Monday YYYY-MM-DD) for a YYYY-MM-DD string using noon local math
 * to avoid DST midnight shifts.
 */
export function getMondayWeekStart(dateStr: string): string {
  const d = new Date(dateStr + 'T12:00:00');
  const day = d.getDay(); // 0=Sun..6=Sat
  const diffToMon = (day + 6) % 7;
  d.setDate(d.getDate() - diffToMon);
  return formatYmd(d);
}

function formatYmd(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** Calendar date `days` days after `todayDate` (YYYY-MM-DD). */
export function computeDueInDays(todayDate: string, days: number): string {
  const d = new Date(todayDate + 'T12:00:00');
  d.setDate(d.getDate() + days);
  return formatYmd(d);
}

/** Format a YYYY-MM-DD date concisely for popovers/sheets (e.g. "Mon, Dec 14"). */
export function formatShortWeekdayDate(dateStr: string, timezone: string): string {
  const d = new Date(dateStr + 'T12:00:00');
  return d.toLocaleDateString('en-US', {
    timeZone: timezone,
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  });
}

/** Validate a first-step duration split against the original scheduled task duration. */
export function isValidStepSplit(
  originalDuration: number,
  stepDuration: number,
): boolean {
  if (!Number.isFinite(originalDuration) || !Number.isFinite(stepDuration)) return false;
  if (stepDuration <= 0 || stepDuration >= originalDuration) return false;
  const remainder = originalDuration - stepDuration;
  return remainder >= CHECK_IN_POLICY.minRemainderDurationMinutes;
}

/** True when a Library deferral due date is strictly after the proposed destination date. */
export function isValidDeferralDueDate(
  deferralDueDate: string,
  destinationDate: string,
): boolean {
  return Boolean(deferralDueDate && deferralDueDate > destinationDate);
}

/** Format compact clock time e.g. "10 am", "2:30 pm". */
export function formatCompactClock(hhmm?: string): string {
  if (!hhmm) return '';
  const [hStr, mStr] = hhmm.split(':');
  const h = Number(hStr);
  const m = Number(mStr);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return hhmm;
  const period = h >= 12 ? 'pm' : 'am';
  const h12 = h % 12 || 12;
  return m === 0 ? `${h12} ${period}` : `${h12}:${String(m).padStart(2, '0')} ${period}`;
}

/**
 * Format the default action label ("Keep Thursday at 10 am").
 * Includes short month+day when weekday alone would be ambiguous (>= 7 days out or in the past).
 */
export function formatKeepDestinationLabel(
  destinationDate: string,
  destinationTime: string | undefined,
  todayDate: string,
  timezone: string,
): string {
  const diff = getLocalDayDiff(destinationDate, parseLocalDate(todayDate));
  const d = new Date(destinationDate + 'T12:00:00');
  const showDate = diff < 0 || diff >= 7;
  const dayLabel = showDate
    ? d.toLocaleDateString('en-US', { timeZone: timezone, weekday: 'short', month: 'short', day: 'numeric' })
    : d.toLocaleDateString('en-US', { timeZone: timezone, weekday: 'long' });
  const clock = formatCompactClock(destinationTime);
  return clock ? `Keep ${dayLabel} at ${clock}` : `Keep ${dayLabel}`;
}

/** Human due copy for muted explanation ("Due yesterday", "Due 5 days ago", "Due today"). */
export function formatDueNote(dueDate: string, todayDate: string): string {
  const diff = getLocalDayDiff(dueDate, parseLocalDate(todayDate));
  if (diff === -1) return 'Due yesterday';
  if (diff < -1) return `Due ${Math.abs(diff)} days ago`;
  if (diff === 0) return 'Due today';
  if (diff === 1) return 'Due tomorrow';
  return `Due in ${diff} days`;
}
