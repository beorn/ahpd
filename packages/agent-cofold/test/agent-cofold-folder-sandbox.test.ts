import { WAIT_MS } from '../../../tools/wait.ts';
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import { createFakeModel } from '@cofold/agents/testing';
import type { Bag, Session, Start } from '@ahpd/sdk';
import { cofoldAgent } from '../src/index.js';
import { heldToFolder } from '../../sdk/src/host/sandbox.js';
import { startedNow } from '../../sdk/test/support/started.js';
import { hostRuntimePort, runtimeFolder, runtimeRefusal } from '../../computer/test/support/runtime.js';
import { clearFolder } from '../../../tools/holders.ts';
import type { SandboxConfigValue } from '../../sdk/src/types/sandbox.js';

/*
 * A manager's commands on cofold, inside the sandbox.
 *
 * cofold's `shell_exec` runs each command through the chat's sandbox, prepared
 * before the turn from `Start.computers.sandboxed`. These cases run a scripted
 * model's command in `@ahpio/sandbox-runtime` on this host, with the folder as
 * its one writable path, as the host resolves a manager's chat. They skip
 * where the runtime cannot run here, and say why.
 */

/** Waits for `check` to hold, turning the event loop, and throws once `WAIT_MS` of wall-clock time has passed. */
const when = async (check: () => boolean): Promise<void> => {
  const until = Date.now() + WAIT_MS;
  while (!check()) {
    if (Date.now() > until) throw new Error('timed out waiting');
    await new Promise((r) => { setTimeout(r, 0); });
  }
};

type Note = { channel: 'session' | 'chat' | 'terminal'; action: Bag };

const endings = (notes: Note[]): number =>
  notes.filter((one) => one.action.type === 'chat/turnComplete'
    || one.action.type === 'chat/turnCancelled'
    || one.action.type === 'chat/error').length;

let refused: string | undefined;
let root: string;
beforeAll(async () => {
  root = runtimeFolder();
  refused = await runtimeRefusal(root);
});
// The folder the last case left for the next, which no case follows.
afterAll(() => { clearFolder(root); });
afterEach(() => { clearFolder(root); root = runtimeFolder(); });

/** A session id of each case's own: cofold keeps a session's store by its id. */
let count = 0;

/** One turn whose model runs `command` once, in a session whose chat sandbox is `sandbox`. */
async function running(command: string, sandbox: (folder: string) => SandboxConfigValue) {
  const folder = join(root, 'bot');
  mkdirSync(folder);
  const model = createFakeModel({
    script: [
      { toolCalls: [{ name: 'shell_exec', input: { command }, callId: 'c1' }] },
      { text: 'done' },
    ],
    stream: true,
  });
  const agent = cofoldAgent({ adapter: model });
  const notes: Note[] = [];
  const id = `sandbox-${++count}`;
  const start = {
    uri: `ahp-session:/${id}`,
    chatUri: `ahp-chat:/${id}`,
    settings: { ...agent.defaults(), permissionMode: 'bypassPermissions' },
    workingDirectory: folder,
    schema: () => agent.schema(),
    emit: (channel: Note['channel'], action: Bag) => { notes.push({ channel, action }); },
    computers: { ...hostRuntimePort(root), sandbox: () => sandbox(folder) },
  } as unknown as Start;
  const session: Session = startedNow(agent.create(start));
  session.sendMessage('t1', 'run it');
  await when(() => endings(notes) === 1);
  return { notes, folder };
}

it('refuses a command that writes out of the folder, and runs one that writes in it', async (context) => {
  if (refused !== undefined) context.skip(`the sandbox runtime cannot run here: ${refused}`);
  const { notes, folder } = await running('touch ./inside.txt; touch ../outside.txt; echo finished', (one) => heldToFolder({ enabled: 'on' }, one));
  expect(existsSync(join(folder, 'inside.txt'))).toBe(true);
  expect(existsSync(join(root, 'outside.txt'))).toBe(false);
  const said = JSON.stringify(notes);
  expect(said).toContain('Read-only file system');
  expect(said).toContain('finished');
});

it('runs a command as it is where the chat\'s sandbox is off', async () => {
  await running('touch ../free.txt', () => ({ enabled: 'off' }));
  expect(existsSync(join(root, 'free.txt'))).toBe(true);
});
