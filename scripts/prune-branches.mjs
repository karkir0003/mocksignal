#!/usr/bin/env node

import { execFileSync } from 'child_process';
import fs from 'fs';
import { pathToFileURL } from 'url';

const PROTECTED_BRANCHES = new Set(['main', 'master', 'HEAD']);

/**
 * Parses CLI flags for the branch cleanup script.
 */
export function parseArgs(argv) {
  const args = new Set(argv);
  const baseIdx = argv.indexOf('--base');
  const baseBranch =
    baseIdx !== -1 && argv[baseIdx + 1] ? argv[baseIdx + 1].trim() : 'main';

  return {
    dryRun: args.has('--dry-run') || args.has('-n'),
    localOnly: args.has('--local-only'),
    help: args.has('--help') || args.has('-h'),
    baseBranch,
  };
}

function runCommand(cmd, cmdArgs, options = {}) {
  return execFileSync(cmd, cmdArgs, {
    encoding: 'utf-8',
    stdio: ['ignore', 'pipe', 'pipe'],
    ...options,
  }).trim();
}

function tryCommand(cmd, cmdArgs) {
  try {
    return { ok: true, output: runCommand(cmd, cmdArgs) };
  } catch (err) {
    return {
      ok: false,
      output: ((err.stdout || '') + (err.stderr || '')).trim(),
    };
  }
}

function isAncestor(commitSha, potentialDescendantSha) {
  if (!commitSha || !potentialDescendantSha) return false;
  if (commitSha === potentialDescendantSha) return true;
  const res = tryCommand('git', [
    'merge-base',
    '--is-ancestor',
    commitSha,
    potentialDescendantSha,
  ]);
  return res.ok;
}

function parseRefs(rawOutput, stripPrefix = '') {
  if (!rawOutput) return [];
  return rawOutput
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const [rawName, sha, track = ''] = line.split('|');
      const name = stripPrefix && rawName.startsWith(stripPrefix)
        ? rawName.slice(stripPrefix.length)
        : rawName;
      return { name, sha, track };
    });
}

function loadGitHubPrMetadata() {
  const ghCheck = tryCommand('gh', ['--version']);
  if (!ghCheck.ok) {
    return { available: false, openBranches: new Set(), mergedByBranch: new Map() };
  }

  const openRes = tryCommand('gh', [
    'pr',
    'list',
    '--state',
    'open',
    '--limit',
    '100',
    '--json',
    'headRefName',
  ]);
  const mergedRes = tryCommand('gh', [
    'pr',
    'list',
    '--state',
    'merged',
    '--limit',
    '200',
    '--json',
    'number,headRefName,headRefOid',
  ]);

  if (!openRes.ok || !mergedRes.ok) {
    return { available: false, openBranches: new Set(), mergedByBranch: new Map() };
  }

  const openList = JSON.parse(openRes.output || '[]');
  const mergedList = JSON.parse(mergedRes.output || '[]');

  const openBranches = new Set(openList.map((pr) => pr.headRefName).filter(Boolean));
  const mergedByBranch = new Map();
  for (const pr of mergedList) {
    if (!pr.headRefName) continue;
    const existing = mergedByBranch.get(pr.headRefName) || [];
    existing.push(pr);
    mergedByBranch.set(pr.headRefName, existing);
  }

  return { available: true, openBranches, mergedByBranch };
}

/**
 * Determines whether a branch is safe to prune based on git merge status,
 * gone upstream tracking, or merged GitHub PR ancestry.
 */
export function evaluateBranchPruneCandidate({
  branch,
  sha,
  track,
  baseBranch,
  gitMergedSet,
  openBranches,
  mergedByBranch,
  checkAncestor = isAncestor,
}) {
  if (PROTECTED_BRANCHES.has(branch) || branch === baseBranch) {
    return { prune: false, reason: 'protected' };
  }
  if (openBranches.has(branch)) {
    return { prune: false, reason: 'open PR exists' };
  }
  if (gitMergedSet.has(branch)) {
    return { prune: true, reason: `merged into ${baseBranch}` };
  }
  if (track.includes('[gone]')) {
    return { prune: true, reason: 'remote tracking branch gone' };
  }

  const mergedPrs = mergedByBranch.get(branch);
  if (mergedPrs && mergedPrs.length > 0) {
    const matchingPr = mergedPrs.find(
      (pr) => sha === pr.headRefOid || checkAncestor(sha, pr.headRefOid)
    );
    if (matchingPr) {
      return { prune: true, reason: `squash-merged in PR #${matchingPr.number}` };
    }
    return {
      prune: false,
      reason: 'local commits diverge from merged PR tip (skipping for safety)',
    };
  }

  return { prune: false, reason: 'unmerged' };
}

