# Billing redesign — progress

Brief: `Spacetime-Billing-Implementation.md` (client invoicing only; Stripe,
Apple subscriptions, entitlements and the app's own billing are untouched).
Branch `redesign` at `dedcb60` plus Julien's uncommitted work, which is
preserved. **Nothing here is committed, pushed, deployed or applied to any
database. No hosted system was changed.**

Preview: `npm run sample`, then http://127.0.0.1:5176/sample.html?preview=billing
(scenarios: `&scenario=empty`, `edge`, `load-failure`, `save-failure`).

## Status by checkpoint

| Phase | State |
|---|---|
| A. Calculation | Done. One pure module drives overview, tag detail, Archive, editor, preview and export. Tests written; **not yet run** (see Verification). |
| B. Safe saves | Client side done: explicit results, failed reads block issuing, rollback on failed lines, account reset, idempotent in-memory repository. Database migration and SQL tests **written, not executed**, parked in `supabase/pending/`. Production writes of drafts/payments/voids stay gated (`unavailableRepository`). |
| C. Page | Done for the main flows: client-centric overview, Needs review, drafts, outstanding, paid history, in-page editor, review, issue. |
| D. Lifecycle and PDF | Partly: terms and due dates, sent, partial/paid/overdue, reversal, void in the preview; snapshots for issued invoices; real quantities and units in all five templates. Not done: due date printed on templates, row-aware PDF pagination, Minimal as default for new setups, stored original PDF. |
| E. Effective rate | Not started. |

## Round 2 (Julien's review, Dec 15 evening)

Verification run by Julien (`.billing-verify/`): billing tests 69/69, full
suite 473/473, build passed; type check failed only on his uncommitted test
files; lint failed repo-wide (260 errors, nearly all pre-existing).

Changes:
- Billing now has three destinations filling the same page, linked in the
  header: **Billing** (unbilled, outstanding, needs review, drafts),
  **Clients** (Library-style list; client page with name, email and address
  edited in place, projects, invoice history link) and **History**
  (Archive-style: search, date filter, status in words, overdue in warm red).
  An invoice opens in place with its actions. Options holds invoice
  appearance and business details, and Archive.
- The legacy "Tags, clients and invoice history" section is gone from the UI.
  `BillableTimeBreakdown`, `BillingModule`, `InvoiceGenerator`,
  `InvoiceEditor` and `HoldToDeleteButton` are no longer imported anywhere;
  deleting the files was blocked by the session's safety check and is waiting
  on Julien.
- Older direct invoice writes are closed in the store: `deleteInvoice` never
  deletes issued history, and `setInvoiceStatus`/`updateInvoice` refuse
  invoices issued through the new workflow.
- Projects: tags are shown as projects with four arrangements (Fixed fee,
  Hourly, Included in project, Non-billable) — `src/lib/billing/arrangement.ts`.
  "Included" means no settings of its own; switching to it removes the tag's
  settings (`billingStore.removeSettings`).
- Fixed the old tag editor (Insights → tag → Billing settings) totalling flat
  fees without quantity; it now uses `flatItemsTotal` ($2,450 for Coast).
- Lint: removed the `any`s in billingStore, clientStore, invoiceStyleStore
  and renderInvoicePdf.
- Sample: client and project edits are in memory in `?preview=billing`.

New files: `src/components/billing/{ClientsPage,HistoryPage}.tsx`,
`src/lib/billing/arrangement.ts`. Tests added to `billingCalculation.test.ts`
for arrangements and the $2,450 total.

## Round 3 (Clients simplified, billing from any tag)

- Clients list: name and what they owe in words (overdue in warm red, then
  outstanding, then unbilled); no emails, counts or "5 clients".
- Client page: name and email with Edit (address behind it), a clickable
  Unbilled amount that opens Billing with that client expanded, projects by
  name and price, subtags shown only inside an opened project (each can still
  be overridden), Edit pricing on demand, a ••• menu for Change client and
  Make non-billable (with confirmation), and the last three invoices with
  View all.
- Add project asks for a name, Fixed fee or Hourly, and an amount (Itemize
  fee for line items). It creates the tag, or offers to use an existing tag
  of the same name.
- Any tag can be made billable where it is opened (Insights → tag → ••• →
  Make billable): client (existing or new), pricing, amount. Billing reflects
  it. This replaced the old TagBillingEditor in that view.
- New: `src/components/billing/BillingSetup.tsx` (ProjectSetup, PricingEditor,
  ChargesEditor, TagBillingSection). `TagBillingEditor.tsx` is no longer used.
- Legacy files kept, per Julien: BillingModule, InvoiceEditor and
  BillableTimeBreakdown carry uncommitted changes; delete only after
  verification and after preserving those changes.
- Note: a fixed fee counts as unbilled as soon as the project exists (as
  before), not when work is completed.

## Changed paths

New: `src/lib/billing/{money,work,projects,draft,lifecycle,repository,index}.ts`,
`src/components/billing/{BillingPage,InvoiceSheet}.tsx`,
`src/components/analytics/invoice-templates/lineFormat.ts`,
`src/components/PaperMenuOption.tsx` (from the Insights work),
`src/sample/{billingFixture,BillingSample}.ts`,
`src/test/{billingCalculation.test.ts,billingEditor.test.tsx}`,
`supabase/pending/{20261215120000_client_invoicing_ledger.sql,client_invoicing_ledger_test.sql}`,
`scripts/billing-verify.sh`, `docs/BILLING_PROGRESS.md`.

Modified: `src/store/billingStore.ts`, `src/hooks/useBillingData.ts` (rewritten
as adapters), `src/hooks/useAuth.tsx` (billing reset on sign-out and account
change), `src/components/billing/BillingPanel.tsx` (now renders BillingPage),
`src/components/analytics/{InvoiceEditor,TagDetailPanel,BillingModule}.tsx`,
`src/components/ArchivePanel.tsx`, all five invoice templates,
`src/lib/renderInvoicePdf.tsx` (renders from snapshot), `src/sample/start.ts`
(`?preview=billing`, Dec 15 clock), `src/schedule.css` (Billing section at the
end), `src/test/analyticsBudgets.test.tsx` (`No subtag` label), `.gitignore`.

## Decisions made locally (change if wrong)

- **Mixed project model.** A project is a billing tag. A fixed-fee project's
  charges have stable ids, units and quantities; time under it is reporting
  only. Hourly work with its own rate is a subtag with settings (Coast /
  Preproduction). No new rate model was needed.
- **Older invoices** (no task allocations) cover work dated on or before their
  issue day. If they account for all of it, it is covered; otherwise it is held
  under Needs review. Later work is always available. Never oldest-first.
- **Parent-only tags**: work on the container is not billable; work under a
  child with no settings goes to Needs review.
- **Drafts live in their own table** (`invoice_drafts`) so older builds never
  read an unissued document as an invoice. Issued v2 invoices and their lines
  are immutable outside the functions (trigger).
- **Until the migration ships**, production issuing goes through the existing
  tables (now with compensating rollback); those invoices are read as older
  invoices. Drafts, payments, sent and void are sample-only.
- Overpayments are rejected. Due today is on time. No due date → never overdue.
- The migration sits in `supabase/pending/` rather than `supabase/migrations/`
  so no release or `db push` can pick it up before review.

## Verification

Available here: `tsc` and `eslint` against the checkout. Not available: Vitest,
Vite build (macOS-only binaries, no package downloads), Postgres/Docker.

- `tsc -p tsconfig.app.json --noEmit`: billing code clean. Baseline errors in
  files I did not touch: `src/test/taskInteractionPersistence.test.tsx` (task
  fixtures missing fields) and, since this evening, `src/test/focusActions.test.tsx:191`
  (`color` not in `CategoryDef`).
- `eslint` on billing files: no new errors; `billingStore.ts` keeps five
  pre-existing `no-explicit-any` errors in the original row mappers.
- Browser (sample preview, desktop): reference $2,750 and $500; summary
  $3,250 unbilled / $1,800 outstanding; Pine House 4 days overdue; editor
  total $2,750 with a blank line adding nothing; preview shows 2 days × $750;
  issue on a double click creates one invoice; $750 payment leaves $2,000; an
  overpayment is refused; $2,000 moves it to Paid; Field Studio untouched.
  Mobile (390 px) overview checked; mobile editor not captured (an extension
  frame blocked the iframe harness).
- Vitest, build, full lint, SQL tests: **not run**. Run
  `./scripts/billing-verify.sh` on the Mac (writes `.billing-verify/`). The
  SQL file needs a disposable Postgres with the replayed schema.

## Round 4: Work as a virtual folder in Tags (Dec 15)

No tag is renamed, moved or re-keyed; task associations are untouched. Work is
derived, not stored:

- A tag is in Work when it, or a parent, has a `tag_billing_settings` row of
  any kind (billable, non-billable or grouping), or when it is a top-level tag
  labelled "Work" (and its subtags). Making a tag billable anywhere puts it in
  Work. Insights › tag › ••• › "Move to Work" gives a top-level personal tag
  non-billable settings; "Move to Personal" removes them again (offered only
  while it is non-billable with no client).
- Inside Work: client folders (projects grouped by client id, or by name for
  older rows), then Work tags with no client (Administration). Work is not
  billable by itself: `billable: false` rows stay out of every invoice.
- `src/lib/billing/workTree.ts` builds the tree and `timeKind` (billable /
  non-billable work / personal / untagged). `src/components/tagTree.ts` is the
  picker model shared by the task editor panel (`TagPanel.tsx`, through the
  `SheetPanels` wrapper) and `TagPickerMenu`.
- Picker: Work › first, then personal tags. Work › lists clients, loose Work
  tags, + New client, + New tag. A client lists its projects and + New project
  (creates the tag and an hourly project for that client at rate 0, to be
  priced in Billing). Typing searches every tag, flat, with its path shown
  underneath ("Preproduction · Work › Alder Films › Coast").
- Timeline and task meta show only the last segment ("Preproduction"); the
  full path is in the tooltip. The test-facing label "Edit tag" is unchanged.
- Billing never offers personal tags: Add project only matches existing Work
  tags; a name that is already a personal top-level tag is refused with a
  message rather than silently reused.
- Insights: "Work and personal" section (Work, Billable, Non-billable,
  Personal, Untagged when present), scheduled minutes like the rest of
  Insights; hidden until Work has tags.
- Sample: Administration (non-billable Work tag, no client) with two tasks.

Verified in the preview: picker drill-down Work › Alder Films › Coast, search
"prepro" finds Preproduction with its path, Insights split (this week 2h 30m
non-billable; last week 27h billable, 6h personal), Add project "Travel"
refused. `tsc` clean apart from the two existing test-file errors; eslint on
the new files 0 errors. `src/test/workTree.test.ts` added; its assertions were
checked by running the transpiled module with node, vitest not run here.

Also verified: Studio › Move to Work turns last week's split from 27h work /
6h personal into 30h (27h billable, 3h non-billable) / 3h personal.

Limits: client folders are virtual, so a client with no projects shows as an
empty folder; Move to Work/Personal is only in Insights tag details for now
(not in the Library); a billable project leaves Work only after its billing is
ended.

## Round 5: Work review fixes (Dec 15, late)

Safeguards (the two critical findings first):
- `planNewTag` (workTree.ts) decides every picker creation before anything is
  written. Same name in the right place → reused untouched (no client change,
  no $0/h reset). Another client's project, a non-billable Work tag or a
  personal tag → refused with a reason. New values avoid every tag, archived
  ones and leftover settings rows (`uniqueTagValue`).
- Settings are saved before the tag is added; a failed save adds nothing and
  the picker shows the error. Billing's Add project follows the same order and
  never hands a Work tag that belongs to one client to another.
- `useWorkData` loads billing settings and clients wherever Work is shown
  (pickers, Library, Insights), not only once Billing is opened. A failed
  client load retries at most every 30 s.
- Insights counts `duration ?? 30`, so an explicit 0 stays 0.
- Leaving Work (`canMoveToPersonal`) ignores a client left behind after
  billing ended; it is refused only while something in the tag is billed.

Search and pickers:
- `searchTags` is the one search for the pickers, #tag and //tag: a leading #
  or // is ignored, any part of the path matches, a client's name finds its
  projects then their subtags. "#prepro", "//prepro" and "alder" all work.
- Work has its own full-width row above the two-column personal tags with a
  hairline; clients with no projects are hidden; the search field stays
  visible inside folders. The billing preview archives the week sample's
  personal "Clients" tag.

Library:
- Sidebar: All, Untagged, Work ›, personal tags. Work filters to every Work
  task (`WORK_FILTER`, non-billable included); its chevron opens clients,
  projects and other Work tags. Fullscreen chips: tap Work to filter, tap
  again to open it. The Work filter never becomes a new item's tag.
- Manage tags: Move to Work / Move to Personal on top-level tags, and a quiet
  "Work" marker on tags inside it.

Insights: the split sits inside By tag at its width, titled "Work and
personal · scheduled", zero rows hidden.

Fixed fees (Julien's answer to the open question):
- A fixed charge carries `readyAt` in its JSON. null = booked, not unbilled;
  a date = ready to invoice; missing = a charge saved before this, which stays
  ready so no existing balance disappears. No schema change.
- Hourly work stays automatic. New fixed fees (Add project, new itemized
  charges) start booked. Clients › project shows each charge as
  "Mark ready to invoice" / "Ready to invoice" / "Invoiced"; itemize a fee
  to invoice a deposit or milestone early. `ProjectSummary.waitingMinor` holds
  the booked amount.
- Sample: Field Studio › Harbor, $5,000 as Deposit + Balance, both booked.
  Unbilled stays $3,250; marking the deposit ready makes it $3,000 for Field
  Studio.

Verified in the preview: picker layout, empty clients hidden, "alder" search
inside Work, Alder › New project "Mix" refused (belongs to Field Studio),
"Travel" refused (personal), "coast" reused with pricing untouched, Library
Work folder and filter, "#prepro" in Library, Manage tags Move to Work and
back, Insights split, Harbor deposit ready. `tsc` clean apart from the two
existing test-file errors; new and changed billing files lint clean (the
remaining errors in libraryStore/TagAutocomplete are on lines not touched).
New tests: `workTree.test.ts` (creation conflicts, leaving Work, search) and
the ready-to-invoice block in `billingCalculation.test.ts`; checked here by
running them under node, vitest not run.

## Round 6: projects as a list of charges (Dec 15, night)

- No Fixed fee / Hourly switch on a project any more. A project lists fixed
  charges (quantity × price, ready-to-invoice flow) and hourly rates, plus
  "Time on Coast": Included or an hourly rate. Row summary: "$2,450 fixed",
  "$75/h", "$2,450 + $75–90/h".
- rateType now only says what time on the project itself costs ('hourly'
  charged, 'flat' included); fixed charges count on both. An hourly row only
  counts charges that carry readyAt (written by the charges editor), so items
  left over from an old type switch, never billed, stay unbilled. No schema
  change; old builds ignore charges on hourly rows (shows less, never double).
- Every minute has one price: further hourly rates live on subtags (the
  existing nearest-rate attribution). Invoice drafts take the project's time
  line and its ready charges together.
- Add charge (ProjectCharges.tsx): Fixed amount, or Hourly.
  * First rate, no subtags: becomes the project's own rate, no name asked.
  * Second rate, no subtags: "Add subtags?" names a subtag for each rate and
    creates both; time tagged only with the project keeps the first rate
    (shown as "Other time on …", switch to Included in Edit pricing).
  * Subtags exist: "Assign subtag?" every time: a subtag without its own
    settings, a new subtag, or the project's own time (only while it has no
    rate). Settings are saved before a subtag is created.
- Rate rows open a small editor: change the rate or remove it (the subtag's
  time is then priced like the rest of the project).
- Edit pricing edits fixed charges and "Time on …"; saving gives every charge
  a readyAt (older ones keep being ready). Pricing toggles show keyboard
  focus as an underline, not a box.

Verified in the preview: Coast reads $2,450 + $75–90/h with Color added
through Assign subtag?; new hourly project Interview at $50/h, then Color at
$80/h asked Add subtags? and created Interview › Interviewing and › Color;
a third rate asked Assign subtag? with the project's own time disabled
(already $50/h). Unbilled for Alder stays $2,750. tsc clean apart from the
known test-file errors; billing files lint clean. New tests for mixed
projects in billingCalculation.test.ts, run here under node.

- Printed invoices (all five templates) show the quantity as a number alone
  ("2", "1.5"); hourly rates keep "/h". History's invoice detail in the app
  still reads "2 days × $750".

## Round 7: tag interaction (Dec 16)

One picker everywhere (`TagPicker.tsx`): task editor, Quick Entry's tag,
Focus, Library details, calendar events and Insights all use it
(`TagPanel` and `TagPickerMenu` are thin wrappers).
- Opens on search with focus; then Recent (scored by tasks within a week or
  three of today, open Library items, topped up with top-level tags), a
  divider, Work ›, All tags ›, ＋ New tag. Second line under each name says
  where it sits: "Alder Films · Coast" (Work itself is never spelled out).
- With a tag chosen it reads Change tag, ticks the tag first and ends with
  Remove tag. Arrow keys and Enter work in the list; Escape steps back one
  level before it closes anything.
- ••• on hover per tag: Rename, Add subtag, Move to Work / Move to Personal,
  Billing settings (opens Billing on that client and project, closing the
  task editor), Archive. Picking a tag never changes billing.
- Searching offers ＋ Create tag “…” (when no exact name) and ＋ Create
  project “…”. The project form opens in place: Project, Client (search or
  create, every client including ones without projects), Billing (Decide
  later, Fixed fee + amount, Hourly + rate, Non-billable), Create.
- Decide later: billable, flat, no charges. Nothing is billed; once work
  exists Billing lists it under Needs review ("… of work and no price yet").
  Picker-created projects now start this way instead of hourly at $0.
  Hourly projects at $0 keep the existing missing-rate check.

# suggestions while typing (`TagAutocomplete.tsx`, same search):
- # alone shows recent tags; typing searches everything, spaces included
  ("#Alder Films" finds Coast etc.; space no longer picks anything).
- ↑ ↓ move, Tab picks and keeps typing, Enter picks and saves, Escape leaves
  the text as typed, another # replaces the tag. // still works (one word).
- No match: ＋ Create tag (Enter) and ＋ Create project (opens the form in
  the list). Enter on a new name in Quick Entry now works.
- The list floats above the page (portal, fixed), 300–420px wide whatever
  the field's width, flipping up near the bottom; the editor's title keeps it
  inline.
- Saving without picking (Add button, blur, after Escape) uses
  `splitTrailingTag`: an exact tag name is applied, anything else stays in
  the title. Nothing is stripped any more (Quick Entry, Library, Add task,
  timeline, Focus).
- Quick Entry's tag shows the last name only; clicking it opens the picker
  (Change tag / Remove tag) instead of removing it. The timeline's new task
  shows "Preproduction", not coast/prep.

Verified in the preview: "#coa" lists Coast, Preproduction, Shoot with
context; Tab assigns Coast; clicking the tag opens Change tag with Coast
ticked, Remove tag works; "#Winter Campaign" → Create project → client
"Outdoor Research" (created) → Enter, Enter: task tagged Winter Campaign,
back in the title; Work › shows Outdoor Research; ••• Billing settings opens
Outdoor Research with Winter Campaign "No price yet"; timeline "Scout #prep"
floats a 300px list over the column, Tab shows Preproduction, Enter saves it
tagged; "Call #zzz" + Escape + Enter keeps "Call #zzz"; Escape inside Work
steps back without closing the editor.

Tests: libraryInlineAdd reads the floating list from the document and tag
rows by name (aria-label); new cases for splitTrailingTag, Decide later and
needs-price. Not run under vitest here.

## Round 8: reliability pass on tags (Dec 16)

- Tags and dates in any order: a typed tag stops at an `@`, so
  "Scout #Coast @tomorrow" is Scout, tagged Coast, due tomorrow.
  `src/lib/titleMeta.ts` reads trailing tags and dates when a title is saved
  without picking (Quick Entry, Library, timeline): exact tag names and
  readable dates (today, tomorrow, weekdays = the next one, ISO dates) are
  applied, anything else stays in the title. The @ suggestions list weekdays;
  picking a date with Space keeps the space.
- Enter in # suggestions: exact name → assign and save; partial match →
  assign only; no match → nothing highlighted, Enter explains, Create tag or
  Create project must be chosen (a typo never makes a tag). Escape keeps the
  text.
- One project form everywhere: search, Work › ＋ New project (replaces New
  client) and a client's ＋ New project (client preselected, focus on the
  name). The client list sits in the form's flow; the floating list opens
  where there is room and never runs past the window.
