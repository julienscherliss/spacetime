import type { CSSProperties } from 'react';
import type { Invoice, InvoiceItem } from '@/store/billingStore';
import { useBillingStore } from '@/store/billingStore';
import { useLibraryStore } from '@/store/libraryStore';
import { formatCurrency } from '@/lib/billingFormat';
import { groupedRows, type GroupedRow } from '@/lib/billing/groups';
import { billingPath, lineText, type LabelContext } from '@/lib/billing/labels';

/*
 * An invoice's lines, organized by project, for every template, the PDF,
 * the preview and History. Invoices issued with project sections keep the
 * names they had (snapshot.groups); older ones are grouped by their lines'
 * tags with today's names, and read as before when no line has a project.
 */

export type InvoiceRow = GroupedRow<InvoiceItem>;

export function useInvoiceRows(invoice: Invoice): InvoiceRow[] {
  const settings = useBillingStore(s => s.settings);
  const categories = useLibraryStore(s => s.categories);
  const saved = invoice.snapshot?.groups;
  const projectTags = saved
    ? saved.map(g => g.tag)
    : settings.filter(s => s.billable && !s.parentOnly).map(s => s.tagValue);
  const ctx: LabelContext = { categories, projectTags };
  const labelOf = (tag: string) => saved?.find(g => g.tag === tag)?.label ?? billingPath(tag, ctx);
  // An issued document keeps its words exactly. Lines saved before documents
  // were kept read without the generated "Name | Item" prefix.
  const textOf = (it: InvoiceItem) => (invoice.snapshot ? it.description : lineText(it.description, it.tagValue, ctx));
  return groupedRows(invoice.items, {
    tagOf: it => it.tagValue, descriptionOf: textOf, amountOf: it => Math.round(Number(it.amount || 0) * 100),
    projectTags, labelOf,
  }).map(row => (row.kind === 'item' && !row.label && textOf(row.item) !== row.item.description ? { ...row, label: textOf(row.item) } : row));
}

/** A project heading inside an invoice table: its name, and its subtotal when there are several. */
export function GroupRow({ row, currency, cellClass, labelStyle, rowStyle }: {
  row: Extract<InvoiceRow, { kind: 'group' }>; currency: string; cellClass: string; labelStyle?: CSSProperties; rowStyle?: CSSProperties;
}) {
  return (
    <tr style={rowStyle} data-invoice-group={row.tag || 'other'}>
      <td colSpan={3} className={`${cellClass} font-semibold`} style={labelStyle}>{row.label}</td>
      <td className={`${cellClass} text-right tabular-nums font-semibold`}>{row.amount === null ? '' : formatCurrency(row.amount / 100, currency)}</td>
    </tr>
  );
}

/** A line's description: indented under its project, or the project's own name when it stands alone. */
export function rowDescription(row: Extract<InvoiceRow, { kind: 'item' }>) {
  const text = row.label ?? row.item.description;
  return row.indent ? <span style={{ display: 'inline-block', paddingLeft: '1.1em' }}>{text}</span> : text;
}
