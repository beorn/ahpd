/**
 * Signing the daemon user out of an ACP agent's program.
 *
 * The sign-in is the daemon user's own, shared by every record that runs the
 * same program, so the sign-out is too: it is never a connector's profile. It
 * spawns the program the row's own command names, asks `initialize` to learn
 * that the server takes ACP `logout`, sends `logout`, and closes the process
 * with everything it started.
 *
 * Nothing the program writes is logged or answered: a failure is one of this
 * host's reasons, `timed out`, `exited with code N`, `could not start` or
 * `refused`, and never the server's own text.
 */

import { RequestError } from '@agentclientprotocol/sdk';
import type { AgentSignOut, AgentSignOutRead } from '@ahpd/sdk';
import { connectAcp } from './connection.js';
import { factsOf } from './facts.js';
import { INITIALIZE_READ_MS, goneReason } from './initialize.js';
import type { AcpConnection, AcpOptions } from './types.js';
import { rowProgramOf, verifyEnvOf } from './verification.js';

/**
 * Spawn the program once with the row's arguments, ask `initialize` and then
 * `logout`, and close it, whatever it answered. Never rejects.
 *
 * The handshake and the sign-out share one `limitMs`, because both are the
 * program's start. A server that refuses answers `refused`; one that is gone
 * answers how it exited, and one that never started `could not start`.
 */
export const signOutProgram = async (
  program: string,
  args: readonly string[],
  env: Readonly<Record<string, string>>,
  limitMs: number = INITIALIZE_READ_MS,
): Promise<AgentSignOutRead> => {
  let connection: AcpConnection;
  try {
    connection = connectAcp({ command: program, args: [...args], base: { ...env }, handlers: { update: () => {} } });
  } catch {
    return { ok: false, reason: 'could not start' };
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<'timed out'>((resolve) => {
    timer = setTimeout(() => { resolve('timed out'); }, limitMs);
    timer.unref?.();
  });
  /**
   * Why the sign-out did not happen. A `RequestError` is the server's own
   * refusal on a process that is still there; anything else is the connection
   * failing, which its exit explains.
   */
  const failed = (why: unknown): AgentSignOutRead => ({
    ok: false,
    reason: why instanceof RequestError ? 'refused' : goneReason(connection),
  });
  try {
    const handshake = await Promise.race([connection.initialize(), limit]);
    if (handshake === 'timed out') return { ok: false, reason: 'timed out' };
    const answer = await Promise.race([connection.logout(), limit]);
    if (answer === 'timed out') return { ok: false, reason: 'timed out' };
    return { ok: true };
  } catch (why) {
    return failed(why);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    await connection.close().catch(() => {});
  }
};

/**
 * The sign-out one record's row offers, while the record runs its row's own
 * command, the program is found, and its kept `initialize` facts say it takes
 * ACP `logout`. Nothing before a read has answered.
 */
export const signOutOf = (options: AcpOptions): AgentSignOut | undefined => {
  const program = rowProgramOf(options);
  const args = options.rowArgs;
  if (program === undefined || args === undefined) return undefined;
  if (factsOf(program)?.about?.capabilities.auth.logout !== true) return undefined;
  return { run: () => signOutProgram(program, args, verifyEnvOf(options)) };
};
