/*
 * A sign-in's code is not echoed under a pseudoterminal.
 *
 * The daemon runs a sign-in under a real pseudoterminal, whose line discipline
 * writes back what is typed. The agents channel's line turns the echo off
 * before the program starts, so a code typed into it never reaches the output.
 * Each case runs a scripted program that reads one line and prints nothing of
 * it, types a code with no `hide`, and reads what the terminal kept. The
 * second case runs the program with no `stty`, which is the rule turned off.
 *
 * The program says how much it read and then waits for one more line, so the
 * test reads its answer while it still runs. `node-pty` gives its stream 200 ms
 * after the exit to drain, then destroys it with what was not yet read
 * (https://github.com/microsoft/node-pty/blob/v1.1.0/src/unixTerminal.ts#L79-L93),
 * and a loaded runner can lose a last line printed just before the exit.
 */

import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { shellTerminals } from '@ahpd/sdk';
import { commandLine } from '../../sdk/src/machines/terminals.js';
import { loginLine } from '../../sdk/src/agents/channel.js';
import { pty } from '../src/pty.js';
import { posix } from '../../../tools/posix.ts';
import { WAIT_MS } from '../../../tools/wait.ts';
import { clearFolder } from '../../../tools/holders.ts';

const CODE = '4/0AbFakeCode-2026';

/** Wait until `check` holds, or fail at `WAIT_MS`. */
const until = async (check: () => boolean, what: string): Promise<void> => {
  const stop = Date.now() + WAIT_MS;
  while (!check()) {
    if (Date.now() > stop) throw new Error(`waited for ${what}`);
    await new Promise((done) => setTimeout(done, 20));
  }
};

/** What a terminal under a pseudoterminal writes while `line` reads one typed code. */
const typedInto = async (line: (program: string) => string): Promise<string | undefined> => {
  const { pty: spawn } = await pty();
  if (spawn === undefined) return undefined;
  const home = mkdtempSync(join(tmpdir(), 'ahpd-login-echo-'));
  try {
    const program = join(home, 'fake-login');
    writeFileSync(program, '#!/bin/sh\necho "paste the code:"\nread code\necho "read ${#code} characters"\nread done\n');
    chmodSync(program, 0o755);
    let text = '';
    const terminal = shellTerminals({ pty: spawn }).create({
      uri: 'ahp-terminal:/login',
      cwd: home,
      claim: { kind: 'client', clientId: 'test' },
      shell: '/bin/sh',
      command: line(program),
      emit: (_channel: string, action: Record<string, unknown>) => {
        if (action.type === 'terminal/data') text += String(action.data);
      },
    });
    expect(terminal.state()).toMatchObject({ isPty: true });
    await until(() => text.includes('paste the code:'), 'the program to ask');
    terminal.write(`${CODE}\r`);
    await until(() => text.includes('characters'), 'the program to read the code');
    terminal.write('\r');
    await terminal.waitForExit();
    return JSON.stringify(terminal.state().content);
  } finally {
    clearFolder(home);
  }
};

describe('a sign-in under a pseudoterminal', () => {
  // POSIX only, and only where node-pty loads on this machine.
  it.skipIf(!posix)('keeps no echo of a typed code', async () => {
    const kept = await typedInto((program) => loginLine('/bin/sh', { program, args: [] }));
    if (kept === undefined) return;
    expect(kept).toContain(`read ${String(CODE.length)} characters`);
    expect(kept).not.toContain(CODE);
  });

  // The same program with the echo left on, which is the rule turned off.
  it.skipIf(!posix)('echoes the code when the line does not turn the echo off', async () => {
    const kept = await typedInto((program) => `exec ${commandLine('/bin/sh', [program])}`);
    if (kept === undefined) return;
    expect(kept).toContain(CODE);
  });
});
