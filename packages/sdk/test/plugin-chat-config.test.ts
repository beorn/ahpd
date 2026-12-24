import { loggerOf } from '../src/log.js';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { createHost } from '../src/host.js';
import { idOf } from '../src/sessions/catalog.js';
import { foldHostOptions, pluginHost } from '../src/plugins/plugins.js';
import { memorySessions } from '../src/sessions/sessions.js';
import { SANDBOX_ENABLED_PROPERTY } from '../src/types/sandbox.js';
import { sdkVersion } from '../src/version.js';
import { echo, machine } from './support/host.js';
import { directory, signIn, watching } from './users-gate-helpers.js';
import type { Bag } from './users-gate-helpers.js';
import type { Agent, Start } from '../src/types/agent.js';
import type { ComputerPort } from '../src/types/computers.js';
import type { HostOptions } from '../src/types/host.js';
import type { LoaderContext, PluginPeer } from '../src/types/plugin.js';
import type { SessionStore } from '../src/types/sessions.js';
import { WAIT_MS } from '../../../tools/wait.ts';

/*
 * A chat a plugin started, such as a bot's Back, takes a config change.
 *
 * A bot's Back is a chat of the person's talk, made by the Front's call, so it
 * carries a `tool` origin as a harness's own subagent chat does. Unlike that
 * one, it runs on a config of its own: the talk's owner and the plugin change
 * its mode and its effort as they change any chat's, the gate asks what it
 * asks of any chat, and a person finds it in the session's summary. A worker
 * chat and a harness's own `tool`-origin chat keep VS Code's refusal.
 */

const DIR = mkdtempSync(join(tmpdir(), 'ahpd-plugin-chat-config-'));

/** The context every plugin in this repository is handed, without a daemon. */
const context = (): LoaderContext => ({
  path: DIR, paths: [DIR], version: sdkVersion(), hostName: 'test', configDir: DIR, log: loggerOf(() => {}), say: () => {},
});

/** Wait until `done` holds, by the clock. */
const until = async (done: () => boolean, what: string): Promise<void> => {
  const end = Date.now() + WAIT_MS;
  while (Date.now() < end) {
    if (done()) return;
    await new Promise((resolve) => { setTimeout(resolve, 5); });
  }
  throw new Error(`${what} never happened in ${WAIT_MS} ms`);
};

/** What a Back's backend was handed after it started: each key it was set, and each model. */
interface Handed {
  config: [string, string, unknown][];
  models: [string, string][];
}

/** A sandbox port whose one machine hosts the sandbox, as `host-sandbox.test.ts` has it. */
const port = (): ComputerPort => ({ how: async () => ({ command: 'true', args: [] }) });

/**
 * The harness a Back runs on: the echo backend with a mode a chat may set, a
 * key it may not, and the sandbox switch, which takes every key and model it
 * is handed and keeps them.
 */
const work = (handed: Handed): Agent => {
  const base = echo({ path: DIR, pace: 0 });
  return {
    ...base,
    provider: 'work',
    displayName: 'Work',
    schema: () => {
      const own = base.schema();
      return { ...own, properties: {
        ...(own.properties as Bag),
        permissionMode: {
          type: 'string', title: 'Approvals', enum: ['default', 'acceptEdits', 'auto'], default: 'default', sessionMutable: true, chatMutable: true,
        },
        room: { type: 'string', title: 'Room', sessionMutable: true },
        sandboxEnabled: SANDBOX_ENABLED_PROPERTY,
      } };
    },
    create: (start: Start) => {
      const session = base.create(start);
      return {
        ...session,
        setConfig: (key: string, value: unknown) => { handed.config.push([start.chatUri ?? '', key, value]); return true; },
        changeModel: (model: { id: string }) => { handed.models.push([start.chatUri ?? '', model.id]); },
      };
    },
  };
};

/**
 * A host with users, the plugin `bots` with no grants and its own agent
 * `front`, and the host's agent `work`. soft holds every session and chat
 * grant but `session:others`, and bo may change a chat but owns no session.
 */
