import { useEffect } from 'react';
import { useTaskStore, type Task } from '@/store/taskStore';
import { useTimezoneStore } from '@/store/timezoneStore';
import { updateReminderEngine, startReminderEngine, stopReminderEngine } from '@/utils/reminderEngine';

export function useForegroundReminders(tasks: Task[]) {
  const level = useTimezoneStore(s => s.notificationLevel);
  const sound = useTimezoneStore(s => s.soundEnabled);
  const persistent = useTimezoneStore(s => s.persistentOverdue);
  const timezone = useTimezoneStore(s => s.timezone);
  const routines = useTaskStore(s => s.routinesEnabled);

  useEffect(() => {
    if (import.meta.env.MODE === 'sample') return;
    startReminderEngine();
    return stopReminderEngine;
  }, []);

  useEffect(() => {
    if (import.meta.env.MODE === 'sample') return;
    const sync = () => updateReminderEngine(tasks, level, sound, persistent);
    sync();
    const interval = setInterval(sync, 60 * 60_000);
    document.addEventListener('visibilitychange', sync);
    return () => {
      clearInterval(interval);
      document.removeEventListener('visibilitychange', sync);
    };
  }, [tasks, level, sound, persistent, timezone, routines]);
}
