import { create } from 'zustand';
import { isIOSNative } from '@/utils/nativePlatform';
import { eligibleTodayTasks, getAppClock, scheduledWindow } from '@/lib/appEntryDestination';
import { useTimezoneStore } from './timezoneStore';
import { useTaskStore, type Task } from './taskStore';

const key = 'spacetime.ios.focusLiveActivities';
function preference() {
  try { return localStorage.getItem(key) === '1'; } catch { return false; }
}

// Only the switch survives a relaunch. A calendar block is never evidence of intent.
type Session = { id: string; date: string; time: string; startedAt: number; timezone: string };
type State = {
  enabled: boolean;
  session: Session | null;
  setEnabled: (enabled: boolean) => void;
  start: (task: Task) => void;
  stop: () => void;
};

export function focusWindow(task: Task, now = new Date()) {
  const timezone = useTimezoneStore.getState().timezone;
  const { date, minutes } = getAppClock(now, timezone);
  const window = scheduledWindow(task);
  if (task.date !== date || !window || minutes < window.start || minutes >= window.end) return null;
  const end = Math.floor(now.getTime() / 60000) * 60000 + (window.end - minutes) * 60000;
  return { timezone, end };
}

export const useFocusActivity = create<State>((set, get) => ({
  enabled: preference(),
  session: null,
  setEnabled(enabled) {
    try { localStorage.setItem(key, enabled ? '1' : '0'); } catch { /* In-memory preference. */ }
    set({ enabled, session: enabled ? get().session : null });
  },
  start(task) {
    if (!get().enabled || !isIOSNative() || !task.time) return;
    const current = focusWindow(task);
    if (!current) return;
    set({ session: { id: task.id, date: task.date, time: task.time, startedAt: Date.now(), timezone: current.timezone } });
  },
  stop() { if (get().session) set({ session: null }); },
}));

export function currentFocusActivity(session: Session) {
  const { tasks, routinesEnabled } = useTaskStore.getState();
  const task = eligibleTodayTasks(tasks, session.date, routinesEnabled)
    .find(t => t.id === session.id && t.time === session.time);
  if (!task) return null;
  const window = focusWindow(task);
  if (!window || window.timezone !== session.timezone) return null;
  const end = Math.min(window.end, session.startedAt + 8 * 3600000);
  if (end <= Date.now()) return null;
  return {
    active: true, focusSession: true, taskId: task.id, title: task.title, symbolName: 'timer',
    startAt: new Date(session.startedAt).toISOString(), endAt: new Date(end).toISOString(),
  };
}
