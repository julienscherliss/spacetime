import { addDays, format } from 'date-fns';
import { formatLocalDate, parseLocalDate } from '@/lib/dateOnly';
import type { RecurrenceEnd } from '../../shared/taskRecurrence';

export type EndDraft = { mode: 'never' | 'on' | 'after'; date: string; count: string };

export function endDraft(start: string, end?: RecurrenceEnd): EndDraft {
  return {
    mode: end?.after ? 'after' : end ? 'on' : 'never',
    date: end?.on || formatLocalDate(addDays(parseLocalDate(start), 28)),
    count: String(end?.after ?? 4),
  };
}

export function endLabel(end: RecurrenceEnd) {
  return format(parseLocalDate(end.on), 'MMM d, yyyy');
}

interface Props {
  value: EndDraft;
  change: (next: EndDraft) => void;
  min: string;
  end?: RecurrenceEnd;
  invalid: boolean;
}

export function RepeatEnd({ value, change, min, end, invalid }: Props) {
  const radio = (mode: EndDraft['mode'], title: string) => (
    <label><input name="repeat-end" type="radio" checked={value.mode === mode}
      onChange={() => change({ ...value, mode })} />{title}</label>
  );
  return (
    <fieldset className="repeat-end">
      <legend>Ends</legend>
      <div>{radio('never', 'Never')}</div>
      <div>{radio('on', 'On')}
        <input type="date" aria-label="Repeat end date" min={min} value={value.date}
          aria-invalid={value.mode === 'on' && invalid}
          onClick={() => change({ ...value, mode: 'on' })}
          onChange={e => change({ ...value, mode: 'on', date: e.target.value })} />
      </div>
      <div>{radio('after', 'After')}
        <input type="number" min={1} max={9999} inputMode="numeric" aria-label="Number of occurrences"
          value={value.count} aria-invalid={value.mode === 'after' && invalid}
          onClick={() => change({ ...value, mode: 'after' })}
          onChange={e => change({ ...value, mode: 'after', count: e.target.value })} />
        {value.count === '1' ? 'time' : 'times'}
      </div>
      {invalid ? <p role="alert">{value.mode === 'on' ? 'Choose this occurrence’s date or later.' :
        'Enter a whole number that includes this occurrence.'}</p> :
        end?.after && <p>Includes the first task. Last on {endLabel(end)}.</p>}
    </fieldset>
  );
}
