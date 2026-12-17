import { create } from 'zustand';
import type { ContinuityAnswer, EarlierDecision } from '@/lib/billing';

/*
 * Which calculation Billing uses for invoices saved before task-level billing.
 *
 *   baseline  the current pooled subtraction (default; unchanged behavior)
 *   proposed  src/lib/billing/earlier.ts: open earlier lines hold the work
 *             they might cover until the owner decides (manual experiment)
 *   automatic src/lib/billing/continuity.ts: earlier hours compared per
 *             project automatically; questions only when money depends on it
 *
 * Only sample scenarios and builds that ask for it (initialEarlierModel)
 * switch away from 'baseline' until verified. Answers
 * and decisions live in memory only: nothing is persisted.
 */
interface State {
  model: 'baseline' | 'proposed' | 'automatic';
  /** What the loaded invoice table can contain; 'ledger' never reads a row without a version as v1. */
  sourceSchema: 'pre-ledger' | 'ledger';
  decisions: EarlierDecision[];
  /** Automatic model: answers to its few questions (sample memory only). */
  answers: ContinuityAnswer[];
}

/**
 * The automatic calculation (VITE_BILLING_EARLIER=automatic) applies to a
 * view-only build and to a ledger build, where the server records each
 * earlier balance it bills (billing_establish_balance, line balances) and
 * refuses more than the records support. A legacy build writes the original
 * invoice tables, which have no place for an earlier balance, so it keeps the
 * baseline: an invoice there could bill the balance without recording it.
 */
export function initialEarlierModel(env: Record<string, unknown> = import.meta.env): State['model'] {
  const mode = String(env.VITE_BILLING_MODE ?? '').trim().toLowerCase();
  if (mode === 'legacy') return 'baseline';
  return String(env.VITE_BILLING_EARLIER ?? '').trim().toLowerCase() === 'automatic' ? 'automatic' : 'baseline';
}

export const useEarlierWorkStore = create<State>(() => ({ model: initialEarlierModel(), sourceSchema: 'pre-ledger', decisions: [], answers: [] }));
