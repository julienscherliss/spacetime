import type { Task } from '@/store/taskStore';
import type { LibraryTask } from '@/store/libraryStore';

/*
 * Sample-only history so Insights, comparisons, the heatmap and Archive have
 * something real to show. Deterministic (seeded), dated relative to the
 * sample's fixed "today" of Wed 9 Dec 2026, and never written to an account.
 */

const TODAY = '2026-12-09';

function seeded(seed: number) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const iso = (date: string, minutes: number) => {
  const d = new Date(`${date}T00:00:00`);
  d.setMinutes(minutes);
  return d.toISOString();
};
const day = (offset: number) => {
  const d = new Date(`${TODAY}T12:00:00`);
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const hhmm = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

/** A completed task carries the archive record the app writes on completion. */
export function completedAt(task: Task): Task {
  if (!task.completed || !task.time) return task;
  const [h, m] = task.time.split(':').map(Number);
  return { ...task, archivedAt: iso(task.date, h * 60 + m + (task.duration || 30)), archiveReason: 'completed' };
}

// Weekly rhythms by tag: [title, weekday (1 Mon … 7 Sun), start hour, minutes]
const RHYTHM: Record<string, [string, number, number, number][]> = {
  film: [['Edit selects', 1, 14, 120], ['Rough cut', 3, 10, 180], ['Color grade', 5, 9, 120], ['Sound pass', 4, 13, 90]],
  school: [['Film studies', 1, 10, 60], ['Reading: Bresson', 3, 16, 45], ['Seminar notes', 2, 9, 60]],
  studio: [['Insulation', 2, 9, 120], ['Wire the barn', 6, 10, 150]],
  writing: [['Write', 3, 15, 60], ['Daylight draft', 2, 7, 90], ['Elena outline', 5, 16, 60]],
  exercise: [['Run', 6, 8, 60], ['Climb', 2, 18, 90], ['Run', 4, 7, 45]],
  travel: [['Scout locations', 4, 11, 180]],
  'clients/lumen': [['Lumen grade notes', 1, 16, 60], ['Lumen client call', 4, 15, 30]],
};

// Natural, longer wording kept in details when titles were shortened.
const ORIGINAL: Record<string, string> = {
  'Edit selects': 'go through yesterday\'s footage and pull selects for the opening',
  'Sound pass': 'do a first sound pass on the cafe scene so dialogue is clean',
  'Reading: Bresson': 'read the Bresson chapter for seminar and mark two passages',
  'Daylight draft': 'write five pages of the Daylight draft before breakfast',
  'Lumen client call': 'call the Lumen producer about the grade and the delivery date',
};

export function buildSampleHistory() {
  const random = seeded(20261209);
  const tasks: Task[] = [];
  // Ten weeks before the sample week (Mon 28 Sep – Sun 6 Dec), with a few
  // tags rising and falling so comparisons and signals have something to say.
  for (let week = 10; week >= 1; week--) {
    for (const [tag, items] of Object.entries(RHYTHM)) {
      // Lumen ended a month ago (its tag is archived); travel is occasional.
      if (tag === 'clients/lumen' && week < 5) continue;
      if (tag === 'travel' && week % 3 !== 0) continue;
      if (tag === 'writing' && week <= 2 && random() < 0.6) continue;
      for (const [title, weekday, hour, minutes] of items) {
        if (random() < 0.12) continue;
        const date = day(-(week * 7) + (weekday - 3));
        const duration = Math.max(30, Math.round((minutes * (0.75 + random() * 0.5)) / 15) * 15);
        const start = hour * 60 + (random() < 0.3 ? 30 : 0);
        const completed = random() < 0.86;
        const shortened = ORIGINAL[title];
        tasks.push(completedAt({
          id: crypto.randomUUID(), title, category: tag, duration, type: 'one-time', priority: 0, originalPriority: 0,
          date, time: hhmm(start), completed, createdAt: iso(date, start - 600), moveCount: 0,
          description: shortened && random() < 0.7 ? shortened : '',
          subtasks: title === 'Rough cut' ? [
            { id: crypto.randomUUID(), title: 'Opening scene', completed: true },
            { id: crypto.randomUUID(), title: 'Cafe dialogue', completed: completed },
          ] : [],
        }));
      }
    }
  }
  // Deleted work stays recoverable and must never count as completed time.
  const deleted: [string, string, number][] = [['Reshoot pickups', 'film', -16], ['Grant application', 'writing', -9], ['Dentist', '', -3]];
  for (const [title, category, offset] of deleted) {
    const date = day(offset);
    tasks.push({
      id: crypto.randomUUID(), title, category, duration: 60, type: 'one-time', priority: 0, originalPriority: 0,
      date, time: '11:00', completed: false, createdAt: iso(date, 300), moveCount: 0,
      archivedAt: iso(date, 600), archiveReason: 'deleted',
    });
  }
  return tasks;
}

export const sampleCategories = [
  ...['film', 'school', 'studio', 'travel', 'exercise', 'writing'].map(value => ({ value, label: value[0].toUpperCase() + value.slice(1) })),
  { value: 'clients', label: 'Clients' },
  { value: 'clients/lumen', label: 'Clients / Lumen', archived: true },
];

/** Completed and deleted Library items appear in Archive alongside tasks. */
export function sampleLibraryHistory(): LibraryTask[] {
  const base = { note: '', isUrgent: false, isImportant: false, dueDate: null, subtasks: [] };
  return [
    { ...base, id: crypto.randomUUID(), title: 'Renew domain', defaultDuration: 15, category: '', createdAt: iso(day(-20), 540), completed: true, completedAt: iso(day(-6), 620) },
    { ...base, id: crypto.randomUUID(), title: 'Return lens adapter', defaultDuration: 30, category: 'film', createdAt: iso(day(-15), 540), completed: true, completedAt: iso(day(-2), 900) },
    { ...base, id: crypto.randomUUID(), title: 'Old festival list', defaultDuration: 30, category: 'film', createdAt: iso(day(-40), 540), deletedAt: iso(day(-12), 700) },
  ] as LibraryTask[];
}

/** One weekly target and one weekly limit, so goals render with real progress. */
export const sampleGoals = [
  { id: 'sample-film-target', tag: 'film', mode: 'target' as const, metric: 'completed-minutes' as const, period: 'weekly' as const, target: 600, createdAt: 0 },
  { id: 'sample-travel-limit', tag: 'travel', mode: 'limit' as const, metric: 'scheduled-minutes' as const, period: 'weekly' as const, target: 240, createdAt: 0 },
];

/** A few reflection entries for fixed tasks that were moved anyway. */
export function sampleReflection(tasks: Task[]) {
  const daily: Record<string, { count: number; lastAt: number; logs: { kind: 'move'; at: number; reason?: string }[] }> = {};
  const pick = (title: string) => tasks.filter(t => t.title === title && t.date < TODAY && t.date >= day(-9));
  const entries: [string, string[]][] = [['Rough cut', ['low_energy', 'timing_off']], ['Daylight draft', ['avoiding']], ['Climb', ['more_important']]];
  for (const [title, reasons] of entries) {
    for (const task of pick(title).slice(0, 1)) {
      const at = new Date(`${task.date}T09:00:00`).getTime();
      daily[`${task.date}::${task.id}`] = { count: reasons.length, lastAt: at, logs: reasons.map((reason, i) => ({ kind: 'move', at: at + i * 60000, reason })) };
    }
  }
  const reasonFreq: Record<string, number> = {};
  Object.values(daily).forEach(e => e.logs.forEach(l => { if (l.reason) reasonFreq[l.reason] = (reasonFreq[l.reason] ?? 0) + 1; }));
  return { daily, reasonFreq };
}
