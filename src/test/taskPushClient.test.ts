import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {getTaskPushOwnership,storeTaskPushOwnership} from '@/lib/taskPushCutover';
import {cutOverTaskPush,pendingTaskPushRevocation,reconcileRevokedLocalOwnership,retryPendingTaskPushRevocation,revokeTaskPushBeforeSignOut,taskPushStatus} from '@/lib/taskPushClient';
const mock=vi.hoisted(()=>({owner:'owner-a',invoke:vi.fn(),drain:vi.fn(),clear:vi.fn(),sync:vi.fn(),invalidate:vi.fn()}));
vi.mock('@capacitor/core',()=>({Capacitor:{isNativePlatform:()=>true,getPlatform:()=>'ios'}}));
vi.mock('@/integrations/supabase/client',()=>({supabase:{auth:{getSession:async()=>({data:{session:{user:{id:mock.owner}}}})},functions:{invoke:mock.invoke}}}));
vi.mock('@/utils/notificationService',()=>({drainManagedNotifications:mock.drain,clearManagedTaskAlertsForPilotSignOut:mock.clear,syncTaskNotifications:mock.sync,invalidateSyncFingerprint:mock.invalidate}));
vi.mock('@/store/timezoneStore',()=>({useTimezoneStore:{getState:()=>({timezone:'America/Los_Angeles'})}}));
vi.mock('@/store/taskStore',()=>({useTaskStore:{getState:()=>({tasks:[]})}}));
vi.mock('@/native/liveActivities',()=>({endLiveActivity:vi.fn()}));
const key='spacetime.taskPushInstallation.v1';
const identity={installationId:'synthetic-id',proof:'ab'.repeat(32),accountId:'owner-a',generation:2};
const boundary=(Math.floor(Date.now()/60000)+5)*60000;
const ownership={transport:'draining' as const,boundary,generation:2};
const server=(transport:string,generation:number,at:number|null=boundary)=>({data:{transport,generation,boundary:at===null?null:new Date(at).toISOString()},error:null});
beforeEach(()=>{
  vi.stubEnv('VITE_TASK_PUSH_PILOT','1');localStorage.clear();mock.owner='owner-a';
  localStorage.setItem(key,JSON.stringify(identity));vi.clearAllMocks();
});
afterEach(()=>vi.unstubAllEnvs());
describe('pilot binding and cutover recovery',()=>{
  it('recognizes a lost acknowledgment without redraining or resuming legacy',async()=>{
    storeTaskPushOwnership(ownership);mock.invoke.mockResolvedValueOnce(server('push',3));
    expect(await cutOverTaskPush()).toEqual({...ownership,transport:'push',generation:3});
    expect(mock.drain).not.toHaveBeenCalled();
    expect(getTaskPushOwnership().transport).toBe('push');
  });
  it('fences every future minute on an unreconciled server push boundary',async()=>{
    mock.invoke.mockResolvedValueOnce(server('push',3));
    await expect(taskPushStatus()).rejects.toThrow(/Unreconciled/);
    expect(getTaskPushOwnership()).toEqual({transport:'draining',boundary:0,generation:3});
  });
  it('resumes an interrupted server-side drain, with the fence persisted first',async()=>{
    mock.invoke.mockResolvedValueOnce(server('draining',2));
    mock.drain.mockImplementationOnce(async(state)=>{expect(getTaskPushOwnership()).toEqual(state);return {...state,transport:'push'};});
    await cutOverTaskPush();expect(mock.drain).toHaveBeenCalledOnce();
  });
  it('persists offline revocation before clearing the queue, retries with original generation after reauthentication',async()=>{
    mock.invoke.mockResolvedValueOnce({error:Error('offline')});
    mock.clear.mockImplementationOnce(async()=>{expect(getTaskPushOwnership().boundary).toBe(0);expect(pendingTaskPushRevocation()?.generation).toBe(2);});
    await revokeTaskPushBeforeSignOut();
    expect(pendingTaskPushRevocation()?.accountId).toBe('owner-a');
    mock.owner='owner-b';await expect(retryPendingTaskPushRevocation()).rejects.toThrow(/Previous account/);
    expect(mock.invoke).toHaveBeenCalledTimes(1);
    mock.owner='owner-a';mock.invoke.mockResolvedValueOnce({data:{ok:true,generation:3}});
    expect(await retryPendingTaskPushRevocation()).toBe(true);
    expect(mock.invoke.mock.calls[1][1].body.generation).toBe(2);
    expect(pendingTaskPushRevocation()).toBeNull();
    expect(getTaskPushOwnership().boundary).toBe(0);
    expect(await reconcileRevokedLocalOwnership()).toBe(true);
    expect(getTaskPushOwnership()).toEqual({transport:'legacy',boundary:null,generation:3});
  });
});
