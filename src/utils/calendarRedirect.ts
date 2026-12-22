// A calendar connection belongs to the tab and the Spacetime account that
// started it. An unrelated authorization code must never reach Calendar.
const key = 'spacetime.calendar.connect';
const maxAge = 15 * 60 * 1000;

export function prepareCalendarRedirect(target: string, owner: string) {
  const url = new URL(target);
  if (!owner || url.origin !== 'https://accounts.google.com') throw Error('Invalid calendar redirect');
  const state = crypto.randomUUID();
  url.searchParams.set('state', state);
  sessionStorage.setItem(key, JSON.stringify({ owner, state, time: Date.now() }));
  return url.toString();
}

export function consumeCalendarRedirect(params: URLSearchParams, owner: string) {
  if (!params.has('code') && !(params.has('state') && params.has('error'))) return null;
  let valid = false;
  try {
    const pending = JSON.parse(sessionStorage.getItem(key) ?? 'null');
    if (pending && params.getAll('state').length === 1 && pending.state === params.get('state')) {
      sessionStorage.removeItem(key);
      const elapsed = Date.now() - pending.time;
      valid = !!owner && pending.owner === owner && elapsed >= 0 && elapsed < maxAge;
    }
  } catch { /* Require a fresh connect if the tab lost its state. */ }
  const code = params.get('code');
  const cancelled = valid && params.get('error') === 'access_denied';
  const ok = valid && !!code && params.getAll('code').length === 1 && !params.has('error');
  const clean = new URLSearchParams(params);
  for (const name of ['code', 'state', 'scope', 'authuser', 'prompt', 'hd', 'error', 'error_description']) clean.delete(name);
  return { code: ok ? code : null, cancelled, clean };
}
