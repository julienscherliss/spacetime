import { useState } from 'react';
import { Plus } from 'lucide-react';
import { useGoalsProgress } from '@/hooks/useGoalsProgress';
import { GoalForm } from './GoalForm';
import { GoalRow } from './GoalRow';

export function GoalsModule({ tag }: { tag?: string }) {
  const allProgress = useGoalsProgress();
  const progress = allProgress.filter(p => tag === undefined || p.goal.tag === tag);
  const [editing, setEditing] = useState<string | null>(null);

  return (
    <div className="[font-family:var(--paper-font,Helvetica,Arial,sans-serif)]">
      {progress.map(p => editing === p.goal.id
        ? <GoalForm key={p.goal.id} fixedTag={tag} goal={p.goal} onClose={() => setEditing(null)} />
        : <GoalRow key={p.goal.id} progress={p} onEdit={() => setEditing(p.goal.id)} />)}
      {editing === 'new'
        ? <GoalForm fixedTag={tag} onClose={() => setEditing(null)} />
        : <button type="button" onClick={() => setEditing('new')}
            className="flex items-center gap-1 py-1.5 text-[12px] text-foreground/75 hover:text-foreground">
            <Plus size={13} /> Set goal or weekly limit
          </button>}
    </div>
  );
}
