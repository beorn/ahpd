/**
 * `ahpd secrets exec`: start one program with its secrets in its environment
 * (#38277, @cto's wrapper ruling).
 *
 * process-compose starts, restarts and schedules a machine's programs itself,
 * often while ahpd is down, so a value cannot be handed in by the daemon at
 * each start. The services driver (`@hallohuman/hightea-services`, `record.ts`
 * `nativeCommand`) writes a program that needs a secret as
 *
 *     ahpd secrets exec <service> --env KEY=<scope>:<name> ... -- '<command>'
 *
 * and this runs at every one of those starts. It reads `vault.json` straight
 * from the configuration directory, the same file `ahpd vault set` writes, so
 * it needs no running daemon. The line names references only; each value goes
 * into the child's environment and nowhere else: never its argv (which `ps`
 * shows), never a line this writes (which process-compose keeps in its log).
 *
 * A reference with no value stops the start: the child is never spawned, and
 * stderr says "secret <name> has no value on <machine>". Starting the program
 * without the variable would be a program that half works, and the refusal on
 * every start is what tells a person the vault is missing a name.
 *
 * It is read here, ahead of the program `main.ts` builds, rather than declared
 * in the registry: the line is the driver's, not a person's, and the program's
 * own output and exit handling would stand between the child and process-compose,
 * which must see the child's own exit code and signal.
 */

import { spawn as nodeSpawn } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, rmSync, statSync, unlinkSync } from 'node:fs';
import { basename, dirname, isAbsolute } from 'node:path';
import { constants, hostname } from 'node:os';
import { scopeOf } from '@ahpd/sdk';
import { vaultPath } from '../config.js';
import { fileVault } from '../vault.js';
import { residentIdentity } from '../service-identity.js';

/** The words this takes after `secrets exec`, read. */
export interface ExecLine {
  readonly service: string;
  /** Each variable and the reference its value comes from, in the order given. */
  readonly env: ReadonlyArray<readonly [string, string]>;
  /**
   * Each variable and the value it is set to, in the order given (#38276): only a name the record's plain allowlist
   * admits reaches here, so a value that is not a secret never has to pretend to be one.
   */
  readonly set?: ReadonlyArray<readonly [string, string]>;
  /**
   * The child's own identity, when the entry names one (#39156 B): the name the published service declaration
   * lists as this service's child. The wrapper mints that child a token at every start, so the child acts as
   * itself and never as the parent's service row.
   */
  readonly child?: string;
  /** The program, one shell word, run with `/bin/sh -c`. */
  readonly command: string;
}

/** A child's identity, as it is minted for one start: who the child is, and the 0600 file it presents. */
export interface ChildIdentity {
  readonly actor: string;
  readonly kind: 'service' | 'seat';
  /** The 0600 token file the child reads as `HAB_ID_TOKEN_FILE`; removed when the child ends. */
  readonly tokenFile: string;
}

/**
 * Mints one child's identity. The signer is hab's, never ahpd's (@cto 30f1871e): a second trust root would let any
 * driver name any actor. hab signs an actor and kind only when the published declaration lists it as that service's
 * child, and a request for any other name is refused by name.
 */
export type MintChild = (request: { readonly service: string; readonly child: string }) => Promise<ChildIdentity | { readonly refused: string }>;

/** How a run ended: the child's exit code, or the signal that ended it. */
export type ExecEnd = { readonly code: number } | { readonly signal: NodeJS.Signals };

/** Exit codes when nothing was started: the line is wrong, or the vault cannot give a value (sysexits). */
export const EXIT_USAGE = 64;
/** Nothing was started because the child's identity could not be minted (sysexits EX_UNAVAILABLE). */
export const EXIT_NO_IDENTITY = 69;
export const EXIT_NO_VALUE = 78;
/** The shell could not be started at all, as a shell answers a command it cannot find. */
export const EXIT_NO_SHELL = 127;
/** Nothing was started because this wrapper leads no process group, so a restart could not stop what it starts. */
export const EXIT_NO_PROGRAM_GROUP = 70;
/**
 * The supervisor that started this wrapper is gone, so the program it started was stopped before the answer
 * (sysexits EX_TEMPFAIL). Nothing it started is left running (#39545).
 */
export const EXIT_SUPERVISOR_GONE = 75;

const VARIABLE = /^[A-Za-z_][A-Za-z0-9_]*$/u;
const CHILD_NAME = /^[A-Za-z0-9][A-Za-z0-9_.-]*$/u;
const USAGE = "secrets exec <service> [--env NAME=<scope>:<name>]... [--set NAME=<value>]... [--child <name>] -- '<command>'";

/** The variables that carry an identity. A child gets none of the parent's, only the one minted for itself. */
const IDENTITY_ENV = ['HAB_ID_TOKEN', 'HAB_ID_TOKEN_FILE', 'AHPD_SERVICE_TOKEN_FILE'] as const;

/**
 * Fills the names a start was given at startup into an environment that no longer carries them
 * (`service-identity.ts` scrubs `process.env` on import). A name the environment already has wins.
 */
