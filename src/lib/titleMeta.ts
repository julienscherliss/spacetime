import { splitTrailingTag, type TagDef } from '@/lib/billing/workTree';
import { slashTagSpans } from '@/lib/tagShortcut';

/*
 * Natural-language and shortcut parsing for task titles:
 *
 *   Call Dave tomorrow for 15 minutes        -> Call Dave · Due tomorrow · 15m
 *   Send the rough cut by Friday              -> Send the rough cut · Due Friday
 *   Color grade for an hour and a half //coast -> Color grade · 90m · Coast
 *   Review the 45-minute cut                  -> Review the 45-minute cut
 *   Order lumber hide until Friday            -> Order lumber · Hidden until Fri (Library only)
 *
 * Parsing is span-aware and non-destructive: callers keep the user's raw text
 * intact while typing, preview each detected attribute as a removable chip, and
 * pass any discarded span ids back via `ignored` so accidental matches stay in
 * the title verbatim.
 */

export type MetaSpanKind = 'date' | 'time' | 'duration' | 'tag' | 'hide';

export interface ParsedMetaSpan {
  id: string;
  kind: MetaSpanKind;
  start: number;
  end: number;
  raw: string;
  label: string;
  value: string | number;
  /** Set on time ranges ("from 3 to 5pm") so discarding the range also clears its duration. */
  duration?: number;
}

export interface ParsedTitleMeta {
  title: string;
  category?: string;
  dueDate?: string;
  /** "hide until Friday": the Library's Hide until day (only with allowHide). */
  hiddenUntil?: string;
  time?: string;
  duration?: number;
  spans: ParsedMetaSpan[];
}

export interface ParseTitleOptions {
  now?: Date;
  ignored?: ReadonlySet<string>;
  allowPlainTags?: boolean;
  allowDate?: boolean;
  allowTime?: boolean;
  allowDuration?: boolean;
  /** Library captures: read "hide until <date>" as Hide until rather than a due date. */
  allowHide?: boolean;
}

const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const DAY_SHORT = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const MONTHS = [
  'january', 'february', 'march', 'april', 'may', 'june',
  'july', 'august', 'september', 'october', 'november', 'december',
];
const MONTH_SHORT = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

const NUMBER_WORDS: Record<string, number> = {
  a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5,
  six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12,
  fifteen: 15, twenty: 20, thirty: 30, forty: 40, 'forty-five': 45, sixty: 60,
};

const STOP_WORDS = new Set(['the', 'a', 'an', 'to', 'for', 'of', 'in', 'on', 'with', 'at', 'by', 'from', 'and']);

const iso = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

const lastPart = (label: string) => label.split('/').pop()?.trim() || label.trim();

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function addDays(base: Date, days: number): string {
  const d = new Date(base.getFullYear(), base.getMonth(), base.getDate() + days);
  return iso(d);
}

function parseNumberToken(raw: string): number | null {
  const lower = raw.trim().toLowerCase();
  if (lower in NUMBER_WORDS) return NUMBER_WORDS[lower];
  const n = Number(lower);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function formatHideBadge(dateStr: string, now: Date): string {
  return formatDueBadge(dateStr, now).replace(/^Due /, 'Hidden until ');
}

function formatDueBadge(dateStr: string, now: Date): string {
  const base = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const target = new Date(dateStr + 'T12:00:00');
  const diff = Math.round((target.getTime() - new Date(base.getFullYear(), base.getMonth(), base.getDate(), 12).getTime()) / 86400000);
  if (diff === 0) return 'Due today';
  if (diff === 1) return 'Due tomorrow';
  if (diff > 1 && diff <= 6) {
    return `Due ${DAYS[target.getDay()][0].toUpperCase() + DAYS[target.getDay()].slice(1)}`;
  }
  return `Due ${target.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`;
}

export function formatTimeBadge(hhmm: string): string {
  const [hStr, mStr] = hhmm.split(':');
  const h = Number(hStr);
  const m = Number(mStr);
  const period = h >= 12 ? 'pm' : 'am';
  const h12 = h % 12 || 12;
  return m === 0 ? `${h12} ${period}` : `${h12}:${String(m).padStart(2, '0')} ${period}`;
}

function formatTimeRangeBadge(startMin: number, endMin: number): string {
  const sH = Math.floor(startMin / 60);
  const sM = startMin % 60;
  const eH = Math.floor(endMin / 60);
  const eM = endMin % 60;
  const sPeriod = sH >= 12 ? 'pm' : 'am';
  const ePeriod = eH >= 12 ? 'pm' : 'am';
  const sClock = sM === 0 ? `${sH % 12 || 12}` : `${sH % 12 || 12}:${String(sM).padStart(2, '0')}`;
  const eClock = eM === 0 ? `${eH % 12 || 12}` : `${eH % 12 || 12}:${String(eM).padStart(2, '0')}`;
  const range = sPeriod === ePeriod ? `${sClock}–${eClock} ${ePeriod}` : `${sClock} ${sPeriod}–${eClock} ${ePeriod}`;
  const dur = endMin - startMin;
  const durText = dur >= 60 && dur % 60 === 0 ? `${dur / 60}h` : `${dur}m`;
  return `${range} · ${durText}`;
}

export function formatDurationBadge(minutes: number): string {
  return `${minutes}m`;
}

/** "@today", "@tomorrow", "@fri", "@friday", "@2026-12-18". Weekdays mean the next one after today. */
export function parseQuickDate(token: string, now = new Date()): string | null {
  const t = token.trim().toLowerCase().replace(/^@/, '');
  if (!t) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(t)) return t;
  const base = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (t === 'today' || t === 'tonight') return addDays(base, 0);
  if (t === 'tomorrow' || t === 'tmrw') return addDays(base, 1);
  const day = t.length >= 3 ? DAYS.findIndex(d => d.startsWith(t)) : -1;
  if (day >= 0) return addDays(base, ((day - base.getDay() + 7) % 7) || 7);
  return null;
}

