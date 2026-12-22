import {describe,it,expect,vi} from 'vitest';
import {drainAndAcknowledge,managedTaskRequestsToDrain,ownsLegacyMinute,legacyOwnership,type Ownership} from '@/lib/taskPushCutover';
const boundary=Date.parse('2026-12-21T10:00:00-08:00');
const draining:Ownership={transport:'draining',generation:2,boundary};
const request={id:1000001,extra:{taskId:'a'},schedule:{at:new Date(boundary)}};
const timer={id:3000000};
describe('exclusive per-phone transport',()=>{
  it('fences delayed local writers, preserves unrelated timer and second phone',async()=>{
    let state:Ownership=legacyOwnership;
    let queue=[request,timer,{id:984251}];
    const delayed=()=>{if(ownsLegacyMinute(state,boundary))queue.push(request);};
    const ack=vi.fn(async()=>({transport:'push' as const,generation:3,boundary}));
    const result=await drainAndAcknowledge(draining,{persist:s=>{state=s;},invalidate:delayed,
      waitForWriters:async()=>delayed(),pending:async()=>queue,cancel:async ids=>{queue=queue.filter(n=>!ids.includes(n.id));},ack},
      ()=>boundary-300000);
    expect(result.transport).toBe('push');
    expect(queue).toEqual([timer]);
    expect(ownsLegacyMinute(state,boundary)).toBe(false);
    expect(ownsLegacyMinute(legacyOwnership,boundary)).toBe(true);
    expect(ack).toHaveBeenCalledOnce();
  });
  it('fails closed on unreadable managed requests',()=>{
    expect(()=>managedTaskRequestsToDrain([{id:1000009,extra:{taskId:'x'}}],boundary)).toThrow(/readable/);
    expect(managedTaskRequestsToDrain([{...request,schedule:{at:new Date(boundary-60000)}}],boundary)).toEqual([]);
  });
  it('lost acknowledgment keeps the draining fence',async()=>{
    let state:Ownership=legacyOwnership;
    await expect(drainAndAcknowledge(draining,{persist:s=>{state=s;},invalidate:()=>{},waitForWriters:async()=>{},
      pending:async()=>[],cancel:async()=>{},ack:async()=>{throw Error('network');}},()=>boundary-300000)).rejects.toThrow('network');
    expect(state).toEqual(draining);
    expect(ownsLegacyMinute(state,boundary)).toBe(false);
  });
});
