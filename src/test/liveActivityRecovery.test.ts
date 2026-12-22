import { createElement, type ReactNode } from 'react';
import { act, cleanup, renderHook } from '@testing-library/react';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { AppEntryAccountContext } from '@/hooks/useAppEntryNavigation';
import { useLiveActivities } from '@/hooks/useLiveActivities';
import { useFocusActivity } from '@/store/focusActivityStore';
import { useTaskStore, type Task } from '@/store/taskStore';
import { useTimezoneStore } from '@/store/timezoneStore';

const mocks = vi.hoisted(() => ({
  sync: vi.fn(), tokens: vi.fn(), remote: vi.fn(), ios: true,
  resume: null as null | ((state: { isActive: boolean }) => void),
}));
vi.mock('@/utils/nativePlatform', () => ({
  isIOSNative: () => mocks.ios, isNativePlatform: () => mocks.ios, isElectron: () => false,
}));
vi.mock('@capacitor/app', () => ({ App: { addListener: async (_name: string, callback: typeof mocks.resume) => {
  mocks.resume = callback;
  return { remove: vi.fn() };
} } }));
vi.mock('@/native/liveActivities', () => ({ syncLiveActivity: mocks.sync, getLiveActivityPushTokens: mocks.tokens }));
vi.mock('@/lib/liveActivityRemoteSync', () => ({ syncFocusEnd: mocks.remote }));
vi.mock('@/hooks/useAppEntryNavigation', async () => ({
  AppEntryAccountContext: (await import('react')).createContext<string | null>(null),
}));

const task: Task = {
  id: 'task', title: 'Throw clay', type: 'one-time', priority: 0, originalPriority: 0,
  date: '2026-10-01', time: '14:15', duration: 45, completed: false,
  createdAt: '2026-10-01T00:00:00Z', moveCount: 0,
};
const snapshot = {
  available: true, activityTaskIds: ['task'], apnsEnvironment: 'development', bundleIdentifier: 'test',
  activityTokens: [{taskId:'task', token:'end-token'}],
};
let owner = 'user';
const advance = (ms = 0) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const start = () => act(() => useFocusActivity.getState().start(task));
const mount = () => renderHook(() => useLiveActivities(), {
  wrapper: ({children}: {children:ReactNode}) => createElement(AppEntryAccountContext.Provider, {value:owner}, children),
});
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-10-01T21:15:12Z'));
  vi.clearAllMocks();
  owner = 'user';
  mocks.ios = true;
  mocks.sync.mockImplementation(async payload => ({active: payload.active}));
  mocks.tokens.mockResolvedValue(snapshot);
  mocks.remote.mockResolvedValue(undefined);
  useTimezoneStore.setState({timezone:'America/Los_Angeles'});
  useFocusActivity.getState().setEnabled(true);
  useTaskStore.setState({tasks:[task], routinesEnabled:true, viewMode:'focus'});
});
afterEach(async () => {
  cleanup();
  await advance();
  useFocusActivity.getState().setEnabled(false);
  vi.useRealTimers();
});

