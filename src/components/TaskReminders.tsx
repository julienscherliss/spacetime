import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Bell, Check, ChevronLeft, ChevronRight, LockKeyhole, LockKeyholeOpen } from 'lucide-react';
import { toast } from 'sonner';
import { normalizeReminderOffsets, REMINDER_OFFSETS } from '../../shared/taskReminderPlan';
import { useTaskStore, type Task } from '@/store/taskStore';
import { useLibraryStore } from '@/store/libraryStore';
import { useTimezoneStore } from '@/store/timezoneStore';
import { readTagDefaults, tagDefaultsKey } from '@/lib/accountContinuity';
import { automaticEndAlert } from '@/lib/localReminders';
import { getTaskPushOwnership } from '@/lib/taskPushCutover';
import { reminderTimes, when, type Defaults } from '@/lib/reminderTiming';
import { TaskStudy, type StudyTaskProps } from './TaskStudy';
import { ReminderPermission } from './ReminderPermission';
import { Popover, PopoverContent, PopoverTrigger } from './ui/popover';
import './taskReminders.css';

const Study = createContext<{
  defaults: Defaults;
  setDefault: (tag: string, offsets: number[]) => boolean;
  compare: boolean;
  locked: ReadonlySet<string>;
  toggleLock: (id: string) => void;
} | null>(null);

function label(minutes: number) {
  if (!minutes) return 'At start';
  if (minutes === 1440) return '1 day before';
  return (minutes % 60 ? minutes + ' min' : minutes / 60 + ' hr') + ' before';
}

function ReminderPicker({ task, onChange, compact = false }: StudyTaskProps & { compact?: boolean }) {
  const { defaults, setDefault } = useContext(Study)!;
  const tag = task.category || '';
  const tagName = useLibraryStore(s => s.categories.find(c => c.value === tag)?.label) || tag;
  const inherited = !task.remindersMuted && !task.reminders?.length;
  const times = reminderTimes(task, defaults);
  const level = useTimezoneStore(s => s.notificationLevel);
  const rollout = useTimezoneStore(s => s.checkInsRollout);
  const automatic = automaticEndAlert(task, level, rollout);
  const [open, setOpen] = useState(false);
  const [custom, setCustom] = useState(false);
  const [draft, setDraft] = useState<number[]>([]);
  const [tagMode, setTagMode] = useState(false);
  const tagTimes = Array.isArray(defaults[tag]) ? defaults[tag] : [];
  const selected = tagMode ? tagTimes : times;
  const summary = times.length > 1 ? times.length + ' reminders' : times.length ? label(times[0])
    : task.remindersMuted ? 'Off' : automatic ? 'Automatic' : 'Remind me';
  const details = times.map(m => label(m) + (task.time ? ' · ' + when(task.time, m) : '')).join(', ');
  const close = (values: number[], muted = false) => {
    const offsets = normalizeReminderOffsets(values);
    if (tagMode) { if (!setDefault(tag, offsets)) return; }
    else onChange(offsets, muted);
    setOpen(false);
  };
  const toggle = (minutes: number) => setDraft(prev => prev.includes(minutes)
    ? prev.filter(v => v !== minutes) : [...prev, minutes]);
  const checked = (value: boolean) => value && <Check size={15} strokeWidth={1.7} aria-hidden />;
  return (
    <Popover open={open} onOpenChange={next => {
      if (next) { setCustom(false); setTagMode(false); }
      setOpen(next);
    }}>
      <PopoverTrigger asChild>
        <button type="button" data-touch-ignore
          className={compact ? 'study-bell' : 'paper-meta study-remind'}
          data-state-tone={times.length ? 'set' : 'empty'}
          aria-label={'Reminders for ' + task.title + ', ' + (details || summary)}
          title={details || 'Set a reminder'}
          onPointerDown={e => e.stopPropagation()} onClick={e => e.stopPropagation()}>
          <Bell size={14} strokeWidth={1.55} aria-hidden />
          {!compact && summary}
        </button>
      </PopoverTrigger>
      <PopoverContent aria-label="Reminder timing" align={compact ? 'center' : 'start'}
        collisionPadding={12} sideOffset={7} className="paper-pop study-picker"
        onMouseDown={e => e.stopPropagation()} onPointerDown={e => e.stopPropagation()}
        onTouchStart={e => e.stopPropagation()} onClick={e => e.stopPropagation()}>
        <header>
          {(custom || tagMode) && <button type="button" aria-label="Back" onClick={() => custom ? setCustom(false) : setTagMode(false)}><ChevronLeft size={17} /></button>}
          <strong>{custom ? 'Custom reminders' : tagMode ? tagName + ' default' : 'Remind me'}</strong>
          {!custom && !tagMode && inherited && !!times.length && <small>From {tagName}</small>}
          {custom && <button type="button" disabled={!draft.length} onClick={() => close(draft)}>Done</button>}
        </header>
        {compact && !tagMode && (task.recurrence || task.isRecurrenceInstance) && task.linked !== false && !task.detachedFromSeries &&
          <p>Changes apply to linked repeats.</p>}
        {tagMode && <p>Applies to {tagName} tasks without their own reminder. Allow alerts separately on each device.</p>}
        {!custom && <button type="button" className="study-choice" onClick={() => close([], true)}>
          Off {checked(!selected.length && (tagMode || !automatic || !!task.remindersMuted))}
        </button>}
        {(custom ? REMINDER_OFFSETS : [0, 5, 15]).map(value => {
          const active = custom ? draft.includes(value) : selected.length === 1 && selected[0] === value;
          return <button className="study-choice" key={value} type="button" aria-pressed={active}
            onClick={() => custom ? toggle(value) : close([value])}>
            {label(value)} {checked(active)}
            {!tagMode && <small>{when(task.time, value)}</small>}
          </button>;
        })}
        {!custom && <>
          <button type="button" className="study-choice" onClick={() => { setDraft(selected); setCustom(true); }}>
            Custom {checked(selected.length > 1 || (selected.length === 1 && ![0,5,15].includes(selected[0])))}
            <ChevronRight className="study-go" size={15} />
          </button>
          {!tagMode && !tagTimes.length && automatic && <button className="study-choice" type="button" onClick={() => close([])}>
            Automatic end alert {checked(inherited)}
          </button>}
          {tag && !tagMode && canUseTagDefaults() && <footer>
            {!inherited && <button className="study-choice" type="button" onClick={() => close([])}>
              Use {tagName} default
            </button>}
            <button className="study-choice" type="button" onClick={() => setTagMode(true)}>
              {tagTimes.length ? 'Edit' : 'Set'} {tagName} default <ChevronRight className="study-go" size={15} />
            </button>
          </footer>}
          {compact && !tagMode && <div className="reminder-permission"><ReminderPermission /></div>}
        </>}
      </PopoverContent>
    </Popover>
  );
}

