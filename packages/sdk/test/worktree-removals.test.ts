import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { gitWorktrees } from '../src/repo/worktrees.js';
import { gitSync } from '../../../tools/git.ts';
import { createWorktreeRemovalQueue, memoryWorktreeRemovals } from '../src/host/worktreeremovals.js';
import type { RemovalOutcome, WorktreeRemoval } from '../src/host/worktreeremovals.js';

/*
 * The worktree removals still to make, as VS Code's queue keeps them: a record
 * a pass works through, kept with its status and tried again after a wait.
 * https://github.com/microsoft/vscode/blob/ddbdd50a9ed1/src/vs/platform/agentHost/node/agentHostWorktreeCleanupService.ts#L719-L805
 */

/** A queue on a stood-in clock, whose processing answers what the case hands it. */
const queue = (answers: RemovalOutcome[]) => {
  let now = 1_000;
  const seen: { path: string; force: boolean }[] = [];
  const store = memoryWorktreeRemovals();
  const warned: string[] = [];
  const made = createWorktreeRemovalQueue(store, async (removal, force) => {
    seen.push({ path: removal.path, force });
    return answers.shift() ?? { kind: 'removed' };
  }, { info: () => {}, warn: (line) => { warned.push(line); } }, { debounceMs: 3_000, periodicMs: 300_000, backoffMs: 30_000, maxBackoffMs: 3_600_000, now: () => now });
  return { made, store, seen, warned, at: (ms: number) => { now = ms; } };
};

const tree = (path: string): Omit<WorktreeRemoval, 'requestedAt' | 'attempts' | 'nextAttemptAt'> =>
  ({ kind: 'session', owner: 'ahp-session:/s', repository: '/repo', path, branch: 'agents/x', mode: 'commit' });

describe('the worktree removal queue', () => {
  it('removes a tree and lets the record go', async () => {
    const { made, store, seen } = queue([{ kind: 'removed' }]);
    made.request(tree('/repo.worktrees/a'));
    await made.processNow(made.ofSession('ahp-session:/s'), false);
    expect(seen).toEqual([{ path: '/repo.worktrees/a', force: false }]);
    expect(store.list()).toEqual([]);
    made.stop();
  });

  it('keeps a skipped tree with its reason, and a failed one until its wait is over, doubled per attempt', async () => {
    const { made, seen, at } = queue([{ kind: 'skipped', message: 'it has changes nobody committed' }, { kind: 'failed', message: 'git said no' }, { kind: 'failed', message: 'git said no' }]);
    made.request(tree('/repo.worktrees/a'));
    await made.processNow(made.ofSession('ahp-session:/s'), false);
    expect(made.sessionStatus('ahp-session:/s', () => false)).toEqual({ state: 'skipped', message: 'it has changes nobody committed' });
    const kept = made.ofSession('ahp-session:/s')[0];
    expect(kept?.attempts).toBe(1);
    expect(kept?.nextAttemptAt).toBe(1_000 + 30_000);
    // Not due yet: a pass leaves it.
    await made.runPass();
    expect(seen).toHaveLength(1);
    at(31_000);
    await made.runPass();
    expect(made.sessionStatus('ahp-session:/s', () => false)).toEqual({ state: 'failed', message: 'git said no' });
    expect(made.ofSession('ahp-session:/s')[0]?.nextAttemptAt).toBe(31_000 + 60_000);
    made.stop();
  });

  it('answers a session by VS Code\'s order, inUse where a session uses the tree, and drops at an unarchive', async () => {
    const { made } = queue([]);
    made.request(tree('/repo.worktrees/a'));
    made.request(tree('/repo.worktrees/b'));
    expect(made.sessionStatus('ahp-session:/s', () => false)).toEqual({ state: 'pending' });
    expect(made.sessionStatus('ahp-session:/s', (one) => one.path.endsWith('/a'))).toEqual({ state: 'pending' });
    expect(made.sessionStatus('ahp-session:/s', () => true)).toEqual({ state: 'inUse' });
    made.dropSession('ahp-session:/s');
    expect(made.ofSession('ahp-session:/s')).toEqual([]);
    expect(made.sessionStatus('ahp-session:/s', () => false)).toEqual({ state: 'unknown' });
    made.stop();
  });

  it('keeps the newer request of a tree asked again while the older one ran', async () => {
    let release: (() => void) | undefined;
    const store = memoryWorktreeRemovals();
    const made = createWorktreeRemovalQueue(store, async () => {
      await new Promise<void>((done) => { release = done; });
      return { kind: 'removed' };
    }, { info: () => {}, warn: () => {} });
    made.request(tree('/repo.worktrees/a'));
    const first = made.processNow(made.ofSession('ahp-session:/s'), false);
    await new Promise((done) => { setImmediate(done); });
    made.request({ ...tree('/repo.worktrees/a'), mode: 'synced' });
    release?.();
    await first;
    expect(store.list().map((one) => one.mode)).toEqual(['synced']);
    made.stop();
  });

  it('warns from the fifth failed attempt', async () => {
    const failing: RemovalOutcome[] = Array.from({ length: 5 }, () => ({ kind: 'failed', message: 'busy' }));
    const { made, warned } = queue(failing);
    made.request(tree('/repo.worktrees/a'));
    for (let attempt = 0; attempt < 5; attempt++) await made.processNow(made.ofSession('ahp-session:/s'), false);
    expect(warned).toHaveLength(1);
    expect(warned[0]).toContain('(attempt 5)');
    made.stop();
  });
});

