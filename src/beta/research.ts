import { supabase } from '@/integrations/supabase/client';
import type { Json } from '@/integrations/supabase/types';
import { isElectron, isIOSNative } from '@/utils/nativePlatform';
import { campaign, type Kind } from './model';
import { listenBeta } from './events';

export const enabled = import.meta.env.VITE_BETA_RESEARCH === '1' && import.meta.env.MODE !== 'sample';
export async function request<T>(op:string, payload:Json={}) {
  if (!enabled) throw Error('Beta research is off');
  const {data,error} = await supabase.rpc('beta_request',{op,payload});
  if (error) throw error;
  return data as T;
}
type Visit = ReturnType<typeof campaign> & {id:string;expires:number;started:boolean};
const key = 'spacetime.beta.invite.v1';
export function pending():Visit|null {
  try {
    const v = JSON.parse(localStorage.getItem(key) || 'null');
    if (v?.id && v.expires>Date.now()) return v;
    localStorage.removeItem(key);
  } catch { /* Storage unavailable. Leave regular signup open. */ }
  return null;
}
export function forget() { try { localStorage.removeItem(key); } catch { /* optional */ } }
export function settingsVisit(): Visit {
  return pending() ?? {
    ...campaign(''), source: isIOSNative() ? 'ios' : isElectron() ? 'mac' : 'web',
    medium: 'settings', id: crypto.randomUUID(), expires: Date.now()+7*86400000, started:true,
  };
}
export function visit(start=false) {
  if (!enabled) return;
  try {
    const v = pending() ?? {...campaign(location.search),id:crypto.randomUUID(),expires:Date.now()+7*86400000,started:false};
    if (start) v.started=true;
    localStorage.setItem(key,JSON.stringify(v));
    void request(start?'start':'visit',v).catch(()=>{ /* Retry when enrollment opens. */ });
  } catch { /* Never block signup. */ }
}

// One occurrence per action/day/platform. Network failure cannot delay a task edit.
export function startMeasurement(account:string) {
  const platform = isIOSNative()?'ios':isElectron()?'mac':'web';
  const sent = new Set<Kind>();
  let today = '';
  const stop = listenBeta(kind=>{
    const day = new Date().toISOString().slice(0,10);
    if (day!==today) { sent.clear(); today=day; }
    if (sent.has(kind)) return;
    sent.add(kind);
    void request<boolean>('event',{account,kind,platform}).then(ok=>{ if (!ok) stop(); })
      .catch(()=>sent.delete(kind));
  });
  return stop;
}
