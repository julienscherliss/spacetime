import { useEffect, useId, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Ellipsis, X } from 'lucide-react';
import { useTaskStore, type Task } from '@/store/taskStore';
import { useIsMobile } from '@/hooks/use-mobile';
import { pickUpLimboTask } from '@/store/carryStore';
import { getLimboTasks } from '@/utils/taskVisibility';
import { libraryFieldsFromTask } from '@/store/libraryStore';
import { useLibraryDuePrompt } from '@/components/LibraryDueDatePrompt';
import { incrementPlaceCount } from '@/components/LibraryPanel';
import { formatMinutes } from '@/lib/analytics';
import { parseLocalDate } from '@/lib/dateOnly';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';

function WaitingRoomItem({ task, onClosePanel }: { task: Task; onClosePanel: () => void }) {
  const menuButton = useRef<HTMLButtonElement>(null);
  const duration = formatMinutes(task.duration || 30);
  const date = parseLocalDate(task.date);
  const missed = Number.isNaN(date.getTime()) ? 'Overdue'
    : `Missed ${date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`;

  const pickUp = () => {
    pickUpLimboTask(task);
    incrementPlaceCount();
    onClosePanel();
  };

  const moveToLibrary = () => {
    useLibraryDuePrompt.getState().request({
      ...libraryFieldsFromTask(task),
      sourceTaskId: task.id,
      anchor: menuButton.current,
      side: 'left',
      align: 'start',
    });
  };

  return (
    <li className="paper-library-row paper-limbo-row">
      <button type="button" className="paper-limbo-pickup" onClick={pickUp}
        title="Pick up to schedule" aria-label={`Pick up ${task.title}, ${duration}. ${missed}`}>
        <span className="paper-limbo-task">
          <span className="paper-limbo-title">{task.title}</span>
          <span className="paper-limbo-date">{missed}</span>
        </span>
        <span className="paper-num paper-limbo-duration">{duration}</span>
      </button>
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <button ref={menuButton} type="button" className="paper-icon-button" aria-label={`Actions for ${task.title}`}>
            <Ellipsis size={18} strokeWidth={1.5} />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="paper-pop paper-menu-pop z-[60] w-44"
          onCloseAutoFocus={event => {
            if (useLibraryDuePrompt.getState().pending?.sourceTaskId === task.id ||
                useTaskStore.getState().editingTaskId === task.id) event.preventDefault();
          }}>
          <DropdownMenuItem className="paper-pop-option" onSelect={() => useTaskStore.getState().setEditingTask(task.id)}>
            Task details
          </DropdownMenuItem>
          <DropdownMenuItem className="paper-pop-option" onSelect={() => useTaskStore.getState().completeTask(task.id)}>
            Mark done
          </DropdownMenuItem>
          <DropdownMenuItem className="paper-pop-option" onSelect={moveToLibrary}>
            Move to Library
          </DropdownMenuItem>
          <DropdownMenuItem className="paper-pop-option paper-limbo-delete" onSelect={() => useTaskStore.getState().deleteTask(task.id)}>
            Delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </li>
  );
}

export function WaitingRoom({ open, onClose }: { open: boolean; onClose: () => void }) {
  const tasks = useTaskStore(s => s.tasks);
  const isMobile = useIsMobile();
  const headingId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (!open) return;
    const trigger = document.activeElement;
    heading.current?.focus({ preventScroll: true });
    return () => {
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus({ preventScroll: true });
    };
  }, [open]);
  const waitingTasks = getLimboTasks(tasks);
  const hidden = isMobile ? { y: '100%' } : { x: '100%' };

  return (
    <AnimatePresence>
      {open && (
        <>
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="paper-sheet-overlay fixed inset-0 z-40"
            onClick={onClose}
          />
          <motion.section
            role="dialog"
            aria-labelledby={headingId}
            initial={hidden}
            animate={{ x: 0, y: 0 }}
            exit={hidden}
            transition={{ duration: 0.25, ease: [0.22, 1, 0.36, 1] }}
            className={`paper-library paper-limbo fixed z-50 flex flex-col ${
              isMobile
                ? 'inset-x-0 bottom-0 top-[30%] border-t rounded-t-lg'
                : 'inset-y-0 right-0 w-[var(--library-sidebar-width)] max-w-[90vw] border-l'
            }`}
            onKeyDown={event => {
              if (event.key === 'Escape' && !event.defaultPrevented &&
                  !useLibraryDuePrompt.getState().pending && !useTaskStore.getState().editingTaskId) onClose();
            }}
          >
            <header className="paper-limbo-header border-b">
              <h2 className="paper-library-heading outline-none" id={headingId} ref={heading} tabIndex={-1}>Limbo</h2>
              <span className="paper-num paper-limbo-count" aria-label={`${waitingTasks.length} overdue tasks`}>{waitingTasks.length}</span>
              <button type="button" className="paper-icon-button" aria-label="Close Limbo" onClick={onClose}>
                <X size={18} strokeWidth={1.5} />
              </button>
            </header>

            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
              {waitingTasks.length === 0 ? (
                <div className="paper-history-empty">
                  <p>Nothing in Limbo</p>
                  <p>Unfinished tasks appear here after their scheduled time.</p>
                </div>
              ) : (
                <ul className="paper-limbo-list">
                  {waitingTasks.map(task => <WaitingRoomItem key={task.id} task={task} onClosePanel={onClose} />)}
                </ul>
              )}
            </div>
          </motion.section>
        </>
      )}
    </AnimatePresence>
  );
}