/** Weekday suggestions for the @ list: "Friday" when typing "@fr". */
export function weekdayOptions(query: string, now = new Date()) {
  const q = query.trim().toLowerCase();
  if (q.length < 2) return [];
  return DAYS.filter(d => d.startsWith(q)).map(d => ({ label: d[0].toUpperCase() + d.slice(1), date: parseQuickDate(d, now)! }));
}

function overlaps(occupied: Array<[number, number]>, start: number, end: number): boolean {
  return occupied.some(([a, b]) => start < b && end > a);
}

function makeSpanId(kind: MetaSpanKind, raw: string, counts: Map<string, number>): string {
  const base = `${kind}:${raw.trim().toLowerCase()}`;
  const occ = counts.get(base) ?? 0;
  counts.set(base, occ + 1);
  return `${base}#${occ}`;
}

function resolveTagHit(qRaw: string, live: TagDef[]): TagDef | undefined {
  const q = qRaw.trim().toLowerCase();
  if (!q) return undefined;
  return (
    live.find(t => t.label.trim().toLowerCase() === q) ??
    live.find(t => lastPart(t.label).toLowerCase() === q) ??
    live.find(t => t.value.toLowerCase() === q)
  );
}

function findDurationCandidates(
  text: string,
  occupied: Array<[number, number]>,
  counts: Map<string, number>,
  ignored: ReadonlySet<string>,
): ParsedMetaSpan | null {
  const cuePrefix = '(?:(?:for|takes|taking)\\s+)';
  const numWord = '(?:an?|one|two|three|four|five|six|seven|eight|nine|ten|twelve|fifteen|twenty|thirty|forty(?:-?five)?|sixty|\\d+(?:\\.\\d+)?)';

  // Patterns ordered from richest/most explicit to shorthand:
  const patterns: Array<{ re: RegExp; calc: (m: RegExpExecArray) => number | null }> = [
    // "for an hour and a half", "for 1.5 hours", "for 1 hour and 30 minutes", "for 1 hour 15 mins"
    {
      re: new RegExp(
        `(?:^|\\s)(${cuePrefix}?)(${numWord})\\s*(hours?|hrs?)\\s*(?:(?:and\\s+)?(a\\s+half|${numWord}\\s*(?:minutes?|mins?|m)))?(?=\\s|$|[,.;!?])`,
        'gi',
      ),
      calc: (m) => {
        const hrs = parseNumberToken(m[2]);
        if (hrs === null) return null;
        let mins = Math.round(hrs * 60);
        if (m[4]) {
          const tail = m[4].trim().toLowerCase();
          if (tail.startsWith('a half')) mins += 30;
          else {
            const sub = tail.match(new RegExp(`^(${numWord})`, 'i'));
            const extra = sub ? parseNumberToken(sub[1]) : null;
            if (extra === null) return null;
            mins += Math.round(extra);
          }
        }
        return mins;
      },
    },
    // "for half an hour" / "half an hour"
    {
      re: /(?:^|\s)((?:for\s+)?half\s+(?:an\s+)?(?:hours?|hrs?))(?=\s|$|[,.;!?])/gi,
      calc: () => 30,
    },
    // "for a quarter hour" / "for a quarter of an hour"
    {
      re: /(?:^|\s)((?:for\s+)?a\s+quarter\s+(?:of\s+an\s+)?hours?)(?=\s|$|[,.;!?])/gi,
      calc: () => 15,
    },
    // Cued minutes: "for 15 minutes", "takes 45 mins", "for 30m"
    {
      re: new RegExp(`(?:^|\\s)(${cuePrefix})(${numWord})\\s*(minutes?|mins?|m)(?=\\s|$|[,.;!?])`, 'gi'),
      calc: (m) => {
        const val = parseNumberToken(m[2]);
        return val === null ? null : Math.round(val);
      },
    },
    // Shorthand compact durations without "for": "1h 30m", "1h30m", "1.5h", "15m", "45 min", "30 mins"
    // Excludes hyphenated modifiers like "45-minute cut" or "45-min break" because `-` prevents a space match.
    {
      re: /(?:^|\s)(\d+(?:\.\d+)?)\s*h(?:ours?|rs?)?\s*(?:(\d+)\s*m(?:ins?)?)?(?=\s|$|[,.;!?])/gi,
      calc: (m) => {
        const hrs = Number(m[1]);
        const extra = m[2] ? Number(m[2]) : 0;
        if (!Number.isFinite(hrs) || hrs <= 0 || hrs > 24) return null;
        return Math.round(hrs * 60 + extra);
      },
    },
    {
      re: /(?:^|\s)(\d+)\s*(?:m|mins?)(?=\s|$|[,.;!?])/gi,
      calc: (m) => {
        const mins = Number(m[1]);
        return Number.isFinite(mins) && mins > 0 && mins <= 1440 ? mins : null;
      },
    },
  ];

  for (const { re, calc } of patterns) {
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      const lead = m[0].match(/^\s*/)?.[0].length ?? 0;
      const start = m.index + lead;
      const end = m.index + m[0].length;
      const raw = text.slice(start, end);
      // Never treat hyphenated adjectival modifiers ("45-minute cut", "2-hour shoot") as durations.
      if (/-\s*(?:min|minute|minutes|hr|hrs|hour|hours)\b/i.test(raw)) continue;
      if (text[start - 1] === '-' || text[end] === '-') continue;
      if (overlaps(occupied, start, end)) continue;

      const mins = calc(m);
      if (!mins || mins <= 0) continue;
      const id = makeSpanId('duration', raw, counts);
      if (ignored.has(id)) {
        occupied.push([start, end]);
        continue;
      }

      return {
        id,
        kind: 'duration',
        start,
        end,
        raw,
        label: formatDurationBadge(mins),
        value: mins,
      };
    }
  }
  return null;
}

