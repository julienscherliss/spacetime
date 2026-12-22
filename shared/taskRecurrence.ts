// Shared with the client materializer; dates are calendar days, not instants.
export type CustomUnit = 'days' | 'weeks' | 'months' | 'years';

/** Position-in-month for "Nth weekday" recurrence. -1 = last. */
export type NthWeek = 1 | 2 | 3 | 4 | -1;
export interface NthWeekday {
  week: NthWeek;
  day: number; // 0 (Sun) – 6 (Sat)
}

// Store the inclusive last calendar day even for a count. Every client and
// the reminder worker can then seek into a later window without recounting.
export type RecurrenceEnd = { on: string; after?: number };
export type RecurrencePattern = { end?: RecurrenceEnd; retiredByRule?: true } & (
  | { type: 'daily' }
  | { type: 'weekly'; days: number[] }
  | { type: 'monthly'; dayOfMonth: number }
  | { type: 'monthlyNth'; positions: NthWeekday[] }
  | { type: 'yearly'; month: number; dayOfMonth: number }
  | { type: 'weekdays' }
  | { type: 'custom'; interval: number; unit: CustomUnit; days?: number[] });

function addDays(dateStr: string, n: number): string {
  const d = new Date(dateStr);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().split('T')[0];
}

function addMonths(dateStr: string, n: number, dayOfMonth: number): string {
  const d = new Date(dateStr);
  d.setUTCMonth(d.getUTCMonth() + n + 1, 0);
  d.setUTCDate(Math.min(dayOfMonth, d.getUTCDate()));
  return d.toISOString().slice(0, 10);
}

function addYears(dateStr: string, n: number, month: number, dayOfMonth: number): string {
  const d = new Date(dateStr);
  d.setUTCFullYear(d.getUTCFullYear() + n, month + 1, 0);
  d.setUTCDate(Math.min(dayOfMonth, d.getUTCDate()));
  return d.toISOString().slice(0, 10);
}

function getDayOfWeek(dateStr: string): number {
  return new Date(dateStr+'T12:00:00Z').getUTCDay();
}

