import { describe,it,expect,vi } from 'vitest';
import { dispatchDue, type DispatchPort, type InstallationSnapshot } from '../../supabase/functions/_shared/taskReminderDispatch';
const now=Date.parse('2026-12-21T10:00:15-08:00');
const snapshot:InstallationSnapshot={
  installationId:'phone',bindingVersion:'1',tokenVersion:'1',enabled:true,authorized:true,
  pushOwnedFrom:now-60_000,
  settings:{mode:'minimal',timezone:'America/Los_Angeles',headsUpMinutes:5,routinesEnabled:true},
  tasks:[{id:'a',date:'2026-12-21',time:'10:00',reminders:[0],duration:30}],
};
function harness(latest=snapshot) {
  const claimed=new Set<string>();
  const port:DispatchPort={
    claim:vi.fn(async(installationId,fireAt)=>{
      const id=installationId+fireAt;
      if(claimed.has(id))return null;
      claimed.add(id);
      return {id,installationId,fireAt,attemptId:'attempt'};
    }),
    latest:vi.fn(async()=>latest),
    begin:vi.fn(async()=>true),
    send:vi.fn(async()=>({status:200})),
    finish:vi.fn(async()=>{}),
  };
  return port;
}
describe('simulated task push dispatch',()=>{
  it('default is dry run and performs zero side effects',async()=>{
    const port=harness();
    const result=await dispatchDue(snapshot,port,()=>now);
    expect(result.candidates).toHaveLength(1);
    expect(port.claim).not.toHaveBeenCalled();
    expect(port.send).not.toHaveBeenCalled();
  });
  it('two competing ticks yield one claim and send',async()=>{
    const port=harness();
    await Promise.all([dispatchDue(snapshot,port,()=>now,false),dispatchDue(snapshot,port,()=>now,false)]);
    expect(port.send).toHaveBeenCalledTimes(1);
    expect(port.finish).toHaveBeenCalledWith(expect.anything(),'accepted',200);
  });
  it('completion before final preflight suppresses send',async()=>{
    const port=harness({...snapshot,tasks:[{...snapshot.tasks[0],completed:true}]});
    await dispatchDue(snapshot,port,()=>now,false);
    expect(port.send).not.toHaveBeenCalled();
    expect(port.finish).toHaveBeenCalledWith(expect.anything(),'suppressed');
  });
  it('rebuilds summary when one of multiple targets is moved',async()=>{
    const expanded={...snapshot,tasks:[...snapshot.tasks,{...snapshot.tasks[0],id:'b'}]};
    const port=harness({...expanded,tasks:[expanded.tasks[0],{...expanded.tasks[1],time:'11:00'}]});
    await dispatchDue(expanded,port,()=>now,false);
    expect(port.send).toHaveBeenCalledWith(expect.anything(),expect.anything(),expect.objectContaining({targetIds:['a']}));
  });
  it('suppresses revoked binding and disabled transport',async()=>{
    for(const latest of [{...snapshot,bindingVersion:'2'},{...snapshot,tokenVersion:'2'},{...snapshot,enabled:false}]){
      const port=harness(latest);
      await dispatchDue(snapshot,port,()=>now,false);
      expect(port.send).not.toHaveBeenCalled();
    }
  });
  it('does not replay an ambiguous attempt',async()=>{
    const port=harness();
    vi.mocked(port.send).mockRejectedValueOnce(new Error('timeout'));
    await dispatchDue(snapshot,port,()=>now,false);
    await dispatchDue(snapshot,port,()=>now,false);
    expect(port.send).toHaveBeenCalledTimes(1);
    expect(port.finish).toHaveBeenCalledWith(expect.anything(),'unknown');
  });
});
