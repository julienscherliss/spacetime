import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useTaskStore, type Task } from '@/store/taskStore';
import { useCalendarStore, type CalendarEvent } from '@/store/calendarStore';
import { useTimezoneStore } from '@/store/timezoneStore';
import { useBillingStore } from '@/store/billingStore';
import { clearHistory, undo, redo } from '@/lib/undoHistory';
import { applyRoutine, dayOrder, planRoutine, routineCandidates, routinePattern, weekdays } from '@/lib/dayRoutine';
import { MakeRoutineDialog } from '@/components/MakeRoutineDialog';
import { ScheduleRail } from '@/components/ScheduleRail';
import { AppNav } from '@/components/AppNav';

const date = '2026-12-07';
const state = useTaskStore.getState;
const calendar = useCalendarStore.getState;
const original = state(), initialCalendar = calendar(), billing = useBillingStore.getState();
const initialZone = useTimezoneStore.getState().timezone;
const task = (title: string, time = '04:00', extra: Partial<Task> = {}): Task => ({
  id: title, title, time, date, type: 'one-time', duration: 60,
  priority: 0, originalPriority: 0, moveCount: 0, completed: false, createdAt: date, ...extra,
});
const write = task('Write', '04:00', {duration: 330, reminders: [5], category: 'writing',
  subtasks: [{ id: 's', title: 'First page', completed: true }]});
const run = task('Run', '14:00');
const plan = (ids = ['Write'], days = dayOrder) => planRoutine(state().tasks, calendar(), date, ids, days);
const active = () => state().tasks.filter(t => !t.archivedAt);
const button = (name: string) => screen.getByRole('button', {name});
const width = window.innerWidth;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-07T10:00:00Z'));
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.spyOn(window,'scrollTo').mockImplementation(() => {});
  useTimezoneStore.setState({timezone:'America/Los_Angeles'});
  useTaskStore.setState({ tasks: [run, write], currentDate: date, viewMode: 'day', routinesEnabled:true });
  useBillingStore.setState({ loaded:true });
  clearHistory();
});
afterEach(() => {
  cleanup();
  useTaskStore.setState(original);
  useCalendarStore.setState(initialCalendar);
  useBillingStore.setState(billing);
  useTimezoneStore.setState({timezone:initialZone});
  clearHistory();
  vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers();
  Object.defineProperty(window, 'innerWidth', { configurable: true, value:width });
});

describe('day routine', () => {
  it('only offers active standalone tasks in time order', () => {
    const excluded: Partial<Task>[] = [{completed:true},{inWaitingRoom:true},{archivedAt:date},{archiveReason:'deleted'},
      {date:'2026-12-08'},{time:undefined},{type:'group'}, {groupId:'group'}, {type:'recurring'}, {duration:0},
      {isRecurrenceInstance:true},{sourceCalendarEventId:'source'}, {recurrence:{type:'daily'}}, {linkedSubtaskId:'sub'}];
    expect(routineCandidates([run, ...excluded.map((part,i)=>task(String(i),'08:00',part)), write],date)).toEqual([write, run]);
  });
  it('converts in place in a single write, resets checklists, and keeps separate series', () => {
    const change = vi.fn();
    const off=useTaskStore.subscribe(change);
    const result = applyRoutine(plan(['Write','Run']),false);
    off();
    expect(result).toBeTypeOf('function');
    expect(change).toHaveBeenCalledTimes(1);
    expect(active()).toHaveLength(122);
    const [a,b] = state().tasks;
    expect(a.seriesId).not.toBe(b.seriesId);
    expect(b).toMatchObject({id:'Write',linked:true,type:'recurring',isRoutine:true,recurrence:{type:'daily'},subtasks:write.subtasks});
    expect(active().find(t=>t.date==='2026-12-08' && t.title==='Write')).toMatchObject({
      recurrenceParentId:'Write',linkedGroupId:b.linkedGroupId,seriesId:b.seriesId,
      duration:330,time:'04:00',reminders:[5],category:'writing',subtasks:[{completed:false}],
    });
    state().generateRecurringInstances(date,'2026-12-13');
    expect(active().filter(t=>t.date<='2026-12-13')).toHaveLength(14);
    state().updateFutureInstances(b.id,date,{title:'Novel'});
    expect(active().filter(t=>t.title==='Run')).toHaveLength(61);
    expect(active().filter(t=>t.title==='Novel')).toHaveLength(61);
  });
  it('leaves out unchecked blocks and honors custom weekdays across weekends',()=>{
    expect(routinePattern(weekdays)).toEqual({type:'weekdays'});
    expect(routinePattern([])).toBeNull();
    const p=plan(['Write'],[0,3]);
    expect(p.next).toBe('2026-12-09');
    applyRoutine(p,false);
    expect(active().filter(t=>t.date<='2026-12-14').map(t=>t.date)).toEqual([date,date,'2026-12-09','2026-12-13']);
    expect(state().tasks[0]).toBe(run);
  });
  it('checks future repeats, consumed slots and touching edges without changing prior commitments',()=>{
    const parent=task('Meeting','09:00',{date:'2026-12-08',recurrence:{type:'weekly',days:[2]},recurrenceExceptions:['2026-12-22']});
    const moved=task('Moved','12:30',{date:'2026-12-16',originalDate:'2026-12-15',isRecurrenceInstance:true,recurrenceParentId:parent.id});
    const next=task('Lunch','09:30',{date:'2026-12-09'});
    useTaskStore.setState({tasks:[write,parent,moved,next]});
    const p=plan();
    expect(p.conflicts.map(c=>c.date).slice(0,2)).toEqual(['2026-12-08','2026-12-29']);
    expect(applyRoutine(p,false)).toBeUndefined();
    expect(state().tasks).toHaveLength(4);
    expect(applyRoutine(p,true)).toBeTypeOf('function');
    state().generateRecurringInstances(date,'2026-12-30');
    expect(active().filter(t=>t.date==='2026-12-08')).toEqual([parent]);
    expect(active().filter(t=>t.date==='2026-12-15' && t.title==='Write')).toHaveLength(1);
    expect(state().tasks[0].recurrenceExceptions).toContain('2026-12-29');
  });
  it('does not apply a stale preview or silently skip new calendar events',()=>{
    const p=plan();
    const event: CalendarEvent={id:'1',title:'Shoot',calendarId:'c',time:'05:30',duration:45,date:'2026-12-08',endDate:null,isAllDay:false,color:null,location:null,description:null};
    useCalendarStore.setState({calendars:[{id:'c',name:'Client',google_calendar_id:'c',visible:true,color:null}],events:[event]});
    expect(applyRoutine(p,true)).toBeUndefined();
    expect(plan().conflicts).toHaveLength(1);
    useCalendarStore.setState({deletedEventIds:['1']});
    expect(plan().conflicts).toHaveLength(0);
    state().updateTask(write.id,{title:'Changed'});
    expect(applyRoutine(p,false)).toBeUndefined();
    expect(state().tasks).toHaveLength(2);
  });
  it('isolates undo and redo from adjacent edits and supports creating again after undo',()=>{
    state().updateTask(run.id,{title:'Swim'});
    const revert=applyRoutine(plan(),false)!;
    state().updateTask(run.id,{title:'Walk'});
    expect(revert()).toBe(false);
    expect(undo()).toBe(true);
    expect(active()[1].isRoutine).toBe(true);
    expect(undo()).toBe(true);
    expect(active()).toEqual([{...run,title:'Swim'},write]);
    expect(redo()).toBe(true);
    expect(active()).toHaveLength(62);
    undo();
    applyRoutine(plan(),false);
    state().generateRecurringInstances(date,'2026-12-13');
    expect(active().filter(t=>t.date==='2026-12-08')).toHaveLength(1);
  });
});

