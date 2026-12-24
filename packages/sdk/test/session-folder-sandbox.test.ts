import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { createHost } from '../src/host.js';
import { memorySessions } from '../src/sessions/sessions.js';
import { ROOT } from '../src/host/channels.js';
import { heldToFolder } from '../src/host/sandbox.js';
import { SANDBOX_ENABLED_KEY, SANDBOX_ENABLED_PROPERTY } from '../src/types/sandbox.js';
import { echo } from '../../../examples/echo/agent.js';
import type { Agent, SessionPlace, Start } from '../src/types/agent.js';
import type { Bag } from '../src/types/common.js';
import type { ComputerPort } from '../src/types/computers.js';
import type { Peer } from '../src/types/rpc.js';
import { WAIT_MS } from '../../../tools/wait.ts';
import { clearFolder } from '../../../tools/holders.ts';

/*
 * The sandbox of a session held to a folder, a manager bot's talk.
 *
 * Every chat of it starts with its sandbox on, its folder the one writable
 * path, and the talk's owner may turn it off on a chat as any other setting.
 * Where the host has no sandbox runtime the talk runs: the chat's sandbox is
 * answered off, its state carries a warning, and its edits stay held to the
 * folder.
 */

let dir: string;
let folder: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ahpd-folder-sandbox-'));
  folder = join(dir, 'bot');
  mkdirSync(folder);
});
afterEach(() => { clearFolder(dir); });

/** The platform's filesystem key, which the resolved sandbox names its writable paths under. */
const FS_KEY = process.platform === 'win32' ? 'fileSystem.windows' : process.platform === 'darwin' ? 'fileSystem.mac' : 'fileSystem.linux';

const listening = (): Peer & { heard: { channel: string; action: Bag }[] } => {
  const heard: { channel: string; action: Bag }[] = [];
  return {
    heard,
    send: () => {},
    notify: (method, params) => { if (method === 'action') heard.push(params as { channel: string; action: Bag }); },
    request: async () => ({}),
    answered: () => {},
    close: () => {},
  };
};

const until = async (ready: () => boolean, what: string): Promise<void> => {
  const end = Date.now() + WAIT_MS;
  while (Date.now() < end) {
    if (ready()) return;
    await new Promise((done) => { setTimeout(done, 5); });
  }
  throw new Error(`${what} never happened in ${WAIT_MS} ms`);
};

/** The echo backend with the sandbox switch, its commands started through the host's port, placed with `place`. */
const sandboxing = (starts: Start[], place?: SessionPlace): Agent => {
  const base = echo({ path: dir, pace: 0 });
  return {
    ...base,
    provider: 'boxed',
    commandSandbox: 'host',
    schema: () => {
      const own = base.schema() as Bag;
      return { ...own, properties: { ...(own['properties'] as Bag), [SANDBOX_ENABLED_KEY]: SANDBOX_ENABLED_PROPERTY } };
    },
    ...(place === undefined ? {} : { placeSession: () => place }),
    create: (start: Start) => {
      starts.push(start);
      return base.create(start);
    },
  };
};

/** A port whose runtime runs anywhere, for the host's half alone. */
const runtime = (): ComputerPort => ({
  how: async () => undefined,
  sandboxSupport: async () => undefined,
  sandboxed: async (_id, asked) => ({ command: asked.command, args: asked.args ?? [] }),
});

/** What a client reading the session now is told of its sandbox: its snapshot's `_meta`, and the actions since. */
const told = async (client: { handle: (request: { method: string; params: Bag }) => Promise<unknown> }, p: ReturnType<typeof listening>, uri: string): Promise<string> => {
  const snapshot = await client.handle({ method: 'subscribe', params: { channel: uri } }) as { snapshot: { state: Bag } };
  return JSON.stringify([snapshot.snapshot.state['_meta'], p.heard.filter((one) => one.channel === uri)]);
};

