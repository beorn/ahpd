import { loggerOf } from '../src/log.js';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, expect, it, vi } from 'vitest';
import { WAIT_MS } from '../../../tools/wait.ts';
import { foldHostOptions, pluginHost } from '../src/plugins/plugins.js';
import { fileSessions, memorySessions } from '../src/sessions/sessions.js';
import { memoryConversations } from '../src/conversations/memory.js';
import { ACTS_FOR_META } from '../src/sessions/actsfor.js';
import { PARTICIPANT_META } from '../src/conversations/participants.js';
import { sdkVersion } from '../src/version.js';
import { builtServer, claude, createHost, hostTools, machine, resetSdk, sdk } from './support/host.js';
import { can, directory, hello, peer, signIn } from './users-gate-helpers.js';
import type { LoaderContext, PluginPeer } from '../src/types/plugin.js';
import type { SessionStore } from '../src/types/sessions.js';
import type { Grant, Users } from '../src/types/users.js';
import { WORK } from './support/work.js';

vi.mock('@anthropic-ai/claude-agent-sdk', async () => (await import('./support/claude-sdk.js')).fake);

beforeEach(resetSdk);

/*
 * The group participant a plugin's session speaks for.
 *
 * A plugin names it under `ahpd.participant` on its own `createSession`, as it
 * names the owner the session acts for, and only one of its own kind. A group
 * whose entry for that participant says `reads: false` is shut to the session
 * and to the sessions it makes, whatever its owner may open: a bot that reads
 * no group reads none through its owner.
 */

const DIR = mkdtempSync(join(tmpdir(), 'ahpd-participant-'));

const context = (): LoaderContext => ({
  path: DIR, paths: [DIR], version: sdkVersion(), hostName: 'test', configDir: DIR, log: loggerOf(() => {}), say: () => {},
});

/** soft makes groups and a plugin's session acts for soft. */
const PEOPLE: Record<string, Grant[]> = { soft: ['session:read', 'session:write', 'session:create', 'chat:*'], boss: ['*:*'] };

const users = (): Users => ({
  ...directory(PEOPLE),
  principalOf: async (id: string) => (PEOPLE[id] === undefined ? undefined : { id, roles: ['r'], can: can(PEOPLE[id]) }),
});

/** A host with users, groups, Claude and the plugin `bots`. */
function hosting(sessions: SessionStore = memorySessions()) {
  const { host: plugin, contribution } = pluginHost('bots', context(), { grants: ['session:*', 'chat:*'] });
  const { options } = foldHostOptions({
    path: WORK, agents: [claude({ paths: [WORK] })], ...machine(), tools: hostTools(), sessions, users: users(), conversations: memoryConversations(),
  }, [contribution]);
  const host = createHost(options);
  for (const one of options.pluginConnects ?? []) one.host = host;
  return { host, plugin, sessions };
}

const connected = async (plugin: ReturnType<typeof hosting>['plugin']): Promise<PluginPeer> => {
  const conn = plugin.connect();
  await conn.request('initialize', { clientId: 'bots', protocolVersions: ['0.9.0'] });
  return conn;
};

const outcome = (asked: Promise<unknown>): Promise<unknown> =>
  asked.then((result) => ({ result }), (error: { message: string; code?: number }) => ({ refused: error.message, code: error.code }));

/** Wait by the clock until `check` holds. */
const until = async (check: () => boolean): Promise<void> => {
  const end = Date.now() + WAIT_MS;
  while (!check()) {
    if (Date.now() > end) throw new Error('still waiting');
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
};

/** What the newest session's host tool `name` answers, as its model would call it. */
const tool = async (name: string, input: unknown = {}): Promise<string> => {
  const server = builtServer('host') as { tools: { name: string; handler: (input: unknown) => Promise<{ content: { text: string }[] }> }[] } | undefined;
  const found = server?.tools.find((one) => one.name === name);
  return String((await found?.handler(input))?.content[0]?.text);
};

/** soft, signed in. */
const soft = async (host: ReturnType<typeof hosting>['host']) => {
  const client = host.accept(peer());
  await hello(client, 'soft');
  await signIn(client, 'soft');
  return client;
};

/** soft's group, with `bots:ello` reading as `reads` says, or not in it at all, kept by its first message. */
const group = async (host: ReturnType<typeof hosting>['host'], reads: boolean | 'absent') => {
  const client = await soft(host);
  const participants = reads === 'absent' ? [] : [{ id: 'bots:ello', reads }];
  await client.handle({ method: 'createSession', params: { channel: 'group:/g1', provider: 'conversation', config: { participants } } });
  const opened = await client.handle({ method: 'subscribe', params: { channel: 'group:/g1' } }) as { snapshot: { state: { defaultChat: string } } };
  const chat = opened.snapshot.state.defaultChat;
  await client.handle({ method: 'subscribe', params: { channel: chat } });
  client.handle({ method: 'dispatchAction', params: { channel: chat, action: { type: 'chat/turnStarted', turnId: 'g0', startedAt: new Date().toISOString(), message: { text: 'secret plan', origin: { kind: 'user' } } } } });
  return client;
};

/** The plugin's session for soft, speaking for `bots:ello`, with a turn of its own so its tools are called as soft. */
const backOf = async (conn: PluginPeer, channel: string) => {
  await conn.request('createSession', { channel, provider: 'claude', _meta: { [ACTS_FOR_META]: 'user:soft', [PARTICIPANT_META]: 'bots:ello' } });
  const opened = await conn.request('subscribe', { channel }) as { snapshot: { state: { defaultChat: string } } };
  await conn.request('subscribe', { channel: opened.snapshot.state.defaultChat });
  conn.notify('dispatchAction', {
    channel: opened.snapshot.state.defaultChat, clientSeq: 1,
    action: { type: 'chat/turnStarted', turnId: `${channel}-t1`, startedAt: new Date().toISOString(), message: { text: `look ${channel}`, origin: { kind: 'agent' } } },
  });
  await until(() => sdk.said.includes(`look ${channel}`));
};

it('keeps the participant a plugin\'s session speaks for, through a restart', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ahpd-participant-store-'));
  const first = hosting(fileSessions({ dir }));
  const conn = await connected(first.plugin);
  await conn.request('createSession', { channel: 'ahp-session:/back', provider: 'claude', _meta: { [ACTS_FOR_META]: 'user:soft', [PARTICIPANT_META]: 'bots:ello' } });
  expect(first.sessions.participant?.('back')).toBe('bots:ello');
  await first.host.close();

  expect(fileSessions({ dir }).participant?.('back')).toBe('bots:ello');
});

