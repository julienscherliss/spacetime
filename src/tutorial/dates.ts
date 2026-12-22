import { addDays } from 'date-fns';
import { formatLocalDate, parseLocalDate } from '@/lib/dateOnly';
import { getTodayInTz, useTimezoneStore } from '@/store/timezoneStore';

export function tomorrowInApp(today = getTodayInTz(useTimezoneStore.getState().timezone)) {
  return formatLocalDate(addDays(parseLocalDate(today), 1));
}
