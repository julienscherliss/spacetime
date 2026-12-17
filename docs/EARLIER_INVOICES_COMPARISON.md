# Earlier invoices: release 30, the current redesign and the automatic comparison

Updated 17 December 2026 for the billing-continuity brief. This replaces the 16 December version, which compared only the redesign baseline with the manual-review experiment.

**Synthetic data only.** Every name, number and amount here is fictional (`src/sample/continuityCases.ts`). Nothing describes a real account. No real records were read or written, billing writes stay off, and no native build is pinned.

Regenerate the table with `node scripts/reconcile-legacy-invoices.mjs --compare-cases <new-file.md>`.

## The three references

- **Release 30** (`48ae5e7d`) is code-derived from the published source (`release30Reference` in the report script); the old app was not run.
  - **Dashboard:** a project's own completed time (a missing *or zero* duration counted as 30m), minus every invoice line's hours on exactly the same tag, across all invoices and statuses and including fee lines' quantities. A fixed fee shows $0 once anything was invoiced on its tag.
  - **Generator:** rolled subtag time into each tag, and with a date filter subtracted nothing.
- **Current redesign baseline** pools earlier hours against today's projects up to the last issue date. It holds everything when the hours don't cover the work, and one earlier fee line zeroes every present fee.
- **Automatic** (`src/lib/billing/continuity.ts`) compares each project's earlier hours with its completed work up to the last earlier invoice.
  - The difference is an aggregate remaining balance, never assigned to particular tasks.
  - Work after that date is available as usual.
  - Fees match one charge each (description, amount and quantity), never by amount alone.
  - It asks a question only when the answer changes money.

## Side by side (synthetic)

| Account · project | Currency | Release 30 (dashboard / generator) | Current redesign | Automatic | Why it differs |
|---|---|---|---|---|---|
| Clean · BarnBuild | USD | 8h / 8h, $800 | 4h available, 36h held, $400 ready | 8h available, $800 ready | redesign held 36h for review |
| Clean · Coast | USD | $0 | $0 ready | $2,500 ready, $750 upcoming | release 30 and the redesign zeroed every fee once one fee was invoiced; automatic matches the one fee it was |
| Clean · Coast / Preproduction | USD | 0h / 0h, $0 | 0h available, $0 ready | 0h available, $0 ready | same |
| Clean · Tokyo | JPY | 1h / 1h, ¥12,000 | 1h available, ¥12,000 ready | 1h available, ¥12,000 ready | same |
| Exceptions · Mill | USD | 2h / 2h, $200 | 0h available, 9h held, $0 ready | 2h available, $200 ready, $1,000 held | redesign held 9h for review; 1h waits for an answer; $1,000 in fees waits for an answer |
| Exceptions · Dock | USD | 0h / 0h, $0 | 1h available, $100 ready | 1h available, $100 ready | release 30 took the excess hours from later work; 2h more invoiced than recorded, not taken from later work |
| Exceptions · Pier | USD | 1h / 1h, $100 | 0h available, 4h held, $0 ready | 3h available, $300 ready | release 30 also subtracted an invoice in another currency; redesign held 4h for review |

**Clean account: 4 of 4 projects resolved automatically, no questions.**

**Exceptions account: 2 of 3 resolved.** Each question says why first:
- "2 tasks have no recorded duration and were counted as 30m each, so this part of the balance is an estimate. Is this hour still billable?"
- "INV-2026-201 (Mar 31, 2026) billed $500 for Deposit, and both of these fees fit it. Which one was invoiced?"

### Money that differs, by kind

| | Original invoiced totals | Outstanding | Ready fees | Upcoming fees | Available time | Reserved | Unresolved |
|---|---|---|---|---|---|---|---|
| Clean | unchanged (4 invoices) | $1,400 (INV-2026-102), all three references | Coast $2,500 (release 30 and redesign: $0) | Coast $750 (release 30 and redesign: $0) | BarnBuild 8h; Tokyo 1h | none | none |
| Exceptions | unchanged (5 invoices, one number used twice, both kept) | $1,400 + €200, all three references | $0 until the deposit question is answered, then $500 | none | Mill 2h, Dock 1h, Pier 3h | none | Mill 1h; $1,000 in deposits |

Earlier invoices keep their totals, statuses and lines. An unpaid one stays outstanding whatever the work comparison says, and a paid one with no recorded date shows "payment date not recorded" in History instead of a guessed date.

### The decision that affects money

Release 30 showed **$0** for a fixed-fee project as soon as any fee on it had been invoiced, and the redesign baseline does the same. In the clean fixture, Coast's $2,500 production balance and $750 delivery fee were never invoiced, so the automatic result shows them (ready and upcoming). For a real account, this is the one place the new numbers can be higher than what you saw in release 30. The separately authorized read-only comparison should check each such fee against the invoices before activation.

Two smaller differences:
- Release 30 counted a fee line's quantity as hours and subtracted invoices in other currencies.
- When a project was over-invoiced, release 30 took the excess from later work.

The automatic result does none of these.

## How it looks

- **Billing:** each project with earlier invoices shows Completed, then Previously invoiced, then Available. Any newer task claims, draft reservations or unanswered time appear as their own rows between them, so the arithmetic checks.
  - Tasks before the last earlier invoice sit under **Earlier work** and are never offered one by one.
  - A partial claim reads "45m completed · 15m available", with no "0m of 30m" labels and nothing marked "paid".
  - A one-project client shows its amount once.
- **Needs review:** only the questions above, each with its answer options, Decide later and **Review details** (the advanced match screen, whose headline now uses one scope: "Up to Mar 31, 2026: 9h completed − 6h on earlier invoices = 3h not on them").
- **History:** the original invoices as recorded.
  - Earlier invoices without a saved document offer **Download reconstructed copy**. The copy is labeled as reconstructed, uses only its saved lines, and leaves out today's terms, payment instructions and client address.
  - Generated wording like "Coast | Deposit" reads "Deposit" under Coast. Issued documents keep their exact words.

## Review fixes (Dec 17, afternoon)

- **A name-only earlier invoice no longer counts work twice.** Pools were keyed by the invoice's client key, so a name-only invoice and an id invoice for the same project became two pools over the same work ($2,600 instead of $800). Pools are now one per project and currency (`earlier:<tag>|<currency>`); each line's client is still checked.
- **Everything shown as available can be drafted, exactly.** The earlier balance is a draft source of its own (`DraftLine.opening`, keyed by the pool), used before newer tasks. Validation caps it at what remains, and issuing records `openingAllocations`, so it is consumed once and released on void. A date filter drafts only the tasks in range: July shows $400 and drafts $400. Mill and Pier draft $200 and $300 from their keys.
- **Fee matches ask when uncertain.** A fee marked ready after the earlier invoice, or the same fee at another price now, is held behind a question that names the invoice, the date and both prices. It is never matched automatically and never made available unasked.

## Limits

- The earlier balance has no task links. Drafts bill it by key in the app. The pending server SQL now supports it too (`billing_earlier_balances`, `invoice_balance_allocations`, `billing_establish_balance`), with locking, partial invoicing, duplicate prevention, voids and retries, all rehearsed in the local database. The Supabase adapter that connects the two is still to build; see `docs/BILLING_MIGRATION_HANDOFF.md`.
- A date filter never splits or recreates the balance; with a filter, the balance is left out.
- Answers and "Decide later" live in the sample's memory only. Answers can be changed from "Your answers" or from Review details.
- A failed or partial history load, or a row with no version in a ledger-capable source, shows nothing as available (`historyUnavailable`).
