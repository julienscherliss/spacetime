import { normalizeReminderOffsets } from '../../shared/taskReminderPlan';
import { parseProgress, type Progress } from '@/tutorial/tutorialStore';
import type { Defaults } from './reminderTiming';

export interface Preferences { progress: Progress | null; tags: Defaults }
export interface Snapshot extends Preferences { revision: number }
export interface ContinuityPort {
  read: () => Promise<Snapshot | null>;
  write: (expected: number, data: Preferences) => Promise<boolean>;
}
export const tagDefaultsKey = (owner: string) => 'spacetime.tagReminders.' + owner;
const equal = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export function readTagDefaults(raw: unknown): Defaults {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw Error('Invalid reminder defaults');
  const entries = Object.entries(raw).map(([tag, value]) => {
    const offsets = normalizeReminderOffsets(value);
    if (!Array.isArray(value) || offsets.length !== value.length) throw Error('Invalid tag timing');
    return [tag, offsets] as const;
  });
  return Object.fromEntries(entries.filter(([, v]) => v.length).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0));
}

function validated(data: Preferences): Preferences {
  const progress = parseProgress(data.progress);
  if (data.progress && (!progress || (data.progress.lessons && !progress.lessons))) throw Error('Invalid progress');
  return { progress, tags: readTagDefaults(data.tags) };
}

// Three-way merge against this device's last acknowledgment. An untouched
// device must not re-enable a removed default or replay a finished tutorial.
export function mergePreferences(base: Preferences | null, local: Preferences, remote: Preferences): Preferences {
  const tags = new Map(Object.entries(remote.tags));
  const prior = new Map(Object.entries(base?.tags ?? {}));
  const mine = new Map(Object.entries(local.tags));
  for (const tag of new Set([...prior.keys(), ...mine.keys()])) {
    const value = mine.get(tag);
    if (equal(value, prior.get(tag))) continue;
    // If the same tag was also edited elsewhere, keep its server value.
    if (!equal(tags.get(tag), prior.get(tag))) continue;
    if (value) tags.set(tag, value); else tags.delete(tag);
  }

  const a = local.progress, b = remote.progress, old = base?.progress;
  let progress = b ?? a;
  if (a && b && !equal(a, old)) {
    if (equal(old, b)) progress = a;
    else {
      const x = a.lessons, y = b.lessons;
      let lessons = y ?? x;
      if (x && y && x.start === y.start) {
        const previous = old?.lessons?.start === x.start ? old.lessons : null;
        // Set membership is independent per lesson, including an undone drop.
        const combine = (field: 'finished' | 'revealed') => {
          const result = new Set(y[field]);
          const prior = previous?.[field] ?? [];
          for (const id of prior) if (!x[field].includes(id)) result.delete(id);
          for (const id of x[field]) if (!prior.includes(id)) result.add(id);
          return [...result];
        };
        lessons = { start: y.start, enabled: previous && x.enabled !== previous.enabled ? x.enabled : y.enabled,
          finished: combine('finished'), revealed: combine('revealed') };
      } else if (x && old?.lessons?.start === y?.start) lessons = x;
      const best = a.step > b.step ? a : b;
      progress = { ...best, dismissed: a.dismissed || b.dismissed,
        hoursPending: a.hoursPending && b.hoursPending ? true : undefined,
        completions: a.completions.length > b.completions.length ? a.completions : b.completions, lessons };
    }
  }
  return { progress, tags: readTagDefaults(Object.fromEntries(tags)) };
}

export function createContinuity(owner: string, storage: Pick<Storage, 'getItem' | 'setItem'>, port: ContinuityPort,
  current: () => boolean, publish: (data: Partial<Preferences>) => void) {
  const hunt = 'spacetime:hunt:v1:' + owner;
  const tags = tagDefaultsKey(owner);
  const baseline = 'spacetime:continuity:v1:' + owner;
  const read = (key: string) => JSON.parse(storage.getItem(key) ?? 'null');
  let queue = Promise.resolve(false);
  let pending = false;

  async function reconcile() {
    for (let attempt = 0; attempt < 3 && current(); attempt++) {
      const row = await port.read();
      if (!current()) return false;
      const revision = row?.revision ?? 0;
      const saved = read(baseline) as Snapshot | null;
      if (saved && saved.revision > revision) return false;
      const base = saved && validated(saved);
      const local = validated({ progress: read(hunt), tags: read(tags) ?? base?.tags ?? {} });
      const remote = validated(row ?? { progress: null, tags: {} });
      const next = mergePreferences(base, local, remote);
      const changes: Partial<Preferences> = {};
      if (!equal(local.progress, next.progress) && next.progress) {
        storage.setItem(hunt, JSON.stringify(next.progress));
        changes.progress = next.progress;
      }
      if (!equal(local.tags, next.tags) || (base && storage.getItem(tags) === null)) {
        storage.setItem(tags, JSON.stringify(next.tags));
        changes.tags = next.tags;
      }
      if (changes.progress || changes.tags) publish(changes);
      if (equal(next, remote)) {
        if (row) storage.setItem(baseline, JSON.stringify({ ...next, revision }));
        return true;
      }
      if (!current()) return false;
      if (!await port.write(revision, next)) continue;
      if (!current()) return false;
      // Only acknowledge the submitted snapshot. Any edits made during the
      // request remain in the local keys and are reconciled on the next pass.
      storage.setItem(baseline, JSON.stringify({ ...next, revision: revision + 1 }));
      return true;
    }
    return false;
  }
  return {
    accepts: (key: string) => key === hunt || key === tags,
    sync() {
      if (!pending) {
        pending = true;
        queue = queue.then(() => {
          pending = false;
          return reconcile();
        }).catch(() => false);
      }
      return queue;
    },
  };
}
