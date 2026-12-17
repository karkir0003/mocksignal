#!/usr/bin/env bash
set -euo pipefail

BASE_BRANCH="main"
DRY_RUN=false

for arg in "$@"; do
  case "$arg" in
    -n|--dry-run) DRY_RUN=true ;;
    -h|--help)
      echo "Usage: bash scripts/prune-branches.sh [--dry-run|-n]"
      exit 0
      ;;
    *)
      echo "Unknown option: $arg" >&2
      exit 1
      ;;
  esac
done

CURRENT_BRANCH=$(git rev-parse --abbrev-ref HEAD)
IS_DIRTY=false
if [ -n "$(git status --porcelain)" ]; then
  IS_DIRTY=true
fi

if [ "$DRY_RUN" = false ]; then
  if [ "$CURRENT_BRANCH" != "$BASE_BRANCH" ]; then
    if [ "$IS_DIRTY" = true ]; then
      echo "❌ Uncommitted changes on $CURRENT_BRANCH. Commit or stash before pruning." >&2
      exit 1
    fi
    git checkout "$BASE_BRANCH"
  fi
  git pull origin "$BASE_BRANCH"
  git fetch --prune origin
else
  echo "🔍 Dry-run against origin/$BASE_BRANCH (no branches will be deleted)..."
  git fetch --prune origin
fi

OPEN_PRS=$(gh pr list --state open --limit 100 --json headRefName --jq '.[].headRefName' 2>/dev/null || true)
MERGED_PRS=$(gh pr list --state merged --limit 200 --json number,headRefName,headRefOid --jq '.[] | "\(.headRefName)|\(.headRefOid)|\(.number)"' 2>/dev/null || true)
MERGED_LOCAL=$(git branch --merged "origin/$BASE_BRANCH" | sed 's/^[* ]*//')
MERGED_REMOTE=$(git branch -r --merged "origin/$BASE_BRANCH" | sed 's/^ *origin\///' | grep -vE '^(HEAD|main|master)$' || true)

is_protected_or_open() {
  local branch="$1"
  [[ "$branch" == "$BASE_BRANCH" || "$branch" == "master" || "$branch" == "HEAD" ]] && return 0
  grep -qxF "$branch" <<< "$OPEN_PRS" && return 0
  return 1
}

matches_merged_pr() {
  local branch="$1" sha="$2"
  while IFS='|' read -r pr_branch pr_oid _pr_num; do
    [ "$pr_branch" = "$branch" ] || continue
    if [ "$sha" = "$pr_oid" ] || git merge-base --is-ancestor "$sha" "$pr_oid" 2>/dev/null; then
      return 0
    fi
  done <<< "$MERGED_PRS"
  return 1
}

PRUNED_ANY=false

# 1. Local branches
while IFS='|' read -r branch sha track; do
  [ -n "$branch" ] || continue
  is_protected_or_open "$branch" && continue
  [ "$branch" = "$CURRENT_BRANCH" ] && [ "$IS_DIRTY" = true ] && continue

  if grep -qxF "$branch" <<< "$MERGED_LOCAL" || [[ "$track" == *"[gone]"* ]] || matches_merged_pr "$branch" "$sha"; then
    PRUNED_ANY=true
    if [ "$DRY_RUN" = true ]; then
      echo "  [dry-run] Would delete local branch: $branch"
    else
      git branch -D "$branch"
    fi
  fi
done < <(git for-each-ref --format='%(refname:short)|%(objectname)|%(upstream:track)' refs/heads)

# 2. Remote origin branches
while IFS='|' read -r branch sha; do
  [ -n "$branch" ] || continue
  is_protected_or_open "$branch" && continue

  if grep -qxF "$branch" <<< "$MERGED_REMOTE" || matches_merged_pr "$branch" "$sha"; then
    PRUNED_ANY=true
    if [ "$DRY_RUN" = true ]; then
      echo "  [dry-run] Would delete remote branch: origin/$branch"
    else
      git push origin --delete "$branch" || echo "  (already deleted on remote: origin/$branch)"
    fi
  fi
done < <(git for-each-ref --format='%(refname:short)|%(objectname)' refs/remotes/origin | sed 's|^origin/||')

if [ "$DRY_RUN" = false ] && [ "$PRUNED_ANY" = true ]; then
  git fetch --prune origin
fi

if [ "$PRUNED_ANY" = false ]; then
  echo "✅ Already clean! No merged branches to prune."
fi