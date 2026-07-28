#!/usr/bin/env bash
set -euo pipefail

REPO=$(gh repo view --json nameWithOwner -q .nameWithOwner)

echo "== closing agent PRs and deleting branches =="
gh pr list --state open --json number,headRefName \
  --jq '.[] | select(.headRefName | startswith("agent/")) | .number' \
  | xargs -r -n1 gh pr close --delete-branch

echo "== deleting demo issues =="
gh issue list --label demo --state open --json id --jq '.[].id' | while read -r node_id; do
  gh api graphql -f query='mutation($id:ID!){deleteIssue(input:{issueId:$id}){clientMutationId}}' -f id="$node_id" >/dev/null
done

echo "== recreating seed issues =="
gh issue create --title "删除书签后列表不刷新" --body-file scripts/issues/01-delete-refresh-bug.md --label demo --label "status:backlog" >/dev/null
gh issue create --title "支持按标签筛选书签" --body-file scripts/issues/02-tag-filter.md --label demo --label "status:backlog" >/dev/null
gh issue create --title "改进搜索体验" --body-file scripts/issues/03-ambiguous-search.md --label demo --label "status:backlog" >/dev/null

echo "== demo reset complete =="
gh issue list --label demo
