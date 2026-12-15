import type { GoalProgress } from '@/hooks/useGoalsProgress';
import { formatMinutes, progressPercent } from '@/lib/analytics';

interface Props {
  progress: GoalProgress;
  compact?: boolean;
  onEdit: () => void;
}

export function GoalRow({ progress, compact, onEdit }: Props) {
  const { goal, current, target, tagLabel, periodLabel, reached } = progress;
  const limit = goal.mode === 'limit';
  const pct = progressPercent(current, target);
  const format = goal.metric === 'completed-tasks' ? String : formatMinutes;
  const metric = goal.metric === 'completed-tasks' ? 'Tasks completed'
    : goal.metric === 'completed-minutes' ? 'Time completed' : 'Time scheduled';
  const kind = limit ? 'Limit' : 'Target';
  const status = limit
    ? current > target ? `${format(current - target)} over`
      : current === target ? 'At limit' : `${format(target - current)} left`
    : reached ? 'Reached' : `${pct}%`;
  const usage = `${format(current)} / ${format(target)}`;

  return (
    <button type="button" onClick={onEdit} title={`Edit ${tagLabel} · ${kind}`}
      aria-label={`Edit ${tagLabel} ${kind.toLowerCase()}, ${metric.toLowerCase()}, ${usage}, ${status}`}
      className="block w-full py-1.5 text-left text-foreground hover:bg-foreground/5">
      <span className="flex items-baseline justify-between gap-2 text-[13px]">
        <span className="truncate font-medium">{tagLabel}</span>
        <span className="shrink-0 font-mono text-[11px] tabular-nums tracking-normal">{usage}</span>
      </span>
      <span className="my-1 block h-[3px] overflow-hidden rounded-sm bg-foreground/10">
        <span className="block h-full bg-foreground/75 transition-[width]" style={{ width: `${pct}%` }} />
      </span>
      <span className="flex justify-between gap-1 text-[11px] text-foreground/70">
        <span>{kind}{!compact && ` · ${metric} · ${periodLabel.toLowerCase()}`}</span>
        <span className={limit && current > target ? 'font-medium text-foreground' : ''}>{status}</span>
      </span>
    </button>
  );
}