function nthWeekdayOfMonth(year: number, month: number, week: NthWeek, day: number): string | null {
  if (week === -1) {
    // Last occurrence of `day` in month
    const lastDay = new Date(Date.UTC(year, month+1,0)).getUTCDate();
    for (let d = lastDay; d >= 1; d--) {
      const dt = new Date(Date.UTC(year,month,d));
      if (dt.getUTCDay() === day) {
        return `${year}-${String(month + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      }
    }
    return null;
  }
  // 1st-4th
  let count = 0;
  const lastDay = new Date(Date.UTC(year, month+1,0)).getUTCDate();
  for (let d = 1; d <= lastDay; d++) {
    const dt = new Date(Date.UTC(year,month,d));
    if (dt.getUTCDay() === day) {
      count++;
      if (count === week) {
        return `${year}-${String(month + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      }
    }
  }
  return null;
}

export function getAllOccurrences(
  pattern: RecurrencePattern,
  startDate: string,
  rangeStart: string,
  rangeEnd: string
): string[] {
  if (pattern.end && pattern.end.on < rangeEnd) rangeEnd = pattern.end.on;
  return scan(pattern, startDate, rangeStart, rangeEnd);
}

// The source task occupies slot one even when it falls outside the
// selected weekdays. Count original slots, never rescheduled destinations.
export function lastOccurrence(pattern: RecurrencePattern, start: string, count: number): string | undefined {
  if (!Number.isInteger(count) || count < 1 || count > 9999) return;
  if (count === 1) return start;
  try {
    const dates = scan(pattern, start, addDays(start, 1), '9999-12-31', count - 1);
    const last = dates[count - 2];
    return last && /^\d{4}-\d{2}-\d{2}$/.test(last) ? last : undefined;
  } catch (error) {
    if (error instanceof RangeError) return; // outside the supported calendar
    throw error;
  }
}

function scan(pattern: RecurrencePattern, startDate: string, rangeStart: string, rangeEnd: string, wanted?: number) {
  const dates: string[] = [];
  const limit = wanted ? wanted * 7 + 7 : 200;
  // Bound work by the requested horizon instead of silently stopping 200
  // days after a long-running series was created.
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate) || !Number.isFinite(Date.parse(startDate)) ||
    !Number.isFinite(Date.parse(rangeStart)) || !Number.isFinite(Date.parse(rangeEnd)) || rangeStart>rangeEnd ||
    (pattern.type==='custom' && (!Number.isSafeInteger(pattern.interval)||pattern.interval<=0))) return dates;
  const daysBetween=(a:string,b:string)=>Math.floor((Date.parse(b)-Date.parse(a))/86400000);
  const monthsBetween=(a:string,b:string)=>(Number(b.slice(0,4))-Number(a.slice(0,4)))*12+Number(b.slice(5,7))-Number(a.slice(5,7));
  const yearsBetween=(a:string,b:string)=>Number(b.slice(0,4))-Number(a.slice(0,4));
  const daySkip=Math.max(0,daysBetween(startDate,rangeStart));

  switch (pattern.type) {
    case 'daily': {
      let cur = addDays(startDate,daySkip);
      for (let i = 0; i < limit && (!wanted || dates.length < wanted); i++) {
        if (cur > rangeEnd) break;
        if (cur >= rangeStart) dates.push(cur);
        cur = addDays(cur, 1);
      }
      break;
    }
    case 'weekdays': {
      let cur = addDays(startDate,daySkip);
      for (let i = 0; i < limit && (!wanted || dates.length < wanted); i++) {
        if (cur > rangeEnd) break;
        const dow = getDayOfWeek(cur);
        if (dow >= 1 && dow <= 5 && cur >= rangeStart) dates.push(cur);
        cur = addDays(cur, 1);
      }
      break;
    }
    case 'weekly': {
      let cur = addDays(startDate,daySkip);
      for (let i = 0; i < limit && (!wanted || dates.length < wanted); i++) {
        if (cur > rangeEnd) break;
        if (pattern.days.includes(getDayOfWeek(cur)) && cur >= rangeStart) {
          dates.push(cur);
        }
        cur = addDays(cur, 1);
      }
      break;
    }
    case 'monthly': {
      const skip=Math.max(0,monthsBetween(startDate,rangeStart));
      let cur = skip?addMonths(startDate,skip,pattern.dayOfMonth):startDate;
      for (let i = 0; i < limit && (!wanted || dates.length < wanted); i++) {
        if (cur > rangeEnd) break;
        if (cur >= rangeStart) dates.push(cur);
        cur = addMonths(cur, 1, pattern.dayOfMonth);
      }
      break;
    }
    case 'monthlyNth': {
      // Walk month by month from startDate; emit every Nth-weekday match in range.
      const firstMonth=new Date(Math.max(Date.parse(startDate),Date.parse(rangeStart)));
      let year = firstMonth.getUTCFullYear();
      let month = firstMonth.getUTCMonth();
      for (let i = 0; i < limit && (!wanted || dates.length < wanted); i++) {
        const matchesThisMonth: string[] = [];
        for (const pos of pattern.positions) {
          const dStr = nthWeekdayOfMonth(year, month, pos.week, pos.day);
          if (dStr && dStr >= startDate && dStr >= rangeStart && dStr <= rangeEnd) {
            matchesThisMonth.push(dStr);
          }
        }
        matchesThisMonth.sort();
        for (const m of new Set(matchesThisMonth)) dates.push(m);
        // Advance to next month
        month++;
        if (month > 11) { month = 0; year++; }
        // Stop if next month start exceeds rangeEnd
        const nextMonthStart = `${year}-${String(month + 1).padStart(2, '0')}-01`;
        if (nextMonthStart > rangeEnd) break;
      }
      break;
    }
    case 'yearly': {
      const skip=Math.max(0,yearsBetween(startDate,rangeStart));
      let cur = skip?addYears(startDate,skip,pattern.month,pattern.dayOfMonth):startDate;
      for (let i = 0; i < limit && (!wanted || dates.length < wanted); i++) {
        if (cur > rangeEnd) break;
        if (cur >= rangeStart) dates.push(cur);
        cur = addYears(cur, 1, pattern.month, pattern.dayOfMonth);
      }
      break;
    }
    case 'custom': {
      const { interval, unit, days: customDays } = pattern;
      if (unit === 'days') {
        let cur = addDays(startDate,Math.ceil(daySkip/interval)*interval);
        for (let i = 0; i < limit && (!wanted || dates.length < wanted); i++) {
          if (cur > rangeEnd) break;
          if (cur >= rangeStart) dates.push(cur);
          cur = addDays(cur, interval);
        }
      } else if (unit === 'weeks') {
        const targetDays = customDays && customDays.length > 0 ? customDays : [getDayOfWeek(startDate)];
        const startDow = getDayOfWeek(startDate);
        const firstWeek=addDays(startDate,-startDow);
        const skip=Math.max(0,Math.floor(daysBetween(firstWeek,rangeStart)/(7*interval)));
        let cur = addDays(firstWeek,skip*7*interval);
        for (let w = 0; w < limit && (!wanted || dates.length < wanted); w++) {
          for (const dow of new Set(targetDays)) {
            const day = addDays(cur, dow);
            if (day >= startDate && day <= rangeEnd && day >= rangeStart) {
              dates.push(day);
            }
          }
          cur = addDays(cur, 7 * interval);
          if (cur > rangeEnd) break;
        }
        const unique = [...new Set(dates)].sort();
        dates.length = 0;
        dates.push(...unique);
      } else if (unit === 'months') {
        const dayOfMonth = new Date(startDate+'T12:00:00Z').getUTCDate();
        const skip=Math.max(0,Math.floor(monthsBetween(startDate,rangeStart)/interval))*interval;
        let cur = skip?addMonths(startDate,skip,dayOfMonth):startDate;
        for (let i = 0; i < limit && (!wanted || dates.length < wanted); i++) {
          if (cur > rangeEnd) break;
          if (cur >= rangeStart) dates.push(cur);
          cur = addMonths(cur, interval, dayOfMonth);
        }
      } else if (unit === 'years') {
        const sd = new Date(startDate+'T12:00:00Z');
        const skip=Math.max(0,Math.floor(yearsBetween(startDate,rangeStart)/interval))*interval;
        let cur = skip?addYears(startDate,skip,sd.getUTCMonth(),sd.getUTCDate()):startDate;
        for (let i = 0; i < limit && (!wanted || dates.length < wanted); i++) {
          if (cur > rangeEnd) break;
          if (cur >= rangeStart) dates.push(cur);
          cur = addYears(cur, interval, sd.getUTCMonth(), sd.getUTCDate());
        }
      }
      break;
    }
  }

  return dates;
}