/** A host serving the agent, a client in it, and one session made at `uri`. */
const serving = async (agent: Agent, computers: ComputerPort | undefined, uri = 'boxed:/one') => {
  const host = createHost({ path: dir, agents: [agent], ...(computers === undefined ? {} : { computers }) });
  const p = listening();
  const client = host.accept(p);
  await client.handle({ method: 'initialize', params: { clientId: 'window', protocolVersions: ['0.9.0'], initialSubscriptions: [ROOT] } });
  await client.handle({ method: 'createSession', params: { channel: uri, provider: 'boxed', workingDirectories: [`file://${folder}`] } });
  const chat = ((await client.handle({ method: 'subscribe', params: { channel: uri } })) as { snapshot: { state: { defaultChat: string } } }).snapshot.state.defaultChat;
  await client.handle({ method: 'subscribe', params: { channel: chat } });
  return { host, client, p, chat, uri };
};

it('starts a held chat with its sandbox on, its folder the one writable path', async () => {
  const starts: Start[] = [];
  const { host } = await serving(sandboxing(starts, { writesOnlyIn: folder }), runtime());
  await until(() => starts.length > 0, 'the start');

  const sandbox = starts[0]?.computers?.sandbox?.();
  expect(sandbox?.enabled).toBe('on');
  expect(sandbox?.addCurrentWorkingDirectory).toBe(false);
  expect(sandbox?.[FS_KEY]?.allowWrite).toEqual([folder]);
  await host.close();
});

it('lets the talk\'s owner turn one chat\'s sandbox off, and the other chats stay on', async () => {
  const starts: Start[] = [];
  const { host, client, chat, uri } = await serving(sandboxing(starts, { writesOnlyIn: folder }), runtime());
  const second = 'ahp-chat:/second';
  await client.handle({ method: 'createChat', params: { channel: uri, chat: second } });
  await client.handle({ method: 'subscribe', params: { channel: second } });
  await until(() => starts.length >= 2, 'both starts');

  await client.handle({ method: 'dispatchAction', params: { channel: chat, action: { type: 'chat/configChanged', config: { [SANDBOX_ENABLED_KEY]: 'off' } } } });
  const first = starts.find((one) => one.chatUri === chat);
  const other = starts.find((one) => one.chatUri !== chat);
  await until(() => first?.computers?.sandbox?.()?.enabled === 'off', 'the first chat off');
  expect(other?.computers?.sandbox?.()?.enabled).toBe('on');
  await host.close();
});

it('leaves another session\'s sandbox to its own setting', async () => {
  const starts: Start[] = [];
  const { host } = await serving(sandboxing(starts), runtime(), 'boxed:/plain');
  await until(() => starts.length > 0, 'the start');
  const sandbox = starts[0]?.computers?.sandbox?.();
  expect(sandbox?.enabled).toBeUndefined();
  expect(sandbox?.[FS_KEY]).toBeUndefined();
  await host.close();
});

it('runs a held talk on a host with no runtime, with its sandbox off, a warning, and its edits still held', async () => {
  const starts: Start[] = [];
  const { host, client, p, uri } = await serving(sandboxing(starts, { writesOnlyIn: folder }), undefined);
  await until(() => starts.length > 0, 'the start');

  // The warning, in the sandbox state a client reads on the session.
  let said = '';
  await until(() => { void told(client, p, uri).then((one) => { said = one; }); return said.includes('no sandbox runtime'); }, 'the warning');
  expect(said).toContain('run unsandboxed');
  // `said` is the state as JSON, so the folder is looked for as JSON writes it:
  // a Windows path's backslashes are doubled there.
  expect(said).toContain(JSON.stringify(`stay in ${folder}`).slice(1, -1));
  // Its edits stay held to the folder.
  expect(starts[0]?.refusesWrite?.(join(dir, 'project', 'a.md'))).toContain('writes only in');
  await host.close();
});

