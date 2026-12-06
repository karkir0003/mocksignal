import { describe, it, expect } from 'vitest';
import { parseArgs, evaluateBranchPruneCandidate } from './prune-branches.mjs';

describe('prune-branches CLI helpers', () => {
  it('parses defaults and CLI flags accurately', () => {
    expect(parseArgs([])).toEqual({
      dryRun: false,
      localOnly: false,
      help: false,
      baseBranch: 'main',
    });

    expect(parseArgs(['--dry-run', '--local-only', '--base', 'develop'])).toEqual({
      dryRun: true,
      localOnly: true,
      help: false,
      baseBranch: 'develop',
    });
  });

  it('protects main, master, HEAD, and branches with open PRs', () => {
    const baseParams = {
      sha: 'abc123',
      track: '',
      baseBranch: 'main',
      gitMergedSet: new Set(['main', 'feat/open']),
      openBranches: new Set(['feat/open']),
      mergedByBranch: new Map(),
      checkAncestor: () => true,
    };

    expect(evaluateBranchPruneCandidate({ ...baseParams, branch: 'main' }).prune).toBe(false);
    expect(evaluateBranchPruneCandidate({ ...baseParams, branch: 'master' }).prune).toBe(false);
    expect(evaluateBranchPruneCandidate({ ...baseParams, branch: 'HEAD' }).prune).toBe(false);
    expect(evaluateBranchPruneCandidate({ ...baseParams, branch: 'feat/open' }).prune).toBe(false);
  });

  it('detects standard merges, gone upstreams, and squash-merged PRs safely', () => {
    const mergedByBranch = new Map([
      ['feat/squash', [{ number: 47, headRefName: 'feat/squash', headRefOid: 'pr-tip-sha' }]],
      ['feat/reused', [{ number: 12, headRefName: 'feat/reused', headRefOid: 'old-pr-sha' }]],
    ]);

    const common = {
      baseBranch: 'main',
      gitMergedSet: new Set(['feat/regular-merge']),
      openBranches: new Set(),
      mergedByBranch,
    };

    expect(
      evaluateBranchPruneCandidate({ ...common, branch: 'feat/regular-merge', sha: '111', track: '' })
    ).toEqual({ prune: true, reason: 'merged into main' });

    expect(
      evaluateBranchPruneCandidate({ ...common, branch: 'feat/gone-branch', sha: '222', track: '[gone]' })
    ).toEqual({ prune: true, reason: 'remote tracking branch gone' });

    expect(
      evaluateBranchPruneCandidate({
        ...common,
        branch: 'feat/squash',
        sha: 'pr-tip-sha',
        track: '',
        checkAncestor: () => true,
      })
    ).toEqual({ prune: true, reason: 'squash-merged in PR #47' });

    // Reused branch with newer commits diverging from old merged PR tip must not be pruned
    expect(
      evaluateBranchPruneCandidate({
        ...common,
        branch: 'feat/reused',
        sha: 'newer-unmerged-sha',
        track: '',
        checkAncestor: () => false,
      }).prune
    ).toBe(false);
  });
});
