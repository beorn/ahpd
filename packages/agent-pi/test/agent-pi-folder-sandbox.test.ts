import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import { childEnvironment, prepareSandboxShell } from '../../sdk/src/index.js';
import { heldToFolder } from '../../sdk/src/host/sandbox.js';
import { shellSpawnHook } from '../src/backend.js';
import { loadPi } from '../src/pi.js';
import { hostRuntimePort, runtimeFolder, runtimeRefusal } from '../../computer/test/support/runtime.js';
import { clearFolder } from '../../../tools/holders.ts';
import type { SandboxConfigValue } from '../../sdk/src/types/sandbox.js';
import type { SandboxShell } from '../../sdk/src/machines/sandboxshell.js';

/*
 * A manager's commands on pi, inside the sandbox.
 *
 * pi's own shell tool runs each command through `shellSpawnHook`, which hands
 * it to the chat's prepared sandbox. These cases build pi's real bash tool
 * with that hook and run it in `@ahpio/sandbox-runtime` on this host, with the
 * folder as its one writable path, as the host resolves a manager's chat. They
 * skip where the runtime cannot run here, and say why.
 */

let refused: string | undefined;
let root: string;
beforeAll(async () => {
  root = runtimeFolder();
  refused = await runtimeRefusal(root);
});
// The folder the last case left for the next, which no case follows.
afterAll(() => { clearFolder(root); });
afterEach(() => { clearFolder(root); root = runtimeFolder(); });

/** The sandbox a manager's chat resolves to: on, its folder the one writable path. */
const held = (folder: string): SandboxConfigValue => heldToFolder({ enabled: 'on' }, folder);

/** What pi's bash tool said and left, after one command run through the hook. */
const ran = async (sandbox: () => SandboxShell | 'off' | 'pending', folder: string, command: string): Promise<string> => {
  const pi = await loadPi();
  const tool = pi.createBashToolDefinition(folder, { spawnHook: shellSpawnHook(childEnvironment(process.env).env, undefined, sandbox) });
  const result = await tool.execute('c1', { command } as never, undefined, undefined, undefined as never).catch((error: unknown) => error);
  return JSON.stringify(result instanceof Error ? result.message : result);
};

it('refuses a command that writes out of the folder, and runs one that writes in it', async (context) => {
  if (refused !== undefined) context.skip(`the sandbox runtime cannot run here: ${refused}`);
  const folder = join(root, 'bot');
  mkdirSync(folder);
  const port = hostRuntimePort(root);
  const prepared = await prepareSandboxShell({ ...port, sandbox: () => held(folder) }, folder, 'ahp-chat:/pi');
  expect(prepared).toBeDefined();

  const said = await ran(() => prepared!, folder, 'touch ./inside.txt; touch ../outside.txt; echo finished');
  expect(existsSync(join(folder, 'inside.txt'))).toBe(true);
  expect(existsSync(join(root, 'outside.txt'))).toBe(false);
  expect(said).toContain('Read-only file system');
  expect(said).toContain('finished');
});

it('runs a command as it is where the sandbox is off, and fails it where the sandbox is not ready', async () => {
  const folder = join(root, 'bot');
  mkdirSync(folder);

  await ran(() => 'off', folder, 'touch ../free.txt');
  expect(existsSync(join(root, 'free.txt'))).toBe(true);

  const said = await ran(() => 'pending', folder, 'touch ../early.txt');
  expect(existsSync(join(root, 'early.txt'))).toBe(false);
  expect(said).toContain('not ready');
});

it('prepares no sandbox where the chat\'s sandbox is off or the port has none', async () => {
  const folder = join(root, 'bot');
  mkdirSync(folder);
  expect(await prepareSandboxShell(undefined, folder)).toBeUndefined();
  expect(await prepareSandboxShell({ sandbox: () => ({ enabled: 'off' }), sandboxed: async () => ({ command: 'x', args: [] }) }, folder)).toBeUndefined();
});
