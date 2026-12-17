import { useMemo } from 'react';
import { useTaskStore } from '@/store/taskStore';
import { useLibraryStore } from '@/store/libraryStore';
import { useBillingStore, type Invoice, type TagBillingSettings } from '@/store/billingStore';
import { useEarlierWorkStore } from '@/store/earlierWorkStore';
import { useClientStore } from '@/store/clientStore';
import { invoicedThrough, withHistoryClients } from '@/lib/billing/history';
import { generatedNames, type LabelContext } from '@/lib/billing/labels';
import { parseISO, isWithinInterval, subDays } from 'date-fns';
import {
  fromMinor, groupByClient, isSupportedCurrency, normalizeHistory, summarizeProjects,
  type BillingOverview, type ClientGroup, type DateRange, type Ledger, type ProjectSummary,
} from '@/lib/billing';

/*
 * Zustand adapters for the shared billing calculation in src/lib/billing.
 * Every billing surface (overview, tag detail, draft, editor, preview and
 * export) reads amounts through these, so they cannot disagree.
 */

/** Billing history as the calculation needs it (moved to src/lib/billing/ledger.ts; kept here for existing imports). */
export { ledgerFromInvoices } from '@/lib/billing/ledger';
import { ledgerFromInvoices } from '@/lib/billing/ledger';

/**
 * Everything the billing calculation reads, once. With the proposed
 * earlier-work model, invoices saved before allocations are normalized as
 * earlier (v1) invoices; otherwise they feed the current pooled subtraction.
 */
export function useEarlierContext() {
  const tasks = useTaskStore(s => s.tasks);
  const invoices = useBillingStore(s => s.invoices);
  const categories = useLibraryStore(s => s.categories);
  const model = useEarlierWorkStore(s => s.model);
  const sourceSchema = useEarlierWorkStore(s => s.sourceSchema);
  const decisions = useEarlierWorkStore(s => s.decisions);
  const answers = useEarlierWorkStore(s => s.answers);
  const loaded = useBillingStore(s => s.loaded);
  const loadError = useBillingStore(s => s.loadError);
  const effective = useBillingSettings();
  return useMemo(() => {
    const archived = new Set(categories.filter(c => c.archived).map(c => c.value));
    const active = effective.filter(s => !archived.has(s.tagValue));
    const history = model !== 'baseline'
      ? normalizeHistory(invoices.filter(i => !i.allocations && i.status !== 'draft'), sourceSchema)
      : null;
    const labels: LabelContext = { categories, projectTags: active.filter(s => s.billable && !s.parentOnly).map(s => s.tagValue) };
    return {
      enabled: model === 'proposed', automatic: model === 'automatic', tasks, settings: active, ledger: ledgerFromInvoices(invoices),
      earlier: history?.earlier ?? [], incomplete: history?.incomplete ?? [], decisions, answers,
      // A failed or partial load, or a row of unknown version, never reads as "nothing was invoiced".
      historyUnavailable: model === 'automatic' && (!loaded || !!loadError || (history?.incomplete.length ?? 0) > 0),
      generatedNames: (tag: string) => generatedNames(tag, labels),
      // Automatic model: work under a grouping folder up to its last invoice is history, not setup.
      invoicedThrough: model === 'automatic' ? invoicedThrough(invoices) : undefined,
    };
  }, [tasks, effective, invoices, categories, model, sourceSchema, decisions, answers, loaded, loadError]);
}

/**
 * Billing settings as every billing surface should read them. With the
 * automatic model, a project saved without a client takes the one client its
 * earlier invoices went to (src/lib/billing/history.ts). Nothing is saved.
 */
export function useBillingSettings(): TagBillingSettings[] {
  const settings = useBillingStore(s => s.settings);
  const invoices = useBillingStore(s => s.invoices);
  const clients = useClientStore(s => s.clients);
  const model = useEarlierWorkStore(s => s.model);
  return useMemo(() => (model === 'automatic' ? withHistoryClients(settings, invoices, clients) : settings), [settings, invoices, clients, model]);
}

export function useBillingOverview(options: { range?: DateRange; excludeInvoiceId?: string } = {}): BillingOverview & { groups: ClientGroup[] } {
  const ctx = useEarlierContext();
  const start = options.range?.start;
  const end = options.range?.end;
  const exclude = options.excludeInvoiceId;
  return useMemo(() => {
    const overview = summarizeProjects(ctx.tasks, ctx.settings, ctx.ledger, {
      range: start && end ? { start, end } : undefined, excludeInvoiceId: exclude,
      earlier: ctx.enabled ? { invoices: ctx.earlier, decisions: ctx.decisions } : undefined,
      continuity: ctx.automatic ? { invoices: ctx.earlier, answers: ctx.answers, generatedNames: ctx.generatedNames } : undefined,
      historyUnavailable: ctx.historyUnavailable, invoicedThrough: ctx.invoicedThrough,
    });
    return { ...overview, groups: groupByClient(overview.projects) };
  }, [ctx, start, end, exclude]);
}