it('clears legacy activities and never starts from opening Focus, an overdue task, free time, or the next task', async () => {
  mount();
  await advance();
  expect(mocks.sync).toHaveBeenCalledWith({active:false});
  expect(mocks.remote).toHaveBeenCalledWith(owner, null);
  for (const time of ['12:00','14:30','14:15']) {
    useTaskStore.setState({ tasks: [{...task,time}] });
    mocks.resume?.({isActive:true});
    await advance(30000);
  }
  expect(mocks.sync.mock.calls.every(([p]) => !p.active)).toBe(true);
  expect(mocks.tokens).not.toHaveBeenCalled();
  expect(mocks.remote).toHaveBeenCalledTimes(1);
});
it('never syncs phone schedules or credentials from web or desktop', async () => {
  mocks.ios = false;
  mount(); start(); await advance();
  expect(mocks.sync).not.toHaveBeenCalled();
  expect(mocks.remote).not.toHaveBeenCalled();
});
it('starts once by intent, keeps the deadline in the app time zone, extends and ends without rolling into the next task', async () => {
  mount(); await advance(); start(); await advance();
  expect(mocks.sync).toHaveBeenLastCalledWith(expect.objectContaining({
    active:true, focusSession:true, allowStart:true, taskId:'task', title:task.title, endAt:'2026-10-01T22:00:00.000Z',
  }));
  expect(mocks.remote).toHaveBeenLastCalledWith(owner, {token:'end-token',endAt:'2026-10-01T22:00:00.000Z',environment:'development',bundle:'test'});
  useTaskStore.setState({ tasks:[{...task,duration:60},{...task,id:'next',time:'15:15'}], viewMode:'day' });
  await advance(45*60000);
  expect(mocks.sync).toHaveBeenLastCalledWith(expect.objectContaining({allowStart:false, endAt:'2026-10-01T22:15:00.000Z'}));
  await advance(15*60000 - 12000);
  expect(mocks.sync).toHaveBeenLastCalledWith({active:false});
  expect(useFocusActivity.getState().session).toBeNull();
  expect(mocks.remote).toHaveBeenLastCalledWith(owner,null);
});
it.each([{completed:true},{time:'14:10'},{date:'2026-10-02'},{inWaitingRoom:true},{archivedAt:'today'}])('ends on %j and never restarts on undo', async patch => {
  mount(); await advance(); start(); await advance();
  useTaskStore.setState({tasks:[{...task,...patch}]});
  await advance();
  useTaskStore.setState({tasks:[task]});
  await advance();
  expect(mocks.sync).toHaveBeenLastCalledWith({active:false});
  expect(useFocusActivity.getState().session).toBeNull();
});
it('stops when switched off and never starts on re-enable', async () => {
  mount(); await advance(); start(); await advance();
  useFocusActivity.getState().setEnabled(false);
  start(); await advance();
  useFocusActivity.getState().setEnabled(true);
  await advance();
  expect(mocks.sync).toHaveBeenLastCalledWith({active:false});
  expect(useTaskStore.getState().tasks[0].completed).toBe(false);
});
it('respects swipe dismissal on foreground instead of requesting another activity', async () => {
  mount(); await advance(); start(); await advance();
  mocks.tokens.mockResolvedValue({...snapshot, activityTaskIds:[]});
  mocks.resume?.({isActive:true}); await advance();
  expect(mocks.sync.mock.calls.filter(([p])=>p.active)).toHaveLength(1);
  expect(useFocusActivity.getState().session).toBeNull();
});
it('recovers a late or rotated end token, retries failed writes and avoids duplicate writes', async () => {
  mount(); await advance();
  mocks.tokens.mockResolvedValueOnce({...snapshot,activityTokens:[]});
  mocks.remote.mockRejectedValueOnce(new Error('offline'));
  start(); await advance();
  expect(mocks.remote).toHaveBeenCalledTimes(1);
  await advance(60000);
  expect(mocks.remote).toHaveBeenCalledTimes(3);
  mocks.tokens.mockResolvedValue({...snapshot, activityTokens:[{taskId:'task',token:'changed'}]});
  await advance(15000);
  expect(mocks.remote).toHaveBeenLastCalledWith(owner,expect.objectContaining({token:'changed'}));
  expect(mocks.sync.mock.calls.filter(([p])=>p.active)).toHaveLength(1);
});
it('cancels pending token work on account change', async () => {
  const hook = mount(); await advance();
  let release!: (value: unknown) => void;
  mocks.tokens.mockReturnValueOnce(new Promise(resolve => { release = resolve; }));
  start(); await advance();
  owner = 'other';
  hook.rerender();
  release(snapshot); await advance();
  expect(mocks.remote.mock.calls.every(([, end])=>end===null)).toBe(true);
  expect(useFocusActivity.getState().session).toBeNull();
});
it('does not keep retrying a denied start', async () => {
  mount(); await advance();
  mocks.sync.mockResolvedValueOnce(null);
  start(); await advance(60000);
  expect(mocks.sync.mock.calls.filter(([p])=>p.active)).toHaveLength(1);
  expect(useFocusActivity.getState().session).toBeNull();
});
it('ends a late native start if the user stopped before the bridge returned', async () => {
  mount(); await advance();
  let release!: (value: unknown) => void;
  mocks.sync.mockReturnValueOnce(new Promise(resolve => { release = resolve; }));
  start(); await advance();
  useFocusActivity.getState().stop();
  release({active:true}); await advance();
  expect(mocks.sync).toHaveBeenLastCalledWith({active:false});
  expect(mocks.remote.mock.calls.every(([, end]) => !end)).toBe(true);
});
