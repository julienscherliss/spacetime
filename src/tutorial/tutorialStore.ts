import { milestone } from '@/beta/events';
import { createContext } from 'react';
import { create } from 'zustand';
import { finishedLessons, isLesson, readLessons, startLessons, type LessonProgress } from './spaceLessons';

interface Account { id: string; createdAt: string; preview?: boolean }
export const TutorialAccountContext = createContext<Account | null>(null);

export const WELCOME = 'practice:welcome';
export const MOVE = 'practice:move';
export const practiceTitles = { [WELCOME]: 'Welcome to Spacetime', [MOVE]: 'Move me' };
export const isPractice = (id?: string | null): id is keyof typeof practiceTitles =>
  id === WELCOME || id === MOVE;

export interface Progress {
  step: number;
  dismissed: boolean;
  completions: string[];
  recordPractice: boolean;
  // Only the prompt state follows the walkthrough. Visible hours stay on the device.
  hoursPending?: boolean;
  lessons: LessonProgress | null;
}

// Session-only link between a Space lesson and the calendar row created
// by its drop. No tutorial metadata goes into a synced task.
export interface LessonPlacement {
  id: string;
  taskId: string;
  duration: number;
  accountKey: string | null;
  start: string;
  replay: number;
  guided: boolean;
}

interface TutorialState extends Progress {
  key: string | null;
  replay: number;
  active: boolean;
  movedTo: string | null;
  placement: LessonPlacement | null;
  justFinished: boolean;
  // Only a local end to the first walkthrough can offer videos. Never sync or restore this flag.
  seriesPending: boolean;
  applyPlacement: (placement: LessonPlacement, placed: boolean) => void;
  initialize: (account: Account | null, empty: boolean) => void;
  reset: () => void;
  dismiss: () => void;
  finishHours: () => void;
  skipPractice: () => void;
  completePractice: (id: keyof typeof practiceTitles) => void;
  move: (id: string, from: string | null | undefined, to: string) => void;
  finishMove: () => void;
  scheduledFromSpace: (tomorrow: boolean) => void;
  plannedTomorrow: () => void;
  toggleLessons: () => void;
  revealLesson: (id: string) => void;
  finishLesson: (id: string) => void;
}

export function parseProgress(value: unknown): Progress | null {
    const p = value as Partial<Progress> | null;
    if (p && typeof p.step === 'number' && Number.isInteger(p.step) && p.step >= 0 && p.step <= 4 &&
        typeof p.dismissed === 'boolean' && typeof p.recordPractice === 'boolean' &&
        Array.isArray(p.completions) && p.completions.length <= 2 &&
        p.completions.every((v: unknown) => typeof v === 'string' && Number.isFinite(Date.parse(v)))) {
      return { step: p.step, dismissed: p.dismissed, completions: p.completions, recordPractice: p.recordPractice, lessons: readLessons(p.lessons),
        hoursPending: p.hoursPending === true && p.step === 0 && !p.dismissed && p.recordPractice ? true : undefined };
    }
  return null;
}

function readProgress(key: string): Progress | null {
  try { return parseProgress(JSON.parse(localStorage.getItem(key) || 'null')); }
  catch { /* Storage can be unavailable. */ }
  return null;
}

const initial = { key: null, replay: 0, active: false, step: 0, dismissed: true, completions: [],
  movedTo: null, hoursPending: undefined, recordPractice: false, lessons: null, placement: null, justFinished: false, seriesPending: false };

