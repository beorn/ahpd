/**
 * The deploy layer (#38276): one call places service S on machine M at version X.
 *
 * Every rule here is @cto's d9b6519a ruling, in its own words where it has them:
 *
 * - the version resolves once to a commit sha, and the fetch checks the commit is reachable from the service's
 *   declared repo and ref; the log records the sha;
 * - steps are fetch (a git worktree from one object store per repo), build, before_switch, switch (one atomic
 *   rename of a `current` symlink), check, log; the log writes `started <from>-><to>` before any step;
 * - a failed check switches back only when the service declares `migrations: expand-only` AND has a check, and the
 *   report then says the migration stays applied; otherwise the new folder stays live and the failure is loud;
 * - no check means `switched, unchecked`, never `healthy`;
 * - a second deploy of the same service on the same machine is refused by name with the running deploy's id, and
 *   there is no queue;
 * - an unfinished deploy found at start is reported as `outcome unknown: <step>`, never resumed or retried.
 *
 * ahpd itself is not deployed by this driver (@cto ca6ae480): on our machines it is a Nix profile that
 * process-compose starts, so a failed upgrade is undone with `nix profile rollback`, not by a switch back here.
 */
import { createHash, randomUUID } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import {
  appendFileSync,
  existsSync,
  linkSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { hostname } from 'node:os';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';

/** A value that is only ever a reference: the deploy never carries a secret, the machine's vault does. */
export interface DeploySecret {
  readonly $secret: string;
}

/** A command the deploy runs, as the declaration gives it. Secrets reach it only as references. */
export interface DeployCommand {
  readonly command: string;
  readonly args?: readonly string[];
  readonly cwd?: string;
  /** Variables for this step. A value is `{ $secret: "<scope>:<name>" }`; a plain value is refused, not passed. */
  readonly env?: Readonly<Record<string, DeploySecret>>;
  /** How long the step may run before its process group is killed; the step's default when absent. */
  readonly timeoutMs?: number;
}

/** How long each checked step may run when the declaration names no timeout (@cto 2026-11-25). */
export const STEP_TIMEOUT_MS = { build: 30 * 60_000, before_switch: 10 * 60_000, check: 5 * 60_000 } as const;

/** The most standard output a keep command may print, in bytes; past it the keep command fails rather than be read cut short. */
const STDOUT_BOUND = 1024 * 1024;

/** The variables a step inherits besides the ones its declaration names. Nothing else from ahpd's environment. */
const MINIMAL_ENV = ['PATH', 'HOME', 'LANG', 'TMPDIR'] as const;

/** Reads a `$secret` reference from the machine's vault; `undefined` when it has no value. */
export type SecretReader = (ref: string) => undefined | string | Promise<undefined | string>;

/** Sysexits' EX_NOINPUT, which `ahpd secrets exec` also answers a missing value with. */
export const EXIT_NO_VALUE = 78;

/** One service's deploy declaration. Absent steps are absent on purpose; a missing check is reported, not assumed. */
export interface DeployDeclaration {
  /** The repository the version must be reachable from. A local path or a URL git can fetch. */
  readonly repo: string;
  /** The declared ref, e.g. `main`. Reachability is checked against this ref, not main by accident. */
  readonly ref: string;
  /** `expand-only` is the only value, and the only value that permits an automatic switch-back. */
  readonly migrations?: 'expand-only';
  readonly build?: DeployCommand;
  /** Runs on the new release while `current` still points at the old one. */
  readonly beforeSwitch?: DeployCommand;
  /** Runs after the switch. Its absence is what makes a deploy `switched, unchecked`. */
  readonly check?: DeployCommand;
  /**
   * How many release folders to keep, current included; the measured default below when absent. Or a command that
   * prints the shas still in use, one per line: current, the way back and those are kept, and the rest is reaped a
   * little at a time (#38276 Arc B slice 1, @cto f5b5ee2b).
   */
  readonly keep?: number | DeployCommand;
  /**
   * An absolute directory that holds the releases instead of the state directory: `<releases>/<sha>` and
   * `<releases>/current`. The driver then fetches nothing; the build makes `<releases>/<sha>` itself, and the journal
   * and lock stay in the state directory. Needs `keep` as a command, so commit-time pruning never touches a release
   * home the driver does not own (#38276 Arc B slice 1, @cto f5b5ee2b).
   */
  readonly releases?: string;
}

/**
 * Releases kept by default, from the measured disk on /hh/dev (#38276 row 6): 52 G total, of which 40 G is the git
 * object store one worktree per release shares, 2.6 G node_modules and 6.7 G working tree, so a kept release costs
 * about 9 G. Three releases are about 28 G against 414 G free; five would be 46 G for no deploy benefit.
 */
export const DEFAULT_KEEP = 3;

export interface DeployStepResult {
  readonly step: DeployStep;
  readonly ok: boolean;
  readonly ms: number;
  readonly code?: number | null;
  /** The step's own last words, kept for the journal's reader. Never handed to a remote caller: a build may print a secret. */
  readonly output?: string;
  /** True when the step was killed at its timeout, so the report says "timed out after N" rather than an exit code. */
  readonly timedOut?: boolean;
}

export type DeployStep = 'resolve' | 'fetch' | 'build' | 'before_switch' | 'switch' | 'check';

export type DeployState =
  | { readonly state: 'switched, checked'; readonly sha: string; readonly from: string | null }
  | { readonly state: 'switched, unchecked'; readonly sha: string; readonly from: string | null }
  | {
      readonly state: 'switched back, migration stays applied';
      readonly sha: string;
      readonly from: string | null;
      readonly reason: string;
    }
  | {
      readonly state: 'failed, new release live' | 'failed, last good still live' | 'failed, no release live' | 'failed, live release unknown';
      readonly sha: string;
      readonly from: string | null;
      readonly step: DeployStep;
      readonly reason: string;
    }
  | {
      readonly state: 'outcome unknown';
      readonly sha: string | null;
      readonly step: DeployStep;
      readonly deployId: string;
    }
  | {
      readonly state: 'refused, command not allowed';
      /** A step, or `keep`: a keep command runs on the machine like a step, so the same gate answers it (#38276). */
      readonly step: DeployStep | 'keep';
      readonly reason: string;
    }
  | { readonly state: 'refused, deploy running'; readonly deployId: string }
  | { readonly state: 'refused, invalid declaration'; readonly reason: string };

export interface DeployResult {
  readonly service: string;
  /** The id this deploy was given: what the journal, the refusal and the future AHP method all name it by. */
  readonly deployId: string;
  readonly sha: string;
  readonly from: string | null;
  readonly steps: readonly DeployStepResult[];
  readonly outcome: DeployState;
}

export interface DeployLayout {
  /** The host state directory; every path below is derived from it and the service name. */
  readonly stateDir: string;
  readonly service: string;
  /** The declaration's `releases` directory, when it names one: release folders and `current` live there instead. */
  readonly releases?: string;
}

const paths = ({ stateDir, service, releases }: DeployLayout) => {
  const root = join(stateDir, 'deploy', service);
  // Only the release folders and their link move (#38276 Arc B slice 1, @cto f5b5ee2b): the journal and the lock are
  // the driver's own record, so they stay with the driver's state whichever directory holds the releases.
  const home = releases ?? join(root, 'releases');
  return {
    root,
    objects: join(root, 'objects'),
    releases: home,
    current: releases === undefined ? join(root, 'current') : join(releases, 'current'),
    journal: join(root, 'deploy.log'),
    lock: join(root, 'deploy.lock'),
  };
};

/** One line, append-only, newest last. A reader of the log never needs the process that wrote it. */
const journal = (layout: DeployLayout, event: Readonly<Record<string, unknown>>): void => {
  mkdirSync(paths(layout).root, { recursive: true });
  appendFileSync(paths(layout).journal, `${JSON.stringify({ at: new Date().toISOString(), ...event })}\n`);
};

export interface DeployLock {
  readonly deployId: string;
  readonly step: DeployStep;
  readonly pid: number;
  /** The pid's own start time (Linux), so a reused pid cannot pass for the deploy that held the lock. */
  readonly pidStart?: string;
  readonly startedAt: string;
  readonly from: string | null;
  readonly to: string;
}

const readLock = (layout: DeployLayout): DeployLock | undefined => {
  const file = paths(layout).lock;
  if (!existsSync(file)) return undefined;
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as DeployLock;
  } catch {
    // A lock we cannot read is still a lock: the deploy that wrote it may be mid-step.
    return { deployId: 'unreadable', step: 'resolve', pid: -1, startedAt: '', from: null, to: '' };
  }
};