function hosting(store?: SessionStore, more: Partial<HostOptions> = {}) {
  const handed: Handed = { config: [], models: [] };
  const { host: plugin, contribution } = pluginHost('bots', context(), { grants: [] });
  plugin.registerAgent({ ...echo({ path: DIR, pace: 0 }), provider: 'front', displayName: 'Front' });
  const { options } = foldHostOptions({
    path: DIR,
    agents: [work(handed)],
    ...machine(),
    sessions: store ?? memorySessions(),
    users: directory({ soft: ['session:create', 'session:read', 'session:write', 'chat:*', 'config:change'], bo: ['session:read', 'session:write', 'chat:*'] }),
    ...more,
  } as HostOptions, [contribution]);
  const host = createHost(options);
  for (const one of options.pluginConnects ?? []) one.host = host;
  return { plugin, host, handed };
}

type Hosting = ReturnType<typeof hosting>;

/** A client signed in as `who`, on AHP 1.1.0, which says the chat config. */
async function person(host: Hosting['host'], who: string) {
  const seen = watching();
  const client = host.accept(seen);
  await client.handle({ method: 'initialize', params: { clientId: who, protocolVersions: ['1.1.0'], initialSubscriptions: ['ahp-root://'] } });
  await signIn(client, who);
  return { client, seen };
}

/** The plugin's own connection, opened, with what the host said on it kept. */
async function connected(plugin: Hosting['plugin']): Promise<{ conn: PluginPeer; heard: Bag[] }> {
  const conn = plugin.connect();
  const heard: Bag[] = [];
  conn.onMessage((message) => { heard.push(message as Bag); });
  await conn.request('initialize', { clientId: 'bots', protocolVersions: ['1.1.0'] });
  return { conn, heard };
}

/** A talk of soft's on the plugin's front, and its Back on `work`, made by the front's call. */
async function talk(made: Hosting) {
  // soft signs in first: a plugin starts a session for a person this host has met.
  const { client, seen } = await person(made.host, 'soft');
  const session = await made.plugin.startSession({ owner: 'user:soft', workingDirectory: DIR, provider: 'front' });
  const front = String(((await client.handle({ method: 'subscribe', params: { channel: session } })) as { snapshot: { state: Bag } }).snapshot.state.defaultChat);
  const back = await made.plugin.startChat(session, { provider: 'work', origin: { kind: 'tool', chat: front, toolCallId: 'call-1' } });
  await until(() => chatAdded(seen, back) !== undefined, 'the Back was added');
  await client.handle({ method: 'subscribe', params: { channel: back } });
  return { session, front, back, client, seen };
}

/** The summary `session/chatAdded` carried for `chat`. */
const chatAdded = (seen: ReturnType<typeof watching>, chat: string): Bag | undefined => seen.seen
  .map((one) => one.params?.action)
  .find((action) => action?.type === 'session/chatAdded' && action.summary?.resource === chat)?.summary;

/** A chat's own config, as a client reads it off the chat's state. */
const configOf = async (client: Awaited<ReturnType<typeof person>>['client'], chat: string): Promise<{ schema?: { properties: Bag }; values: Bag }> =>
  ((await client.handle({ method: 'subscribe', params: { channel: chat } })) as { snapshot: { state: { config: { schema?: { properties: Bag }; values: Bag } } } }).snapshot.state.config;

/** A config change on `chat`, as a client sends one. */
const configChanged = (config: Bag) => ({ type: 'chat/configChanged', config });

/** The refusals said to one peer on `chat`. */
const refusedOn = (said: Bag[], chat: string): string[] => said
  .filter((one) => one.method === 'action' && one.params?.channel === chat && typeof one.params?.rejectionReason === 'string')
  .map((one) => String(one.params.rejectionReason));

