import { beforeEach, expect, it, vi } from 'vitest';
import { useTaskStore, type Task } from '@/store/taskStore';
import { useLibraryStore } from '@/store/libraryStore';
import { currentAccountEpoch } from '@/lib/accountEpoch';
import { collectTitleReview, applyTitleReview } from '@/lib/titleReview';
vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }));
const today = '2026-12-17';
const title = 'Finish setting up website: google profile address';
const task = (id: string, extra: Partial<Task> = {}): Task => ({
  id, title, date: today, type: 'one-time', priority: 0, originalPriority: 0,
  createdAt: '', moveCount: 0, completed: false, ...extra
});
beforeEach(() => {
  useTaskStore.setState({ tasks: [], editingTaskId: null });
  useLibraryStore.setState({ items: [], editingItemId: null });
});
it('includes open scheduled work, Limbo, and the Library, never old, recurring, synced, linked or completed items', () => {
  useTaskStore.setState({ tasks: [task('today'), task('later', { date: '2026-12-18' }),
    task('limbo', { date: '2026-12-01', inWaitingRoom: true }), task('past', { date: '2026-12-01' }),
    task('completed', { completed: true }), task('archived', { archivedAt: today }),
    task('calendar', { sourceCalendarEventId: 'calendar-id' }), task('recurring', { type: 'recurring' }),
    task('linked', { seriesId: 'series' })] });
  const lib = useLibraryStore.getState().addFromSchedule({ title, note: 'notes' });
  expect(collectTitleReview(today).map(row => row.item.id)).toEqual(['today', 'later', 'limbo', lib]);
});
it('preserves full text and changes only title/details, rejecting stale edits and account changes', () => {
  useTaskStore.setState({ tasks: [task('today', { description: 'Existing notes', duration: 30 }), task('stale')] });
  const [first, stale] = collectTitleReview(today);
  const epoch = currentAccountEpoch();
  expect(applyTitleReview(first, 'Set up website', epoch, today)).toBe(true);
  expect(useTaskStore.getState().tasks[0]).toMatchObject({ title: 'Set up website', description: 'Existing notes\n\n' + title, date: today, duration: 30 });
  useTaskStore.getState().updateTask('stale', { description: 'Edited' });
  expect(applyTitleReview(stale, 'Set up website', epoch, today)).toBe(false);
  expect(applyTitleReview(stale, 'Set up website', epoch + 1, today)).toBe(false);
});

it('allows a synced copy with identical title and note to be shortened', () => {
  const id = useLibraryStore.getState().addFromSchedule({ title, note: 'Original note' });
  const [entry] = collectTitleReview(today);
  useLibraryStore.setState({ items: useLibraryStore.getState().items.map(item => ({ ...item })) });
  expect(applyTitleReview(entry, 'Set up website', currentAccountEpoch(), today)).toBe(true);
  expect(useLibraryStore.getState().items.find(item => item.id === id)).toMatchObject({ title: 'Set up website', note: 'Original note\n\n' + title });
});
