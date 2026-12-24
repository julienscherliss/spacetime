import {isElectron, isNativePlatform} from '@/utils/nativePlatform';
import {pending} from './research';
import {campaign} from './model';

const key = 'spacetime.meta.registration.v1';
const origin = 'https://launchspacetime.com';
const pixel = '1807636816987389';
const week = 7 * 86400000;
const validClick = (s: unknown): s is string => typeof s === 'string' && /^[A-Za-z0-9_-]{10,512}$/.test(s);
function allowed() {
  return location.origin === origin && !isElectron() && !isNativePlatform() &&
    !(navigator as Navigator & {globalPrivacyControl?:boolean}).globalPrivacyControl &&
    navigator.doNotTrack !== '1';
}
export function paidClick() {
  if (!allowed() || location.pathname !== '/beta') return null;
  const tags = campaign(location.search);
  const click = new URLSearchParams(location.search).get('fbclid');
  return tags.source === 'meta' && tags.medium === 'paid_social' && validClick(click) ? click : null;
}

export function clearRegistration() {
  try { localStorage.removeItem(key); } catch { /* No storage, no conversion. */ }
}

// Called only on the signup button, never on arrival or an ordinary sign-in.
// Keep ad attribution outside the beta payload and strictly separate from research.
export function rememberRegistration(consent:boolean) {
  clearRegistration();
  if (!consent) return;
  try {
    const click = paidClick(), v = pending();
    if (!click || !v?.started || v.source !== 'meta' || v.medium !== 'paid_social' ||
        v.campaign !== campaign(location.search).campaign || v.creative !== campaign(location.search).creative) return;
    localStorage.setItem(key, JSON.stringify({click, visit:v.id, at:Date.now(), event:crypto.randomUUID()}));
  } catch { /* Do not interrupt account creation. */ }
}

export function expireRegistration() {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return;
    const receipt = JSON.parse(raw);
    if (!allowed() || receipt.visit !== pending()?.id ||
        !Number.isSafeInteger(receipt.at) || Date.now() - receipt.at >= week) clearRegistration();
  } catch { clearRegistration(); }
}

// Only after an authenticated, unlocked arrival has been accepted by beta_request.
// A single credential-free browser pixel, with no Meta JS in the signed-in app.
// Never include document URL, referrer, cookies, user IDs or form values.
export function reportRegistration(visit:string, createdAt?:string) {
  try {
    if (!localStorage.getItem(key)) return;
    if (navigator.locks) {
      void navigator.locks.request(key, () => consume(visit, createdAt)).catch(()=>{});
    } else consume(visit, createdAt);
  } catch { /* Storage blocked. */ }
}
function consume(visit:string, createdAt?:string) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return;
    const {click,at,event,visit:expected} = JSON.parse(raw);
    if (expected !== visit) return;
    const v = pending();
    if (!v || !v.started || v.id !== visit || v.source !== 'meta' || v.medium !== 'paid_social') {
      clearRegistration();
      return;
    }
    clearRegistration();
    const now = Date.now(), created = Date.parse(createdAt ?? '');
    if (!allowed() || !validClick(click) || typeof event !== 'string' ||
        !/^[a-f0-9-]{36}$/.test(event) || !Number.isSafeInteger(at) ||
        !Number.isFinite(created) || created < at || created > now + 60000 ||
        now < at || now - at >= week) return;
    const params = new URLSearchParams({id:pixel, ev:'CompleteRegistration', dl:origin+'/beta',
      ts:String(now), fbc:'fb.1.'+at+'.'+click, eid:event, noscript:'1'});
    void fetch('https://www.facebook.com/tr/?'+params, {mode:'no-cors',credentials:'omit',
      referrerPolicy:'no-referrer',cache:'no-store',redirect:'error',keepalive:true}).catch(()=>{});
  } catch { clearRegistration(); }
}