/**
 * The lock body in a file of its own beside the lock, so the lock itself only ever appears or changes whole. A reader
 * polls the lock while the child takes it and moves it through the steps; an empty or half-written lock reads as
 * 'unreadable', and the plugin then refuses its own deploy as RUNNING (#39160).
 */
const writeLockBody = (layout: DeployLayout, body: DeployLock): string => {
  const staged = `${paths(layout).lock}.${String(process.pid)}.${randomUUID()}`;
  writeFileSync(staged, `${JSON.stringify(body)}\n`, { flag: 'wx' });
  return staged;
};

/**
 * Take the deploy lock, or say who holds it. `link` is the whole mutual exclusion: it refuses a name that exists, so
 * of two calls one wins, and the winner's lock appears with its body already in it.
 */
const takeLock = (layout: DeployLayout, body: DeployLock): boolean => {
  mkdirSync(paths(layout).root, { recursive: true });
  const staged = writeLockBody(layout, body);
  try {
    linkSync(staged, paths(layout).lock);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') return false;
    throw error;
  } finally {
    rmSync(staged, { force: true });
  }
};

/** Replace the held lock's body whole: a rename swaps the name in one step, so a reader sees the old body or the new. */
const rewriteLock = (layout: DeployLayout, body: DeployLock): void => {
  renameSync(writeLockBody(layout, body), paths(layout).lock);
};

/** Move the lock's step forward before the step runs, so a crash names the step it was in. */
const setLockStep = (layout: DeployLayout, body: DeployLock, step: DeployStep): DeployLock => {
  const next = { ...body, step };
  rewriteLock(layout, next);
  return next;
};

const releaseLock = (layout: DeployLayout): void => {
  rmSync(paths(layout).lock, { force: true });
};

const git = (args: readonly string[], cwd?: string) =>
  spawnSync('git', [...args], { cwd, encoding: 'utf8', env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } });

/** One object store per repo, shared by every release worktree of that repo. */
const objectStore = (layout: DeployLayout, repo: string): string => {
  const key = createHash('sha256').update(repo).digest('hex').slice(0, 16);
  return join(paths(layout).objects, `${basename(repo).replace(/\.git$/u, '')}-${key}.git`);
};

const ensureObjectStore = (layout: DeployLayout, repo: string): string => {
  const store = objectStore(layout, repo);
  if (existsSync(store)) return store;
  mkdirSync(paths(layout).objects, { recursive: true });
  const made = spawnSync('git', ['init', '--bare', store], { encoding: 'utf8' });
  if (made.status !== 0) throw new Error(`deploy: git init --bare ${store} failed: ${made.stderr}`);
  const remote = spawnSync('git', ['-C', store, 'remote', 'add', 'origin', repo], { encoding: 'utf8' });
  if (remote.status !== 0) throw new Error(`deploy: git remote add failed in ${store}: ${remote.stderr}`);
  return store;
};

/**
 * Resolve X once to a sha and prove the commit is reachable from the declared repo and ref. `version` may be a ref
 * (`main`), a tag, or a sha prefix; whatever it is, what comes back is one full sha or a refusal by name.
 */
export const resolveVersion = (
  layout: DeployLayout,
  declaration: Pick<DeployDeclaration, 'repo' | 'ref'>,
  version: string,
): string => {
  if (layout.releases !== undefined) {
    // #38276 Arc B slice 1 (@cto f5b5ee2b): with `releases` the driver fetches nothing, so there is no object store to
    // resolve in. The smallest correct source is the declared repo itself, read in place: the same rev-parse and the
    // same merge-base --is-ancestor against the declared ref, with its branches as refs/heads/* instead of the store's
    // refs/remotes/origin/*. That needs repo to be a local repository path; a URL would need the fetch this mode drops.
    if (!isAbsolute(declaration.repo) || git(['-C', declaration.repo, 'rev-parse', '--git-dir']).status !== 0) {
      throw new Error(`deploy: with releases the driver fetches nothing, so repo must be an absolute path to a local git repository; ${declaration.repo} is not one`);
    }
    return resolveIn(declaration.repo, 'refs/heads/', declaration, version);
  }
  const store = ensureObjectStore(layout, declaration.repo);
  const fetched = git(['-C', store, 'fetch', '--quiet', '--prune', 'origin', `+refs/heads/*:refs/remotes/origin/*`, '+refs/tags/*:refs/tags/*']);
  if (fetched.status !== 0) throw new Error(`deploy: fetch of ${declaration.repo} failed: ${fetched.stderr.trim()}`);
  return resolveIn(store, 'refs/remotes/origin/', declaration, version);
};