function printUsage() {
  console.log(`Usage: node scripts/prune-branches.mjs [options]

Safely prunes local and remote branches that have been merged (including GitHub squash-merges).

Options:
  -n, --dry-run     Preview branches that would be deleted without making changes
  --local-only      Only prune local branches (do not delete origin/* branches)
  --base <branch>   Base branch name (default: main)
  -h, --help        Show this help message`);
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    printUsage();
    return;
  }

  const repoCheck = tryCommand('git', ['rev-parse', '--show-toplevel']);
  if (!repoCheck.ok) {
    console.error('❌ Not inside a git repository.');
    process.exit(1);
  }

  const currentBranch = runCommand('git', ['rev-parse', '--abbrev-ref', 'HEAD']);
  const isDirty = runCommand('git', ['status', '--porcelain']).length > 0;
  const compareTarget = tryCommand('git', ['rev-parse', '--verify', `origin/${opts.baseBranch}`]).ok
    ? `origin/${opts.baseBranch}`
    : opts.baseBranch;

  console.log(
    opts.dryRun
      ? `🔍 Dry-run: inspecting merged branches against ${compareTarget}...`
      : `🧹 Syncing ${opts.baseBranch} and pruning merged branches...`
  );

  if (!opts.dryRun) {
    runCommand('git', ['fetch', '--prune', 'origin']);
    if (currentBranch === opts.baseBranch) {
      runCommand('git', ['pull', '--ff-only', 'origin', opts.baseBranch]);
    }
  }

  const localRefs = parseRefs(
    runCommand('git', [
      'for-each-ref',
      '--format=%(refname:short)|%(objectname)|%(upstream:track)',
      'refs/heads',
    ])
  );
  const remoteRefs = parseRefs(
    runCommand('git', [
      'for-each-ref',
      '--format=%(refname:short)|%(objectname)',
      'refs/remotes/origin',
    ]),
    'origin/'
  ).filter((ref) => ref.name !== 'HEAD' && ref.name !== 'origin');

  const gitMergedLocal = new Set(
    parseRefs(runCommand('git', ['branch', '--merged', compareTarget])).map((r) =>
      r.name.replace(/^\*\s*/, '')
    )
  );
  const gitMergedRemote = new Set(
    parseRefs(
      runCommand('git', ['branch', '-r', '--merged', compareTarget]),
      'origin/'
    ).map((r) => r.name)
  );

  const ghMeta = loadGitHubPrMetadata();
  if (!ghMeta.available) {
    console.log(
      'ℹ️  GitHub CLI (`gh`) unavailable or unauthenticated; squash-merged branches with active remotes may require `gh auth login`.'
    );
  }

  const localToDelete = [];
  const skipped = [];

  for (const ref of localRefs) {
    if (
      ref.name === currentBranch &&
      isDirty &&
      !PROTECTED_BRANCHES.has(ref.name) &&
      ref.name !== opts.baseBranch
    ) {
      skipped.push({
        scope: 'local',
        name: ref.name,
        reason: 'current branch has uncommitted changes',
      });
      continue;
    }

    const decision = evaluateBranchPruneCandidate({
      branch: ref.name,
      sha: ref.sha,
      track: ref.track,
      baseBranch: opts.baseBranch,
      gitMergedSet: gitMergedLocal,
      openBranches: ghMeta.openBranches,
      mergedByBranch: ghMeta.mergedByBranch,
    });

    if (decision.prune) {
      localToDelete.push({ ...ref, reason: decision.reason });
    } else if (decision.reason !== 'protected' && decision.reason !== 'unmerged') {
      skipped.push({ scope: 'local', name: ref.name, reason: decision.reason });
    }
  }

  const remoteToDelete = [];
  if (!opts.localOnly) {
    for (const ref of remoteRefs) {
      const decision = evaluateBranchPruneCandidate({
        branch: ref.name,
        sha: ref.sha,
        track: '',
        baseBranch: opts.baseBranch,
        gitMergedSet: gitMergedRemote,
        openBranches: ghMeta.openBranches,
        mergedByBranch: ghMeta.mergedByBranch,
      });

      if (decision.prune) {
        remoteToDelete.push({ ...ref, reason: decision.reason });
      } else if (decision.reason !== 'protected' && decision.reason !== 'unmerged') {
        skipped.push({ scope: 'remote', name: `origin/${ref.name}`, reason: decision.reason });
      }
    }
  }

  const deletingCurrentBranch = localToDelete.some((b) => b.name === currentBranch);

  if (localToDelete.length === 0 && remoteToDelete.length === 0) {
    console.log('✅ Already clean! No merged branches to prune.');
  } else {
    if (!opts.dryRun && currentBranch !== opts.baseBranch && deletingCurrentBranch) {
      console.log(`↪️  Switching from ${currentBranch} to ${opts.baseBranch}...`);
      runCommand('git', ['checkout', opts.baseBranch]);
      runCommand('git', ['pull', '--ff-only', 'origin', opts.baseBranch]);
    }

    for (const b of localToDelete) {
      if (opts.dryRun) {
        console.log(`  [dry-run] Would delete local branch: ${b.name} (${b.reason})`);
      } else {
        runCommand('git', ['branch', '-D', b.name]);
        console.log(`  🗑️  Deleted local branch: ${b.name} (${b.reason})`);
      }
    }

    if (remoteToDelete.length > 0) {
      if (opts.dryRun) {
        for (const b of remoteToDelete) {
          console.log(`  [dry-run] Would delete remote branch: origin/${b.name} (${b.reason})`);
        }
      } else {
        const branchNames = remoteToDelete.map((b) => b.name);
        runCommand('git', ['push', 'origin', '--delete', ...branchNames]);
        runCommand('git', ['fetch', '--prune', 'origin']);
        for (const b of remoteToDelete) {
          console.log(`  🗑️  Deleted remote branch: origin/${b.name} (${b.reason})`);
        }
      }
    }
  }

  for (const s of skipped) {
    console.log(`  ⚠️  Skipped ${s.scope} branch ${s.name}: ${s.reason}`);
  }
}

const isEntrypoint =
  process.argv[1] &&
  import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href;
if (isEntrypoint) {
  main();
}
