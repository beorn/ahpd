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
 * same way. A filter has a name the folder chooses, so no fixed switch reaches
 * it: the folder's filters are read first and replaced by what the person's
 * own settings say of that name, or by nothing. An agent that writes a filter
 * between that read and the run is not stopped; only running no git at all in
 * its folder is.
 *
 * `fetch` still takes the folder's `core.sshCommand` and remotes.
 */

import { execFile, spawnSync } from 'node:child_process';
import type { ExecFileException, ExecFileOptions } from 'node:child_process';

/** The `-c` pairs before every subcommand. */
export const GIT_HARDENED = [
  '-c', 'core.fsmonitor=', '-c', 'submodule.recurse=false',
  '-c', 'core.hooksPath=/dev/null', '-c', 'log.showSignature=false',
] as const;

/** The subcommands that would run a diff program or a text conversion the folder names. */
const SHOWS_CONTENT = new Set(['diff', 'show']);

/** Git's own options, before the subcommand, whose value is the next argument. */
const TAKES_VALUE = new Set(['-c', '--git-dir', '--work-tree']);

/** Where the subcommand stands, which is past the end when there is none. */
const subcommandAt = (args: readonly string[]): number => {
  let at = 0;
  while (at < args.length && args[at]?.startsWith('-') === true) at += TAKES_VALUE.has(args[at] ?? '') ? 2 : 1;
  return at;
};

/** The subcommands that never put a file's content through a filter; any other one is taken to. */
const NEVER_FILTERS = new Set([
  'branch', 'bundle', 'cat-file', 'check-ignore', 'commit-tree', 'config', 'fetch', 'for-each-ref', 'init', 'log',
  'ls-tree', 'merge-base', 'remote', 'rev-list', 'rev-parse', 'show', 'show-ref', 'symbolic-ref', 'update-ref', 'write-tree',
]);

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

/** Whose settings a filter may come from. Any other scope is the folder's. */
const PERSONS_SCOPES = new Set(['system', 'global', 'command']);

/** The argv that lists every filter setting in force, or nothing for a subcommand that filters nothing. */
const filtersArgv = (dir: string, args: readonly string[]): string[] | undefined => {
  const at = subcommandAt(args);
  const subcommand = args[at];
  if (subcommand === undefined || NEVER_FILTERS.has(subcommand)) return undefined;
  if (subcommand === 'worktree' && args[at + 1] === 'list') return undefined;
  return gitArgv(dir, [...args.slice(0, at), 'config', '--null', '--show-scope', '--get-regexp', '^filter\\..*\\.(clean|smudge|process|required)$']);
};

/**
 * `env` with every filter setting of the folder replaced by the person's own
 * of that name, or by nothing. In the environment rather than as `-c` pairs,
 * because a filter's name may hold the `=` a pair is split at.
 */
const withoutFolderFilters = (env: NodeJS.ProcessEnv, listed: string): NodeJS.ProcessEnv => {
  const persons = new Map<string, string>();
  const folders = new Set<string>();
  const fields = listed.split('\0');
  for (let at = 0; at + 1 < fields.length; at += 2) {
    const [key = '', ...value] = (fields[at + 1] ?? '').split('\n');
    if (PERSONS_SCOPES.has(fields[at] ?? '')) persons.set(key, value.length === 0 ? 'true' : value.join('\n'));
    else folders.add(key);
  }
  if (folders.size === 0) return env;
  const before = Number(env['GIT_CONFIG_COUNT']);
  let count = Number.isSafeInteger(before) && before > 0 ? before : 0;
  const own: NodeJS.ProcessEnv = { ...env };
  for (const key of folders) {
    own[`GIT_CONFIG_KEY_${String(count)}`] = key;
    own[`GIT_CONFIG_VALUE_${String(count)}`] = persons.get(key) ?? (key.endsWith('.required') ? 'false' : '');
    count++;
  }
  own['GIT_CONFIG_COUNT'] = String(count);
  return own;
};

/**
 * The environment `gitArgv(dir, args)` has to run with, for a caller that
 * starts its own `git` and waits for it. Throws when the folder's filters
 * cannot be read, since git would then run them.
 */
export const gitEnvironment = (dir: string, args: readonly string[], env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv => {
  const argv = filtersArgv(dir, args);
  if (argv === undefined) return env;
  const listed = spawnSync('git', argv, { encoding: 'utf8', env, windowsHide: true });
  if (listed.error) throw listed.error;
  // Exit 1 is git's answer for no such setting.
  if (listed.status !== 0 && listed.status !== 1) throw new Error(`git could not list the filters of ${dir}: ${listed.stderr.trim()}`);
  return withoutFolderFilters(env, listed.stdout);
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
 * `git` with `gitArgv`'s argv and the person's own filters, run in `dir` and
 * kept among the ones running until it closes. `input` is written to it and
 * its stdin closed.
 *
 * Windows will not remove a folder that a process is working in, and each of
 * these runs in a session's folder: a host that closed while one ran left that
 * folder busy behind it. `gitSettled` is what a close waits on.
 */
export const runGit = (
  dir: string,
  args: readonly string[],
  options: ExecFileOptions & { input?: string },
  done: (error: ExecFileException | null, out: string, err: string) => void,
): void => {
  const started = Date.now();
  const argv = gitArgv(dir, args);
  const listing = filtersArgv(dir, args);
  const { input, ...own } = options;
  const closed = new Promise<void>((resolve) => {
    const start = (env: NodeJS.ProcessEnv | undefined): void => {
      const child = execFile('git', argv, { ...own, ...(env === undefined ? {} : { env }), encoding: 'utf8' }, (error, out, err) => done(error, out, err));
      child.once('close', () => resolve());
      child.once('error', () => resolve());
      if (input !== undefined) child.stdin?.end(input);
    };
    if (listing === undefined) return start(options.env);
    execFile('git', listing, { ...own, encoding: 'utf8' }, (error, out, err) => {
      // Exit 1 is git's answer for no such setting. Any other failure leaves
      // the filters unknown, and git is not run over them.
      if (error === null || error.code === 1) return start(withoutFolderFilters(options.env ?? process.env, out));
      done(error, '', err);
      resolve();
    });
  });

  void closed.then(() => { timed(dir, args, Date.now() - started); });
  running.add(closed);
  void closed.then(() => running.delete(closed));
};

/** Settles once every `git` that `runGit` had started by now has closed. */
export const gitSettled = (): Promise<void> => Promise.all([...running]).then(() => undefined);
