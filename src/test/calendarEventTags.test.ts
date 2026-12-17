import { describe, expect, it } from 'vitest';
import { calendarEventCategory, changeCalendarEventCategory, recurringSeriesKey } from '@/lib/calendarEventTags';

const occurrence = (id: string, calendarId = 'cal') => ({ id, calendarId, recurringEventId: 'same-series' });
const first = occurrence('one');
const future = occurrence('future');

describe('calendar series tagging', () => {
  it('applies to an occurrence fetched later, but not another calendar or another series', () => {
    const tags = changeCalendarEventCategory({}, first, 'studio', 'series');
    expect(calendarEventCategory(future, tags)).toBe('studio');
    expect(calendarEventCategory(occurrence('one', 'other'), tags)).toBe('');
    expect(calendarEventCategory({ ...future, recurringEventId: 'different' }, tags)).toBe('');
  });

  it('lets a single event override or remove its inherited tag, then resets overrides on apply-all', () => {
    let tags = changeCalendarEventCategory({ future: 'legacy' }, first, 'studio', 'series');
    expect(calendarEventCategory(future, tags)).toBe('studio');
    tags = changeCalendarEventCategory(tags, future, '', 'instance');
    expect(calendarEventCategory(future, tags)).toBe('');
    expect(calendarEventCategory(first, tags)).toBe('studio');
    tags = changeCalendarEventCategory(tags, first, 'film', 'series');
    expect(calendarEventCategory(future, tags)).toBe('film');
    tags = changeCalendarEventCategory(tags, future, '', 'series');
    expect(calendarEventCategory(first, tags)).toBe('');
    expect(calendarEventCategory(future, tags)).toBe('');
    expect(tags.future).toBe('legacy'); // preserves the original legacy cache entry
  });

  it('keeps legacy instance tags readable and supports the older endpoint on recurring IDs', () => {
    const old = { id: 'abc123_20261217T170000Z', calendarId: 'cal' };
    const later = { ...old, id: 'abc123_20261224T170000Z' };
    const explicit = { ...later, recurringEventId: 'abc123' };
    expect(calendarEventCategory(old, { [old.id]: 'work' })).toBe('work');
    const tags = changeCalendarEventCategory({}, old, 'work', 'series');
    expect(calendarEventCategory(later, tags)).toBe('work');
    expect(calendarEventCategory(explicit, tags)).toBe('work');
    expect(recurringSeriesKey({ ...old, recurringEventId: null })).toBeNull();
    expect(recurringSeriesKey({ ...old, id: 'ordinary_event' })).toBeNull();
  });
});
