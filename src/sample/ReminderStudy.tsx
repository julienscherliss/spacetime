import { useState, type ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';
import { useTaskStore } from '@/store/taskStore';
import { TaskReminders } from '@/components/TaskReminders';
import './reminderStudy.css';

const unlocked = new Set<string>();
export function ReminderStudy({ children }: { children: ReactNode }) {
  const [compare, setCompare] = useState(() => new URLSearchParams(location.search).get('lock') === '1');
  const [locks, setLocks] = useState(() => new Set(useTaskStore.getState().tasks.filter(t => t.title === 'Director call').map(t => t.id)));
  const locked = compare ? locks : unlocked;
  const toggleLock = (id: string) => setLocks(current => {
    const next = new Set(current);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  return <TaskReminders compare={compare} locked={locked} toggleLock={toggleLock} initial={{ meetings: [5] }}>
      <div className="study-bar">
        <span>Reminders <small>Preview only</small></span>
        <div role="group" aria-label="Compare time locking">
          <button aria-pressed={!compare} onClick={() => setCompare(false)}>Without lock</button>
          <button aria-pressed={compare} onClick={() => setCompare(true)}>With lock</button>
        </div>
        <button onClick={() => {
          const store = useTaskStore.getState();
          const example = store.tasks.find(t => t.title === 'Director call' && !t.archivedAt)
            ?? store.tasks.find(t => !t.completed && !t.archivedAt);
          if (example) store.setEditingTask(example.id);
        }}>Edit a task <ChevronRight size={14} /></button>
      </div>
    {children}
  </TaskReminders>;
}
