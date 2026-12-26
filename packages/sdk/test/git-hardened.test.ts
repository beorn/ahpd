import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { posix } from '../../../tools/posix.ts';
import { gitSync } from '../../../tools/git.ts';
import { gitChanges } from '../src/sessions/changes.js';
import { gitBranches } from '../src/repo/git.js';
import { GIT_HARDENED, SLOW_GIT_MS, gitArgv, gitEnvironment, onSlowGit, runGit } from '../src/repo/hardened.js';
import { gitWorktrees } from '../src/repo/worktrees.js';
import { clearFolder } from '../../../tools/holders.ts';

/*
 * Every git this host runs turns off what a repository's own files could make
 * it run: the fsmonitor a config names, a recursion into submodules whose
 * config an agent may have written inside a worktree, hooks, filters, diff
 * programs and a signature check.
 */

let root: string;
let log: string;
const before = { path: process.env.PATH, log: process.env.AHPD_FAKE_GIT_LOG };

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'ahpd-hardened-'));
  const bin = join(root, 'bin');
  mkdirSync(bin);
  log = join(root, 'calls');
  // A `git` that records each argv on one line and answers nothing.
  writeFileSync(join(bin, 'git'), '#!/bin/sh\nprintf \'%s\\n\' "$*" >> "$AHPD_FAKE_GIT_LOG"\nexit 0\n');
  chmodSync(join(bin, 'git'), 0o755);
  process.env.PATH = `${bin}:${before.path ?? ''}`;
  process.env.AHPD_FAKE_GIT_LOG = log;
});

afterEach(() => {
  process.env.PATH = before.path;
  if (before.log === undefined) delete process.env.AHPD_FAKE_GIT_LOG;
  else process.env.AHPD_FAKE_GIT_LOG = before.log;
  clearFolder(root);
});

const calls = (): string[] => (existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter((one) => one !== '') : []);
const HARDENED = GIT_HARDENED.join(' ');
const HARDENED_DIFF = `${HARDENED} -c diff.autoRefreshIndex=false`;

it('spells the flags before the folder, and --ignore-submodules after a subcommand that takes it', () => {
  expect(gitArgv('/r', ['status', '--porcelain'])).toEqual([
    ...GIT_HARDENED, '-C', '/r', 'status', '--ignore-submodules', '--porcelain',
  ]);
  expect(gitArgv('/r', ['-c', 'core.excludesFile=/x', 'diff', '--cached'])).toEqual([
    ...GIT_HARDENED, '-c', 'diff.autoRefreshIndex=false',
    '-C', '/r', '-c', 'core.excludesFile=/x', 'diff', '--ignore-submodules', '--no-ext-diff', '--no-textconv', '--cached',
  ]);
  expect(gitArgv('/r', ['rev-parse', 'HEAD'])).toEqual([
    ...GIT_HARDENED, '-C', '/r', 'rev-parse', 'HEAD',
  ]);
});

it('refuses no folder, which git would read as the folder this process runs in', () => {
  expect(() => gitArgv('', ['worktree', 'add', '-b', 'agents/x', '/w'])).toThrow('was given no folder to run in');
});

// The next three run a `git` that is a `#!/bin/sh` script first on `PATH`: a
// POSIX shell outside a terminal, which Windows has not.
it.skipIf(!posix)('runs the worktree port\'s git hardened', async () => {
  await gitWorktrees().dirty(root);
  // The folder's filters are read before a git that would run them.
  expect(calls()).toEqual([
    `${HARDENED} -C ${root} config --null --show-scope --get-regexp ^filter\\..*\\.(clean|smudge|process|required)$`,
    `${HARDENED} -C ${root} status --ignore-submodules --porcelain`,
  ]);
});

it.skipIf(!posix)('runs the changes source\'s git hardened', async () => {
  await gitChanges().refresh?.(root);
  const said = calls();
  expect(said.length).toBeGreaterThan(0);
  expect(said.every((one) => one.startsWith(`${HARDENED} -C ${root} `) || one.startsWith(`${HARDENED_DIFF} -C ${root} `))).toBe(true);
  expect(said.find((one) => one.includes(' status '))).toContain('status --ignore-submodules');
  // The diff a changeset read runs carries the pair that keeps the index alone.
  expect(said.find((one) => one.includes(' diff '))).toContain('-c diff.autoRefreshIndex=false');
});

it.skipIf(!posix)('runs the branch facts\' git hardened', async () => {
  await gitBranches().refresh?.(root);
  const said = calls();
  expect(said.length).toBeGreaterThan(0);
  expect(said.every((one) => one.startsWith(`${HARDENED} -C ${root} `))).toBe(true);
});

