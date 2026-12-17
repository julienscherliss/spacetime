import { useState } from 'react';
import { useGoalsStore, type Goal, type GoalMetric, type GoalPeriod } from '@/store/goalsStore';
import { useLibraryStore } from '@/store/libraryStore';

interface Props {
  goal?: Goal;
  fixedTag?: string;
  weeklyOnly?: boolean;
  onClose: () => void;
}

const field = 'min-w-0 rounded border border-foreground/20 bg-background px-1 py-1.5 text-foreground';
type Option = GoalMetric | 'limit';

export function GoalForm({ goal, fixedTag, weeklyOnly, onClose }: Props) {
  const categories = useLibraryStore(s => s.categories).filter(c => !c.archived || c.value === goal?.tag);
  const goals = useGoalsStore(s => s.goals);
  const [tag, setTag] = useState(fixedTag ?? goal?.tag ?? categories[0]?.value ?? '');
  const [option, setOption] = useState<Option>(goal?.mode === 'limit' ? 'limit'
    : goal?.metric ?? (weeklyOnly ? 'limit' : 'completed-tasks'));
  const [period, setPeriod] = useState<GoalPeriod>(goal?.period ?? 'weekly');
  const time = goal && goal.metric !== 'completed-tasks' ? goal.target : 60;
  const [hours, setHours] = useState(String(Math.floor(time / 60)));
  const [minutes, setMinutes] = useState(String(time % 60));
  const [count, setCount] = useState(String(goal?.metric === 'completed-tasks' ? goal.target : 5));
  const limit = option === 'limit';
  const target = option === 'completed-tasks' ? Number(count) : Number(hours) * 60 + Number(minutes);
  const duplicate = limit && goals.some(g => g.id !== goal?.id && g.tag === tag && g.mode === 'limit');

  return (
    <form className="space-y-2 py-2 text-[12px] text-foreground"
      onKeyDown={e => {
        e.stopPropagation();
        if (e.key === 'Escape') onClose();
      }}
      onSubmit={e => {
        e.preventDefault();
        if (duplicate || !Number.isSafeInteger(target) || target <= 0) return;
        const draft = {
          tag, target, metric: limit ? 'scheduled-minutes' : option,
          period: limit || weeklyOnly ? 'weekly' : period, mode: limit ? 'limit' : 'target',
        } as const;
        const store = useGoalsStore.getState();
        if (goal) store.updateGoal(goal.id, draft);
        else store.addGoal(draft);
        onClose();
      }}
    >
      {fixedTag === undefined && (
        <select aria-label="Tag" className={`${field} w-full`} value={tag} onChange={e => setTag(e.target.value)}>
          {categories.map(c => <option key={c.value} value={c.value}>{c.label}</option>)}
          {tag && !categories.some(c => c.value === tag) && <option value={tag}>{tag}</option>}
          <option value="">Untagged</option>
        </select>
      )}
      <div className="flex flex-wrap gap-2">
        <select aria-label="Goal type" className={`${field} flex-1`} value={option} onChange={e => setOption(e.target.value as Option)}>
          <option value="limit">Weekly time limit</option>
          <option value="scheduled-minutes">{weeklyOnly ? 'Weekly time target' : 'Time scheduled'}</option>
          {!weeklyOnly && <option value="completed-minutes">Time completed</option>}
          {!weeklyOnly && <option value="completed-tasks">Tasks completed</option>}
        </select>
        {!weeklyOnly && !limit && (
          <select aria-label="Goal period" className={field} value={period} onChange={e => setPeriod(e.target.value as GoalPeriod)}>
            <option value="daily">Per day</option>
            <option value="weekly">Per week</option>
            <option value="monthly">Per month</option>
          </select>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        {option === 'completed-tasks' ? (
          <>
            <input type="number" min={1} aria-label="Tasks" className={`${field} w-16 font-mono`} value={count} onChange={e => setCount(e.target.value)} />
            tasks
          </>
        ) : (
          <>
            <input type="number" min={0} aria-label="Hours" className={`${field} w-14 font-mono`} value={hours} onChange={e => setHours(e.target.value)} />
            h
            <input type="number" min={0} max={59} aria-label="Minutes" className={`${field} w-14 font-mono`} value={minutes} onChange={e => setMinutes(e.target.value)} />
            min
          </>
        )}
      </div>
      <p className="text-[11px] leading-snug text-foreground/70">
        {duplicate ? 'This tag already has a limit. Edit the existing limit.' :
          weeklyOnly || limit ? 'Scheduled time each week, including subtags. Saved on this device.' : 'Saved on this device.'}
      </p>
      <div className="flex flex-wrap items-center gap-1.5">
        {goal && (
          <button type="button" className="py-1 text-foreground/70 hover:underline" onClick={() => {
            useGoalsStore.getState().removeGoal(goal.id);
            onClose();
          }}>Remove</button>
        )}
        <button type="button" className="ml-auto py-1 hover:underline" onClick={onClose}>Cancel</button>
        <button type="submit" disabled={duplicate || target <= 0}
          className="rounded bg-foreground px-2 py-1 text-background disabled:opacity-40">Save</button>
      </div>
    </form>
  );
}
