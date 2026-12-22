import type { RecurrencePattern } from './taskRecurrence.ts';
// Pure planner. All instants are UTC milliseconds, all wall times are in the
// installation's confirmed zone. Never reads the clock, device, DB or stores.
export const REMINDER_OFFSETS = [0, 5, 10, 15, 30, 60, 120, 240, 480, 720, 1440] as const;
const minute = 60_000;

export function normalizeReminderOffsets(input: unknown): number[] {
  if (!Array.isArray(input)) return [];
  return [...new Set(input.filter((n): n is number =>
    typeof n === 'number' && (REMINDER_OFFSETS as readonly number[]).includes(n)))].sort((a,b) => a-b);
}

export type ReminderMode = 'off' | 'minimal' | 'smart' | 'all';
export interface ReminderTask {
  id: string;
  date: string;
  time?: string | null;
  duration?: number | null;
  priority?: number;
  type?: string;
  completed?: boolean;
  archivedAt?: string | null;
  archiveReason?: string | null;
  inWaitingRoom?: boolean | null;
  isRoutine?: boolean | null;
  sourceCalendarId?: string | null;
  sourceCalendarEventId?: string | null;
  groupId?: string | null;
  reminders?: number[] | null;
  remindersMuted?: boolean | null;
  eligibleSince?: number;
  automaticSince?: number;
  offsetSince?: Record<number, number>;
  recurrence?: RecurrencePattern | null;
  recurrenceParentId?: string | null;
  seriesId?: string | null;
  originalDate?: string | null;
  isRecurrenceInstance?: boolean | null;
  detachedFromSeries?: boolean | null;
  recurrenceExceptions?: string[] | null;
  occurrenceKey?: string;
}
export interface ReminderSettings {
  mode: ReminderMode;
  timezone: string;
  headsUpMinutes: 0 | 5;
  routinesEnabled: boolean;
  eligibleSince?: number;
}
export interface ReminderEvent {
  key: string;
  taskId: string;
  kind: 'advance' | 'start' | 'end';
  explicit: boolean;
  fireAt: number;
  expiresAt: number;
}
export interface ReminderMinute {
  fireAt: number;
  events: ReminderEvent[];
  targetIds: string[];
}

function zonedFormatter(zone: string) {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: zone, year:'numeric', month:'2-digit', day:'2-digit',
    hour:'2-digit', minute:'2-digit', second:'2-digit', hourCycle:'h23',
  });
}
function asWallInstant(ms: number, fmt: Intl.DateTimeFormat) {
  const p = Object.fromEntries(fmt.formatToParts(ms).map(({type,value}) => [type,value]));
  return Date.UTC(+p.year, +p.month-1, +p.day, +p.hour, +p.minute, +p.second);
}
function wallToInstant(date: string, time: string, fmt: Intl.DateTimeFormat): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}(?::[0-5]\d)?$/.test(time)) return null;
  const wall = Date.parse(date + 'T' + time.slice(0,5) + ':00Z');
  if (!Number.isFinite(wall) || new Date(wall).toISOString().slice(0,16) !== date+'T'+time.slice(0,5)) return null;
  // Sample offsets on both sides of the date. For a repeated clock time pick
  // the earlier candidate. For a nonexistent clock time shift through the gap.
  const offsets = new Set([-36,-24,-12,0,12,24,36].map(h => {
    const t = wall + h*60*minute;
    return asWallInstant(t, fmt) - t;
  }));
  const candidates = [...offsets].map(o => wall-o).sort((a,b)=>a-b);
  const matches = candidates.filter(t => asWallInstant(t,fmt) === wall);
  if (matches.length) return matches[0];
  return candidates.filter(t => asWallInstant(t,fmt) > wall)
    .sort((a,b)=>asWallInstant(a,fmt)-asWallInstant(b,fmt))[0] ?? null;
}

export function scheduledInstant(date: string, time: string, zone: string): number | null {
  return wallToInstant(date,time,zonedFormatter(zone));
}

