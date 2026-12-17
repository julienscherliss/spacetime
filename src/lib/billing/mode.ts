/*
 * What this build may do with client billing (rollout guide, Phase 3).
 *
 *   read-only  The default. Billing is shown in full, but nothing is written:
 *              no pricing, readiness, clients, invoice style or invoices.
 *              Scheduling is untouched.
 *   legacy     Only when the build asks for it (VITE_BILLING_MODE=legacy):
 *              writes go to the original tables, as release 30 does, through
 *              the original store functions. Never reached as a fallback.
 *   ledger     Only when the build asks for it (VITE_BILLING_MODE=ledger) AND a
 *              ledger repository that reports itself available is installed.
 *              Invoices go through the ledger only; the original invoice
 *              writes are closed, so a failed or unsupported ledger request
 *              can never fall through to them.
 *
 * Anything unset, unknown or unproven is read-only. The sample and the test
 * runner install their in-memory ledger, so there "ledger" needs no flag.
 */
import { getBillingRepository } from './repository';

export type BillingMode = 'ledger' | 'legacy' | 'editing' | 'read-only';

export const READ_ONLY_REASON = 'Billing is view-only in this version while the invoice update is tested. Nothing was changed.';
export const INVOICE_EDITING_REASON = 'Pricing and projects can be edited. Issuing invoices requires the new invoice ledger.';
export const LEGACY_INVOICE_CLOSED = 'Invoices are issued through the new invoice ledger in this version.';

let override: BillingMode | null = null;

/** For the sample and tests only. */
export function setBillingModeOverride(mode: BillingMode | null) {
  override = mode;
}

function requested(): string {
  return String(import.meta.env.VITE_BILLING_MODE ?? '').trim().toLowerCase();
}

function inMemoryBuild() {
  return import.meta.env.MODE === 'sample' || import.meta.env.MODE === 'test';
}

export function billingMode(): BillingMode {
  if (override) return override;
  const want = requested();
  const ledgerReady = getBillingRepository().available;
  if (ledgerReady && (want === 'ledger' || inMemoryBuild())) return 'ledger';
  if (want === 'legacy') return 'legacy';
  if (want === 'editing') return 'editing';
  return 'read-only';
}

/** Why a billing write is refused right now, or null when it may go ahead. */
export function billingWriteBlocked(): string | null {
  return billingMode() === 'read-only' ? READ_ONLY_REASON : null;
}

/** Why the original invoice tables may not be written right now, or null. */
export function legacyInvoiceWriteBlocked(): string | null {
  const mode = billingMode();
  if (mode === 'read-only') return READ_ONLY_REASON;
  if (mode === 'ledger') return LEGACY_INVOICE_CLOSED;
  if (mode === 'editing') return INVOICE_EDITING_REASON;
  return null;
}

/** Client/project setup can be opened independently of financial writes. */
export function clientSetupAllowed(): boolean {
  return billingMode() !== 'read-only' || String(import.meta.env.VITE_BILLING_CLIENT_SETUP ?? '') === 'enabled';
}

/** Issuing must have an explicit, working invoice write route. */
export function invoiceWritesAllowed(): boolean {
  const mode = billingMode();
  return mode === 'legacy' || mode === 'ledger';
}
