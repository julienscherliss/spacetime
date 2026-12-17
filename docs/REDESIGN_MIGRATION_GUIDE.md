# Spacetime redesign rollout

Implementation guide for Claude · 16 December 2026 · Web, Apple Silicon Mac and internal iPhone TestFlight

## Start here

> Work from the current Spacetime redesign checkout. Read this guide and the latest checkpoint. Start at Phase 0. Implement and verify the local work through Phase 3, continuing independent work when a tool is missing. Preserve all existing edits. Report the first real blocker, what passed, what remains unverified and the next exact action. Stop before external changes. Carry the same evidence forward through review, packaging and release.

Julien wants to try the redesign on his own Mac and iPhone before wider distribution. Aim for one approved client build. Keep the new invoice ledger independently switchable so a billing issue can be isolated without rolling back the scheduler. Prefer a physical-device pilot of the exact release candidate. Use fresh version numbers only when the candidate actually changes or a version has been consumed.

**The existing owned Supabase project is the continuity point.** Keep account identities, sessions, data, storage and subscription state in place. The original Lovable Cloud transfer is complete. Do not replay that transfer, switch auth backends, import the old export or run a full refresh. The outstanding database work is specific to client invoices.

### Decision checkpoints

| Phase | Deliverable | When to advance |
| --- | --- | --- |
| 0 | Recoverable copy of the redesign and a verified starting point | Source and release history accounted for |
| 1 | Working local candidate with passing checks and safe failure behavior | Billing mode explicit, failures resolved or documented below |
| 2 | Proven data upgrade and recovery on disposable fixtures | Old and new clients preserve expected records |
| 3 | Tested invoice ledger, or a verified release with its writes disabled | State the selected route and demonstrate the fallback |
| 4 | Signed-in review and any approved database preparation | Julien approves the specific hosted actions and accepts the review |
| 5 | One pinned Mac, iOS and web candidate | Julien approves packaging, then the scope of the device pilot |
| 6 | Private Mac and internal iPhone pilot | Real upgrade and cross-device round trip pass |
| 7 | Website and public Mac update, followed by monitored rollout | Explicit distribution approval for each requested channel |

The initial assignment covers local implementation and testing. A request to continue resumes the currently approved scope. Record separate approvals for external pushes, hosted review, production reads/backups, production schema changes, enabling invoice writes, signing/notarization, TestFlight upload, installed Mac replacement and public distribution as applicable. Bundle related actions in a single clear request. A public App Store submission is a separate future decision.

## Phase 0 · Preserve the work and identify the release

### Find both checkouts

| Purpose | Location on Julien’s Mac |
| --- | --- |
| Redesign source | `~/Documents/Codex/2026-12-13/new-chat-3/work/spacetime` |
| Billing specification | `../../outputs/Spacetime-Billing-Implementation.md` relative to that checkout |
| Previous release coordinator | `~/Documents/Codex/2026-09-24/codex-handoff-prompt-copy-everything-below` |
| Latest published evidence | Coordinator’s `outputs/MIGRATION_HANDOFF.md`, top entry, and `work/spacetime/.migration-private/releases/1.0.30-ios30/receipt.json` |

The December checkout held the redesign at `dedcb606561fb090ecca46a512f2fed961d849d2` plus substantial uncommitted work. The September checkout was a separate clean Git checkout on `codex/supabase-migration` with release configuration, private environment and review receipts. Running the release command in that older checkout now would target the previous code. The redesign checkout lacked its own `.env.local` and private release directory at inspection. Verify the paths again. Never print environment values or copy entire credential directories.

The December 9 handoff records these versions. Treat them as the last documented publication and verify whether anything newer shipped before preparing a release.

| Item | Last recorded value |
| --- | --- |
| Shared source for release 30 | `48ae5e7d2497b99c424e83649ae1919d8ce27300` |
| Hosting main for release 30 | `bcb28e8eb17781e8ddda1717d4dfb55675757e9a` |
| Mac | `1.0.30`, published and notarized |
| iOS | `1.0 (30)`, internal Testing, Mission Control |
| Owned project reference | `zzoeywmurqiqticikyaf` |

