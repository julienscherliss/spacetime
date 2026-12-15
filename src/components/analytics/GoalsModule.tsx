import { useState } from 'react';
import { Plus } from 'lucide-react';
import { useGoalsProgress } from '@/hooks/useGoalsProgress';
import { GoalForm } from './GoalForm';
import { GoalRow } from './GoalRow';

export function GoalsModule({ tag, startAdding, onDone }: { tag?: string; startAdding?: boolean; onDone?: () => void }) {
  const allProgress = useGoalsProgress();
  const progress = allProgress.filter(p => tag === undefined || p.goal.tag === tag);
  const [editing, setEditing] = useState<string | null>(startAdding ? 'new' : null);

  return (
    <div className="[font-family:var(--paper-font,Helvetica,Arial,sans-serif)]">
      {progress.map(p => editing === p.goal.id
        ? <GoalForm key={p.goal.id} fixedTag={tag} goal={p.goal} onClose={() => setEditing(null)} />
        : <GoalRow key={p.goal.id} progress={p} onEdit={() => setEditing(p.goal.id)} />)}
      {editing === 'new'
        ? <GoalForm fixedTag={tag} onClose={() => { setEditing(null); onDone?.(); }} />
        : <button type="button" onClick={() => setEditing('new')}
            className="paper-quiet-button mt-1">
            <Plus size={14} strokeWidth={1.5} aria-hidden /> Set goal or weekly limit
          </button>}
    </div>
  );
}
