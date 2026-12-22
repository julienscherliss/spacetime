// In-memory, account-bound and once-consumed. No notification can mutate data.
export interface TaskPushTap {owner:string;delivery:string;targetIds:string[]}
let pending:TaskPushTap|null=null;
const consumed=new Set<string>();
export const TASK_PUSH_TAP='task-push:tap';
export function queueTaskPushTap(intent:TaskPushTap){
  if(consumed.has(intent.delivery)||pending?.delivery===intent.delivery)return;
  pending=intent;
  window.dispatchEvent(new Event(TASK_PUSH_TAP));
}
export function peekTaskPushTap(owner:string){return pending?.owner===owner?pending:null;}
export function consumeTaskPushTap(owner:string){
  const intent=peekTaskPushTap(owner);if(!intent)return null;
  consumed.add(intent.delivery);pending=null;
  if(consumed.size>100)consumed.delete(consumed.values().next().value!);
  return intent;
}
export function clearTaskPushTaps(){pending=null;}
