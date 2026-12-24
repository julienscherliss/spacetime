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

// The hit area stays inside the block, even when adjacent tasks are only
// a few pixels apart. Leave most of a narrow lane available for moving.
export function TaskResizeEdge({ task, height, compact, resizing, onStart }: Props) {
  const handlers = (edge: ResizeEdge) => ({
    onMouseDown: (event: React.MouseEvent) => onStart(event, task, edge),
    onTouchStart: (event: React.TouchEvent) => onStart(event, task, edge),
  });
  return (
    <div
      data-touch-ignore
      data-task-resize
      className={`absolute top-0 bottom-0 right-0 cursor-ns-resize z-20 ${resizing ? 'opacity-100' : 'opacity-0'}`}
      style={{ width: 'min(var(--ui-resize-w), 30%)', touchAction: 'none' }}
      {...handlers('auto')}
    >
      {/* Separate corners only when both fit. The middle always extends. */}
      {!compact && height >= 40 && (['top', 'bottom'] as const).map(edge => (
        <div
          key={edge}
          {...handlers(edge)}
          className={`absolute inset-x-0 flex justify-end pr-1 ${
            edge === 'top' ? 'top-0 items-start pt-[2px]' : 'bottom-0 items-end pb-[2px]'
          }`}
          style={{ height: 'var(--ui-resize-handle)' }}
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