function findDateCandidates(
  text: string,
  now: Date,
  occupied: Array<[number, number]>,
  counts: Map<string, number>,
  ignored: ReadonlySet<string>,
): ParsedMetaSpan | null {
  const base = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const cue = '(?:(?:due(?:\\s+on)?|by|before|on|for)\\s+)?';
  const blocked: Array<[number, number]> = [];

  // 1. Explicit @date tokens first
  const atRe = /(?:^|\s)(@\S+)(?=\s|$|[,.;!?])/g;
  let m: RegExpExecArray | null;
  while ((m = atRe.exec(text)) !== null) {
    const lead = m[0].length - m[1].length;
    const start = m.index + lead;
    const end = start + m[1].length;
    if (overlaps(occupied, start, end)) continue;
    const d = parseQuickDate(m[1], now);
    if (!d) continue;
    const id = makeSpanId('date', m[1], counts);
    if (ignored.has(id)) { blocked.push([start, end]); continue; }
    return { id, kind: 'date', start, end, raw: m[1], label: formatDueBadge(d, now), value: d };
  }

  // 2. Relative multi-word dates: "in 3 days", "in 2 weeks", "in 1 month"
  const relRe = new RegExp(
    `(?:^|\\s)(${cue}in\\s+(an?|one|two|three|four|five|six|seven|eight|nine|ten|\\d+)\\s+(days?|weeks?|months?))(?=\\s|$|[,.;!?])`,
    'gi',
  );
  while ((m = relRe.exec(text)) !== null) {
    const lead = m[0].length - m[1].length;
    const start = m.index + lead;
    const end = m.index + m[0].length;
    if (overlaps(occupied, start, end) || overlaps(blocked, start, end)) continue;
    const n = parseNumberToken(m[2]);
    if (!n) continue;
    const unit = m[3].toLowerCase();
    const days = unit.startsWith('week') ? n * 7 : unit.startsWith('month') ? n * 30 : n;
    const dateStr = addDays(base, days);
    const id = makeSpanId('date', m[1], counts);
    if (ignored.has(id)) { blocked.push([start, end]); continue; }
    return { id, kind: 'date', start, end, raw: m[1], label: formatDueBadge(dateStr, now), value: dateStr };
  }

  // 3. Explicit month + day: "by Dec 18", "December 18th"
  const monthNames = [...MONTHS, ...MONTH_SHORT].join('|');
  const mdRe = new RegExp(
    `(?:^|\\s)(${cue}(${monthNames})\\s+(\\d{1,2})(?:st|nd|rd|th)?)(?=\\s|$|[,.;!?])`,
    'gi',
  );
  while ((m = mdRe.exec(text)) !== null) {
    const lead = m[0].length - m[1].length;
    const start = m.index + lead;
    const end = m.index + m[0].length;
    if (overlaps(occupied, start, end) || overlaps(blocked, start, end)) continue;
    const mName = m[2].toLowerCase();
    const monthIdx = MONTHS.indexOf(mName) >= 0 ? MONTHS.indexOf(mName) : MONTH_SHORT.indexOf(mName);
    const day = Number(m[3]);
    if (monthIdx < 0 || day < 1 || day > 31) continue;
    let candidate = new Date(base.getFullYear(), monthIdx, day);
    if (candidate.getTime() < base.getTime()) candidate = new Date(base.getFullYear() + 1, monthIdx, day);
    const dateStr = iso(candidate);
    const id = makeSpanId('date', m[1], counts);
    if (ignored.has(id)) { blocked.push([start, end]); continue; }
    return { id, kind: 'date', start, end, raw: m[1], label: formatDueBadge(dateStr, now), value: dateStr };
  }

  // 4. "next week", "today", "tonight", "tomorrow", "tmrw", weekdays (full names, or short names with explicit cue)
  const fullDays = DAYS.join('|');
  const shortDays = DAY_SHORT.join('|');
  const kwRe = new RegExp(
    `(?:^|\\s)(${cue}(?:next\\s+week|today|tonight|tomorrow|tmrw|(?:next\\s+|this\\s+)?(?:${fullDays})))` +
      `|(?:^|\\s)((?:due(?:\\s+on)?|by|before|on|next|this)\\s+(?:${shortDays}))(?=\\s|$|[,.;!?])`,
    'gi',
  );
  while ((m = kwRe.exec(text)) !== null) {
    const matched = m[1] || m[2];
    const lead = m[0].length - matched.length;
    const start = m.index + lead;
    const end = m.index + m[0].length;
    if (text[start - 1] === '-' || text[end] === '-') continue;
    if (overlaps(occupied, start, end) || overlaps(blocked, start, end)) continue;
    // Skip movie/proper phrase like "Friday the 13th"
    if (/^\s+the\s+\d+/i.test(text.slice(end))) continue;

    const clean = matched
      .toLowerCase()
      .replace(/^(?:due(?:\s+on)?|by|before|on|for)\s+/, '')
      .trim();

    let dateStr: string | null = null;
    if (clean === 'next week') {
      dateStr = addDays(base, 7);
    } else if (clean.startsWith('next ')) {
      const wd = clean.slice(5).trim();
      const idx = DAYS.findIndex(d => d === wd || d.startsWith(wd));
      if (idx >= 0) {
        const until = (idx - base.getDay() + 7) % 7 || 7;
        dateStr = addDays(base, until <= 2 ? until + 7 : until);
      }
    } else if (clean.startsWith('this ')) {
      const wd = clean.slice(5).trim();
      const idx = DAYS.findIndex(d => d === wd || d.startsWith(wd));
      if (idx >= 0) dateStr = addDays(base, ((idx - base.getDay() + 7) % 7));
    } else {
      dateStr = parseQuickDate(clean, now);
    }
    if (!dateStr) continue;

    const id = makeSpanId('date', matched, counts);
    if (ignored.has(id)) { blocked.push([start, end]); continue; }
    return { id, kind: 'date', start, end, raw: matched, label: formatDueBadge(dateStr, now), value: dateStr };
  }

  return null;
}

