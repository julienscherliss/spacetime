// A device-only preference, independent of task sync and cache recovery.
export interface DayWindowPreference { dayStartHour: number; dayEndHour: number }

export const DEFAULT_DAY_WINDOW: DayWindowPreference = { dayStartHour: 7, dayEndHour: 19 };

export function normalizeDayWindow(raw: unknown): DayWindowPreference | null {
  if (!raw || typeof raw !== 'object') return null;
  const { dayStartHour: start, dayEndHour: end } = raw as Partial<DayWindowPreference>;
  if (typeof start !== 'number' || !Number.isFinite(start) || typeof end !== 'number' || !Number.isFinite(end)) return null;
  const dayStartHour = Math.max(0, Math.min(23, Math.floor(start)));
  return { dayStartHour, dayEndHour: Math.max(dayStartHour + 1, Math.min(24, Math.floor(end))) };
}

const key = (owner: string) => 'spacetime.dayWindow.' + owner;
export function readDayWindowPreference(owner: string | null): DayWindowPreference | null {
  if (!owner) return null;
  try { return normalizeDayWindow(JSON.parse(localStorage.getItem(key(owner)) ?? 'null')); }
  catch { return null; }
}
export function rememberDayWindowPreference(owner: string | null, preference: DayWindowPreference) {
  if (!owner) return;
  try {
    const encoded = JSON.stringify(preference);
    if (localStorage.getItem(key(owner)) !== encoded) localStorage.setItem(key(owner), encoded);
  }
  catch { /* Task preference cache remains available when storage is full. */ }
}