export const useTutorialStore = create<TutorialState>((set, get) => {
  function save(update: Partial<Progress>) {
    const { key, step, dismissed, completions, recordPractice, lessons } = get();
    const next = { step, dismissed, completions, recordPractice, lessons, hoursPending: get().hoursPending, ...update };
    if (next.step !== 0 || next.dismissed || !next.recordPractice) next.hoursPending = undefined;
    if (key) {
      try {
        const value = JSON.stringify(next);
        if (localStorage.getItem(key) !== value) {
          localStorage.setItem(key, value);
          window.dispatchEvent(new CustomEvent('continuity:edited', { detail: key }));
        }
      } catch { /* Session only. */ }
    }
    const endedFirstGuide = get().active && recordPractice && (update.step === 4 || update.dismissed === true);
    set({ ...next, seriesPending: endedFirstGuide || get().seriesPending, active: !next.dismissed && next.step < 4,
      justFinished: update.step === undefined ? get().justFinished : get().active && next.step === 4,
      movedTo: update.step !== undefined || next.dismissed ? null : get().movedTo });
  }
  function advance(expected: number, next = expected + 1) {
    const { active, step, completions, recordPractice } = get();
    if (!active || step !== expected) return;
    milestone(next === 4 ? 'guide_done' : 'practice');
    save({ step: next, completions: recordPractice && step < 2
      ? [...completions, new Date().toISOString()] : completions });
  }
  return {
    ...initial,
    initialize(account, empty) {
      set(initial);
      if (!account) return;
      const key = account.preview ? null : 'spacetime:hunt:v1:' + account.id;
      const progress = key && readProgress(key);
      const age = Date.now() - Date.parse(account.createdAt);
      const fresh = empty && age >= 0 && age < 24 * 60 * 60 * 1000;
      set({ key });
      if (progress) save(progress);
      else if (fresh) save({ dismissed: false, recordPractice: true, hoursPending: true, lessons: startLessons() });
    },
    reset() {
      set({ replay: get().replay + 1, placement: null, seriesPending: false });
      save({ step: 0, dismissed: false, recordPractice: false });
    },
    finishHours: () => save({ hoursPending: undefined }),
    skipPractice: () => { milestone('guide_skip'); save({ step: 2 }); },
    dismiss: () => { milestone('guide_skip'); save({ dismissed: true }); },
    toggleLessons() {
      const { lessons } = get();
      set({ placement: null });
      save({ lessons: lessons && !finishedLessons(lessons) ? { ...lessons, enabled: !lessons.enabled } : startLessons() });
    },
    applyPlacement(placement, placed) {
      const { lessons, key, replay, active, step } = get();
      if (!lessons || key !== placement.accountKey || lessons.start !== placement.start) return;
      const finished = lessons.finished.filter(id => id !== placement.id);
      if (placed) finished.push(placement.id);
      const guided = placement.guided && active && replay === placement.replay;
      // Only rewind the pending tomorrow prompt. Never restart a skipped
      // or completed walkthrough, or overwrite unrelated lesson progress.
      save({
        lessons: { ...lessons, finished },
        ...(guided && !placed && step === 3 ? { step: 2 } : {}),
        ...(guided && placed && step === 2 ? { step: 3 } : {}),
      });
      if (placed && lessons.enabled && replay === placement.replay) set({ placement });
      else if (get().placement?.taskId === placement.taskId) set({ placement: null });
    },
    revealLesson(id) {
      const { lessons } = get();
      if (lessons?.enabled && isLesson(id) && !lessons.revealed.includes(id)) {
        save({ lessons: { ...lessons, revealed: [...lessons.revealed, id] } });
      }
    },
    finishLesson(id) {
      const { lessons } = get();
      if (lessons?.enabled && isLesson(id) && !lessons.finished.includes(id)) {
        save({ lessons: { ...lessons, finished: [...lessons.finished, id] } });
      }
    },
    completePractice: id => advance(id === WELCOME ? 0 : 1),
    move(id, from, to) {
      const { active, step, movedTo } = get();
      if (active && step === 1 && !movedTo && id === MOVE && from && to !== from) set({ movedTo: to });
    },
    finishMove: () => { if (get().movedTo) advance(1); },
    scheduledFromSpace: tomorrow => advance(2, tomorrow ? 4 : 3),
    plannedTomorrow: () => advance(3),
  };
});
