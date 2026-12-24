// Separate Vite development entry only. Never import the signed-in bootstrap,
// auth guard or sync hooks. Isolate stores before dynamically importing them.
const privateIpv4 = /^(?:10\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])|192\.168)\.\d{1,3}\.\d{1,3}$/;
const localHost = ['127.0.0.1', 'localhost'].includes(location.hostname) || privateIpv4.test(location.hostname);
if (!import.meta.env.DEV || import.meta.env.MODE !== 'sample' || !localHost || location.protocol !== 'http:' || location.port !== '5176') {
  throw new Error('Use npm run sample to open the isolated sample week.');
}

// Safari allows getRandomValues over local HTTP, while randomUUID requires a
// secure context. The shared stores use randomUUID even with sample data.
if (typeof crypto.randomUUID !== 'function') {
  Object.defineProperty(crypto, 'randomUUID', {
    value: () => {
      const bytes = crypto.getRandomValues(new Uint8Array(16));
      bytes[6] = (bytes[6] & 0x0f) | 0x40;
      bytes[8] = (bytes[8] & 0x3f) | 0x80;
      const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
      return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
    },
  });
}

function scratchStorage(): Storage {
  const entries = new Map<string, string>();
  return {
    get length() { return entries.size; },
    key: i => [...entries.keys()][i] ?? null,
    getItem: k => entries.get(k) ?? null,
    setItem: (k, v) => { entries.set(k, String(v)); },
    removeItem: k => { entries.delete(k); },
    clear: () => entries.clear(),
  };
}
Object.defineProperty(window, 'localStorage', { value: scratchStorage() });
Object.defineProperty(window, 'sessionStorage', { value: scratchStorage() });
// Start every session in the middle of the example edit. Let the clock run
// normally, including timers, elapsed time, and focus actions.
const RealDate = Date;
// ?preview=billing opens Billing on the reference project and follows the
// real date and time. Add &clock=sample to pin it to Dec 15, 11:00 instead
// (the day the billing examples were written for). The plain sample week
// stays on Dec 9.
const params = new URLSearchParams(location.search);
const splitDay = params.get('preview') === 'split-day';
const billingPreview = params.get('preview') === 'billing';
const noonWrap = splitDay && params.get('scenario') === 'noon-wrap';
const realClock = billingPreview && params.get('clock') !== 'sample';
const afterOffer = params.get('preview') === 'subscription' && params.get('clock') === 'march';
const offset = afterOffer ? RealDate.parse('2027-03-01T12:00:00-08:00') - RealDate.now() : realClock ? 0 : new RealDate(2026, 11, billingPreview ? 15 : 9, noonWrap ? 11 : splitDay ? 10 : 11, noonWrap ? 15 : splitDay ? 32 : 0).getTime() - RealDate.now();
window.Date = new Proxy(RealDate, {
  construct: (target, args) => Reflect.construct(target, args.length ? args : [target.now() + offset]),
  get: (target, property) => property === 'now' ? () => target.now() + offset : Reflect.get(target, property),
  apply: target => new target(target.now() + offset).toString(),
});
localStorage.setItem('do-timescale-week', String(Math.max(34, Math.min(82, (innerHeight - 205) / 10))));
if (splitDay && params.get('layout') !== 'desktop' && window.self === window.top && innerWidth >= 768) {
  document.title = 'Spacetime · Split day';
  document.body.style.cssText = 'margin:0;display:grid;place-items:center;height:100dvh;background:#d5d3ce';
  const frame = document.createElement('iframe');
  frame.title = 'Spacetime mobile Day preview';
  frame.style.cssText = 'width:390px;height:min(844px, 96dvh);border:0;border-radius:22px;box-shadow:0 8px 32px #0001';
  const url = new URL(location.href);
  url.searchParams.set('frame', '1');
  frame.src = url.href;
  document.getElementById('root')!.append(frame);
} else {
  void import('./WeekSample').then(() => (billingPreview ? import('./BillingSample') : undefined));
}
export {};
