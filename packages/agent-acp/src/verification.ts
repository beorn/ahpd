/**
 * The verification an agent's account waits on, as its shipped row reads it.
 *
 * Antigravity can sign in and still refuse every turn until Google verifies the
 * account: its ACP turn answers one `agent_message_chunk` of
 * `"\n⚠ Verification Required\n"` and `end_turn`, with no link, and only
 * `agy usage --json` prints the page to open, on stderr, exiting 1. Read from a
 * run on 2026-12-08:
 *
 *     Error: Eligibility check failed: Your current account is not eligible
 *     for Antigravity. Verify your account to continue.
 *     ...
 *     Please verify your account in your browser to continue:
 *     https://accounts.google.com/v3/signin/continue?plt=...&continue=...
 *
 * The row names the command, the hosts the page may be at and the words that
 * say the page is a verification. The link is answered to who asked and never
 * kept, logged or put in an error's message, because its query holds a value
 * tied to the account.
 *
 * What is kept is where each program's sign-in stands, by its absolute path:
 * `required`, `verify` while its account waits on a verification, or `ready`.
 * The sign-in is the daemon user's, so every record that runs the same program
 * shares one state. A read moves it, as a turn and a sign-in do; nothing is
 * kept for a program nothing has said a word about yet.
 */

import { execFile } from 'node:child_process';
import { linkAt, onPath, removeAnsiEscapeCodes } from '@ahpd/sdk';
import type { AgentSignInState, AgentVerificationShape, AgentVerifyRead } from '@ahpd/sdk';
import type { AcpOptions } from './types.js';

/**
 * How long one read a row names may run, a verification's or a model list's.
 * Under the host's 10 seconds for a check's probe, which runs them side by side.
 */
export const VERIFY_READ_MS = 8_000;

/** Where each program's sign-in stands, by its absolute path, once something said. */
const states = new Map<string, AgentSignInState>();

/** Who hears a program's sign-in state move, each told the program it moved for. */
const listeners = new Set<(program: string) => void>();

/** Hear each program whose sign-in state moves, its verification among it; the function returned stops it. */
export const watchSignIn = (onChange: (program: string) => void): (() => void) => {
  listeners.add(onChange);
  return () => { listeners.delete(onChange); };
};

/** Where a program's sign-in stands, or nothing while nothing has said. */
export const signInStateOf = (program: string): AgentSignInState | undefined => states.get(program);

/** Note where a program's sign-in stands, and tell each listener when that moved. */
export const noteSignIn = (program: string, state: AgentSignInState): void => {
  if (states.get(program) === state) return;
  states.set(program, state);
  for (const one of [...listeners]) {
    try { one(program); }
    catch { /* a listener's failure is its own */ }
  }
};

/** Whether a program last said its account waits on a verification. */
export const verificationWaits = (program: string): boolean => states.get(program) === 'verify';

/**
 * Note whether a program's account waits on a verification. A verification
 * that no longer waits leaves the program `ready`, and any other state stays.
 */
export const noteVerification = (program: string, waits: boolean): void => {
  if (waits) noteSignIn(program, 'verify');
  else if (states.get(program) === 'verify') noteSignIn(program, 'ready');
};

/** Forget every program's sign-in state, its verification among it, for a test. */
export const forgetVerifications = (): void => { states.clear(); };

/** What one read found: what `verify` answers, and where it leaves the program's sign-in, or nothing. */
interface AccountRead {
  read: AgentVerifyRead;
  found: AgentSignInState | undefined;
}

/** A read that found nothing either way. */
const NOTHING: AccountRead = { read: { verified: false }, found: undefined };

/** What one run of a command a row names said: its exit code and both streams, which no caller says anywhere. */
export interface RowRun {
  code: number;
  stdout: string;
  stderr: string;
}

/** One run of a command a row names, by its arguments: a run asked twice with the same arguments is the same run. */
export type RowRuns = (args: readonly string[]) => Promise<RowRun | undefined>;

/**
 * Run one command a row names once, and answer how it exited and what it
 * wrote, or nothing when it could not start, ran out of time or wrote more
 * than a read keeps. Never rejects, and never says what it read anywhere.
 */
export const runRead = (
  program: string,
  args: readonly string[],
  env: Readonly<Record<string, string>>,
  limitMs: number = VERIFY_READ_MS,
): Promise<RowRun | undefined> => new Promise((resolve) => {
  try {
    execFile(program, [...args], {
      env: env as NodeJS.ProcessEnv,
      timeout: limitMs,
      maxBuffer: 1024 * 1024,
      windowsHide: true,
    }, (error, stdout, stderr) => {
      if (error === null) {
        resolve({ code: 0, stdout: String(stdout), stderr: String(stderr) });
        return;
      }
      // Only an exit has a number for its code: a spawn that failed, a full buffer or the limit's signal has none.
      // The error's own message quotes stderr, so it is never read or said.
      resolve(typeof error.code === 'number' ? { code: error.code, stdout: String(stdout), stderr: String(stderr) } : undefined);
    });
  } catch {
    resolve(undefined);
  }
});

