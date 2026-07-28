#!/usr/bin/env bash
# 本地状态机模拟脚本 —— 不依赖 GitHub Actions，使用本地 Claude Code CLI 模拟三个 Loop
# 用法：./scripts/local-demo.sh <issue-number>
# 前置：已安装 Claude Code CLI（npm install -g @anthropic-ai/claude-code）

set -euo pipefail

ISSUE_NUMBER="${1:-}"
if [ -z "$ISSUE_NUMBER" ]; then
  echo "Usage: ./scripts/local-demo.sh <issue-number>"
  echo "  Run this from the repo root with a valid GitHub issue number."
  echo "  Requires: gh CLI authenticated, claude CLI installed, ANTHROPIC_API_KEY set."
  exit 1
fi

REPO_ROOT=$(cd "$(dirname "$0")/.." && pwd)
cd "$REPO_ROOT"

echo "=== Loop Engineering Local Demo ==="
echo "Issue: #$ISSUE_NUMBER"
echo ""

# --- Phase 1: Planner ---
echo "--- Phase 1: Planner Loop ---"
echo "Trigger: status:plan-requested"
echo ""

# Check if plan already exists
HAS_PLAN=$(gh issue view "$ISSUE_NUMBER" --json comments --jq '[.comments[].body | contains("<!-- planner:plan -->")] | any' 2>/dev/null || echo "false")

if [ "$HAS_PLAN" = "true" ]; then
  echo "[SKIP] Plan already posted for #$ISSUE_NUMBER"
else
  echo "Running Planner..."
  PROMPT=$(sed "s/{{ISSUE_NUMBER}}/$ISSUE_NUMBER/g" .claude/loops/planner.md)
  claude -p "$PROMPT" \
    --allowedTools "Read,Grep,Glob,Bash(gh issue *),Bash(ls *),Bash(cat *)" \
    --output-format text \
    --dangerously-skip-permissions
  echo ""
  echo "Planner done. Check: gh issue view $ISSUE_NUMBER --comments"
fi

echo ""
read -r -p "Press Enter to continue to Builder phase (human must add status:plan-approved first)... "

# --- Phase 2: Builder ---
echo ""
echo "--- Phase 2: Builder Loop ---"
echo "Trigger: status:plan-approved (human gate)"
echo ""

LABELS=$(gh issue view "$ISSUE_NUMBER" --json labels --jq '.labels[].name' 2>/dev/null)
if ! echo "$LABELS" | grep -q "status:plan-approved"; then
  echo "ERROR: Issue #$ISSUE_NUMBER must have status:plan-approved label (added by human)."
  exit 1
fi

HAS_PR=$(gh pr list --head "agent/issue-$ISSUE_NUMBER" --state open --json number --jq 'length > 0' 2>/dev/null || echo "false")
if [ "$HAS_PR" = "true" ]; then
  echo "[SKIP] PR already open for agent/issue-$ISSUE_NUMBER"
else
  echo "Running Builder..."
  PROMPT=$(sed "s/{{ISSUE_NUMBER}}/$ISSUE_NUMBER/g" .claude/loops/builder.md)
  claude -p "$PROMPT" \
    --allowedTools "Read,Write,Edit,Grep,Glob,Bash(git *),Bash(gh *),Bash(npm *),Bash(cd *),Bash(ls *),Bash(cat *),Bash(shasum *)" \
    --output-format text \
    --dangerously-skip-permissions
  echo ""
  echo "Builder done. Check: gh pr list --head agent/issue-$ISSUE_NUMBER"
fi

echo ""
read -r -p "Press Enter to continue to Guardian phase (PR must be open with status:in-review)... "

# --- Phase 3: Guardian ---
echo ""
echo "--- Phase 3: Guardian Loop ---"
echo "Trigger: PR opened/updated with status:in-review"
echo ""

PR_NUMBER=$(gh pr list --head "agent/issue-$ISSUE_NUMBER" --json number -q '.[0].number' 2>/dev/null || echo "")
if [ -z "$PR_NUMBER" ]; then
  echo "ERROR: No open PR found for agent/issue-$ISSUE_NUMBER"
  exit 1
fi

echo "PR: #$PR_NUMBER"
echo "Waiting for CI..."
gh pr checks "$PR_NUMBER" --watch --interval 15 --fail-fast || true

ALREADY_REVIEWED=$(gh pr view "$PR_NUMBER" --json reviews --jq '[.reviews[] | select(.body | contains("<!-- guardian:review -->"))] | length > 0' 2>/dev/null || echo "false")
if [ "$ALREADY_REVIEWED" = "true" ]; then
  echo "[SKIP] Guardian already reviewed PR #$PR_NUMBER"
else
  echo "Running Guardian..."
  gh pr checkout "agent/issue-$ISSUE_NUMBER" 2>/dev/null || true
  PROMPT=$(sed "s/{{ISSUE_NUMBER}}/$ISSUE_NUMBER/g" .claude/loops/guardian.md)
  claude -p "$PROMPT" \
    --allowedTools "Read,Grep,Glob,Bash(gh pr *),Bash(gh issue *),Bash(gh api *),Bash(shasum *),Bash(ls *),Bash(cat *)" \
    --output-format text \
    --dangerously-skip-permissions
  echo ""
  echo "Guardian done."
fi

echo ""
echo "=== Local Demo Complete ==="
echo "Issue: $(gh issue view "$ISSUE_NUMBER" --json title,labels --jq '[.title, (.labels[].name | select(startswith("status:")))] | join(" | ")')"
echo "PR: $(gh pr view "$PR_NUMBER" --json title,state --jq '"#" + .title + " (" + .state + ")"' 2>/dev/null || echo "N/A")"
