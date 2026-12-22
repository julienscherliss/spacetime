import { Fragment, useRef, useState } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import type { TagBreakdown } from '@/hooks/useAnalyticsData';
import type { Goal } from '@/store/goalsStore';
import { DIRECT_TAG_SUFFIX, formatMinutes, progressPercent } from '@/lib/analytics';

/*
 * Time by tag. One bar per tag on a shared scale: light gray for everything
 * scheduled, graphite for the part that was completed. Names on the left,
 * the chosen measure on the right, and markers for applicable goals. Exact
 * values and comparisons appear on hover, focus or a first tap.
 */

type Row = TagBreakdown;
const rowPath = (item: Row) => item.path ?? item.tag.split('/').map((_, i, parts) => parts.slice(0, i + 1).join('/'));

function add(into: Row, item: Row) {
  into.scheduledMinutes += item.scheduledMinutes;
  into.completedMinutes += item.completedMinutes;
  into.taskCount += item.taskCount;
  into.completedCount += item.completedCount;
}

/** Aggregate subtags into their top-level parent. */
export function aggregateToParent(data: Row[]): Row[] {
  const parents = new Map<string, Row>();
  for (const item of data) {
    const tag = rowPath(item)[0];
    const existing = parents.get(tag);
    if (existing) add(existing, item);
    else parents.set(tag, { ...item, tag, label: item.label.split('/')[0].trim() });
  }
  return [...parents.values()].sort((a, b) => b.scheduledMinutes - a.scheduledMinutes);
}

/** Direct children of a parent tag, with work tagged on the parent itself as its own row. */
function getSubtags(data: Row[], parent: string): Row[] {
  const children = new Map<string, Row>();
  for (const item of data) {
    const path = rowPath(item);
    const index = path.indexOf(parent);
    if (index < 0) continue;
    const key = item.tag === parent ? parent + DIRECT_TAG_SUFFIX : path[index + 1];
    const label = item.tag === parent ? 'No subtag'
      : item.label.split('/')[index + 1]?.trim() || key;
    const existing = children.get(key);
    if (existing) add(existing, item);
    else children.set(key, { ...item, tag: key, label });
  }
  return [...children.values()].sort((a, b) => b.scheduledMinutes - a.scheduledMinutes);
}

function hasSubtags(data: Row[], parent: string) {
  return !parent.endsWith(DIRECT_TAG_SUFFIX) && data.some(item => item.tag !== parent && rowPath(item).includes(parent));
}

export function measureValue(item: Pick<Row, 'scheduledMinutes' | 'completedMinutes' | 'taskCount' | 'completedCount'>, dataType: string) {
  switch (dataType) {
    case 'completed-time': return item.completedMinutes;
    case 'task-count': return item.taskCount;
    case 'completion-rate': return progressPercent(item.completedCount, item.taskCount);
    default: return item.scheduledMinutes;
  }
}

export function formatMeasure(value: number, dataType: string) {
  if (dataType === 'task-count') return `${value} ${value === 1 ? 'task' : 'tasks'}`;
  if (dataType === 'completion-rate') return `${value}%`;
  return formatMinutes(value);
}

/** "+2h", "−45m", "new"; nothing when there is no meaningful change. */
export function formatChange(now: number, before: number | undefined, dataType: string) {
  if (before === undefined) return '';
  if (before === 0) return now > 0 ? 'new' : '';
  const diff = now - before;
  if (diff === 0) return '';
  const sign = diff > 0 ? '+' : '−';
  const abs = Math.abs(diff);
  if (dataType === 'task-count') return `${sign}${abs}`;
  if (dataType === 'completion-rate') return `${sign}${abs} pts`;
  return `${sign}${formatMinutes(abs)}`;
}

function exactLine(item: Row, dataType: string, goals: Goal[], change: string) {
  const parts = [
    `${formatMinutes(item.completedMinutes)} completed of ${formatMinutes(item.scheduledMinutes)} scheduled`,
    `${item.completedCount} of ${item.taskCount} ${item.taskCount === 1 ? 'task' : 'tasks'} done`,
  ];
  if (change) parts.push(change === 'new' ? 'New this period' : `${change} vs. the period before`);
  for (const goal of goals) {
    const current = goal.metric === 'completed-tasks' ? item.completedCount
      : goal.metric === 'completed-minutes' ? item.completedMinutes : item.scheduledMinutes;
    const format = goal.metric === 'completed-tasks' ? (value: number) => `${value} tasks` : formatMinutes;
    const metric = goal.metric === 'scheduled-minutes' ? 'scheduled' : 'completed';
    const limit = goal.mode === 'limit';
    const excess = limit && current > goal.target ? ` (${format(current - goal.target)} over)` : '';
    parts.push(`${format(current)} of ${format(goal.target)} ${metric} ${limit ? 'limit' : 'target'}${excess}`);
  }
  return parts.join(' · ');
}

interface Props {
  data: Row[];
  dataType: string;
  /** The previous equivalent period, at the same level of detail as `data`. */
  previous?: Row[];
  goals?: Goal[];
  onTagClick?: (tag: string) => void;
}

