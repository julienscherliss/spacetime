import { useEffect } from 'react';
import { isNativePlatform } from '@/utils/nativePlatform';
import { useTaskStore, type Task } from '@/store/taskStore';
import { useTimezoneStore } from '@/store/timezoneStore';
import { syncTaskNotifications, getPermissionStatus } from '@/utils/notificationService';

export function useNativeNotifications(tasks: Task[]) {
  const level = useTimezoneStore(s => s.notificationLevel);
  const persistent = useTimezoneStore(s => s.persistentOverdue);
  const timezone = useTimezoneStore(s => s.timezone);
  const routines = useTaskStore(s => s.routinesEnabled);

  useEffect(() => {
    if (!isNativePlatform() || import.meta.env.MODE === 'sample') return;
    // The service compares fingerprints after the debounce. Never mark a
    // cancelled render as scheduled, especially during startup hydration.
    let disposed = false;
    const sync = (force = false) => {
      if (!disposed) void syncTaskNotifications(tasks, level, force, persistent);
    };
    const resume = () => {
      if (document.visibilityState === 'visible') void getPermissionStatus(true).then(() => sync(true));
    };
    const granted = () => sync(true);
    window.addEventListener('reminders:granted', granted);
    const timer = setTimeout(() => sync(), 250);
    const roll = setInterval(() => sync(true), 60 * 60_000);
    document.addEventListener('visibilitychange', resume);
    return () => {
      disposed = true;
      window.removeEventListener('reminders:granted', granted);
      clearTimeout(timer);
      clearInterval(roll);
      document.removeEventListener('visibilitychange', resume);
    };
  }, [tasks, level, persistent, timezone, routines]);
}
