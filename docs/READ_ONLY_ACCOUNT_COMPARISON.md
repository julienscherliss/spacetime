# Read-only comparison against Julien's account: what it needs

Prepared 17 December 2026. **Not run.** It needs Julien's explicit approval first.

## What it answers

For every one of Julien's clients, projects and currencies:
- what release 30 showed;
- what the current redesign shows;
- what the automatic conversion would show.

It covers original invoiced totals, outstanding money, ready and upcoming fees, available time, earlier balances, and the few questions that change money. It writes nothing, enrolls nothing and converts nothing.

## Access needed, and nothing more

| | |
|---|---|
| Project | the owned Supabase project `zzoeywmurqiqticikyaf` (production) |
| Whose data | Julien's rows only. The snapshot reads with **his own sign-in**: the public anon key plus his access token, so row-level security returns only his rows. A service key is refused in this mode. |
| Tables | `tasks`, `library_categories`, `clients`, `tag_billing_settings`, `invoices`, `invoice_items`, and the ledger tables if they exist (they don't in production yet, so they're recorded as absent). No storage, Google, subscription, profile, feedback or audit data. |
| Operations | `SELECT` only, paged by id |
| Where it lands | one new file at `.migration-private/account/<name>.json` on his Mac. That folder is git-ignored, the file is mode 600, and it is never overwritten. |
| Guard | if any row from another account is returned, the snapshot stops before writing anything |
| Who holds credentials | Julien. They are never pasted into chat or shown to Claude, and the token expires on its own (about an hour). |

## Steps

1. **Julien approves** a production read of his own billing rows, as above.
2. **Julien runs the snapshot** on his Mac, in Terminal, from the checkout:
   ```sh
   export SNAPSHOT_URL=https://zzoeywmurqiqticikyaf.supabase.co
   export SNAPSHOT_ANON_KEY=…        # the public key already in the app's .env
   export SNAPSHOT_ACCESS_TOKEN=…    # from the signed-in web app: Developer tools → Application → Local storage → sb-zzoeywmurqiqticikyaf-auth-token → access_token
   node scripts/data-snapshot.mjs --account --allow-project zzoeywmurqiqticikyaf --out .migration-private/account/2026-12-17.json
   unset SNAPSHOT_ACCESS_TOKEN
   ```
   It prints only row counts per table.
3. **Claude runs the offline report** on that file, on the Mac and with no network:
   ```sh
   node scripts/reconcile-legacy-invoices.mjs .migration-private/account/2026-12-17.json .migration-private/account/report.json --summary .migration-private/account/summary.json
   ```
4. **Claude reads only the shareable summary.** It has counts and amounts per labeled client and project ("client-1", "project-3"). It has no names, invoice numbers, task titles or ids.
   - The private report, with names and line evidence, stays for Julien to open himself.
   - If something needs a closer look, Claude asks which part Julien is willing to share.
5. **Claude reports back:**
   - how many projects resolved automatically;
   - every difference from release 30, with its reason;
   - the questions that change money, in particular fixed fees that release 30 showed as $0 but were never invoiced;
   - anything incomplete.

## What it will not do

- **No writes, of any kind.** No migration, no enrollment, no balances established and no invoices.
- **Nothing hosted.** No hosted migration or schema change.
- **No release work.** No deploy, push, build pin or billing activation.

## After the comparison (separate approvals, in order)

1. Julien answers the money questions in the app's review, or confirms the automatic result.
2. **Production backup and restore rehearsal:** a verified backup restored to an isolated copy, with the conversion run twice on that copy. The second run must change nothing.
3. **Schema:** install the pending ledger migration on the hosted project. Writes stay disabled.
4. **Enroll Julien's account and establish his balances.** `billing_establish_balance` is called once per hourly project. The server recomputes each balance from his records and refuses anything larger.
5. **Enable invoice writes** for his account only, then the native pilot.