1. Read repository instructions, `docs/RELEASING.md`, `docs/BILLING_PROGRESS.md`, the billing brief, and the current coordinator entry. Resolve differences against the actual source. The historical migration plan and older handoff entries describe earlier operations.
2. Record the worktree status and confirm which tools or people are still editing it. Capture the current HEAD, staged and unstaged binary diffs, and an explicit manifest and recoverable copy of all relevant untracked source, SQL, tests, scripts and docs. Verify the copy by restoring it in an isolated directory and comparing file hashes. A Git diff alone misses new files. Restrict access to private backups. Keep credentials, customer exports, builds and caches out of Git and handoff text.
3. Develop in a local candidate branch or isolated copy containing the complete verified snapshot. Preserve the original checkout and other contributors’ changes. Review the file list before any candidate commit. Avoid blanket staging, reset, clean, automatic stashing and force pushes. At handoff, compare again for edits made after the snapshot.
4. Compare against the last published shared source, including changes already committed to redesign. Check the last release’s Library and linked-drag fixes survive. Reconcile later upstream changes deliberately. Transfer the reviewed candidate via local Git into the release-capable checkout on a separate candidate branch when ready. Verify matching commit and tree hashes before building. Keep private configuration in its established location.

```sh
git status --short --branch --untracked-files=all
git rev-parse HEAD
git merge-base HEAD 48ae5e7d2497b99c424e83649ae1919d8ce27300
git diff --stat 48ae5e7d2497b99c424e83649ae1919d8ce27300
git diff --cached --stat
git ls-files --others --exclude-standard
```

**Exit evidence** — record source and backup identifiers, restore comparison, candidate tree, latest known published source, version availability still to verify, and all deviations. Work can proceed locally even if access to the old release machine is pending.

## Phase 1 · Establish a trustworthy candidate

### Close the known gaps

These are observations from the December 16 working tree. Rerun on the pinned candidate and update the baseline if another contributor has already fixed them.

| Finding | Required work |
| --- | --- |
| 534 of 535 Vitest tests passed | `src/test/billingEditor.test.tsx` still selects “Add line”. The grouped editor offers “Add line to Coast” and “Add line outside projects”. Exercise each intended path with a precise accessible name. Verify an empty line adds zero, a project line stays grouped and an outside line stays independent. |
| TypeScript returned four TS2739 errors | Fix the `makeTask` fixture in `src/test/taskInteractionPersistence.test.tsx`. Supply valid task type, original priority, move count and any other required fields. Check against the real Task type. Keep the overdue assertions. |
| ESLint reported 251 errors and 106 warnings | Compare violations by file and rule in clean release-30 and candidate trees under comparable tooling. Resolve introduced errors and safety-relevant findings. Document inherited issues with owner and disposition. Do not suppress checks or mass-format unrelated files. |
| Build and 13 release-tool tests passed | Repeat after repairs. The local build only confirms compilation. Verify the owned production configuration separately in Phase 4. |
| Harbor pricing interaction reproduced | Recheck `ProjectCharges.tsx` and `src/schedule.css`. A status button receiving focus reveals fields and moves before click completion. Give it a stable hit area and an independent action. Make the rightmost plain-charge amount editable with a clear empty hint. Open quantity and rate explicitly for itemized charges. Test actual clicks, touch, Tab, save failure and unsaved edits. |

### Run from the candidate root

Use locked project dependencies and the established Node toolchain. Install root and Electron dependencies in the isolated checkout if needed. Keep the existing working preview available while preparing a candidate.

```sh
./scripts/billing-verify.sh
cat .billing-verify/summary.txt
npm test -- src/test/invoiceGroups.test.ts src/test/invoiceLineFormat.test.ts src/test/chargeUnits.test.ts src/test/workTree.test.ts
node --test scripts/release-pipeline.test.mjs scripts/review-web.test.mjs
git diff --check
```

The verification script logs each exit code and continues through failures. Inspect all five results and the detailed logs. The individual checks include `npm test`, `npx tsc -p tsconfig.app.json --noEmit`, `npm run lint` and `npm run build`. Preserve the baseline logs before a rerun. Run these checks before packaging because build scripts replace `dist`.

Use `npm run sample` and `/sample.html?preview=billing&clock=sample` for reproducible synthetic data. Exercise `&scenario=empty`, `edge`, `load-failure` and `save-failure` individually. Also check the regular sample entry, Focus and Month. The Wi-Fi preview is an optional layout check. Its in-memory records disappear on reload. Never migrate fixtures, clock overrides or browser-model diagnostics into the release.

**Exit evidence** — current test and build results, clean TypeScript, explicit lint delta, unresolved issues and screenshots of the verified interactions. Confirm the production bundle targets owned auth and excludes fixture startup and debug logging before it reaches any user.

