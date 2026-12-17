/*
 * Tags seen as projects. In Billing a tag is a project with one of four
 * arrangements; the tag settings underneath stay as they are:
 *
 *   Fixed fee            settings: billable, flat, with charges
 *   Hourly               settings: billable, hourly, with a rate
 *   Included in project  no settings: time counts toward the nearest project
 *   Non-billable         settings: not billable (blocks inheritance)
 *
 * Older "parent-only" tags group projects without billing themselves.
 */
import { attribute, type ProjectSettings } from './work';
import { flatTotalMinor } from './projects';
import { isSupportedCurrency, toMinor } from './money';

export type Arrangement = 'fixed' | 'hourly' | 'included' | 'none' | 'group';

export const ARRANGEMENT_LABELS: Record<Exclude<Arrangement, 'group'>, string> = {
  fixed: 'Fixed fee', hourly: 'Hourly', included: 'Included in project', none: 'Non-billable',
};

export function arrangementOf(tag: string, settings: ProjectSettings[]): { kind: Arrangement; owner?: ProjectSettings; own?: ProjectSettings } {
  const own = settings.find(s => s.tagValue === tag);
  if (own) {
    if (own.billable) return { kind: own.rateType === 'flat' ? 'fixed' : 'hourly', owner: own, own };
    return { kind: own.parentOnly ? 'group' : 'none', own };
  }
  const a = attribute(tag, new Map(settings.map(s => [s.tagValue, s])));
  return a.kind === 'project' ? { kind: 'included', owner: a.project } : { kind: 'none' };
}

/** Projects for one client: billable tags whose nearest billable ancestor (if any) belongs to another client. */
export function clientProjects(settings: ProjectSettings[], matches: (s: ProjectSettings) => boolean) {
  const byTag = new Map(settings.map(s => [s.tagValue, s]));
  return settings.filter(s => s.billable && matches(s)).filter(s => {
    const parts = s.tagValue.split('/');
    for (let i = parts.length - 1; i >= 1; i--) {
      const up = byTag.get(parts.slice(0, i).join('/'));
      if (up?.billable && matches(up)) return false; // shown beneath its parent project
    }
    return true;
  }).sort((a, b) => a.tagValue.localeCompare(b.tagValue));
}

/** "$2,450 flat", "$75/h", "Included", "Non-billable". */
export function arrangementSummary(kind: Arrangement, s: ProjectSettings | undefined, format: (minor: number, currency: string) => string) {
  if (kind === 'fixed' && s) return isSupportedCurrency(s.currency) ? `${format(flatTotalMinor(s), s.currency)} flat` : 'Fixed fee';
  if (kind === 'hourly' && s) return s.hourlyRate > 0 && isSupportedCurrency(s.currency) ? `${format(toMinor(s.hourlyRate, s.currency), s.currency)}/h` : 'No rate yet';
  if (kind === 'included') return 'Included';
  if (kind === 'group') return 'Groups projects';
  return 'Non-billable';
}

/**
 * A project's price in one line, now that fixed charges and hourly time can
 * sit together: "$2,450 fixed", "$75/h", "$2,450 + $75/h", "No price yet".
 */
export function priceSummary(s: ProjectSettings, format: (minor: number, currency: string) => string) {
  if (!isSupportedCurrency(s.currency)) return s.rateType === 'flat' ? 'Fixed fee' : 'Hourly';
  const fixed = flatTotalMinor(s);
  const rate = s.rateType === 'hourly' ? toMinor(s.hourlyRate, s.currency) : 0;
  const parts = [fixed > 0 ? format(fixed, s.currency) : '', rate > 0 ? `${format(rate, s.currency)}/h` : ''].filter(Boolean);
  if (parts.length === 0) return s.rateType === 'hourly' ? 'No rate yet' : 'No price yet';
  return parts.length === 1 && fixed > 0 ? `${parts[0]} fixed` : parts.join(' + ');
}
