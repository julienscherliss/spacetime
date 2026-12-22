import { beforeEach, expect, it, vi } from 'vitest';
import { syncFocusEnd } from '@/lib/liveActivityRemoteSync';
const mocks = vi.hoisted(() => ({ update: vi.fn(), upsert: vi.fn(), eq: vi.fn(), ios:true }));
vi.mock('@/utils/nativePlatform', () => ({ isIOSNative: () => mocks.ios }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: {
  from: (table:string) => {
    if (table !== 'live_activity_devices') throw Error('No schedule plans');
    return mocks;
  },
} }));
const end = {token:'end-token',endAt:'2026-10-01T22:00:00.000Z',bundle:'test',environment:'development'};
beforeEach(() => {
  vi.clearAllMocks();
  mocks.ios = true;
  localStorage.clear();
  mocks.update.mockReturnValue(mocks);
  mocks.eq.mockReturnValue(mocks);
  mocks.upsert.mockResolvedValue({ error: null });
});
it('clears old start and update credentials on this device only', async () => {
  localStorage.setItem('spacetime.liveActivityDeviceId','existing');
  await syncFocusEnd('user', null);
  expect(mocks.update).toHaveBeenCalledWith({push_to_start_token:null,current_activity_task_id:null,current_activity_token:null});
  expect(mocks.eq).toHaveBeenCalledWith('user_id','user');
  expect(mocks.eq).toHaveBeenCalledWith('device_id','existing');
  expect(mocks.update).toHaveBeenCalledWith({focus_end_token:null,focus_ends_at:null});
  expect(mocks.upsert).not.toHaveBeenCalled();
});
it('only registers an end token and deadline, never a task title or start token', async () => {
  await syncFocusEnd('user', end);
  const [row] = mocks.upsert.mock.calls[0];
  expect(row).toMatchObject({user_id:'user',push_to_start_token:null,current_activity_token:null,
    focus_end_token:'end-token',focus_ends_at:end.endAt,device_id:localStorage.getItem('spacetime.liveActivityDeviceId')});
  expect(row).not.toHaveProperty('title');
});
it('leaves idle new installs, desktop and web alone', async () => {
  await syncFocusEnd('user', null);
  mocks.ios = false;
  await syncFocusEnd('user', end);
  expect(mocks.upsert).not.toHaveBeenCalled();
  expect(mocks.update).not.toHaveBeenCalled();
});
it('reports a failed registration for retry', async () => {
  mocks.upsert.mockResolvedValue({error:new Error('offline')});
  await expect(syncFocusEnd('user',end)).rejects.toThrow('offline');
});
