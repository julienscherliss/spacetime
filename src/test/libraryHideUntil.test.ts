import { beforeEach, describe, expect, it } from 'vitest';
import { isHiddenFromLibrary, normalizeHiddenUntil, useLibraryStore } from '@/store/libraryStore';
import { parseTitleMeta } from '@/lib/titleMeta';
import { formatLocalDate } from '@/lib/dateOnly';
import { hideUntilOptions } from '@/components/HideUntilPicker';

// Wednesday, Dec 16 2026.
const now = new Date(2026, 11, 16, 9, 0);
const day = (offset: number) => { const d = new Date(); d.setDate(d.getDate() + offset); return formatLocalDate(d); };

describe('Hide until: when a Library task comes back', () => {
  it('is hidden until its day arrives, then visible again with no action', () => {
    expect(isHiddenFromLibrary({ hiddenUntil: '2026-12-17' }, now)).toBe(true);
    expect(isHiddenFromLibrary({ hiddenUntil: '2026-12-16' }, now)).toBe(false);
    expect(isHiddenFromLibrary({ hiddenUntil: '2026-12-01' }, now)).toBe(false);
    expect(isHiddenFromLibrary({}, now)).toBe(false);
  });

  it('is never later than the due date, and is dropped once the day has come', () => {
    // A birthday gift due Jan 25 can be hidden until Jan 10...
    expect(normalizeHiddenUntil('2027-01-10', '2027-01-25', now)).toBe('2027-01-10');
    // ...but not past Jan 25.
    expect(normalizeHiddenUntil('2027-02-01', '2027-01-25', now)).toBe('2027-01-25');
    expect(normalizeHiddenUntil('2026-12-16', null, now)).toBeUndefined();
    expect(normalizeHiddenUntil('2026-12-20', '2026-12-16', now)).toBeUndefined(); // due today: can't hide
    expect(normalizeHiddenUntil('not a day', null, now)).toBeUndefined();
  });

  it('offers tomorrow, next week (Monday) and next month', () => {
    expect(hideUntilOptions(now).map(o => `${o.label}:${o.day}`)).toEqual(['Tomorrow:2026-12-17', 'Next week:2026-12-21', 'Next month:2027-01-16']);
  });
});

describe('the Library with hidden tasks', () => {
  beforeEach(() => {
    useLibraryStore.setState({ items: [], filters: { category: 'all', urgency: 'all', hasDueDate: null }, sortMode: 'recent' });
  });
  const add = (title: string, extra: Record<string, unknown> = {}) => useLibraryStore.getState().addFromSchedule({ title, ...extra });

  it('leaves hidden tasks out of the Library and its previews, and lists them soonest first', () => {
    const gift = add('Gift for Ari', { dueDate: day(40) });
    const lumber = add('Order lumber');
    add('Call Grant');
    const s = useLibraryStore.getState();
    s.setHiddenUntil(gift, day(20));
    s.setHiddenUntil(lumber, day(3));
    expect(useLibraryStore.getState().getFilteredItems().map(i => i.title)).toEqual(['Call Grant']);
    expect(useLibraryStore.getState().getHiddenItems().map(i => i.title)).toEqual(['Order lumber', 'Gift for Ari']);
  });

  it('shows a task now, and pulls Hide until back when the due date moves earlier', () => {
    const id = add('Gift for Ari', { dueDate: day(40) });
    useLibraryStore.getState().setHiddenUntil(id, day(20));
    useLibraryStore.getState().updateItem(id, { dueDate: day(10) });
    expect(useLibraryStore.getState().items[0].hiddenUntil).toBe(day(10));
    useLibraryStore.getState().setHiddenUntil(id, null);
    expect(useLibraryStore.getState().items[0]).not.toHaveProperty('hiddenUntil');
    expect(useLibraryStore.getState().getFilteredItems()).toHaveLength(1);
  });

  it('keeps Hide until, due date and scheduling independent', () => {
    const id = add('Gift for Ari', { dueDate: day(40), hiddenUntil: day(20) });
    const item = useLibraryStore.getState().items.find(i => i.id === id)!;
    expect(item).toMatchObject({ dueDate: day(40), hiddenUntil: day(20) });
    useLibraryStore.getState().updateItem(id, { title: 'Gift for Ari (book)' });
    expect(useLibraryStore.getState().items[0].hiddenUntil).toBe(day(20));
  });
});

describe('"hide until" typed in a Library title', () => {
  it('reads Hide until without making it a due date', () => {
    const parsed = parseTitleMeta('Order lumber hide until Friday', [], { now, allowHide: true });
    expect(parsed).toMatchObject({ title: 'Order lumber', hiddenUntil: '2026-12-18' });
    expect(parsed.dueDate).toBeUndefined();
    expect(parsed.spans.map(s => s.label)).toEqual(['Hidden until Friday']);
  });

  it('reads both: due Jan 25, hidden until Jan 10', () => {
    const parsed = parseTitleMeta('Gift for Ari due Jan 25 hide until Jan 10', [], { now, allowHide: true });
    expect(parsed).toMatchObject({ title: 'Gift for Ari', dueDate: '2027-01-25', hiddenUntil: '2027-01-10' });
  });

  it('is off unless asked for, and a dismissed phrase stays plain text', () => {
    expect(parseTitleMeta('Order lumber hide until Friday', [], { now }).hiddenUntil).toBeUndefined();
    const first = parseTitleMeta('Order lumber hide until Friday', [], { now, allowHide: true });
    const kept = parseTitleMeta('Order lumber hide until Friday', [], { now, allowHide: true, ignored: new Set([first.spans[0].id]) });
    expect(kept).toMatchObject({ title: 'Order lumber hide until Friday', spans: [] });
  });
});
