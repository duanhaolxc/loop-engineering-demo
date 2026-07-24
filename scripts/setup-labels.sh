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
  "status:review-passed|0e8a16|Guardian passed, ready for human merge"
  "status:needs-human|b60205|Agent stopped, human required"
  "status:blocked|b60205|Builder exhausted retries"
)

for entry in "${labels[@]}"; do
  IFS='|' read -r name color desc <<<"$entry"
  gh label create "$name" --color "$color" --description "$desc" --force
done
echo "labels ready"
