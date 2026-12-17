# Billing migration handoff

Updated 17 December 2026, 16:15 UTC. This is the billing part of the redesign migration. The coordinator's `MIGRATION_HANDOFF.md` is read-only to Claude, so this file and `.migration-private/CHECKPOINT.md` carry the current state. Copy the summary below into the coordinator handoff when convenient.

## State

| Step | Status |
|---|---|
| Display cleanup (labels, reconstructed copies, currency fix) | Done locally; no writes |
| Automatic comparison (`src/lib/billing/continuity.ts`) | Done; sample-only (`earlierWorkStore.model = 'automatic'`) |
| Earlier balance in drafts (client) | Done: `DraftLine.opening` by key, used in validation and the memory repository |
| Earlier balance on the server (pending SQL) | Done and rehearsed (details below) |
| Supabase adapter (client ↔ server functions) | **Not built.** It must map `DraftLine.opening` → `line.balance {key, minutes}` and call `billing_establish_balance` after approval |
| Full vitest suite and read-only build | **Not run by Claude.** The Mac has only darwin binaries, and Claude's shell cannot install Linux ones. The reviewer's last run was 638/639 (the one failure is now fixed) with the build passing |
| Read-only account comparison | Prepared (`docs/READ_ONLY_ACCOUNT_COMPARISON.md`); **needs Julien's approval** |
| Production backup, schema, enrollment, activation | Not started; separate approvals |

## Server: earlier balances (in `supabase/pending/20261215120000_client_invoicing_ledger.sql`)

- **Tables.** `billing_earlier_balances` holds one balance per owner and key (`earlier:<tag>|<CUR>`), each with a cutoff, minutes and evidence. `invoice_balance_allocations` records each claim as reserved, issued or released. Owners can only read their own rows; all writes go through functions.
- **`billing_establish_balance(op_key, {key, settings_id, cutoff, minutes, evidence})`**
  - The server recomputes the limit: the project's eligible owned work through the cutoff, minus earlier hourly lines for the same client and currency (name-only invoices are counted once), minus newer task claims. It refuses anything above that.
  - A balance is set once. A retry returns the same result, and any change needs a new review.
- **Line checks.** A time line's `sources` plus its `balance.minutes` must equal the line's minutes.
  - Balances are locked in a stable order and never billed beyond what remains.
  - Work dated on or before a balance's cutoff can no longer be claimed task by task.
  - Work archived through a check-in is excluded, matching the app.
- **Drafts and voids.** A draft reserves its balance share, discarding a draft releases it, issuing consumes it once (linked to its line), and voiding releases exactly that share. Account deletion removes balances and their allocations.
- **Rehearsed** in the embedded Postgres (`.migration-private/postgres-rehearsal/check.mjs`), fresh and populated-plus-restored. The checks cover:
  - refusing an oversized balance;
  - a key that belongs to another project;
  - establishing the same balance twice;
  - a direct write;
  - a task claim inside the balance;
  - over-reservation and line minutes that don't add up;
  - discard, retried issue, partial invoicing and over-billing;
  - void and re-issue;
  - another owner using the balance;
  - account deletion;
  - the earlier invoice, its line and every task staying byte-for-byte unchanged.

  A deliberately broken assertion was confirmed to fail the run.

## Evidence (synthetic only)

- `src/test/billingEndToEnd.test.ts`, 10 cases:
  - For all dates, March–April, May–June and July, on both synthetic accounts, what's shown equals the draft equals what's issued.
  - Issuing removes exactly that amount, a retry adds nothing, and voiding restores the totals.
  - Earlier invoices, tasks and payments stay byte-for-byte unchanged.
- `src/test/billingContinuity.test.ts` covers the brief's cases plus the review regressions.
- Script tests: 28/28 (`data-snapshot`, `data-compare`, `reconcile-legacy-invoices`).

## Next decision for Julien

Approve, or don't, the read-only comparison against his account, exactly as `docs/READ_ONLY_ACCOUNT_COMPARISON.md` describes: his own sign-in, his rows only, `SELECT` only, and Claude reads only the label-only summary. Separately, run `npm test` and `VITE_BILLING_MODE=read-only npm run build` on the Mac.
