import {afterEach,describe,expect,it,vi} from 'vitest';
import {act,cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {campaign,retention,weekTwo,type Person} from '@/beta/model';
import {listenBeta,taskMilestone} from '@/beta/events';
import {TutorialSeries} from '@/beta/TutorialSeries';
import {BetaSignup} from '@/beta/BetaSignup';
import type {Task} from '@/store/taskStore';

afterEach(()=>{
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  localStorage.removeItem('spacetime.tutorial-series.seen.v1');
});
describe('Beta research',()=>{
  it('only accepts simple campaign codes and ignores sensitive query strings',()=>{
    expect(campaign('?utm_source=Studio&utm_medium=a@b.com&utm_campaign=launch&utm_content=one&code=private'))
      .toEqual({source:'studio',medium:'none',campaign:'launch',creative:'one'});
  });
  it('uses complete observation windows and deduplicates devices by day',()=>{
    const person={usage:true,joined:'2026-12-01T16:00:00Z',events:[
      {kind:'scheduled',at:'2026-12-08T07:00:00Z',platform:'ios'},
      {kind:'scheduled',at:'2026-12-08T08:00:00Z',platform:'web'},
      {kind:'practice',at:'2026-12-09T08:00:00Z',platform:'web'},
      {kind:'completed',at:'2026-12-15T08:00:00Z',platform:'web'},
    ]} as Person;
    expect(weekTwo([person],'2026-12-14')).toEqual({eligible:0,returned:0});
    expect(weekTwo([person,{...person,usage:false},{...person,events:person.events.slice(2)}],'2026-12-15')).toEqual({eligible:2,returned:1});
    expect(retention([person],'2026-12-15',7,14,2).returned).toBe(0);
  });
  it('sends only event names and excludes lessons, routines, imports and unchanged tasks',()=>{
    const fn=vi.fn();
    const stop=listenBeta(fn);
    const task={id:'user-task',title:'Private text',date:'2026-12-08',time:'09:00'} as Task;
    try {
      taskMilestone({...task,title:'Stretch a task'},'create');
      taskMilestone({...task,id:'practice:a'},'create');
      taskMilestone({...task,sourceCalendarId:'g'},'create');
      taskMilestone({...task,isRecurrenceInstance:true},'create');
      taskMilestone(task,'edit',task);
      expect(fn).not.toHaveBeenCalled();
      taskMilestone(task,'create');
      taskMilestone(task,'complete');
      expect(fn.mock.calls).toEqual([['created'],['scheduled'],['completed']]);
    } finally {stop();}
    taskMilestone(task,'create');
    expect(fn).toHaveBeenCalledTimes(3);
  });
  it('keeps research and contact opt-ins independent and preserves the draft on Back',async()=>{
    const onSubmit=vi.fn(async()=>{});
    const onSkip=vi.fn();
    Element.prototype.scrollIntoView ??= ()=>{};
    render(<BetaSignup onSubmit={onSubmit} onSkip={onSkip}/>);
    expect(screen.queryByText(/add 7 days/)).toBeNull();
    const button=(name:string)=>screen.getByRole('button',{name});
    const click=(name:string)=>fireEvent.click(button(name));
    fireEvent.change(screen.getAllByRole('textbox')[0],{target:{value:'Planning'}});
    click('Paper');click('Continue');click('Back');
    expect(screen.getAllByRole('textbox')[0]).toHaveValue('Planning');
    click('Continue');click('0');click('Student');fireEvent.click(screen.getByLabelText('No'));
    expect(button('Submit answers')).toBeDisabled();
    fireEvent.click(screen.getByLabelText(/agree to share/));
    click('Submit answers');
    await waitFor(()=>expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({
      agree:true,usage:false,interview:false,updates:false,answers:expect.objectContaining({days:0,tools:['paper'],roles:['student']})
    })));
    expect(onSkip).not.toHaveBeenCalled();
  });
  it('keeps focus on the walkthrough after following the footer tutorial link',async()=>{
    const scroll=vi.fn();
    render(<><section id="how" tabIndex={-1} ref={node=>{ if(node) node.scrollIntoView=scroll; }}/>
      <TutorialSeries location="footer"/></>);
    fireEvent.click(screen.getByRole('button',{name:'Spacetime tutorials'}));
    fireEvent.click(screen.getByRole('link',{name:'See how it works'}));
    await waitFor(()=>expect(document.getElementById('how')).toHaveFocus());
    expect(scroll).toHaveBeenCalledWith({block:'start'});
  });
  it('shows the invitation once, supports Escape, and keeps the series in Help',()=>{
    vi.useFakeTimers();
    const first=render(<TutorialSeries location="invite"/>);
    act(()=>vi.advanceTimersByTime(1001));
    expect(screen.getByLabelText('Dismiss tutorial invitation')).toBeInTheDocument();
    fireEvent.keyDown(window,{key:'Escape'});
    first.unmount();
    const second=render(<TutorialSeries location="invite"/>);
    act(()=>vi.advanceTimersByTime(1001));
    expect(screen.queryByLabelText('Dismiss tutorial invitation')).toBeNull();
    second.unmount();
    render(<TutorialSeries location="help"/>);
    fireEvent.click(screen.getByRole('button',{name:'Spacetime tutorials'}));
    expect(screen.getByRole('dialog')).toBeVisible();
    expect(screen.getAllByRole('listitem')).toHaveLength(3);
    fireEvent.click(screen.getByText('Start with Space'));
    expect(screen.getByText(/Swim 45m/)).toBeVisible();
    fireEvent.click(screen.getByRole('button',{name:'Maybe later'}));
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