/*
 * The git port's `remove`, which a forced removal runs with a preserve step
 * first, so work nobody committed is not lost.
 */

let removed: string[] = [];

afterEach(async () => {
  for (const dir of removed.splice(0)) await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

/** A repository with one commit and a linked worktree on its own branch. */
const linkedTree = (): { root: string; repo: string; tree: string } => {
  const root = mkdtempSync(join(tmpdir(), 'ahpd-remove-'));
  removed.push(root);
  const repo = join(root, 'project');
  mkdirSync(repo);
  const run = (...args: string[]): void => { gitSync(['-C', repo, ...args]); };
  run('init', '-q', '-b', 'main');
  run('config', 'user.email', 'test@example.com');
  run('config', 'user.name', 'Test');
  writeFileSync(join(repo, 'tracked.txt'), 'tracked\n');
  run('add', '-A');
  run('commit', '-q', '-m', 'first');
  const tree = join(root, 'tree');
  gitSync(['-C', repo, 'worktree', 'add', '-q', '-b', 'agents/tree', tree, 'main']);
  return { root, repo, tree };
};

/** Every preserved ref, as git names it. */
const preservedRefs = (repo: string): string[] =>
  gitSync(['-C', repo, 'for-each-ref', '--format=%(refname)', 'refs/vscode-preserved-worktrees/'])
    .split('\n').filter((line) => line !== '');

describe('a forced removal keeps the work', () => {
  it('leaves one ref whose tree holds the dirty file, and moves no branch', async () => {
    const { repo, tree } = linkedTree();
    const head = gitSync(['-C', tree, 'rev-parse', 'HEAD']).trim();
    writeFileSync(join(tree, 'unsaved.txt'), 'kept\n');
    await gitWorktrees().remove(repo, tree, undefined, [], true);
    expect(existsSync(tree)).toBe(false);
    const refs = preservedRefs(repo);
    expect(refs).toHaveLength(1);
    expect(gitSync(['-C', repo, 'show', `${refs[0]}:unsaved.txt`])).toBe('kept\n');
    // The preserve is a commit-tree to a hidden ref, so the session's branch
    // is where it was: the work is kept beside it, not moved onto it.
    expect(gitSync(['-C', repo, 'rev-parse', 'agents/tree']).trim()).toBe(head);
  });

  it('leaves no ref for a clean tree', async () => {
    const { repo, tree } = linkedTree();
    await gitWorktrees().remove(repo, tree, undefined, [], true);
    expect(existsSync(tree)).toBe(false);
    expect(preservedRefs(repo)).toEqual([]);
  });

  it('keeps a dirty tree where git has no identity', async () => {
    const { repo, tree } = linkedTree();
    const run = (...args: string[]): void => { gitSync(['-C', tree, ...args]); };
    run('config', '--unset', 'user.email');
    run('config', '--unset', 'user.name');
    run('config', 'user.useConfigOnly', 'true');
    writeFileSync(join(tree, 'unsaved.txt'), 'kept\n');
    const saved = { global: process.env.GIT_CONFIG_GLOBAL, system: process.env.GIT_CONFIG_NOSYSTEM };
    process.env.GIT_CONFIG_GLOBAL = '/dev/null';
    process.env.GIT_CONFIG_NOSYSTEM = '1';
    try {
      await gitWorktrees().remove(repo, tree, undefined, [], true);
    }
    finally {
      if (saved.global === undefined) delete process.env.GIT_CONFIG_GLOBAL;
      else process.env.GIT_CONFIG_GLOBAL = saved.global;
      if (saved.system === undefined) delete process.env.GIT_CONFIG_NOSYSTEM;
      else process.env.GIT_CONFIG_NOSYSTEM = saved.system;
    }
    const refs = preservedRefs(repo);
    expect(refs).toHaveLength(1);
    expect(gitSync(['-C', repo, 'log', '-1', '--format=%an <%ae>', refs[0]!]).trim()).toBe('ahpd <ahpd@localhost>');
  });

  it('refuses a forced removal whose .git file is gone, and leaves the tree', async () => {
    const { repo, tree } = linkedTree();
    writeFileSync(join(tree, 'unsaved.txt'), 'kept\n');
    rmSync(join(tree, '.git'));
    await expect(gitWorktrees().remove(repo, tree, undefined, [], true))
      .rejects.toThrow(`Cannot preserve registered worktree '${tree}': its .git file is missing`);
    expect(existsSync(tree)).toBe(true);
  });
});