it.skipIf(!posix)('leaves the index alone when a diff runs with the auto-refresh off', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ahpd-hardened-repo-'));
  const real = { env: { ...process.env, PATH: before.path } };
  try {
    gitSync(['init', '-q', '-b', 'main', dir], real);
    gitSync(['-C', dir, 'config', 'user.email', 'test@example.com'], real);
    gitSync(['-C', dir, 'config', 'user.name', 'Test'], real);
    writeFileSync(join(dir, 'f.txt'), 'a\n');
    gitSync(['-C', dir, 'add', '-A'], real);
    gitSync(['-C', dir, 'commit', '-q', '-m', 'one'], real);
    // A stat-only change: the file's mtime moves, its content does not.
    const file = join(dir, 'f.txt');
    const bumped = new Date(Date.now() + 5000);
    utimesSync(file, bumped, bumped);
    const beforeIndex = readFileSync(join(dir, '.git', 'index'));
    gitSync(gitArgv(dir, ['diff', '--numstat', 'HEAD']), real);
    const afterIndex = readFileSync(join(dir, '.git', 'index'));
    expect(afterIndex.equals(beforeIndex)).toBe(true);
  } finally {
    clearFolder(dir);
  }
});

/*
 * What a repository's own files could make git run, each with a program that
 * leaves a marker. The bare git in every case is the control: the marker is
 * there without `runGit`, so its absence with it is `runGit`'s doing.
 */
const PROGRAMS: { name: string; set: (dir: string, program: string) => void; args: string[] }[] = [
  ...(['clean', 'process'] as const).map((key) => ({
    name: `a filter's ${key}`,
    set: (dir: string, program: string) => {
      writeFileSync(join(dir, '.gitattributes'), '* filter=a=b\n');
      gitSync(['-C', dir, 'config', `filter.a=b.${key}`, program]);
      gitSync(['-C', dir, 'config', 'filter.a=b.required', String(key === 'clean')]);
    },
    args: ['status', '--porcelain'],
  })),
  { name: 'an external diff', set: (dir, program) => { writeFileSync(join(dir, '.gitattributes'), '* diff=x\n'); gitSync(['-C', dir, 'config', 'diff.x.command', program]); }, args: ['diff'] },
  { name: 'a text conversion', set: (dir, program) => { writeFileSync(join(dir, '.gitattributes'), '* diff=x\n'); gitSync(['-C', dir, 'config', 'diff.x.textconv', program]); }, args: ['diff'] },
  {
    name: 'a hook',
    set: (dir, program) => {
      mkdirSync(join(dir, '.git', 'hooks'), { recursive: true });
      writeFileSync(join(dir, '.git', 'hooks', 'reference-transaction'), readFileSync(program, 'utf8'), { mode: 0o755 });
    },
    args: ['update-ref', 'refs/agents/x', 'HEAD'],
  },
  {
    name: 'a signature check',
    set: (dir, program) => {
      const [head = '', ...rest] = gitSync(['-C', dir, 'cat-file', 'commit', 'HEAD']).split('\n\n');
      const signed = `${head}\ngpgsig -----BEGIN PGP SIGNATURE-----\n \n x\n -----END PGP SIGNATURE-----\n\n${rest.join('\n\n')}`;
      gitSync(['-C', dir, 'update-ref', 'HEAD', gitSync(['-C', dir, 'hash-object', '-t', 'commit', '-w', '--stdin'], { input: signed }).trim()]);
      gitSync(['-C', dir, 'config', 'gpg.program', program]);
      gitSync(['-C', dir, 'config', 'log.showSignature', 'true']);
    },
    args: ['log', '--format=%s'],
  },
];