/** "hide until Friday", "hidden till Jan 10", "snooze until next week". */
function findHideCandidate(
  text: string,
  now: Date,
  occupied: Array<[number, number]>,
  counts: Map<string, number>,
  ignored: ReadonlySet<string>,
): { span: ParsedMetaSpan | null; blocked: Array<[number, number]> } {
  const re = /(?:^|\s)((?:hide|hidden|snooze)\s+(?:until|till|til)\s+)/gi;
  const blocked: Array<[number, number]> = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const start = m.index + (m[0].length - m[1].length);
    const cueEnd = start + m[1].length;
    const date = findDateCandidates(text.slice(cueEnd), now, [], new Map(), new Set());
    if (!date || date.start !== 0) continue;
    const end = cueEnd + date.end;
    if (overlaps(occupied, start, end)) continue;
    const raw = text.slice(start, end);
    const id = makeSpanId('hide', raw, counts);
    // A dismissed phrase stays plain text; its date must not turn into a due date either.
    if (ignored.has(id)) { blocked.push([start, end]); continue; }
    return { span: { id, kind: 'hide', start, end, raw, label: formatHideBadge(String(date.value), now), value: String(date.value) }, blocked };
  }
  return { span: null, blocked };
}

interface TimeAtom {
  h: number;
  mins: number;
  meridiem?: 'am' | 'pm';
  hasColon: boolean;
  isKeyword: boolean;
}