function Controls(props: StudyTaskProps) {
  const { compare, locked, toggleLock, defaults } = useContext(Study)!;
  const on = locked.has(props.task.id);
  const Icon = on ? LockKeyhole : LockKeyholeOpen;
  return <>
    <ReminderPicker {...props}/>
    {!!reminderTimes(props.task, defaults).length && <div className="reminder-permission reminder-inline">
      {props.task.time && !props.task.inWaitingRoom ? <ReminderPermission /> : 'Schedule this task to receive a reminder.'}
    </div>}
    {compare && <button type="button" className="paper-meta" aria-pressed={on}
      data-state-tone={on ? 'set' : 'empty'} title="Prevent dragging and resizing on the calendar"
      onClick={() => toggleLock(props.task.id)}>
      <Icon strokeWidth={1.5} />{on ? 'Time locked' : 'Lock time'}
    </button>}
  </>;
}

const unlocked = new Set<string>();
const empty: Defaults = {};

function canUseTagDefaults() {
  const { transport } = getTaskPushOwnership();
  return transport !== 'draining';
}

export function useTagReminders() {
  const study = useContext(Study);
  return canUseTagDefaults() ? study : null;
}

export function TagReminderEditor({ tag, name, onClose }: { tag: string; name: string; onClose: () => void }) {
  const study = useTagReminders();
  const [times, setTimes] = useState<number[]>(() => normalizeReminderOffsets(study?.defaults[tag]));
  const [failed, setFailed] = useState(false);
  return <>
    <p>Default reminders for tasks tagged {name}. Muted tasks and tasks with their own reminders stay as they are.</p>
    <div className="st-tags-times" role="group" aria-label="Default reminders">
      {REMINDER_OFFSETS.map(value => {
        const active = times.includes(value);
        return <button type="button" key={value} aria-pressed={active}
          onClick={() => setTimes(active ? times.filter(n => n !== value) : [...times, value])}>
          {label(value)}{active && <Check aria-hidden />}
        </button>;
      })}
    </div>
    <div className="st-tags-actions">
      <button type="button" disabled={!times.length} onClick={() => setTimes([])}>Clear</button>
      <button type="button" onClick={onClose}>Cancel</button>
      <button type="button" onClick={() => study?.setDefault(tag, times) ? onClose() : setFailed(true)}>Done</button>
    </div>
    {failed && <p role="alert">Couldn’t save these reminders. Try again.</p>}
  </>;
}

