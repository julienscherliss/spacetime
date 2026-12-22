import { describe,it,expect,vi } from 'vitest';
vi.mock('@/integrations/supabase/client',()=>({supabase:{auth:{getSession:async()=>({data:{session:null}}),onAuthStateChange:()=>({data:{subscription:{unsubscribe(){}}}})}}}));
import { taskToRow, taskSnapshotFields, buildTaskWrite, buildCompatibleTaskWrite } from '@/hooks/useDataSync';
import { rowToTask } from '@/lib/taskRow';
import type { Task } from '@/store/taskStore';
const task:Task={id:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',date:'2026-12-21',time:'10:00',title:'Synthetic',type:'one-time',priority:0,originalPriority:0,completed:false,createdAt:'2026-12-21T00:00:00Z',moveCount:0,reminders:[15,0,15]};
describe('task reminder persistence',()=>{
  it('keeps unmigrated deployments compatible until enabled',()=>{
    const old = buildCompatibleTaskWrite(task,'user',undefined,false);
    expect(old?.row).not.toHaveProperty('reminder_offsets');
    expect(old?.row).not.toHaveProperty('reminders_muted');
    const prior = taskSnapshotFields(task);
    expect(buildCompatibleTaskWrite({...task,reminders:[]},'user',prior,false)).toBeNull();
    expect(buildCompatibleTaskWrite({...task,reminders:[],title:'New'},'user',prior,false)?.row).toEqual({title:'New'});
    expect(buildCompatibleTaskWrite({...task,reminders:[]},'user',prior,true)?.row).toEqual({reminder_offsets:[],reminders_muted:false});
  });
  it('normalizes and round-trips selected times',()=>{
    const row=taskToRow(task,'user');
    expect(row.reminder_offsets).toEqual([0,15]);
    expect(rowToTask({...row,created_at:task.createdAt}).reminders).toEqual([0,15]);
  });
  it('clear writes an explicit empty list and paired mute field',()=>{
    const write=buildTaskWrite({...task,reminders:[]},'user',taskSnapshotFields(task));
    expect(write).toEqual({kind:'update',row:{reminder_offsets:[],reminders_muted:false}});
  });
  it('muting writes a valid mutually exclusive pair',()=>{
    const write=buildTaskWrite({...task,remindersMuted:true},'user',taskSnapshotFields(task));
    expect(write).toEqual({kind:'update',row:{reminder_offsets:[],reminders_muted:true}});
  });
  it('title-only edit sends no reminder fields',()=>{
    expect(buildTaskWrite({...task,title:'New'},'user',taskSnapshotFields(task))).toEqual({kind:'update',row:{title:'New'}});
    const {reminders,remindersMuted,...legacy}=taskSnapshotFields({...task,reminders:undefined});
    expect(buildTaskWrite({...task,reminders:undefined,title:'New'},'user',legacy)).toEqual({kind:'update',row:{title:'New'}});
  });
});