- A new client is only made after the project name is checked, so a refused
  project leaves nothing behind.
- Billing settings: hidden in Quick Entry (its text is not saved yet); from
  the task editor, the editor closes through its own Done routine
  (`spacetime:close-sheets`) before Billing opens.
- Picker: no Change tag heading, four recent tags (three beside a chosen
  tag), Remove tag pinned at the foot, larger search, never taller than the
  window, ••• only on hover, right click or long press.
- ESLint no longer sees the backup (now `.tsx.txt`).

Verified in the preview: Scout #Coast @tomorrow → Library item tagged Coast,
due Tomorrow; "Location scout @fri #coast" → Coast, due Friday; "#coats" +
Enter → stays, with the hint; Work › and Alder Films › New project open the
same form (Alder Films filled in); Coast + new client Zed Co → refused, no
Zed Co in Clients; Billing settings from the editor → editor closes, Billing
on Alder Films; timeline "Edit #Spring" → Create project → client "fie" →
Field Studio → Create: task "Edit" tagged Spring, client list fully visible.
tsc clean apart from the known test-file errors; changed files lint clean;
titleMeta/workTree/billing tests pass under node (vitest not run here).

## Round 9: hierarchy through type and space (Dec 16)

Tokens (schedule.css, on every .paper-library surface: Billing, Clients,
History, Insights, Archive, Library): title 32 regular; section heading 15
medium grey; content 19; secondary 14 grey; money 16 mono. Sections 52px
apart, heading 14px above its content, rows 48px, nesting 24px. Phones: title
28, content 17, sections 44. Applied as one block at the end of the file, so
the older per-page rules stay underneath and can be retired later.