export function TagAllocationChart({ data, dataType, previous, goals = [], onTagClick }: Props) {
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  // Mouse hover fills the legend line; touch and keyboard reveal values under the row.
  const [hover, setHover] = useState<string | null>(null);
  const [pinned, setPinned] = useState<string | null>(null);
  const pointer = useRef<string>('mouse');
  const reduce = useReducedMotion();

  if (data.length === 0) return null;

  const rows = aggregateToParent(data);
  const prevRows = previous ? aggregateToParent(previous) : undefined;
  const rate = dataType === 'completion-rate';
  const time = dataType === 'scheduled-time' || dataType === 'completed-time';
  const compatibleGoals = goals.filter(g => g.target > 0 && (
    time ? g.metric !== 'completed-tasks' : dataType === 'task-count' && g.metric === 'completed-tasks'
  ));
  const goalsFor = (tag: string) => compatibleGoals.filter(g => (g.tag || 'untagged') === tag);
  // One scale for every row, including visible targets beyond the scheduled bars.
  const visibleGoals = compatibleGoals.filter(g =>
    rows.some(row => row.tag === (g.tag || 'untagged')) ||
    [...expanded].some(parent => getSubtags(data, parent).some(row => row.tag === g.tag))
  );
  const scale = rate ? 100 : Math.max(1,
    ...rows.map(r => time ? r.scheduledMinutes : r.taskCount),
    ...visibleGoals.map(g => g.target),
  );

  const comparison = (value: number, before?: Row) =>
    previous ? formatChange(value, before ? measureValue(before, dataType) : 0, dataType) : '';

  const toggle = (tag: string) => setExpanded(prev => {
    const next = new Set(prev);
    if (next.has(tag)) next.delete(tag); else next.add(tag);
    return next;
  });

  const renderRow = (item: Row, before: Row | undefined, depth: number) => {
    const value = measureValue(item, dataType);
    const total = rate ? 100 : time ? item.scheduledMinutes : item.taskCount;
    const done = rate ? value : time ? item.completedMinutes : item.completedCount;
    const subs = depth === 0 && hasSubtags(data, item.tag);
    const open = expanded.has(item.tag);
    const markers = goalsFor(item.tag);
    const details = exactLine(item, dataType, markers, comparison(value, before));
    const isPinned = pinned === item.tag;
    const readOnly = item.tag.endsWith(DIRECT_TAG_SUFFIX) && !onTagClick;

    return (
      <div key={item.tag} className="paper-tagbar" data-depth={depth || undefined}
        onMouseEnter={() => setHover(item.tag)} onMouseLeave={() => setHover(h => h === item.tag ? null : h)}>
        <button type="button" className="paper-tagbar-hit" disabled={readOnly}
          aria-label={`${item.label}: ${formatMeasure(value, dataType)}. ${details}`}
          onPointerDown={e => { pointer.current = e.pointerType; }}
          onFocus={e => { if (e.currentTarget.matches(':focus-visible')) setPinned(item.tag); }}
          onBlur={() => setPinned(p => p === item.tag ? null : p)}
          onClick={() => {
            // On touch, the first tap reveals the exact values; the second opens the tag.
            if (pointer.current === 'touch' && !isPinned) { setPinned(item.tag); return; }
            onTagClick?.(item.tag);
          }}>
          <span className="paper-tagbar-name" aria-hidden><span>{item.label}</span></span>
          <span className="paper-tagbar-track" aria-hidden>
            <motion.span className="paper-tagbar-scheduled" initial={false}
              animate={{ width: `${Math.min(100, (total / scale) * 100)}%` }}
              transition={{ duration: reduce ? 0 : 0.35, ease: [0.25, 0.1, 0.25, 1] }} />
            <motion.span className="paper-tagbar-done" initial={false}
              animate={{ width: `${Math.min(100, (done / scale) * 100)}%` }}
              transition={{ duration: reduce ? 0 : 0.35, ease: [0.25, 0.1, 0.25, 1] }} />
            {markers.map(goal => (
              <span key={goal.id} className="paper-tagbar-marker" style={{ left: `${(goal.target / scale) * 100}%` }} />
            ))}
          </span>
          <span className="paper-tagbar-value paper-num" aria-hidden>{formatMeasure(value, dataType)}</span>
        </button>
        {subs && (
          <button type="button" className="paper-tagbar-more" aria-label={`Subtags of ${item.label}`} aria-expanded={open}
            onClick={() => toggle(item.tag)}>
            {open ? 'Hide subtags' : 'Subtags'}
          </button>
        )}
        {isPinned && <p className="paper-tagbar-exact" aria-hidden>{details}</p>}
      </div>
    );
  };

  const lookup = (tag: string, list?: Row[]) => {
    if (!list) return undefined;
    const top = aggregateToParent(list).find(r => r.tag === tag);
    if (top) return top;
    const match = list.find(item => rowPath(item).includes(tag.replace(DIRECT_TAG_SUFFIX, '')));
    if (!match) return undefined;
    const parent = rowPath(match)[0];
    return getSubtags(list, parent).find(r => r.tag === tag);
  };
  const hovered = hover && hover !== pinned ? lookup(hover, data) : undefined;

  return (
    <div className="paper-tagbars">
      {rows.map(item => {
        const before = prevRows?.find(p => p.tag === item.tag);
        return (
          <Fragment key={item.tag}>
            {renderRow(item, before, 0)}
            {expanded.has(item.tag) && (
              <div className="paper-tagbar-children">
                {getSubtags(data, item.tag).map(sub => renderRow(sub,
                  previous ? getSubtags(previous, item.tag).find(p => p.tag === sub.tag) : undefined, 1))}
              </div>
            )}
          </Fragment>
        );
      })}
      <p className="paper-tagbar-legend" aria-hidden>
        {hovered
          ? <><span className="text-foreground">{hovered.label}</span> · {exactLine(hovered, dataType, goalsFor(hovered.tag),
            comparison(measureValue(hovered, dataType), lookup(hovered.tag, previous)))}</>
          : <><i data-done /> Completed{!rate && <> <i /> Scheduled</>}
              {visibleGoals.length > 0 && <><span className="paper-tagbar-legend-marker" /> Goal or limit</>}
              {time && <span className="paper-tagbar-estimate">Based on planned durations</span>}</>}
      </p>
    </div>
  );
}
