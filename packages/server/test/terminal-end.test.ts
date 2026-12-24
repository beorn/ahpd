/*
 * A terminal ended with its whole group.
 *
 * `end` is what a limit on a command calls: the shell and what it started go
 * together, under a pseudoterminal as on pipes. Each case starts a shell that
 * leaves a child of its own running, then ends the terminal and finds both
 * gone. The child ignores a hang-up, so a `close` under a pseudoterminal,
 * which hangs up the shell, would leave it. Real processes, because a group is
 * what is being checked.
 */

import { describe, expect, it } from 'vitest';
import { shellTerminals } from '@ahpd/sdk';
import type { SpawnPty } from '@ahpd/sdk';
import { pty } from '../src/pty.js';
import { posix } from '../../../tools/posix.ts';
import { WAIT_MS } from '../../../tools/wait.ts';

/** Whether a pid still names a process this user can signal. */
const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

/** Wait until `check` holds, or fail at `WAIT_MS`. */
const until = async (check: () => boolean, what: string): Promise<void> => {
  const stop = Date.now() + WAIT_MS;
  while (!check()) {
    if (Date.now() > stop) throw new Error(`waited for ${what}`);
    await new Promise((done) => setTimeout(done, 20));
  }
};

/** A terminal running a shell that prints its own pid and a background child's, then waits. */
const started = (spawn: SpawnPty | undefined) => {
  let text = '';
  const terminal = shellTerminals(spawn === undefined ? {} : { pty: spawn }).create({
    uri: 'ahp-terminal:/end',
    cwd: process.cwd(),
    claim: { kind: 'client', clientId: 'test' },
    shell: '/bin/sh',
    // The child ignores a hang-up, as a script that wants to outlive its shell does.
    command: `sh -c "trap '' HUP; exec sleep 300" & echo "pids $$ $!"; sleep 301`,
    emit: (_channel: string, action: Record<string, unknown>) => {
      if (action.type === 'terminal/data') text += String(action.data);
    },
  });
  const pids = async (): Promise<number[]> => {
    await until(() => /pids \d+ \d+/.test(text), 'the shell to say its pids');
    const [, shell, child] = /pids (\d+) (\d+)/.exec(text) ?? [];
    return [Number(shell), Number(child)];
  };
  return { terminal, pids };
};

describe('a terminal ended', () => {
  // POSIX only: a process group and `sleep` are what the case checks.
  it.skipIf(!posix)('takes the shell and its background child with it on pipes', async () => {
    const { terminal, pids } = started(undefined);
    const [shell, child] = await pids();
    expect(alive(child!)).toBe(true);
    terminal.end?.();
    await terminal.waitForExit();
    await until(() => !alive(shell!) && !alive(child!), 'the group to go');
  });

  // POSIX only, and only where node-pty loads on this machine.
  it.skipIf(!posix)('takes the shell and its background child with it under a pseudoterminal', async () => {
    const { pty: spawn } = await pty();
    if (spawn === undefined) return;
    const { terminal, pids } = started(spawn);
    expect(terminal.state()).toMatchObject({ isPty: true });
    const [shell, child] = await pids();
    expect(alive(child!)).toBe(true);
    terminal.end?.();
    await terminal.waitForExit();
    await until(() => !alive(shell!) && !alive(child!), 'the group to go');
  });
});