- Client page: Unbilled is a summary (small label, 28px amount); Projects and
  Recent invoices headings carry their action on the right (＋ Add project,
  View all ↗); no rule under headings, hairlines only between rows; an
  expanded project is indented 24px, the ••• hangs in the right margin so
  amounts keep one right edge (inline under 760px); Edit pricing moved into
  •••; the rate is no longer repeated: "Time on Mix" only shows beside other
  charges, as "Hourly" or "Other time"; "Included" reads as a word, not money;
  subtags inside a project are secondary rows with no second indent.
- Whole amounts drop .00 in the interface (`formatMinor`); the invoice editor
  and preview keep cents (`{ exact: true }`), as do the PDF templates.
- Keyboard focus on .paper-library surfaces is a soft tint, not a box.
- Archive/tag history: day headings are section headings (no rule), 48px
  between days, durations share the day total's right edge and row actions
  appear over them on hover.
- Insights: tag names at content size, durations 14; the Work split is a small
  section with indented sub-rows.
- Library: rows at content size; "Tags" and "Filters" use the heading style.

Checked in the preview at 1512–1568px wide: Billing, Clients, a client (Field
Studio, Alder Films with Coast open: 24px indent, amounts on one edge),
History, an invoice, Insights, Archive (hover), Library. Not checked yet:
phones and dark mode.

## Round 10: Billing at desktop size (Dec 16)

- Page up to 1200px (was 880). From 1100px wide: client names 22, section
  headings 17, amounts 19, secondary 16, navigation 16, totals up to 48;
  56px side padding so the hanging ••• has room. Below 1100px the Round 9
  scale applies.
