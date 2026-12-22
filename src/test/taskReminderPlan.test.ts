import { describe, it, expect } from 'vitest';
import { planReminderMinutes, dueReminderMinutes, normalizeReminderOffsets, scheduledInstant, type ReminderTask, type ReminderSettings } from '../../shared/taskReminderPlan';

const date = '2026-12-21';
const at = (time:string) => Date.parse(date+'T'+time+':00-08:00');
const base: ReminderTask = { id:'a',date,time:'10:00',duration:30,priority:2,type:'one-time' };
const smart: ReminderSettings = {mode:'smart',timezone:'America/Los_Angeles',headsUpMinutes:5,routinesEnabled:true};
const plan = (tasks:ReminderTask[], settings=smart) =>
  planReminderMinutes(tasks,settings,{from:at('00:00'),through:at('23:59')});
const times = (tasks:ReminderTask[], settings=smart) => plan(tasks,settings).map(p=>p.fireAt);
describe('task reminder policy',()=>{
  it('normalizes valid offsets including zero',()=>expect(normalizeReminderOffsets([15,0,0,3,'5',1440,-1])).toEqual([0,15,1440]));
  it('selects Smart, All, Minimal and Off',()=>{
    expect(times([base])).toEqual([at('09:55'),at('10:00')]);
    expect(times([base],{...smart,mode:'all'})).toEqual([at('09:55'),at('10:00'),at('10:30')]);
    expect(times([base],{...smart,mode:'minimal'})).toEqual([]);
    expect(times([{...base,reminders:[0]}],{...smart,mode:'minimal'})).toEqual([at('10:00')]);
    expect(times([{...base,reminders:[0]}],{...smart,mode:'off'})).toEqual([]);
  });
  it('honors custom reminders and keeps only All end',()=>{
    const t={...base,reminders:[15],priority:0};
    expect(times([t])).toEqual([at('09:45')]);
    expect(times([t],{...smart,mode:'all'})).toEqual([at('09:45'),at('10:30')]);
    expect(times([{...t,remindersMuted:true}])).toEqual([]);
    expect(times([{...base,duration:10}])).toEqual([at('10:00')]);
  });
  it('excludes ineligible tasks and imported automation',()=>{
    for(const t of [{completed:true},{archivedAt:'past'},{archiveReason:'deleted'},{inWaitingRoom:true},{time:null},{duration:0}]) {
      expect(times([{...base,...t,reminders:[0]}])).toEqual([]);
    }
    expect(times([{...base,sourceCalendarId:'cal'}])).toEqual([]);
    expect(times([{...base,sourceCalendarId:'cal',reminders:[0]}])).toEqual([at('10:00')]);
    expect(times([{...base,type:'recurring',isRoutine:true}])).toEqual([]);
    expect(times([{...base,type:'recurring',isRoutine:true,reminders:[0]}],{...smart,routinesEnabled:false})).toEqual([]);
  });
  it('plans all six blocks and tomorrow advance',()=>{
    const tasks=Array.from({length:6},(_,i)=>({...base,id:String(i),time:String(9+i).padStart(2,'0')+':00',reminders:[15,0]}));
    const result=times(tasks,{...smart,mode:'all'});
    expect(result).toHaveLength(18);
    expect(result[0]).toBe(at('08:45'));
    expect(result.at(-1)).toBe(at('14:30'));
    expect(times([{...base,date:'2026-12-22',time:'09:00',reminders:[1440]}])).toEqual([at('09:00')]);
  });
  it('coalesces starts and ends, suppresses automated child reminders',()=>{
    const tasks=[base,{...base,id:'b',time:'10:30'}, {...base,id:'c',groupId:'a',reminders:[0]}];
    const result=plan(tasks,{...smart,mode:'all'});
    expect(result.find(p=>p.fireAt===at('10:30'))?.targetIds).toEqual(['b','a']);
    expect(result.find(p=>p.fireAt===at('10:00'))?.targetIds).toEqual(['c','a']);
  });
  it('never schedules before enrollment or after expiry',()=>{
    expect(dueReminderMinutes([{...base,eligibleSince:at('10:00')+1}],smart,at('10:00')+20_000)).toEqual([]);
    expect(dueReminderMinutes([base],smart,at('10:00')+90_000)).toEqual([]);
    expect(dueReminderMinutes([base],smart,at('10:00')-1)).toEqual([]);
    expect(dueReminderMinutes([base],smart,at('10:00')+20_000)).toHaveLength(1);
  });
  it('resolves midnight and DST consistently',()=>{
    const s=(d:string,t:string)=>new Date(scheduledInstant(d,t,smart.timezone)!).toISOString();
    expect(s('2026-12-22','00:05')).toBe('2026-12-22T08:05:00.000Z');
    expect(s('2027-03-14','02:30')).toBe('2027-03-14T10:30:00.000Z');
    expect(s('2027-11-07','01:30')).toBe('2027-11-07T08:30:00.000Z');
    expect(scheduledInstant('2026-02-30','10:00',smart.timezone)).toBeNull();
  });
});

it('preserves the eligible original offset, but does not catch up a newly added offset',()=>{
  const t={...base,reminders:[5,10],eligibleSince:at('09:00'),offsetSince:{5:at('09:55')-1000,10:at('09:50')+1000}};
  expect(times([t],{...smart,mode:'minimal'})).toEqual([at('09:55')]);
});