/**
 * The runs of one program for one probe: each argument list runs once, so a
 * verification and a usage read that name the same command share one run.
 */
export const runsOf = (
  program: string,
  env: Readonly<Record<string, string>>,
  limitMs: number = VERIFY_READ_MS,
): RowRuns => {
  const held = new Map<string, Promise<RowRun | undefined>>();
  return (args) => {
    const key = args.join('\0');
    let run = held.get(key);
    if (run === undefined) {
      run = runRead(program, args, env, limitMs);
      held.set(key, run);
    }
    return run;
  };
};

/**
 * What one run of the row's verification command says.
 *
 * An exit 0 is `verified`, and `ready`. Any other exit is read for the row's
 * words and a link at one of its hosts, as the login's link is read: both are
 * `verify`, and the words with no such link say nothing either way. Output
 * without the words answers no link, so a sign-in page at the same host is
 * never taken for a verification. Output with the row's `signedOut` words is
 * `required`, and any other exit found no failure of the sign-in, so it is
 * `ready`. A command that could not start, or ran out of time, found nothing.
 */
const accountIn = (shape: AgentVerificationShape, run: RowRun | undefined): AccountRead => {
  if (run === undefined) return NOTHING;
  if (run.code === 0) return { read: { verified: true }, found: 'ready' };
  const text = removeAnsiEscapeCodes(`${run.stdout}\n${run.stderr}`);
  const folded = text.toLowerCase();
  if (folded.includes(shape.says.toLowerCase())) {
    const link = linkAt(text, shape.link.hosts);
    return link === undefined ? NOTHING : { read: { verified: false, link }, found: 'verify' };
  }
  const signedOut = shape.signedOut !== undefined && shape.signedOut !== '' && folded.includes(shape.signedOut.toLowerCase());
  return { read: { verified: false }, found: signedOut ? 'required' : 'ready' };
};

/** Run the row's verification command once and read what it says. */
const readAccount = async (
  program: string,
  shape: AgentVerificationShape,
  env: Readonly<Record<string, string>>,
  limitMs: number,
): Promise<AccountRead> => accountIn(shape, await runRead(program, shape.args, env, limitMs));

/** Run the row's command once, and answer what `verify` answers of it. */
export const readVerification = async (
  program: string,
  shape: AgentVerificationShape,
  env: Readonly<Record<string, string>>,
  limitMs: number = VERIFY_READ_MS,
): Promise<AgentVerifyRead> => (await readAccount(program, shape, env, limitMs)).read;

/** The program a read the row names runs: the record's command, found on the PATH its sessions run with. */
export const rowProgramOf = (options: Pick<AcpOptions, 'command' | 'env'>): string | undefined =>
  onPath(options.command, options.env?.PATH ?? process.env.PATH ?? '');

/** The program a record's verification runs, where its row names one. */
export const verifyProgramOf = (options: Pick<AcpOptions, 'command' | 'env' | 'verify'>): string | undefined =>
  options.verify === undefined ? undefined : rowProgramOf(options);

/** The program whose sign-in state a record shares, where its row names a login or a verification. */
export const signInProgramOf = (options: Pick<AcpOptions, 'command' | 'env' | 'login' | 'verify'>): string | undefined =>
  options.login === undefined && options.verify === undefined ? undefined : rowProgramOf(options);

/** The environment a read the row names runs with: a session's, the child allowlist with the record's `env` over it. */
export const verifyEnvOf = (options: Pick<AcpOptions, 'childEnv' | 'env'>): Record<string, string> =>
  ({ ...(options.childEnv?.() ?? {}), ...options.env });

/**
 * Read one record's verification and note where it leaves the sign-in: a
 * link says the account waits, an exit 0 or a read with neither a failure nor
 * a verification says it is ready, the row's `signedOut` words say it is not
 * signed in, and a read that found nothing leaves what was noted. A probe
 * hands its own runs, so a command it also reads for usage runs once.
 */
export const readAndNote = async (options: AcpOptions, runs?: RowRuns): Promise<AgentVerifyRead> => {
  const program = verifyProgramOf(options);
  if (program === undefined || options.verify === undefined) return { verified: false };
  const { read, found } = runs === undefined
    ? await readAccount(program, options.verify, verifyEnvOf(options), VERIFY_READ_MS)
    : accountIn(options.verify, await runs(options.verify.args));
  if (found !== undefined) noteSignIn(program, found);
  return read;
};

/** The sentence an agent's row and a turn's error say while its account waits. */
export const verificationSentence = (name: string): string =>
  `${name} cannot answer until the account it signs in as is verified. Open the verification page, then send the message again.`;
