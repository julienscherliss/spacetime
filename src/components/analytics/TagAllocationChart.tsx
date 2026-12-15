import { Fragment, useRef, useState } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import type { TagBreakdown } from '@/hooks/useAnalyticsData';
import { DIRECT_TAG_SUFFIX, formatMinutes, progressPercent } from '@/lib/analytics';

/*
 * Time by tag. One bar per tag on a shared scale: light gray for everything
 * scheduled, graphite for the part that was completed. Names on the left,
 * the chosen measure on the right, and a quiet change against the previous
 * equivalent period. Exact values appear on hover, focus or a first tap.
 */

type Row = TagBreakdown;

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
    const tag = item.tag.split('/')[0];
    const existing = parents.get(tag);
    if (existing) add(existing, item);
    else parents.set(tag, { ...item, tag, label: item.label.split('/')[0].trim() });
  }
  return [...parents.values()].sort((a, b) => b.scheduledMinutes - a.scheduledMinutes);
}

/** Direct children of a parent tag, with work tagged on the parent itself as its own row. */
function getSubtags(data: Row[], parent: string): Row[] {
  const prefix = parent + '/';
  const depth = parent.split('/').length + 1;
  const children = new Map<string, Row>();
  for (const item of data) {
    if (item.tag !== parent && !item.tag.startsWith(prefix)) continue;
    const key = item.tag === parent ? parent + DIRECT_TAG_SUFFIX : item.tag.split('/').slice(0, depth).join('/');
    const label = item.tag === parent ? 'No subtag'
      : item.label.split('/')[depth - 1]?.trim() || item.tag.split('/')[depth - 1];
    const existing = children.get(key);
    if (existing) add(existing, item);
    else children.set(key, { ...item, tag: key, label });
  }
  return [...children.values()].sort((a, b) => b.scheduledMinutes - a.scheduledMinutes);
}

function hasSubtags(data: Row[], parent: string) {
  return !parent.endsWith(DIRECT_TAG_SUFFIX) && data.some(item => item.tag.startsWith(parent + '/'));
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

function exactLine(item: Row, before?: Row) {
  const parts = [
    `${formatMinutes(item.completedMinutes)} completed of ${formatMinutes(item.scheduledMinutes)} scheduled`,
    `${item.completedCount} of ${item.taskCount} ${item.taskCount === 1 ? 'task' : 'tasks'} done`,
  ];
  if (before) parts.push(`${formatMinutes(before.scheduledMinutes)} scheduled the period before`);
  return parts.join(' · ');
}

interface Props {
  data: Row[];
  dataType: string;
  /** The previous equivalent period, at the same level of detail as `data`. */
  previous?: Row[];
  onTagClick?: (tag: string) => void;
}

export function TagAllocationChart({ data, dataType, previous, onTagClick }: Props) {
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
  // One scale for every row, parents and subtags alike, so lengths compare honestly.
  const scale = rate ? 100 : Math.max(1, ...rows.map(r => dataType === 'scheduled-time' || dataType === 'completed-time'
    ? r.scheduledMinutes : r.taskCount));

  const toggle = (tag: string) => setExpanded(prev => {
    const next = new Set(prev);
    if (next.has(tag)) next.delete(tag); else next.add(tag);
    return next;
  });

  const renderRow = (item: Row, before: Row | undefined, depth: number) => {
    const value = measureValue(item, dataType);
    const time = dataType === 'scheduled-time' || dataType === 'completed-time';
    const total = rate ? 100 : time ? item.scheduledMinutes : item.taskCount;
    const done = rate ? value : time ? item.completedMinutes : item.completedCount;
    const subs = depth === 0 && hasSubtags(data, item.tag);
    const open = expanded.has(item.tag);
    const change = previous ? formatChange(value, before ? measureValue(before, dataType) : 0, dataType) : '';
    const isPinned = pinned === item.tag;
    const readOnly = item.tag.endsWith(DIRECT_TAG_SUFFIX) && !onTagClick;

    return (
      <div key={item.tag} className="paper-tagbar" data-depth={depth || undefined}
        onMouseEnter={() => setHover(item.tag)} onMouseLeave={() => setHover(h => h === item.tag ? null : h)}>
        <button type="button" className="paper-tagbar-hit" disabled={readOnly}
          aria-label={`${item.label}: ${formatMeasure(value, dataType)}${change === 'new' ? ', new this period' : change ? `, ${change} on the period before` : ''}. ${exactLine(item, before)}`}
          onPointerDown={e => { pointer.current = e.pointerType; }}
          onKeyUp={e => { if (e.key === 'Tab') setPinned(item.tag); }}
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
          </span>
          <span className="paper-tagbar-value paper-num" aria-hidden>{formatMeasure(value, dataType)}</span>
          <span className="paper-tagbar-change paper-num" aria-hidden>{change}</span>
        </button>
        {subs && (
          <button type="button" className="paper-tagbar-more" aria-label={`Subtags of ${item.label}`} aria-expanded={open}
            onClick={() => toggle(item.tag)}>
            {open ? 'Hide subtags' : 'Subtags'}
          </button>
        )}
        {isPinned && <p className="paper-tagbar-exact" aria-hidden>{exactLine(item, before)}</p>}
      </div>
    );
  };

  const lookup = (tag: string, list?: Row[]) => {
    if (!list) return undefined;
    const top = aggregateToParent(list).find(r => r.tag === tag);
    if (top) return top;
    const parent = tag.split('/')[0].replace(DIRECT_TAG_SUFFIX, '');
    return getSubtags(list, parent).find(r => r.tag === tag);
  };
  const hovered = hover ? lookup(hover, data) : undefined;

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
          ? <><span className="text-foreground">{hovered.label}</span> · {exactLine(hovered, lookup(hovered.tag, previous))}</>
          : <><i data-done /> completed <i /> scheduled · planned durations, not tracked time</>}
      </p>
    </div>
  );
}
