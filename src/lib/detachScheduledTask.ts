import { lastOccurrence } from '../../shared/taskRecurrence';
import { createOccurrence, getTaskSeriesId, type Task } from '@/store/taskStore';

// A move can originate in the timeline or the editor's Pick up action.
// Detach only once the destination is accepted. Keep the moved task's ID.
export function detachScheduledTask(tasks: Task[], id: string): Task[] {
  const source = tasks.find(t => t.id === id);
  if (!source?.linked || !source.linkedGroupId || source.type === 'group') return tasks;
  const slot = source.originalDate || source.date;
  const series = getTaskSeriesId(source);
  const parent = tasks.find(t => !t.isRecurrenceInstance && t.recurrence &&
    (t.id === source.recurrenceParentId || getTaskSeriesId(t) === series));
  const detached: Task = {
    ...source, linked: false, linkedGroupId: undefined, detachedFromSeries: true,
    recurrence: undefined, recurrenceExceptions: undefined, type: 'one-time',
    isRecurrenceInstance: false, recurrenceParentId: undefined, seriesId: undefined,
    isRoutine: false, originalDate: undefined,
  };
  if (parent !== source || !source.recurrence) {
    return tasks.map(t => {
      if (t === source) return detached;
      if (t !== parent) return t;
      return { ...t, recurrenceExceptions: [...new Set([...(t.recurrenceExceptions ?? []), slot])].sort() };
    });
  }

  // The first occurrence also owns the rule. Promote the next slot before
  // detaching it, including when that slot hasn't been materialized yet.
  const rule = source.recurrence;
  const skipped = new Set(source.recurrenceExceptions);
  let index = 2;
  let next = lastOccurrence(rule, slot, index);
  while (next && skipped.has(next)) next = lastOccurrence(rule, slot, ++index);
  if (!next || (rule.end && next > rule.end.on)) return tasks.map(t => t === source ? detached : t);

  const member = (t: Task) => t.isRecurrenceInstance && !t.detachedFromSeries &&
    (t.recurrenceParentId === id || getTaskSeriesId(t) === series);
  const existing = tasks.find(t => member(t) && (t.originalDate || t.date) === next);
  const successor = existing ?? createOccurrence(source, next, source);
  const nextSeries = series === id ? successor.id : series;
  const root: Task = {
    ...successor, seriesId: nextSeries, isRecurrenceInstance: false, recurrenceParentId: undefined,
    recurrenceExceptions: source.recurrenceExceptions,
    recurrence: rule.end?.after ? { ...rule, end: { ...rule.end, after: Math.max(1, rule.end.after - index + 1) } } : rule,
  };
  const updated = tasks.map(t => {
    if (t === source) return detached;
    if (t === existing) return root;
    return member(t) ? { ...t, recurrenceParentId: root.id, seriesId: nextSeries } : t;
  });
  if (!existing) updated.push(root);
  return updated;
}
