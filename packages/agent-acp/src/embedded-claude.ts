import { isAbsolute, join } from 'node:path';
import { PassThrough } from 'node:stream';
import { pathToFileURL } from 'node:url';
import type { OpenedTerminal, StartTerminals } from '@ahpd/sdk';
import { connectAcpTransport } from './connection.js';
import type { AcpConnection, AcpConnectionOptions } from './types.js';

// The rest of this private capability is implemented by the fork's terminal store.
const PTY_CUSTODY = Symbol.for('@ahpd/pty-custody');
type GuardedTerminalFactory = StartTerminals & { [PTY_CUSTODY]?: true };

export const canGuardEmbeddedClaude = (terminals: StartTerminals | undefined): boolean =>
  (terminals as GuardedTerminalFactory | undefined)?.[PTY_CUSTODY] === true;

interface EmbeddedCustody {
  inheritedFd: number;
  spawned(pid: number): void;
  leaveUnproved(): void;
}

/** The immutable bridge included in this host's own installation. */
export const embeddedClaudeEntry = (command: string): string | undefined => {
  const root = process.env.AHPD_PLUGIN_ROOT;
  if (root === undefined || !isAbsolute(root)) return undefined;
  const entry = join(root, 'claude-tui-acp.mjs');
  return command === entry ? entry : undefined;
};

interface ClaudeBridgeInput {
  args: readonly string[];
  configDir: string;
  cwd: string;
  env: Readonly<Record<string, string>>;
  input: PassThrough;
  output: PassThrough;
  diagnostics: PassThrough;
  terminals?: StartTerminals;
}

/** The only adapter this path loads comes from the host's own plugin root. */
export function connectEmbeddedClaude(
  entry: string,
  options: AcpConnectionOptions,
  configDir: string | undefined,
  cwd: string,
  terminals?: StartTerminals,
  custody?: EmbeddedCustody,
): AcpConnection {
  if (configDir === undefined || !isAbsolute(configDir)) {
    throw new Error('The embedded Claude bridge needs an absolute CLAUDE_CONFIG_DIR from its agent record');
  }
  const input = new PassThrough();
  const output = new PassThrough();
  const diagnostics = new PassThrough();
  let closing = false;
  let attempted = false;
  let terminal: OpenedTerminal | undefined;
  const scoped: StartTerminals | undefined = terminals === undefined ? undefined : {
    open(launch) {
      if (closing || terminal !== undefined) throw new Error('This Claude conversation already owns a terminal');
      attempted = true;
      let pid: number | undefined;
      const guarded = custody === undefined ? launch : {
        ...launch,
        [PTY_CUSTODY]: {
          inheritedFd: custody.inheritedFd,
          spawned: (nativePid: number) => { pid = nativePid; },
        },
      };
      terminal = terminals.open(guarded);
      if (terminal.isPty !== true) throw new Error('The Claude conversation needs a pseudoterminal');
      if (custody !== undefined) {
        if (pid === undefined) throw new Error('The guarded Claude terminal did not report its native process identity');
        custody.spawned(pid);
      }
      return terminal;
    },
  };
  const parameters: ClaudeBridgeInput = {
    args: options.args ?? [], configDir, cwd,
    env: { ...options.base, ...options.env },
    input, output, diagnostics,
    ...(scoped === undefined ? {} : { terminals: scoped }),
  };
  const serve = async (): Promise<Error> => {
    let reason: Error;
    try {
      const adapter = await import(pathToFileURL(entry).href) as { serve?: (input: ClaudeBridgeInput) => Promise<void> };
      if (typeof adapter.serve !== 'function') throw new Error('The installed Claude bridge has no serve entry');
      await adapter.serve(parameters);
      reason = new Error('The embedded Claude bridge exited');
    } catch (error) {
      reason = error instanceof Error ? error : new Error(String(error));
      diagnostics.write(`${reason.message}\n`);
    }
    closing = true;
    // A bridge returning is not evidence that the terminal writer exited.
    if (custody !== undefined && attempted && terminal === undefined) {
      throw new Error('The guarded Claude terminal launch did not return an exit witness', { cause: reason });
    }
    if (terminal !== undefined) {
      terminal.release();
      await terminal.waitForExit();
    }
    output.end();
    diagnostics.end();
    return reason;
  };
  const ended = Promise.withResolvers<Error>();
  const finishing = Promise.resolve().then(serve);
  void finishing.then(ended.resolve, (error: unknown) => {
    // Do not publish exit if closing could not establish that the PTY is gone.
    custody?.leaveUnproved();
    options.log?.(`Could not establish that the Claude terminal exited: ${String(error)}`, 'error');
    output.end();
    diagnostics.end();
  });
  return connectAcpTransport(options, {
    input, output, diagnostics, ended: ended.promise,
    async close() {
      closing = true;
      input.end();
      await finishing;
    },
  });
}