describe.skipIf(!posix)('a program the folder names', () => {
  let dir: string;
  let marker: string;
  let program: string;
  const saved = { global: process.env.GIT_CONFIG_GLOBAL, system: process.env.GIT_CONFIG_NOSYSTEM };

  beforeEach(() => {
    process.env.PATH = before.path;
    process.env.GIT_CONFIG_GLOBAL = join(root, 'person');
    process.env.GIT_CONFIG_NOSYSTEM = '1';
    writeFileSync(join(root, 'person'), '[user]\n\tname = Test\n\temail = test@example.com\n');
    dir = join(root, 'repo');
    marker = join(root, 'ran');
    program = join(root, 'program');
    writeFileSync(program, `#!/bin/sh\ntouch "${marker}"\ncat "$@"\n`, { mode: 0o755 });
    gitSync(['init', '-q', '-b', 'main', dir]);
    writeFileSync(join(dir, 'f.txt'), 'one\n');
    gitSync(['-C', dir, 'add', '-A']);
    gitSync(['-C', dir, 'commit', '-q', '-m', 'one']);
    writeFileSync(join(dir, 'f.txt'), 'two\n');
  });

  afterEach(() => {
    if (saved.global === undefined) delete process.env.GIT_CONFIG_GLOBAL;
    else process.env.GIT_CONFIG_GLOBAL = saved.global;
    if (saved.system === undefined) delete process.env.GIT_CONFIG_NOSYSTEM;
    else process.env.GIT_CONFIG_NOSYSTEM = saved.system;
  });

  /** Whether the program ran under a bare git, and whether it ran under the host's. */
  const ran = async (args: string[]): Promise<{ bare: boolean; host: boolean; error: unknown }> => {
    try { gitSync(['-C', dir, ...args]); } catch { /* A program that is no real filter may fail the bare git. */ }
    const bare = existsSync(marker);
    if (bare) unlinkSync(marker);
    const error = await new Promise<unknown>((done) => { runGit(dir, args, { windowsHide: true }, (failed) => { done(failed); }); });
    return { bare, host: existsSync(marker), error };
  };

  it.each(PROGRAMS)('does not run for $name', async ({ set, args }) => {
    set(dir, program);
    expect(await ran(args)).toEqual({ bare: true, host: false, error: null });
  });

  it('leaves the person\'s own filter on, also where the folder names another in its place', async () => {
    writeFileSync(join(dir, '.gitattributes'), '* filter=own\n');
    gitSync(['config', '--global', 'filter.own.clean', program]);
    expect(await ran(['status', '--porcelain'])).toEqual({ bare: true, host: true, error: null });
    unlinkSync(marker);
    gitSync(['-C', dir, 'config', 'filter.own.clean', 'cat']);
    expect(await ran(['status', '--porcelain'])).toEqual({ bare: false, host: true, error: null });
  });

  it('does not run git where the folder\'s filters cannot be read', async () => {
    writeFileSync(join(dir, '.git', 'config'), '[broken\n');
    expect((await ran(['status'])).error).toMatchObject({ code: 128 });
    expect(() => gitEnvironment(dir, ['merge', '--ff-only', 'x'])).toThrow('could not list the filters');
  });
});

/*
 * A git call slower than `SLOW_GIT_MS` says so, with its arguments and time, so
 * a case that stalls on a slow runner names the call. The clock is stood in for,
 * so a fast `git --version` reads as slow or fast as the case needs.
 */
const versionOf = (): Promise<void> => new Promise((resolve) => {
  runGit(root, ['--version'], { windowsHide: true }, () => { resolve(); });
});

/** Let the call's close, and the timing behind it, come to. */
const closedNow = (): Promise<void> => new Promise((resolve) => { setTimeout(resolve, 50); });

/**
 * Run with `AHPD_GIT_SLOW_MS` as a case needs it, and put back after. A Windows
 * CI job sets it, and a stood-in slow call would otherwise reach that job's
 * log as a `slow git:` line no git call made.
 */
const withSlowLimit = async (limit: string | undefined, run: () => Promise<void>): Promise<void> => {
  const before = process.env['AHPD_GIT_SLOW_MS'];
  if (limit === undefined) delete process.env['AHPD_GIT_SLOW_MS'];
  else process.env['AHPD_GIT_SLOW_MS'] = limit;
  try { await run(); }
  finally {
    if (before === undefined) delete process.env['AHPD_GIT_SLOW_MS'];
    else process.env['AHPD_GIT_SLOW_MS'] = before;
  }
};

it('says a git call slower than the limit once, with its arguments and its time', async () => {
  const heard: string[] = [];
  onSlowGit((line) => { heard.push(line); });
  const real = Date.now;
  let first = true;
  const now = vi.spyOn(Date, 'now').mockImplementation(() => {
    if (first) { first = false; return 1_000; }
    return 1_000 + SLOW_GIT_MS + 500;
  });
  try {
    await withSlowLimit(undefined, async () => {
      await versionOf();
      await closedNow();
    });
  }
  finally {
    now.mockRestore();
    onSlowGit(undefined);
  }
  expect(Date.now).toBe(real);
  expect(heard).toEqual([`slow git: ${String(SLOW_GIT_MS + 500)} ms for git --version in ${root}`]);
});

it('says nothing of a git call within the limit', async () => {
  const heard: string[] = [];
  onSlowGit((line) => { heard.push(line); });
  try {
    await withSlowLimit(undefined, async () => {
      await versionOf();
      await closedNow();
    });
  }
  finally {
    onSlowGit(undefined);
  }
  expect(heard).toEqual([]);
});

it('writes a slow git call to stderr where AHPD_GIT_SLOW_MS is set', async () => {
  const written: string[] = [];
  const write = vi.spyOn(process.stderr, 'write').mockImplementation((chunk: string | Uint8Array) => {
    written.push(String(chunk));
    return true;
  });
  let first = true;
  const now = vi.spyOn(Date, 'now').mockImplementation(() => {
    if (first) { first = false; return 1_000; }
    return 1_010;
  });
  try {
    await withSlowLimit('1', async () => {
      await versionOf();
      await closedNow();
    });
  }
  finally {
    now.mockRestore();
    write.mockRestore();
  }
  expect(written.filter((line) => line.startsWith('slow git: '))).toEqual([`slow git: 10 ms for git --version in ${root}\n`]);
});
