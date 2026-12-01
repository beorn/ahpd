import { execFileSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { posix } from '../../../tools/posix.ts';
import { gitBranches } from '../src/repo/git.js';
import { gitChanges } from '../src/sessions/changes.js';
import { gitSync } from '../../../tools/git.ts';
import { clearFolder } from '../../../tools/holders.ts';

/*
 * The git that `gitBranches` and `gitChanges` run in the background takes no
 * optional lock.
 *
 * `git status` refreshes the index when it can, and doing so takes
 * `.git/index.lock`; a person's `git add` at that moment is then refused with
 * "index.lock: File exists". `GIT_OPTIONAL_LOCKS=0` is git's own switch for a
 * background reader. The `git` on `PATH` here is a wrapper that records the
 * variable each run was given and then runs the real one.
 */

let made: string[] = [];
const path = process.env.PATH;
afterEach(() => {
  process.env.PATH = path;
  for (const dir of made) clearFolder(dir);
  made = [];
});

const git = (dir: string, ...args: string[]): string =>
  gitSync(['-C', dir, ...args]).trim();

/** A repository with one tracked file whose stat no longer matches the index. */
const repository = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'ahpd-branch-locks-'));
  made.push(dir);
  gitSync(['init', '-q', '-b', 'main', dir]);
  git(dir, 'config', 'user.email', 'test@example.com');
  git(dir, 'config', 'user.name', 'Test');
  writeFileSync(join(dir, 'tracked.txt'), 'one\n');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'first');
  // Same content, a new mtime: what makes `git status` want to refresh the index.
  const later = new Date(Date.now() + 5000);
  utimesSync(join(dir, 'tracked.txt'), later, later);
  return dir;
};

/** A `git` first on `PATH` that logs `GIT_OPTIONAL_LOCKS` per run, and the log it writes. */
const recording = (): string => {
  const bin = mkdtempSync(join(tmpdir(), 'ahpd-branch-locks-bin-'));
  made.push(bin);
  const real = execFileSync('sh', ['-c', 'command -v git']).toString().trim();
  const log = join(bin, 'runs.log');
  writeFileSync(log, '');
  writeFileSync(join(bin, 'git'), `#!/bin/sh\necho "\${GIT_OPTIONAL_LOCKS:-unset} $*" >> '${log}'\nexec '${real}' "$@"\n`);
  chmodSync(join(bin, 'git'), 0o755);
  process.env.PATH = `${bin}:${path ?? ''}`;
  return log;
};

/** Each run the wrapper logged, which must have run `status` and given each one `0`. */
const lockless = (log: string): void => {
  const runs = readFileSync(log, 'utf8').trim().split('\n').filter((one) => one !== '');
  expect(runs.some((one) => one.includes(' status '))).toBe(true);
  expect(runs.filter((one) => !one.startsWith('0 '))).toEqual([]);
};

// The `git` these cases put first on `PATH` is a `#!/bin/sh` script, and it is
// found with `sh -c`: a POSIX shell outside a terminal, which Windows has not.
it.skipIf(!posix)('runs every git read of a directory with GIT_OPTIONAL_LOCKS=0', async () => {
  const dir = repository();
  const log = recording();

  await gitBranches().refresh?.(dir);

  lockless(log);
});

it.skipIf(!posix)('runs every background git read of changes with GIT_OPTIONAL_LOCKS=0', async () => {
  const dir = repository();
  const log = recording();
  const source = gitChanges();

  await source.refresh?.(dir);
  const stop = source.watch?.(dir, () => {});
  await stop?.ready;
  stop?.();

  lockless(log);
});

it('preserves the Git index when reading changes after a stat-only edit', async () => {
  const dir = repository();
  const index = join(dir, '.git', 'index');
  const before = readFileSync(index);
  const source = gitChanges();

  await source.refresh?.(dir);

  expect(source.summary(dir)).toEqual({ files: 0, additions: 0, deletions: 0 });
  expect(readFileSync(index).equals(before)).toBe(true);

  writeFileSync(join(dir, 'tracked.txt'), 'one\ntwo\n');
  await source.refresh?.(dir);

  expect(source.summary(dir)).toEqual({ files: 1, additions: 1, deletions: 0 });
  expect(readFileSync(index).equals(before)).toBe(true);
});