- Overview: the summary row is gone. Unbilled and Outstanding are two
  columns, each headed by its total (48px) with the label and controls
  beneath; one column below 1100px. Drafts and Needs review follow.
- Client details: name, email and Unbilled on the left (sticky), Projects and
  Recent invoices on the right.
- History: a table from 900px (Client, Invoice, Issued, Status, Amount, with
  a fixed amount column so header and rows share one grid); two lines per
  invoice on narrower screens.
- Invoice editor: wider line columns at desktop size; amounts in ink.
- Still no cards, fills or vertical rules.

Checked in the preview at 1881px (overview with Alder Films open, Clients, a
client with Coast open, History with column positions measured, invoice
editor) and at 820px in a frame (overview stacked, History two-line).

## Open risks

- Tests have never executed; expect a few assertion fixes on first run.
- The SQL has not been parsed by Postgres. Review `billing_check_lines` client
  key matching, the `private` schema grants and trigger interplay first.
- Reconciliation dry run (B3.2) and its script are not written yet.
- `delete-account` and `scripts/refresh_common.py` allowlists do not yet list
  the six new tables (needed before the migration ships).
- Old builds would show a voided v2 invoice as still owed (safe direction:
  its work is not rebilled by them).
- Legacy InvoiceGenerator still exists behind Options → Tags, clients and
  invoice history; it uses the old calculation for its own lines and should
  be removed once the new editor is accepted.

## Next step

1. Run `./scripts/billing-verify.sh`, fix failures. 2. Replay schema into a
disposable database, run `supabase/pending/client_invoicing_ledger_test.sql`,
then write the Supabase repository against the functions and the
reconciliation dry run. 3. D: due date on templates, row-aware pagination,
Minimal default. 4. E: effective rate in project detail.

## Round 11 — Project pricing, edited in place

Opening a project on the client page now shows how it is charged and lets you change it there. One screen, one interaction model.