## Phase 2 · Prove data survives the upgrade

### Establish a recovery path first

Build a repeatable **read-only comparison** for old and new installations using synthetic data. Keep it isolated from the app startup path. Run it on a disposable database and two separate device profiles. Reuse safe helpers where appropriate. Historical source-to-owned refresh scripts have a different purpose and target.

1. Start with an empty account A, a populated account B and a second session for B. Seed through the old version wherever possible. Include more rows than one API page, duplicate titles, subtasks, long notes, recurrence exceptions, a deleted record, a zero-minute completion, Limbo, attachments, nested tags, an old fixed fee and paid and unpaid invoices.
2. Capture a consistent before snapshot. Record timestamp, schema version, app build, row counts, stable ID sets and canonical field hashes per owner and collection. Compare exact values privately, reporting sanitized differences. Include nulls, ordering where meaningful, foreign keys and object references. Make exclusions for volatile timestamps explicit. Use currency-specific minor units and list invoice-level differences. A matching row count can hide a replacement or overwritten note.
3. Restore the disposable snapshot to another isolated target. Verify representative task details, attachment downloads, ownership and historical invoices. Keep external email, notifications, calendar writes and payment jobs disabled there. Record restore duration and evidence. A backup that has never been read back cannot clear this gate.
4. Run a **no-edit upgrade** from release 30, reload twice, then compare again. Inspect actual sync requests. Require zero unexplained inserts, updates, deletions, owner changes, re-keyed tags, lost references or altered financial amounts. Account for intentional routine generation or other legitimate background writes individually. Test a fresh installation separately.
5. Run a controlled edit sequence. Keep an expected-delta list for each action. Compare both devices and server after sync and a cold restart. Repeat with the writing device offline, force-quit it, edit a different record on the other client, then reconnect. Repeat with conflicting edits to the same record. Preserve unresolved work for review.

### Data inventory and acceptance tests

| Area | What must survive and how to verify |
| --- | --- |
| Identity and access | Same auth user ID, provider link, profile, roles, entitlements and calendar ownership. Switch B → A → B while a request is pending. A sees none of B’s cached rows, billing, tag names or undo history. A late response cannot overwrite the new session. |
| Tasks and Library | Verify IDs, titles, descriptions, notes, priorities, dates and time zones, duration including zero, preferred duration, linked groups, recurrence parent/occurrence identities, due dates, completion, archive reason, Limbo state, attachments, subtasks and deleted markers. Compare active, hidden and archived counts separately. |
| Tags and preferences | Preserve category values and paths. Work is a virtual view. Avoid mass renames and account-wide reclassification. Old `hideFutureTasks=true` maps to `10d`, false or absent to `all`. A valid `dueHorizon` wins. Check `30d` after restart. Reveal all filtered rows before diagnosing missing Library data. |
| Offline storage | Exercise old snapshots, journal replay, compaction, partial writes, full storage, corrupt records, expired sessions and missing bootstrap markers. On ambiguity preserve the original bytes for that owner, block unsafe writes and provide a recovery path. |
| Other synced content | Verify goals, reflection history, tag notes, user colors, calendar exclusions and conversions, Live Activity associations, settings and private attachments. Compare both storage metadata and the actual objects. Check `task-attachments` and `feedback-screenshots` privately. |
| Financial records | Reconcile clients, projects, billing settings, invoice styles, invoice headers and lines, invoice numbers, status and original dates, totals by client and currency, and any ledger rows. Preserve subscriptions and payment-provider records separately. |

Inspect `src/lib/authoritativeBootstrap.ts`, `migrationRecovery.ts`, `ownedDeviceCache.ts`, `ownedCacheJournal.ts`, `src/hooks/useDataSync.ts`, `useAuth.tsx` and `src/lib/undoHistory.ts`. The existing one-time bootstrap removes older keys if its marker is absent. Rehearse that precise case with seeded storage. Do not remove or bump the marker to force a redesign reset. Preserve the existing owned v2 namespace, both cache encodings, queued changes and conflict copies. If an older path could discard pending work, capture it privately and fix the upgrade before progressing. Treat an empty or partial fetch as a failed read until its completeness is established. Test a single missing row as well as a bulk disappearance.

```sh
npm test -- src/test/useDataSync.test.ts src/test/syncRecovery.test.tsx src/test/migrationRecovery.test.ts src/test/ownedDeviceCache.test.ts src/test/ownedCacheJournal.test.ts
npm test -- src/test/taskInteractionPersistence.test.tsx src/test/limboPersistence.test.ts src/test/taskStore-linked-recurrence.test.ts src/test/focusActions.test.tsx src/test/calendarConversion.test.tsx src/test/titleCapture.test.ts
```

