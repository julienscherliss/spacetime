// Build-time gated, independent of task synchronization and scheduling.
// This diagnostic performs registration only. It cannot send anything.
import { useEffect, useState } from 'react';
import { PushNotifications } from '@capacitor/push-notifications';
import { Capacitor, type PluginListenerHandle } from '@capacitor/core';

const tracePattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const tapStorageKey = 'spacetime.transport-test.last-tap';

// Only the synthetic test UUID may ever be shown or persisted, never the raw payload.
function testTrace(data: unknown): string | null {
  if (!data || typeof data !== 'object') return null;
  const payload = data as Record<string, unknown>;
  return payload.v === 1 && payload.kind === 'test' && typeof payload.trace === 'string' && tracePattern.test(payload.trace)
    ? payload.trace : null;
}

function previousTap(): string {
  try {
    const trace = localStorage.getItem(tapStorageKey);
    return trace && tracePattern.test(trace) ? `Previously verified tap: ${trace}` : 'Waiting for notification tap';
  } catch { return 'Waiting for notification tap'; }
}

export function TaskPushDiagnostics({ standalone = false }: { standalone?: boolean }) {
  if (import.meta.env.VITE_TASK_PUSH_DIAGNOSTICS !== '1' || import.meta.env.VITE_TASK_PUSH_PILOT === '1' ||
      !Capacitor.isNativePlatform() || Capacitor.getPlatform() !== 'ios') return null;
  return <PilotDiagnostics standalone={standalone} />;
}

function PilotDiagnostics({ standalone }: { standalone: boolean }) {
  const [ready,setReady]=useState(false);
  const [open,setOpen]=useState(standalone);
  const [status,setStatus]=useState('Waiting for listeners');
  const [token,setToken]=useState('');
  const [reveal,setReveal]=useState(false);
  const [tap,setTap]=useState(() => standalone ? previousTap() : 'Waiting for notification tap');
  const [received,setReceived]=useState('Waiting for foreground notification');
  useEffect(()=>{
    let cancelled=false;
    const listeners: PluginListenerHandle[]=[];
    async function mount() {
      try {
        for (const add of [
          // Attach first: Capacitor may replay a retained action from a cold launch.
          () => PushNotifications.addListener('pushNotificationActionPerformed', action=>{
            if (cancelled) return;
            const trace=testTrace(action.notification?.data);
            if (action.actionId==='tap' && trace) {
              setTap(`Verified tap: ${trace}`);
              if (standalone) {
                try { localStorage.setItem(tapStorageKey,trace); } catch { /* Display remains available. */ }
              }
            } else {
              setTap(action.actionId==='tap' ? 'Tap callback received, but not a valid test payload' : 'Action callback received, but not a tap');
            }
            setReveal(false);setOpen(true);
          }),
          () => PushNotifications.addListener('pushNotificationReceived', n=>{
            if (cancelled) return;
            const trace=testTrace(n.data);
            setReceived(trace ? `Received: ${trace}` : 'Foreground callback received, but not a valid test payload');
            setReveal(false);setOpen(true);
          }),
          () => PushNotifications.addListener('registration', ({value})=>{
            if (cancelled) return;
            setToken(value);
            setReveal(false);
            setStatus('App token registered');
          }),
          () => PushNotifications.addListener('registrationError', ()=>{
            if (!cancelled) setStatus('Registration failed. Check signed entitlement and network.');
          }),
        ]) {
          const handle=await add();
          if(cancelled) await handle.remove(); else listeners.push(handle);
        }
        if(!cancelled){setReady(true);setStatus('Ready to register');}
      } catch {
        if(!cancelled) { setStatus('Push listener setup failed.'); listeners.splice(0).forEach(l=>void l.remove()); }
      }
    }
    void mount();
    const hide=()=>{if(document.hidden)setReveal(false);};
    document.addEventListener('visibilitychange',hide);
    return ()=>{
      cancelled=true; document.removeEventListener('visibilitychange',hide);
      listeners.forEach(l=>void l.remove());
    };
  },[standalone]);
  async function register() {
    setToken('');setReveal(false);setStatus('Checking permission');
    try {
      let p=await PushNotifications.checkPermissions();
      if(p.receive==='prompt') p=await PushNotifications.requestPermissions();
      if(p.receive!=='granted'){setStatus('Permission blocked in iPhone Settings');return;}
      setStatus('Waiting for app token');
      await PushNotifications.register();
    } catch {setStatus('Registration call failed. Check plugin sync and signing.');}
  }
  return <div className={standalone
    ? 'mt-6 w-full rounded-md border bg-background p-4 text-sm'
    : 'fixed bottom-[max(0.75rem,env(safe-area-inset-bottom))] right-3 z-[100000] max-w-[calc(100vw-24px)] max-h-[75dvh] overflow-auto rounded-md border bg-background p-2 shadow-md text-xs'}>
    {!standalone && <button type="button" onClick={()=>{setOpen(!open);setReveal(false);}}>Push test {open?'−':'+'}</button>}
    {open && <div className="space-y-3">
      <div className="rounded-md border p-3 break-words" aria-live="polite">
        <p className="font-semibold">Notification tap</p>
        <p className="mt-1">{tap}</p>
        <p className="mt-3 font-semibold">Foreground delivery</p>
        <p className="mt-1">{received}</p>
      </div>
      <p>Development diagnostics only. Registration sends no alerts.</p>
      <p aria-live="polite">{status}</p>
      <button type="button" disabled={!ready} className="border rounded px-2 py-1" onClick={()=>void register()}>Register app token</button>
      {token && <div>
        <button type="button" className="border rounded px-2 py-1" onClick={()=>setReveal(!reveal)}>{reveal?'Hide':'Reveal'} private token</button>
        {reveal && <input readOnly value={token} aria-label="Private APNs app token" className="block w-full mt-1 border p-1" onFocus={e=>e.target.select()} />}
        <p className="text-muted-foreground">Keep this token out of chat and logs.</p>
      </div>}
    </div>}
  </div>;
}
