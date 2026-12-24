import type { ComputerPort } from '../types/computers.js';

/*
 * A shell line that runs one command inside a chat's sandbox.
 *
 * `Start.computers.sandboxed` answers a descriptor for one command, and asking
 * it is async: it writes the runtime's settings first. A backend whose shell
 * takes a fixed program, or a hook that cannot wait, asks once per turn for a
 * descriptor of a fixed inner command, and hands each real command to it
 * through two environment variables. The outer `sh` only enters the folder the
 * descriptor names and starts the runtime; the command text is never read by
 * it, only by the shell inside the sandbox.
 */

/** The variable that carries the command text into the sandbox. */
export const SANDBOX_COMMAND_ENV = 'AHPD_SANDBOX_COMMAND';
/** The variable that carries the folder the command runs in. */
export const SANDBOX_CWD_ENV = 'AHPD_SANDBOX_CWD';

/** One chat's sandbox, ready to run commands: the line that starts it, and what it needs in its environment. */
export interface SandboxShell {
  /** A POSIX shell line that runs `$AHPD_SANDBOX_COMMAND` in `$AHPD_SANDBOX_CWD`, inside the sandbox. */
  line: string;
  /** The variables the runtime runs with, laid over the command's own. */
  env: Record<string, string>;
}

/** Shell quoting, so a value cannot break out of the line it is put in. */
const quoted = (value: string): string => `'${value.replace(/'/g, `'\\''`)}'`;

/** The command the descriptor runs inside the sandbox, which reads the real one from the environment. */
const INNER = `cd "$${SANDBOX_CWD_ENV}" && eval "$${SANDBOX_COMMAND_ENV}"`;

/**
 * One chat's sandbox on this host, or nothing where its commands run as they
 * are: no port that sandboxes, the chat's sandbox off, or Windows, where the
 * runtime does not run. `folder` is the folder the runtime is started for.
 */
export const prepareSandboxShell = async (
  computers: Pick<ComputerPort, 'sandbox' | 'sandboxed'> | undefined,
  folder: string,
  chat?: string,
): Promise<SandboxShell | undefined> => {
  if (process.platform === 'win32' || computers?.sandboxed === undefined || computers.sandbox?.(chat)?.enabled !== 'on') return undefined;
  const spawned = await computers.sandboxed(undefined, { command: 'sh', args: ['-c', INNER], cwd: folder, ...(chat === undefined ? {} : { chat }) });
  const start = `exec ${[spawned.command, ...spawned.args].map(quoted).join(' ')}`;
  return {
    line: spawned.cwd === undefined ? start : `cd ${quoted(spawned.cwd)} && ${start}`,
    env: { ...spawned.env },
  };
};

/** The variables that hand one command to a prepared sandbox. */
export const sandboxedCommandEnv = (shell: SandboxShell, command: string, cwd: string): Record<string, string> =>
  ({ ...shell.env, [SANDBOX_COMMAND_ENV]: command, [SANDBOX_CWD_ENV]: cwd });

/** The words a command gets where its chat's sandbox is on and was not ready, so it fails rather than running outside. */
export const SANDBOX_NOT_READY = "echo 'This chat runs its commands in a sandbox, which is not ready yet. Run the command again.' >&2; exit 1";