**Exit evidence** — restored backup, expected and observed deltas, two-client convergence, recovery on interruption, owner isolation and zero unexplained differences. A data-loss or cross-account failure blocks every channel.

## Phase 3 · Make client invoicing safe to release

### Decide what the candidate can safely do

The earlier billing brief divides work into A calculations, B persistence and migration, C editor and pages, D lifecycle and PDF, and E effective rate. Preserve those checkpoints. A and C have substantial local work. B and D need database and cross-device proof. E can follow independently.

**Recommended route** — finish B and the essential parts of D locally, ship clients that understand both invoice formats, and enable ledger writes only after reconciliation and older-client protections pass. If that work delays the pilot, give Julien the scheduler and a clearly labeled read-only client-billing view on his test devices. Agree with him on any interruption to existing invoicing before a public update. A scheduler-only rollout can keep the existing supported billing flow if it is isolated and proven compatible. Reuse the same candidate for activation only if the tested capability check can enable it safely.

The following are implementation tasks. Verify each against the latest checkout.

1. **Close the fallback.** `src/lib/billing/repository.ts` defaults to `unavailableRepository`. Only the sample installs the in-memory implementation. `src/components/billing/InvoiceSheet.tsx` still falls back to `billingStore.createInvoice`, which inserts the header and lines separately and attempts cleanup on failure. Prevent a failed or unsupported ledger request from falling through to that path. Check every entry point, including Insights, Archive, tags and old editors. Never report success after an ambiguous response.
2. **Define the rollout states.** Provide a tested server-enforced policy for legacy-compatible operation, safe read-only operation and ledger-enabled accounts. Treat missing capability, incomplete history or owner mismatch as unavailable for new writes. Include project setup, pricing, readiness and tag actions that change billing. Prove that toggling access leaves ordinary scheduling usable. Confirm older clients cannot accidentally reissue work, strip charge IDs or treat void invoices as collectible. Keep ledger activation closed for incompatible accounts until that proof exists.
3. **Rehearse the schema locally.** Read `docs/OWNED_SCHEMA_REPLAY.md`. The historical `scripts/replay-owned-schema.py` uses a linked hosted project and an empty-user check. Build a separate disposable local harness using the documented compatibility adjustments. Explicitly verify the target is the throwaway instance. Keep it disconnected from hosted credentials. Apply the candidate SQL from `supabase/pending/20261215120000_client_invoicing_ledger.sql` and run `supabase/pending/client_invoicing_ledger_test.sql` with stop-on-error. Confirm its test transaction rolls back. Run a fresh install and an upgrade from a populated legacy schema. Retain logs of assertions and migrations. If PostgreSQL is unavailable, record this as unverified. Memory tests cannot clear the ledger gate.
4. **Review the actual SQL contract.** It changes an existing status constraint and adds write triggers alongside new tables. Check existing rows, indexes, grants, ownership, trigger behavior, lock duration and application compatibility. Test draft revision and ownership on issue as well as save. Verify server-side client/project/task attribution, readiness of a fixed charge, valid quantities and units, partial quantities, nonnegative totals and currency precision. Exercise concurrent draft and issue operations for the same fixed fee. Check the saved quantity type against the SQL accumulator. Ensure guard logic covers both old and new row associations and does not prevent authorized account cleanup.
5. **Wire persistent reads and writes.** Implement the Supabase adapter using `billing_save_draft`, `billing_discard_draft`, `billing_issue`, `billing_record_payment`, `billing_reverse_payment`, `billing_mark_sent` and `billing_void_invoice`. Match UUID, cents/decimal, dates, revision, snapshot, custom unit and reason fields explicitly. Load complete account-scoped paginated history, allocations, payments and reviews. Hydrate after restart and on account change. Reject stale responses. Persist an operation identity across retries of the same intent. Reconcile an unknown result before retry, even after an app restart. A changed action gets a new key after the earlier outcome is known.
6. **Finish supporting paths.** Regenerate the affected database types. Account for `invoice_drafts`, `invoice_work_allocations`, `invoice_charge_allocations`, `invoice_payments`, `billing_operations` and `billing_legacy_reviews` in backup, restore, export and approved account deletion. Review `scripts/refresh_common.py` and consumers for source vs target differences before changing shared lists. Check `supabase/functions/delete-account/index.ts` against restrictive foreign keys, cascades and immutable-invoice triggers using synthetic accounts. Reject partial cleanup. Leave Stripe, Apple subscription logic and entitlement migrations outside this work.

