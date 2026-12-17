import { useMemo } from 'react';
import { useLibraryStore } from '@/store/libraryStore';
import { useBillingStore } from '@/store/billingStore';
import { billingDisplay, billingPath, distinctWithin, lineText, segmentNames, type LabelContext } from '@/lib/billing/labels';

/**
 * Billing labels for the current tags and projects: one source for every
 * billing screen, the invoice templates and the PDF. Display only; raw tags
 * stay the keys for grouping, filtering and amounts.
 */
export function useBillingLabels() {
  const categories = useLibraryStore(s => s.categories);
  const settings = useBillingStore(s => s.settings);
  return useMemo(() => {
    const ctx: LabelContext = {
      categories, projectTags: settings.filter(s => s.billable && !s.parentOnly).map(s => s.tagValue),
      containers: settings.filter(s => s.parentOnly).map(s => s.tagValue),
    };
    return {
      ctx,
      /** "Coast / Preproduction": the project, then the path within it. */
      path: (tag: string) => billingPath(tag, ctx),
      display: (tag: string) => billingDisplay(tag, ctx),
      /** A line's text: generated wording reads as its item; typed text is unchanged. */
      line: (description: string, tag?: string | null) => lineText(description, tag, ctx),
      names: (tag: string) => segmentNames(tag, categories),
      distinct: (tags: string[]) => distinctWithin(tags, ctx),
    };
  }, [categories, settings]);
}
