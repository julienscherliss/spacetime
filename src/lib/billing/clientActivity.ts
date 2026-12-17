import { format, parseISO, subMonths } from 'date-fns';

interface ActivityInvoice { status: string; issuedAt: string }
interface ActivityProject { createdAt?: string; updatedAt?: string }

/** Presentation only: six calendar months without an issued invoice or a new
 * project. A project edit also counts as activity (e.g. assigning an existing
 * project to this client). Never hide a client based on incomplete history. */
export function isInactiveClient(
  today: string, historyLoaded: boolean, createdAt: string | undefined,
  invoices: ActivityInvoice[], projects: ActivityProject[],
): boolean {
  if (!historyLoaded) return false;
  const dates = [
    createdAt,
    ...invoices.filter(i => i.status !== 'draft' && i.status !== 'void').map(i => i.issuedAt),
    ...projects.flatMap(p => [p.createdAt, p.updatedAt]),
  ].flatMap(d => d && /^\d{4}-\d{2}-\d{2}/.test(d) ? [d.slice(0, 10)] : []);
  const last = dates.sort().at(-1);
  return !!last && last < format(subMonths(parseISO(today), 6), 'yyyy-MM-dd');
}