function isRoutine(task: ReminderTask) {
  return task.isRoutine !== false && (task.isRoutine === true || task.type === 'recurring' || !!task.recurrence);
}
function eligible(task: ReminderTask, routinesEnabled: boolean) {
  return !!task.time && !task.completed && !task.archivedAt && !task.archiveReason &&
    !task.inWaitingRoom && !task.remindersMuted &&
    (routinesEnabled || !isRoutine(task));
}

/** Only persisted occurrences. Recurrence projection is a separate release gate. */
export function planReminderMinutes(
  tasks: readonly ReminderTask[], settings: ReminderSettings,
  window: { from: number; through: number },
): ReminderMinute[] {
  if (settings.mode === 'off') return [];
  const fmt = zonedFormatter(settings.timezone);
  const result = new Map<number, ReminderEvent[]>();
  const byId = new Map(tasks.map(t=>[t.id,t]));
  const keys = new Set<string>();
  for (const t of tasks) {
    if (!eligible(t,settings.routinesEnabled)) continue;
    const parent = t.groupId ? byId.get(t.groupId) : undefined;
    if (t.groupId && (!parent || !eligible(parent, settings.routinesEnabled))) continue;
    const start = wallToInstant(t.date,t.time!,fmt);
    const duration = t.duration ?? 30;
    if (start === null || !Number.isInteger(duration) || duration <= 0) continue;
    const end = start + duration*minute;
    const custom = normalizeReminderOffsets(t.reminders);
    const routine = isRoutine(t);
    const imported = !!(t.sourceCalendarId || t.sourceCalendarEventId);
    const automatic = !imported && !t.groupId && (settings.mode === 'all' ||
      (settings.mode === 'smart' && !routine && (t.priority ?? 0) >= 2));
    function add(kind: ReminderEvent['kind'], fireAt: number, explicit: boolean, offset?: number) {
      if (fireAt < window.from || fireAt > window.through ||
          fireAt < Math.max(t.eligibleSince ?? -Infinity, parent?.eligibleSince ?? -Infinity, settings.eligibleSince ?? -Infinity,
            explicit ? t.offsetSince?.[offset!] ?? -Infinity : kind === 'end' ? -Infinity : t.automaticSince ?? -Infinity)) return;
      const expiresAt = Math.min(fireAt+90_000, kind === 'advance' ? start! : kind === 'start' ? end : Infinity);
      const key = JSON.stringify([t.occurrenceKey ?? t.id,kind,fireAt]);
      if (keys.has(key)) return;
      keys.add(key);
      const list = result.get(fireAt) ?? [];
      list.push({ key, taskId:t.id, kind, explicit, fireAt, expiresAt });
      result.set(fireAt,list);
    }
    if (custom.length) {
      for (const offset of custom) add(offset === 0 ? 'start' : 'advance',start-offset*minute,true,offset);
    } else if (automatic) {
      if (settings.headsUpMinutes && duration > 10) add('advance',start-settings.headsUpMinutes*minute,false);
      add('start',start,false);
    }
    if (automatic && settings.mode === 'all') add('end',end,false);
  }
  // A start leads the transition. Explicit reminders remain represented.
  const rank = { start:0, advance:1, end:2 };
  return [...result].sort(([a],[b])=>a-b).map(([fireAt,events])=>{
    events.sort((a,b)=>rank[a.kind]-rank[b.kind] || Number(b.explicit)-Number(a.explicit) ||
      a.taskId.localeCompare(b.taskId));
    return { fireAt, events, targetIds:[...new Set(events.map(e=>e.taskId))] };
  });
}

export function dueReminderMinutes(tasks: readonly ReminderTask[], settings: ReminderSettings, now: number) {
  return planReminderMinutes(tasks,settings,{from:now-90_000, through:now})
    .flatMap(plan => {
      const events = plan.events.filter(e=>now < e.expiresAt);
      // An automatic warning expires at start (encoded in expiresAt). A
      // start expires at end, so a late tick cannot replay older transitions.
      return events.length ? [{...plan,events,targetIds:[...new Set(events.map(e=>e.taskId))]}] : [];
    });
}
