/**
 * The argv every `git` this host runs is given.
 *
 * A repository's own files can make git run a program: an fsmonitor its config
 * names, and a submodule's config reached by recursing into a gitlink and a
 * `.git` an agent wrote inside a worktree. So each run turns off the fsmonitor
 * and submodule recursion with `-c`, and a subcommand that would look into
 * submodules is told `--ignore-submodules`.
 *
 * Hooks, an external diff, a text conversion and a signature check are off the
 * same way, and so is the housekeeping a fetch or a merge ends with, which runs
 * a hook the config names.
 *
 * A filter has a name the folder chooses, and a connection's programs may be
 * the person's own, so no fixed switch reaches those: the folder's settings are
 * read first and replaced by the person's own, or by git's ordinary program. A
 * read connects too, for an object a partial clone lacks, so a subcommand that
 * is run without that look has no network. A repository nested in the folder has
 * settings of its own, and a subcommand that looks inside one obeys them, so the
 * look takes those in too. An agent that writes a setting
 * between the look and the run is not stopped; only running no git at all in
 * its folder is.
 */

import { execFile, spawnSync } from 'node:child_process';
import type { ExecFileException, ExecFileOptions } from 'node:child_process';
import { existsSync, realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';

/** The `-c` pairs before every subcommand. */
export const GIT_HARDENED = [
  '-c', 'core.fsmonitor=', '-c', 'submodule.recurse=false',
  '-c', 'core.hooksPath=/dev/null', '-c', 'log.showSignature=false',
  '-c', 'protocol.ext.allow=never', '-c', 'maintenance.auto=false',
] as const;

/** The subcommands that would run a diff program or a text conversion the folder names. */
const SHOWS_CONTENT = new Set(['diff', 'log', 'show']);

/** The far end's program, which git takes from the first setting it reads, so that no later one replaces the folder's. */
const FAR_PROGRAM: Record<string, string> = { fetch: '--upload-pack=git-upload-pack', push: '--receive-pack=git-receive-pack' };

/** Git's own options, before the subcommand, whose value is the next argument. */
const TAKES_VALUE = new Set(['-c', '-C', '--config-env', '--git-dir', '--work-tree']);

/** Where the subcommand stands, which is past the end when there is none. */
const subcommandAt = (args: readonly string[]): number => {
  let at = 0;
  while (at < args.length && args[at]?.startsWith('-') === true) at += TAKES_VALUE.has(args[at] ?? '') ? 2 : 1;
  return at;
};

/** The subcommands that need no filter and no network. They run without the network; any other one after a look at the settings. */
const OFFLINE = new Set([
  'branch', 'cat-file', 'check-ignore', 'commit-tree', 'config', 'for-each-ref', 'init', 'log',
  'ls-tree', 'merge-base', 'remote', 'rev-list', 'rev-parse', 'show-ref', 'symbolic-ref', 'update-ref', 'write-tree',
]);

/** No fetch of a missing object. A git older than the first variable reads the second, which allows no protocol there is. */
const NO_NETWORK = { GIT_NO_LAZY_FETCH: '1', GIT_ALLOW_PROTOCOL: 'none' } as const;

/** The subcommands that take `--ignore-submodules`. */
const IGNORES_SUBMODULES = new Set(['status', 'diff', 'diff-index', 'diff-files']);

/**
 * `git -c ... -C <dir> <args>`, with `--ignore-submodules` right after a
 * subcommand that takes it, and the folder's diff programs off for one that
 * would run them. A caller's own `-c` pairs before the subcommand
 * are kept where they are.
 */
export const gitArgv = (dir: string, args: readonly string[]): string[] => {
  const at = subcommandAt(args);
  const subcommand = args[at];
  const added = [
    ...(subcommand !== undefined && IGNORES_SUBMODULES.has(subcommand) ? ['--ignore-submodules'] : []),
    ...(subcommand !== undefined && SHOWS_CONTENT.has(subcommand) ? ['--no-ext-diff', '--no-textconv'] : []),
    // Its summary of local changes looks inside every nested repository of the branch it goes to.
    ...(subcommand === 'checkout' ? ['--quiet'] : []),
    ...(subcommand === 'fetch' || subcommand === 'push' ? [FAR_PROGRAM[subcommand] ?? ''] : []),
  ];
  const own = [...args.slice(0, at + 1), ...added, ...args.slice(at + 1)];
  // `git -C ''` runs in the current folder: a folder lost on the way here would
  // run git in whatever repository this process was started in.
  if (dir === '') throw new Error(`git ${own.join(' ')} was given no folder to run in`);
  // `git diff` refreshes the index it reads unless told not to, which rewrites
  // `.git/index` after a stat-only change; a read must leave the index alone.
  const noRefresh = subcommand === 'diff' ? ['-c', 'diff.autoRefreshIndex=false'] : [];
  return [...GIT_HARDENED, ...noRefresh, '-C', dir, ...own];
};

/** Whose settings may name a program. Any other scope is the folder's. */
const PERSONS_SCOPES = new Set(['system', 'global', 'command']);

/** Every setting that names a program, as git spells the key. */
const PROGRAMS = `^(${[
  'filter\\..*\\.(clean|smudge|process|required)', 'merge\\..*\\.driver', 'gpg\\.(.*\\.)?(program|defaultkeycommand)',
  'core\\.(sshcommand|gitproxy|askpass|alternaterefscommand)', 'credential\\.(.*\\.)?helper', 'remote\\..*\\.(uploadpack|vcs)',
].join('|')})$`;

/** What stands in for a folder's setting where git would try to run an empty one. */
const ORDINARY: Record<string, string> = {
  'core.sshcommand': 'ssh', 'gpg.program': 'gpg', 'gpg.openpgp.program': 'gpg', 'gpg.ssh.program': 'ssh-keygen', 'gpg.x509.program': 'gpgsm',
};

/** One setting: its scope, its key and its value. */
type Setting = [scope: string, key: string, value: string];

const settingsIn = (listed: string): Setting[] => {
  const found: Setting[] = [];
  const fields = listed.split('\0');
  for (let at = 0; at + 1 < fields.length; at += 2) {
    const [key = '', ...value] = (fields[at + 1] ?? '').split('\n');
    found.push([fields[at] ?? '', key, value.length === 0 ? 'true' : value.join('\n')]);
  }
  return found;
};

/** The subcommands that run a `status` inside each repository the index holds, whatever its settings say to ignore. */
const LOOKS_INSIDE = new Set(['add', 'rm', 'stash']);

/** Where the repositories are that an index listed by `ls-files --stage -z` holds and that are checked out. */
const nestedIn = (dir: string, listed: string): string[] => listed.split('\0')
  .filter((line) => line.startsWith('160000 '))
  .map((line) => resolve(dir, line.slice(line.indexOf('\t') + 1)))
  .filter((root) => existsSync(join(root, '.git')));

/** One git a look at the settings runs, before the one asked for, and the nested repository it reads. */
interface Look { argv: string[]; env: NodeJS.ProcessEnv; nested?: string }

/** Whether a look failed because its nested repository was removed meanwhile. Git will not look into it either. */
const isGone = ({ nested }: Look): boolean => nested !== undefined && !existsSync(join(nested, '.git'));

/** The most one look may print: an index of a million files. */
const LOOK_BYTES = 256 * 1024 * 1024;

/**
 * The environment `git <args>` in `dir` is run in. Each `yield` is a git whose
 * output the caller hands back, so that a caller that waits and one that does
 * not take the same steps.
 */
function* environmentFor(
  dir: string, args: readonly string[], env: NodeJS.ProcessEnv, leftOut?: (filter: string) => void,
): Generator<Look, NodeJS.ProcessEnv, string> {
  const at = subcommandAt(args);
  const subcommand = args[at];
  const offline: NodeJS.ProcessEnv = { ...env, ...NO_NETWORK };
  if (subcommand === undefined || OFFLINE.has(subcommand) || (subcommand === 'worktree' && args[at + 1] === 'list')) return offline;
  const programs = ['config', '--null', '--show-scope', '--get-regexp', PROGRAMS];
  const index = ['ls-files', '--stage', '-z', ':/'];
  const settings = settingsIn(yield { argv: gitArgv(dir, [...args.slice(0, at), ...programs]), env: offline });
  if (LOOKS_INSIDE.has(subcommand) || args.includes('--ignore-submodules=none')) {
    // Git gives a nested repository its own index, never the caller's.
    const { GIT_INDEX_FILE: _callers, ...inside } = offline;
    const seen = new Set<string>();
    const roots = nestedIn(dir, yield { argv: gitArgv(dir, [...args.slice(0, at), ...index]), env: offline });
    for (const root of roots) {
      let real: string;
      try { real = realpathSync(root); }
      catch { continue; } // Removed since the index was read.
      if (seen.has(real)) continue;
      seen.add(real);
      settings.push(...settingsIn(yield { argv: gitArgv(root, programs), env: inside, nested: root }).filter(([scope]) => !PERSONS_SCOPES.has(scope)));
      // Read by the same loop, which goes on to what is added here.
      roots.push(...nestedIn(root, yield { argv: gitArgv(root, index), env: inside, nested: root }));
    }
  }
  return withoutFolderPrograms(env, args, settings, leftOut);
}

/**
 * `env` with every program setting of the folder replaced: by git's ordinary
 * program or none, and after that by all of the person's own in their order,
 * since a credential helper has several values. In the environment rather than
 * as `-c` pairs, because a name may hold the `=` a pair is split at.
 * `leftOut` hears the name of each filter that only the folder sets.
 */
const withoutFolderPrograms = (
  env: NodeJS.ProcessEnv, args: readonly string[], settings: readonly Setting[], leftOut?: (filter: string) => void,
): NodeJS.ProcessEnv => {
  const persons: [string, string][] = [];
  const folders = new Set<string>();
  for (const [scope, key, value] of settings) {
    if (PERSONS_SCOPES.has(scope)) persons.push([key, value]);
    else folders.add(key);
  }
  if (folders.size === 0) return env;
  const own: NodeJS.ProcessEnv = { ...env };
  // Git takes the first of these it reads, so a later setting replaces neither.
  if (folders.has('core.gitproxy')) own['GIT_PROXY_COMMAND'] ??= '';
  if ([...folders].some((key) => key.endsWith('.uploadpack'))) {
    const connects = ['fetch', 'push'].includes(args[subcommandAt(args)] ?? '');
    Object.assign(own, connects ? { GIT_NO_LAZY_FETCH: '1' } : NO_NETWORK);
  }
  const instead = [...folders].map((key): [string, string] => [key, ORDINARY[key] ?? (key.endsWith('.required') ? 'false' : '')]);
  const before = Number(env['GIT_CONFIG_COUNT']);
  let count = Number.isSafeInteger(before) && before > 0 ? before : 0;
  for (const [key, value] of [...instead, ['credential.helper', ''], ...persons] as [string, string][]) {
    own[`GIT_CONFIG_KEY_${String(count)}`] = key;
    own[`GIT_CONFIG_VALUE_${String(count)}`] = value;
    count++;
  }
  own['GIT_CONFIG_COUNT'] = String(count);
  const filterOf = (key: string): string | undefined => /^filter\.(.*)\.(?:clean|smudge|process)$/su.exec(key)?.[1];
  const kept = new Set(persons.map(([key]) => filterOf(key)));
  for (const name of new Set([...folders].map(filterOf))) if (name !== undefined && !kept.has(name)) leftOut?.(name);
  return own;
};

/**
 * The environment `gitArgv(dir, args)` has to run with, for a caller that
 * starts its own `git` and waits for it. Throws when the folder's settings
 * cannot be read, since git would then run what they name.
 */
export const gitEnvironment = (dir: string, args: readonly string[], env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv => {
  const looks = environmentFor(dir, args, env);
  let look = looks.next();
  while (look.done !== true) {
    const listed = spawnSync('git', look.value.argv, { encoding: 'utf8', env: look.value.env, maxBuffer: LOOK_BYTES, windowsHide: true });
    if (listed.error) throw listed.error;
    // Exit 1 is git's answer for no such setting.
    if (listed.status !== 0 && listed.status !== 1 && !isGone(look.value)) throw new Error(`git could not list the programs the settings of ${dir} name: ${listed.stderr.trim()}`);
    look = looks.next(listed.stdout);
  }
  return look.value;
};

/** Every `git` this process started through `runGit` that has not closed yet. */
const running = new Set<Promise<void>>();

/** How long a `git` runs before it is said to be slow, in milliseconds. */
export const SLOW_GIT_MS = 2000;

/** Who hears of a slow `git`: the host's log at debug level, once a host has said so. */
let slowGitListener: ((line: string) => void) | undefined;

/**
 * Hear of every `git` that runs longer than `SLOW_GIT_MS`, as one line naming
 * the folder, the arguments and the time. One listener for the process,
 * because `runGit` is one for the process; `undefined` stops hearing.
 *
 * A git call that stalls on a Windows runner leaves a case that times out with
 * nothing to say which call it was, and this is what says it.
 */
export const onSlowGit = (listener: ((line: string) => void) | undefined): void => {
  slowGitListener = listener;
};

/**
 * The line for a slow `git`, said to the listener when it ran longer than
 * `SLOW_GIT_MS`, and written to stderr when it ran longer than
 * `AHPD_GIT_SLOW_MS`, which a CI job sets so a failing run's log names it.
 * `runGit` times every call of the host with it, and `tools/git.ts` every
 * call a test makes itself.
 */
export const timed = (dir: string, args: readonly string[], ms: number): void => {
  const line = `slow git: ${String(ms)} ms for git ${args.join(' ')} in ${dir}`;
  if (ms > SLOW_GIT_MS) slowGitListener?.(line);
  const limit = Number(process.env['AHPD_GIT_SLOW_MS']);
  if (Number.isFinite(limit) && limit > 0 && ms > limit) process.stderr.write(`${line}\n`);
};

/**
 * `git` with `gitArgv`'s argv and the person's own programs, run in `dir` and
 * kept among the ones running until it closes. `input` is written to it and
 * its stdin closed. `leftOut` hears each filter that only the folder sets.
 *
 * Windows will not remove a folder that a process is working in, and each of
 * these runs in a session's folder: a host that closed while one ran left that
 * folder busy behind it. `gitSettled` is what a close waits on.
 */
export const runGit = (
  dir: string,
  args: readonly string[],
  options: ExecFileOptions & { input?: string; leftOut?: (filter: string) => void },
  done: (error: ExecFileException | null, out: string, err: string) => void,
): void => {
  const started = Date.now();
  const argv = gitArgv(dir, args);
  const { input, leftOut, ...own } = options;
  const looks = environmentFor(dir, args, options.env ?? process.env, leftOut);
  const closed = new Promise<void>((resolve) => {
    const start = (env: NodeJS.ProcessEnv): void => {
      const child = execFile('git', argv, { ...own, env, encoding: 'utf8' }, (error, out, err) => done(error, out, err));
      child.once('close', () => resolve());
      child.once('error', () => resolve());
      // A git that leaves before it has read its input says why by its exit.
      child.stdin?.on('error', () => undefined);
      if (input !== undefined) child.stdin?.end(input);
    };
    const failed = (error: ExecFileException, err: string): void => {
      done(error, '', err);
      resolve();
    };
    // Called from a callback, where a throw would end the host: a folder may
    // name a setting that is longer than a process can be given.
    const next = (said: string): void => {
      try {
        const look = looks.next(said);
        if (look.done === true) return start(look.value);
        execFile('git', look.value.argv, { ...own, env: look.value.env, maxBuffer: LOOK_BYTES, encoding: 'utf8' }, (error, out, err) => {
          // Exit 1 is git's answer for no such setting. Any other failure leaves
          // the programs unknown, and git is not run over them.
          if (error === null || error.code === 1) return next(out);
          if (isGone(look.value)) return next('');
          failed(error, err);
        });
      }
      catch (error) { failed(error as ExecFileException, (error as Error).message); }
    };
    next('');
  });

  void closed.then(() => { timed(dir, args, Date.now() - started); });
  running.add(closed);
  void closed.then(() => running.delete(closed));
};

/** Settles once every `git` that `runGit` had started by now has closed. */
export const gitSettled = (): Promise<void> => Promise.all([...running]).then(() => undefined);
