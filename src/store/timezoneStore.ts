import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { NotificationLevel } from '@/utils/notificationService';
import type { CheckInThreshold } from '@/lib/checkIns/types';

export type MobilityMode = 'disabled' | 'normal' | 'elite';

interface TimezoneState {
  timezone: string;
  routinesFixedTime: boolean;
  autoDetect: boolean;
  darkMode: boolean;
  mobilityMode: MobilityMode;
  checkInsRollout: boolean;
  checkInsEnabled: boolean;
  checkInThreshold: CheckInThreshold;
  checkInsMigratedFromMobility: boolean;
  notificationLevel: NotificationLevel;
  persistentOverdue: boolean;
  showCompletedTasks: boolean;
  comfortMode: boolean;
  soundEnabled: boolean;
  showBilling: boolean;
  setTimezone: (tz: string) => void;
  setRoutinesFixedTime: (v: boolean) => void;
  setAutoDetect: (v: boolean) => void;
  setDarkMode: (v: boolean) => void;
  setMobilityMode: (mode: MobilityMode) => void;
  setCheckInsRollout: (v: boolean) => void;
  setCheckInsEnabled: (v: boolean) => void;
  setCheckInThreshold: (n: CheckInThreshold) => void;
  setNotificationLevel: (level: NotificationLevel) => void;
  setPersistentOverdue: (v: boolean) => void;
  setShowCompletedTasks: (v: boolean) => void;
  setComfortMode: (v: boolean) => void;
  setSoundEnabled: (v: boolean) => void;
  setShowBilling: (v: boolean) => void;
}

export const useTimezoneStore = create<TimezoneState>()(
  persist(
    (set) => ({
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      routinesFixedTime: true,
      autoDetect: true,
      darkMode: false,
      mobilityMode: 'normal',
      checkInsRollout: false,
      checkInsEnabled: true,
      checkInThreshold: 3,
      checkInsMigratedFromMobility: false,
      notificationLevel: 'manual',
      persistentOverdue: false,
      showCompletedTasks: true,
      comfortMode: false,
      soundEnabled: true,
      showBilling: false,
      setTimezone: (tz: string) => set({ timezone: tz }),
      setRoutinesFixedTime: (v: boolean) => set({ routinesFixedTime: v }),
      setAutoDetect: (v: boolean) => set({ autoDetect: v }),
      setDarkMode: (v: boolean) => {
        document.documentElement.classList.toggle('dark', v);
        set({ darkMode: v });
      },
      setMobilityMode: (mode: MobilityMode) => set({ mobilityMode: mode }),
      setCheckInsRollout: (v: boolean) =>
        set((s) => {
          if (v && !s.checkInsMigratedFromMobility) {
            // Map Disabled -> off, Normal/Elite -> on once, preserving stored mobilityMode for rollback.
            return {
              checkInsRollout: true,
              checkInsEnabled: s.mobilityMode !== 'disabled',
              checkInsMigratedFromMobility: true,
            };
          }
          return { checkInsRollout: v };
        }),
      setCheckInsEnabled: (v: boolean) => set({ checkInsEnabled: v }),
      setCheckInThreshold: (n: CheckInThreshold) => set({ checkInThreshold: n }),
      setNotificationLevel: (level: NotificationLevel) => set({ notificationLevel: level }),
      setPersistentOverdue: (v: boolean) => set({ persistentOverdue: v }),
      setShowCompletedTasks: (v: boolean) => set({ showCompletedTasks: v }),
      setComfortMode: (v: boolean) => {
        document.documentElement.classList.toggle('comfort', v);
        set({ comfortMode: v });
      },
      setSoundEnabled: (v: boolean) => set({ soundEnabled: v }),
      setShowBilling: (v: boolean) => set({ showBilling: v }),
    }),
    { name: 'do-timezone' }
  )
);

/** Format a local date string for display in the user's chosen timezone */
export function formatDateInTz(dateStr: string, tz: string): string {
  const d = new Date(dateStr + 'T12:00:00');
  return d.toLocaleDateString('en-US', { timeZone: tz, weekday: 'short', month: 'short', day: 'numeric' });
}

// Reuse the formatter across visible blocks, never the date it returns.
let dateFormatter: { zone: string; formatter: Intl.DateTimeFormat } | undefined;

/** Get the current date string (YYYY-MM-DD) in the user's chosen timezone */
export function getTodayInTz(tz: string): string {
  const now = new Date();
  if (!dateFormatter || dateFormatter.zone !== tz) {
    dateFormatter = { zone: tz, formatter: new Intl.DateTimeFormat('en-CA', {
      timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit',
    }) };
  }
  const parts = dateFormatter.formatter.formatToParts(now);
  const y = parts.find(p => p.type === 'year')!.value;
  const m = parts.find(p => p.type === 'month')!.value;
  const d = parts.find(p => p.type === 'day')!.value;
  return `${y}-${m}-${d}`;
}

/** Get short timezone label like "EST", "PST", "CET" */
export function getTzAbbr(tz: string): string {
  const fmt = new Intl.DateTimeFormat('en-US', { timeZone: tz, timeZoneName: 'short' });
  const parts = fmt.formatToParts(new Date());
  return parts.find(p => p.type === 'timeZoneName')?.value || tz;
}

/** Common timezone list for the selector */
export const TIMEZONES: string[] = (Intl as any).supportedValuesOf('timeZone');
