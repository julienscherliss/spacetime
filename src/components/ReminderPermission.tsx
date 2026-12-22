import { useEffect, useState } from 'react';
import { useTimezoneStore } from '@/store/timezoneStore';
import { getPermissionStatus, requestPermissionFromUserAction } from '@/utils/notificationService';
import { getWebNotificationPermission, requestWebNotificationPermission } from '@/utils/webNotificationService';
import { isElectron, isNativePlatform } from '@/utils/nativePlatform';
import { getTaskPushOwnership } from '@/lib/taskPushCutover';

type Status = 'granted' | 'denied' | 'prompt' | 'unsupported' | 'error' | 'checking';
const sample = import.meta.env.MODE === 'sample';

export function ReminderPermission() {
  // Electron exposes a Capacitor platform but uses the desktop Notification API.
  const desktop = isElectron();
  const native = isNativePlatform() && !desktop;
  const level = useTimezoneStore(s => s.notificationLevel);
  const [status, setStatus] = useState<Status>('checking');
  const [busy, setBusy] = useState(false);
  const transport = getTaskPushOwnership().transport;
  const server = transport === 'push' || transport === 'draining';

  useEffect(() => {
    if (sample || server || level === 'off') return;
    let live = true;
    const check = async () => {
      if (document.visibilityState === 'hidden') return;
      const result = native ? await getPermissionStatus(true) : getWebNotificationPermission();
      if (live) setStatus(result === 'default' ? 'prompt' : result);
    };
    void check();
    window.addEventListener('focus', check);
    document.addEventListener('visibilitychange', check);
    return () => {
      live = false;
      window.removeEventListener('focus', check);
      document.removeEventListener('visibilitychange', check);
    };
  }, [level, native, server]);

  const allow = async () => {
    if (busy || sample || server) return;
    setBusy(true);
    try {
      if (native) {
        const result = await requestPermissionFromUserAction();
        setStatus(result.error ? 'error' : result.status);
        if (result.status === 'granted') window.dispatchEvent(new Event('reminders:granted'));
      } else {
        const result = await requestWebNotificationPermission();
        setStatus(result === 'default' ? 'prompt' : result);
      }
    } catch {
      setStatus('error');
    } finally {
      setBusy(false);
    }
  };

  if (server) return <p>iPhone delivery is managed in the push pilot.</p>;
  if (level === 'off') return <p>Reminders are off on this device. <button type="button"
    onClick={() => useTimezoneStore.getState().setNotificationLevel('manual')}>Turn on selected reminders</button></p>;
  if (sample) return <p>Preview only. No alerts will be sent.</p>;
  if (status === 'checking') return null;
  if (desktop && status === 'granted') return <p>Keep Spacetime running for desktop alerts. Manage them in System Settings → Notifications.</p>;
  if (desktop && status === 'denied') return <p>In-app only. Allow Spacetime in System Settings → Notifications.</p>;
  if (status === 'unsupported') return <p>In-app only. This browser doesn’t support notifications.</p>;
  if (status === 'granted') return <p>{native ? 'Device alerts allowed.' : 'Browser alerts allowed. Keep Spacetime open in a tab.'}</p>;
  if (status === 'denied') return <p>In-app only. {native
    ? 'Allow notifications for Spacetime in device settings.'
    : 'Allow notifications in your browser’s site settings.'}</p>;
  return <p>{status === 'error' ? 'Couldn’t check permissions. ' : desktop
    ? 'Want desktop alerts while Spacetime is running? ' : native
    ? 'Reminders appear in Spacetime. Want alerts when the app is closed? '
    : 'Reminders appear in Spacetime. Want alerts in other tabs? '}
    <button type="button" disabled={busy} onClick={allow}>{busy ? 'Checking…' : 'Allow notifications'}</button>
  </p>;
}
