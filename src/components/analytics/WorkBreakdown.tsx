import { useMemo } from 'react';
import type { Task } from '@/store/taskStore';
import { formatMinutes } from '@/lib/analytics';
import { timeKind } from '@/lib/billing/workTree';
import { useWorkData } from '@/components/tagTree';

/*
 * Work and personal time for the period, from the virtual Work folder:
 *   Work 27h · Billable 27h · Personal 6h
 * Scheduled time, like the rest of Insights: planned billable time is not
 * invoiceable work, so the heading says so. Zero rows are left out; the
 * section is hidden until Work has tags.
 */
export function WorkBreakdown({ tasks }: { tasks: Task[] }) {
  const { tree, byTag } = useWorkData();
  const totals = useMemo(() => {
    const t = { billable: 0, work: 0, personal: 0, untagged: 0 };
    // Same minutes as the totals above: an explicit 0 stays 0.
    for (const task of tasks) t[timeKind(task.category, byTag, tree.tags)] += task.duration ?? 30;
    return t;
  }, [tasks, tree, byTag]);

  const work = totals.billable + totals.work;
  if (tree.tags.size === 0 || work === 0) return null;
  const rows: { label: string; minutes: number; sub?: boolean }[] = [
    { label: 'Work', minutes: work },
    { label: 'Billable', minutes: totals.billable, sub: true },
    { label: 'Non-billable', minutes: totals.work, sub: true },
    { label: 'Personal', minutes: totals.personal },
    { label: 'Untagged', minutes: totals.untagged },
  ].filter(r => r.minutes > 0);
  return (
    <div className="paper-work-split" aria-label="Work and personal, scheduled">
      <h3 className="paper-work-split-title">Work and personal <span>· scheduled</span></h3>
      <ul>
        {rows.map(r => (
          <li key={r.label} data-sub={r.sub || undefined}><span>{r.label}</span><span className="paper-num">{formatMinutes(r.minutes)}</span></li>
        ))}
      </ul>
    </div>
  );
}
