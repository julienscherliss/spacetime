import { createContext, useContext, type ComponentType } from 'react';
import type { Task } from '@/store/taskStore';

// Shared editor and timeline controls. The comparison preview also supplies time locks.
export interface StudyTaskProps {
  task: Task;
  onChange: (offsets: number[], muted: boolean) => void;
}

export const TaskStudy = createContext<{
  Controls: ComponentType<StudyTaskProps>;
  indicator: (task: Task) => React.ReactNode;
  locked: ReadonlySet<string>;
} | null>(null);
export const useTaskStudy = () => useContext(TaskStudy);
