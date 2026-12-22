import { Capacitor } from '@capacitor/core';

export type Transport = 'legacy'|'shadow'|'draining'|'push';
export type Ownership={transport:Transport; boundary:number|null; generation:number};
export const legacyOwnership:Ownership={transport:'legacy',boundary:null,generation:0};
export const pilotBuild=()=>import.meta.env.VITE_TASK_PUSH_PILOT==='1'&&Capacitor.isNativePlatform()&&Capacitor.getPlatform()==='ios';
const KEY='spacetime.taskPushOwnership.v1';
function valid(s:Ownership) {
  return ['legacy','shadow','draining','push'].includes(s?.transport)&&Number.isSafeInteger(s.generation)&&
    (s.transport==='legacy'||s.transport==='shadow'?s.boundary===null:
      Number.isFinite(s.boundary)&&s.boundary!%60000===0);
}
export function getTaskPushOwnership():Ownership {
  if(!pilotBuild())return legacyOwnership;
  try{
    const value=localStorage.getItem(KEY);
    if(!value)return legacyOwnership;
    const parsed=JSON.parse(value);
    if(valid(parsed))return parsed;
  }catch{}
  // Corrupt state cannot safely prove that the server relinquished a minute.
  return {transport:'draining',boundary:0,generation:0};
}
export function ownsLegacyMinute(state:Ownership,fireAt:number) {
  return (state.transport==='legacy'||state.transport==='shadow') || (state.boundary!==null&&fireAt<state.boundary);
}
export const legacyOwnsMinute=(fireAt:number)=>ownsLegacyMinute(getTaskPushOwnership(),fireAt);
export function storeTaskPushOwnership(next:Ownership) {
  if(!pilotBuild()||!valid(next))throw Error('Invalid pilot state');
  // A failed durable fence must prevent acknowledgment.
  localStorage.setItem(KEY,JSON.stringify(next));
  if(localStorage.getItem(KEY)!==JSON.stringify(next))throw Error('Could not persist fence');
}
export type PendingTaskRequest={id:number;extra?:unknown;schedule?:{at?:unknown}};
export function managedTaskRequestsToDrain(requests:PendingTaskRequest[],boundary:number) {
  const ids:number[]=[];
  for(const item of requests){
    if(item.id===984251){ids.push(item.id);continue;}
    if(item.id<1000000||item.id>=2000000)continue;
    const extra=item.extra as {taskId?:unknown;fireAt?:unknown}|undefined;
    if(typeof extra?.taskId!=='string')throw Error('Unrecognized managed request');
    const at=item.schedule?.at??extra.fireAt;
    if(typeof at!=='string'&&typeof at!=='number'&&!(at instanceof Date))throw Error('Managed request has no readable fire time');
    const time=new Date(at).getTime();
    if(!Number.isFinite(time))throw Error('Managed request has invalid fire time');
    if(time>=boundary)ids.push(item.id);
  }
  return ids;
}
export interface CutoverPort {
  persist(state:Ownership):void;
  invalidate():void;
  waitForWriters():Promise<void>;
  pending():Promise<PendingTaskRequest[]>;
  cancel(ids:number[]):Promise<void>;
  ack(generation:number,boundary:number):Promise<Ownership>;
}
/** Fence, quiesce, drain, verify, and only then acknowledge server ownership.
 * On error the durable draining fence stays; no silent legacy rebuild. */
export async function drainAndAcknowledge(state:Ownership,port:CutoverPort,clock=Date.now) {
  if(state.transport!=='draining'||state.boundary===null||state.boundary<=clock())throw Error('Invalid or expired cutover');
  port.persist(state);port.invalidate();
  await port.waitForWriters();
  const boundary=state.boundary;
  const ids=managedTaskRequestsToDrain(await port.pending(),boundary);
  if(ids.length)await port.cancel(ids);
  await port.waitForWriters();
  if(managedTaskRequestsToDrain(await port.pending(),boundary).length||clock()>=boundary)throw Error('Cutover queue not verified');
  const confirmed=await port.ack(state.generation,boundary);
  if(confirmed.transport!=='push'||confirmed.boundary!==boundary||confirmed.generation<=state.generation)
    throw Error('Unexpected acknowledgment');
  port.persist(confirmed);
  return confirmed;
}
