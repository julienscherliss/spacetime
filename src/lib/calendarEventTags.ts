/** Local calendar tags, including a default for a recurring series and per-event overrides.
 * The keys stay in the existing account-owned eventCategories map so the device
 * cache format does not change. Nothing is written to the external calendar. */
interface EventIdentity {
  id: string;
  calendarId: string;
  recurringEventId?: string | null;
}

export function recurringSeriesKey(event: EventIdentity): string | null {
  // An older calendar endpoint omitted recurringEventId. Expanded Google IDs
  // with an occurrence-date suffix can still be recognized during the rollout.
  // Explicit null from the new endpoint takes precedence over this fallback.
  const id = event.recurringEventId === undefined
    ? event.id.match(/^([a-v0-9]+)_(\d{8}(?:T\d{6}Z)?)$/i)?.[1]
    : event.recurringEventId;
  return id ? `@series:${JSON.stringify([event.calendarId, id])}` : null;
}

const instanceKey = (series: string, eventId: string) => `${series}:instance:${eventId}`;

export function calendarEventCategory(event: EventIdentity, categories: Record<string, string>): string {
  const series = recurringSeriesKey(event);
  if (series) {
    return categories[instanceKey(series, event.id)] ?? categories[series] ?? categories[event.id] ?? '';
  }
  return categories[event.id] ?? '';
}

export function changeCalendarEventCategory(
  categories: Record<string, string>, event: EventIdentity, category: string, scope: 'instance' | 'series',
): Record<string, string> {
  const next = { ...categories };
  const series = recurringSeriesKey(event);
  if (!series) {
    next[event.id] = category;
  } else if (scope === 'series') {
    // Applying to all replaces previous individual choices as well as the
    // inherited category for instances outside the currently fetched dates.
    for (const key of Object.keys(next)) {
      if (key.startsWith(`${series}:instance:`)) delete next[key];
    }
    next[series] = category;
  } else {
    // Empty is an explicit local override, not "inherit".
    next[instanceKey(series, event.id)] = category;
  }
  return next;
}
