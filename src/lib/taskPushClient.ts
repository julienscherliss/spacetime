import { supabase } from '@/integrations/supabase/client';
import { pilotBuild, type Ownership, storeTaskPushOwnership, getTaskPushOwnership } from './taskPushCutover';
import { drainManagedNotifications, invalidateSyncFingerprint, syncTaskNotifications, clearManagedTaskAlertsForPilotSignOut } from '@/utils/notificationService';
import { useTimezoneStore } from '@/store/timezoneStore';
import { useTaskStore } from '@/store/taskStore';

type Identity={installationId:string; proof:string; generation:number; accountId?:string};
const ID_KEY='spacetime.taskPushInstallation.v1';
const REVOCATION_KEY='spacetime.taskPushRevocationPending';
const REVOKED_KEY='spacetime.taskPushRevocationConfirmed';
type PendingRevocation={installationId:string;accountId:string;generation:number};
export function pendingTaskPushRevocation():PendingRevocation|null {
  if(!pilotBuild())return null;
  try {
    const pending=JSON.parse(localStorage.getItem(REVOCATION_KEY)||'null');
    if(pending?.installationId&&pending?.accountId&&Number.isSafeInteger(pending.generation))return pending;
    // Recover the earlier marker on existing pilot builds.
    if(pending===1){const i=getIdentity();if(i.accountId)return {installationId:i.installationId,accountId:i.accountId,generation:i.generation};}
  }catch{}
  return null;
}
function getIdentity():Identity {
  if(!pilotBuild())throw Error('Pilot disabled');
  const raw=localStorage.getItem(ID_KEY);
  if(raw){
    const identity=JSON.parse(raw) as Identity;
    if(!identity.installationId||!identity.proof||!Number.isSafeInteger(identity.generation))throw Error('Invalid local registration');
    return identity;
  }
  const bytes=crypto.getRandomValues(new Uint8Array(32));
  const identity={installationId:crypto.randomUUID(),proof:Array.from(bytes,x=>x.toString(16).padStart(2,'0')).join(''),generation:0};
  localStorage.setItem(ID_KEY,JSON.stringify(identity));
  return identity;
}
function saveIdentity(i:Identity){localStorage.setItem(ID_KEY,JSON.stringify(i));}
async function account(){
  const {data:{session}}=await supabase.auth.getSession();
  if(!session?.user.id)throw Error('Sign in to the isolated test account');
  return session.user.id;
}
async function request(action:string,extra:Record<string,unknown>={},endpoint='task-push-register',expected?:PendingRevocation){
  const i=getIdentity(),owner=await account();
  if(expected && (i.installationId!==expected.installationId || owner!==expected.accountId || i.accountId!==owner))throw Error('Revocation belongs to another binding');
  if(action!=='register'&&i.accountId!==owner)throw Error('Installation belongs to another binding');
  const {accountId:_,...binding}=i;
  const response=await supabase.functions.invoke(endpoint,{body:{...binding,generation:expected?.generation??binding.generation,action,...extra}});
  if(await account()!==owner)throw Error('Account changed during request');
  if(action==='test'&&response.error?.context?.status===409)throw Error('test-limited');
  if(response.error||!response.data)throw Error('Push request refused or unavailable');
  const data=response.data;
  if(Number.isSafeInteger(data.generation)){
    const current=getIdentity();
    if(current.installationId!==i.installationId||current.generation>data.generation||current.accountId!==i.accountId)throw Error('Stale registration response');
    saveIdentity({...i,generation:data.generation,accountId:owner});
  }
  return data;
}
export async function registerTaskPush(token:string,authorized:boolean) {
  const pending=pendingTaskPushRevocation();
  if(pending&&pending.accountId===await account())await retryPendingTaskPushRevocation();
  const {registerPlugin}=await import('@capacitor/core');
  const build=registerPlugin<{environment():Promise<{environment:string}>}>('TaskPushBuild');
  const {environment}=await build.environment();
  if(environment!=='sandbox'&&environment!=='production')throw Error('Unknown APNs build');
  const data=await request('register',{token,authorized,environment,timezone:useTimezoneStore.getState().timezone});
  // A successful rebind (new owner or revoked installation) has already
  // invalidated the old binding. Do not clear a newer pending revocation.
  if(pending && pending.accountId!==(await account()) && pendingTaskPushRevocation()?.generation===pending.generation)
    localStorage.removeItem(REVOCATION_KEY);
  // A fresh registration's server ownership, not an assumed client state,
  // determines whether legacy can resume after rebind or a lost ACK.
  await taskPushStatus();
  localStorage.removeItem(REVOKED_KEY);
  return data;
}
export async function sendTaskPushTest(){return request('test',{},'task-push-test');}
export async function acknowledgeTaskPushTest(trace:string){return request('ack-test',{trace});}
export async function resolveTaskPushDelivery(delivery:string) {
  const owner=await account();
  const result=await request('resolve',{delivery});
  return {owner,targets:Array.isArray(result.targets)?result.targets.filter((x:unknown)=>typeof x==='string'):[] as string[]};
}
function parseOwnership(data:any):Ownership{
  const boundary=data.boundary?Date.parse(data.boundary):null;
  if(!Number.isSafeInteger(data.generation)||!['legacy','shadow','draining','push'].includes(data.transport)||
    (['draining','push'].includes(data.transport)&&!Number.isFinite(boundary)))throw Error('Invalid transport response');
  return {transport:data.transport,generation:data.generation,boundary};
}
export async function taskPushStatus(){
  const state=parseOwnership(await request('transport',{operation:'status'}));
  // Status is a read, not an acknowledgment. Never accept a new push boundary
  // unless this phone actually has the corresponding durable draining fence.
  const local=getTaskPushOwnership();
  if(state.generation<local.generation)throw Error('Stale server ownership');
  if(state.transport==='push'&&local.boundary!==state.boundary){
    // Keep every future minute fenced until the actual queue is reconciled.
    storeTaskPushOwnership({transport:'draining',boundary:0,generation:state.generation});
    throw Error('Unreconciled server ownership; rollback required');
  }
  storeTaskPushOwnership(state);
  return state;
}
export async function configureTaskPush(mode:'off'|'minimal'|'smart'|'all',sound:boolean,headsUp:0|5,routines:boolean) {
  return request('transport',{operation:'settings',mode,sound,headsUp,routines});
}
export async function beginTaskPushShadow(){
  const s=parseOwnership(await request('transport',{operation:'shadow'}));storeTaskPushOwnership(s);return s;
}
export async function cutOverTaskPush(){
  const prior=await taskPushStatus();
  if(prior.transport==='push')return prior; // prior ACK succeeded, response was lost
  if(prior.transport==='draining'){
    if(prior.boundary!<=Date.now())throw Error('Expired drain: confirm rollback before retry');
    return finishDrain(prior);
  }
  if(prior.transport!=='shadow')throw Error('Enter shadow first');
  const boundary=(Math.floor(Date.now()/60000)+5)*60000;
  const state=parseOwnership(await request('transport',{operation:'drain',boundary:new Date(boundary).toISOString()}));
  return finishDrain(state);
}
function finishDrain(state:Ownership){
  return drainManagedNotifications(state,async(_,b)=>parseOwnership(await request('transport',{operation:'ack',boundary:new Date(b).toISOString()})));
}
export async function rollbackTaskPush(){
  const state=parseOwnership(await request('transport',{operation:'rollback'}));
  if(state.transport!=='legacy')throw Error('Rollback not confirmed');
  storeTaskPushOwnership(state);invalidateSyncFingerprint();
  const {tasks}=useTaskStore.getState(),prefs=useTimezoneStore.getState();
  await syncTaskNotifications(tasks,prefs.notificationLevel,true,prefs.persistentOverdue);
  return state;
}
export async function retryPendingTaskPushRevocation() {
  const pending=pendingTaskPushRevocation();
  if(!pending)return false;
  if(pending.accountId!==await account())throw Error('Previous account revocation awaits that account');
  await request('revoke',{},'task-push-register',pending);
  const current=pendingTaskPushRevocation();
  if(current?.installationId===pending.installationId&&current.generation===pending.generation&&current.accountId===pending.accountId)
    localStorage.removeItem(REVOCATION_KEY);
  localStorage.setItem(REVOKED_KEY,JSON.stringify({installationId:pending.installationId,generation:pending.generation+1}));
  return true;
}
// Call only on a later signed-in launch/session, not while signing out.
export async function reconcileRevokedLocalOwnership() {
  if(!pilotBuild()||pendingTaskPushRevocation()||!localStorage.getItem(REVOKED_KEY))return false;
  await account();
  const confirmed=JSON.parse(localStorage.getItem(REVOKED_KEY)!);
  const identity=getIdentity();
  if(confirmed.installationId!==identity.installationId||confirmed.generation!==identity.generation)return false;
  storeTaskPushOwnership({transport:'legacy',boundary:null,generation:identity.generation});
  invalidateSyncFingerprint();localStorage.removeItem(REVOKED_KEY);return true;
}
export async function revokeTaskPushBeforeSignOut(){
  if(!pilotBuild()||!localStorage.getItem(ID_KEY)){
    // Local-only installs can also have task titles queued beyond today.
    await clearManagedTaskAlertsForPilotSignOut();
    return;
  }
  const i=getIdentity();
  // Fence before waiting for old writers, and persist the exact binding to
  // revoke before any network call. Offline sign-out remains fail-closed.
  if(i.accountId){
    const pending:PendingRevocation={installationId:i.installationId,accountId:i.accountId,generation:i.generation};
    if(!pendingTaskPushRevocation())localStorage.setItem(REVOCATION_KEY,JSON.stringify(pending));
    storeTaskPushOwnership({transport:'draining',boundary:0,generation:i.generation});
  }
  localStorage.removeItem('spacetime.taskPushConsent');
  try {await clearManagedTaskAlertsForPilotSignOut();}catch{}
  try {await retryPendingTaskPushRevocation();}catch { /* durable retry on next same-account sign-in */ }
  try {const {endLiveActivity}=await import('@/native/liveActivities');await endLiveActivity();}catch{}
}
