import { useMemo, useState } from 'react';
import { addDays, format, parseISO, startOfMonth, startOfWeek } from 'date-fns';
import type { DayBreakdown, HeatmapCell, TagBreakdown } from '@/hooks/useAnalyticsData';
import { formatMinutes } from '@/lib/analytics';
import { useReflectionStore } from '@/store/reflectionStore';
import { useTaskStore } from '@/store/taskStore';
import { REASON_LABELS, type ReflectionReason } from '@/utils/reflectionTips';
import { aggregateToParent } from './TagAllocationChart';

/*
 * The quieter sections under the tag bars. Each returns nothing when it has
 * nothing to say, so Insights never shows an empty heading or a placeholder.
 */

interface Bucket { key: string; label: string; title: string; scheduled: number; completed: number; today?: boolean; future?: boolean }

/** Day by day for a week or month; week by week or month by month for longer spans. */
export function DailyDistribution({ days, today }: { days: DayBreakdown[]; today: string }) {
  const [hover, setHover] = useState<number | null>(null);
  const buckets = useMemo<Bucket[]>(() => {
    const total = days.reduce((s, d) => s + d.scheduledMinutes, 0);
    if (days.length < 2 || total === 0) return [];
    const by = days.length <= 31 ? 'day' : days.length <= 7 * 26 ? 'week' : 'month';
    const map = new Map<string, Bucket>();
    for (const d of days) {
      const date = parseISO(d.date);
      const start = by === 'day' ? date : by === 'week' ? startOfWeek(date, { weekStartsOn: 1 }) : startOfMonth(date);
      const key = format(start, 'yyyy-MM-dd');
      const bucket = map.get(key) ?? {
        key,
        label: by === 'day' ? (days.length <= 7 ? format(date, 'EEE') : format(date, 'd'))
          : by === 'week' ? format(start, 'MMM d') : format(start, 'MMM'),
        title: by === 'day' ? format(date, 'EEE, MMM d') : by === 'week' ? `Week of ${format(start, 'MMM d')}` : format(start, 'MMMM yyyy'),
        scheduled: 0, completed: 0,
        today: by === 'day' && d.date === today,
        future: key > today,
      };
      bucket.scheduled += d.scheduledMinutes;
      bucket.completed += d.completedMinutes;
      map.set(key, bucket);
    }
    return [...map.values()];
  }, [days, today]);

  if (buckets.length === 0) return null;
  const max = Math.max(1, ...buckets.map(b => b.scheduled));
  const every = Math.ceil(buckets.length / 10);
  const shown = hover !== null ? buckets[hover] : undefined;

  return (
    <section className="paper-section" aria-label="Over the period">
      <h2 className="paper-section-title">Over the period</h2>
      <div className="paper-columns" onMouseLeave={() => setHover(null)} data-dense={buckets.length > 14 || undefined}>
        {buckets.map((b, i) => (
          <div key={b.key} className="paper-columns-col" role="img" onMouseEnter={() => setHover(i)}
            aria-label={`${b.title}: ${formatMinutes(b.completed)} completed of ${formatMinutes(b.scheduled)} scheduled`}>
            <span className="paper-columns-bar" data-future={b.future || undefined} style={{ height: `${(b.scheduled / max) * 100}%` }}>
              <span style={{ height: b.scheduled ? `${(b.completed / b.scheduled) * 100}%` : 0 }} />
            </span>
            <span className="paper-columns-label" data-today={b.today || undefined}>{i % every === 0 || b.today ? b.label : ''}</span>
          </div>
        ))}
      </div>
      <p className="paper-chart-caption" aria-hidden>
        {shown ? `${shown.title} · ${formatMinutes(shown.completed)} completed of ${formatMinutes(shown.scheduled)} scheduled` : 'Scheduled time, with the completed part darker'}
      </p>
    </section>
  );
}

/**
 * Twelve weeks as a field of dots, like the mark in the corner: each dot's size
 * is the time scheduled that day, its tone how much of it was completed.
 */
export function ActivityHeatmap({ data, today }: { data: HeatmapCell[]; today: string }) {
  const [hover, setHover] = useState<HeatmapCell | null>(null);
  if (!data.some(c => c.value > 0)) return null;
  const weeks = Math.max(...data.map(c => c.weekIndex)) + 1;
  const max = Math.max(...data.map(c => c.value));
  const first = parseISO(data[0].date);
  const months = Array.from({ length: weeks }, (_, w) => {
    const d = addDays(first, w * 7);
    return w === 0 || d.getDate() <= 7 ? format(d, 'MMM') : '';
  });
  const busiest = [...data].sort((a, b) => b.value - a.value)[0];

  return (
    <section className="paper-section" aria-label="Last twelve weeks">
      <h2 className="paper-section-title">Last twelve weeks</h2>
      <div className="paper-dots" style={{ gridTemplateColumns: `1.6em repeat(${weeks}, minmax(0, 1fr))` }} onMouseLeave={() => setHover(null)}>
        <span />
        {months.map((m, i) => <span key={i} className="paper-dots-month">{m}</span>)}
        {['Mon', '', 'Wed', '', 'Fri', '', ''].map((d, row) => (
          <div key={row} className="contents">
            <span className="paper-dots-day">{d ? d[0] : ''}</span>
            {Array.from({ length: weeks }, (_, w) => {
              const cell = data.find(c => c.weekIndex === w && c.dayOfWeek === row);
              if (!cell) return <span key={w} />;
              const size = cell.value ? 0.26 + 0.5 * Math.sqrt(cell.value / max) : 0.14;
              const share = cell.value ? cell.completed / cell.value : 0;
              return (
                <span key={w} className="paper-dots-cell" onMouseEnter={() => setHover(cell)}
                  role="img" aria-label={`${format(parseISO(cell.date), 'EEE, MMM d')}: ${formatMinutes(cell.completed)} completed of ${formatMinutes(cell.value)} scheduled`}>
                  <i data-today={cell.date === today || undefined} data-future={cell.date > today || undefined}
                    style={{ width: `${size * 100}%`, height: `${size * 100}%`, opacity: cell.value ? 0.22 + 0.6 * share : 0.35 }} />
                </span>
              );
            })}
          </div>
        ))}
      </div>
      <p className="paper-chart-caption" aria-hidden>
        {hover
          ? `${format(parseISO(hover.date), 'EEE, MMM d')} · ${hover.value ? `${formatMinutes(hover.completed)} completed of ${formatMinutes(hover.value)} scheduled` : 'nothing scheduled'}`
          : `Larger dots are fuller days, darker ones more completed. Fullest: ${format(parseISO(busiest.date), 'EEE, MMM d')}, ${formatMinutes(busiest.value)}.`}
      </p>
    </section>
  );
}