### Legacy reconciliation and dry run

Build a rerunnable reporting command with a read-only default. Provide exact usage in the checkpoint once implemented. Start with synthetic records. Run against production only within the separately approved read scope. Produce a private discrepancy file and a sanitized summary. Partition by owner, client, currency and status. Report missing lines, header/line mismatches, orphaned rows, discounts, duplicate numbers, missing projects, deleted tags, ambiguous client names, paid dates and work possibly covered by previous invoices.

- Retain every legacy ID, invoice number, line, original total, payment state, known date, note and attachment. Never guess historical due dates or assign tasks by oldest-first matching. Label reconstructed copies. Quarantine ambiguous work from automatic invoicing and resolve it via an explicit owner decision. Keep unrelated projects available.
- Preserve legacy readiness when the field is absent. New `readyAt: null` means Upcoming. New Decide later projects track work without creating a charge. Confirm a legacy `flat_rate` with no items is still represented. Map positional IDs such as `<settings-id>:charge:<index>` to stable persisted identifiers before creating allocations. Detect collisions and reruns. Reordering or renaming an item must preserve its claims.
- Keep analysis separate from transformation. Apply any needed forward conversion to a restored copy, compare original values and allocated balances, rerun the conversion and require zero additional changes. Record the exact forward files and checksums. Keep SQL tests outside the deployable migration list. Preserve historical migration files.

### Required test cases

| Scenario | Expected result |
| --- | --- |
| Alder Films fixture, pinned clock | Coast = $1,500 cinematography + $450 rental + $500 color + $300 preproduction = $2,750. Included work adds $0. Mix adds $500 under Field Studio. Total unbilled is $3,250. |
| Harbor and status toggle | Upcoming deposit and balance contribute $0. A single click makes the $2,500 deposit Ready, increasing total unbilled to $5,750. Revert once and verify $3,250. Test with an unsaved new line and a simulated failed save. |
| Two projects on one client | Add a separate $140 project to Alder. Expect $2,890 together. Exclude it and issue Coast only. The $140 remains available. Group by project through editor, PDF, reload and History. A renamed project keeps its issued label. |
| Partial billing | Issue 90 of 120 minutes. Reload on another device and verify 30 remain. Reserve those 30 in a draft, then discard and recover exactly 30. Changing the date filter never releases a claim. |
| Concurrency and ownership | Simultaneously issue the same source from two sessions. Only one claim succeeds. Retry the identical request after a lost response. Verify one document and one allocation set. A stale draft, another owner or mismatched currency cannot claim it. |
| Payment and correction | Record $750 against $2,750. Balance is $2,000. Reject an overpayment. Settle, reverse once, then verify the reopened balance. Prevent void while net payments exist. An eligible void releases work once and preserves its number. |
| Document fidelity | Check all five templates, 40+ lines, long text, custom units, due date, group page breaks, editable vs locked states and a failed download. Download again retrieves the same issued document. Confirm history after a client address, style, rate or tag change. |

**Exit evidence** — record the chosen route, adapter and schema test results, legacy exception counts, old-client evidence and recovery rehearsal. Any failed ledger requirement keeps its write path disabled.

## Phase 4 · Signed-in review and database preparation

### Prepare locally

Use the complete clean candidate in the release-capable checkout. Inspect `scripts/review-web.mjs` and `review.config.json`. The review builds from Git HEAD. Confirm archived source contains the new modules and the resulting assets target the owned project. Ensure only public client configuration reaches the frontend. Run these individually.

```sh
npm run review:web -- status
npm run review:web -- prepare
```

### Review with Julien

