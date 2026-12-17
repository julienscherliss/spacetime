import type { ProjectSettings, WorkTask } from '@/lib/billing';

/*
 * The billing reference project, shared by unit tests, the browser preview
 * and PDF checks so all three show the same numbers. Entirely fictional.
 *
 * Alder Films · Coast (USD)
 *   Cinematography    2 days    $750   $1,500   fixed charge on "Coast"
 *   Preproduction     4 hours    $75     $300   hourly, "Coast / Prep"
 *   Equipment rental  1 rental   $450     $450   fixed charge on "Coast"
 *   Color grade       1 day      $500     $500   fixed charge on "Coast"
 *   Total                               $2,750
 *
 * The two shoot days hold five tasks (16 hours) tagged "Coast / Shoot", which
 * has no settings of its own: that time belongs to Coast's fixed fee and
 * never becomes an hourly charge. Field Studio · Mix is a second client.
 */

export const BILLING_TODAY = '2026-12-15';
export const BILLING_TIMEZONE = 'America/Los_Angeles';

export const ALDER_ID = 'client-alder-films';
export const FIELD_ID = 'client-field-studio';

export const billingClients = [
  { id: ALDER_ID, name: 'Alder Films', email: 'accounts@alder.example', address: '12 Harbor Road\nPort Alder, WA 98000', notes: '' },
  { id: FIELD_ID, name: 'Field Studio', email: 'hello@fieldstudio.example', address: '', notes: '' },
];

const base = { billable: true, parentOnly: false, hourlyRate: 0, flatRate: 0, flatItems: [], currency: 'USD' };

export const billingSettings: ProjectSettings[] = [
  {
    ...base, id: 'settings-coast', tagValue: 'coast', rateType: 'flat', clientId: ALDER_ID, clientName: 'Alder Films',
    flatItems: [
      { id: 'charge-coast-cinematography', description: 'Cinematography', unit: 'day', quantity: 2, amount: 750 },
      { id: 'charge-coast-equipment', description: 'Equipment rental', unit: 'rental', quantity: 1, amount: 450 },
      { id: 'charge-coast-color', description: 'Color grade', unit: 'day', quantity: 1, amount: 500 },
    ],
    flatRate: 2450,
  },
  { ...base, id: 'settings-coast-prep', tagValue: 'coast/prep', rateType: 'hourly', hourlyRate: 75, clientId: ALDER_ID, clientName: 'Alder Films' },
  { ...base, id: 'settings-mix', tagValue: 'mix', rateType: 'hourly', hourlyRate: 100, clientId: FIELD_ID, clientName: 'Field Studio' },
];

export const billingCategories = [
  { value: 'coast', label: 'Coast' },
  { value: 'coast/prep', label: 'Coast / Preproduction' },
  { value: 'coast/shoot', label: 'Coast / Shoot' },
  { value: 'mix', label: 'Mix' },
];

const task = (id: string, date: string, time: string, duration: number, category: string, title: string): WorkTask & {
  title: string; time: string; type: 'one-time'; priority: 0; originalPriority: 0; createdAt: string; moveCount: 0;
  archivedAt: string; archiveReason: 'completed';
} => ({
  id, title, date, time, duration, category, completed: true, type: 'one-time', priority: 0, originalPriority: 0,
  createdAt: `${date}T08:00:00`, moveCount: 0, archivedAt: `${date}T${time}:00`, archiveReason: 'completed',
});

export const billingTasks = [
  task('coast-prep-1', '2026-12-01', '10:00', 60, 'coast/prep', 'Location scout'),
  task('coast-prep-2', '2026-12-02', '10:00', 60, 'coast/prep', 'Shot list'),
  task('coast-prep-3', '2026-12-03', '14:00', 60, 'coast/prep', 'Crew call'),
  task('coast-prep-4', '2026-12-04', '09:00', 60, 'coast/prep', 'Gear check'),
  task('coast-shoot-1a', '2026-12-07', '07:00', 240, 'coast/shoot', 'Harbor exteriors'),
  task('coast-shoot-1b', '2026-12-07', '12:00', 180, 'coast/shoot', 'Boat interiors'),
  task('coast-shoot-1c', '2026-12-07', '16:00', 60, 'coast/shoot', 'Sunset plates'),
  task('coast-shoot-2a', '2026-12-08', '07:00', 300, 'coast/shoot', 'Cliff walk'),
  task('coast-shoot-2b', '2026-12-08', '13:00', 180, 'coast/shoot', 'Pickups'),
  task('coast-grade', '2026-12-10', '09:00', 360, 'coast', 'Color grade'),
  task('mix-1', '2026-12-09', '10:00', 180, 'mix', 'Dialogue mix'),
  task('mix-2', '2026-12-11', '10:00', 120, 'mix', 'Music balance'),
];

/** Expected totals, in cents. */
export const REFERENCE_TOTAL = 275_000;
export const FIELD_TOTAL = 50_000;
