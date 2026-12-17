import { create } from 'zustand';
import { useTaskStore } from '@/store/taskStore';
import { isOutsideDayWindow } from '@/lib/timelineWindow';

export interface DayWindowPromptInfo {
  startMin: number;
  duration: number;
  dayStartHour: number;
  dayEndHour: number;
}

interface DayWindowPromptState {
  prompt: DayWindowPromptInfo | null;
  notifyIfOutsideDayWindow: (startMin: number, duration: number) => void;
  dismiss: () => void;
}

export const useDayWindowPromptStore = create<DayWindowPromptState>((set) => ({
  prompt: null,
  notifyIfOutsideDayWindow: (startMin, duration) => {
    const { dayStartHour, dayEndHour } = useTaskStore.getState();
    if (!isOutsideDayWindow(startMin, duration, dayStartHour, dayEndHour)) return;
    set({
      prompt: {
        startMin,
        duration: Math.max(15, duration || 30),
        dayStartHour,
        dayEndHour,
      },
    });
  },
  dismiss: () => set({ prompt: null }),
}));