function readDefaults(key?: string): Defaults {
  if (!key) return empty;
  try {
    const obj = JSON.parse(localStorage.getItem(key) || '{}');
    return readTagDefaults(obj);
  } catch { return empty; }
}

// Apply tag defaults only to local scheduling inputs. Never copy an inherited
// offset into a task row, where it would become a permanent explicit override.
export function useReminderTasks() {
  const tasks = useTaskStore(s => s.tasks);
  const defaults = useContext(Study)?.defaults ?? empty;
  return useMemo(() => !Object.keys(defaults).length ? tasks : tasks.map(task => {
    if (!task.category || task.remindersMuted || task.reminders?.length) return task;
    const reminders = reminderTimes(task, defaults);
    return reminders.length ? { ...task, reminders } : task;
  }), [tasks, defaults]);
}

export function TaskReminders({ children, account, compare = false, locked = unlocked, toggleLock = () => {}, initial }: {
  children: ReactNode; account?: string | null; compare?: boolean; locked?: ReadonlySet<string>;
  toggleLock?: (id: string) => void; initial?: Defaults;
}) {
  const key = account && import.meta.env.MODE !== 'sample' ? tagDefaultsKey(account) : undefined;
  const [saved, setSaved] = useState(() => initial ?? readDefaults(key));
  useEffect(() => {
    if (!key) return;
    const received = (event: Event) => {
      const { owner, tags } = (event as CustomEvent).detail;
      if (owner === account) setSaved(tags);
    };
    window.addEventListener('continuity:received', received);
    return () => window.removeEventListener('continuity:received', received);
  }, [key, account]);
  const defaults = canUseTagDefaults() ? saved : empty;
  function setDefault(tag: string, values: number[]) {
    if (!canUseTagDefaults()) return false;
    const next = { ...defaults, [tag]: normalizeReminderOffsets(values) };
    if (!values.length) delete next[tag];
    if (key) {
      try { localStorage.setItem(key, JSON.stringify(next)); }
      catch { toast.error('Couldn’t save this tag reminder on this device.'); return false; }
    }
    setSaved(next);
    if (key) window.dispatchEvent(new CustomEvent('continuity:edited', { detail: key }));
    return true;
  }
  const level = useTimezoneStore(s => s.notificationLevel);
  const rollout = useTimezoneStore(s => s.checkInsRollout);
  function indicator(task: Task) {
    const showBell = !task.remindersMuted && (reminderTimes(task, defaults).length > 0 ||
      automaticEndAlert(task, level, rollout));
    if (!showBell && !locked.has(task.id)) return null;
    return <span className="study-icons">
      {showBell && <ReminderPicker compact task={task} onChange={(reminders, remindersMuted) =>
        {
          const store = useTaskStore.getState();
          const update = (task.recurrence || task.isRecurrenceInstance) && task.linked !== false && !task.detachedFromSeries
            ? store.updateLinkedSeries : store.updateTask;
          update(task.id, { reminders, remindersMuted });
        }}/>}
      {locked.has(task.id) && <button type="button" className="study-bell" title="Unlock time"
        aria-label={'Unlock time for ' + task.title} onPointerDown={e => e.stopPropagation()}
        onClick={e => { e.stopPropagation(); toggleLock(task.id); }}>
        <LockKeyhole size={13} strokeWidth={1.55} />
      </button>}
    </span>;
  }
  return <Study.Provider value={{ compare, locked, toggleLock, defaults, setDefault }}>
    <TaskStudy.Provider value={{ Controls, locked, indicator }}>{children}</TaskStudy.Provider>
  </Study.Provider>;
}
