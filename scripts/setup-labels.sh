#!/usr/bin/env bash
set -euo pipefail

labels=(
  "demo|fef2c0|Demo seed issue"
  "status:backlog|e4e669|Backlog"
  "status:plan-requested|1d76db|Planner loop trigger"
  "status:plan-review|fbca04|Plan awaiting human approval"
  "status:plan-approved|0e8a16|HUMAN GATE: approved plan, builder trigger"
  "status:in-review|5319e7|PR awaiting guardian review"
  "status:changes-requested|d93f0b|Guardian requested changes, builder re-trigger"
  "status:diagnosed|bf8700|Diagnostic evaluator completed, ready for fix"
  "status:review-passed|0e8a16|Guardian passed, ready for human merge"
  "status:needs-human|b60205|Agent stopped, human required"
  "status:blocked|b60205|Builder exhausted retries"
  "req-passed|1a7f37|Requirements evaluation passed"
  "req-clarify|fbca04|Requirements need clarification"
  "req-blocked|cf222e|Requirements blocked"
  "design-passed|1a7f37|Design evaluation passed"
  "design-revise|fbca04|Design needs revision"
  "design-blocked|cf222e|Design blocked"
  "impl-passed|1a7f37|Implementation evaluation passed"
  "impl-revise|fbca04|Implementation needs revision"
  "review-passed|1a7f37|Review evaluation passed"
  "review-revise|fbca04|Review needs revision"
  "verified|8250df|Final verification passed"
  "gaps-found|d93f0b|Verification gaps found, diagnostic needed"
)

for entry in "${labels[@]}"; do
  IFS='|' read -r name color desc <<<"$entry"
  gh label create "$name" --color "$color" --description "$desc" --force
done
echo "labels ready"
