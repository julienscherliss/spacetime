# Lint baseline: redesign candidate vs release 30

Recorded 2026-12-16 (UTC 23:30). Same ESLint and `eslint.config.js` for both trees: release 30 exported with `git archive 48ae5e7d…` into an isolated directory sharing the candidate's `node_modules`; candidate = redesign working tree on `dedcb606` plus uncommitted work.

| | Errors | Warnings |
| --- | ---: | ---: |
| Release 30 (`48ae5e7d`) | 273 | 90 |
| Candidate | 251 | 107 |
| Introduced by the candidate | **0** | 22 |
| Resolved by the candidate | 22 | — |

Compared by file × rule × severity.

## New warnings (22)

| Rule | Count | Disposition |
| --- | ---: | --- |
| `react-refresh/only-export-components` | 18 | Dev-only fast-refresh hint: files that export hooks or helpers alongside components (billing pages, tag picker). No runtime effect. Accept; split files only if fast refresh becomes a problem. |
| `react-hooks/exhaustive-deps` | 3 | Reviewed: each omits a dependency on purpose (a label helper that reads the same store, or a derived key). Accept. |
| Unused `eslint-disable` directive | 1 → 0 | Removed in `InvoiceSheet.tsx`. |

## Inherited errors (251, all present in release 30)

| Rule | Count | Disposition (owner: Julien) |
| --- | ---: | --- |
| `@typescript-eslint/no-explicit-any` | 214 | Inherited style debt, mostly in tests (82 across `src/test`), hooks and utils. Not safety-relevant on its own. Fix opportunistically when touching a file; no mass edit. |
| `no-empty` | 14 | Empty `catch` blocks. Review case by case when touched; some intentionally ignore storage or font errors. |
| `prefer-const` | 9 | Cosmetic. |
| `no-require-imports` / `no-var-requires` | 7 | Electron main process and scripts (CommonJS). Expected there. |
| **`react-hooks/rules-of-hooks`** | **3** | **Safety-relevant.** `src/components/Paywall.tsx` lines 30–32 call `useState` after a conditional return, which can crash if the condition changes between renders. Inherited from release 30. Outside this work: the billing brief keeps paywalls and app billing untouched. Recommend a separate, approved fix. |
| `no-empty-object-type` | 2 | Cosmetic. |
| `no-unused-expressions` | 1 | `src/components/billing/BillableTimeBreakdown.tsx` (legacy billing component). Inherited. |
| `no-shadow-restricted-names` | 1 | Inherited. |

No checks were suppressed, and no unrelated files were reformatted.
