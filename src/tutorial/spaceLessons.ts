import { addDays, differenceInCalendarDays } from 'date-fns';
import { formatLocalDate, parseLocalDate } from '@/lib/dateOnly';
import type { LibraryTask } from '@/store/libraryStore';

// Day one is the first local calendar day in Space. Reveal dates and
// suggested practice dates are independent, just like Hide until and Due.
const lessons = [
  {
    id: 'lesson:resize', day: 1, reveal: 1, title: 'Stretch a task',
    completionHint: true,
    note: 'Hold this task, then pick a time in Day. Pull its right edge down to finish later or up to start earlier.',
  },
  {
    id: 'lesson:focus', day: 3, reveal: 1, title: 'Try a Focus session',
    completionHint: true,
    note: 'Open Focus while a task is underway. If you need a little longer, use +15m. If you need a break, choose Continue later.',
  },
  {
    id: 'lesson:steps', day: 7, reveal: 5, title: 'Break a task into steps',
    note: 'Open a task of your own in Space and choose Add subtask. For a photo walk, try “Charge the camera” and “Pick a route”. Check each one off as you go.',
  },
  {
    id: 'lesson:tags', day: 14, reveal: 11, title: 'Give a project a tag',
    note: 'Type //Film or #Film after a task title to pick or create the Film tag. Open a second task and choose Tag to add the same tag. Filter Space by Film to see both.',
  },
  {
    id: 'lesson:repeat', day: 21, reveal: 18, title: 'Make a weekly ritual',
    note: 'Put something you want to keep doing on your calendar, like a Friday walk. Open the task, find No repeat in its settings and choose Weekly. Look ahead one week to see it again.',
  },
  {
    id: 'lesson:review', day: 28, reveal: 25, title: 'Look back at your month',
    note: 'Open Insights from the More menu and choose Month. Under By tag, find the project you spent the most time on. What would you like to make more time for next month?',
  },
];

export interface LessonProgress {
  start: string;
  enabled: boolean;
  revealed: string[];
  finished: string[];
}

export function isLesson(id: string) {
  return lessons.some(lesson => lesson.id === id);
}

export function startLessons(start = formatLocalDate(new Date())): LessonProgress {
  return { start, enabled: true, revealed: [], finished: [] };
}

// Stop offering a lesson four calendar days after its suggested date.
// This only retires virtual rows, never a calendar task the user placed.
function remainingLessons(progress: LessonProgress) {
  const day = 1 + differenceInCalendarDays(new Date(), parseLocalDate(progress.start));
  return lessons.filter(l => day < l.day + 4 && !progress.finished.includes(l.id));
}

export function finishedLessons(progress: LessonProgress | null) {
  return !!progress && remainingLessons(progress).length === 0;
}

export function readLessons(value: unknown): LessonProgress | null {
  if (!value || typeof value !== 'object') return null;
  const p = value as Partial<LessonProgress>;
  if (typeof p.start !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(p.start) ||
      formatLocalDate(parseLocalDate(p.start)) !== p.start || typeof p.enabled !== 'boolean' ||
      !Array.isArray(p.revealed) || !Array.isArray(p.finished)) return null;
  return { start: p.start, enabled: p.enabled, revealed: p.revealed.filter(isLesson), finished: p.finished.filter(isLesson) };
}

// Project rows at read time. No seeded records enter account sync, task
// history, billing or notification scheduling just by opening the app.
export function spaceLessons(progress: LessonProgress | null): LibraryTask[] {
  if (!progress?.enabled) return [];
  const start = parseLocalDate(progress.start);
  const dateFor = (day: number) => formatLocalDate(addDays(start, day - 1));
  const gesture = globalThis.matchMedia?.('(pointer: coarse)').matches ? 'Double-tap' : 'Double-click';
  return remainingLessons(progress).map(l => ({
    id: l.id, title: l.title, category: '', defaultDuration: 15,
    note: l.completionHint ? `${l.note}\n\n${gesture} the task in Space or Day to complete it.` : l.note,
    dueDate: dateFor(l.day), createdAt: start.toISOString(), subtasks: [],
    hiddenUntil: l.reveal > 1 && !progress.revealed.includes(l.id) ? dateFor(l.reveal) : undefined,
    isImportant: false, isUrgent: false,
  }));
}

// A placed lesson receives a calendar ID. Keep it out of research even after sync.
export function isLessonCopy(title:string, details?:string) {
  return lessons.some(lesson => lesson.title === title || details?.startsWith(lesson.note));
}