/** Notable changes against the previous equivalent period, in plain sentences. */
export function Shifts({ now, before, previousLabel }: { now: TagBreakdown[]; before: TagBreakdown[]; previousLabel: string }) {
  const lines = useMemo(() => {
    const a = aggregateToParent(now);
    const b = aggregateToParent(before);
    if (b.length === 0) return [];
    const tags = new Map<string, { label: string; now: number; before: number }>();
    for (const r of b) tags.set(r.tag, { label: r.label, now: 0, before: r.scheduledMinutes });
    for (const r of a) tags.set(r.tag, { label: r.label, before: tags.get(r.tag)?.before ?? 0, now: r.scheduledMinutes });
    const out: { weight: number; text: string }[] = [];
    for (const { label, now: n, before: p } of tags.values()) {
      const diff = n - p;
      if (p >= 60 && n === 0) out.push({ weight: p, text: `${label} had nothing scheduled, after ${formatMinutes(p)} ${previousLabel}.` });
      else if (p === 0 && n >= 120) out.push({ weight: n, text: `${label} is new: ${formatMinutes(n)} scheduled, none ${previousLabel}.` });
      else if (p > 0 && Math.abs(diff) >= 120 && (n >= p * 1.5 || n <= p * 0.67)) {
        out.push({ weight: Math.abs(diff), text: `${label} went from ${formatMinutes(p)} to ${formatMinutes(n)}.` });
      }
    }
    return out.sort((x, y) => y.weight - x.weight).slice(0, 4).map(o => o.text);
  }, [now, before, previousLabel]);

  if (lines.length === 0) return null;
  return (
    <section className="paper-section" aria-label="What changed">
      <h2 className="paper-section-title">What changed</h2>
      <ul className="paper-sentences">{lines.map(l => <li key={l}>{l}</li>)}</ul>
    </section>
  );
}

function reasonLabel(id: string) {
  if (id.startsWith('custom:')) return id.slice(7);
  return REASON_LABELS[id as ReflectionReason] || id;
}

/** Fixed tasks moved in this period, and the reasons given. */
export function Reflection({ range }: { range: { start: Date; end: Date } }) {
  const daily = useReflectionStore(s => s.daily);
  const tasks = useTaskStore(s => s.tasks);
  const lines = useMemo(() => {
    const from = format(range.start, 'yyyy-MM-dd');
    const to = format(range.end, 'yyyy-MM-dd');
    const reasons: Record<string, number> = {};
    const byTask = new Map<string, number>();
    let moves = 0;
    for (const [key, entry] of Object.entries(daily)) {
      const [date, taskId] = key.split('::');
      if (!date || date < from || date > to) continue;
      for (const log of entry.logs) {
        moves++;
        if (log.reason) reasons[log.reason] = (reasons[log.reason] ?? 0) + 1;
        byTask.set(taskId, (byTask.get(taskId) ?? 0) + 1);
      }
    }
    if (moves === 0) return [];
    const out = [`You moved fixed tasks ${moves === 1 ? 'once' : `${moves} times`}${byTask.size > 1 ? `, across ${byTask.size} tasks` : ''}.`];
    const top = Object.entries(reasons).sort((a, b) => b[1] - a[1]).slice(0, 3);
    if (top.length) out.push(`Reasons you gave: ${top.map(([r, n]) => `${reasonLabel(r).replace(/…$/, '').toLowerCase()}${n > 1 ? ` (${n})` : ''}`).join(', ')}.`);
    const most = [...byTask.entries()].sort((a, b) => b[1] - a[1])[0];
    const title = tasks.find(t => t.id === most[0])?.title;
    if (title && most[1] > 1) out.push(`${title} moved most, ${most[1]} times.`);
    return out;
  }, [daily, tasks, range.start, range.end]);

  if (lines.length === 0) return null;
  return (
    <section className="paper-section" aria-label="Reflection">
      <h2 className="paper-section-title">Reflection</h2>
      <ul className="paper-sentences">{lines.map(l => <li key={l}>{l}</li>)}</ul>
    </section>
  );
}
