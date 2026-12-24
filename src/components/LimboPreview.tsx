import { useTaskStore, type Task } from '@/store/taskStore';
import { pickUpLimboTask, useCarryStore } from '@/store/carryStore';
import { useScheduleSourceDrag } from '@/hooks/useScheduleSourceDrag';
import { formatMinutes } from '@/lib/analytics';
import { getLimboTasks } from '@/utils/taskVisibility';
import { incrementPlaceCount } from './LibraryPanel';
import { ScheduleDragGhost } from './ScheduleDragGhost';
import { OutArrow } from '@/components/OutArrow';

const previewLimit = 3;

export function openLimbo() {
  window.dispatchEvent(new Event('toggle-waiting-room'));
}

function LimboRow({ task }: { task: Task }) {
  const isCarried = useCarryStore(s => s.carried?.fromWaitingRoom === true && s.carried.taskId === task.id);
  const duration = task.duration || 30;
  const durationLabel = formatMinutes(duration);
  const pickUp = (feedback = true) => {
    pickUpLimboTask(task, feedback);
    incrementPlaceCount();
  };
  const { dragGhost, onPointerDown } = useScheduleSourceDrag({
    item: { id: task.id, title: task.title, duration, icon: task.icon, category: task.category },
    onTap: pickUp,
    onHold: pickUp,
    pickUpForDrop: () => pickUp(false),
  });
  return (
    <>
      <button
        type="button"
        className="rail-item"
        data-due="overdue"
        aria-label={`Pick up ${task.title}, ${durationLabel}`}
        aria-pressed={isCarried}
        title={`${task.title}\nOverdue. Drag onto the schedule or click to pick up.`}
        onPointerDown={onPointerDown}
        onClick={event => { if (event.detail === 0) pickUp(); }}
      >
        <span>{task.title}</span>
        <span>{durationLabel}</span>
      </button>
      <ScheduleDragGhost point={dragGhost} title={task.title} duration={duration} />
    </>
  );
}

export function LimboPreview({ compact = false }: { compact?: boolean }) {
  const tasks = useTaskStore(s => s.tasks);
  const waiting = getLimboTasks(tasks);
  if (!waiting.length) return null;

  if (compact) {
    return (
      <button type="button" className="schedule-limbo-shortcut" onClick={openLimbo}>
        Limbo · {waiting.length}
      </button>
    );
  }

  return (
    <section className="schedule-rail-limbo" aria-label="Limbo preview">
      <button type="button" className="rail-open" title="Open Limbo" aria-label={`Open Limbo, ${waiting.length} overdue`} onClick={openLimbo}>
        Limbo<span aria-hidden="true">{waiting.length}<OutArrow /></span>
      </button>
      {waiting.slice(0, previewLimit).map(task => <LimboRow key={task.id} task={task} />)}
    </section>
  );
}
