import { DEFAULT_DAY_WINDOW } from '@/lib/dayWindowPreference';
import { formatDayWindowHour } from '@/lib/timelineWindow';

const hours = Array.from({ length: 25 }, (_, hour) => hour === 24 ? 'Midnight' : formatDayWindowHour(hour));

type HourFieldsProps = {
  start: number;
  end: number;
  onChange: (start: number, end: number) => void;
  compact?: boolean;
};

export function DayHourFields({ start, end, onChange, compact }: HourFieldsProps) {
  return <>
    <label className={compact ? 'hunt-hour' : 'ss-line'}>
      <span className={compact ? 'sr-only' : undefined}>Start</span>
      <select value={start} onChange={e => onChange(Number(e.target.value), end)}>
        {hours.slice(0, end).map((name, i) => <option key={i} value={i}>{name}</option>)}
      </select>
    </label>
    {compact && <span aria-hidden="true">–</span>}
    <label className={compact ? 'hunt-hour' : 'ss-line'}>
      <span className={compact ? 'sr-only' : undefined}>End</span>
      <select value={end} onChange={e => onChange(start, Number(e.target.value))}>
        {hours.map((name, i) => i > start && <option key={i} value={i}>{name}</option>)}
      </select>
    </label>
  </>;
}

export function DayHourSettings({ start, end, onChange }: HourFieldsProps) {
  const { dayStartHour, dayEndHour } = DEFAULT_DAY_WINDOW;
  return <>
    <DayHourFields start={start} end={end} onChange={onChange} />
    <button className="ss-link" onClick={() => onChange(dayStartHour, dayEndHour)}>
      Reset to {hours[dayStartHour]} – {hours[dayEndHour]}
    </button>
  </>;
}