describe('Make routine sheet',()=>{
  it('blocks a task with no free repeat dates until it is deselected',()=>{
    const meeting=task('Standing meeting','05:00',{date:'2026-12-08',recurrence:{type:'daily'}});
    useTaskStore.setState({tasks:[write,run,meeting]});
    render(<MakeRoutineDialog date={date} onClose={vi.fn()}/>);
    expect(screen.getByText(/No open times for “Write”/)).toBeVisible();
    expect(button('Create and skip conflicts')).toBeDisabled();
    fireEvent.click(screen.getByText('Write'));
    expect(button('Create routine')).toBeEnabled();
  });
  it('leaves past dates untouched',()=>{
    const p=plan();
    vi.setSystemTime(new Date('2026-12-08T10:00:00Z'));
    expect(applyRoutine(p,false)).toBeUndefined();
    render(<MakeRoutineDialog date={date} onClose={vi.fn()}/>);
    expect(screen.getByText(/Choose today or a future day/)).toBeVisible();
    expect(screen.queryByText('Create routine')).toBeNull();
  });
  it.each([true,false])('opens from the shared Day menu (list=%s) and saves selected tasks',async listView=>{
    render(<ScheduleRail start={date} listView={listView} today={vi.fn()} previous={vi.fn()} next={vi.fn()}/>);
    fireEvent.click(button('Schedule options'));
    fireEvent.click(await screen.findByText('Make routine…'));
    const dialog=within(await screen.findByRole('dialog',{name:'Make routine'}));
    expect(dialog.getByText('2 of 2 tasks selected')).toBeVisible();
    fireEvent.click(dialog.getByText('Run'));
    fireEvent.click(dialog.getByText('Weekdays'));
    fireEvent.click(dialog.getByText('Create routine'));
    expect(state().tasks[0]).toBe(run);
    expect(state().tasks[1].recurrence).toEqual({type:'weekdays'});
  });
  it('opens on the selected mobile day and cancels without writing',async()=>{
    Object.defineProperty(window,'innerWidth',{configurable:true,value:390});
    useTaskStore.setState({currentDate:'2026-12-08',tasks:[write,task('Tomorrow','20:00',{date:'2026-12-08'})]});
    render(<AppNav/>);
    fireEvent.click(button('More'));
    fireEvent.click(await screen.findByText('Make routine…'));
    const dialog=within(await screen.findByRole('dialog',{name:'Make routine'}));
    expect(dialog.getByText('Tomorrow')).toBeVisible();
    expect(dialog.queryByText('Write')).toBeNull();
    fireEvent.click(dialog.getByText('Cancel'));
    expect(state().tasks).toHaveLength(2);
    expect(state().tasks[1].recurrence).toBeUndefined();
  });
  it('requires a task and repeat days, and shows conflicts before committing',()=>{
    useTaskStore.setState({tasks:[write,task('Workshop','06:00',{date:'2026-12-08'})]});
    render(<MakeRoutineDialog date={date} onClose={vi.fn()}/>);
    fireEvent.click(button('Deselect all'));
    expect(button('Create routine')).toBeDisabled();
    fireEvent.click(button('Select all'));
    fireEvent.click(screen.getByText(/1 conflict in/));
    expect(screen.getByText(/overlaps Workshop/)).toBeVisible();
    for(const day of ['Mon','Tue','Wed','Thu','Fri','Sat','Sun'])fireEvent.click(button(day));
    expect(button('Create routine')).toBeDisabled();
    fireEvent.click(button('Every day'));
    fireEvent.click(button('Create and skip conflicts'));
    expect(state().tasks[0].recurrenceExceptions).toEqual(['2026-12-08']);
  });
});
