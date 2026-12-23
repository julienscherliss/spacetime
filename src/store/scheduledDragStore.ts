import { create } from 'zustand';

export interface ScheduledDragState {
  pointerId?: number;
  taskId: string | null;
  sourceDate: string | null;
  originalTime: string | null;
  duration: number;
  grabOffsetY: number;
  /** Current snapped minutes from midnight */
  currentMinutes: number | null;
  /** Whether drag has been activated (past threshold) */
  active: boolean;
  /** The date column the drag overlay should render in */
  targetDate: string | null;
  /** Whether the task is a linked recurring task */
  isLinkedTask: boolean;
  /** When true, dropping will detach this single occurrence from its linked group */
  unlinkMode: boolean;
  /** Whether the current drag position is blocked by collision */
  blocked: boolean;
  /** Whether the drop should copy instead of move */
  copyMode: boolean;
  /** When set, dropping will relink this task to the target's series */
  relinkMode: boolean;
  /** The task ID to relink to */
  relinkTargetId: string | null;
  /** When the pointer is hovering over a Group block, dropping adds the task to that Group */
  dropTargetGroupId: string | null;
  /** When hovering over another loose task, dropping bundles both into a named Group */
  bundleTargetId: string | null;
  /** Target groupOrder index when dragging a Group child within its own Group */
  reorderGroupOrder: number | null;
  /** Temporary start hour expansion during an active drag above configured dayStartHour */
  expandedStartHour: number | null;
  /** Temporary end hour expansion during an active drag below configured dayEndHour */
  expandedEndHour: number | null;
  /** Timestamp of last upward 1-hour drag expansion (prevents feedback loop) */
  lastTopExpandAt: number;
}

interface ScheduledDragActions {
  startDrag: (params: {
    pointerId?: number;
    taskId: string;
    sourceDate: string;
    originalTime: string;
    duration: number;
    grabOffsetY: number;
    isLinkedTask?: boolean;
  }) => void;
  activate: () => void;
  updatePosition: (minutes: number) => void;
  setTargetDate: (date: string) => void;
  setUnlinkMode: (unlink: boolean) => void;
  setBlocked: (blocked: boolean) => void;
  setCopyMode: (copy: boolean) => void;
  setRelinkMode: (relink: boolean, targetId?: string | null) => void;
  setDropTargetGroup: (groupId: string | null) => void;
  setBundleTarget: (targetId: string | null) => void;
  setReorderGroupOrder: (order: number | null) => void;
  setExpandedStartHour: (hour: number | null) => void;
  setExpandedEndHour: (hour: number | null) => void;
  endDrag: () => ScheduledDragState;
  cancel: () => void;
}

const initial: ScheduledDragState = {
  pointerId: undefined,
  taskId: null,
  sourceDate: null,
  originalTime: null,
  duration: 30,
  grabOffsetY: 0,
  currentMinutes: null,
  active: false,
  targetDate: null,
  isLinkedTask: false,
  unlinkMode: false,
  blocked: false,
  copyMode: false,
  relinkMode: false,
  relinkTargetId: null,
  dropTargetGroupId: null,
  bundleTargetId: null,
  reorderGroupOrder: null,
  expandedStartHour: null,
  expandedEndHour: null,
  lastTopExpandAt: 0,
};

export const useScheduledDragStore = create<ScheduledDragState & ScheduledDragActions>((set, get) => ({
  ...initial,
  startDrag: (params) =>
    set({
      ...initial,
      pointerId: params.pointerId,
      taskId: params.taskId,
      sourceDate: params.sourceDate,
      originalTime: params.originalTime,
      duration: params.duration,
      grabOffsetY: params.grabOffsetY,
      currentMinutes: null,
      active: false,
      targetDate: params.sourceDate,
      isLinkedTask: !!params.isLinkedTask,
      unlinkMode: !!params.isLinkedTask,
      expandedStartHour: null,
      expandedEndHour: null,
      lastTopExpandAt: 0,
    }),
  activate: () => set({ active: true }),
  updatePosition: (minutes) => set({ currentMinutes: minutes }),
  setTargetDate: (date) => set({ targetDate: date }),
  setUnlinkMode: (unlink) => set({ unlinkMode: unlink }),
  setBlocked: (blocked) => set({ blocked }),
  setCopyMode: (copyMode) => set({ copyMode }),
  setRelinkMode: (relinkMode, targetId = null) => set({ relinkMode, relinkTargetId: targetId }),
  setDropTargetGroup: (groupId) => set({ dropTargetGroupId: groupId }),
  setBundleTarget: (bundleTargetId) => set({ bundleTargetId }),
  setReorderGroupOrder: (reorderGroupOrder) => set({ reorderGroupOrder }),
  setExpandedStartHour: (expandedStartHour) =>
    set({ expandedStartHour, lastTopExpandAt: expandedStartHour !== null ? Date.now() : 0 }),
  setExpandedEndHour: (expandedEndHour) => set({ expandedEndHour }),
  endDrag: () => {
    const state = { ...get() };
    set(initial);
    return state;
  },
  cancel: () => set(initial),
}));