it('answers a held chat\'s sandbox off where the port has no runtime, so nothing acts as if one held', async () => {
  const starts: Start[] = [];
  const { host, client, p, uri } = await serving(sandboxing(starts, { writesOnlyIn: folder }), { how: async () => undefined });
  await until(() => starts.length > 0, 'the start');
  expect(starts[0]?.computers?.sandbox?.()?.enabled).toBe('off');
  let said = '';
  await until(() => { void told(client, p, uri).then((one) => { said = one; }); return said.includes('no sandbox runtime'); }, 'the warning');
  await host.close();
});

it('keeps the root\'s read and deny lists, and names the folder the one writable path', () => {
  const held = heldToFolder({
    enabled: 'on',
    'fileSystem.linux': { allowWrite: ['/elsewhere'], denyRead: ['/secret'], allowRead: ['/opt'], denyWrite: ['/etc'] },
    'fileSystem.userConfiguredPaths': { readwritePaths: ['/elsewhere'], readonlyPaths: ['/ro'], deniedPaths: ['/no'] },
  }, '/bots/boss');
  expect(held['fileSystem.linux']).toEqual({ allowWrite: ['/bots/boss'], denyRead: ['/secret'], allowRead: ['/opt'], denyWrite: ['/etc'] });
  expect(held['fileSystem.mac']).toEqual({ allowWrite: ['/bots/boss'] });
  expect(held['fileSystem.userConfiguredPaths']).toEqual({ readwritePaths: ['/bots/boss'], readonlyPaths: ['/ro'], deniedPaths: ['/no'] });
  expect(held.addCurrentWorkingDirectory).toBe(false);
});

/*
 * A session stored while a client could send the switch as a boolean keeps
 * what it meant on every agent that offers the picker, as pi, cofold and ACP
 * do: the host reads `true` as `on` and `false` as `off` before it checks the
 * stored value against the picker, so an upgrade never runs a session less
 * sandboxed than it was.
 */
it.each([[true, 'on'], [false, 'off']] as const)('reads a stored sandboxEnabled of %s as %s on an agent that offers the picker', async (stored, read) => {
  const starts: Start[] = [];
  const store = memorySessions();
  store.setConfig('kept', { [SANDBOX_ENABLED_KEY]: stored });
  store.setProvider('kept', 'boxed');
  // The agent lists the stored session, as a backend's catalogue lists one a host held before a restart.
  const stamp = new Date(0).toISOString();
  const agent: Agent = {
    ...sandboxing(starts),
    list: async () => [{ id: 'kept', title: 'Kept', createdAt: stamp, modifiedAt: stamp, workingDirectories: [`file://${folder}`] }],
    transcript: async () => [],
  };
  const lines: string[] = [];
  const host = createHost({ path: dir, agents: [agent], sessions: store, computers: runtime(), onEvent: (line) => { lines.push(line); } });
  const client = host.accept(listening());
  await client.handle({ method: 'initialize', params: { clientId: 'window', protocolVersions: ['0.9.0'], initialSubscriptions: [ROOT] } });
  const listed = await client.handle({ method: 'listSessions', params: { channel: ROOT } }) as { items: { resource: string }[] };
  const session = listed.items[0]?.resource ?? '';
  const chat = ((await client.handle({ method: 'subscribe', params: { channel: session } })) as { snapshot: { state: { defaultChat: string } } }).snapshot.state.defaultChat;
  await client.handle({
    method: 'dispatchAction',
    params: { channel: chat, action: { type: 'chat/turnStarted', turnId: 't1', startedAt: new Date().toISOString(), message: { text: 'carry on', origin: { kind: 'user' } } } },
  });
  await until(() => starts.length > 0, 'the start after the restart');

  expect(starts[0]?.settings[SANDBOX_ENABLED_KEY]).toBe(read);
  expect(starts[0]?.computers?.sandbox?.()?.enabled).toBe(read);
  // Read as what it meant, so nothing says it was dropped.
  expect(lines.some((line) => line.includes('stored sandboxEnabled'))).toBe(false);
  await host.close();
});
