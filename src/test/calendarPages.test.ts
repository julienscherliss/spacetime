import { expect, it, vi } from 'vitest';
import { calendarPages } from '../../supabase/functions/_shared/calendarPages';
import { calendarBounds, formatEventDateTime } from '../../supabase/functions/_shared/calendarTime';

it('reads beyond the first 250 events before marking a date range complete', async () => {
  const items = Array.from({ length: 250 }, (_, id) => id);
  const read = vi.fn(async (token?: string) => Response.json(token ? { items: [250] } : { items, nextPageToken: 'next' }));
  expect(await calendarPages(read)).toEqual([...items, 250]);
  expect(read).toHaveBeenLastCalledWith('next');
});

it('does not pass off a truncated or failed page as a complete calendar', async () => {
  const first = { items: [1], nextPageToken: 'next' };
  await expect(calendarPages(async token => token ? new Response(null, { status: 503 }) : Response.json(first))).rejects.toThrow();
  await expect(calendarPages(async () => Response.json(first))).rejects.toThrow();
  await expect(calendarPages(async () => Response.json({}))).rejects.toThrow();
});

it.each([['2026-03-08', 23], ['2026-11-01', 25]] as const)('uses local midnight across %s', (date, hours) => {
  const zone = 'America/Los_Angeles';
  const { timeMin, timeMax } = calendarBounds(date, date, zone);
  expect(Date.parse(timeMax) - Date.parse(timeMin)).toBe(hours * 3600000);
  expect(formatEventDateTime(timeMin, zone)).toEqual({ date, time: '00:00' });
  expect(formatEventDateTime(timeMax, zone).time).toBe('00:00');
});