function parseTimeAtom(raw: string): TimeAtom | null {
  const s = raw.trim().toLowerCase();
  if (s === 'noon') return { h: 12, mins: 0, meridiem: 'pm', hasColon: false, isKeyword: true };
  if (s === 'midnight') return { h: 0, mins: 0, meridiem: 'am', hasColon: false, isKeyword: true };
  const m = s.match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/);
  if (!m) return null;
  const h = Number(m[1]);
  const mins = m[2] ? Number(m[2]) : 0;
  const meridiem = m[3] as 'am' | 'pm' | undefined;
  if (mins < 0 || mins > 59) return null;
  if (meridiem) {
    if (h < 1 || h > 12) return null;
    return { h, mins, meridiem, hasColon: !!m[2], isKeyword: false };
  }
  if (h < 0 || h > 23) return null;
  return { h, mins, hasColon: !!m[2], isKeyword: false };
}

function atomToMinutes(atom: TimeAtom, forcedMeridiem?: 'am' | 'pm'): number {
  if (atom.isKeyword) return atom.h * 60 + atom.mins;
  const ap = atom.meridiem ?? forcedMeridiem;
  if (ap) {
    let h24 = atom.h % 12;
    if (ap === 'pm') h24 += 12;
    return h24 * 60 + atom.mins;
  }
  return atom.h * 60 + atom.mins;
}

function findTimeRangeCandidate(
  text: string,
  occupied: Array<[number, number]>,
  counts: Map<string, number>,
  ignored: ReadonlySet<string>,
  blockedTime: Array<[number, number]>,
): ParsedMetaSpan | null {
  const timeAtom = '(?:noon|midnight|\\d{1,2}(?::\\d{2})?(?:\\s*(?:am|pm))?)';
  const rangeRe = new RegExp(
    `(?:^|\\s)((?:(?:from|between|at)\\s+)?(${timeAtom})\\s*(?:to|until|till|–|—|-)\\s*(${timeAtom}))(?=\\s|$|[,.;!?])`,
    'gi',
  );
  let m: RegExpExecArray | null;
  while ((m = rangeRe.exec(text)) !== null) {
    const raw = m[1];
    const lead = m[0].length - raw.length;
    const start = m.index + lead;
    const end = m.index + m[0].length;
    if (text[start - 1] === '-' || text[end] === '-') continue;
    if (overlaps(occupied, start, end) || overlaps(blockedTime, start, end)) continue;

    const hasCue = /^(?:from|between|at)\s+/i.test(raw);
    const sAtom = parseTimeAtom(m[2]);
    const eAtom = parseTimeAtom(m[3]);
    if (!sAtom || !eAtom) continue;

    // Require a clear time signal (am/pm, noon/midnight, :mm, or from/between cue) so "pages 3-5" never matches.
    const hasSignal =
      hasCue ||
      !!sAtom.meridiem ||
      !!eAtom.meridiem ||
      sAtom.hasColon ||
      eAtom.hasColon ||
      sAtom.isKeyword ||
      eAtom.isKeyword;
    if (!hasSignal) continue;
    if (!sAtom.meridiem && !eAtom.meridiem && !sAtom.hasColon && !eAtom.hasColon && !/^(?:from|between)\s+/i.test(raw)) {
      continue;
    }

    let startMin: number;
    let endMin: number;
    if (eAtom.meridiem || eAtom.isKeyword || eAtom.h > 12) {
      endMin = atomToMinutes(eAtom);
      if (sAtom.meridiem || sAtom.isKeyword || sAtom.h > 12) {
        startMin = atomToMinutes(sAtom);
      } else {
        const amCand = atomToMinutes(sAtom, 'am');
        const pmCand = atomToMinutes(sAtom, 'pm');
        const amDiff = endMin - amCand;
        const pmDiff = endMin - pmCand;
        if (pmDiff > 0 && pmDiff <= 12 * 60 && (eAtom.meridiem === 'pm' || eAtom.isKeyword || amDiff > 12 * 60)) {
          startMin = pmCand;
        } else if (amDiff > 0 && amDiff <= 12 * 60) {
          startMin = amCand;
        } else {
          startMin = pmDiff > 0 ? pmCand : amCand;
        }
      }
    } else if (sAtom.meridiem || sAtom.isKeyword || sAtom.h > 12) {
      startMin = atomToMinutes(sAtom);
      const amCand = atomToMinutes(eAtom, 'am');
      const pmCand = atomToMinutes(eAtom, 'pm');
      const amDiff = amCand - startMin;
      const pmDiff = pmCand - startMin;
      endMin = amDiff > 0 && amDiff <= 12 * 60 ? amCand : pmCand;
    } else {
      const sH = sAtom.h >= 1 && sAtom.h <= 6 ? sAtom.h + 12 : sAtom.h;
      startMin = sH * 60 + sAtom.mins;
      let eH = eAtom.h;
      if (eH * 60 + eAtom.mins <= startMin) eH += 12;
      endMin = eH * 60 + eAtom.mins;
    }

    const dur = endMin - startMin;
    if (dur <= 0 || dur > 16 * 60) continue;

    const id = makeSpanId('time', raw, counts);
    if (ignored.has(id)) {
      blockedTime.push([start, end]);
      continue;
    }
    const hhmm = `${String(Math.floor(startMin / 60)).padStart(2, '0')}:${String(startMin % 60).padStart(2, '0')}`;
    return {
      id,
      kind: 'time',
      start,
      end,
      raw,
      label: formatTimeRangeBadge(startMin, endMin),
      value: hhmm,
      duration: dur,
    };
  }
  return null;
}