/** The resolve rule itself, in a git directory whose copies of the declared repo's branches sit under `branches`. */
const resolveIn = (
  store: string,
  branches: string,
  declaration: Pick<DeployDeclaration, 'repo' | 'ref'>,
  version: string,
): string => {
  const remoteRef = `${branches}${declaration.ref}`;
  const refCheck = git(['-C', store, 'rev-parse', '--verify', '--quiet', `${remoteRef}^{commit}`]);
  if (refCheck.status !== 0) {
    throw new Error(`deploy: ${declaration.repo} has no ref ${declaration.ref} (looked for ${remoteRef})`);
  }
  // The object store tracks the declared repo's branches only as refs/remotes/origin/* (a local repo as refs/heads/*),
  // so a version that names a branch or a tag has to be looked for there too.
  const existing = (ref: string): boolean => git(['-C', store, 'rev-parse', '--verify', '--quiet', ref]).status === 0;
  let resolved = git(['-C', store, 'rev-parse', '--verify', '--quiet', `${version}^{commit}`]);
  if (resolved.status !== 0) {
    for (const candidate of [`${branches}${version}`, `refs/tags/${version}`]) {
      const attempt = git(['-C', store, 'rev-parse', '--verify', '--quiet', `${candidate}^{commit}`]);
      if (attempt.status !== 0) continue;
      resolved = attempt;
      break;
    }
  }
  if (resolved.status !== 0) throw new Error(`deploy: ${version} is not a commit in ${declaration.repo}`);
  const sha = resolved.stdout.trim();
  // Naming a published branch or tag is a deliberate choice and deploys it. A raw object id has to be on the
  // declared ref's lineage, so a commit from an unrelated branch is refused by name instead of shipped by accident.
  const byName = existing(`${branches}${version}`) || existing(`refs/tags/${version}`);
  if (!byName) {
    const reachable = git(['-C', store, 'merge-base', '--is-ancestor', sha, remoteRef]);
    if (reachable.status !== 0) {
      throw new Error(`deploy: ${version} (${sha}) is not reachable from ${declaration.ref} in ${declaration.repo}`);
    }
  }
  return sha;
};

