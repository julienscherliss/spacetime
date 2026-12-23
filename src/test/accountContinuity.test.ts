import { describe, expect, it, vi } from 'vitest';
import { createContinuity, type ContinuityPort, type Snapshot, tagDefaultsKey } from '@/lib/accountContinuity';
import { startLessons } from '@/tutorial/spaceLessons';

const owner = 'owner-a';
const hunt = 'spacetime:hunt:v1:' + owner;
const tags = tagDefaultsKey(owner);
const first = { step: 2, dismissed: false, recordPractice: true,
  completions: ['2026-12-21T15:00:00Z'], lessons: startLessons('2026-12-21') };

function shared() {
  let row: Snapshot | null = null;
  const port: ContinuityPort = {
    read: async () => structuredClone(row),
    write: vi.fn(async (revision, data) => {
      if ((row?.revision ?? 0) !== revision) return false;
      row = { ...structuredClone(data), revision: revision + 1 };
      return true;
    }),
  };
  return port;
}
function device(port: ContinuityPort) {
  const values = new Map<string, string>();
  const storage = { getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); } };
  let active = true;
  const publish = vi.fn();
  const client = createContinuity(owner, storage, port, () => active, publish);
  return { ...client, publish, close: () => { active = false; },
    set: (key: string, data: unknown) => storage.setItem(key, JSON.stringify(data)),
    get: (key: string) => JSON.parse(storage.getItem(key) ?? 'null') };
}

describe('Mac to iPhone preferences', () => {
  it('retires the hours prompt after a concurrent lesson edit without copying device hours', async () => {
    const port = shared(), mac = device(port), phone = device(port);
    const prompt = { ...first, step: 0, completions: [], hoursPending: true };
    mac.set(hunt, prompt);
    await mac.sync();
    await phone.sync();
    expect(phone.get(hunt).hoursPending).toBe(true);
    mac.set(hunt, { ...prompt, hoursPending: undefined });
    mac.set('spacetime.dayWindow.' + owner, { dayStartHour: 8, dayEndHour: 20 });
    phone.set(hunt, { ...prompt, lessons: { ...prompt.lessons, enabled: false } });
    await phone.sync();
    await mac.sync();
    await phone.sync();
    expect(phone.get(hunt).hoursPending).toBeUndefined();
    expect(mac.get(hunt).lessons.enabled).toBe(false);
    expect(phone.get('spacetime.dayWindow.' + owner)).toBeNull();
  });

  it('continues a guide on a second device, keeps permissions local and never reseeds completed lessons', async () => {
    const port = shared(), mac = device(port), phone = device(port);
    mac.set(hunt, first); mac.set(tags, { film: [5] }); mac.set('do-timezone', { notificationLevel: 'all' });
    phone.set('do-timezone', { notificationLevel: 'off' });
    expect(await mac.sync()).toBe(true);
    await phone.sync();
    expect(phone.get(hunt)).toEqual(first);
    expect(phone.get(tags)).toEqual({ film: [5] });
    expect(phone.get('do-timezone')).toEqual({ notificationLevel: 'off' });
    phone.set(hunt, { ...first, step: 4, lessons: { ...first.lessons, finished: ['lesson:focus'] } });
    phone.set(tags, {});
    await phone.sync(); await mac.sync(); await mac.sync();
    expect(mac.get(hunt)).toMatchObject({ step: 4, lessons: { finished: ['lesson:focus'] } });
    expect(mac.get(tags)).toEqual({});
    expect(port.write).toHaveBeenCalledTimes(2);
  });

  it('retries a revision collision and merges independent tags, reveals and completions', async () => {
    const port = shared(), mac = device(port), phone = device(port);
    mac.set(hunt, first); await mac.sync(); await phone.sync();
    mac.set(hunt, { ...first, step: 3, lessons: { ...first.lessons, finished: ['lesson:resize'] } });
    mac.set(tags, { film: [15] });
    phone.set(hunt, { ...first, step: 4, lessons: { ...first.lessons, finished: ['lesson:focus'], revealed: ['lesson:tags'] } });
    phone.set(tags, { calls: [0, 5] });
    await Promise.all([mac.sync(), phone.sync()]);
    await mac.sync(); await phone.sync();
    expect(mac.get(hunt)).toEqual(phone.get(hunt));
    expect(mac.get(hunt)).toMatchObject({ step: 4, lessons: { revealed: ['lesson:tags'] } });
    expect(mac.get(hunt).lessons.finished.sort()).toEqual(['lesson:focus', 'lesson:resize']);
    expect(mac.get(tags)).toEqual({ film: [15], calls: [0, 5] });
    expect(phone.get(tags)).toEqual(mac.get(tags));
    expect(port.write).toHaveBeenCalledTimes(4);
  });

  it('keeps offline edits and a concurrent remote removal through retry', async () => {
    const port = shared(), mac = device(port), phone = device(port);
    mac.set(tags, { film: [15] }); await mac.sync(); await phone.sync();
    phone.set(tags, { film: [15], design: [10] });
    vi.mocked(port.write).mockRejectedValueOnce(Error('offline'));
    expect(await phone.sync()).toBe(false);
    mac.set(tags, {}); await mac.sync();
    await phone.sync();
    expect(phone.get(tags)).toEqual({ design: [10] });
    await mac.sync(); expect(mac.get(tags)).toEqual({ design: [10] });
  });

  it('never installs a late response after an account change', async () => {
    const port = shared(), mac = device(port), phone = device(port);
    mac.set(hunt, first); await mac.sync();
    const read = port.read;
    port.read = async () => { phone.close(); return read(); };
    expect(await phone.sync()).toBe(false);
    expect(phone.get(hunt)).toBeNull();
    expect(phone.publish).not.toHaveBeenCalled();
    expect(phone.accepts(tagDefaultsKey('owner-b'))).toBe(false);
  });

  it('does not turn a missing table or malformed remote state into a preference wipe', async () => {
    const port = shared(), mac = device(port);
    mac.set(hunt, first); mac.set(tags, { film: [15] });
    port.read = async () => { throw Error('missing table'); };
    expect(await mac.sync()).toBe(false);
    port.read = async () => ({ revision: 2, tags: { film: [9999] }, progress: null });
    expect(await mac.sync()).toBe(false);
    expect(mac.get(hunt)).toEqual(first);
    expect(mac.get(tags)).toEqual({ film: [15] });
    expect(port.write).not.toHaveBeenCalled();
  });
});
