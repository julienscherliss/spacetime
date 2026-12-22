import {describe,it,expect} from 'vitest';
import {projectReminderOccurrences} from '../../supabase/functions/_shared/taskReminderRecurrence';
import {planReminderMinutes,type ReminderTask} from '../../shared/taskReminderPlan';
const root:ReminderTask={id:'root',date:'2026-12-20',time:'09:00',duration:30,recurrence:{type:'daily'},type:'recurring',seriesId:'root',reminders:[0]};
const settings={mode:'minimal' as const,timezone:'America/Los_Angeles',headsUpMinutes:5 as const,routinesEnabled:true};
describe('server occurrence projection',()=>{
  it('projects tomorrow without writing rows; respects moved and skipped original slots',()=>{
    const moved={...root,id:'moved',date:'2026-12-23',originalDate:'2026-12-21',isRecurrenceInstance:true,recurrenceParentId:'root'};
    const parents=[{...root,recurrenceExceptions:['2026-12-22']},moved];
    const result=projectReminderOccurrences(parents,'2026-12-21','2026-12-24');
    expect(result.filter(t=>t.date==='2026-12-21'||t.date==='2026-12-22')).toEqual([]);
    expect(result.filter(t=>t.date==='2026-12-23')).toHaveLength(2); // moved plus separate original slot
    expect(result.filter(t=>t.date==='2026-12-24')).toHaveLength(1);
    expect(parents).toHaveLength(2);
  });
  it('uses persisted occurrence in preference to projection and deduplicates tombstones',()=>{
    const occurrence={...root,id:'actual',date:'2026-12-21',originalDate:'2026-12-21',isRecurrenceInstance:true};
    const result=projectReminderOccurrences([root,occurrence,{...occurrence,id:'tombstone',completed:true}],'2026-12-21','2026-12-21');
    const plans=planReminderMinutes(result,settings,{from:Date.parse('2026-12-21T00:00:00-08:00'),through:Date.parse('2026-12-21T23:59:00-08:00')});
    expect(plans).toEqual([]);
  });
  it('projects parent and child once and respects routine visibility',()=>{
    const group={...root,type:'group',reminders:[],priority:2};
    const child:ReminderTask={id:'child',date:root.date,time:'09:15',duration:10,groupId:'root',reminders:[0]};
    const result=projectReminderOccurrences([group,child],'2026-12-21','2026-12-21');
    const window={from:Date.parse('2026-12-21T00:00:00-08:00'),through:Date.parse('2026-12-21T23:59:00-08:00')};
    expect(planReminderMinutes(result,settings,window)).toHaveLength(1);
    expect(planReminderMinutes(result,{...settings,routinesEnabled:false},window)).toEqual([]);
  });
});
it('projects a daily recurrence older than the former 200-day scan cap',()=>{
  const older={...root,date:'2025-01-01'};
  const result=projectReminderOccurrences([older],'2026-12-21','2026-12-22');
  expect(result.filter(t=>t.date>older.date).map(t=>t.date)).toEqual(['2026-12-21','2026-12-22']);
});

it('stops projections and stale persisted reminders after the last scheduled slot', () => {
  const parent: ReminderTask = { ...root, recurrence: { type: 'daily', end: { on: '2026-12-21' } } };
  const stale = { ...root, id: 'later', isRecurrenceInstance: true, date: '2026-12-22', recurrenceParentId: 'root' };
  const projected = projectReminderOccurrences([parent, stale], '2026-12-20', '2026-12-25');
  expect(projected.map(t => t.date)).toEqual(['2026-12-20', '2026-12-21']);
});
