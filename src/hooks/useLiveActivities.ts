import { useContext, useEffect } from 'react';
import { App } from '@capacitor/app';
import { toast } from 'sonner';
import { AppEntryAccountContext } from '@/hooks/useAppEntryNavigation';
import { currentFocusActivity, useFocusActivity } from '@/store/focusActivityStore';
import { useTaskStore } from '@/store/taskStore';
import { useTimezoneStore } from '@/store/timezoneStore';
import { isIOSNative } from '@/utils/nativePlatform';
import { getLiveActivityPushTokens, syncLiveActivity } from '@/native/liveActivities';
import { syncFocusEnd, type FocusEnd } from '@/lib/liveActivityRemoteSync';

// Serialize bridge calls across account remounts. Network delays must never
// block a local dismissal. No background work is scheduled for idle calendars.
let nativeQueue = Promise.resolve();
let remoteQueue = Promise.resolve();

export function useLiveActivities() {
  const owner = useContext(AppEntryAccountContext);
  useEffect(() => {
    if (!isIOSNative() || !owner || import.meta.env.MODE === 'sample') return;
    let disposed = false;
    let version = 0;
    let lastNative = '';
    let appliedSession: ReturnType<typeof useFocusActivity.getState>['session'] = null;
    let lastRemote = '';
    let remoteVersion = 0;
    let expiry: ReturnType<typeof setTimeout>;
    let poll: ReturnType<typeof setTimeout>;
    let retry: ReturnType<typeof setTimeout>;
    const session = () => useFocusActivity.getState().session;
    const stop = () => useFocusActivity.getState().stop();

    function register(end: FocusEnd | null) {
      const key = JSON.stringify(end);
      if (key === lastRemote) return;
      lastRemote = key;
      clearTimeout(retry);
      const request = ++remoteVersion;
      remoteQueue = remoteQueue.then(async () => {
        if (disposed || request !== remoteVersion) return;
        try {
          await syncFocusEnd(owner, end);
        } catch {
          if (disposed || request !== remoteVersion) return;
          lastRemote = '';
          retry = setTimeout(() => register(end), 60000);
        }
      });
    }

    function reconcile(force = false) {
      if (disposed) return;
      const selected = session();
      const payload = selected && currentFocusActivity(selected);
      if (selected && !payload) { stop(); return; }
      const key = JSON.stringify(payload);
      if (!force && lastNative === key) return;
      const changed = key !== lastNative || appliedSession !== selected;
      const request = ++version;
      const current = () => !disposed && request === version && session() === selected;
      clearTimeout(expiry);
      clearTimeout(poll);
      if (payload) expiry = setTimeout(stop, Math.max(0, Date.parse(payload.endAt) - Date.now()));
      else register(null);

      nativeQueue = nativeQueue.then(async () => {
        if (!current()) return;
        if (!payload) {
          const result = await syncLiveActivity({ active: false });
          appliedSession = null;
          if (current() && result?.active === false) lastNative = key;
          if (current() && result?.active !== false) {
            lastNative = '';
            poll = setTimeout(() => reconcile(true), 15000);
          }
          return;
        }
        if (Date.parse(payload.endAt) <= Date.now()) { stop(); return; }
        if (changed) {
          const allowStart = appliedSession !== selected;
          const result = await syncLiveActivity({ ...payload, allowStart });
          if (result?.active) appliedSession = selected;
          if (!current()) return;
          if (!result?.active) {
            stop();
            if (allowStart) toast.error('Couldn’t start Focus. Check Live Activities in iPhone Settings.');
            return;
          }
        }
        lastNative = key;
        const tokens = await getLiveActivityPushTokens();
        if (!current()) return;
        // A swipe dismissal is final. Never recreate an activity on resume.
        if (tokens?.reason === 'requires_ios_16_2') return;
        if (tokens && (!tokens.available || (tokens.activityTaskIds && !tokens.activityTaskIds.includes(payload.taskId)))) {
          stop();
          return;
        }
        const token = tokens?.activityTokens?.find(t => t.taskId === payload.taskId)?.token;
        if (token && tokens?.apnsEnvironment && tokens.bundleIdentifier) {
          register({ token, endAt: payload.endAt, environment: tokens.apnsEnvironment, bundle: tokens.bundleIdentifier });
        }
        poll = setTimeout(() => reconcile(true), 15000);
      });
    }

    const onResume = () => reconcile(true);
    const listener = App.addListener('appStateChange', state => { if (state.isActive) onResume(); });
    const unsubscribe = useFocusActivity.subscribe((next, previous) => {
      // Also enqueue a stop while a start is still in the native bridge.
      if (next.session !== previous.session) reconcile(true);
    });
    const tasks = useTaskStore.subscribe((next, prev) => {
      if (session() && (next.tasks !== prev.tasks || next.routinesEnabled !== prev.routinesEnabled)) reconcile();
    });
    const zone = useTimezoneStore.subscribe((next, prev) => {
      if (session() && next.timezone !== prev.timezone) reconcile();
    });
    window.addEventListener('online', onResume);
    reconcile();
    return () => {
      disposed = true;
      clearTimeout(expiry);
      clearTimeout(poll);
      clearTimeout(retry);
      unsubscribe(); tasks(); zone();
      window.removeEventListener('online', onResume);
      void listener.then(handle => handle.remove());
      stop();
      nativeQueue = nativeQueue.then(async () => { await syncLiveActivity({ active: false }); });
    };
  }, [owner]);
}
