import { useState } from 'react';
import { ChevronDown, Plus } from 'lucide-react';
import { useGoalsProgress } from '@/hooks/useGoalsProgress';
import { GoalForm } from './analytics/GoalForm';
import { GoalRow } from './analytics/GoalRow';

export function WeekBudgets({ weekStart }: { weekStart: string }) {
  const budgets = useGoalsProgress(weekStart);
  const [expanded, setExpanded] = useState(true);
  const [editing, setEditing] = useState<string | null>(null);
  const empty = budgets.length === 0;

  function add() {
    setExpanded(true);
    setEditing('new');
  }

  return (
    <section aria-label="Weekly budgets" className="min-w-0 border-t border-foreground/10 py-2 text-foreground">
      <div className="flex items-center justify-between">
        <button type="button" aria-expanded={empty ? editing === 'new' : expanded}
          className="flex flex-1 items-center gap-1 py-1 text-[13px] font-medium text-foreground/75 hover:text-foreground"
          onClick={() => {
            if (empty) setEditing(editing ? null : 'new');
            else setExpanded(!expanded);
          }}>
          {empty ? <Plus size={13} /> : <ChevronDown size={13} className={expanded ? '' : '-rotate-90'} />}
          {empty ? 'Set weekly budget' : 'Weekly budgets'}
        </button>
        {!empty && (
          <button type="button" aria-label="Add weekly budget" className="p-1 text-foreground/75 hover:text-foreground" onClick={add}>
            <Plus size={14} />
          </button>
        )}
      </div>
      {expanded && budgets.map(p => editing === p.goal.id
        ? <GoalForm key={p.goal.id} goal={p.goal} weeklyOnly onClose={() => setEditing(null)} />
        : <GoalRow key={p.goal.id} progress={p} compact onEdit={() => setEditing(p.goal.id)} />)}
      {expanded && editing === 'new' && <GoalForm weeklyOnly onClose={() => setEditing(null)} />}
    </section>
  );
}
