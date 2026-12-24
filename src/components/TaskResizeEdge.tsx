import type { Task } from '@/store/taskStore';

export type ResizeEdge = 'top' | 'bottom' | 'auto';
export type ResizeStart = (
  event: React.MouseEvent | React.TouchEvent,
  task: Task,
  edge: ResizeEdge,
) => void;

interface Props {
  task: Task;
  height: number;
  compact?: boolean;
  resizing: boolean;
  onStart: ResizeStart;
}

// Leave most of a narrow lane available for moving. At minimum duration
// a touch can only lengthen, so either corner should work in both directions.
export function TaskResizeEdge({ task, height, compact, resizing, onStart }: Props) {
  const start = (event: React.MouseEvent | React.TouchEvent) => {
    const corner = (event.target as Element).closest<HTMLElement>('[data-resize-corner]')?.dataset.resizeCorner;
    const atMinimum = 'touches' in event && task.duration === (task.groupId ? 5 : 15);
    onStart(event, task, !atMinimum && (corner === 'top' || corner === 'bottom') ? corner : 'auto');
  };
  return (
    <div
      data-task-resize
      className={`absolute top-0 bottom-0 right-0 cursor-ns-resize z-20 ${resizing ? 'opacity-100' : 'opacity-0'}`}
      style={{ width: 'min(var(--ui-resize-w), 30%)', touchAction: 'pan-y' }}
      onMouseDown={start}
      onTouchStart={start}
    >
      {/* Keep the original touch target mounted while shrinking through 40px.
          iOS still sends touchend to it, even when the block becomes tiny. */}
      {(resizing || (!compact && height >= 40)) && (['top', 'bottom'] as const).map(edge => (
        <div
          key={edge}
          data-resize-corner={edge}
          className={`absolute inset-x-0 flex justify-end pr-1 ${
            edge === 'top' ? 'top-0 items-start pt-[2px]' : 'bottom-0 items-end pb-[2px]'
          }`}
          style={{ height: 'min(var(--ui-resize-handle), 50%)' }}
        >
          <svg width="8" height="8" className="text-muted-foreground/60" aria-hidden>
            <path d={edge === 'top' ? 'M1 7L7 1M4 7L7 4' : 'M1 1L7 7M4 1L7 4'}
              stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
          </svg>
        </div>
      ))}
    </div>
  );
}