- **Head row:** `Coast  $2,450 + $75/h` (fixed total plus the hourly rate or range).
- **Fixed charges:** a table with Qty / Unit / Rate / Total. The foot row holds ＋ Add charge and the total.
- **Hourly & included work:** one row per subtag plus "Other time" (the project's own time). An empty rate means Included; a rate means hourly. ＋ Add subtag creates the tag and its rate together.
- **Fields:** every value is a field that looks like text until hovered or focused. The unit arrow and the × remove control appear only on interaction.
- **Saving:** Save changes / Cancel appear only once something differs from what is saved. Financial changes are never saved on blur.
- **Readiness:** each saved charge shows Ready to invoice, Invoiced, or a "Mark ready to invoice" button, which saves at once. New charges start booked. Saving keeps each charge's existing `readyAt`; legacy charges without the key are treated as ready, as before.
- **History:** invoices keep their stored line amounts, so later pricing changes don't alter them.
- **Removed:** Edit pricing (button and ••• item), the separate editing state, permanent underlines, the explanatory paragraph, repeated `Coast › Preproduction` paths, and the separate Subtags list (SubtagItem deleted).
- **Phones:** headers hide; each charge reads `2 Days × $750 … $1,500`.
- **Code:** `src/components/billing/ProjectCharges.tsx` (rewritten), `ClientsPage.tsx`, and the `.paper-pricing` / `.paper-inline` CSS in `src/schedule.css`. `BillingSetup` PricingEditor is still used by TagBillingSection.

Checked in the preview: edit qty → Save/Cancel appear and Cancel reverts. Edit a rate, add a subtag with a rate, then save: the head row updates and the save bar clears. Add a charge (booked), then mark it ready: Unbilled rises by its amount. Remove a charge and save: the others keep their readiness. Desktop at 1025px and phone at 390px. tsc clean (only the 5 known test-file errors); eslint 0 errors.

### Round 11b — Projects on Billing open their pricing

- On the Billing overview, each project in an opened client is now a link (`Coast ›`). It opens that client's page with the project expanded and scrolled into view, ready to edit. A priced subtag such as `Coast / Preproduction` opens its parent project.
- Under each project, the lines now read `Time` and the charge description (falling back to `Fixed fee`), so the project name isn't repeated.
- Project problems in the Review list link the same way.
- (Superseded in Round 13: the back control always reads "‹ Clients".)
- The client view now carries its own project tag (`{ kind: 'client', id, tag?, back? }`) in place of the overlay's `focusTag` state. That state could stay stale and reopen a project later.

## Round 12 — Custom units, plain charges, compact status

People teach Spacetime their own words for units just by using them. There is no unit list to set up or manage.

**Units** (`src/lib/billing/units.ts`, `src/components/billing/UnitField.tsx`)
- `ChargeUnit` is now free text, checked by `validateUnit`: at most 24 characters, at least one letter, letters/numbers/spaces and `. ' / & ( ) -`. `''` means no unit. The older codes `hour/day/rental/item/fee` are still read exactly as before.
- **Wording:** `unitText` puts only known words in the plural (hour, day, half day, week, month, item, fee, rental) and keeps the user's capitals. Everything else shows exactly as typed: "3 Session", "3 Rounds", never a guessed "s". A unit is a label only: amounts are always quantity × rate.
- **The field:** a text field. Clicking selects it so you can type over it. Suggestions are this account's units, most used first, then most recent, then the starter words Hour, Day, Item. "Rental" is no longer a default.
- **Duplicates:** suggestions merge on `unitKey` (capitals, extra spaces and known plurals), so "Day", "day " and "Days" appear once. What you type is kept as typed, so you can fix a unit's capitals.
- **Keys:** ↑↓ move through suggestions, Enter or Tab confirms. Escape closes the list; a second Escape restores the unit.
- **Account scope:** suggestions are drawn from the billing store (project charges, issued invoices, saved drafts). That store holds only the signed-in account's data and is cleared on sign-out, so nothing crosses accounts and nothing new is stored. One older `fee`/`item` charge isn't counted as vocabulary (it was a default).
- **Removed:** the hardcoded unit lists in `ProjectCharges.tsx`, `BillingSetup.tsx`, `InvoiceSheet.tsx`, `projects.ts` and `lineFormat.ts`.
- **Where units are kept:** `projects.ts` keeps units as written (a missing unit is now `''`, not `'item'`). `draft.ts` carries them, writes `quantityText` as "1" for a plain line, and `validateDraft` checks them. `repository.ts` stores `''` as no unit; tracked time is always `hour`.
- **Printing:** `lineFormat.ts` prints a typed unit with its number ("3 Rounds"). Tracked hours and the older codes still print the number alone, so existing invoices render exactly as before. The quantity cell no longer wraps (all five templates).

**Pending migration** (`supabase/pending/…client_invoicing_ledger.sql`; edited, **not executed**)
- `invoice_items.unit` now allows checked free text (1–24 chars, trimmed, no control characters, at least one letter) instead of the five codes.
- `billing_check_lines` rejects bad units.
- `billing_issue` stores `hour` for time lines and, for other lines, the unit with spaces tidied, or NULL when empty.
- `client_invoicing_ledger_test.sql` adds a custom-unit issue (Half day / Mile / no unit; checks unit kept, NULL, total 1134.00) and a rejected unit "12345".

**Plain charges**
- New charges start at quantity 1 with no unit.
- One charge with no unit shows only its total. Quantity, unit and rate stay in the row out of sight and appear on hover or focus.
- In the editor, one older `fee`/`item` reads as plain; if saved, the code is simply dropped.

**Status** (beside the name)
- `Booked` (agreed, not unbilled) ↔ `Ready` (counts as unbilled) switch both ways with a click and save at once.
- `Invoiced` (all of it billed) locks the row: fields are read-only and there's no remove.
- A charge on a saved draft stays Ready (locked) until the draft lets go, so the draft never points at a booked charge.
- Saving can't lower a quantity below what's already invoiced.

**Fixed along the way:** after saving a new draft that had a note, InvoiceSheet still showed it as unsaved, and the next save reused its request key ("This request was already used for a different change"). It now remembers the saved note and starts a new key after each successful save.

**Checked in the preview:**
- Units Session, Mile, Deliverable, Half day and Rounds; Rounds suggested on a different client.
- Totals: $800 + $84 + $450 + $400, and Unbilled $2,234.
- Booked ↔ Ready, and the draft lock.
- The draft saved and resumed with its units; the printed preview shows "2 Half days", "120 Mile", "3 Session", "2 Deliverable", with "5" for hours.
- Older units still read "2 Days", "1 Rental".
- The preview keeps no data across page reloads, so I checked that units survive storage with `src/test/chargeUnits.test.ts` (14 pass, using the node harness) and `src/test/invoiceLineFormat.test.ts` (needs vitest).
- tsc clean apart from the 5 known errors; eslint 0 errors on the changed files.

## Round 13 — Complexity follows the project

The interface grows with the pricing: billing a $500 project takes one line, and a production with ten charges and hourly subtags still gets the full table.

**One plain charge, no hourly work, no subtags:**

    Dog Food                       $500  ···
    Fixed fee · Ready to invoice
    ＋ Add charge                  (when opened)

- **The amount:** edited where it is shown. Typing a price on an unpriced project creates its charge. Save/Cancel appear once it changes; Enter saves and Escape puts it back.
- **The charge's own name** ("Project fee") stays hidden and out of messages. A project's only charge may have no name (invoices use the project's name). It is named "Project fee" when a second charge is added.
- **Status** sits on the line beneath: Booked, Ready to invoice or Invoiced, with the same rules as Round 12.

**Shown only when used**
- **Qty / Unit / Rate headings:** only once a charge is itemized (quantity other than 1, or a unit). Otherwise rows are name + status + total, with no reserved columns. Quantity, unit and rate open inside a row while it's being edited.
- **Subtotal:** only with two or more charges.
- **"Fixed charges" title:** only when hourly work is shown too, or the charges are itemized.
- **Hourly & included work:** only once there's an hourly rate or a subtag.
- **The ··· menu:** now always visible. It offers Add subtag and, when there's no hourly work yet, Add hourly rate (opens the project and focuses Other time). Asking for hourly and closing without a rate returns to the one-line view. The inline ＋ Add subtag is gone.

**Client column**
- Name, email and address are edited in place and save when you leave the field (Enter for one-line fields, Escape reverts; an empty name keeps the old one). The Edit button and contact form are gone.
- Email shows as text until clicked: an email field at rest drew 1Password's inline icon on every client page.
- **Create invoice ↗** under the Unbilled amount opens the invoice for that client (one per currency).

**Navigation:** the back control on a client always reads ‹ Clients.

**Code:** `ProjectCharges` now renders the whole project (head row, status line, body, save bar) and takes `open`, `onToggle`, `onOpen` and `renderMenu`. `ProjectItem` is a thin wrapper, and `ProjectMenu` lists the pricing actions above Change client / Make non-billable. Currency affixes use the currency's own symbol (`currencySymbol`), not a fixed "$". New `MoneyField` reads "2,450" at rest and shows what was typed while editing.

**Checked in the preview:**
- Dog Food at $500: one line. Booked → Ready to invoice took Unbilled from $500 to $1,000, and $500 → $650 + Enter took it to $1,150 with status kept.
- Add hourly rate, close: back to one line. Add hourly rate, $80, Save: "$500 + $80/h".
- Harbor (two plain charges): no columns, names in full, subtotal shown, details open while a row is edited.
- Mix (hourly): hourly section shown. Coast keeps its full table.
- Client rename saved and shown in the list; back reads ‹ Clients from a Billing project link.
- tsc clean apart from the 5 known errors; eslint 0 errors.

### Round 13b — Tidier charges, "Upcoming"

- **Wording:** the not-yet-billable status reads **Upcoming** instead of "Booked": Upcoming ↔ Ready, then Invoiced. Stored data is unchanged (`readyAt: null`).
- **Status position:** status sits in its own slot after the name, so it lines up from row to row. When an itemized table is narrow (a container query at 760px), status goes under the name on every row and the columns tighten, instead of names being cut off or one status wrapping on its own.
- **One total:** the project's head row is the total and follows edits while open. The separate subtotal is gone, and "fixed" no longer trails the amount ("$240", "$2,450 + $75/h").

## Round 14 — Invoices organized by project

A client can hire you for several unrelated productions in a month, so projects are the main structure of an invoice, and of Billing.

**Model** (`src/lib/billing/groups.ts`)
- **Which project a line belongs to:** the outermost billing project above its tag, so a priced subtag (coast/prep) sits under its project (coast). Lines with no project sit under "Other", last.
- **Display rules** (`groupedRows`):
  - Several projects: each gets a heading with its subtotal.
  - One project: its name appears once, with no subtotal.
  - A project whose only line is itself ("Mix" with one hourly line) shows as one row.
  - Invoices with no projects read as before.
- **Amounts:** grouping only orders and labels lines; amounts never change.

**Invoice editor**
- Create invoice includes every eligible project.
- Each project has a checkbox; unticking one leaves it off this invoice and unbilled for later ("Dead Mans Tales stays unbilled for a later invoice"). Validation, the total, the preview, saved drafts and issuing all use only the included projects.
- **Add line to Coast** adds a manual line inside that project, tagged with it. **Add line outside projects** adds one under "Other".
- **Project names when issued:** `snapshot.groups` records each project's name as it was then (snapshot is JSONB, so no migration change is needed). If a tag is renamed later, the issued invoice keeps its sections.
- **Fallback path (before the migration):** manual lines are left untagged. The older tables would read a tagged flat line as an older fixed-fee invoice for that project and hide its charges. Until the ledger is live, they show under "Other" in History.

**Preview, PDF, History**
- All five templates (and so the PDF) and History's invoice detail render the project headings and subtotals (`invoice-templates/invoiceRows.tsx`).
- Invoices without `snapshot.groups` are grouped by their lines' tags with today's names.
- A plain charge (one, no unit) prints as its amount only: no "1", no repeated rate.

**Billing overview:** an open client shows its projects (subtags counted in their project), then Create invoice.

    Alder Films        $2,890
      › Coast          $2,750
      › Dead Mans Tales  $140

Opening a project shows its lines (its own time as "Time", subtags by name), its completed work, and **Edit Coast pricing ↗** to its client page. The open client's one-line project summary is hidden, since the rows replace it.

**Checked in the preview:** Alder Films with Coast plus a new "Dead Mans Tales" (Potato $100, Celery $20, Dead racoon 1 Rental $20, all Ready):
- Overview: $2,890 → Coast $2,750 / Dead Mans Tales $140.
- Editor: two sections. Unticking Dead Mans Tales took the total to $2,750 with its note. "Drone permit" $150 added inside Coast made Coast $2,900 and the total $3,040.
- Preview: "Coast $2,900.00 · … · Drone permit $150.00 · Dead Mans Tales $140.00 · Potato $100.00 · Celery $20.00 · Dead racoon 1 Rental $20.00".
- Single project (Field Studio · Mix): one row, no checkbox or subtotal.
- History renders older invoices as before.
- Tests: `src/test/invoiceGroups.test.ts` (6) pass; the updated plain-line case is in `invoiceLineFormat.test.ts` (needs vitest). tsc clean apart from the 5 known errors.

## Round 15 — Calm charge rows (layout never depends on focus)

**The bug:** clicking Upcoming focused the row, which revealed the quantity/unit/rate fields. That moved the status out from under the cursor before the click finished.

**The rule now:** focus never changes layout. Every row is Charge · Status · Amount, in fixed columns:

    Deposit              Upcoming     $2,500   ···
    Balance on delivery  Upcoming     $2,500   ···
    Location days                     $1,500   ···
      2 Days × $750
    New charge                      $ Amount
    ＋ Add charge

- **Status:** a fixed column. One click toggles Upcoming ↔ Ready and saves at once. It's underlined on hover only. No banner appears (a banner pushed the page down); the word itself and Unbilled confirm the change.
- **Amount:** the rightmost amount is the field for a one-off charge. Empty fields always show a faint line and a placeholder ("New charge", "$ Amount"). Tab order is name → amount → status → ···.
- **Quantity × rate:** only on rows that use it, chosen from the row's ··· menu ("Add quantity & unit"; "Use one amount" goes back and keeps the total). "Remove charge" is in the same menu, which appears on hover without moving anything. A one-price project offers "Add quantity & unit" in its own ··· menu.
- **Alignment:** once any row is itemized, every row reserves the same detail slot so statuses line up. Below about 760px of table width, details take their own line under the name on every itemized row, so long names aren't cut off.
- **Project head:** a small disclosure chevron and no underline. Charge names are a step smaller than the project's. The head amount is right-aligned and follows edits.
- **Save** sits right under Add charge.

**Checked in the preview (positions measured):**
- Status, amount and row height are unchanged when the name is focused, when the amount is focused, and when status is pressed. Every row stays 48px.
- Upcoming → Ready saves immediately.
- A new charge focuses its name, and Tab goes Charge → amount.
- Itemizing "Location days" as 2 Days × $750 gives $1,500, and the head reads $6,500.
- tsc clean apart from the 5 known errors; eslint 0 errors.

## Round 16 — One-column client page; PDF pagination

**Client page:** one column. The client's name, email and address sit on the left of a header band, with Unbilled and Create invoice ↗ on the right; projects get the full width below. On phones they stack.
- Every charge fits on one line ("Cinematography · Ready · 2 Days × $750 · $1,500"), and names aren't shortened.
- All amounts share one right edge: charge amounts, hourly rates and the project price. Each row's ··· hangs in the margin like the project's.
- Hourly rows use the same size as charges and match their 48px row height.
- An empty hourly rate reads "Included", with no "$ … /h" and no line under it (a Round 12 rule had leaked onto those rows).
- Project heads have no button background on hover.

**PDF pagination** (`src/lib/invoicePages.ts`, used by `src/lib/invoicePdf.ts`)

The export used to slice one tall image every 792pt, so the footer of INV-2026-001 was cut through a line and spilled onto page 2. Now:
- **Breaks** fall only between table rows and between blocks of text, never through them. A project heading moves with its first line, and "TOTAL DUE" keeps its amount (text closer than 14px stays together).
- **Slightly long:** an invoice up to 10% longer than a page is fitted onto that page (at 91–100% size) instead of leaving a lone footer on page 2. The template's bottom padding doesn't count toward the length.
- **Longer invoices** continue with a 48pt top margin. Every page keeps a 36pt foot margin, and multi-page invoices print "INV-… · Page n of N" there.
- **Review warning:** before issuing, Review lays the invoice out at the PDF's own width and plans it the same way. It says "Runs to N pages…" or "…fits it onto one page at 93% size".
- **Not yet:** column headings aren't repeated on continuation pages.

**Checked:**
- In the preview, the real export code ran on a synthetic 45-line, three-project invoice, with jsPDF's save intercepted so nothing was downloaded. It produced 3 pages, every break fell between rows, the Dead Mans Tales heading stayed with its first line, and the total and note ended page 3.
- `src/test/invoicePages.test.ts` (5) passes, including a block taller than a page (that case had stopped after page 1; fixed).
- Client page: all seven amount right edges measured equal.
- tsc clean apart from the 5 known errors; eslint 0 errors.

## Round 17 — Charges as a table

    Fixed charges     Status   Qty  Unit     Rate    Amount
    Cinematography    Ready      2  Days     $750    $1,500
    Equipment rental  Ready      1  Rental   $450      $450
    Test                                                $50

- **Columns:** every row has the same columns in the same place, under faint headings, with no "2 Days × $750" cluster.
- **One-off charges** leave Qty, Unit and Rate blank (no lines). Their amount is typed in the Amount column. Faint "Qty / Unit / Rate" hints show only on the row being pointed at.
- **Itemizing:** typing a quantity, unit or rate itemizes that row. Its amount becomes Qty × Rate, starting from the amount it had ($50 → 3 × $50 = $150). No menu is needed: the row's ··· menu is gone, and a quiet × in the margin removes a charge.
- **Narrow tables** (under 640px) show Charge · Status · Amount; an itemized row adds Qty · Unit · Rate on a second line. On a narrow table a one-off charge can't be itemized in place yet.
- **Checked:** typing 3 into Test's Qty gave 3 × $50 = $150, the head went to $2,600 + $75/h, and the row stayed 48px. tsc clean apart from the 5 known errors; eslint 0 errors.

## Rollout guide, Phases 0–3 (Dec 16)

Following `docs/REDESIGN_MIGRATION_GUIDE.md`. No external changes were made: no push, no hosted reads or writes, no build distributed.

- **Billing modes** (`src/lib/billing/mode.ts`). The default is **read-only**: every billing write (pricing, readiness, clients, invoice style, issuing) is refused before any request is made. **legacy** applies only with `VITE_BILLING_MODE=legacy`. **ledger** applies only with `VITE_BILLING_MODE=ledger` *and* an available repository. In ledger mode the old invoice tables are closed, and a failed ledger issue never falls back to `createInvoice`. The sample accepts `&billing=read-only|legacy|ledger`.
- **View-only UI.** A banner reads "View only. Billing changes and invoicing are paused…". Create invoice, Add project, Add charge, the project ··· menu and remove buttons are hidden. Pricing and contact fields are read-only, and statuses show as text. This was checked in the sample.
- **Account epoch** (`src/lib/accountEpoch.ts`). After an account switch, billing, client and invoice-style loads drop late responses from the previous account.
- **Leave guard.** Leaving the billing pages with unsaved pricing asks whether to keep editing or discard.
- **Account deletion.** In the pending SQL, `billing_delete_account_ledger(uuid)` (service role only) removes one owner's ledger in a single transaction: reversals, payments, allocations, drafts and issued invoices. `delete-account` calls it first and stops if it fails, so issued-invoice guards and restrictive foreign keys can't leave an account half deleted. A matching block was added to `client_invoicing_ledger_test.sql`. **Not run**: no Postgres here.
- **Data tools.** `scripts/data-snapshot.mjs` is read-only, refuses hosted targets unless the project is named, and hashes secret columns. `scripts/data-compare.mjs` compares per table and per owner, and exits 1 on any unexplained difference. It has 9 tests, all passing.
- **Lint baseline** in `docs/LINT_BASELINE.md`. Compared with release 30: 0 errors introduced and 22 resolved.
- **Still open for Phase 3:** the Supabase ledger adapter, a server-enforced capability policy, the legacy reconciliation dry run, and the schema rehearsal (all need a disposable Postgres). Vitest and `vite build` must run on the Mac.

## Mac continuation, December 16

- **App verification.** The full Mac run exposed a legacy-mode flag regression. Vite needed the direct `import.meta.env.VITE_BILLING_MODE` reference. With that corrected, all 548 Vitest tests pass, including the 59 handoff checks, and TypeScript and the build pass. The 22 release and data comparison tests pass. Scoped lint is clean for the files changed in this continuation. Repository lint still reports the 251 errors and 106 warnings from the baseline when private rehearsal dependencies are excluded.
- **Database rehearsal.** The local Supabase CLI is installed, but Docker and a local Supabase stack are unavailable in this session. The cached PGlite package supplied an in-process PostgreSQL engine. I replayed the relevant historical task and billing migrations into a fresh database and restored a second database populated with synthetic tasks, Library details and old paid and unpaid invoices. The pending ledger migration and its rollback-only SQL checks passed on both. The stored fields, IDs and legacy totals matched before and after. Run the same local check with `node .migration-private/postgres-rehearsal/check.mjs` on this Mac. Mock auth roles and claims stand in for Supabase, so this covers SQL behavior and owner isolation under those roles. PostgREST, Storage, edge functions, complete migration history and concurrent clients still need a real local Supabase rehearsal.
- **Pending ledger fixes.** The SQL now parses. Authenticated ledger reads have explicit grants. The ledger RPCs require explicit enrollment, and owner-level transaction locking serializes reservations and retries. Issuing checks the saved draft revision and client identity. Time lines check the nearest project settings and exclude group containers. Fixed charges check readiness and retain fractional quantities in the allocation calculation. SQL checks cover denied enrollment, stale drafts, fixed-charge readiness and fractions, immutable invoices, retries and service-role-only ledger cleanup. This access gate controls the ledger RPCs. Compatibility protections around writes by older billing clients still need work before enrollment.
- **Cleanup.** The account-deletion edge function ignores only the exact PostgREST missing-RPC response for the new ledger function. Other failures stop its database cleanup and surface a retriable error. The database ledger cleanup passed under the simulated service role. The complete edge-function workflow and storage cleanup still need integration tests.
- **Reconciliation.** `node scripts/reconcile-legacy-invoices.mjs <snapshot.json> <new-private-report.json>` reads a saved snapshot offline and writes a private discrepancy report. It reports exact subtotals and totals by owner, client, currency and status. It flags ambiguous attribution for review without assigning tasks or changing invoices. Verified on the restored synthetic data and a separate mismatch fixture. Actual-account reconciliation and owner review are pending. The snapshot command now pages billing operations in stable composite-key order and fails on storage listing errors rather than returning a partial listing.
- **Release state.** Phase 0 evidence stands. Phase 1 local checks are complete with inherited lint findings recorded. Phases 2 and 3 have limited local database evidence. The remaining steps are a disposable full Supabase rehearsal, the persistent repository and older-client safeguards, actual-account reconciliation at the appropriate checkpoint, and native upgrade tests. Billing remains view-only in the default candidate. The pending SQL and edge function remain local.

## Release readiness recheck, December 16 evening

- **Current redesign.** Rechecked the tree after the natural-language capture, grouping, and Library changes. Fixed a missing due-date field and obsolete schedule-rail props in existing test fixtures. All 567 app tests and 22 release and data tests pass. TypeScript and the production build pass. The built 92-asset manifest passed the release asset scan, including the owned project URL, cache worker, and sample exclusions. The production build here is a local web artifact. No signed packages or uploaded builds were produced.
- **Recovery.** The private source snapshot `20261217T025230Z` restored 156 changed paths from the current checkout, matching all the captured file hashes. This includes the application changes and pending SQL as tested. Use this checkpoint for the next local backup or candidate pin.
- **Billing compatibility.** The pending migration now allows direct invoice and invoice-line writes only until the account is enrolled in the ledger. Enrollment keeps those writes closed when the ledger is paused. Legacy invoice reads remain available. SQL checks passed on fresh and restored synthetic databases, including invoice and line writes before enrollment, blocked writes after enrollment or pause, preserved historical totals, and retries through the ledger. Pending legacy pricing and UI compatibility, real concurrent requests, PostgREST, and native upgrades still need verification. Drain any in-flight legacy writes before enrolling an account.
- **Next milestone.** Verify task sync on the signed-in review and an isolated Mac/iPhone pilot with billing view-only if the pilot scope is approved. The ledger requires a disposable Supabase instance for full replay and API checks. Docker and a local stack remain unavailable here. Continue that work in parallel with the pilot preparation. Keep ledger activation and public publication separate from the pilot.

## Earlier invoices: Phases 2–3 of the legacy handoff (Dec 17)

Following `Spacetime-Legacy-Invoice-Handoff.md`, steps 1–3. Synthetic data only. No real records were read or written, billing writes stay off and no native build is pinned.

- **Proposed calculation** (`src/lib/billing/earlier.ts`). Open earlier lines *hold* the work they might cover until the owner decides. Each source splits into billed + reserved + excluded + held + available. Rules:
  - Excess hours are reported and never credited.
  - Drafts never resolve a hold.
  - A different client or currency is rejected, not offset.
  - Fixed fees are held only by fee lines, and only when they were ready by the invoice date.
  - Decisions: close a reviewed set (with exceptions), match minutes, a line without work, release or exclude. A close covers only the reviewed revision; later changes are set aside for review.
- **Opt-in.** `src/store/earlierWorkStore.ts` defaults to `baseline`, so Billing keeps the current calculation. Only `&scenario=earlier-invoices` uses `proposed`. `useEarlierContext()` feeds both.
- **Review screen** (`src/components/billing/EarlierReview.tsx`). Needs review shows one row per client, project and currency. The page shows:
  - the original invoices, lines, dates and paid status;
  - the work that may be on them;
  - Close earlier work, Match work and Decide later, each with a live preview of before and after, plus undo.
  Confirm buttons are disabled: nothing is saved.
- **Partial claims** now read "1h completed · 15m available".
- **Offline report.** `node scripts/reconcile-legacy-invoices.mjs <snapshot> <new-report> [--summary <new-summary>]` and `--write-sample <new-path>`.
  - It writes a private report and a shareable summary with no names, numbers, tags or IDs.
  - It shows each project's numbers before and after, with reasons.
  - Coverage is reported as unavailable when tables are missing.
  - `reconcileLegacyInvoices()` is unchanged; the private Postgres rehearsal relies on its exact output.
- **Comparison:** `docs/EARLIER_INVOICES_COMPARISON.md`.
- **Checked:**
  - tsc: exit 0. eslint: 0 errors.
  - `earlierWork.test.ts`: 25/25 in the quick runner (vitest still to run on the Mac).
  - Report tests 12/12; data-compare 9/9.
  - Embedded Postgres rehearsal: fresh and populated+restored both pass, including the pending SQL and the account-deletion check.
  - Browser: the scenario shows Unbilled $622.50 + ¥24,000. Closing with two exceptions previews $600 → $850, 22h closed and the deposit still held. A partial match leaves 2h of the line open. The standard sample still shows $3,250.
- **Not done:**
  - persisting decisions (step 4);
  - History: "Download original" vs a labelled reconstructed copy (step 5);
  - the "Earlier work" disclosure inside a project;
  - fee matching;
  - blocking writes when a v2 row is missing its version (detected, not yet shown).

## Billing continuity (Dec 17)

Follows `Spacetime-Billing-Continuity-Claude.md`, which supersedes the manual-review direction; saving decisions (step 4) is paused. Synthetic data only. No real records were read or written, billing writes stay off and no native build is pinned.

- **Labels** (`src/lib/billing/labels.ts`, `useBillingLabels`). One helper for billing text. It removes `//` and `#` markers and the containers above a project, and reads generated "Name | Item" or reversed "Item | Project" wording only when it matches the line's own tag. Typed text, literal pipes, URLs, `AC//DC` and `#1 camera` are kept as written.
  - Used by Billing, Clients and project pricing (`useTagLabel`), new-draft defaults, review, invoice tables, the PDF and Insights tag detail.
  - Issued snapshots keep their exact words.
  - Display only: no writes, and grouping and math still use raw tags.
- **Reconstructed copies.** An earlier invoice without a saved document downloads as "Download reconstructed copy". The copy is labeled as reconstructed and leaves out today's terms, instructions and client address. History notes "payment date not recorded".
- **Currency fix.** The fixed ×100 conversions in History, Clients, Drafts, invoice totals, the payment check and fee totals showed ¥72,000 as ¥7,200,000. All now use `storedToMinor` and `minorToStored`.
- **Automatic comparison** (`src/lib/billing/continuity.ts`). Pure and read-only.
  - Each project's earlier hours are compared, as an aggregate, with its completed work up to the last earlier invoice.
  - Fees match one charge each, never by amount alone.
  - Questions are asked only when money depends on the answer.
  - A failed or partial load never shows work as available.
  - An `established` input flags backdated changes instead of absorbing them.
  - Selected by `earlierWorkStore.model = 'automatic'`, sample-only. Drafts never take tasks for the earlier balance.
- **Check-ins integration.** Work archived through a check-in (`archiveReason: 'archived'`) is excluded from billable time. Each split or step it schedules counts once as its own task. Both are covered by tests.
- **Report.** `reconcile-legacy-invoices.mjs` now:
  - carries recorded rates through (the synthetic writer emitted 0 before);
  - adds the automatic result and a code-derived release 30 reference for each project;
  - with `--compare-cases`, writes the three-way table.
- **Sample.** `?preview=billing&clock=sample&scenario=continuity` is the clean everyday view, and `&scenario=continuity-exceptions` shows the questions. Both are view-only.
- **Checked:**
  - Calculation tests in the quick runner: labels 7/7 and earlier-work 25/25; continuity 21/22 on the Mac, where the one failure is a matcher the quick runner lacks (it passes in the cloud runner).
  - Script tests 24/24; two report runs identical apart from timestamps; embedded Postgres rehearsal passes.
  - tsc clean apart from the other session's in-progress check-ins files; eslint shows only the inherited BillableTimeBreakdown error.
  - Browser: the normal demo totals $3,250. Continuity shows $3,300 + ¥12,000 with no questions. Exceptions shows $600 with two questions, and answering the deposit question gives $1,100. Phone width (390px) has no overflow. A reconstructed-copy download works, and totals are unchanged after History, the download and two reloads, with no requests leaving the page.
- **Not run:** vitest, the full suite and `npm run build` (Mac only), and a look at the downloaded PDF file itself.

### Review fixes (Dec 17, afternoon)

After the independent review (638/639 tests and the build passing on the Mac):
- **Double-counting fixed.** A name-only earlier invoice next to an id invoice made two pools over the same work. Pools are now one per project and currency. Regression tests cover the $400 and $800 cases.
- **Available equals invoiceable.** `DraftLine.opening` draws on the earlier balance by its key. Validation caps it, and the memory repository records `openingAllocations`, which `ledgerFromInvoices` and continuity deduct once.
  - The July-only filter bug is fixed (it subtracted a balance the filter had already left out).
  - Tests: BarnBuild $800, July $400, Mill $200 and Pier $300 drafted exactly; 2h reserved leaves 6h; over-drafting is refused.
  - The pending server SQL still refuses earlier-balance lines.
- **Fees.** A fee ready after the invoice, or repriced since, now asks first and holds the amount. Covered by regression tests.
- **Interface.**
  - Questions show their reason first, and a time question lists the tasks behind it.
  - "Set up in Clients" appears only for setup issues.
  - Answers can be changed.
  - Review details in the automatic model is a new view that uses the main screen's calculation. The old Close/Match screen remains for the manual experiment only.
- **Stale test.** `libraryDetails.test.tsx` now expects the saved title in Library lists.
- **Checked:**
  - Quick runner on the Mac 64/65, where the one failure is a matcher it lacks. Script tests 24/24; tsc clean apart from check-ins; eslint shows only the inherited error.
  - Browser: questions with reasons, changing an answer ($1,100 → $600), Review details showing 9h − 6h = 3h. With `&billing=ledger`, the draft equals what's shown ($3,300), and issuing leaves Alder at $0 unbilled and $4,700 outstanding.

## Earlier balances on the server, end-to-end checks, account comparison prep (Dec 17)

- **Server.** The pending ledger SQL adds:
  - the `billing_earlier_balances` and `invoice_balance_allocations` tables;
  - `billing_establish_balance`, which recomputes the limit from the owner's records and sets each balance once;
  - `balance` on time lines, with locked, capped reservations; reserve, issue, void, discard and retry all supported;
  - a block on task claims inside a balance, and exclusion of check-in archived work;
  - account deletion covering both new tables.
  The 20+ checks in `client_invoicing_ledger_test.sql` pass in the embedded Postgres, fresh and populated-plus-restored. A deliberately broken assertion fails as it should.
- **End to end** (`src/test/billingEndToEnd.test.ts`, 10/10). Shown equals drafted equals issued for four date filters on both synthetic accounts. Issuing removes exactly that; a retry adds nothing; voiding restores it. Earlier invoices, payments and tasks are unchanged.
- **`ledgerFromInvoices`** moved to `src/lib/billing/ledger.ts`; the hook re-exports it.
- **Account comparison prep** (`docs/READ_ONLY_ACCOUNT_COMPARISON.md`).
  - `data-snapshot.mjs --account` reads with the owner's own sign-in (RLS) and only the billing tables. It refuses a service key, stops on any foreign row, and never overwrites. 3 tests.
  - The shareable summary now carries the release 30 and automatic numbers per labeled project.
- **Checked:**
  - tsc exit 0 for the whole project; eslint shows only the inherited error.
  - Script tests 28/28.
  - Quick runner, all passing except the known matcher gap: earlierWork 25, continuity 32/33, labels 7, end to end 10, invoicePages 5, invoiceLineFormat 4.
- **Not run:** vitest and `npm run build` (no Linux rollup or esbuild available to Claude). `invoiceGroups`, `chargeUnits` and `dueHorizonUpgrade` need vitest.

### Interrupted Antigravity billing pass — simplified continuation (Dec 17)

- Preserved the old flat-fee quantity/History formatting work: historical tracked hours do not become quantities; genuine item quantities and all stored amounts stay intact.
- Replaced the unfinished combinatorial fee matcher with direct, deterministic matching by project/client/currency, description, recorded price and readiness date. Recognizes generated project prefixes (including older names on simple item labels). Amount-only, duplicate, repriced and late-ready matches stay in the existing question flow rather than guessing.
- Owner choices take precedence; a stale choice cannot silently release a held charge. An old lump sum can match a full multi-unit charge when the recorded total agrees. Multiple unresolved quantities now hold the corresponding total instead of just one unit.
- Six regression tests added. Targeted suite 189/189 (14 files); targeted lint 0 errors, 1 existing refresh warning in HistoryPage. Read-only automatic billing build passed and was copied to the existing local review directory; verified the served asset matches.
- No account records changed, no database changes or deployment. The old-invoice conversion stays read-only pending account checks; real-account totals and persistence of manual corrections remain unverified.

### Client inactivity and calendar event interactions (Dec 17)

- Clients now include a collapsed Inactive list after more than six calendar months without a client creation, issued invoice, or project creation/update. Uses existing database timestamps; no schema changes or billing mutations. Draft/void invoices do not count. A new or reassigned project returns a client to the active list. Failed billing history loads never classify clients as inactive. Archived clients remain archived; balances/history are unchanged.
- Calendar tags: select a tag on a recurring event, then choose This event or All instances (or Cancel). Series defaults and local exceptions are kept in the existing account-owned eventCategories map, so newly fetched instances inherit the selection. Existing tags are retained; no Google Calendar writes. The edge response now exposes recurringEventId in source only, with a conservative occurrence-ID fallback for older responses. Deploy that edge update with the release; not deployed during this pass.
- Calendar completion can be toggled from the editor (including all-day events) and by double-clicking timed events. Hide event changes to Hide from Spacetime on hover/focus and offers a local Undo. Calendar mutations remain device-local as before.
- Checks: 65 targeted tests passed, including sync recovery; after the final editor polish, 32 targeted tests rerun and passed. TypeScript and targeted lint passed. Read-only automatic billing review build passed and is served on 5184. No account records changed, migration or deployment performed. Live Google series recognition and mobile layout have not been manually checked.

### Compact desktop / client setup web pilot
The desktop layout now targets the density of the approved 80%-zoom sample at normal browser zoom. Client email input is the actual clickable placeholder; the client project picker allows new projects, safe assignment of unassigned projects, and conversion of eligible tags, keeping historical tasks and prices intact. The compact grouped picker uses smaller rows and one heading per group instead of repeated labels. The isolated web release explicitly enables client setup while keeping billing writes locked; no production data changes were made in testing. See private web pilot checkpoint for deployment verification.

### Desktop density and local title AI web follow-up (Dec 17)
The web pilot now uses the compact density for Focus states, detached menu portals, task and quick-entry editors, list rows, Settings/Archive headings and transient controls. Chrome title AI is enabled in ordinary web use with model status and optional download in More. Review upcoming titles is a selected, reversible-in-content cleanup of outstanding one-time work and Library entries; it retains original wording in notes, excludes recurring/linked/calendar/history, and verifies current title/notes and account identity at apply time. Published web commits 473d4dc and 16c52b3. Verified on the actual site, including the sync-safe bulk review and persisted originals. Billing locks and owned backend configuration remain unchanged; native packages not rebuilt.