function findTimeCandidates(
  text: string,
  occupied: Array<[number, number]>,
  counts: Map<string, number>,
  ignored: ReadonlySet<string>,
  blockedTime: Array<[number, number]>,
): ParsedMetaSpan | null {
  const patterns: Array<{ re: RegExp; calc: (m: RegExpExecArray) => string | null }> = [
    // "at noon" / "at midnight"
    {
      re: /(?:^|\s)((?:at\s+)?(noon|midnight))(?=\s|$|[,.;!?])/gi,
      calc: (m) => (m[2].toLowerCase() === 'noon' ? '12:00' : '00:00'),
    },
    // Explicit am/pm: "at 3pm", "3:30 pm", "at 10:15am"
    {
      re: /(?:^|\s)((?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm))(?=\s|$|[,.;!?])/gi,
      calc: (m) => {
        let h = Number(m[2]);
        const mins = m[3] ? Number(m[3]) : 0;
        const ap = m[4].toLowerCase();
        if (h < 1 || h > 12 || mins < 0 || mins > 59) return null;
        if (ap === 'pm' && h < 12) h += 12;
        if (ap === 'am' && h === 12) h = 0;
        return `${String(h).padStart(2, '0')}:${String(mins).padStart(2, '0')}`;
      },
    },
    // Cued "at HH:MM" or "at H" (without unit words after it)
    {
      re: /(?:^|\s)(at\s+(\d{1,2})(?::(\d{2}))?)(?!\s*(?:am|pm|h|hr|hrs|hour|hours|m|min|mins|minute|minutes|st|nd|rd|th))(?=\s|$|[,.;!?])/gi,
      calc: (m) => {
        let h = Number(m[2]);
        const mins = m[3] ? Number(m[3]) : 0;
        if (h < 0 || h > 23 || mins < 0 || mins > 59) return null;
        if (!m[3] && h >= 1 && h <= 6) h += 12; // "at 3" -> 15:00
        return `${String(h).padStart(2, '0')}:${String(mins).padStart(2, '0')}`;
      },
    },
  ];

  for (const { re, calc } of patterns) {
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      const lead = m[0].length - m[1].length;
      const start = m.index + lead;
      const end = m.index + m[0].length;
      if (text[start - 1] === '-' || text[end] === '-') continue;
      if (overlaps(occupied, start, end) || overlaps(blockedTime, start, end)) continue;
      const hhmm = calc(m);
      if (!hhmm) continue;
      const id = makeSpanId('time', m[1], counts);
      if (ignored.has(id)) {
        blockedTime.push([start, end]);
        continue;
      }
      return { id, kind: 'time', start, end, raw: m[1], label: formatTimeBadge(hhmm), value: hhmm };
    }
  }
  return null;
}

