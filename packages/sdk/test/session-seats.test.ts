import { loggerOf } from '../src/log.js';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, expect, it, vi } from 'vitest';
import { WAIT_MS } from '../../../tools/wait.ts';
import { foldHostOptions, pluginHost } from '../src/plugins/plugins.js';
import { memorySessions } from '../src/sessions/sessions.js';
import { memoryConversations } from '../src/conversations/memory.js';
import { ACTS_FOR_META } from '../src/sessions/actsfor.js';
import { PARTICIPANT_META } from '../src/conversations/participants.js';
import { sdkVersion } from '../src/version.js';
import { builtServer, claude, createHost, hostTools, machine, resetSdk, sdk } from './support/host.js';
import { can, directory } from './users-gate-helpers.js';
import type { LoaderContext, PluginPeer } from '../src/types/plugin.js';
import type { SessionStore } from '../src/types/sessions.js';
import type { Grant, Users } from '../src/types/users.js';
import { WORK } from './support/work.js';

vi.mock('@anthropic-ai/claude-agent-sdk', async () => (await import('./support/claude-sdk.js')).fake);

beforeEach(resetSdk);

/*
 * Seats of one owner, kept apart in the session tools.
 *
 * Two sessions that act for one owner are that owner to every other check.
 * A session that speaks for a participant opens only the sessions that speak
 * for the same one, and what its plugin set with `seatReaches`: `owner` for
 * its owner's own sessions, and other participants of the same owner. One
 * way. A session that speaks for nobody, such as the owner's own, sees them all.
 */

const DIR = mkdtempSync(join(tmpdir(), 'ahpd-seats-'));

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
/** Every line the host logged, in order. */
const logged: string[] = [];
beforeEach(() => { logged.length = 0; });