After approval to update the dedicated hosted review, run `npm run review:web` followed by `npm run review:web -- verify`. Confirm the deployed source and verification receipt. Send Julien [the signed-in review](https://spacetime-review.vercel.app/app). **This client uses real account data.** Start with a dedicated test account and synthetic tasks. Keep billing protections active. Complete destructive and error simulations in disposable environments. Ask Julien to review navigation, task capture and billing before packaging. Any approved fixes return through the affected checks.

### Production data checkpoint

Before real-account upgrade testing, verify a current recoverable backup and capture a scoped baseline under approved access. Before a live schema change, repeat the baseline at the cutover boundary. Document the restore owner, location, UTC time, revision, recovery point, scope, retention and tested restoration procedure. Include database records and relationships, auth identity continuity, storage objects and local-only work. Keep sensitive evidence private. A release log or a copy of the application bundle covers only part of this.

For ledger deployment, first demonstrate the exact steps in a disposable environment. Present Julien with the target, migration checksum, duration estimate from rehearsal, expected changes, compatibility results, affected billing actions, rollback trigger and recovery operator. Obtain specific database approval. Then proceed in order.

1. Confirm the approved target, current migration history and expected starting schema. Stop on drift or unexpected pending migrations. Pin the tested forward file and check production is still on the agreed version.
2. Establish the tested billing-write restriction for the cutover, including older clients. Drain in-flight requests. Record a cutoff and reconcile legitimate intervening activity. Keep unrelated scheduling available where the rehearsal supports it.
3. Apply only the reviewed forward change with bounded locking and failure handling. Confirm migration history and verify all old rows, constraints, access policies and grants. Deploy any coupled cleanup-function changes under the same approved plan. Record what actually executed.
4. Compare the live pre/post reports. Confirm zero unexplained deltas and working legacy reads. Keep the ledger disabled until the approved cohort has compatible readers, safe older clients, a verified restore and explicit activation approval. If the schema route is deferred, record it as pending and test the disabled state in the candidate.

**Exit evidence** — review URL and source hash, accepted scope, recovery evidence, exact schema state and permitted billing actions. Keep Julien’s approval for the current release in the new checkpoint. Previous release approvals have expired.

## Phase 5 · Package the approved source once

Run on the configured Mac in the release-capable checkout. Packaging contacts Apple for signing and notarization and fetches Git history. Obtain approval for those steps and the source push. Keep these separate from publishing.

1. Check the latest public release, existing drafts and tags, local receipts and App Store Connect, including processing builds. If release 30 is still current and the numbers are unused, propose Mac `1.0.31` and iOS `1.0 (31)`. Verify the marketing version in Xcode. Update `release.config.json`, its release notes, `electron/package.json` and both `version` and `packages[""].version` in `electron/package-lock.json`.
2. **Correct the release base.** The checked-in `webBaseSource` starts with `99dac9c0` and was used to *make* release 30. For the next release, use `48ae5e7d2497b99c424e83649ae1919d8ce27300` if 30 remains the last successful website release. Otherwise identify the corresponding newer shared source from the verified website receipt. The hosting SHA belongs in the evidence log. Choosing it as the patch base can produce a different frontend.
3. Inspect the precise changes since signed-in review. Re-review functional changes. Confirm the candidate is clean, all new files are tracked, and the approved shared source branch on the release remote contains this exact commit. Verify remote visibility and scan the push for secrets. Never push the whole branch to hosting main or trigger a separate `desktop-v*` release.
4. Check Xcode signing, provisioning, the Apple signing environment and dependencies without printing credentials. Unset `SPACETIME_MIGRATION_TEST`. Confirm production builds use `dist`, with no development server, sample entry, forced clock or export files. Use the release commands below one at a time. Resolve any unexpected pre-existing receipt before packaging.

```sh
npm run release -- status
npm run release -- package
npm run release -- check-release
```

| Stage | Evidence to inspect |
| --- | --- |
| Shared assets | `prepare` builds the web app once for both native clients, copies to Electron, syncs Capacitor iOS and verifies the asset manifest. Preserve `dist` and the receipt. Avoid another build in that checkout between stages. |
| Website candidate | `web` stages the allowed frontend delta on fresh `origin/main` and builds it separately. Inspect the changed paths, removed files and generated commit. Verify the backend tree is identical to the host base. Stop on a moved base, conflict, omitted runtime dependency or unexplained difference. |
| Mac | Keep `com.julienscherliss.spacetime` and the same user-data identity. Check arm64, signed nested `TaskTitles` helper, preload bridge, notarization, stapling, Gatekeeper, DMG and ZIP verification, packaged ASAR web hashes and five updater assets. Test the actual signed app. |
| iPhone | Keep `com.spacetimelabs.spacetime`, team, app groups, entitlements and existing URL callbacks. Verify the archive, app and Live Activity extension signatures and matching build numbers, embedded web hashes and `TaskTitles.swift` registration in `MainViewController.swift`. |

**Exit evidence** — clean source SHA, reviewed delta, website base and candidate SHA, versions, package hashes, verification output and private receipt at `.migration-private/releases/<mac>-ios<ios>/receipt.json`. At a pause, run `status` first. Resolve discrepancies against the actual artifacts. Use fresh versions if a source change invalidates the receipt. Keep prior receipts intact.

## Phase 6 · Pilot on the actual devices

**Keep the website and Mac download unchanged during this phase.** The combined `distribute` command also pushes the website and publishes the Mac update. Use individual stages for this pilot.

### Install in a controlled order

1. Start with the signed Mac candidate from `electron/dist/mac-arm64/Spacetime.app` in an isolated macOS user profile with a dedicated test account. Check the installed version and launch path. A second copy under the same macOS user can still access the original profile.
2. For Julien’s existing devices, capture the installed builds and their sync state. Let uploads finish, check pending changes and compare key records with a second client. Close old web tabs after sync. If anything is missing or queued, preserve the local state and resolve it first. Avoid signing out or clearing storage as a troubleshooting step.
3. For the Mac upgrade, obtain permission to replace the installed copy. Quit fully, preserve a verified private copy of the closed app and its actual user-data directory, then install the verified signed package in place. Confirm the correct copy launched. Check the first no-edit sync before editing.
4. Confirm the intended internal TestFlight audience and automatic distribution settings. Mission Control may include other testers. After explicit approval for that audience, run `npm run release -- upload-ios` once. Check App Store Connect for processing errors, compliance and **Internal / Testing / Mission Control** availability. Record the real build and status. Reconcile an interrupted upload against Apple before retrying.
5. Update from TestFlight over the existing app on the physical iPhone after sync and backup. Preserve the installed app’s local data. Confirm version and first sync. If the previous build was never installed, record this as a fresh installation and test an actual upgrade separately. A successful Safari preview proves only the web path.

### Prove a complete round trip

Use a dedicated account for test edits. On Julien’s account begin with read-only comparisons and use only agreed test records. Record the expected changes before each action. Keep the previous website available as an older client during testing.

| Test | Pass condition |
| --- | --- |
| Mac → iPhone → web → Mac | On Mac, create a uniquely named Library task with a long title, note, due date, multiword tag and subtask. Schedule on iPhone. Verify the same ID and details on the old website and signed-in review. Complete and undo on another client. Cold-open all three. Expect one task, one correct state and unchanged unrelated data. |
| Interrupted sync | In the isolated account make an offline edit, restart, make a separate connected edit and reconnect. Check idempotent replay, conflicts and attachments. Verify no account sees another account’s data. |
| Focus and calendar | Check centered Focus, +15m and schedule collisions. Continue later after 1 of 60 minutes records 0 completed and 60 remaining. After 13 minutes expect 15 and 45. Verify totals after sync. Drag Limbo onto Day and Week, check the last-item section disappears, and verify linked occurrences, wide Month and the phone layout. |
| Entry and navigation | Test grid typing, keyboard shortcuts, Library due filters, tag selection and removal, Quick Entry, Insights and Archive. Confirm local shortening preserves original wording and details, handles unavailable models promptly and leaves existing titles alone. |
| Native behavior | Test Mac sleep/wake and relaunch. On iPhone test keyboard, safe areas, touch targets, backgrounding, force quit, Live Activities, notification duplication, auth return and attachment access. Validate existing entitlements and restore with approved test identities. Avoid live purchases. |
| Client billing | Verify the selected mode on both devices after restart. With writes disabled, blocked actions must explain why and preserve work. In the approved test environment exercise grouped invoices, issue retries, payment balances, history and PDF download. Never issue a real invoice as a smoke test. |

**Exit evidence** — actual installed builds, account scope, no-edit comparisons, round-trip results, outstanding device-only checks and Julien’s feedback. An upload receipt cannot substitute for a physical test. If the pilot reveals a defect, repair locally and repeat the affected gates before distributing.

## Phase 7 · Publish approved channels and verify

Give Julien the package versions, exact changes, pilot findings, active invoice mode and any exceptions. Get a decision on each public channel. Confirm there is an operator available for recovery. Request a final sync and closure of old tabs when persistence changes are involved.

1. **Preflight.** Run `npm run release -- status` and `npm run release -- check-release`. Confirm the approved SHA, artifact hashes, iOS availability, database compatibility, current hosting main and latest release. Stop if anything drifted. Never use `sync:main` for distribution.
2. **Website.** With web approval run `npm run release -- push-web`. Confirm the resulting main SHA matches the receipt. In the existing Spacetime Lovable project select **Publish → Publish changes**. Run `npm run release -- verify-web`. Inspect actual asset hashes, cache module, worker, interaction checks and backend boundaries. Lovable rebuilds assets, so use the verifier’s live checks. Open [the live app](https://launchspacetime.com/app) in both an existing browser profile and a fresh one. Verify sign-in, task visibility, navigation, sync and reopen. Confirm a previously cached tab updates safely.
3. **Mac.** With Mac approval and a successful web check, run `npm run release -- publish-mac`. Confirm the GitHub release points to the approved shared SHA. Match all five remote sizes and digests to the receipt for the DMG, ZIP, their two blockmaps and `latest-mac.yml`. Check the actual website download and the updater from a previous installation in a test profile. Reopen and compare data.
4. **iPhone.** Verify the piloted build is still available internally. Avoid a duplicate upload. Keep App Store submission, external testing and any audience expansion outside this release unless separately requested.
5. **Invoice activation.** Treat this as independent from client distribution. After its own approval, enable the tested cohort only. Repeat the reconciliation for that cohort and inspect failures, pending operations and duplicate claims before widening. Record a deferred ledger explicitly if any proof is missing.
6. **Monitor.** Record immediate checks and assign a person for follow-up at 24 and 72 hours. Compare sync failures, unexpected deletes, duplicate records, missing attachments, startup errors, authentication, invoice discrepancies and update failures against the pre-release baseline. Keep recovery copies through the agreed retention period. Defer cleanup of old schemas, caches and recovery code to a separate review.

**Exit evidence** — states per channel, verified links, first successful real reopen, reconciliation outcome, incident owner and next check. Record partial releases accurately if a channel is held.

## Stop and recover

**Stop expansion on the first unexplained missing record, cross-account exposure, duplicate charge, altered issued invoice, failed restore or incompatible client write.** Capture time, build, affected operation and sanitized evidence. Inform Julien immediately. Keep untouched copies of local journals and server state. Restrict affected writes through the rehearsed controls. Avoid repeated retries.

| Failure | Recovery path |
| --- | --- |
| Build or review only | Hold the candidate. Leave installed and live clients alone. Fix the failed stage and reverify the affected paths. |
| Empty tasks, missing edits or sync conflict | Stop the affected client from writing. Preserve local bytes before further launches. Check account, filters, pagination, owner marker, pending changes and server state. Recover missing changes into an isolated copy and compare IDs before any approved repair. Avoid logout, cache clearing and reinstallation. |
| Website regression | Check compatibility with any newer data already written. With approval prepare a corrective frontend commit on current hosting main preserving unrelated updates. Publish through Lovable, verify against the corrected candidate, and record the new base. Avoid force pushes. |
| Mac or iOS regression | Pause further distribution where possible. Identify who already upgraded. Prefer a compatible forward fix with a higher version or build. Avoid downgrading an existing journal. A restored app bundle alone cannot recover newer local writes. |
| Invoice or schema failure | Disable affected writes and preserve invoice numbers, operation keys, claims, payments and snapshots. Reconcile interrupted operations before allowing retries. Keep compatible schema additions in place. Restore a backup to an isolated target, compare changes since cutoff and plan a minimal reviewed repair that retains valid newer writes. Obtain approval for the exact production repair. |

Resume only after the cause is understood, a regression test passes, the repaired data comparison has no unexplained differences, and Julien accepts the revised rollout plan.

## Checkpoint to leave at every pause

Maintain a short sanitized progress entry outside the pinned worktree. Use the existing coordinator handoff when available. Preserve prior entries, including the last successful release. Store raw evidence privately and reference it by identifier. A fresh Claude session should be able to resume from this block.

```text
UTC date / operator / phase / PASS, BLOCKED, DEFERRED or NOT RUN
Approved scope and environments / next approval needed
Checkout / branch / source SHA / tree / reviewed changes since snapshot
Recovery snapshot ID / restored target / cutoff / comparison result
Commands and exit codes / tests run and skipped / outstanding defects
Billing mode / schema version and checksum / older-client proof / exceptions
Review URL and verified SHA / website base, candidate and live SHA
Mac version / signing, package, pilot and public updater state
iOS version and build / upload, group availability and physical installation
Private receipt path / evidence references / incident owner / next check
Next exact action or command / stop condition
```

For the following release, record the shared source that actually reached the website as the next `webBaseSource`. Keep it separate from the hosting commit and from any later Mac-only or internal test build.