/**
 * One project's summary, e.g. for a tag's detail in Insights or its charges in
 * Clients. A project whose tag is archived is left out of the overview; its own
 * summary is still worked out here, so its charges keep their status.
 */
export function useProjectSummary(tagValue: string): ProjectSummary | undefined {
  const overview = useBillingOverview();
  const ctx = useEarlierContext();
  const all = useBillingSettings();
  const found = overview.projects.find(p => p.tag === tagValue);
  return useMemo(() => {
    if (found) return found;
    const own = all.find(s => s.tagValue === tagValue);
    if (!own || !own.billable) return undefined;
    const settings = [...ctx.settings.filter(s => s.tagValue !== tagValue), own];
    return summarizeProjects(ctx.tasks, settings, ctx.ledger, {
      continuity: ctx.automatic ? { invoices: ctx.earlier, answers: ctx.answers, generatedNames: ctx.generatedNames } : undefined,
      earlier: ctx.enabled ? { invoices: ctx.earlier, decisions: ctx.decisions } : undefined,
      historyUnavailable: ctx.historyUnavailable,
    }).projects.find(p => p.tag === tagValue);
  }, [found, all, ctx, tagValue]);
}

export interface BillableTagRow {
  tagValue: string;
  label: string;
  settings: TagBillingSettings;
  /** Completed minutes this project owns (nearest billable tag, never rolled up twice). */
  completedMinutes: number;
  /** Minutes already claimed or covered by earlier invoices. */
  invoicedMinutes: number;
  /** Minutes available to invoice now. */
  unbilledMinutes: number;
  /** Amount available to invoice now, from the shared calculation. */
  unbilledAmount: number;
  /** Minutes held for review because an older invoice may already include them. */
  heldMinutes: number;
  status: 'active' | 'unbilled' | 'invoiced' | 'paid';
}

/**
 * Completed minutes per tag with subtags rolled into their ancestors. For
 * charts only: a parent's rolled-up total is never an invoice quantity.
 */
export function useCompletedMinutesByTag(start?: Date, end?: Date): Map<string, number> {
  const tasks = useTaskStore(s => s.tasks);
  return useMemo(() => {
    const map = new Map<string, number>();
    for (const t of tasks) {
      if (t.archiveReason === 'deleted' || !t.completed || t.inWaitingRoom) continue;
      const cat = t.category || '';
      if (!cat) continue;
      if (start && end && !isWithinInterval(parseISO(t.date), { start, end })) continue;
      const mins = t.duration ?? 30;
      const parts = cat.split('/');
      for (let i = parts.length; i >= 1; i--) {
        const tag = parts.slice(0, i).join('/');
        map.set(tag, (map.get(tag) || 0) + mins);
      }
    }
    return map;
  }, [tasks, start, end]);
}

export function useBillableTagRows(range?: DateRange): BillableTagRow[] {
  const settings = useBillingStore(s => s.settings);
  const invoices = useBillingStore(s => s.invoices);
  const categories = useLibraryStore(s => s.categories);
  const tasks = useTaskStore(s => s.tasks);
  const { projects } = useBillingOverview({ range });

  return useMemo(() => {
    const cutoff = subDays(new Date(), 7);
    const recent = new Set(projects.filter(p => p.work.some(w => parseISO(w.date) >= cutoff)).map(p => p.tag));
    return projects.map(p => {
      const cfg = settings.find(s => s.tagValue === p.tag)!;
      const tagInvoices = invoices.filter(inv => inv.items.some(it => it.tagValue === p.tag))
        .sort((a, b) => b.issuedAt.localeCompare(a.issuedAt));
      let status: BillableTagRow['status'] = p.amountMinor > 0 || p.availableMinutes > 0 ? 'unbilled'
        : tagInvoices[0]?.status === 'paid' ? 'paid' : tagInvoices.length ? 'invoiced' : 'unbilled';
      if (recent.has(p.tag)) status = 'active';
      return {
        tagValue: p.tag,
        label: categories.find(c => c.value === p.tag)?.label || p.tag,
        settings: cfg,
        completedMinutes: p.completedMinutes,
        invoicedMinutes: p.completedMinutes - p.availableMinutes - p.heldMinutes,
        unbilledMinutes: p.availableMinutes,
        unbilledAmount: isSupportedCurrency(p.currency) ? fromMinor(p.amountMinor, p.currency) : 0,
        heldMinutes: p.heldMinutes,
        status,
      };
    })
      .filter(r => r.settings.rateType === 'flat' ? true : r.completedMinutes > 0 || r.invoicedMinutes > 0)
      .sort((a, b) => b.unbilledAmount - a.unbilledAmount);
    // tasks is listed so "active" follows completions immediately.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projects, settings, invoices, categories, tasks]);
}
