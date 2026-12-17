import { create } from 'zustand';

export type BudgetPulseMode = 'active';

export interface BudgetPreviewPulse {
  weekStart: string;
  goalIds: string[];
  taskId?: string | null;
}

interface BudgetPulseState {
  previewPulse: BudgetPreviewPulse | null;
  setPreviewPulse: (pulse: BudgetPreviewPulse | null) => void;
}

export const useBudgetPulseStore = create<BudgetPulseState>((set) => ({
  previewPulse: null,
  setPreviewPulse: (previewPulse) =>
    set((state) => {
      const same =
        state.previewPulse?.weekStart === previewPulse?.weekStart &&
        state.previewPulse?.taskId === previewPulse?.taskId &&
        state.previewPulse?.goalIds.join(',') === previewPulse?.goalIds.join(',');
      return same ? state : { previewPulse };
    }),
}));