function hosting(sessions: SessionStore = memorySessions()) {
  const { host: plugin, contribution } = pluginHost('bots', context(), { grants: ['session:*', 'chat:*'] });
  const { options } = foldHostOptions({
    path: WORK, agents: [claude({ paths: [WORK] })], ...machine(), tools: hostTools(), sessions, users: users(), conversations: memoryConversations(),
    onEvent: (message) => { logged.push(message); },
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

/** The plugin's session for `owner`, soft by default, speaking for `participant` (none where `null`), with a turn of its own so its tools are called as soft. */
const backOf = async (conn: PluginPeer, channel: string, participant: string | null = 'bots:ello', owner = 'user:soft') => {
  const speaks = participant === null ? {} : { [PARTICIPANT_META]: participant };
  await conn.request('createSession', { channel, provider: 'claude', _meta: { [ACTS_FOR_META]: owner, ...speaks } });
  const opened = await conn.request('subscribe', { channel }) as { snapshot: { state: { defaultChat: string } } };
  await conn.request('subscribe', { channel: opened.snapshot.state.defaultChat });
  conn.notify('dispatchAction', {
    channel: opened.snapshot.state.defaultChat, clientSeq: 1,
    action: { type: 'chat/turnStarted', turnId: `${channel}-t1`, startedAt: new Date().toISOString(), message: { text: `look ${channel}`, origin: { kind: 'agent' } } },
  });
  await until(() => sdk.said.includes(`look ${channel}`));
};


it('hides one seat from another seat of the same owner, and refuses a read and a message into it', async () => {
  const { plugin } = hosting();
  const conn = await connected(plugin);
  await backOf(conn, 'ahp-session:/ello', 'bots:ello');
  await backOf(conn, 'ahp-session:/ollo', 'bots:ollo');

  expect(await tool('list_sessions', {})).not.toContain('ahp-session:/ello');
  expect(await tool('get_session_context', { session: 'ahp-session:/ello', detail: 'full' })).not.toContain('look ahp-session:/ello');
  expect(await tool('send_message', { session: 'ahp-session:/ello', message: 'hello' })).toMatch(/session:others/);
  expect(sdk.said).not.toContain('hello');
});

it('keeps a seat out of its owner\'s own sessions, whatever the owner may open', async () => {
  const { plugin } = hosting();
  const conn = await connected(plugin);
  await backOf(conn, 'ahp-session:/plain', null);
  await backOf(conn, 'ahp-session:/ollo', 'bots:ollo');

  expect(await tool('list_sessions', {})).not.toContain('ahp-session:/plain');
  expect(await tool('get_session_context', { session: 'ahp-session:/plain', detail: 'full' })).not.toContain('look ahp-session:/plain');
});

it('lets the owner\'s own session see every seat', async () => {
  const { plugin } = hosting();
  const conn = await connected(plugin);
  await backOf(conn, 'ahp-session:/ello', 'bots:ello');
  await backOf(conn, 'ahp-session:/plain', null);

  expect(await tool('list_sessions', {})).toContain('ahp-session:/ello');
  expect(await tool('get_session_context', { session: 'ahp-session:/ello', detail: 'full' })).toContain('look ahp-session:/ello');
});

it('lets a seat read the session it started, which speaks for it too', async () => {
  const { plugin } = hosting();
  const conn = await connected(plugin);
  await backOf(conn, 'ahp-session:/ollo', 'bots:ollo');

  const said = await tool('create_session', { relationship: 'independent', workspace: WORK, title: 'Child', prompt: 'child work', worktree: false });
  const child = /claude\/([0-9a-f-]+)/.exec(said)?.[1];
  expect(child, said).toBeDefined();
  await until(() => sdk.said.includes('child work'));
  // The child's tools answer now: it reads its parent, which speaks for the same seat.
  expect(await tool('get_session_context', { session: 'ahp-session:/ollo', detail: 'full' })).toContain('look ahp-session:/ollo');
});

it('opens the owner\'s own sessions to a seat that reaches owner, and no other seat', async () => {
  const { plugin } = hosting();
  const conn = await connected(plugin);
  await plugin.seatReaches('bots:ollo', ['owner']);
  await backOf(conn, 'ahp-session:/ello', 'bots:ello');
  await backOf(conn, 'ahp-session:/plain', null);
  await backOf(conn, 'ahp-session:/ollo', 'bots:ollo');

  const listed = await tool('list_sessions', {});
  expect(listed).toContain('ahp-session:/plain');
  expect(listed).not.toContain('ahp-session:/ello');
  expect(await tool('get_session_context', { session: 'ahp-session:/plain', detail: 'full' })).toContain('look ahp-session:/plain');
});

it('opens a seat it names, one way', async () => {
  const { plugin } = hosting();
  const conn = await connected(plugin);
  await plugin.seatReaches('bots:ollo', ['bots:ello']);
  await backOf(conn, 'ahp-session:/ello', 'bots:ello');
  await backOf(conn, 'ahp-session:/ollo', 'bots:ollo');
  expect(await tool('get_session_context', { session: 'ahp-session:/ello', detail: 'full' })).toContain('look ahp-session:/ello');

  // A later session of Ello's asks about Ollo: Ello names nothing, so it is shut.
  await backOf(conn, 'ahp-session:/ello-2', 'bots:ello');
  expect(await tool('list_sessions', {})).not.toContain('ahp-session:/ollo');
});

it('keeps a seat of another owner shut, though the seat names it', async () => {
  const { plugin } = hosting();
  const conn = await connected(plugin);
  await plugin.seatReaches('bots:ollo', ['bots:ello']);
  // boss holds every grant, session:others among them, so only the seat check keeps soft's Ello out.
  await backOf(conn, 'ahp-session:/ello', 'bots:ello', 'user:soft');
  await backOf(conn, 'ahp-session:/ollo', 'bots:ollo', 'user:boss');

  expect(await tool('list_sessions', {})).not.toContain('ahp-session:/ello');
});

it('opens to owner only the owner\'s own sessions, whatever else the owner may open', async () => {
  const { plugin } = hosting();
  const conn = await connected(plugin);
  // boss holds every grant, session:others among them.
  await plugin.seatReaches('bots:ollo', ['owner']);
  await backOf(conn, 'ahp-session:/softs', null, 'user:soft');
  await backOf(conn, 'ahp-session:/ollo', 'bots:ollo', 'user:boss');

  expect(await tool('list_sessions', {})).not.toContain('ahp-session:/softs');
});

it('shuts again what a seat no longer reaches', async () => {
  const { plugin } = hosting();
  const conn = await connected(plugin);
  await plugin.seatReaches('bots:ollo', ['owner']);
  await backOf(conn, 'ahp-session:/plain', null);
  await backOf(conn, 'ahp-session:/ollo', 'bots:ollo');
  expect(await tool('list_sessions', {})).toContain('ahp-session:/plain');

  await plugin.seatReaches('bots:ollo', []);
  expect(await tool('list_sessions', {})).not.toContain('ahp-session:/plain');
});

it('refuses a seat or a reach of another plugin\'s kind', async () => {
  const { plugin } = hosting();
  await expect(plugin.seatReaches('bot:ello', ['owner'])).rejects.toThrow(/not of bots's own kind/);
  await expect(plugin.seatReaches('bots:ello', ['bot:ollo'])).rejects.toThrow(/may reach owner or a participant of bots's own kind/);
  await expect(plugin.seatReaches('bots:ello', ['user:soft'])).rejects.toThrow(/may reach owner/);
});

it('writes one access deny line for a session a tool names and is refused, and none for a listing', async () => {
  const { plugin } = hosting();
  const conn = await connected(plugin);
  await backOf(conn, 'ahp-session:/ello', 'bots:ello');
  await backOf(conn, 'ahp-session:/ollo', 'bots:ollo');
  const before = logged.filter((line) => line.startsWith('access deny')).length;

  await tool('list_sessions', {});
  expect(logged.filter((line) => line.startsWith('access deny'))).toHaveLength(before);

  await tool('get_session_context', { session: 'ahp-session:/ello', detail: 'full' });
  const denied = logged.filter((line) => line.startsWith('access deny')).slice(before);
  expect(denied).toHaveLength(1);
  expect(denied[0]).toContain('actor=soft');
  expect(denied[0]).toContain('action=session:others');
  expect(denied[0]).toContain('tool=get_session_context');
  expect(denied[0]).toContain('session=ahp-session:/ello');
  expect(denied[0]).toContain('seat=bots:ollo');
  expect(denied[0]).toContain('reason=outside-reaches');
});