const readCurrentRelease = (layout: DeployLayout): string | null => {
  const link = paths(layout).current;
  let target: string;
  try {
    target = readlinkSync(link);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
  // Only a missing link means no release. A dangling link or non-directory target is an unreadable release.
  if (!statSync(link).isDirectory()) throw new Error(`${link} does not point to a release directory`);
  return basename(target);
};

/** What `current` points at today, as the release folder's name, or null when no release can be shown. */
export const currentRelease = (layout: DeployLayout): string | null => {
  try { return readCurrentRelease(layout); } catch { return null; }
};

/**
 * Runs one step in its own process group, with a minimal environment and a timeout (@cto 2026-11-25).
 *
 * Three rules, each a hole that was open: a build inherited every token ahpd holds, so the environment is PATH, HOME,
 * LANG and TMPDIR plus the step's own `$secret` references, read from the vault; a build with no timeout can hold the
 * lock forever, so each step has one and its expiry kills the whole group rather than the one process; and a missing
 * secret starts nothing, answering 78 with the reference named - the same answer `ahpd secrets exec` gives.
 */
const runStep = async (
  step: DeployStep, command: DeployCommand | undefined, cwd: string, secrets: SecretReader | undefined, machine: string,
  driverEnv: Readonly<Record<string, string>> = {}, absoluteCwd = false,
): Promise<DeployStepResult> => {
  if (command === undefined) return { step, ok: true, ms: 0 };
  const timeout = command.timeoutMs ?? (step === 'build' || step === 'before_switch' || step === 'check' ? STEP_TIMEOUT_MS[step] : undefined);
  const { stdout: _stdout, ...ran } = await runCommand(command, cwd, secrets, machine, timeout, driverEnv, absoluteCwd);
  return { step, ...ran };
};

/**
 * One command under runStep's three rules, for a step or for a keep command. `driverEnv` is what the driver itself
 * tells the command (a releases build's sha and folder); it is set last, so a declaration cannot pass for it. `stdout`
 * is the command's whole standard output, which only a keep command reads.
 */
const runCommand = async (
  command: DeployCommand, cwd: string, secrets: SecretReader | undefined, machine: string, timeout: number | undefined,
  driverEnv: Readonly<Record<string, string>> = {}, absoluteCwd = false,
): Promise<Omit<DeployStepResult, 'step'> & { readonly stdout: string | undefined }> => {
  const started = Date.now();
  const env: Record<string, string> = {};
  for (const key of MINIMAL_ENV) {
    const value = process.env[key];
    if (value !== undefined) env[key] = value;
  }
  for (const [key, value] of Object.entries(command.env ?? {})) {
    const read = secrets === undefined ? undefined : await secrets(value.$secret);
    if (read === undefined) {
      // Starting the command without the variable would be a program that half works; nothing runs instead.
      return { ok: false, ms: Date.now() - started, code: EXIT_NO_VALUE, output: `secret ${value.$secret} has no value on ${machine}; nothing was started`, stdout: '' };
    }
    env[key] = read;
  }
  Object.assign(env, driverEnv);
  return await new Promise((settle) => {
    let output = '';
    // Whole, up to a bound: a keep list cut short would read as valid and reap a release still in use, so past the
    // bound it is dropped and the keep command fails instead.
    let stdout: string | undefined = '';
    const collect = (chunk: Buffer): void => { output = `${output}${chunk.toString('utf8')}`.slice(-4000); };
    const child = spawn(command.command, [...(command.args ?? [])], {
      // #38276: in releases mode an absolute cwd is used as written (the dev row's verbs run from /hh/dev, never from a
      // release); elsewhere a cwd stays relative to the release, as it always was.
      cwd: command.cwd === undefined ? cwd : absoluteCwd && isAbsolute(command.cwd) ? command.cwd : join(cwd, command.cwd),
      env,
      // Its own group, so expiry can kill what the step started as well as the step.
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    child.stdout?.on('data', (chunk: Buffer) => {
      collect(chunk);
      if (stdout !== undefined) stdout = stdout.length + chunk.length > STDOUT_BOUND ? undefined : `${stdout}${chunk.toString('utf8')}`;
    });
    child.stderr?.on('data', collect);
    let timedOut = false;
    const timer = timeout === undefined ? undefined : setTimeout(() => {
      timedOut = true;
      if (child.pid === undefined) return;
      try {
        process.kill(-child.pid, 'SIGKILL');
      } catch {
        // The group is already gone; `close` still fires and says how it ended.
      }
    }, timeout);
    child.on('error', (error) => {
      if (timer !== undefined) clearTimeout(timer);
      settle({ ok: false, ms: Date.now() - started, code: null, output: `${output}${error.message}`.trim(), stdout });
    });
    child.on('close', (code, signal) => {
      if (timer !== undefined) clearTimeout(timer);
      const ms = Date.now() - started;
      const text = timedOut ? `${output}timed out after ${String(timeout)} ms`.trim() : output.trim();
      settle({ ok: code === 0 && signal === null && !timedOut, ms, code, output: text, ...(timedOut ? { timedOut: true } : {}), stdout });
    });
  });
};

/** Exactly one atomic rename: the temporary link is built beside `current` and renamed over it. Internal: a switch
 * that is not in the journal is a silent gap, so callers go through `activateRelease`. */
const switchCurrent = (layout: DeployLayout, sha: string): void => {
  const link = paths(layout).current;
  const temporary = `${link}.${randomUUID()}.new`;
  // Relative either way: beside `releases/` in the state directory, or beside the sha itself in a `releases` home.
  symlinkSync(layout.releases === undefined ? join('releases', sha) : sha, temporary, 'dir');
  renameSync(temporary, link);
};

/**
 * Switch `current` to a release and journal it, as one call (@cto 2026-11-25, #38280).
 *
 * The journal is how versions and switch-back know what happened, so the switch and its line leave together: a deploy
 * and a customer host install both come through here, and neither can move `current` without saying so.
 */
export const activateRelease = (
  layout: DeployLayout,
  version: string,
  reason: string,
  detail: Readonly<Record<string, unknown>> = {},
): void => {
  // Read before the rename: the line records what the switch left, which is the release a rollback returns to.
  const from = currentRelease(layout);
  switchCurrent(layout, version);
  journal(layout, { ...detail, event: 'switched', to: version, from, reason });
};

/**
 * A line that undid a switch, so the release it left is not a way back: the forward switch that followed it is.
 *
 * The `back` flag is the contract (@cto 2026-11-25): a reason is prose, and a prune that reads prose silently changes
 * what it keeps the moment somebody rewords it. The text match stays only for lines written before the flag existed.
 */
const isSwitchBack = (entry: Readonly<Record<string, unknown>>): boolean =>
  entry['back'] === true || (typeof entry['reason'] === 'string' && entry['reason'].startsWith('switching back'));

/**
 * The release the last forward switch left, which is the one a rollback returns to; null when nothing switched yet.
 *
 * Switch-back lines are skipped on purpose (@cto 2026-11-25): after a failed upgrade the newest `switched` row leaves
 * the *bad* release, and treating that as the way back would prune the good one and keep the one that failed.
 */
export const lastSwitchFrom = (layout: DeployLayout): string | null => {
  const entries = readJournal(layout);
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const entry = entries[index];
    if (entry === undefined || entry['event'] !== 'switched' || isSwitchBack(entry)) continue;
    const from = entry['from'];
    return typeof from === 'string' && from !== '' ? from : null;
  }
  return null;
};

/**
 * Which release folders to remove: `current`, then the release the last switch left (`rollback`), then the newest
 * others, up to `keep`. Keeping the rollback target is what makes "switch back" possible after a successful switch:
 * with `keep` 2 that is the current release and exactly one way back (@cto 2026-11-25). The rule is here, once, so a
 * git deploy and a customer install prune the same way; only the ordering differs (commit time there, version order
 * for an install).
 */
export const releasesToPrune = (
  orderedNewestFirst: readonly string[],
  current: string | null,
  keep = DEFAULT_KEEP,
  rollback: string | null = null,
): readonly string[] => {
  const keeping = new Set<string>();
  if (current !== null) keeping.add(current);
  // A rollback target only exists when there is room for it: `keep` 1 is the current release alone.
  if (rollback !== null && keep >= 2 && rollback !== current && orderedNewestFirst.includes(rollback))
    keeping.add(rollback);
  for (const name of orderedNewestFirst) {
    if (keeping.size >= keep) break;
    keeping.add(name);
  }
  return orderedNewestFirst.filter((name) => !keeping.has(name));
};

/** Keep `current`, the release the last switch left, and the newest releases up to `keep`; the rest is removed by name. */
export const pruneReleases = (layout: DeployLayout, keep = DEFAULT_KEEP): readonly string[] => {
  const releases = paths(layout).releases;
  if (!existsSync(releases)) return [];
  const current = currentRelease(layout);
  const ordered = readdirSync(releases, { withFileTypes: true })
    .filter((one) => one.isDirectory())
    .map((one) => {
      const stat = git(['-C', join(releases, one.name), 'show', '-s', '--format=%ct', 'HEAD']);
      const at = Number.parseInt(stat.stdout.trim(), 10);
      return { name: one.name, at: Number.isNaN(at) ? 0 : at };
    })
    .sort((left, right) => right.at - left.at || right.name.localeCompare(left.name))
    .map((one) => one.name);
  const removed = releasesToPrune(ordered, current, keep, lastSwitchFrom(layout));
  for (const name of removed) {
    rmSync(join(releases, name), { recursive: true, force: true });
    const objects = paths(layout).objects;
    if (existsSync(objects)) {
      for (const store of readdirSync(objects)) git(['-C', join(objects, store), 'worktree', 'prune']);
    }
  }
  return removed;
};

/** The file a `releases` build may write into `<releases>/<sha>` to say which commit the folder holds. */
export const RELEASE_STAMP = '.release-sha';

/**
 * Why `<releases>/<sha>` is not the release asked for, or undefined when it is (#38276 Arc B slice 1, @cto f5b5ee2b).
 *
 * The driver did not make the folder, the build did, so before `current` may point at it the folder has to name the
 * sha: by its stamp when it has one, else by being a git checkout whose HEAD is the sha. Each refusal says what was
 * expected and what was found, because "release check failed" alone sends a person to read the build.
 */
const releaseMismatch = (dir: string, sha: string): string | undefined => {
  let isDirectory = false;
  try { isDirectory = statSync(dir).isDirectory(); } catch { /* absent: said below */ }
  if (!isDirectory) return `expected the build to make release ${dir} for ${sha}; found no such directory`;
  const stamp = join(dir, RELEASE_STAMP);
  if (existsSync(stamp)) {
    const named = readFileSync(stamp, 'utf8').trim();
    return named === sha ? undefined : `expected ${stamp} to name ${sha}; found ${named === '' ? 'an empty stamp' : named}`;
  }
  // Only the folder's own checkout counts: inside some other repository, rev-parse would answer with that one's HEAD.
  const top = git(['-C', dir, 'rev-parse', '--show-toplevel']);
  if (top.status !== 0 || realpathSync(top.stdout.trim()) !== realpathSync(dir)) {
    return `expected ${dir} to hold ${RELEASE_STAMP} naming ${sha} or to be a git checkout of ${sha}; found neither`;
  }
  const head = git(['-C', dir, 'rev-parse', 'HEAD']);
  const at = head.status === 0 ? head.stdout.trim() : `no HEAD (${head.stderr.trim()})`;
  return at === sha ? undefined : `expected ${dir} (no ${RELEASE_STAMP}) to be a checkout of ${sha}; found HEAD ${at}`;
};

/** A release folder's name: a full sha, and nothing else under the releases directory is ever a candidate. */
const RELEASE_NAME = /^[0-9a-f]{40}$/u;
/** How long a keep command may run when its declaration names no timeout. */
export const KEEP_TIMEOUT_MS = 60_000;
/** Release folders removed at most per deploy, with a pause between, so a long backlog never stalls one deploy. */
const REAP_PER_DEPLOY = 2;
const REAP_PAUSE_MS = 250;

type CommandPrune =
  | { readonly removed: readonly string[]; readonly failed: readonly { readonly release: string; readonly reason: string }[]; readonly kept: readonly string[]; readonly deferred: number }
  | { readonly skipped: string };

/**
 * Remove one release folder by name. A git worktree goes through its own repository's `worktree remove`, so that
 * repository is not left with a registered worktree that no longer exists; anything else is deleted, and only ever a
 * folder directly inside the releases directory.
 */
const removeRelease = (releases: string, name: string): string | undefined => {
  const dir = join(releases, name);
  if (!RELEASE_NAME.test(name) || dirname(resolve(dir)) !== resolve(releases)) return `${dir} is not a release folder directly inside ${releases}`;
  const dotGit = join(dir, '.git');
  if (existsSync(dotGit) && statSync(dotGit).isFile()) {
    const common = git(['-C', dir, 'rev-parse', '--git-common-dir']);
    if (common.status !== 0) return `could not find the repository of worktree ${dir}: ${common.stderr.trim()}`;
    const removed = git(['--git-dir', resolve(dir, common.stdout.trim()), 'worktree', 'remove', '--force', dir]);
    return removed.status === 0 ? undefined : `git worktree remove --force ${dir} failed: ${removed.stderr.trim()}`;
  }
  rmSync(dir, { recursive: true, force: true });
  return undefined;
};

/**
 * Prune by a keep command (#38276 Arc B slice 1, @cto f5b5ee2b): it prints the shas still in use, and `current`, the
 * way back and those stay. A release home outside the driver (a dev checkout's release tree) is in use for reasons
 * commit time cannot see, so any doubt prunes nothing: a non-zero exit, a timeout, or a line that is not a sha.
 */
const pruneByCommand = async (
  layout: DeployLayout, command: DeployCommand, secrets: SecretReader | undefined, machine: string,
): Promise<CommandPrune> => {
  const releases = paths(layout).releases;
  if (!existsSync(releases)) return { removed: [], failed: [], kept: [], deferred: 0 };
  // @cto 8f2fb0ff: in releases mode the release serving current must be read, never inferred. A missing, dangling or
  // unreadable link (a hand edit, a half-finished flip, a restore) would leave it guarded by the keep command alone.
  if (layout.releases !== undefined && currentRelease(layout) === null) return { skipped: 'current could not be read; nothing was pruned' };
  const timeout = command.timeoutMs ?? KEEP_TIMEOUT_MS;
  const ran = await runCommand(command, releases, secrets, machine, timeout, {}, layout.releases !== undefined);
  if (!ran.ok) {
    const how = ran.timedOut === true ? `timed out after ${String(timeout)} ms` : `exited ${String(ran.code)}`;
    return { skipped: `the keep command ${how}${ran.code === EXIT_NO_VALUE ? `: ${ran.output ?? ''}` : ''}; nothing was pruned` };
  }
  if (ran.stdout === undefined) return { skipped: `the keep command printed more than ${String(STDOUT_BOUND)} bytes; nothing was pruned` };
  const keeping = new Set<string>();
  for (const line of ran.stdout.split('\n').map((one) => one.trim()).filter((one) => one !== '')) {
    // Lower-cased so a sha printed in capitals still matches its folder, rather than reaping the release it names.
    const sha = line.toLowerCase();
    if (!RELEASE_NAME.test(sha)) return { skipped: `the keep command printed ${JSON.stringify(line.slice(0, 80))}, which is not a 40-hex sha; nothing was pruned` };
    keeping.add(sha);
  }
  for (const always of [currentRelease(layout), lastSwitchFrom(layout)]) if (always !== null) keeping.add(always);
  const candidates = readdirSync(releases, { withFileTypes: true })
    .filter((one) => one.isDirectory() && RELEASE_NAME.test(one.name) && !keeping.has(one.name))
    .map((one) => ({ name: one.name, at: statSync(join(releases, one.name)).mtimeMs }))
    .sort((left, right) => left.at - right.at || left.name.localeCompare(right.name))
    .map((one) => one.name);
  const removed: string[] = [];
  const failed: { release: string; reason: string }[] = [];
  for (const [index, name] of candidates.slice(0, REAP_PER_DEPLOY).entries()) {
    if (index > 0) await new Promise((wake) => setTimeout(wake, REAP_PAUSE_MS));
    const why = removeRelease(releases, name);
    if (why === undefined) removed.push(name);
    else failed.push({ release: name, reason: why });
  }
  return { removed, failed, kept: [...keeping].sort(), deferred: Math.max(0, candidates.length - REAP_PER_DEPLOY) };
};

// `releases` comes from the declaration only, so a caller cannot point one deploy at a second release home.
export interface DeployOptions extends Omit<DeployLayout, 'releases'> {
  readonly version: string;
  readonly declaration: DeployDeclaration;
  /** A deploy id the caller may choose; generated otherwise. It is what the refusal and the journal carry. */
  readonly deployId?: string;
  /** The lock a caller already took through {@link claim}, so a caller that answers before the steps does not claim twice. */
  readonly claimed?: DeployLock;
  /**
   * Whether this machine accepts a build or hook command, asked before that step runs; absent accepts every command.
   *
   * The gate is injected rather than read here on purpose: the machine's `allowRemoteCommands` setting has one
   * reader (#38277), and a second one in this package would be the copy that drifts. It answers a refusal reason,
   * never a bare false, because the journal and the report say why by name.
   */
  readonly permit?: (step: DeployStep | 'keep', command: DeployCommand) => string | undefined;
  /** The machine's vault, for a command's `$secret` references; absent refuses every reference by name. */
  readonly secrets?: SecretReader;
  /** The machine's name as a missing-secret sentence says it; the host name by default. */
  readonly machine?: string;
}

/**
 * When a process started, from `/proc/<pid>/stat` field 22, or undefined where there is no /proc (macOS).
 *
 * A pid alone is not identity: a machine that has deployed a few times can hand the same number to another process
 * between two reads, and a lock would then read as live for something that never held it (@cto 2026-11-25).
 */
const pidStart = (pid: number): string | undefined => {
  try {
    const stat = readFileSync(`/proc/${String(pid)}/stat`, 'utf8');
    // The second field is the command in parentheses and may contain spaces, so fields count from the last ')'.
    const fields = stat.slice(stat.lastIndexOf(')') + 2).trim().split(/\s+/u);
    return fields[19];
  } catch {
    return undefined;
  }
};

/**
 * Whether the deploy named by a lock still runs, which separates a live lock from a dead one's.
 *
 * The pid must be alive AND still the process that wrote the lock: where a start time was recorded, it must match.
 * Where none was (macOS, or a lock written before this check) the pid is all there is, and that is said, not guessed.
 */
const alive = (lock: Pick<DeployLock, 'pid' | 'pidStart'>): boolean => {
  if (lock.pid <= 0) return false;
  try {
    process.kill(lock.pid, 0);
  } catch {
    return false;
  }
  if (lock.pidStart === undefined) return true;
  const now = pidStart(lock.pid);
  return now === undefined ? true : now === lock.pidStart;
};

/** A claim's lock, when it took one; or the answer the whole-call path would have given instead. */
export type Claim =
  | { readonly ok: true; readonly lock: DeployLock }
  | { readonly ok: false; readonly result: DeployResult };

/**
 * Takes one service's deploy lock without running a step.
 *
 * A caller that answers before the work needs this: an AHP method's round trip is seconds while a deploy is minutes,
 * so the method claims, answers `started <deployId>`, and lets the steps run. Claiming first is what keeps that
 * answer truthful — a second call in the same second is refused by the running deploy's id, exactly as the
 * whole-call path refuses it.
 */
export const claim = (layout: DeployLayout, deployId: string = randomUUID()): Claim => {
  const before = readLock(layout);
  if (before !== undefined) {
    if (alive(before)) {
      journal(layout, { event: 'refused', deployId: before.deployId, holder: before.deployId, step: before.step });
      const outcome: DeployState = { state: 'refused, deploy running', deployId: before.deployId };
      return { ok: false, result: { service: layout.service, deployId: before.deployId, sha: before.to, from: before.from, steps: [], outcome } };
    }
    // The lock outlived its process: say which step it was in and stop. It is never resumed or retried.
    journal(layout, { event: 'outcome unknown', deployId: before.deployId, step: before.step, pid: before.pid });
    releaseLock(layout);
    const outcome: DeployState = { state: 'outcome unknown', sha: before.to === '' ? null : before.to, step: before.step, deployId: before.deployId };
    return { ok: false, result: { service: layout.service, deployId: before.deployId, sha: before.to, from: before.from, steps: [], outcome } };
  }

  const from = currentRelease(layout);
  const start = pidStart(process.pid);
  const lock: DeployLock = { deployId, step: 'resolve', pid: process.pid, ...(start === undefined ? {} : { pidStart: start }), startedAt: new Date().toISOString(), from, to: '' };
  if (!takeLock(layout, lock)) {
    const holder = readLock(layout);
    const outcome: DeployState = { state: 'refused, deploy running', deployId: holder?.deployId ?? 'unknown' };
    return { ok: false, result: { service: layout.service, deployId: outcome.deployId, sha: holder?.to ?? '', from, steps: [], outcome } };
  }
  return { ok: true, lock };
};

/**
 * One call: service S on machine M at version X. Refuses while another deploy of the same service holds the lock;
 * reports `outcome unknown: <step>` when the lock is left over from a process that is gone, and never resumes it.
 *
 * `claimed` is for a caller that already took the lock through {@link claim} so it could answer before the steps.
 */
export const deploy = async (options: DeployOptions): Promise<DeployResult> => {
  const { keep, releases: home } = options.declaration;
  const invalid =
    // One kept release is a folder with no way back by hand (@cto 2026-11-25).
    typeof keep === 'number' && keep < 2 ? `keep must be at least 2, so a person can always switch back; it was ${String(keep)}`
    // #38276 Arc B slice 1 (@cto f5b5ee2b): a release home the driver does not own is pruned only by what its keep
    // command says is in use, never by commit time, so a count there is refused rather than applied.
    : home !== undefined && (keep === undefined || typeof keep === 'number')
      ? `releases (${home}) needs keep as a command that prints the shas still in use, so commit-time pruning never applies to a release home the driver does not own`
    : home !== undefined && !isAbsolute(home) ? `releases must be an absolute directory; it was ${home}`
    : undefined;
  if (invalid !== undefined) {
    const layout: DeployLayout = { stateDir: options.stateDir, service: options.service };
    journal(layout, { event: 'refused', deployId: options.deployId ?? 'none', reason: invalid });
    return {
      service: options.service, deployId: options.deployId ?? '', sha: '', from: currentRelease(layout), steps: [],
      outcome: { state: 'refused, invalid declaration', reason: invalid },
    };
  }
  const layout: DeployLayout = { stateDir: options.stateDir, service: options.service, ...(home === undefined ? {} : { releases: home }) };
  let lock: DeployLock;
  if (options.claimed === undefined) {
    const taken = claim(layout, options.deployId);
    if (!taken.ok) return taken.result;
    lock = taken.lock;
  } else {
    lock = options.claimed;
  }
  const { deployId, from } = lock;
  const machine = options.machine ?? hostname();
  let sha: string;
  try {
    sha = resolveVersion(layout, options.declaration, options.version);
  } catch (error) {
    journal(layout, { event: 'failed', deployId, step: 'resolve', reason: error instanceof Error ? error.message : String(error) });
    releaseLock(layout);
    throw error;
  }
  // Every later step rewrites the lock from this body, so the resolved sha has to be in it (#38276 rehearsal).
  lock = { ...lock, to: sha };
  rewriteLock(layout, lock);

  const steps: DeployStepResult[] = [];
  // What a remote reader needs: which steps ran, how long, and how each ended - never the output, which a build may
  // print a secret into (@cto 2026-11-25).
  const summary = () => steps.map(({ step, ok, ms, code, timedOut }) => ({ step, ok, ms, code, ...(timedOut === true ? { timedOut } : {}) }));
  const finish = (outcome: DeployState): DeployResult => {
    journal(layout, { event: 'finished', deployId, sha, from, outcome: outcome.state, steps: summary(),
      ...('step' in outcome && 'reason' in outcome ? { to: sha, step: outcome.step, reason: outcome.reason } : {}) });
    releaseLock(layout);
    return { service: options.service, deployId, sha, from, steps, outcome };
  };
  const fail = (step: DeployStep, reason: string): DeployState => {
    let state: DeployState['state'];
    try {
      const current = readCurrentRelease(layout);
      state = current === sha ? 'failed, new release live' : current === null ? 'failed, no release live' : 'failed, last good still live';
    } catch (error) {
      state = 'failed, live release unknown';
      reason += `. Could not read ${paths(layout).current}: ${error instanceof Error ? error.message : String(error)}`;
    }
    journal(layout, { event: 'failed', deployId, sha, step, reason, steps: summary() });
    return { state, sha, from, step, reason };
  };

  /**
   * Keep the declaration's count, and name what went: a folder that is gone with no journal line is a gap the next
   * reader cannot see (the same reason a switch is journaled with the release it left, #38276).
   */
  const prune = async (): Promise<void> => {
    if (typeof keep === 'object') {
      // A keep command's prune never fails the deploy it follows: the release is already live and checked, so any
      // doubt is a loud journal line and nothing removed (#38276 Arc B slice 1, @cto f5b5ee2b).
      let pruned: CommandPrune;
      try {
        pruned = await pruneByCommand(layout, keep, options.secrets, machine);
      } catch (error) {
        pruned = { skipped: `the keep-command prune threw: ${error instanceof Error ? error.message : String(error)}; nothing more was pruned` };
      }
      if ('skipped' in pruned) {
        journal(layout, { event: 'prune-skipped', deployId, reason: pruned.skipped });
        return;
      }
      for (const one of pruned.failed) journal(layout, { event: 'prune-failed', deployId, release: one.release, reason: one.reason });
      if (pruned.removed.length > 0) journal(layout, { event: 'pruned', deployId, keep: 'command', releases: pruned.removed, kept: pruned.kept, deferred: pruned.deferred });
      return;
    }
    const kept = keep ?? DEFAULT_KEEP;
    const removed = pruneReleases(layout, kept);
    if (removed.length > 0) journal(layout, { event: 'pruned', deployId, keep: kept, releases: removed });
  };

  /** A step's command runs only when the machine's gate accepts it; nothing is read about that here. */
  const rejected = (step: DeployStep | 'keep', command: DeployCommand | undefined): string | undefined =>
    command === undefined ? undefined : options.permit?.(step, command);
  const keepCommand = typeof options.declaration.keep === 'object' ? options.declaration.keep : undefined;

  // Every gate first, before the lock says `started`: a refused check after the switch left an unchecked release
  // live, which is the hole this closes (@cto 2026-11-25). A refused step now means the deploy never began.
  for (const [step, command] of [
    ['build', options.declaration.build],
    ['before_switch', options.declaration.beforeSwitch],
    ['check', options.declaration.check],
    ['keep', keepCommand],
  ] as const) {
    const why = rejected(step, command);
    if (why === undefined) continue;
    journal(layout, { event: 'refused', deployId, step, reason: why });
    releaseLock(layout);
    return { service: options.service, deployId, sha, from, steps, outcome: { state: 'refused, command not allowed', step, reason: why } };
  }

  try {
    // The ruling's first line: "started <from>-><to>" is written before any step runs.
    journal(layout, { event: 'started', deployId, from, to: sha, version: options.version });

    const release = join(paths(layout).releases, sha);
    if (home === undefined) {
      lock = setLockStep(layout, lock, 'fetch');
      const store = ensureObjectStore(layout, options.declaration.repo);
      mkdirSync(paths(layout).releases, { recursive: true });
      if (!existsSync(release)) {
        const added = git(['-C', store, 'worktree', 'add', '--detach', release, sha]);
        if (added.status !== 0) {
          const reason = `worktree add failed: ${added.stderr.trim()}`;
          steps.push({ step: 'fetch', ok: false, ms: 0, output: reason });
          return finish(fail('fetch', reason));
        }
        // The checkout talks to the same origin the object store does; a release folder is never its own clone.
        git(['-C', release, 'remote', 'set-url', 'origin', options.declaration.repo]);
      }
      steps.push({ step: 'fetch', ok: true, ms: 0 });
    } else {
      mkdirSync(home, { recursive: true });
    }

    lock = setLockStep(layout, lock, 'build');
    // With `releases` there is no fetch and no folder yet: the build makes `<releases>/<sha>`, so it runs in the
    // releases directory and is told the sha and the folder by name (#38276 Arc B slice 1, @cto f5b5ee2b).
    const built = home === undefined
      ? await runStep('build', options.declaration.build, release, options.secrets, machine)
      : await runStep('build', options.declaration.build, home, options.secrets, machine, { DEPLOY_SHA: sha, DEPLOY_RELEASE: release }, true);
    steps.push(built);
    if (!built.ok) return finish(fail('build', built.timedOut === true ? `build ${built.output ?? 'timed out'}` : `build exited ${String(built.code)}${built.code === EXIT_NO_VALUE ? `: ${built.output ?? ''}` : ''}`));
    // Checked here too, so before_switch never runs in a folder that is missing or holds another commit.
    const madeWrong = home === undefined ? undefined : releaseMismatch(release, sha);
    if (madeWrong !== undefined) return finish(fail('build', `release check: ${madeWrong}`));

    lock = setLockStep(layout, lock, 'before_switch');
    const hooked = await runStep('before_switch', options.declaration.beforeSwitch, release, options.secrets, machine, {}, home !== undefined);
    steps.push(hooked);
    if (!hooked.ok) return finish(fail('before_switch', hooked.timedOut === true ? `before_switch ${hooked.output ?? 'timed out'}` : `before_switch exited ${String(hooked.code)}${hooked.code === EXIT_NO_VALUE ? `: ${hooked.output ?? ''}` : ''}`));

    lock = setLockStep(layout, lock, 'switch');
    // The flip's own condition (@cto f5b5ee2b): `current` moves only to a folder that still names the sha.
    const wrong = home === undefined ? undefined : releaseMismatch(release, sha);
    if (wrong !== undefined) {
      steps.push({ step: 'switch', ok: false, ms: 0, output: wrong });
      return finish(fail('switch', `release check: ${wrong}`));
    }
    activateRelease(layout, sha, 'deploy', { deployId, sha, from });
    steps.push({ step: 'switch', ok: true, ms: 0 });

    if (options.declaration.check === undefined) {
      // No check is not a pass: the deploy says exactly what it did and what it did not do.
      await prune();
      return finish({ state: 'switched, unchecked', sha, from });
    }

    lock = setLockStep(layout, lock, 'check');
    const checked = await runStep('check', options.declaration.check, release, options.secrets, machine, {}, home !== undefined);
    steps.push(checked);
    if (checked.ok) {
      await prune();
      return finish({ state: 'switched, checked', sha, from });
    }

    const reason = checked.timedOut === true
      ? `check ${checked.output ?? 'timed out'}`
      : `check exited ${String(checked.code)}${checked.code === EXIT_NO_VALUE ? `: ${checked.output ?? ''}` : ''}`;
    if (options.declaration.migrations === 'expand-only' && from !== null) {
      // The migration is already applied, so the folder goes back and the report says the migration stays.
      activateRelease(layout, from, 'switching back after a failed check', { deployId, sha, back: true });
      journal(layout, { event: 'switched back', deployId, sha, to: from });
      return finish({ state: 'switched back, migration stays applied', sha, from, reason });
    }
    // No declared migration: the new folder stays live and the failure is loud, never a silent rollback.
    return finish(fail('check', reason));
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return finish(fail(lock.step, reason));
  }
};

// #38276 slice 2: the package is also an ahpd plugin, `x-ahpd/deploy/run` and `x-ahpd/deploy/report` (plugin.ts).
export { apply, deployChildArgs, deployMethods, METHODS, REPLACED_IN, RETIRED, name, title, startChild, REQUEST_FILE } from './plugin.js';
export type { DeployChannelHandle, DeployHost, DeployMethod, DeployRefusal, DeployRefusalCode, DeployMethodsOptions, DeployRequest, HandedRequest } from './plugin.js';
export * from './channel.js';

/** One line added to a service's journal by a caller that has no deploy running: the method's own record. */
export const writeJournalEntry = (layout: DeployLayout, entry: Readonly<Record<string, unknown>>): void => journal(layout, entry);

/** The journal, oldest first, for a reader that shows what happened without running anything. */
export const readJournal = (layout: DeployLayout): readonly Readonly<Record<string, unknown>>[] => {
  const file = paths(layout).journal;
  if (!existsSync(file)) return [];
  return readFileSync(file, 'utf8')
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => JSON.parse(line) as Record<string, unknown>);
};

/** Whether this service can be deployed at all, and what would refuse it — read-only, never mutating. */
/** A deploy left unfinished before this process started, as the start-up sweep reports it. */
export interface SweptDeploy {
  readonly service: string;
  readonly step: DeployStep;
  readonly deployId: string;
}

/**
 * What ahpd reports when it starts: every deploy whose lock outlived its process, by service, with the step it died in.
 *
 * The lock is dropped and the journal keeps the `outcome unknown` line, because the one thing this must never do is
 * resume work whose result nobody knows. A live deploy is left alone: its lock is the refusal the next one gets.
 */
export const sweep = (stateDir: string): readonly SweptDeploy[] => {
  const root = join(stateDir, 'deploy');
  if (!existsSync(root)) return [];
  const swept: SweptDeploy[] = [];
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const layout: DeployLayout = { stateDir, service: entry.name };
    const lock = readLock(layout);
    if (lock === undefined || alive(lock)) continue;
    journal(layout, { event: 'outcome unknown', deployId: lock.deployId, step: lock.step, pid: lock.pid, found: 'at start' });
    releaseLock(layout);
    swept.push({ service: entry.name, step: lock.step, deployId: lock.deployId });
  }
  return swept;
};

export const status = (layout: DeployLayout): { readonly current: string | null; readonly lock: DeployLock | undefined } => {
  return { current: currentRelease(layout), lock: readLock(layout) };
};

/* A customer host install (#38280): the manifest, the plan a customer reads, and the removal list. */
export * from './install.js';

/* Doing what the plan said, and undoing it (#38280): apply, uninstall, and the refusals in front of both. */
export * from './install-run.js';