it('lets the talk\'s owner set a running Back\'s mode and model, and the Back\'s agent takes both', async () => {
  const made = hosting();
  const { back, client } = await talk(made);

  // The mode is one the Back's agent lets a chat set, so a client draws it on the Back.
  expect(Object.keys((await configOf(client, back)).schema?.properties ?? {})).toContain('permissionMode');
  await client.handle({ method: 'dispatchAction', params: { channel: back, clientSeq: 1, action: configChanged({ permissionMode: 'auto' }) } });
  await until(() => made.handed.config.some(([chat, key, value]) => chat === back && key === 'permissionMode' && value === 'auto'), 'the mode reached the Back');
  expect((await configOf(client, back)).values).toMatchObject({ permissionMode: 'auto' });

  // A model is each message's: the person's turn in the Back names one, and the Back's agent is handed it.
  await client.handle({
    method: 'dispatchAction',
    params: { channel: back, clientSeq: 2, action: { type: 'chat/turnStarted', turnId: 't1', startedAt: new Date().toISOString(), message: { text: 'hi', origin: { kind: 'user' }, model: { id: 'big' } } } },
  });
  await until(() => made.handed.models.some(([chat, id]) => chat === back && id === 'big'), 'the model reached the Back');
});

it('lets the plugin set a running Back\'s mode on its own connection', async () => {
  const made = hosting();
  const { back } = await talk(made);
  const { conn, heard } = await connected(made.plugin);
  await conn.request('subscribe', { channel: back });

  conn.notify('dispatchAction', { channel: back, clientSeq: 1, action: { type: 'chat/configChanged', config: { permissionMode: 'acceptEdits' } } });
  await until(() => made.handed.config.some(([chat, key, value]) => chat === back && key === 'permissionMode' && value === 'acceptEdits')
    || refusedOn(heard, back).length > 0, 'the plugin\'s change was answered');

  expect(refusedOn(heard, back)).toEqual([]);
  expect(made.handed.config).toContainEqual([back, 'permissionMode', 'acceptEdits']);
});

it('refuses a Back\'s config change to a person the gate refuses on the talk', async () => {
  const made = hosting();
  const { back } = await talk(made);
  const { client, seen } = await person(made.host, 'bo');

  await client.handle({ method: 'dispatchAction', params: { channel: back, clientSeq: 1, action: configChanged({ permissionMode: 'auto' }) } }).catch(() => undefined);
  await until(() => refusedOn(seen.seen, back).length > 0, 'the change was refused');

  expect(refusedOn(seen.seen, back)[0]).toMatch(/^@gate\/session-others .*needs session:others$/);
  expect(made.handed.config.filter(([chat]) => chat === back)).toEqual([]);
});

it('refuses a mode the Back\'s agent does not offer, and a key a chat may not set, in VS Code\'s words', async () => {
  const made = hosting();
  const { back, client, seen } = await talk(made);

  await client.handle({ method: 'dispatchAction', params: { channel: back, clientSeq: 1, action: configChanged({ permissionMode: 'bypassPermissions' }) } });
  await client.handle({ method: 'dispatchAction', params: { channel: back, clientSeq: 2, action: configChanged({ room: 'kitchen' }) } });
  await until(() => refusedOn(seen.seen, back).length === 2, 'both changes were refused');

  expect(refusedOn(seen.seen, back)).toEqual([
    "Session configuration 'permissionMode' does not offer 'bypassPermissions'.",
    "Session configuration 'room' cannot be set for a chat.",
  ]);
  expect(made.handed.config.filter(([chat]) => chat === back)).toEqual([]);
});

it('lists a Back in its session\'s summary, with its tool origin', async () => {
  const made = hosting();
  const { session, front, back, client } = await talk(made);

  const summary = async (): Promise<Bag[]> => {
    const rows = await client.handle({ method: 'listSessions', params: { channel: 'ahp-root://' } }) as { items: { resource: string; chats?: Bag[] }[] };
    return rows.items.find((one) => one.resource === session)?.chats ?? [];
  };
  // A session is listed once a turn has run in it, so soft says something to the Front first.
  await client.handle({
    method: 'dispatchAction',
    params: { channel: front, clientSeq: 1, action: { type: 'chat/turnStarted', turnId: 't1', startedAt: new Date().toISOString(), message: { text: 'hi', origin: { kind: 'user' } } } },
  });
  // The row is said once the catalogue's debounce has run, so it is read until it lists the Back.
  let chats: Bag[] = [];
  const end = Date.now() + WAIT_MS;
  while (Date.now() < end) {
    chats = await summary();
    if (chats.some((one) => one.resource === back)) break;
    await new Promise((resolve) => { setTimeout(resolve, 5); });
  }

  expect(chats.find((one) => one.resource === back)).toMatchObject({ origin: { kind: 'tool', chat: front, toolCallId: 'call-1' } });
});