it('refuses a participant from a person\'s connection, and one of another plugin\'s kind', async () => {
  const { host, plugin } = hosting();
  const client = host.accept(peer());
  await hello(client, 'boss');
  await signIn(client, 'boss');
  expect(await outcome(client.handle({ method: 'createSession', params: { channel: 'ahp-session:/person', provider: 'claude', _meta: { [PARTICIPANT_META]: 'bots:ello' } } })))
    .toMatchObject({ refused: expect.stringMatching(/Only a plugin's own connection names the participant/) });

  const conn = await connected(plugin);
  for (const named of ['bot:ello', 'user:soft', 'bots:', 7]) {
    expect(await outcome(conn.request('createSession', { channel: `ahp-session:/other-${String(named).replace(/\W/g, '')}`, provider: 'claude', _meta: { [PARTICIPANT_META]: named } })))
      .toMatchObject({ refused: expect.stringMatching(/speaks only for its own participants/), code: -32009 });
  }
});

it('shuts a group to a session whose participant reads nothing there, whatever its owner may open', async () => {
  const { host, plugin } = hosting();
  await group(host, false);
  const conn = await connected(plugin);
  await backOf(conn, 'ahp-session:/back');

  expect(await tool('get_session_context', { session: 'group:/g1', detail: 'full' })).not.toContain('secret plan');
  expect(await tool('list_sessions', {})).not.toContain('group:/g1');
});

it('shuts a group its owner is in and its participant is not, whatever its owner may read', async () => {
  const { host, plugin } = hosting();
  // Soft's own group, which names no bot: Soft reads it, and a Back speaking for Ello does not.
  await group(host, 'absent');
  const conn = await connected(plugin);
  await backOf(conn, 'ahp-session:/back');

  expect(await tool('get_session_context', { session: 'group:/g1', detail: 'full' })).not.toContain('secret plan');
  expect(await tool('list_sessions', {})).not.toContain('group:/g1');
  // The same group, read by a session of Soft's that speaks for nobody.
  await conn.request('createSession', { channel: 'ahp-session:/plain', provider: 'claude', _meta: { [ACTS_FOR_META]: 'user:soft' } });
  const opened = await conn.request('subscribe', { channel: 'ahp-session:/plain' }) as { snapshot: { state: { defaultChat: string } } };
  await conn.request('subscribe', { channel: opened.snapshot.state.defaultChat });
  conn.notify('dispatchAction', {
    channel: opened.snapshot.state.defaultChat, clientSeq: 1,
    action: { type: 'chat/turnStarted', turnId: 'plain-t1', startedAt: new Date().toISOString(), message: { text: 'look plain', origin: { kind: 'agent' } } },
  });
  await until(() => sdk.said.includes('look plain'));
  expect(await tool('get_session_context', { session: 'group:/g1', detail: 'full' })).toContain('secret plan');
});

it('opens the group to the same session where its participant reads', async () => {
  const { host, plugin } = hosting();
  await group(host, true);
  const conn = await connected(plugin);
  await backOf(conn, 'ahp-session:/back');

  expect(await tool('list_sessions', {})).toContain('group:/g1');
  expect(await tool('get_session_context', { session: 'group:/g1', detail: 'full' })).toContain('secret plan');
});

it('keeps the participant on a session this one makes, so that one is shut out too', async () => {
  const { host, plugin, sessions } = hosting();
  await group(host, false);
  const conn = await connected(plugin);
  await backOf(conn, 'ahp-session:/parent');

  const said = await tool('create_session', { relationship: 'independent', workspace: WORK, title: 'Child', prompt: 'go', worktree: false });
  const child = /ahp-session:\/([0-9a-f-]+)|claude\/([0-9a-f-]+)/.exec(said);
  const id = child?.[1] ?? child?.[2];
  expect(id).toBeDefined();
  expect(sessions.participant?.(id!)).toBe('bots:ello');
  // The child's own tools, called as its model would.
  await until(() => sdk.said.includes('go'));
  expect(await tool('get_session_context', { session: 'group:/g1', detail: 'full' })).not.toContain('secret plan');
});
