#!/bin/bash
# Local billing verification. Runs only local checks: no network, no deploys,
# no database. Writes every log to .billing-verify/ so a later session can
# read the results.
cd "$(dirname "$0")/.." || exit 1
out=.billing-verify
mkdir -p "$out"
stamp=$(date '+%Y-%m-%d %H:%M:%S')
echo "Run at $stamp" > "$out/summary.txt"

run() {
  local name=$1; shift
  echo "→ $name"
  "$@" > "$out/$name.log" 2>&1
  local code=$?
  echo "$name: exit $code" | tee -a "$out/summary.txt"
}

run targeted npx vitest run src/test/billingCalculation.test.ts src/test/billingEditor.test.tsx \
  src/test/focusActions.test.tsx src/test/analyticsBudgets.test.tsx src/test/invoiceSnapshotStyles.test.ts
run full npx vitest run
run typecheck npx tsc -p tsconfig.app.json --noEmit
run lint npm run lint
run build npm run build

echo
echo "Done. Results are in $out/summary.txt"