it('keeps the mark across a restart, and refuses a tool-origin chat no plugin started, as VS Code refuses a subagent\'s', async () => {
  const store = memorySessions();
  const made = hosting(store);
  const { session, front, back } = await talk(made);
  await until(() => store.chats(idOf(session)).some((one) => one.uri === back && one.plugin === 'bots'), 'the Back was recorded with its plugin');

  // A second chat whose row says no plugin started it: a harness's own tool chat, as far as the host can tell.
  const spawned = await made.plugin.startChat(session, { provider: 'work', origin: { kind: 'tool', chat: front, toolCallId: 'call-2' } });
  await until(() => store.chats(idOf(session)).some((one) => one.uri === spawned), 'the second chat was recorded');
  store.setChats(idOf(session), store.chats(idOf(session)).map((one) => {
    if (one.uri !== spawned) return one;
    const { plugin: _plugin, ...rest } = one;
    return rest;
  }));

  // A host started again on the same record reads each chat's origin and mark before anything runs.
  const again = hosting(store);
  const { client, seen } = await person(again.host, 'soft');
  await client.handle({ method: 'dispatchAction', params: { channel: spawned, clientSeq: 1, action: configChanged({ permissionMode: 'auto' }) } });
  await client.handle({ method: 'dispatchAction', params: { channel: back, clientSeq: 2, action: configChanged({ permissionMode: 'auto' }) } });
  await until(() => refusedOn(seen.seen, spawned).length > 0, 'the second chat refused its change');

  expect(refusedOn(seen.seen, spawned)).toEqual(['A subagent chat inherits its config from the chat that spawned it.']);
  // The Back is not refused as a subagent; whether its session starts again is the echo backend's business.
  expect(refusedOn(seen.seen, back)).not.toContain('A subagent chat inherits its config from the chat that spawned it.');
});

it('turns a plugin chat\'s own sandbox off to on when the floor does not allow it, as any chat\'s', async () => {
  const made = hosting(undefined, { computers: port(), managedSettingsSandbox: { enabled: true } } as Partial<HostOptions>);
  // A plugin's chat on its session's own agent, which the floor reaches.
  const { client, seen } = await person(made.host, 'soft');
  const session = await made.plugin.startSession({ owner: 'user:soft', workingDirectory: DIR, provider: 'work' });
  const front = String(((await client.handle({ method: 'subscribe', params: { channel: session } })) as { snapshot: { state: Bag } }).snapshot.state.defaultChat);
  const chat = await made.plugin.startChat(session, { origin: { kind: 'tool', chat: front, toolCallId: 'call-1' } });
  await until(() => chatAdded(seen, chat) !== undefined, 'the chat was added');
  await client.handle({ method: 'subscribe', params: { channel: chat } });
  await client.handle({ method: 'dispatchAction', params: { channel: chat, clientSeq: 1, action: configChanged({ sandboxEnabled: 'off' }) } });
  await until(() => made.handed.config.some(([one, key, value]) => one === chat && key === 'sandboxEnabled' && value === 'off'), 'the chat set off');

  // The floor is published again on a change of the root settings.
  await client.handle({
    method: 'dispatchAction',
    params: { channel: 'ahp-root://', clientSeq: 2, action: { type: 'root/configChanged', config: { sandbox: { enabled: 'on' } } } },
  });
  await until(() => made.handed.config.some(([one, key, value]) => one === chat && key === 'sandboxEnabled' && value === 'on'), 'the floor turned it on');
  expect((await configOf(client, chat)).values).toMatchObject({ sandboxEnabled: 'on' });
});
