// Separate Vite development entry only. Never import the signed-in bootstrap,
// auth guard or sync hooks. Isolate stores before dynamically importing them.
if (!import.meta.env.DEV || import.meta.env.MODE !== 'sample' || location.origin !== 'http://127.0.0.1:5176') {
  throw new Error('Use npm run sample to open the isolated sample week.');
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
const offset = new RealDate(2026, 11, 9, 11).getTime() - RealDate.now();
window.Date = new Proxy(RealDate, {
  construct: (target, args) => Reflect.construct(target, args.length ? args : [target.now() + offset]),
  get: (target, property) => property === 'now' ? () => target.now() + offset : Reflect.get(target, property),
  apply: target => new target(target.now() + offset).toString(),
});
localStorage.setItem('do-timescale-week', String(Math.max(34, Math.min(82, (innerHeight - 205) / 10))));
void import('./WeekSample');
export {};
