import { isLesson, spaceLessons } from '@/tutorial/spaceLessons';
import { useTutorialStore } from '@/tutorial/tutorialStore';
import { useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight, Ellipsis } from 'lucide-react';
import { useLibraryStore, isWithinLibraryDueHorizon, type LibraryTask } from '@/store/libraryStore';
import { useTaskStore } from '@/store/taskStore';
import { useCurrentTime } from '@/hooks/useCurrentTime';
import { editingLibraryItem } from '@/lib/titleCapture';
import { parseLocalDate } from '@/lib/dateOnly';
import { LibraryItem } from './LibraryPanel';
import { LibraryEditModal } from './LibraryEditModal';
import { LimboPreview } from './LimboPreview';
import { WeekBudgets } from './WeekBudgets';
import { Popover, PopoverContent, PopoverTrigger } from './ui/popover';
import { OutArrow } from '@/components/OutArrow';
import { MakeRoutineDialog } from './MakeRoutineDialog';

interface Props {
  start: string;
  end?: string;
  previous: () => void;
  next: () => void;
  today: () => void;
  shift?: () => void;
  shifted?: boolean;
  listView?: boolean;
}

const pad = (d: Date) => String(d.getDate()).padStart(2, '0');
const month = (d: Date, short = false) => d.toLocaleDateString('en-US', { month:short ? 'short' : 'long' });

export function ScheduleRail({start, end, previous, next, today, shift, shifted, listView}: Props) {
  const [editing, setEditing] = useState<LibraryTask | null>(null);
  const [open, setOpen] = useState(false);
  const [routineDate, setRoutineDate] = useState<string | null>(null);
  const {getFilteredItems, dueHorizon, panelOpen, setPanelOpen, setSidebarMode, filters} = useLibraryStore();
  const openFullLibrary = () => { setSidebarMode(false); setPanelOpen(true); };
  const { dateStr } = useCurrentTime(60000);
  const lessons = spaceLessons(useTutorialStore(s => s.lessons));
  // Keep personal tasks ahead of tutorials in the six available preview slots.
  const items = getFilteredItems(lessons)
    .filter(item => isLesson(item.id) || isWithinLibraryDueHorizon(item.dueDate, dueHorizon, parseLocalDate(dateStr)))
    .sort((a, b) => Number(isLesson(a.id)) - Number(isLesson(b.id)));
  const first = parseLocalDate(start);
  const last = end ? parseLocalDate(end) : first;
  const across = first.getMonth() !== last.getMonth();
  const unit = end ? 'week' : 'day';
  const heading = end
    ? (across ? month(first,true) + ' / ' + month(last,true) : month(first))
    : first.toLocaleDateString('en-US',{weekday:'long'});
  const range = end ? pad(first) + '—' + pad(last) : month(first, true) + ' ' + pad(first);
  const event = (name:string) => { setOpen(false); window.dispatchEvent(new Event(name)); };
  const list = () => {
    const s = useTaskStore.getState();
    if (end) s.setWeekSubMode('list'); else s.setDaySubMode('list');
  };
  const activeFilter = filters.category !== 'all' || filters.urgency !== 'all' || filters.hasDueDate !== null;
  return <aside className="schedule-rail">
    <h2 title={start + (end ? ' – ' + end : '')}>{heading}<span>{range}</span></h2>
    <div className="rail-date">
      <button onClick={previous} aria-label={'Previous ' + unit}><ChevronLeft size={16} strokeWidth={1.5}/></button>
      <button onClick={today}>Today</button>
      <button onClick={next} aria-label={'Next ' + unit}><ChevronRight size={16} strokeWidth={1.5}/></button>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild><button aria-label="Schedule options"><Ellipsis size={17}/></button></PopoverTrigger>
        <PopoverContent align="start" className="rail-options">
          {listView ? (
            <button onClick={() => useTaskStore.getState().setDaySubMode('timeline')}>Split day</button>
          ) : <>
            <button onClick={list}>List view</button>
            <button onClick={() => event('fit-to-tasks')}>Fit tasks</button>
            <button onClick={() => event('frame-all')}>Show all hours</button>
            <button onClick={() => event('focus-current')}>Zoom to now</button>
          </>}
          {shift && <button onClick={() => {shift(); setOpen(false);}}>Shift {shifted ? 'back' : 'forward'} 3 days</button>}
          {!end && <button onClick={() => { setOpen(false); setRoutineDate(start); }}>Make routine…</button>}
          <button onClick={() => event('toggle-archive')}>Archive</button>
        </PopoverContent>
      </Popover>
    </div>
    {routineDate && <MakeRoutineDialog date={routineDate} onClose={() => setRoutineDate(null)} />}
    <LimboPreview />
    {!panelOpen && <section aria-label="Space preview" className="rail-Space">
      <button data-library-nav-btn data-tutorial="Space-button" className="rail-open" title="Open full Space" onClick={openFullLibrary}>
        Space{activeFilter ? ' · filtered' : ''}<OutArrow />
      </button>
      {items.slice(0,6).map(item => <LibraryItem key={item.id} item={item} isMobile={false} showDetails={false} compact onEdit={() => setEditing(editingLibraryItem(item))}/>)}
      {items.length > 6 && <button className="rail-rest" onClick={openFullLibrary}>+ {items.length - 6} more</button>}
      {!items.length && <button className="rail-rest" onClick={openFullLibrary}>{activeFilter || dueHorizon !== 'all' ? 'View filters' : '+ Add a task'}</button>}
    </section>}
    {end && <WeekBudgets weekStart={start}/>}
    {editing && createPortal(<LibraryEditModal item={editing} onClose={() => setEditing(null)}/>, document.body)}
  </aside>;
}
