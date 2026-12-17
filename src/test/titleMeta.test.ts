import { describe, expect, it } from 'vitest';
import { parseQuickDate, parseTitleMeta, splitTitleMeta } from '@/lib/titleMeta';
import { trailingTagQuery } from '@/components/TagAutocomplete';

const tags = [
  { value: 'coast', label: 'Coast' },
  { value: 'winter-campaign', label: 'Winter Campaign' },
  { value: 'coast/prep', label: 'Coast / Preproduction' },
];
// Wednesday, Dec 16 2026.
const now = new Date(2026, 11, 16, 9, 0);

describe('tags and dates typed at the end of a title', () => {
  it('reads a tag and a date in either order', () => {
    expect(splitTitleMeta('Scout #Coast @tomorrow', tags, now)).toEqual({ title: 'Scout', category: 'coast', dueDate: '2026-12-17' });
    expect(splitTitleMeta('Location scout #Winter Campaign @Friday', tags, now)).toEqual({ title: 'Location scout', category: 'winter-campaign', dueDate: '2026-12-18' });
    expect(splitTitleMeta('Location scout @fri #winter campaign', tags, now)).toEqual({ title: 'Location scout', category: 'winter-campaign', dueDate: '2026-12-18' });
  });

  it('never turns "Coast @tomorrow" into a tag name', () => {
    expect(splitTitleMeta('Scout #Coast @tomorrow', tags, now).category).toBe('coast');
  });

  it('keeps what it cannot read in the title', () => {
    expect(splitTitleMeta('Scout #coats @tomorrow', tags, now)).toEqual({ title: 'Scout #coats', dueDate: '2026-12-17' });
    expect(splitTitleMeta('Email bob @ the studio', tags, now)).toEqual({ title: 'Email bob @ the studio' });
  });

  it('reads weekdays as the next one, never today', () => {
    expect(parseQuickDate('wed', now)).toBe('2026-12-23');
    expect(parseQuickDate('today', now)).toBe('2026-12-16');
    expect(parseQuickDate('fr', now)).toBeNull();
  });
});

describe('plain-English dates, times, durations, and tags', () => {
  it('picks up due date, duration compound phrases, and //tags across the examples', () => {
    expect(parseTitleMeta('Call Dave tomorrow for 15 minutes', tags, { now })).toMatchObject({
      title: 'Call Dave',
      dueDate: '2026-12-17',
      duration: 15,
    });
    expect(parseTitleMeta('Send the rough cut by Friday', tags, { now })).toMatchObject({
      title: 'Send the rough cut',
      dueDate: '2026-12-18',
    });
    expect(parseTitleMeta('Color grade for an hour and a half //coast', tags, { now })).toMatchObject({
      title: 'Color grade',
      duration: 90,
      category: 'coast',
    });
    expect(parseTitleMeta('Review the 45-minute cut', tags, { now })).toEqual({
      title: 'Review the 45-minute cut',
      spans: [],
    });
  });

  it('picks up scheduled start times and plain-English tag references', () => {
    expect(parseTitleMeta('Call Dave tomorrow at 3pm for 15 minutes', tags, { now })).toMatchObject({
      title: 'Call Dave',
      dueDate: '2026-12-17',
      time: '15:00',
      duration: 15,
    });
    expect(parseTitleMeta('Sync with Elena at 10:30 am', tags, { now })).toMatchObject({
      title: 'Sync with Elena',
      time: '10:30',
    });
    expect(parseTitleMeta('Send invoice for Coast', tags, { now })).toMatchObject({
      title: 'Send invoice',
      category: 'coast',
    });
    expect(parseTitleMeta('Room 101 check', tags, { now })).toEqual({
      title: 'Room 101 check',
      spans: [],
    });
    expect(parseTitleMeta('Some work in the barn today from 3 to 5pm', tags, { now })).toMatchObject({
      title: 'Some work in the barn',
      dueDate: '2026-12-16',
      time: '15:00',
      duration: 120,
    });
    expect(parseTitleMeta('Edit from 11 to 1pm', tags, { now })).toMatchObject({
      title: 'Edit',
      time: '11:00',
      duration: 120,
    });
    expect(parseTitleMeta('Read pages 3-5', tags, { now })).toEqual({
      title: 'Read pages 3-5',
      spans: [],
    });
  });

  it('restores original text when a parsed span is ignored without re-matching sub-tokens', () => {
    const first = parseTitleMeta('Send invoice for Coast by Friday for 30m', tags, { now });
    expect(first).toMatchObject({
      title: 'Send invoice',
      category: 'coast',
      dueDate: '2026-12-18',
      duration: 30,
    });
    const ignored = new Set(first.spans.map(s => s.id));
    const afterDiscard = parseTitleMeta('Send invoice for Coast by Friday for 30m', tags, { now, ignored });
    expect(afterDiscard).toEqual({
      title: 'Send invoice for Coast by Friday for 30m',
      spans: [],
    });

    const range = parseTitleMeta('Work in the barn from 3 to 5pm', tags, { now });
    const afterRangeDiscard = parseTitleMeta('Work in the barn from 3 to 5pm', tags, {
      now,
      ignored: new Set([range.spans[0].id]),
    });
    expect(afterRangeDiscard).toEqual({
      title: 'Work in the barn from 3 to 5pm',
      spans: [],
    });
  });
});

describe('multi-word slash tags', () => {
  const multi = [...tags, { value: 'next-week', label: 'Next Week' }];
  it('keeps searching through single spaces, even for a new name', () => {
    expect(trailingTagQuery('Scout //Winter ')).toMatchObject({ query: 'Winter ', title: 'Scout' });
    expect(trailingTagQuery('Scout //New Project Name')).toMatchObject({ query: 'New Project Name', title: 'Scout' });
    expect(trailingTagQuery('Scout //Winter Campaign  ')).toBeNull();
    expect(trailingTagQuery('Scout //Winter Campaign  tomorrow')).toBeNull();
    expect(trailingTagQuery('Scout https://example.com')).toBeNull();
    expect(trailingTagQuery('Scout #Winter Campaign')).toMatchObject({ query: 'Winter Campaign' });
  });
  it('assigns an entire known name and parses metadata after two spaces', () => {
    expect(parseTitleMeta('Scout //Winter Campaign  tomorrow for 15m', multi, { now })).toMatchObject({
      title: 'Scout', category: 'winter-campaign', dueDate: '2026-12-17', duration: 15,
    });
    expect(parseTitleMeta('Scout //Next Week', multi, { now })).toMatchObject({ title: 'Scout', category: 'next-week' });
    expect(parseTitleMeta('Scout //Next Week', multi, { now }).dueDate).toBeUndefined();
    expect(parseTitleMeta('Scout //Coast @tomorrow', multi, { now })).toMatchObject({ title: 'Scout', category: 'coast', dueDate: '2026-12-17' });
    expect(splitTitleMeta('Scout //Winter Campaign  @tomorrow', multi, now)).toEqual({ title: 'Scout', category: 'winter-campaign', dueDate: '2026-12-17' });
  });
  it('does not infer a partial tag or consume date words inside an unknown name', () => {
    expect(parseTitleMeta('Scout //Coast Project Tomorrow', multi, { now })).toEqual({ title: 'Scout //Coast Project Tomorrow', spans: [] });
    expect(parseTitleMeta('Scout //Unknown Tomorrow  for 15m', multi, { now })).toMatchObject({ title: 'Scout //Unknown Tomorrow', duration: 15 });
  });
});
