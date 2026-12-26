import { appendFileSync, chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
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
  // The folder's settings are read before a git that would run what they name.
  expect(calls()).toEqual([
    expect.stringContaining(`${HARDENED} -C ${root} config --null --show-scope --get-regexp ^(filter`),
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

const FETCH = ['fetch', '-q', 'origin', 'main'];
const SSH = { 'remote.origin.url': 'ssh://x.invalid/y' };
const ASKED = 'protocol=https\nhost=h.invalid\n\n';
const set = (dir: string, settings: Record<string, string>): void => {
  for (const [key, value] of Object.entries(settings)) gitSync(['-C', dir, 'config', key, value]);
};
const blobsIn17 = (): string[] => {
  const found: string[] = [];
  for (let one = 0; found.length < 6; one++) {
    const text = `x${String(one)}`;
    if (createHash('sha1').update(`blob ${String(text.length)}\0${text}`).digest('hex').startsWith('17')) found.push(text);
  }
  return found;
};

/*
 * What a repository's own files could make git run, each with a program that
 * leaves a marker. The bare git in every case is the control: the marker is
 * there without `runGit`, so its absence with it is `runGit`'s doing.
 */
const PROGRAMS: { name: string; set: (dir: string, program: string) => void; args: string[]; input?: string }[] = [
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
  { name: 'an external diff in a log', set: (dir, program) => { writeFileSync(join(dir, '.gitattributes'), '* diff=x\n'); set(dir, { 'diff.x.textconv': program }); }, args: ['log', '-p'] },
  { name: 'an ssh command', set: (dir, program) => { set(dir, { ...SSH, 'core.sshCommand': program }); }, args: FETCH },
  { name: 'an upload-pack', set: (dir, program) => { set(dir, { 'remote.origin.url': dir, 'remote.origin.uploadpack': program }); }, args: FETCH },
  { name: 'a receive-pack', set: (dir, program) => { set(dir, { 'remote.origin.url': dir, 'remote.origin.receivepack': program }); }, args: ['push', '-q', 'origin', 'HEAD:refs/heads/other'] },
  { name: 'an ext:: remote', set: (dir, program) => { set(dir, { 'remote.origin.url': `ext::${program}`, 'protocol.ext.allow': 'always' }); }, args: FETCH },
  {
    name: 'a remote helper by its path',
    set: (dir, program) => {
      mkdirSync(join(dir, 'git-remote-x'));
      writeFileSync(join(dir, 'git-remote-x', 'own'), readFileSync(program, 'utf8'), { mode: 0o755 });
      set(dir, { 'remote.origin.url': dir, 'remote.origin.vcs': 'x/own' });
    },
    args: FETCH,
  },
  { name: 'a git:// proxy', set: (dir, program) => { set(dir, { 'remote.origin.url': 'git://127.0.0.1:1/x', 'core.gitProxy': program }); }, args: FETCH },
  {
    name: 'an alternate\'s refs',
    set: (dir, program) => {
      gitSync(['clone', '-q', '--bare', dir, `${dir}.git`]);
      gitSync(['-C', `${dir}.git`, 'commit-tree', '-m', 'far', 'HEAD^{tree}']);
      writeFileSync(join(dir, '.git', 'objects', 'info', 'alternates'), `${dir}.git/objects\n`);
      set(dir, { 'remote.origin.url': `${dir}.git`, 'core.alternateRefsCommand': program });
    },
    args: FETCH,
  },
  { name: 'a password prompt', set: (dir, program) => { set(dir, { 'core.askPass': program }); }, args: ['credential', 'fill'], input: ASKED },
  { name: 'a credential helper', set: (dir, program) => { set(dir, { 'credential.helper': `!${program}` }); }, args: ['credential', 'fill'], input: ASKED },
  { name: 'a credential helper for one address', set: (dir, program) => { set(dir, { 'credential.https://h.invalid.helper': `!${program}` }); }, args: ['credential', 'fill'], input: ASKED },
  ...([['gpg.program', 'openpgp'], ['gpg.openpgp.program', 'openpgp'], ['gpg.ssh.program', 'ssh'], ['gpg.ssh.defaultKeyCommand', 'ssh'], ['gpg.x509.program', 'x509']] as const).map(([key, format]) => ({
    name: `a signature's ${key}`,
    set: (dir: string, program: string) => {
      set(dir, { 'commit.gpgSign': 'true', 'gpg.format': format, ...(key === 'gpg.ssh.program' ? { 'user.signingKey': 'key::ssh-ed25519 AAAA' } : {}), [key]: program });
    },
    args: ['commit', '--allow-empty', '-qm', 'two'],
  })),
  {
    name: 'a merge driver',
    set: (dir, program) => {
      gitSync(['-C', dir, 'commit', '-qam', 'two']);
      gitSync(['-C', dir, 'switch', '-qc', 'other', 'HEAD~1']);
      writeFileSync(join(dir, 'f.txt'), 'three\n');
      gitSync(['-C', dir, 'commit', '-qam', 'three']);
      writeFileSync(join(dir, '.gitattributes'), '* merge=x\n');
      set(dir, { 'merge.x.driver': program });
    },
    args: ['merge', '-q', 'main'],
  },
  {
    name: 'the hook of the housekeeping after a fetch',
    set: (dir, program) => {
      // The test run turns housekeeping off for every git, which would hide what the bare one does.
      process.env.GIT_CONFIG_COUNT = '0';
      // Git counts the loose objects of one folder: these six blobs all go into objects/17.
      for (const text of blobsIn17()) gitSync(['-C', dir, 'hash-object', '-w', '--stdin'], { input: text });
      set(dir, { 'remote.origin.url': dir, 'gc.auto': '1', 'gc.autoDetach': 'false', 'maintenance.autoDetach': 'false', 'maintenance.strategy': 'gc', 'gc.pruneExpire': 'now', 'gc.recentObjectsHook': program });
    },
    args: ['fetch', '-q', 'origin', 'main'],
  },
];

describe.skipIf(!posix)('a program the folder names', () => {
  let dir: string;
  let marker: string;
  let program: string;
  // A shell that has the lazy fetch off already would make the partial clone's cases pass for nothing.
  const OWN = { GIT_CONFIG_GLOBAL: 'person', GIT_CONFIG_NOSYSTEM: '1', GIT_NO_LAZY_FETCH: '0', GIT_TERMINAL_PROMPT: '0' };
  const saved = [...Object.keys(OWN), 'GIT_CONFIG_COUNT'].map((name) => [name, process.env[name]] as const);

  beforeEach(() => {
    // The ordinary programs, as ones that say no: no case reaches a network or a key.
    const ordinary = join(root, 'ordinary');
    mkdirSync(ordinary);
    for (const name of ['ssh', 'gpg', 'gpgsm', 'ssh-keygen']) writeFileSync(join(ordinary, name), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
    process.env.PATH = `${ordinary}:${before.path ?? ''}`;
    Object.assign(process.env, OWN, { GIT_CONFIG_GLOBAL: join(root, 'person') });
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
    for (const [name, value] of saved) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });

  /**
   * Whether the program ran under a bare git, and whether it ran under the host's.
   * The bare one has a copy: a merge it has done leaves the host's nothing to do.
   */
  const ran = async (args: string[], input?: string): Promise<{ bare: boolean; host: boolean; error: unknown }> => {
    // What a case's own preparation ran counts for neither.
    rmSync(marker, { force: true });
    const copy = mkdtempSync(`${dir}.bare-`);
    cpSync(dir, copy, { recursive: true });
    try { gitSync(['-C', copy, ...args], { stdio: 'pipe', ...(input === undefined ? {} : { input }) }); } catch { /* A program that is no real filter may fail the bare git. */ }
    const bare = existsSync(marker);
    if (bare) unlinkSync(marker);
    const error = await new Promise<unknown>((done) => { runGit(dir, args, { windowsHide: true, ...(input === undefined ? {} : { input }) }, (failed) => { done(failed); }); });
    return { bare, host: existsSync(marker), error };
  };

  it.each(PROGRAMS)('does not run for $name', async ({ set: prepare, args, input }) => {
    prepare(dir, program);
    expect(await ran(args, input)).toMatchObject({ bare: true, host: false });
  });

  /** A clone that lacks the content of its files and says so, whose remote is then the one the case names. */
  const partial = (settings: Record<string, string> = {}): void => {
    const far = `${dir}.far`;
    gitSync(['-C', dir, 'commit', '-qam', 'two']);
    set(dir, { 'uploadpack.allowFilter': 'true', 'uploadpack.allowAnySHA1InWant': 'true' });
    gitSync(['clone', '-q', '--no-checkout', '--filter=tree:0', `file://${dir}`, far]);
    dir = far;
    set(dir, settings);
  };

  it.each([['show', 'HEAD:f.txt'], ['diff', 'HEAD~1', 'HEAD'], ['status', '--porcelain'], ['cat-file', '-e', 'HEAD:f.txt'], ['log', '-p']])('does not run for an object a %s misses', async (...args) => {
    partial({ ...SSH, 'core.sshCommand': program });
    expect(await ran(args)).toMatchObject({ bare: true, host: false });
  });

  it('does not run for an object a status misses where it is the far end\'s program', async () => {
    partial({ 'remote.origin.uploadpack': program });
    expect(await ran(['status', '--porcelain'])).toMatchObject({ bare: true, host: false });
  });

  /** A submodule, or one inside a submodule, that names the program as its own filter. Answers its file. */
  const nest = (where: string, levels: number): string => {
    const inner = join(where, 'in');
    const far = `${dir}.far`;
    if (!existsSync(far)) gitSync(['clone', '-q', '--bare', dir, far]);
    gitSync(['-c', 'protocol.file.allow=always', '-C', where, 'submodule', 'add', '-q', far, 'in']);
    let file = join(inner, 'f.txt');
    if (levels > 1) file = nest(inner, levels - 1);
    else {
      gitSync(['-C', inner, 'config', 'filter.x.clean', program]);
      writeFileSync(join(inner, '.gitattributes'), '* filter=x\n');
    }
    // The commit it has now, or git sees a change without a look inside.
    gitSync(['-C', where, 'add', 'in']);
    gitSync(['-C', where, 'commit', '-qm', 'in']);
    return file;
  };

  /** `ran`, with a file that git has to read again: the preparation's own git has noted how it was. */
  const ranOver = (file: string, args: string[]): ReturnType<typeof ran> => {
    utimesSync(file, 1, 1);
    return ran(args);
  };

  it.each([1, 2].flatMap((levels) => [
    ['add', '-A'], ['status', '--porcelain', '--ignore-submodules=none'], ['diff', 'HEAD', '--ignore-submodules=none'], ['rm', '-q', '--cached', 'in'], ['stash', 'push', '-q'],
  ].map((args) => ({ levels, args, called: args.join(' ') }))))('does not run for $called where a repository $levels down names it', async ({ levels, args }) => {
    expect(await ranOver(nest(dir, levels), args)).toMatchObject({ bare: true, host: false });
  });

  it('does not run for a checkout of the branch that holds the nested repository', async () => {
    const file = nest(dir, 1);
    gitSync(['-C', dir, 'commit', '-qam', 'two']);
    gitSync(['-C', dir, 'switch', '-qc', 'without', 'HEAD~2']);
    expect(await ranOver(file, ['checkout', 'main'])).toMatchObject({ bare: true, host: false });
  });

  it.each(['the first look at it', 'a look at another'])('goes on without a nested repository that is removed at %s', async (when) => {
    for (const name of ['a', 'b']) {
      gitSync(['clone', '-q', dir, join(dir, name)]);
      gitSync(['-C', dir, '-c', 'advice.addEmbeddedRepo=false', 'add', name]);
    }
    // Between two looks: a git that removes it before it reads the settings of the first nested one.
    const goes = join(dir, when === 'a look at another' ? 'b' : 'a');
    const real = before.path ?? '';
    writeFileSync(join(root, 'ordinary', 'git'), `#!/bin/sh\ncase "$*" in *"/a config "*) rm -rf "${goes}";; esac\nPATH="${real}" exec git "$@"\n`, { mode: 0o755 });
    const error = await new Promise<unknown>((answer) => { runGit(dir, ['add', '-A'], {}, answer); });
    expect({ error, there: existsSync(goes) }).toEqual({ error: null, there: false });
    expect(gitSync(['-C', dir, 'ls-files']).split('\n')).not.toContain(goes.slice(-1));
  });

  it('answers with an error where the folder names a setting too long for a process', async () => {
    appendFileSync(join(dir, '.git', 'config'), `[filter "${'a'.repeat(3_000_000)}"]\n\tclean = false\n`);
    const error = await new Promise<unknown>((answer) => { runGit(dir, ['status'], {}, answer); });
    expect(error).toMatchObject({ code: 'E2BIG' });
  });

  it('answers with an error where git leaves before it has read its input', async () => {
    const error = await new Promise<unknown>((answer) => { runGit(dir, ['check-ignore', '--no-such-option'], { input: 'f\n'.repeat(5_000_000) }, answer); });
    expect(error).toMatchObject({ code: 129 });
  });

  it('ends a look at a nested repository that leads back to the folder', async () => {
    gitSync(['-C', dir, 'update-index', '--add', '--cacheinfo', `160000,${gitSync(['-C', dir, 'rev-parse', 'HEAD']).trim()},in`]);
    symlinkSync('.', join(dir, 'in'));
    expect(await ran(['add', '-A'])).toMatchObject({ host: false, error: null });
  });

  it('leaves a partial clone its new worktree, whose files are fetched then', async () => {
    partial({ 'core.sshCommand': program });
    const path = `${dir}-tree`;
    await gitWorktrees().create({ repository: dir, path, base: 'HEAD', branch: 'agents/x' });
    expect(readFileSync(join(path, 'f.txt'), 'utf8')).toBe('two\n');
    expect(existsSync(marker)).toBe(false);
  });

  it('leaves the person\'s own ssh command and all their credential helpers, in their order', async () => {
    gitSync(['config', '--global', 'core.sshCommand', program]);
    set(dir, { ...SSH, 'core.sshCommand': 'false' });
    expect(await ran(FETCH)).toMatchObject({ bare: false, host: true });
    const order = join(root, 'order');
    const says = (word: string): string => `!f() { echo ${word} >> ${order}; }; f`;
    gitSync(['config', '--global', '--add', 'credential.helper', says('one')]);
    gitSync(['config', '--global', '--add', 'credential.https://h.invalid.helper', says('two')]);
    gitSync(['config', '--global', '--add', 'credential.helper', says('three')]);
    set(dir, { 'credential.helper': says('folder') });
    await new Promise<void>((done) => { runGit(dir, ['credential', 'fill'], { input: ASKED }, () => { done(); }); });
    const asked = readFileSync(order, 'utf8').trim().split('\n');
    expect(asked).toEqual(gitSync(['config', '--global', '--get-regexp', '^credential']).trim().split('\n').map((line) => /echo (\w+)/u.exec(line)?.[1]));
    expect([...asked].sort()).toEqual(['one', 'three', 'two']);
  });

  it('says which filter a new worktree was made without', async () => {
    writeFileSync(join(dir, '.gitattributes'), '* filter=own\n');
    set(dir, { 'filter.own.smudge': program });
    const said: string[] = [];
    const port = gitWorktrees({ log: (line) => { said.push(line); } });
    await port.create({ repository: dir, path: `${dir}-one`, base: 'HEAD', branch: 'agents/one' });
    expect(said).toEqual([expect.stringContaining('sets up the filter own, so')]);
    gitSync(['config', '--global', 'filter.own.smudge', 'cat']);
    await port.create({ repository: dir, path: `${dir}-two`, base: 'HEAD', branch: 'agents/two' });
    expect(said).toHaveLength(1);
  });

  it('leaves the person\'s own filter on, also where the folder names another in its place', async () => {
    writeFileSync(join(dir, '.gitattributes'), '* filter=own\n');
    gitSync(['config', '--global', 'filter.own.clean', program]);
    expect(await ran(['status', '--porcelain'])).toEqual({ bare: true, host: true, error: null });
    unlinkSync(marker);
    gitSync(['-C', dir, 'config', 'filter.own.clean', 'cat']);
    expect(await ran(['status', '--porcelain'])).toEqual({ bare: false, host: true, error: null });
  });

  it('does not run git where the folder\'s settings cannot be read', async () => {
    writeFileSync(join(dir, '.git', 'config'), '[broken\n');
    expect((await ran(['status'])).error).toMatchObject({ code: 128 });
    expect(() => gitEnvironment(dir, ['merge', '--ff-only', 'x'])).toThrow('could not list the programs');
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