export const withResidentIdentity = (environment: NodeJS.ProcessEnv, captured: Readonly<Record<string, string | undefined>>): NodeJS.ProcessEnv => {
  for (const [name, value] of Object.entries(captured)) {
    if (value !== undefined && environment[name] === undefined) environment[name] = value;
  }
  return environment;
};

/** The line read, or the sentence saying what is wrong with it. Never quotes a value: the line holds none. */
export function readExecLine(words: readonly string[]): ExecLine | string {
  const [service, ...rest] = words;
  if (service === undefined || service === '' || service.startsWith('-')) return `the first word must be the service's name; the line is ${USAGE}`;
  const env: Array<readonly [string, string]> = [];
  const set: Array<readonly [string, string]> = [];
  let child: string | undefined;
  let at = 0;
  while (at < rest.length && rest[at] !== '--') {
    const word = rest[at]!;
    const childName = word === '--child' ? rest[at + 1] : word.startsWith('--child=') ? word.slice('--child='.length) : undefined;
    if (childName !== undefined) {
      at += word === '--child' ? 2 : 1;
      if (child !== undefined) return `${service}: --child names a child twice`;
      if (!CHILD_NAME.test(childName)) return `${service}: --child ${childName} is not a child name`;
      child = childName;
      continue;
    }
    const assigned = word === '--set' ? rest[at + 1] : word.startsWith('--set=') ? word.slice('--set='.length) : undefined;
    if (assigned !== undefined) {
      at += word === '--set' ? 2 : 1;
      const equals = assigned.indexOf('=');
      const key = equals === -1 ? assigned : assigned.slice(0, equals);
      const value = equals === -1 ? '' : assigned.slice(equals + 1);
      if (!VARIABLE.test(key)) return `${service}: --set ${assigned} does not start with a variable name`;
      if ((IDENTITY_ENV as readonly string[]).includes(key)) return `${service}: --set ${key} is an identity, and an identity is never set plainly; it is minted for the child or not at all`;
      if (value === '') return `${service}: --set ${key} needs a value`;
      if (/[\s'"]/u.test(value)) return `${service}: --set ${key} holds a space or a quote, which this line cannot carry`;
      if (set.some(([held]) => held === key) || env.some(([held]) => held === key)) return `${service}: --set names ${key} twice`;
      set.push([key, value]);
      continue;
    }
    const pair = word === '--env' ? rest[at + 1] : word.startsWith('--env=') ? word.slice('--env='.length) : undefined;
    if (pair === undefined) return `${service}: "${word}" is not --env NAME=<scope>:<name>, --set NAME=<value>, --child <name> or --; the line is ${USAGE}`;
    at += word === '--env' ? 2 : 1;
    const equals = pair.indexOf('=');
    const key = equals === -1 ? pair : pair.slice(0, equals);
    const ref = equals === -1 ? '' : pair.slice(equals + 1);
    if (!VARIABLE.test(key)) return `${service}: --env ${pair} does not start with a variable name`;
    if (env.some(([held]) => held === key) || set.some(([held]) => held === key)) return `${service}: --env names ${key} twice`;
    try {
      scopeOf(ref);
    }
    catch (error) {
      return `${service}: --env ${key}: ${(error as Error).message}`;
    }
    env.push([key, ref]);
  }
  if (rest[at] !== '--') return `${service}: no -- before the command; the line is ${USAGE}`;
  const after = rest.slice(at + 1);
  if (after.length !== 1 || after[0]!.trim() === '') return `${service}: the command after -- must be one quoted word; the line is ${USAGE}`;
  return { service, env, ...(set.length === 0 ? {} : { set }), ...(child === undefined ? {} : { child }), command: after[0]! };
}

/** What a run reads from outside it, so a test can name its own. */
export interface ExecOptions {
  /** The vault file; the daemon's own `vaultPath()` unless a test names another. */
  readonly vaultFile?: string;
  /** The machine's name as the refusal says it; `os.hostname()` by default. */
  readonly machine?: string;
  /** The environment the child inherits, before its secrets are added. */
  readonly environment?: NodeJS.ProcessEnv;
  /** Where refusals are written; process-compose keeps it in its log, so it never carries a value. */
  readonly stderr?: (text: string) => void;
  /** The spawn this uses; a test wraps the real one to see its arguments. */
  readonly spawn?: typeof nodeSpawn;
  /** The signals passed on to the child while it runs. */
  readonly forward?: readonly NodeJS.Signals[];
  /** The child-identity mint; hab's signer by default. A test names its own. */
  readonly mintChild?: MintChild;
  /** How long the program's group gets between the stop signal and SIGKILL; {@link PROGRAM_STOP_GRACE_MS}. */
  readonly stopGraceMs?: number;
  /**
   * The members a stop still sees running; {@link runningGroupMembers} unless a test must name a survivor it cannot
   * spawn. The wrapper's decision to keep or remove its token reads exactly this answer.
   */
  readonly readMembers?: (pgid: number, excludePid?: number) => readonly number[];
  /**
   * The group this start owns, read when a stop needs it. Production calls {@link ownProgramGroup}; a test names one,
   * because an in-process test leads no group and must never stop the runner's.
   */
  readonly ownGroup?: () => { readonly pgid: number; readonly leads: boolean } | undefined;
  /**
   * The supervisor this start belongs to, re-read for the life of the run. Production reads `/proc/self/stat`; a test
   * names its own, because an in-process test has a supervisor that never goes away.
   */
  readonly supervisor?: () => number | undefined;
  /** How often the supervisor is re-read; {@link SUPERVISOR_WATCH_MS}. */
  readonly watchMs?: number;
}

const FORWARDED: readonly NodeJS.Signals[] = ['SIGTERM', 'SIGINT', 'SIGHUP', 'SIGQUIT', 'SIGUSR1', 'SIGUSR2'];

/** The signals that MEAN stop, so a program's group is SIGKILLed once it outlives the grace. */
const STOP_SIGNALS: readonly NodeJS.Signals[] = ['SIGTERM', 'SIGINT', 'SIGHUP', 'SIGQUIT'];

/**
 * How long a program's group gets between the stop signal and SIGKILL (#39355).
 *
 * A restart is process-compose stopping this wrapper and starting another one, and the new start mints a child
 * identity of its own. If the old group is still running when this wrapper exits, the new start happens beside live
 * processes presenting the dead token: measured on ahpd-codex-trial-services, where a `yrd-hightea` tree outlived many
 * restarts of its own program. So this wrapper stops the group it leads, escalates after this grace, and says what it
 * could not retire before it exits — the order a restart needs.
 */
export const PROGRAM_STOP_GRACE_MS = 5_000;
/**
 * How often a pc-managed start re-reads the supervisor that started it (#39545).
 *
 * A row restart signals this wrapper, and the group stop answers it. A supervisor that is *killed* — a process-compose
 * that exits or is torn down — sends nothing, so this wrapper would keep running untracked: its program holds the
 * queue's runner ref, and the next start of the same row refuses with runner-conflict until a person kills it by pid.
 * One `getppid` read a second is the cheap equivalent of a parent-death signal: the kernel reparents the wrapper when
 * its supervisor dies, and that is the change this watches for.
 */
export const SUPERVISOR_WATCH_MS = 1_000;
/** After SIGKILL, how long a member is given to leave before the stop reports it as a survivor. */
const PROGRAM_STOP_SETTLE_MS = 1_000;
const PROGRAM_STOP_POLL_MS = 25;

/** What one group stop did: whether the group was proven gone, and whether SIGKILL was needed. */
export interface ProgramStopReceipt {
  /** No RUNNING member of the group remains. A zombie is not a running member. */
  readonly stopped: boolean;
  readonly escalated: boolean;
  /** The pids still running when the stop gave up; the survivor line names them. Empty when stopped. */
  readonly survivors: readonly number[];
}

/**
 * This process's own group, and whether it leads that group, read from `/proc`. process-compose starts each program
 * with its own group, so the wrapper IS the leader and `-pid` is the program's group — the same group
 * process-compose escalates to. `undefined` when `/proc` cannot answer, which is a refusal and not a guess.
 */
export function ownProgramGroup(): { readonly pgid: number; readonly leads: boolean } | undefined {
  try {
    const stat = readFileSync('/proc/self/stat', 'utf8');
    const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
    const pgid = Number(fields[2]);
    return Number.isInteger(pgid) ? { pgid, leads: pgid === process.pid } : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The supervisor that started this wrapper: `process.ppid` is `getppid()` on every platform (Linux, macOS and Windows
 * alike), so a joined host on a Mac is watched exactly like the trial host (@cto, #39545). The kernel replaces it the
 * moment the parent is gone. `undefined` when the runtime cannot answer, which is "cannot watch" and never "gone".
 */
export function supervisorPid(): number | undefined {
  const ppid = process.ppid;
  return Number.isInteger(ppid) && ppid > 0 ? ppid : undefined;
}

/**
 * The pids in `pgid` that are still RUNNING: a zombie holds an entry but does no work, so a stop that leaves only
 * zombies has ended the program. Linux reads `/proc`; elsewhere the group probe answers, and a zombie it cannot see
 * through is reported as running (a louder answer, never a quieter one).
 */
function runningGroupMembers(pgid: number, excludePid?: number): readonly number[] {
  let entries: string[];
  try {
    entries = readdirSync('/proc');
  } catch {
    try { process.kill(-pgid, 0); return pgid === excludePid ? [] : [pgid]; } catch { return []; }
  }
  const running: number[] = [];
  for (const entry of entries) {
    if (!/^\d+$/u.test(entry)) continue;
    const pid = Number(entry);
    if (pid === excludePid) continue;
    let stat: string;
    try {
      stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
    } catch {
      continue;
    }
    // The command name is parenthesised and may hold spaces or parens, so the fields after it are read from the LAST
    // ')': state, ppid, pgrp, ...
    const close = stat.lastIndexOf(')');
    if (close === -1) continue;
    const fields = stat.slice(close + 2).split(' ');
    if (fields[0] === 'Z' || fields[0] === undefined) continue;
    if (Number(fields[2]) !== pgid) continue;
    running.push(pid);
  }
  return running;
}

/** Deliver one signal to a program's whole group; `false` when the group is already gone. */
export function signalProgramGroup(pgid: number, signal: NodeJS.Signals): boolean {
  try {
    process.kill(-pgid, signal);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ESRCH') return false;
    throw error;
  }
}
/**
 * Deliver one signal to each RUNNING member of a program's group, never to `excludePid` (#39355, @cto).
 *
 * `process.kill(-pgid, signal)` reaches the wrapper too, and the wrapper's handlers for the forwarded signals ARE this
 * relay: a group send of SIGUSR1 would re-enter `pass` on every pass and never stop. So a relayed signal is delivered
 * per member, the same wave the SIGKILL escalation uses, and the wrapper is never in it.
 */
export function signalProgramMembers(pgid: number, signal: NodeJS.Signals, excludePid?: number): readonly number[] {
  const signalled: number[] = [];
  for (const pid of runningGroupMembers(pgid, excludePid)) {
    try {
      process.kill(pid, signal);
      signalled.push(pid);
    } catch {
      // Gone between the read and the signal: the next read is the truth, not this one.
    }
  }
  return signalled;
}


/** {@link stopProgramGroup}'s seams, so its ladder is testable without waiting on a real grace. */
export interface ProgramStopOptions {
  /**
   * The first signal, `SIGTERM` unless a caller relays one it received; `null` when the whole group already has it —
   * process-compose signals a row's process group, this wrapper included — so no second signal is sent (#49325).
   */
  readonly first?: NodeJS.Signals | null;
  /** A pid the stop never signals: the wrapper itself, whose own exit follows the stop. */
  readonly excludePid?: number;
  readonly graceMs?: number;
  readonly settleMs?: number;
  readonly pollMs?: number;
  readonly readMembers?: (pgid: number, excludePid?: number) => readonly number[];
  readonly sleep?: (ms: number) => Promise<void>;
}

const sleepFor = (ms: number): Promise<void> => new Promise((done) => { setTimeout(done, ms); });

/**
 * Stop one program's process group: the first signal to the GROUP, then after the grace a SIGKILL to every member
 * still running, then one settle window before who is left is read. The group signal reaches a member that forked
 * between passes; the final wave is per pid so it never takes the wrapper with it while the wrapper still owes
 * process-compose an answer. A stop whose group already received the signal passes `first: null`, so the program is
 * not signalled twice (#49325).
 */
export async function stopProgramGroup(pgid: number, options: ProgramStopOptions = {}): Promise<ProgramStopReceipt> {
  const first = options.first === undefined ? 'SIGTERM' : options.first;
  const graceMs = options.graceMs ?? PROGRAM_STOP_GRACE_MS;
  const settleMs = options.settleMs ?? PROGRAM_STOP_SETTLE_MS;
  const pollMs = options.pollMs ?? PROGRAM_STOP_POLL_MS;
  const members = options.readMembers ?? runningGroupMembers;
  const sleep = options.sleep ?? sleepFor;
  const alive = (): readonly number[] => members(pgid, options.excludePid);
  const waitGone = async (budgetMs: number): Promise<boolean> => {
    const deadline = Date.now() + budgetMs;
    for (;;) {
      if (alive().length === 0) return true;
      if (Date.now() >= deadline) return false;
      await sleep(pollMs);
    }
  };
  if (alive().length === 0) return { stopped: true, escalated: false, survivors: [] };
  if (first !== null) signalProgramGroup(pgid, first);
  if (await waitGone(graceMs)) return { stopped: true, escalated: false, survivors: [] };
  for (const pid of alive()) {
    try { process.kill(pid, 'SIGKILL'); } catch { /* gone between the read and the signal */ }
  }
  await waitGone(settleMs);
  const survivors = alive();
  return { stopped: survivors.length === 0, escalated: true, survivors };
}

/**
 * One child-identity store's sweep. A token is kept for a survivor only while the process group that start led still
 * has running members; everything else in the store is a start that is over. The pre-fix wrapper removed a start's
 * token even when survivors ran, and left 1300+ directories behind doing it.
 *
 * Liveness is read from the token itself: hab signs the start's `via.pid`, and a start's wrapper leads the program's
 * process group, so that pid IS the group id — the group survives its leader, which is what a survivor is. A directory
 * whose tokens cannot be read is KEPT (`cannot read` is never `dead`) and named so the caller can say it.
 */
export interface ChildIdentitySweep {
  readonly root: string;
  readonly removed: readonly string[];
  readonly kept: readonly string[];
  readonly unreadable: readonly string[];
}

export function sweepChildIdentities(root: string, options: { readonly readMembers?: (pgid: number, excludePid?: number) => readonly number[] } = {}): ChildIdentitySweep {
  const readMembers = options.readMembers ?? runningGroupMembers;
  const removed: string[] = [];
  const kept: string[] = [];
  const unreadable: string[] = [];
  let entries: import('node:fs').Dirent[];
  try { entries = readdirSync(root, { withFileTypes: true }); } catch { return { root, removed, kept, unreadable }; }
  for (const entry of entries) {
    // A child identity is one 64-hex start id; anything else in the store is not this sweep's to remove.
    if (!entry.isDirectory() || !/^[0-9a-f]{64}$/u.test(entry.name)) continue;
    const path = `${root}/${entry.name}`;
    let names: string[];
    try { names = readdirSync(path); } catch { unreadable.push(path); continue; }
    const tokens = names.filter((name) => name.startsWith('hab-id-token'));
    if (tokens.length === 0) {
      // An EMPTY start home is the old remove-on-exit wrapper's litter. Anything else is unknown: keep and name it.
      if (names.length === 0) {
        rmSync(path, { recursive: true, force: true });
        removed.push(path);
      }
      else unreadable.push(path);
      continue;
    }
    let live = false;
    let parsed = false;
    for (const token of tokens) {
      const pgid = tokenGroupId(`${path}/${token}`);
      if (pgid === undefined) continue;
      parsed = true;
      if (readMembers(pgid).length > 0) { live = true; break; }
    }
    if (live) kept.push(path);
    else if (parsed) { rmSync(path, { recursive: true, force: true }); removed.push(path); }
    else unreadable.push(path);
  }
  return { root, removed, kept, unreadable };
}

/** The process group a minted token belongs to: the start's wrapper pid, which leads the program's group (`via.pid`). */
function tokenGroupId(file: string): number | undefined {
  let text: string;
  try { text = readFileSync(file, 'utf8'); } catch { return undefined; }
  const body = text.split('.')[1];
  if (body === undefined) return undefined;
  try {
    const claims = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as { via?: { pid?: unknown } };
    const pid = claims.via?.pid;
    return typeof pid === 'number' && Number.isInteger(pid) && pid > 0 ? pid : undefined;
  } catch { return undefined; }
}

/** What the hab signer is reached through (#39156 B); a test names its own. */
export interface HabMintOptions {
  /** The wrapper's own environment: hab's CLI path and its habitat (and its own identity, which hab reads). */
  readonly environment?: NodeJS.ProcessEnv;
  /** The spawn used to ask hab, so a test sees the exact argv and answers for it. */
  readonly spawn?: typeof nodeSpawn;
  /** How long hab is given to answer; a signer that hangs starts nothing rather than holds the start open. */
  readonly timeoutMs?: number;
  /** The token file's permission bits, so a test can answer without a file; `statSync` by default. */
  readonly modeOf?: (path: string) => number | undefined;
}

const KINDS: readonly string[] = ['service', 'seat'];

/** One line of hab's answer, as JSON, or the reason it is not one. */
function readHabAnswer(text: string, where: string): ChildIdentity | { readonly refused: string } {
  const lines = text.split('\n').filter((line) => line.trim() !== '');
  if (lines.length !== 1) return { refused: `${where}: expected one JSON line telling the child's identity, got ${lines.length}` };
  let parsed: unknown;
  try {
    parsed = JSON.parse(lines[0]!);
  }
  catch (error) {
    return { refused: `${where}: its answer is not JSON: ${(error as Error).message}` };
  }
  const answer = parsed as { actor?: unknown; kind?: unknown; tokenFile?: unknown };
  if (typeof answer?.actor !== 'string' || answer.actor === '') return { refused: `${where}: its answer names no actor` };
  if (typeof answer.kind !== 'string' || !KINDS.includes(answer.kind)) return { refused: `${where}: its answer's kind "${String(answer.kind)}" is not one of ${KINDS.join(', ')}` };
  if (typeof answer.tokenFile !== 'string' || !isAbsolute(answer.tokenFile)) return { refused: `${where}: its answer's tokenFile is not an absolute path` };
  return { actor: answer.actor, kind: answer.kind as ChildIdentity['kind'], tokenFile: answer.tokenFile };
}

/**
 * hab's signer, as the wrapper asks it (#39156 B): `hab --hab-dir <abs> mint-child-token <child>`.
 *
 * The parent is not named here and cannot be: hab selects it from the wrapper's own identity and proves that
 * identity against the canonical parent record, so a caller can neither invent a parent nor pick a child's name as
 * one. The wrapper only has to name the habitat and the child. A name it cannot find is a refusal by name — it never
 * falls back to the parent's own token — and the token file's 0600 bits are checked here again so a signer that
 * answered with a loose file starts nothing.
 */
export function habMintChild(options: HabMintOptions = {}): MintChild {
  const environment = options.environment ?? process.env;
  const spawn = options.spawn ?? nodeSpawn;
  const timeoutMs = options.timeoutMs ?? 5000;
  const modeOf = options.modeOf ?? ((path: string) => {
    try {
      return statSync(path).mode & 0o777;
    }
    catch {
      return undefined;
    }
  });
  return async ({ service, child }) => {
    const hab = environment['HAB_CLI_BIN'];
    const habitat = environment['HAB_SESSION_HABITAT_ROOT'];
    const missing = [
      hab === undefined || hab === '' ? 'HAB_CLI_BIN' : undefined,
      habitat === undefined || habitat === '' ? 'HAB_SESSION_HABITAT_ROOT' : undefined,
    ].filter((one): one is string => one !== undefined);
    if (missing.length > 0) {
      return { refused: `${service}: child ${child} cannot be given an identity: ${missing.join(', ')} ${missing.length === 1 ? 'is' : 'are'} not set, so there is no hab signer to ask for it, and a child never runs as its parent's token` };
    }
    if (!isAbsolute(habitat!)) return { refused: `${service}: child ${child} cannot be given an identity: HAB_SESSION_HABITAT_ROOT is not an absolute path` };
    if (child.startsWith('-')) return { refused: `${service}: child ${child} cannot be given an identity: that is not a child name` };

    const answer = await new Promise<{
      code: number | null;
      signal: NodeJS.Signals | null;
      deadlineKillSent: boolean;
      stdout: string;
      stderr: string;
    } | { failed: string }>((done) => {
      let child_: ReturnType<typeof nodeSpawn>;
      try {
        child_ = spawn(hab!, ['--hab-dir', habitat!, 'mint-child-token', child], { stdio: ['ignore', 'pipe', 'pipe'], env: { ...environment } });
      }
      catch (error) {
        done({ failed: (error as Error).message });
        return;
      }
      let stdout = '';
      let stderr = '';
      let deadlineKillSent = false;
      const timer = setTimeout(() => { deadlineKillSent = child_.kill('SIGKILL'); }, timeoutMs);
      child_.stdout?.on('data', (chunk: Buffer | string) => { stdout += String(chunk); });
      child_.stderr?.on('data', (chunk: Buffer | string) => { stderr += String(chunk); });
      child_.on('error', (error) => { clearTimeout(timer); done({ failed: error.message }); });
      child_.on('close', (code, signal) => { clearTimeout(timer); done({ code, signal, deadlineKillSent, stdout, stderr }); });
    });
    const where = `${service}: child ${child} was not given an identity`;
    if ('failed' in answer) return { refused: `${where}: hab could not be run: ${answer.failed}` };
    if (answer.code !== 0) {
      // hab writes its reason first and a structured recovery line last, so the last line is not the reason.
      // Take the last line that is prose; fall back to the last line when every line is structured.
      const lines = answer.stderr.trim().split('\n').filter((line) => line !== '');
      const said = [...lines].reverse().find((line) => !line.trimStart().startsWith('{')) ?? lines[lines.length - 1];
      let ending = `hab answered ${answer.code}`;
      if (answer.code === null) {
        if (answer.deadlineKillSent && answer.signal === 'SIGKILL') ending = `hab timed out after ${timeoutMs} ms`;
        else if (answer.signal) ending = `hab was terminated by ${answer.signal}`;
        else ending = 'hab ended without an exit code or signal';
      }
      return { refused: `${where}: ${ending}${said === undefined ? '' : `: ${said}`}` };
    }
    const identity = readHabAnswer(answer.stdout, where);
    if ('refused' in identity) return identity;
    const mode = modeOf(identity.tokenFile);
    if (mode === undefined) return { refused: `${where}: hab's token file ${identity.tokenFile} cannot be read` };
    if (mode !== 0o600) return { refused: `${where}: hab's token file ${identity.tokenFile} is mode 0${mode.toString(8)}, not 0600` };
    return identity;
  };
}

/**
 * Read the line, fetch each value from the vault, and run the command with the
 * values in its environment until it ends.
 *
 * Nothing is spawned unless every reference has a value. A line that cannot be
 * read, a vault file that is not there or cannot be read, and a reference with
 * no value are each one line on stderr naming the thing and a code saying
 * nothing ran. While the child runs, the signals process-compose sends are
 * passed on to it, and how it ended is what this answers.
 */
export async function secretsExec(words: readonly string[], options: ExecOptions = {}): Promise<ExecEnd> {
  const say = options.stderr ?? ((text: string) => { process.stderr.write(text); });
  const startedAt = new Date().toISOString();
  const machine = options.machine ?? hostname();
  const line = readExecLine(words);
  if (typeof line === 'string') {
    say(`ahpd secrets exec: ${line}; nothing was started\n`);
    return { code: EXIT_USAGE };
  }
  const values: Record<string, string> = {};
  if (line.env.length > 0) {
    const file = options.vaultFile ?? vaultPath();
    // `fileVault` reads a missing file as a vault holding nothing, which is right
    // for a daemon that has not stored a secret yet; here it would hide that the
    // vault this machine was meant to have is not where ahpd keeps it.
    if (!existsSync(file)) {
      say(`ahpd secrets exec ${line.service}: no vault at ${file} on ${machine}, so ${line.env.map(([, ref]) => ref).join(', ')} cannot be read; nothing was started\n`);
      return { code: EXIT_NO_VALUE };
    }
    const vault = fileVault({ file });
    const missing: string[] = [];
    for (const [key, ref] of line.env) {
      let value: string | undefined;
      try {
        value = await vault.get(ref);
      }
      catch (error) {
        // The vault's own sentences are fixed and never quote the file.
        say(`ahpd secrets exec ${line.service}: ${(error as Error).message}; nothing was started\n`);
        return { code: EXIT_NO_VALUE };
      }
      if (value === undefined) missing.push(ref);
      else values[key] = value;
    }
    if (missing.length > 0) {
      for (const ref of missing) say(`ahpd secrets exec ${line.service}: secret ${ref} has no value on ${machine}; nothing was started\n`);
      return { code: EXIT_NO_VALUE };
    }
  }
  // The wrapper's own environment, kept as it arrived: hab's parent selector verifies the caller's resident
  // `HAB_ID_TOKEN`/`HAB_ID_TOKEN_FILE`, so the mint must see them even when the child may not. `service-identity.ts`
  // takes the identity out of `process.env` at startup (it is main.ts's first import), so in the real wrapper the
  // captured copy is put back here; a caller that supplies an environment (a test) keeps exactly what it supplied.
  const resident: NodeJS.ProcessEnv = withResidentIdentity(
    { ...(options.environment ?? process.env) },
    options.environment === undefined ? residentIdentity() : {},
  );
  const environment: NodeJS.ProcessEnv = { ...resident };
  let minted: ChildIdentity | undefined;
  if (line.child !== undefined) {
    // A named child is never handed the parent's identity: the variables that carry one are dropped from what it
    // inherits, and it gets exactly the token minted for itself. With no mint wired it starts nothing at all.
    // With no `--child` the inherited environment is left alone: until hab mints children (@dev/22's half), a service's
    // own start still presents the token process-compose handed its wrapper, and scrubbing it here would refuse it.
    for (const key of IDENTITY_ENV) delete environment[key];
    const mint = options.mintChild ?? habMintChild({ environment: resident });
    let identity: ChildIdentity | { readonly refused: string };
    try {
      identity = await mint({ service: line.service, child: line.child });
    }
    catch (error) {
      say(`ahpd secrets exec ${line.service}: the mint for child ${line.child} failed: ${(error as Error).message}; nothing was started\n`);
      return { code: EXIT_NO_IDENTITY };
    }
    if ('refused' in identity) {
      say(`ahpd secrets exec: ${identity.refused}; nothing was started\n`);
      return { code: EXIT_NO_IDENTITY };
    }
    minted = identity;
    environment.HAB_ID_TOKEN_FILE = identity.tokenFile;
    // The store this start mints into also holds every earlier start's token. Sweep it now, while this start's own
    // group is live, so a kept survivor's token goes once its group is empty and the home the old remove-on-exit
    // wrapper left behind goes too. A path that is not named `child-identities` is never swept.
    const store = dirname(dirname(identity.tokenFile));
    if (basename(store) === 'child-identities') {
      const swept = sweepChildIdentities(store, options.readMembers === undefined ? {} : { readMembers: options.readMembers });
      if (swept.removed.length > 0) say(`ahpd secrets exec ${line.service}: swept ${String(swept.removed.length)} child identity director${swept.removed.length === 1 ? 'y' : 'ies'} whose process group is gone (${String(swept.kept.length)} kept)\n`);
      for (const path of swept.unreadable) say(`ahpd secrets exec ${line.service}: child identity ${path} cannot be read, so it is kept; its start may still be running\n`);
    }
  }
  const spawn = options.spawn ?? nodeSpawn;
  const assigned = Object.fromEntries(line.set ?? []);
  const stopGraceMs = options.stopGraceMs ?? PROGRAM_STOP_GRACE_MS;
  // The group this start owns: the wrapper's own, which is the group process-compose assigned it and the one it
  // escalates to. The child stays IN it, so a final SIGKILL from process-compose reaches the program's whole tree.
  const readOwnGroup = options.ownGroup ?? ownProgramGroup;
  const own = readOwnGroup();
  if (own === undefined || !own.leads) {
    // A start that mints a child is always process-compose's, which makes this wrapper the leader. Anything else would
    // leave a restart unable to reach what the program starts, so it refuses by name instead of guessing (#39355).
    if (line.child !== undefined) {
      say(`ahpd secrets exec ${line.service}: child ${line.child} cannot be started: this wrapper leads no process group (${own === undefined ? 'its group could not be read from /proc' : `its group ${String(own.pgid)} is not its own pid ${String(process.pid)}`}), so a restart could not stop the program it starts; nothing was started\n`);
      return { code: EXIT_NO_PROGRAM_GROUP };
    }
  }
  const group = own?.pgid;
  // A pc-managed start belongs to the process-compose that started it, and that supervisor going away sends this wrapper
  // nothing at all: the kernel only reparents it. So the parent is re-read for the life of the run, and when it is no
  // longer the one that started this start, the program is stopped and the answer says so (#39545).
  const readSupervisor = options.supervisor ?? supervisorPid;
  const startedUnder = line.child === undefined ? undefined : readSupervisor();
  if (line.child !== undefined && startedUnder === undefined) {
    // A pc-managed start that cannot name its supervisor is not watched, and that is the orphan this guard exists to
    // prevent: say it at the start rather than leave a silent gap (@cto, #39545).
    say(`ahpd secrets exec ${line.service}: the supervisor cannot be read, so its exit is not watched and this program will outlive it if it is killed\n`);
  }
  return await new Promise<ExecEnd>((resolve) => {
    const child = spawn('/bin/sh', ['-c', line.command], {
      stdio: 'inherit',
      env: { ...environment, ...assigned, ...values },
    });
    // The token belongs to this start: it is removed once the whole group this start leads is proven stopped, so a
    // dead child leaves no identity behind and the next start mints a new one. A group that outlives SIGKILL keeps
    // its token: removing it under a live tree turns every later read by that tree into ENOENT (measured: a
    // yrd-hightea tree outlived restarts and its notify rows failed silently for hours).
    const discard = (): void => {
      if (minted === undefined) return;
      try { unlinkSync(minted.tokenFile); } catch { /* already gone, or the child removed it */ }
    };
    // ONE stop per start, shared by a relayed signal and the child's own end. The wrapper is never signalled: it owes
    // process-compose this run's answer, and its own exit follows the stop.
    let stopping: Promise<ProgramStopReceipt> | undefined;
    const stopGroup = (first: NodeJS.Signals | null = 'SIGTERM'): Promise<ProgramStopReceipt> => {
      const target = readOwnGroup()?.pgid ?? own?.pgid;
      if (target === undefined) return Promise.resolve({ stopped: true, escalated: false, survivors: [] });
      const readMembers = options.readMembers;
      stopping ??= stopProgramGroup(target, {
        graceMs: stopGraceMs,
        excludePid: process.pid,
        first,
        ...(readMembers === undefined ? {} : { readMembers }),
      });
      return stopping;
    };
    const pass = (signal: NodeJS.Signals): void => {
      // A stop signal that reaches this wrapper came with the group: process-compose signals a row's whole process
      // group, so the program already has it. Answering with a group signal again would be the second signal a runner
      // that drops its handler after the first dies on, before it writes down that it stopped (#49325). The stop
      // only waits its grace and escalates; a child exit or a lost supervisor, which arrive without that signal,
      // still send SIGTERM once through `done`. Our copy of a forwarded signal meets our handler, not the default
      // action.
      if (STOP_SIGNALS.includes(signal)) { void stopGroup(null); return; }
      // Never `-pgid` for a relayed signal: that reaches this wrapper, whose handler is this relay.
      const target = readOwnGroup()?.pgid ?? group;
      if (target === undefined) child.kill(signal);
      else signalProgramMembers(target, signal, process.pid);
    };
    const signals = options.forward ?? FORWARDED;
    for (const signal of signals) process.on(signal, pass);
    let watching: ReturnType<typeof setInterval> | undefined;
    // Ending a run STOPS what it started before this wrapper exits, so process-compose's next start can never be
    // born beside a live tree from the previous one (#39355). A survivor is said out loud, never left as a silence.
    const done = async (end: ExecEnd): Promise<void> => {
      if (watching !== undefined) clearInterval(watching);
      // The handlers stay installed THROUGH the stop: the group signal reaches this wrapper as well, and a wrapper
      // that had already removed them would end by the kernel's default action before it removed the token or said a
      // survivor was left (#39545, measured: the token file survived a supervisor death until this moved).
      const receipt = await stopGroup();
      for (const signal of signals) process.off(signal, pass);
      if (receipt.stopped) {
        discard();
      }
      else {
        // A survivor still holds this token's path, so removing it would turn that live process's every later read
        // into ENOENT. The token names a generation hab already refuses to mint from, so keeping it changes no
        // authority; it only keeps the survivor's own reads working until the survivor dies.
        const kept = minted === undefined ? '' : `, and this start's token ${minted.tokenFile} is kept so they can still read it`;
        const start = `${line.service}${line.child === undefined ? '' : ` child ${line.child}`} at ${startedAt}`;
        say(`ahpd secrets exec ${line.service}: the program's process group ${String(group)} still has running members after SIGKILL: pid tree ${receipt.survivors.join(', ')} from the start of ${start}; the next start will mint a child beside them${kept}\n`);
      }
      resolve(end);
    };
    if (startedUnder !== undefined) {
      let saidUnreadable = false;
      watching = setInterval(() => {
        const now = readSupervisor();
        if (now === undefined) {
          // "Cannot read" is not "gone": a failed read must never stop a healthy program (@cto, #39545).
          if (!saidUnreadable) {
            say(`ahpd secrets exec ${line.service}: the supervisor cannot be read, so this start is watched no further until it can be\n`);
            saidUnreadable = true;
          }
          return;
        }
        if (now === startedUnder) return;
        clearInterval(watching);
        watching = undefined;
        say(`ahpd secrets exec ${line.service}: supervisor ${String(startedUnder)} is gone, so the program it started is stopped; nothing it started is left running\n`);
        void done({ code: EXIT_SUPERVISOR_GONE });
      }, options.watchMs ?? SUPERVISOR_WATCH_MS);
    }
    child.on('error', (error) => {
      say(`ahpd secrets exec ${line.service}: /bin/sh could not be started: ${error.message}\n`);
      void done({ code: EXIT_NO_SHELL });
    });
    child.on('exit', (code, signal) => {
      void done(signal !== null ? { signal } : { code: code ?? 1 });
    });
  });
}

/**
 * The run as a process: exit with the child's code, or end by the signal that
 * ended it, so process-compose reads this process's end as the program's.
 */
export async function runSecretsExec(words: readonly string[]): Promise<never> {
  const end = await secretsExec(words);
  if ('signal' in end) {
    process.kill(process.pid, end.signal);
    // Reached only if the signal did not end this process: the shell's code for it.
    process.exit(128 + (constants.signals[end.signal] ?? 0));
  }
  process.exit(end.code);
}