function findTagCandidate(
  text: string,
  live: TagDef[],
  occupied: Array<[number, number]>,
  counts: Map<string, number>,
  ignored: ReadonlySet<string>,
  allowPlainTags: boolean,
): ParsedMetaSpan | null {
  // 1. Explicit #tag (// tags are parsed first as a complete name).
  const explicitRe = /(?:^|\s)((?:#|\/\/)([^#@]+?))(?=\s+(?:#|\/\/|@|(?:for|takes|taking|by|on|due|before|at|in)\b)|$)/gi;
  let m: RegExpExecArray | null;
  // Also fallback: try strict greedy match right after # or // to match existing tags cleanly
  const tagsByLength = [...live].sort((a, b) => lastPart(b.label).length - lastPart(a.label).length);
  const hashPositions: Array<{ start: number; prefixLen: number }> = [];
  const markerRe = /(?:^|\s)(#)/g;
  while ((m = markerRe.exec(text)) !== null) {
    const lead = m[0].length - m[1].length;
    hashPositions.push({ start: m.index + lead, prefixLen: m[1].length });
  }

  for (const pos of hashPositions) {
    const afterMarker = text.slice(pos.start + pos.prefixLen);
    // Try longest matching live tag name at this # or // marker first
    let matchedTag: TagDef | undefined;
    let matchedLen = 0;
    for (const tag of tagsByLength) {
      const candidates = Array.from(new Set([tag.label.trim(), lastPart(tag.label)])).filter(Boolean);
      for (const name of candidates) {
        const re = new RegExp(`^(${escapeRegex(name)})(?=\\s|$|[,.;!?])`, 'i');
        const hit = afterMarker.match(re);
        if (hit && hit[1].length > matchedLen) {
          matchedTag = tag;
          matchedLen = hit[1].length;
        }
      }
    }
    // Single-token fallback like splitTrailingTag for #foo when no multi-word hit matched
    if (!matchedTag) {
      const single = afterMarker.match(/^(\S+)/);
      if (single) {
        const hit = resolveTagHit(single[1], live);
        if (hit) {
          matchedTag = hit;
          matchedLen = single[1].length;
        } else {
          // Unknown #token — reserve it so plain-English matchers don't nibble inside "#coats"
          occupied.push([pos.start, pos.start + pos.prefixLen + single[1].length]);
          continue;
        }
      }
    }
    if (matchedTag) {
      const end = pos.start + pos.prefixLen + matchedLen;
      if (!overlaps(occupied, pos.start, end)) {
        const raw = text.slice(pos.start, end);
        const id = makeSpanId('tag', raw, counts);
        if (!ignored.has(id)) {
          return { id, kind: 'tag', start: pos.start, end, raw, label: lastPart(matchedTag.label), value: matchedTag.value };
        }
      }
    }
  }
  void explicitRe;

  if (!allowPlainTags) return null;

  // 2. Plain-English tag matching against existing categories (longest & leaf names first).
  const candidateEntries: Array<{ tag: TagDef; name: string }> = [];
  for (const tag of live) {
    const names = Array.from(new Set([tag.label.trim(), lastPart(tag.label)])).filter(n => n.length >= 2);
    for (const name of names) candidateEntries.push({ tag, name });
  }
  candidateEntries.sort((a, b) => b.name.length - a.name.length);

  // Pass 2a: Cue-led plain tags ("for Coast", "in Coast", "under Coast", "tag Coast")
  // Pass 2a: Cue-led plain tags ("for Coast", "under Coast", "tag Coast")
  const blocked: Array<[number, number]> = [];
  for (const { tag, name } of candidateEntries) {
    const re = new RegExp(`(?:^|\\s)((?:for|under|tag)\\s+${escapeRegex(name)})(?=\\s|$|[,.;!?])`, 'gi');
    while ((m = re.exec(text)) !== null) {
      const lead = m[0].length - m[1].length;
      const start = m.index + lead;
      const end = m.index + m[0].length;
      if (text[start - 1] === '-' || text[end] === '-') continue;
      if (overlaps(occupied, start, end) || overlaps(blocked, start, end)) continue;
      const remaining = (text.slice(0, start) + ' ' + text.slice(end)).replace(/\s+/g, ' ').trim();
      if (!remaining || STOP_WORDS.has(remaining.toLowerCase())) continue;
      const id = makeSpanId('tag', m[1], counts);
      if (ignored.has(id)) { blocked.push([start, end]); continue; }
      return { id, kind: 'tag', start, end, raw: m[1], label: lastPart(tag.label), value: tag.value };
    }
  }

  // Pass 2b: Trailing standalone plain-English tag names (nothing unoccupied after the tag)
  const hasUnoccupiedAfter = (pos: number) => {
    for (let i = pos; i < text.length; i++) {
      if (occupied.some(([a, b]) => i >= a && i < b)) continue;
      if (!/[\s,.;:!?]/.test(text[i])) return true;
    }
    return false;
  };
  for (const { tag, name } of candidateEntries) {
    const re = new RegExp(`(?:^|\\s)(${escapeRegex(name)})(?=\\s|$|[,.;!?])`, 'gi');
    const hits: Array<{ start: number; end: number; raw: string }> = [];
    while ((m = re.exec(text)) !== null) {
      const lead = m[0].length - m[1].length;
      const start = m.index + lead;
      const end = m.index + m[0].length;
      if (text[start - 1] === '-' || text[end] === '-' || text[start - 1] === '#' || text[start - 1] === '/') continue;
      if (overlaps(occupied, start, end) || overlaps(blocked, start, end)) continue;
      if (hasUnoccupiedAfter(end)) continue;
      hits.push({ start, end, raw: m[1] });
    }
    for (let i = hits.length - 1; i >= 0; i--) {
      const h = hits[i];
      const remaining = (text.slice(0, h.start) + ' ' + text.slice(h.end)).replace(/\s+/g, ' ').trim();
      if (!remaining || STOP_WORDS.has(remaining.toLowerCase())) continue;
      const id = makeSpanId('tag', h.raw, counts);
      if (ignored.has(id)) { blocked.push([h.start, h.end]); continue; }
      return { id, kind: 'tag', start: h.start, end: h.end, raw: h.raw, label: lastPart(tag.label), value: tag.value };
    }
  }

  return null;
}

function stripSpans(text: string, spans: ParsedMetaSpan[]): string {
  if (spans.length === 0) return text.trim();
  const sorted = [...spans].sort((a, b) => a.start - b.start);
  let out = '';
  let cursor = 0;
  for (const s of sorted) {
    if (s.start > cursor) out += text.slice(cursor, s.start);
    cursor = Math.max(cursor, s.end);
  }
  out += text.slice(cursor);
  return out
    .replace(/\s+/g, ' ')
    .replace(/^[\s,.;:]+|[\s,;]+$/g, '')
    .trim();
}

export function parseTitleMeta(text: string, tags: TagDef[], options: ParseTitleOptions = {}): ParsedTitleMeta {
  const {
    now = new Date(),
    ignored = new Set<string>(),
    allowPlainTags = true,
    allowDate = true,
    allowTime = true,
    allowDuration = true,
    allowHide = false,
  } = options;

  const live = tags.filter(t => !t.archived);
  const occupied: Array<[number, number]> = [];
  const blockedTime: Array<[number, number]> = [];
  const counts = new Map<string, number>();
  const spans: ParsedMetaSpan[] = [];

  // Reserve the entire explicit // name before date and duration parsing.
  // A tag such as "Next Week" must not silently become a due date.
  for (const shortcut of slashTagSpans(text)) {
    occupied.push([shortcut.start, shortcut.end]);
    const hit = resolveTagHit(shortcut.query, live);
    if (!hit || spans.some(s => s.kind === 'tag')) continue;
    const end = shortcut.start + 2 + shortcut.query.trimEnd().length;
    const raw = text.slice(shortcut.start, end);
    const id = makeSpanId('tag', raw, counts);
    if (!ignored.has(id)) spans.push({ id, kind: 'tag', start: shortcut.start, end, raw, label: lastPart(hit.label), value: hit.value });
  }

  // Match time ranges first ("from 3 to 5pm") so they set both start time and duration
  // cleanly without leaving "from 3 to" orphaned or falling back to "5pm".
  const rangeSpan = allowTime ? findTimeRangeCandidate(text, occupied, counts, ignored, blockedTime) : null;
  if (rangeSpan) {
    occupied.push([rangeSpan.start, rangeSpan.end]);
    spans.push(rangeSpan);
  }
  if (allowDuration && !rangeSpan?.duration) {
    const dur = findDurationCandidates(text, occupied, counts, ignored);
    if (dur) {
      occupied.push([dur.start, dur.end]);
      spans.push(dur);
    }
  }
  if (allowHide) {
    const hide = findHideCandidate(text, now, occupied, counts, ignored);
    occupied.push(...hide.blocked);
    if (hide.span) {
      occupied.push([hide.span.start, hide.span.end]);
      spans.push(hide.span);
    }
  }
  if (allowDate) {
    const dt = findDateCandidates(text, now, occupied, counts, ignored);
    if (dt) {
      occupied.push([dt.start, dt.end]);
      spans.push(dt);
    }
  }
  if (allowTime && !rangeSpan) {
    const tm = findTimeCandidates(text, occupied, counts, ignored, blockedTime);
    if (tm) {
      occupied.push([tm.start, tm.end]);
      spans.push(tm);
    }
  }
  const tag = spans.some(s => s.kind === 'tag') ? null : findTagCandidate(text, live, occupied, counts, ignored, allowPlainTags);
  if (tag) {
    occupied.push([tag.start, tag.end]);
    spans.push(tag);
  }

  const title = stripSpans(text, spans);
  const result: ParsedTitleMeta = { title, spans };
  const tagSpan = spans.find(s => s.kind === 'tag');
  const dateSpan = spans.find(s => s.kind === 'date');
  const timeSpan = spans.find(s => s.kind === 'time');
  const durationSpan = spans.find(s => s.kind === 'duration');
  if (tagSpan) result.category = String(tagSpan.value);
  if (dateSpan) result.dueDate = String(dateSpan.value);
  const hideSpan = spans.find(s => s.kind === 'hide');
  if (hideSpan) result.hiddenUntil = String(hideSpan.value);
  if (timeSpan) result.time = String(timeSpan.value);
  if (rangeSpan?.duration && allowDuration) result.duration = rangeSpan.duration;
  else if (durationSpan) result.duration = Number(durationSpan.value);
  return result;
}

export function splitTitleMeta(text: string, tags: TagDef[], now = new Date()): { title: string; category?: string; dueDate?: string } {
  // Keep strict trailing/explicit shortcut behavior intact for legacy callers and unit checks.
  let rest = text.trim();
  let category: string | undefined;
  let dueDate: string | undefined;
  for (let i = 0; i < 4; i++) {
    const d = rest.match(/(^|\s)@(\S+)$/);
    const date = d ? parseQuickDate(d[2], now) : null;
    if (d && date && !dueDate) { dueDate = date; rest = rest.slice(0, (d.index ?? 0) + d[1].length).trim(); continue; }
    const t = splitTrailingTag(rest, tags);
    if (t.category && !category) { category = t.category; rest = t.title; continue; }
    break;
  }
  return {
    title: rest,
    ...(category ? { category } : {}),
    ...(dueDate ? { dueDate } : {}),
  };
}
