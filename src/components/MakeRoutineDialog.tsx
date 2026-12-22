import { milestone } from '@/beta/events';
import { useEffect, useMemo, useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import { toast } from 'sonner';
import { minutesToTime, timeToMinutes, useCurrentTime } from '@/hooks/useCurrentTime';
import { useCalendarStore } from '@/store/calendarStore';
import { useTaskStore, type Task } from '@/store/taskStore';
import { useTimezoneStore } from '@/store/timezoneStore';
import { parseLocalDate } from '@/lib/dateOnly';
import { formatTimeBadge } from '@/lib/titleMeta';
import { applyRoutine, dayOrder, lookahead, planRoutine, routineCandidates, routineRange, weekdays } from '@/lib/dayRoutine';
import './makeRoutine.css';

const names = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const shortDate = (date: string) => parseLocalDate(date).toLocaleDateString('en-US',
  { weekday: 'short', month: 'short', day: 'numeric' });

function timeRange(t: Task) {
  const start = formatTimeBadge(t.time!);
  const end = formatTimeBadge(minutesToTime((timeToMinutes(t.time!) + (t.duration || 30)) % 1440));
  return (start.slice(-2) === end.slice(-2) ? start.slice(0, -3) : start) + '–' + end;
}

function toggle<T>(items: T[], item: T) {
  return items.includes(item) ? items.filter(v => v !== item) : [...items, item];
}

export function MakeRoutineDialog({ date, onClose }: { date: string; onClose: () => void }) {
  const tasks = useTaskStore(s => s.tasks);
  const enabled = useTaskStore(s => s.routinesEnabled);
  const calendar = useCalendarStore();
  const timezone = useTimezoneStore(s => s.timezone);
  const { dateStr: today } = useCurrentTime();
  const options = useMemo(() => routineCandidates(tasks, date), [tasks, date]);
  const [ids, setIds] = useState(() => options.map(t => t.id));
  const [days, setDays] = useState(dayOrder);
  const [error, setError] = useState('');
  const plan = useMemo(() => planRoutine(tasks, calendar, date, ids, days), [tasks, calendar, date, ids, days]);
  const { selected, rule, conflicts, next } = plan;
  const all = selected.length === options.length;
  const past = date < today;
  const { from, through } = routineRange(date);
  const { connected, calendars, fetchEvents, lastFetchedRange } = calendar;
  const checkCalendar = !past && options.length > 0 && connected && calendars.some(c => c.visible);
  const [checking, setChecking] = useState(checkCalendar);
  useEffect(() => {
    if (!checkCalendar) { setChecking(false); return; }
    let active = true;
    setChecking(true);
    // The source day also covers overnight events going into the first repeat.
    void fetchEvents(date, through, { exactRange: true }).finally(() => { if (active) setChecking(false); });
    return () => { active = false; };
  }, [checkCalendar, calendars, date, through, timezone, fetchEvents]);
  const incomplete = checkCalendar && (!lastFetchedRange || lastFetchedRange.startDate > from || lastFetchedRange.endDate < through);
  const empty = past || !options.length;
  const blocked = selected.find(t => plan.dates.length && plan.skips.get(t.id)?.length === plan.dates.length);
  function save() {
    const undo = applyRoutine(plan, conflicts.length > 0);
    if (!undo) {
      setIds(options.map(t => t.id));
      setError('The schedule changed. Review the tasks and try again.');
      return;
    }
    onClose();
    milestone('routines');
    toast.success('Routine created', {
      className: 'routine-notice',
      description: selected.length + (selected.length === 1 ? ' task' : ' tasks') +
        (enabled ? ' · Next on ' + shortDate(next!) : ' · Routines are off'),
      action: { label: 'Undo', onClick: () => {
        if (!undo()) toast('The schedule has changed since this routine was created.', { className: 'routine-notice' });
      } },
    });
  }

  return <Dialog.Root open onOpenChange={open => { if (!open) onClose(); }}>
    <Dialog.Portal>
      <Dialog.Overlay className="paper-sheet-overlay routine-veil">
        <Dialog.Content className="paper-sheet routine-sheet" onOpenAutoFocus={e => {
          e.preventDefault();
          (e.currentTarget as HTMLElement).focus();
        }} tabIndex={-1}>
          <header>
            <div>
              <Dialog.Title>Make routine</Dialog.Title>
              <Dialog.Description>{parseLocalDate(date).toLocaleDateString('en-US',
                { weekday: 'long', month: 'long', day: 'numeric' })}</Dialog.Description>
            </div>
            <Dialog.Close aria-label="Close"><X size={19} strokeWidth={1.6}/></Dialog.Close>
          </header>
          {empty ? <p className="routine-empty">{past ? 'Choose today or a future day to start a routine.' :
            'Schedule a one-time task first. Completed tasks, groups, calendar events and existing repeats stay as they are.'}</p> : <>
            <div className="routine-line">
              <span>{selected.length} of {options.length} {options.length === 1 ? 'task' : 'tasks'} selected</span>
              <button onClick={() => setIds(all ? [] : options.map(t => t.id))}>{all ? 'Deselect all' : 'Select all'}</button>
            </div>
            <div className="routine-tasks">
              {options.map(t => <label key={t.id}>
                <input type="checkbox" checked={ids.includes(t.id)} onChange={() => setIds(toggle(ids, t.id))}/>
                <span>{t.title}</span><small>{timeRange(t)}</small>
              </label>)}
            </div>
            <div className="routine-line">
              <span>Repeat on</span>
              <button aria-pressed={rule?.type === 'daily'} onClick={() => setDays(dayOrder)}>Every day</button>
              <button aria-pressed={rule?.type === 'weekdays'} onClick={() => setDays(weekdays)}>Weekdays</button>
            </div>
            <div className="routine-days" role="group" aria-label="Repeat days">
              {dayOrder.map(d => <button key={d} aria-pressed={days.includes(d)}
                onClick={() => setDays(toggle(days, d))}>{names[d]}</button>)}
            </div>
            <div className="routine-note" aria-live="polite">
              {!selected.length ? 'Choose at least one task.' : !rule ? 'Choose at least one day.' :
                checking ? 'Checking calendar…' : blocked ? 'No open times for “' + blocked.title + '” in the next ' + lookahead + ' days. Deselect it or change the days.' :
                next && 'Same times · Next on ' + shortDate(next)}
              {!enabled && <p>Routines are off. These tasks will be hidden until you turn routines on in More.</p>}
              {!checking && incomplete && <p>Some calendar dates could not be checked. Only loaded events are included.</p>}
            </div>
            {conflicts.length > 0 && !checking && <details className="routine-conflicts">
              <summary>{conflicts.length} {conflicts.length === 1 ? 'conflict' : 'conflicts'} in the next {lookahead} days</summary>
              {conflicts.map(c => <p key={c.task.id + c.date}>{shortDate(c.date)} · {c.task.title} overlaps {c.busy.title}</p>)}
            </details>}
            {error && <p role="alert">{error}</p>}
          </>}
          <footer>
            <Dialog.Close>{empty ? 'Close' : 'Cancel'}</Dialog.Close>
            {!empty && <button className="routine-save" disabled={checking || plan.invalid} onClick={save}>
              {conflicts.length && !checking ? 'Create and skip conflicts' : 'Create routine'}
            </button>}
          </footer>
        </Dialog.Content>
      </Dialog.Overlay>
    </Dialog.Portal>
  </Dialog.Root>;
}
