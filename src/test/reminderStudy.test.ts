import { expect, it } from 'vitest';
import { reminderTimes, when } from '@/sample/reminderTiming';

it('uses the tag default unless the task specifies its own times or explicitly opts out', () => {
  const defaults = { meetings: [5] };
  const task = { category: 'meetings', reminders: [] };
  expect(reminderTimes(task, defaults)).toEqual([5]);
  expect(reminderTimes({ ...task, reminders: [15, 0] }, defaults)).toEqual([15, 0]);
  expect(reminderTimes({ ...task, remindersMuted: true }, defaults)).toEqual([]);
  expect(reminderTimes({ category: 'film' }, defaults)).toEqual([]);
});

it('previews start-relative times across noon and midnight', () => {
  expect(when('11:00', 0)).toBe('11:00 AM');
  expect(when('13:00', 5)).toBe('12:55 PM');
  expect(when('12:00', 15)).toBe('11:45 AM');
  expect(when('00:05', 15)).toBe('Prev day · 11:50 PM');
  expect(when('00:00', 1440)).toBe('Prev day · 12:00 AM');
});
