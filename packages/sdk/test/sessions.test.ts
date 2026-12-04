/*
 * What a host keeps about a session, and whether it survives a restart.
 *
 * The bits every client shares - `IsRead`, `IsArchived` - and the settings a
 * session runs under. Held in memory this host forgot them, and a restart
 * returned every archived session to the catalogue and marked every read one
 * unread, for everybody, with nothing said about it. So the tests that matter
 * here are the ones that build a host, stop it, and build another on the same
 * file.
 */

import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { dirname, join, sep } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { uriOf } from '../src/resources/fileuri.js';
import { createHost as openHost } from '../src/host.js';
import { chatUriFor } from '../src/host/channels.js';
import { PAGE } from '../src/sessions/paging.js';
import { fileSessions as openFileSessions, memorySessions } from '../src/sessions/sessions.js';
import { echo } from '../../../examples/echo/agent.js';
import type { Peer } from '../src/types/rpc.js';
import type { Bag } from '../src/types/common.js';
import type { SessionCreation, SessionStore } from '../src/types/sessions.js';
import type { Principal, Users } from '../src/types/users.js';
import type { Agent, Listed } from '../src/types/agent.js';
import type { MessageAttachment, MessageFrom } from '../src/types/session.js';
import { startedNow } from './support/started.js';
import { clearFolder } from '../../../tools/holders.ts';

const ROOT = 'ahp-root://';
const SESSION = 'ahp-session:/one';
/** `Status.IsArchived`, which is what a client sets when it puts a row away. */
const ARCHIVED = 64;
const READ = 32;
/** The name the daemon would pass from the machine's hostname. */
const HOST = 'builder';

let root: string;
const stores = new Set<SessionStore>();
const hosts = new Set<ReturnType<typeof openHost>>();
const fileSessions: typeof openFileSessions = (options) => {
  const store = openFileSessions(options);
  stores.add(store);
  return store;
};
const createHost: typeof openHost = (options) => {
  const host = openHost(options);
  hosts.add(host);
  return host;
};
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'ahpd-store-')); });
afterEach(async () => {
  await Promise.all([...hosts].map((host) => host.close()));
  hosts.clear();
  for (const store of stores) store.close?.();
  stores.clear();
  clearFolder(root);
});

it('keeps a working directory inside its root relative, so a moved root still finds it (#40732)', async () => {
  const home = join(root, 'host');
  const dir = join(home, 'ahpd', 'sessions');
  const first = fileSessions({ dir, root: home });
  // A row with only a folder is not remembered, so each has an owner too.
  for (const id of ['inside', 'outside']) first.setOwner(id, 'user:ana');
  first.setWorkingDirectory?.('inside', join(home, 'work', 'one'));
  first.setWorkingDirectory?.('outside', join(root, 'repo'));
  await first.commit('inside');
  await first.commit('outside');
  first.close?.();
  stores.delete(first);
  const row = (folder: string, id: string) => JSON.parse(readFileSync(join(folder, `${id}.json`), 'utf8')) as { workingDirectory?: string };
  expect(row(dir, 'inside').workingDirectory).toBe(`.${sep}${join('work', 'one')}`);
  expect(row(dir, 'outside').workingDirectory).toBe(join(root, 'repo'));

  const moved = join(root, 'moved');
  renameSync(home, moved);
  const second = fileSessions({ dir: join(moved, 'ahpd', 'sessions'), root: moved });
  expect(second.workingDirectory?.('inside')).toBe(join(moved, 'work', 'one'));
  expect(second.workingDirectory?.('outside')).toBe(join(root, 'repo'));
});

it('writes a row that kept its root\'s absolute path again relative (#40732)', async () => {
  const home = join(root, 'host');
  const dir = join(home, 'ahpd', 'sessions');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'old.json'), JSON.stringify({ version: 1, id: 'old', owner: 'user:ana', workingDirectory: join(home, 'work', 'old') }));
  writeFileSync(join(dir, 'dots.json'), JSON.stringify({ version: 1, id: 'dots', owner: 'user:ana', workingDirectory: join(home, '..x') }));
  writeFileSync(join(dir, 'above.json'), JSON.stringify({ version: 1, id: 'above', owner: 'user:ana', workingDirectory: join(root, 'repo') }));
  const said: string[] = [];
  const store = fileSessions({ dir, root: home, onProblem: (line) => said.push(line) });
  expect(store.workingDirectory?.('old')).toBe(join(home, 'work', 'old'));
  expect(said).toEqual([`sessions: 2 working directories rewritten relative to ${home}`]);
  await new Promise((done) => { setTimeout(done, 20); });
  expect(JSON.parse(readFileSync(join(dir, 'old.json'), 'utf8')).workingDirectory).toBe(`.${sep}${join('work', 'old')}`);
  // A folder inside the root whose name starts with two dots is inside it.
  expect(JSON.parse(readFileSync(join(dir, 'dots.json'), 'utf8')).workingDirectory).toBe(`.${sep}..x`);
  expect(JSON.parse(readFileSync(join(dir, 'above.json'), 'utf8')).workingDirectory).toBe(join(root, 'repo'));
});

it('holds the file-store writer across OS processes until close', async () => {
  const dir = join(root, 'exclusive');
  const first = fileSessions({ dir });
  first.setOwner('owned', 'user:ana');
  await first.commit('owned');
  const code = `import {fileSessions} from ${JSON.stringify(new URL('../src/sessions/sessions.ts', import.meta.url).href)};
    try { const s=fileSessions({dir:${JSON.stringify(dir)}}); console.log(s.owner('owned')); s.close(); }
    catch(e) { console.error(e.message); process.exitCode=73; }`;
  const run = () => spawnSync(process.execPath, ['--conditions=development', '--import', new URL('../../../scripts/dev.mjs', import.meta.url).href, '--input-type=module', '-e', code], { encoding: 'utf8', timeout: 60000 });
  try {
    const competing = run();
    expect(competing.status).toBe(73);
    expect(competing.stderr).toContain('already has a writer');
  } finally { first.close?.(); }
  const successor = run();
  expect(successor.stderr).toBe('');
  expect(successor.status).toBe(0);
  expect(successor.stdout.trim()).toBe('user:ana');
});

it('rejects a closed file-store setter before changing its retained row', () => {
  const first = fileSessions({ dir: join(root, 'closed-writer') });
  first.setOwner('owned', 'user:ana');
  first.close?.();
  expect(() => first.setOwner('owned', 'user:bob')).toThrow(/closed/);
  expect(first.owner('owned')).toBe('user:ana');
});

it('retains the ordered profile handoff queue and uncertain delivery across a file-store restart', async () => {
  const dir = join(root, 'profile-handoff');
  const checkpoint = {
    id: 'handoff-one',
    provider: 'codex',
    chats: [{
      uri: 'ahp-chat:/one',
      nativeId: 'native-one',
      pending: [
        { id: 'first', sender: 'user:ana' as const, message: { text: 'first' }, admittedTurnId: 'uncertain-turn' },
        { id: 'second', sender: 'user:bob' as const, message: { text: 'second' } },
      ],
    }],
  };
  const first = fileSessions({ dir });
  first.setProfileHandoff!('one', checkpoint);
  await first.commit('one');
  first.close?.();

  const successor = fileSessions({ dir });
  expect(successor.profileHandoff!('one')).toEqual(checkpoint);
  successor.setProfileHandoff!('one', undefined);
  await successor.commit('one');
  successor.close?.();
  expect(fileSessions({ dir }).profileHandoff!('one')).toBeUndefined();
});

it('reopens the same joined session, isolates hubs, and retires only the disposed scope', async () => {
  const dir = join(root, 'joined');
  const joined = { hostId: 'hub-a', innerId: 'same' };
  const first = fileSessions({ dir, joined });
  const sibling = fileSessions({ dir, joined: { hostId: 'hub-a', innerId: 'sibling' } });
  const otherHub = fileSessions({ dir, joined: { hostId: 'hub-b', innerId: 'same' } });
  first.setConfig('same', { model: 'retained' });
  await first.commit('same');
  sibling.setConfig('sibling', { model: 'sibling' });
  otherHub.setConfig('same', { model: 'separate' });

  const attachments = first.attachmentsDir?.('same');
  if (attachments === undefined) throw new Error('The joined session has no attachment directory');
  mkdirSync(attachments, { recursive: true });
  writeFileSync(join(attachments, 'image'), 'retained attachment');
  const directory = dirname(dirname(attachments));
  expect(JSON.parse(readFileSync(join(directory, 'identity'), 'utf8'))).toEqual(joined);
  first.close?.();

  const reopened = fileSessions({ dir, joined });
  expect(reopened.config('same')).toEqual({ model: 'retained' });
  expect(reopened.attachmentsDir?.('same')).toBe(attachments);
  expect(readFileSync(join(attachments, 'image'), 'utf8')).toBe('retained attachment');
  reopened.forget('same');
  reopened.close?.();

  expect(existsSync(directory)).toBe(false);
  expect(sibling.config('sibling')).toEqual({ model: 'sibling' });
  expect(otherHub.config('same')).toEqual({ model: 'separate' });
});

it('disposes the joined scope from its durable record when the backend cannot list it', async () => {
  const dir = join(root, 'unlisted-joined');
  const joined = { hostId: 'hub', innerId: 'one' };
  const { list: _list, find: _find, ...agent } = echo({ path: root, pace: 0 });
  const initial = fileSessions({ dir, joined });
  initial.setProvider('one', agent.provider);
  initial.setUri?.('one', SESSION);
  initial.setWorkingDirectory?.('one', root);
  initial.setProvider('backend-copy', agent.provider);
  const attachments = initial.attachmentsDir?.('one');
  if (attachments === undefined) throw new Error('The joined session has no attachment directory');
  mkdirSync(attachments, { recursive: true });
  writeFileSync(join(attachments, 'saved'), 'recorded attachment');
  initial.close?.();

  const host = createHost({ path: root, agents: [agent], sessions: fileSessions({ dir, joined }) });
  const client = host.accept(peer());
  await client.handle({ method: 'initialize', params: { clientId: 'delete', protocolVersions: ['0.9.0'] } });
  await expect(client.handle({ method: 'disposeSession', params: { channel: 'ahp-session:/backend-copy' } })).rejects.toThrow(/No agent/);
  await client.handle({ method: 'disposeSession', params: { channel: SESSION } });
  await host.close();
  expect(existsSync(dirname(dirname(attachments)))).toBe(false);
});

it('refuses a joined session still in the legacy shared store without changing that store', async () => {
  const dir = join(root, 'legacy');
  const legacy = fileSessions({ dir });
  legacy.setConfig('saved', { model: 'old' });
  await legacy.commit('saved');
  legacy.close?.();
  const original = readFileSync(join(dir, 'saved.json'), 'utf8');
  const joined = { hostId: 'hub', innerId: 'saved' };
  expect(() => fileSessions({ dir, joined })).toThrow(`session saved is in the legacy shared store ${dir}; not migrated`);
  expect(readFileSync(join(dir, 'saved.json'), 'utf8')).toBe(original);
  expect(readdirSync(join(dir, 'nested')).every((entry) => entry.endsWith('.lock'))).toBe(true);
});

/**
 * What one session's own file holds, or nothing when it has no file.
 *
 * One file per session is the store's whole shape, so what a case asserts is
 * the file itself - its name included, since the name is what the id had to be
 * made safe for.
 */
const row = (dir: string, id: string): Record<string, unknown> | undefined => {
  try { return JSON.parse(readFileSync(join(dir, `${encodeURIComponent(id)}.json`), 'utf8')); }
  catch { return undefined; }
};

const peer = (): Peer & { notes: { method: string; params: unknown }[] } => {
  const notes: { method: string; params: unknown }[] = [];
  return {
    notes,
    send: () => {},
    // A notification is a frame as it goes, which is what a client reads.
    notify: (method, params) => { notes.push({ method, params }); },
    request: async () => ({}),
    answered: () => {},
    close: () => {},
  };
};

const RECORD = {
  resource: 'ahpd://users',
  resource_name: 'ahpd users',
  authorization_servers: ['https://example.test/users'],
  required: false,
};

/**
 * One person, with a team to charge to: enough for a session to have somebody
 * to belong to, and for a turn of hers to be sent rather than refused.
 */
const ana: Principal = {
  id: 'ana', roles: [], can: () => true, memberships: ['backend'], teams: [{ id: 'backend' }],
};

const people = (): Users => ({
  resource: RECORD,
  verify: async (token) => (token === 'ana' ? ana : undefined),
  list: async () => [],
  grantsOfRoles: async () => [],
  grantsOfPerson: async () => undefined,
  add: async () => {},
  roles: async () => [],
  addRole: async () => {},
  removeRole: async () => false,
  teams: async () => [{ id: 'backend' }],
  projects: async () => [],
  addTeam: async () => {},
  addProject: async () => {},
  removeTeam: async () => false,
  removeProject: async () => false,
  remove: async () => false,
  mint: async () => 'nonsense',
});

/** A host on this store, with one echo session open, as whoever was asked for. */
async function running(
  store: SessionStore,
  who?: { principal?: Principal; root?: boolean },
  agent: Agent = echo({ path: root, pace: 0 }),
) {
  const host = createHost({
    path: root,
    agents: [agent],
    sessions: store,
    ...(who === undefined ? {} : { users: people(), hostName: HOST }),
  });
  const p = peer();
  const client = host.accept(p, who?.principal, who?.root === true);
  await client.handle({
    method: 'initialize',
    params: { clientId: 'probe', protocolVersions: ['0.9.0'], initialSubscriptions: [ROOT] },
  });
  await client.handle({ method: 'createSession', params: { channel: SESSION, provider: 'echo' } });
  await client.handle({ method: 'subscribe', params: { channel: SESSION } });
  return { host, client, peer: p };
}

/** The chat the session opened, which the host names and a client may not. */
async function chatOf(
  client: Awaited<ReturnType<typeof running>>['client'],
): Promise<string> {
  const answer = await client.handle({ method: 'subscribe', params: { channel: SESSION } }) as {
    snapshot: { state: { defaultChat?: string } };
  };
  return answer.snapshot.state.defaultChat as string;
}

/** One turn said into a chat, under the id the test calls it. */
const ask = (
  client: Awaited<ReturnType<typeof running>>['client'],
  chat: string,
  turnId: string,
): Promise<unknown> => client.handle({
  method: 'dispatchAction',
  params: { channel: chat, action: { type: 'chat/turnStarted', turnId, startedAt: new Date().toISOString(), message: { text: 'hello there', origin: { kind: 'user' } } } },
});

/** The turns of a chat as a fresh subscribe answer carries them. */
async function turnsOn(
  client: Awaited<ReturnType<typeof running>>['client'],
  chat: string,
): Promise<Bag[]> {
  const answer = await client.handle({ method: 'subscribe', params: { channel: chat } }) as {
    snapshot: { state: { turns?: Bag[] } };
  };
  return answer.snapshot.state.turns ?? [];
}

/** The sender a turn's message says it was sent by, or nothing. */
const senderOn = (turn: Bag | undefined): unknown =>
  ((turn?.message as Bag | undefined)?._meta as Bag | undefined)?.['ahpd.sender'];

/**
 * Echo under a backend that says its own part of the session's `_meta`.
 *
 * `say` sets that part and sends `session/metaChanged` with it alone, as a
 * backend that knows only its own keys does.
 */
const metering = (agent: Agent, handle: { say?: (meta: Bag) => void }): Agent => ({
  ...agent,
  create: (start) => {
    const session = startedNow(agent.create(start));
    let own: Bag = {};
    handle.say = (meta) => {
      own = meta;
      start.emit('session', { type: 'session/metaChanged', _meta: own });
    };
    return {
      ...session,
      sessionState: () => {
        const state = session.sessionState() as Bag;
        return { ...state, _meta: { ...(state._meta as Bag | undefined), ...own } };
      },
    };
  },
});

/**
 * Echo under a backend that writes its turns down its own way.
 *
 * The turn runs as the id the client chose and is written down as one of the
 * backend's own, which it says once through `onTurnRecorded` - the whole of
 * what a backend whose own record names turns its own way, as the Claude
 * CLI's transcript names every turn by its frame uuid, owes the host for a
 * sender to outlive the turn it was sent on.
 */
const naming = (agent: Agent): Agent => ({
  ...agent,
  create: (start) => {
    const written = new Map<string, string>();
    const session = startedNow(agent.create(start));
    const own = (turn: Bag): Bag => ({ ...turn, id: written.get(String(turn.id)) ?? turn.id });
    return {
      ...session,
      sendMessage: (turnId, text, from) => {
        void session.sendMessage(turnId, text, from);
        // Said after the turn began, because that is when the host knows who
        // sent it - and after in Claude too, where the uuid arrives with the
        // prompt's first echo rather than before the turn was ever announced.
        const id = `x${written.size + 1}`;
        written.set(turnId, id);
        start.onTurnRecorded?.(turnId, id);
      },
      allTurns: () => session.allTurns().map(own),
      chatState: () => {
        const state = session.chatState();
        return { ...state, turns: ((state.turns as Bag[] | undefined) ?? []).map(own) };
      },
    };
  },
});

/**
 * Echo under a backend that writes down what each turn was handed.
 *
 * The words of a message reach a backend as `sendMessage`'s `text` and what was
 * attached to it as an argument of its own, so the record a test reads is what
 * says the host passed the attachment on rather than writing it into the
 * prose - which is the only thing a backend that can see an image would notice.
 */
const watching = (agent: Agent, seen: (MessageAttachment[] | undefined)[]): Agent => ({
  ...agent,
  create: (start) => {
    const session = startedNow(agent.create(start));
    return {
      ...session,
      sendMessage: (turnId, text, from, attachments) => {
        seen.push(attachments);
        return session.sendMessage(turnId, text, from, attachments);
      },
    };
  },
});

/**
 * Echo under a backend that records what each message was handed about itself.
 *
 * The agent a person picked rides on the message rather than on the action, so
 * the record a test reads is what says the host passed the pick on rather than
 * picking for the person. Read at the send, with the agent handed before it: a
 * message that waited its turn carries the pick it was sent with until the
 * host sends it.
 */
const picking = (agent: Agent, seen: (MessageFrom | undefined)[]): Agent => ({
  ...agent,
  create: (start) => {
    const session = startedNow(agent.create(start));
    // The agent a send picked, handed before it, read with the send's sender.
    let picked: { uri: string } | undefined;
    return {
      ...session,
      changeAgent: (chosen) => {
        picked = chosen;
        return session.changeAgent(chosen);
      },
      sendMessage: (turnId, text, from, attachments) => {
        seen.push(picked === undefined ? from : { ...from, agent: picked });
        return session.sendMessage(turnId, text, from, attachments);
      },
    };
  },
});

const archive = (client: Awaited<ReturnType<typeof running>>['client']) => client.handle({
  method: 'dispatchAction',
  params: { channel: SESSION, action: { type: 'session/isArchivedChanged', isArchived: true } },
});

const statusOf = async (client: Awaited<ReturnType<typeof running>>['client']): Promise<number> => {
  const answer = await client.handle({ method: 'subscribe', params: { channel: SESSION } }) as {
    snapshot: { state: { status: number } };
  };
  return answer.snapshot.state.status;
};

it('hands the attachments on a client\'s message to the backend that begins the turn', async () => {
  const seen: (MessageAttachment[] | undefined)[] = [];
  const { client } = await running(memorySessions(), undefined, watching(echo({ path: root, pace: 0 }), seen));
  const chat = await chatOf(client);
  const shot = { type: 'embeddedResource', label: 'shot.png', data: 'AAAA', contentType: 'image/png' };
  await client.handle({
    method: 'dispatchAction',
    params: {
      channel: chat,
      action: { type: 'chat/turnStarted', turnId: 't1', startedAt: new Date().toISOString(), message: { origin: { kind: 'user' }, text: 'what is this?', attachments: [shot] } },
    },
  });
  await new Promise((tick) => { setTimeout(tick, 100); });
  expect(seen).toEqual([[shot]]);
});

it('hands over no attachment at all for a message that carried none', async () => {
  const seen: (MessageAttachment[] | undefined)[] = [];
  const { client } = await running(memorySessions(), undefined, watching(echo({ path: root, pace: 0 }), seen));
  const chat = await chatOf(client);
  await ask(client, chat, 't1');
  await new Promise((tick) => { setTimeout(tick, 100); });
  // Absent rather than an empty list, so a backend can tell a message that
  // carried nothing from one it was handed nothing to look at.
  expect(seen).toEqual([undefined]);
});

it('hands the agent a live message picked to the backend that begins the turn', async () => {
  const seen: (MessageFrom | undefined)[] = [];
  const { client } = await running(memorySessions(), undefined, picking(echo({ path: root, pace: 0 }), seen));
  const chat = await chatOf(client);
  await client.handle({
    method: 'dispatchAction',
    params: {
      channel: chat,
      action: {
        type: 'chat/turnStarted',
        turnId: 't1',
        startedAt: new Date().toISOString(),
        message: { text: 'what is this?', origin: { kind: 'user' }, agent: { uri: 'file:///home/ana/.claude/agents/Plan.md' } },
      },
    },
  });
  await new Promise((tick) => { setTimeout(tick, 100); });
  expect(seen).toEqual([{ origin: { kind: 'user' }, agent: { uri: 'file:///home/ana/.claude/agents/Plan.md' } }]);
});

it('hands over the origin alone for a message that picked no agent', async () => {
  const seen: (MessageFrom | undefined)[] = [];
  const { client } = await running(memorySessions(), undefined, picking(echo({ path: root, pace: 0 }), seen));
  const chat = await chatOf(client);
  await ask(client, chat, 't1');
  await new Promise((tick) => { setTimeout(tick, 100); });
  expect(seen).toEqual([{ origin: { kind: 'user' } }]);
});

it('hands the agent of a queued message to the backend before the turn runs', async () => {
  const seen: (MessageFrom | undefined)[] = [];
  const { client } = await running(memorySessions(), undefined, picking(echo({ path: root, pace: 0 }), seen));
  const chat = await chatOf(client);
  await client.handle({
    method: 'dispatchAction',
    params: {
      channel: chat,
      action: {
        type: 'chat/pendingMessageSet',
        kind: 'queued',
        id: 'q1',
        message: { text: 'and then this', origin: { kind: 'user' }, agent: { uri: 'claude-internal:/agent/Plan' } },
      },
    },
  });
  await new Promise((tick) => { setTimeout(tick, 100); });
  expect(seen).toEqual([{ origin: { kind: 'user' }, agent: { uri: 'claude-internal:/agent/Plan' } }]);
});

it('hands the agent of the first message of a session that was not running to the backend that resumes it', async () => {
  const seen: (MessageFrom | undefined)[] = [];
  const store = memorySessions();
  const agent = picking(echo({ path: root, pace: 0 }), seen);
  const first = await running(store, undefined, agent);
  const chat = await chatOf(first.client);
  await ask(first.client, chat, 't1');
  await new Promise((tick) => { setTimeout(tick, 100); });
  await first.client.handle({ method: 'disposeSession', params: { channel: SESSION } });
  await new Promise((tick) => { setTimeout(tick, 20); });
  seen.length = 0;

  // A daemon that came back, said the first thing about a row it has never
  // listed: the catalogue teaches it whose the row is and the turn starts it.
  const second = await running(store, undefined, agent);
  await second.client.handle({ method: 'listSessions', params: { channel: ROOT } });
  await second.client.handle({
    method: 'dispatchAction',
    params: {
      channel: await chatOf(second.client),
      action: {
        type: 'chat/turnStarted',
        turnId: 't2',
        startedAt: new Date().toISOString(),
        message: { text: 'again', origin: { kind: 'user' }, agent: { uri: 'claude-internal:/agent/Plan' } },
      },
    },
  });
  await new Promise((tick) => { setTimeout(tick, 100); });
  expect(seen).toEqual([{ origin: { kind: 'user' }, agent: { uri: 'claude-internal:/agent/Plan' } }]);
});

it('carries the archived bit into the status a client reads', async () => {
  const { client } = await running(memorySessions());
  expect(await statusOf(client) & ARCHIVED).toBe(0);
  await archive(client);
  expect(await statusOf(client) & ARCHIVED).toBe(ARCHIVED);
});

it('forgets it when the store is the one that forgets', async () => {
  const store = memorySessions();
  const first = await running(store);
  await archive(first.client);

  // A second host on a *fresh* memory store, which is what a restart is.
  const second = await running(memorySessions());
  expect(await statusOf(second.client) & ARCHIVED).toBe(0);
});

it('remembers it across a restart when the store writes it down', async () => {
  const dir = join(root, 'sessions');
  const first = await running(fileSessions({ dir }));
  await archive(first.client);
  // The write is coalesced onto the next tick, so this is the restart
  // happening after it rather than a test waiting for nothing.
  await new Promise((tick) => { setTimeout(tick, 5); });

  await first.host.close();
  const second = await running(fileSessions({ dir }));
  expect(await statusOf(second.client) & ARCHIVED).toBe(ARCHIVED);
});

it('commits creation admission and missing request facts in the existing session row', async () => {
  const dir = join(root, 'sessions');
  const store = fileSessions({ dir });
  const customizations = [{ type: 'plugin', id: 'rules', uri: 'file:///captured/rules', name: 'Project rules', load: { kind: 'loaded' } }] as const;
  const creation = {
    phase: 'reserved', initialPrompt: 'pending', prompt: 'Review the change',
    instructions: ['Read the project rules'], model: { id: 'echo', config: { effort: 'low' } }, customizations,
  } as const;
  const snapshot = structuredClone(creation);
  store.setOwner('owned', 'user:ana');
  store.setProvider('owned', 'echo');
  store.setConfig('owned', { safe: true });
  store.setCreation('owned', creation);
  await store.commit('owned');
  // The source template can change or disappear without changing this request.
  Object.assign(customizations[0], { name: 'Changed template' });
  expect(store.creation('owned')).toEqual(snapshot);
  expect(readdirSync(dir)).toEqual(['owned.json']);
  expect(row(dir, 'owned')).toEqual({
    version: 1, id: 'owned', owner: 'user:ana', provider: 'echo', config: { safe: true }, creation: snapshot,
  });
  store.close?.();
  const next = fileSessions({ dir });
  expect(next.creation('owned')).toEqual(snapshot);
  next.setCreation('owned', { ...snapshot, phase: 'admitted', initialPrompt: 'admitted' });
  await next.commit('owned');
  expect(row(dir, 'owned')?.creation).toEqual({ ...snapshot, phase: 'admitted', initialPrompt: 'admitted' });
});

// #35117: neither a positive empty-history fact nor its consumption may disappear on a cold read.
// Existing chat round-trips predate this field, so they cannot distinguish missing from consumed authority.
it.each([true, false])('retains explicit never-spoken provenance %s across a cold store', (neverSpoken) => {
  const dir = join(root, 'first-prompt');
  const first = fileSessions({ dir });
  const chat = { uri: 'ahp-chat:/original', backendId: 'native-unmaterialized', sessionConversation: true, neverSpoken };
  first.setChats('original', [chat]);
  first.close?.();
  first.close?.();
  const second = fileSessions({ dir });
  expect(second.chats('original')).toMatchObject([{ neverSpoken }]);
  second.close?.();
});

// The prompt barrier must retry a failed soft write even when its mutation already changed the cache.
it('keeps failed native-binding and provenance writes pending until a strict flush commits them', () => {
  const dir = join(root, 'first-prompt-failed-write');
  const problems: string[] = [];
  const store = fileSessions({ dir, onProblem: (message) => { problems.push(message); } });
  if (store.flush === undefined) throw new Error('File session store must supply a flush acknowledgment');
  const original = { uri: 'ahp-chat:/original', backendId: 'old-native', neverSpoken: true };
  store.setChats('original', [original]);
  store.flush();
  const file = join(dir, 'original.json');
  const backup = join(dir, 'before.json.backup');
  renameSync(file, backup);
  mkdirSync(file);
  store.setChats('original', [{ ...original, backendId: 'new-native', neverSpoken: false }]);
  expect(problems.some((message) => message.includes('Could not write'))).toBe(true);
  expect(() => store.flush?.()).toThrow();
  expect(JSON.parse(readFileSync(backup, 'utf8')).chats).toMatchObject([{ backendId: 'old-native', neverSpoken: true }]);
  rmSync(file, { recursive: true });
  renameSync(backup, file);
  store.flush(); // No second mutation: only the failed writer's retained dirty work can commit this.
  store.close?.();
  expect(() => store.flush?.()).toThrow(/closed session store/);
  store.close?.();
  const reopened = fileSessions({ dir });
  expect(reopened.chats('original')).toMatchObject([{ backendId: 'new-native', neverSpoken: false }]);
  reopened.close?.();
});

it.each([undefined, 'true', 1, null])('does not manufacture provenance from historical or invalid value %s', (value) => {
  const dir = join(root, 'unknown-first-prompt');
  mkdirSync(dir);
  writeFileSync(join(dir, 'original.json'), JSON.stringify({
    version: 1, id: 'original', chats: [{ uri: 'ahp-chat:/original', backendId: 'native', neverSpoken: value }],
  }));
  const store = fileSessions({ dir });
  expect(store.chats('original')[0]).not.toHaveProperty('neverSpoken');
  store.close?.();
});

it('keeps the times an archive moved a session and each of its chats to', () => {
  const dir = join(root, 'sessions');
  const store = fileSessions({ dir });
  store.setArchivedAt?.('a', undefined, '2026-12-02T10:00:00.000Z');
  store.setArchivedAt?.('a', 'ahp-chat:/a/one', '2026-12-02T10:00:01.000Z');
  store.setArchivedAt?.('a', 'ahp-chat:/a/two', '2026-12-02T10:00:02.000Z');
  store.flush?.();
  store.close?.();

  const second = fileSessions({ dir });
  expect(second.archivedAt?.('a', undefined)).toBe('2026-12-02T10:00:00.000Z');
  expect(second.archivedAt?.('a', 'ahp-chat:/a/one')).toBe('2026-12-02T10:00:01.000Z');
  expect(second.archivedAt?.('a', 'ahp-chat:/a/two')).toBe('2026-12-02T10:00:02.000Z');

  // One chat's time forgotten leaves its siblings', and the session's own, as they were.
  second.setArchivedAt?.('a', 'ahp-chat:/a/two', undefined);
  second.flush?.();
  second.close?.();
  const third = fileSessions({ dir });
  expect(third.archivedAt?.('a', 'ahp-chat:/a/two')).toBeUndefined();
  expect(third.archivedAt?.('a', 'ahp-chat:/a/one')).toBe('2026-12-02T10:00:01.000Z');
  expect(third.archivedAt?.('a', undefined)).toBe('2026-12-02T10:00:00.000Z');
});

it('keeps one file per session, and writes only the one that changed', async () => {
  const dir = join(root, 'sessions');
  const store = fileSessions({ dir });
  store.setFlags('a', READ);
  store.setFlags('b', ARCHIVED);
  await new Promise((tick) => { setTimeout(tick, 5); });
  expect(readdirSync(dir).sort()).toEqual(['a.json', 'b.json']);

  // A change to one is one write: what the daemon keeps follows the sessions
  // that exist, and rewriting every row to say one of them moved is what this
  // store stopped doing.
  const before = statSync(join(dir, 'b.json')).mtimeMs;
  await new Promise((tick) => { setTimeout(tick, 20); });
  store.setFlags('a', READ | ARCHIVED);
  await new Promise((tick) => { setTimeout(tick, 5); });
  expect(row(dir, 'a')).toEqual({ version: 1, id: 'a', flags: READ | ARCHIVED });
  expect(statSync(join(dir, 'b.json')).mtimeMs).toBe(before);
});

it('keeps a disposed mark across a reload, in one file beside the rows', async () => {
  const dir = join(root, 'sessions');
  const store = fileSessions({ dir });
  store.mark?.(['gone', 'gone-peer']);
  expect(store.marked?.('gone')).toBe(true);
  // Written at once, beside the rows rather than in one, so a crash after the
  // mark and before the row is forgotten cannot bring the row back.
  expect(JSON.parse(readFileSync(join(dir, 'unlisted.json'), 'utf8'))).toEqual({ version: 1, ids: ['gone', 'gone-peer'] });

  store.close?.();
  const second = fileSessions({ dir });
  expect(second.marked?.('gone')).toBe(true);
  expect(second.marked?.('gone-peer')).toBe(true);
  // The marks are not a session, and no listing reads them as one.
  expect(second.sessions()).not.toContain('unlisted');

  // A mark cleared is a mark gone from the file, and the file goes when the
  // last one does.
  second.unmark?.('gone');
  second.close?.();
  const third = fileSessions({ dir });
  expect(third.marked?.('gone')).toBe(false);
  expect(third.marked?.('gone-peer')).toBe(true);
  third.unmark?.('gone-peer');
  expect(existsSync(join(dir, 'unlisted.json'))).toBe(false);
});

it('reads back an id that is not a file name as it stands', async () => {
  const dir = join(root, 'sessions');
  const store = fileSessions({ dir });
  // An id is an opaque key, and these are the two a backend is most likely to
  // hand out: a fragment and a URI.
  for (const id of ['claude:/one', 'agent-host:session/two', 'a b']) store.setProvider(id, 'claude');
  await new Promise((tick) => { setTimeout(tick, 5); });
  expect(readdirSync(dir).sort()).toEqual(['a%20b.json', 'agent-host%3Asession%2Ftwo.json', 'claude%3A%2Fone.json']);

  store.close?.();
  const second = fileSessions({ dir });
  for (const id of ['claude:/one', 'agent-host:session/two', 'a b']) expect(second.provider(id)).toBe('claude');
});

it('writes nothing for a session nobody flagged', async () => {
  const dir = join(root, 'sessions');
  const store = fileSessions({ dir });
  // Read and then cleared: back where it started, so there is nothing about
  // this session worth a file a daemon carries for months.
  store.setFlags('a', READ);
  await new Promise((tick) => { setTimeout(tick, 5); });
  expect(row(dir, 'a')).toEqual({ version: 1, id: 'a', flags: READ });
  store.setFlags('a', 0);
  await new Promise((tick) => { setTimeout(tick, 5); });
  expect(row(dir, 'a')).toBeUndefined();
});

/**
 * A row the version before this plan wrote, with every field it could hold.
 *
 * The bytes are the point of the case below: a store that reads this writes it
 * back the same way, so a row is not quietly reordered by being read.
 */
const WRITTEN = `{
  "version": 1,
  "id": "a",
  "flags": 64,
  "config": {
    "voice": "shouty"
  },
  "scope": {
    "team": "backend",
    "project": "ahpd"
  },
  "owner": "user:ana",
  "senders": {
    "turn-1": "user:ana"
  },
  "provider": "claude",
  "artifacts": [
    {
      "id": "a1",
      "type": "website",
      "label": "Docs",
      "isArtifact": false,
      "link": "https://example.com"
    }
  ],
  "pullRequests": {
    "initialPullRequestUrls": [
      "https://github.com/softov/ahpd/pull/7"
    ],
    "associatedPullRequestUrls": []
  },
  "chatTitles": {
    "ahp-chat:/one": "Kqueue port"
  },
  "parent": "parent-1",
  "nested": {
    "provider": "cofold",
    "machine": "box",
    "inner": "n1",
    "title": "In the box",
    "createdAt": "2026-10-06T10:00:00.000Z",
    "modifiedAt": "2026-10-06T10:05:00.000Z",
    "workingDirectories": [
      "file:///srv/app"
    ]
  }
}
`;

it('reads a row written before this version whole, and writes it back as it was', async () => {
  const dir = join(root, 'sessions');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'a.json'), WRITTEN);

  const store = fileSessions({ dir });
  expect(store.flags('a')).toBe(ARCHIVED);
  expect(store.config('a')).toEqual({ voice: 'shouty' });
  expect(store.scope('a')).toEqual({ team: 'backend', project: 'ahpd' });
  expect(store.owner('a')).toBe('user:ana');
  expect(store.sender('a', 'turn-1')).toBe('user:ana');
  expect(store.provider('a')).toBe('claude');
  expect(store.artifacts('a')).toEqual([
    { id: 'a1', type: 'website', label: 'Docs', isArtifact: false, link: 'https://example.com' },
  ]);
  expect(store.pullRequests('a')).toEqual({
    initialPullRequestUrls: ['https://github.com/softov/ahpd/pull/7'],
    associatedPullRequestUrls: [],
  });
  expect(store.chatTitle('a', 'ahp-chat:/one')).toBe('Kqueue port');
  expect(store.parent?.('a')).toBe('parent-1');
  expect(store.nested?.('a')?.machine).toBe('box');
  // A row written before the field existed has no list, and reads as the empty
  // one rather than as a session this store has never heard of.
  expect(store.chats('a')).toEqual([]);

  // A change that leaves the row as it was is still a write of it, and what it
  // writes is the bytes it read: the field order on disk is the file's rather
  // than the order the fields happened to be set in.
  store.setFlags('a', ARCHIVED);
  await new Promise((tick) => { setTimeout(tick, 5); });
  expect(readFileSync(join(dir, 'a.json'), 'utf8')).toBe(WRITTEN);
});

it('forgets a session that was disposed, rather than keeping its bits for ever', async () => {
  const dir = join(root, 'sessions');
  const store = fileSessions({ dir });
  const { client } = await running(store);
  await archive(client);
  await client.handle({ method: 'disposeSession', params: { channel: SESSION } });
  await new Promise((tick) => { setTimeout(tick, 5); });
  expect(row(dir, 'one')).toBeUndefined();
});

it('keeps what the agent recorded, and drops the file when the last entry goes', async () => {
  const dir = join(root, 'sessions');
  const store = fileSessions({ dir });
  const one = { id: 'a1', type: 'website', label: 'Docs', isArtifact: false, link: 'https://example.com' };
  store.setArtifacts('a', [one]);
  await new Promise((tick) => { setTimeout(tick, 5); });
  expect(row(dir, 'a')).toEqual({ version: 1, id: 'a', artifacts: [one] });
  // Read back by a second store on the same folder, which is what a restart is.
  expect(row(dir, 'a')?.artifacts ?? []).toEqual([one]);
  store.setArtifacts('a', []);
  await new Promise((tick) => { setTimeout(tick, 5); });
  expect(row(dir, 'a')).toBeUndefined();
  expect(memorySessions().artifacts('a')).toBeUndefined();
});

it('keeps the settings a session was given, so a resumed one still has them', async () => {
  const store = memorySessions();
  store.setConfig('one', { voice: 'shouty' });
  expect(store.config('one')).toEqual({ voice: 'shouty' });
  store.forget('one');
  expect(store.config('one')).toBeUndefined();
});

it('keeps no row for a session whose every field was set back to nothing', () => {
  const store = memorySessions();
  // A flag read and cleared, and a sender taken back: back where it started, so
  // there is no row left for a listing to carry for months.
  store.setFlags('a', READ);
  store.setFlags('a', 0);
  store.setSender('a', 'turn-1', 'user:ana');
  store.setSender('a', 'turn-1', undefined);

  // A session nothing is left about is not one a prune sees at all, and an
  // always-true predicate is asked about every id the store holds.
  const asked: string[] = [];
  store.prune?.((id) => { asked.push(id); return true; });
  expect(asked).toEqual([]);
  expect(store.flags('a')).toBe(0);
});

it('answers a session\'s chats, in the order they were given, and none for a session it never heard of', () => {
  const store = memorySessions();
  // The empty list, not `undefined`: a session with no chats and a session this
  // store has never heard of are the same answer, as `flags` answers `0`.
  expect(store.chats('a')).toEqual([]);
  const held = [
    { uri: 'ahp-chat:/one', backendId: 'one', default: true },
    { uri: 'ahp-chat:/peer', backendId: 'peer', origin: { kind: 'sideChat', chat: 'ahp-chat:/one', turnId: 't2' } },
  ];
  store.setChats('a', held);
  expect(store.chats('a')).toEqual(held);
  // Replaced whole rather than added to, which is what a list set is.
  store.setChats('a', [held[0]!]);
  expect(store.chats('a')).toEqual([held[0]]);
  store.forget('a');
  expect(store.chats('a')).toEqual([]);
});

it('keeps the backend a chat runs on, and its config, so a restart starts it there', async () => {
  const dir = join(root, 'sessions');
  const store = fileSessions({ dir });
  // A chat of the session's own backend keeps neither: the session says which
  // backend that is and what it runs on.
  const lead = { uri: 'ahp-chat:/one', backendId: 'one', default: true };
  const peer = {
    uri: 'ahp-chat:/peer',
    backendId: 'peer',
    provider: 'b',
    config: { model: 'b-large', computer: 'store:code' },
  };
  store.setChats('a', [lead, peer]);
  await new Promise((tick) => { setTimeout(tick, 5); });
  // Read back by a second store on the same folder, which is what a restart is.
  expect(row(dir, 'a')?.chats ?? []).toEqual([lead, peer]);

  /*
   * A row this version did not write reads as it always did - the session's
   * backend, and the session's config - and a value of the wrong shape is the
   * absence of one rather than a reason to refuse the row.
   */
  writeFileSync(join(dir, 'b.json'), JSON.stringify({
    version: 1,
    id: 'b',
    chats: [
      { uri: 'ahp-chat:/old', backendId: 'old' },
      { uri: 'ahp-chat:/odd', backendId: 'odd', provider: 7, config: 'loud' },
    ],
  }));
  store.close?.();
  const loaded = fileSessions({ dir }).chats('b');
  expect(loaded.map((one) => one.uri)).toEqual(['ahp-chat:/old', 'ahp-chat:/odd']);
  expect(loaded[0]).toEqual({ uri: 'ahp-chat:/old', backendId: 'old' });
  expect(loaded[1]).toEqual({ uri: 'ahp-chat:/odd', backendId: 'odd' });
});

it('keeps original, peer and unknown conversation provenance across a synchronous file-store restart', () => {
  // 32996: provenance must survive before create is accepted; backend/default fields cannot recover it.
  // Existing store cases contain no true/false/absent provenance and miss a parser dropping that fact.
  const dir = join(root, 'sessions');
  const held = [
    { uri: 'ahp-chat:/original', backendId: 'replaced-id', sessionConversation: true },
    { uri: 'ahp-chat:/peer', backendId: 'peer', default: true, sessionConversation: false },
    { uri: 'ahp-chat:/legacy', backendId: 'legacy' },
  ];
  const first = fileSessions({ dir });
  first.setChats('a', held);
  first.close?.();
  first.close?.();
  const restarted = fileSessions({ dir });
  expect(restarted.chats('a')).toEqual(held);
  restarted.setChats('a', restarted.chats('a').map((chat) => ({ ...chat, closed: true })));
  restarted.close?.();
  expect(row(dir, 'a')?.chats ?? []).toEqual(held.map((chat) => ({ ...chat, closed: true })));
  // A conversation occurrence in another session cannot inherit original ownership.
  restarted.close?.();
  const moving = fileSessions({ dir });
  moving.moveChat('a', 'b', held[0]!.uri, []);
  moving.close?.();
  expect(row(dir, 'b')?.chats ?? []).toEqual([{ ...held[0], closed: true, sessionConversation: false }]);
});

it('forgets a session entirely, whatever was set on it', () => {
  const store = memorySessions();
  store.setFlags('a', ARCHIVED);
  store.setConfig('a', { voice: 'shouty' });
  store.setScope('a', { team: 'backend', project: 'ahpd' });
  store.setOwner('a', 'user:ana');
  store.setSender('a', 'turn-1', 'user:ana');
  store.setProvider('a', 'claude');
  store.setChats('a', [{ uri: 'ahp-chat:/one', backendId: 'one', default: true }]);

  store.forget('a');

  expect(store.flags('a')).toBe(0);
  expect(store.config('a')).toBeUndefined();
  expect(store.scope('a')).toBeUndefined();
  expect(store.owner('a')).toBeUndefined();
  expect(store.sender('a', 'turn-1')).toBeUndefined();
  expect(store.provider('a')).toBeUndefined();
  expect(store.chats('a')).toEqual([]);
});

it('keeps the scope a session is charged to across a restart, and forgets it with the session', async () => {
  const dir = join(root, 'sessions');
  const store = fileSessions({ dir });
  store.setScope('a', { team: 'backend', project: 'ahpd' });
  store.setScope('b', { team: 'frontend' });
  await new Promise((tick) => { setTimeout(tick, 5); });
  expect(row(dir, 'a')).toEqual({ version: 1, id: 'a', scope: { team: 'backend', project: 'ahpd' } });
  expect(row(dir, 'b')).toEqual({ version: 1, id: 'b', scope: { team: 'frontend' } });
  // Read back by a second store on the same folder, which is what a restart is.
  store.close?.();
  const second = fileSessions({ dir });
  expect(second.scope('a')).toEqual({ team: 'backend', project: 'ahpd' });
  expect(second.scope('b')).toEqual({ team: 'frontend' });
  expect(second.scope('nobody')).toBeUndefined();
  // Charged to nothing on purpose is kept as `null`, apart from never decided.
  second.setScope('c', null);
  await new Promise((tick) => { setTimeout(tick, 5); });
  expect(row(dir, 'c')?.scope).toBeNull();
  second.setScope('a', undefined);
  await new Promise((tick) => { setTimeout(tick, 5); });
  expect(row(dir, 'a')?.scope).toBeUndefined();
  second.forget('b');
  second.forget('c');
  await new Promise((tick) => { setTimeout(tick, 5); });
  expect(row(dir, 'b')).toBeUndefined();
  expect(row(dir, 'c')).toBeUndefined();
});

it('keeps a session\'s pull request baseline across a restart, empty included, and forgets it with the session', async () => {
  const dir = join(root, 'sessions');
  const store = fileSessions({ dir });
  const inherited = { initialPullRequestUrls: ['https://github.com/softov/ahpd/pull/7'], associatedPullRequestUrls: [] };
  // An all-empty baseline is a captured answer - the branch had none - and is
  // not the same as a session nobody asked about.
  const none = { initialPullRequestUrls: [], associatedPullRequestUrls: ['https://github.com/softov/ahpd/pull/9'] };
  store.setPullRequests('a', inherited);
  store.setPullRequests('b', none);
  store.setPullRequests('c', { initialPullRequestUrls: [], associatedPullRequestUrls: [] });
  await new Promise((tick) => { setTimeout(tick, 5); });
  expect(row(dir, 'a')).toEqual({ version: 1, id: 'a', pullRequests: inherited });
  expect(row(dir, 'b')).toEqual({ version: 1, id: 'b', pullRequests: none });
  expect(row(dir, 'c')).toEqual({
    version: 1, id: 'c', pullRequests: { initialPullRequestUrls: [], associatedPullRequestUrls: [] },
  });
  // Read back by a second store on the same folder, which is what a restart is.
  store.close?.();
  const second = fileSessions({ dir });
  expect(second.pullRequests('a')).toEqual(inherited);
  expect(second.pullRequests('b')).toEqual(none);
  expect(second.pullRequests('c')).toEqual({ initialPullRequestUrls: [], associatedPullRequestUrls: [] });
  expect(second.pullRequests('nobody')).toBeUndefined();
  second.forget('a');
  await new Promise((tick) => { setTimeout(tick, 5); });
  second.close?.();
  const after = fileSessions({ dir });
  expect(after.pullRequests('a')).toBeUndefined();
  expect(after.pullRequests('b')).toEqual(none);
});

it('keeps a session\'s chats across a restart, in order, and forgets them with the session', async () => {
  const dir = join(root, 'sessions');
  const store = fileSessions({ dir });
  const first = { uri: 'ahp-chat:/one', backendId: 'one', default: true, title: 'Kqueue port' };
  const second_ = {
    uri: 'ahp-chat:/peer',
    backendId: 'peer',
    origin: { kind: 'fork', chat: 'ahp-chat:/one', turnId: 't2' },
  };
  store.setChats('a', [first, second_]);
  await new Promise((tick) => { setTimeout(tick, 5); });
  expect(row(dir, 'a')).toEqual({ version: 1, id: 'a', chats: [first, second_] });
  // Read back by a second store on the same folder, which is what a restart is,
  // and in the order they were opened rather than the order a map would give.
  store.close?.();
  const second = fileSessions({ dir });
  expect(second.chats('a')).toEqual([first, second_]);
  expect(second.chats('nobody')).toEqual([]);
  second.forget('a');
  await new Promise((tick) => { setTimeout(tick, 5); });
  expect(row(dir, 'a')?.chats ?? []).toEqual([]);
});

it('moves a chat to another session in the store, with its title and the senders of its turns', async () => {
  const dir = join(root, 'sessions');
  const store = fileSessions({ dir });
  const lead = { uri: 'ahp-chat:/one', backendId: 'one', default: true };
  const peer = { uri: 'ahp-chat:/peer', backendId: 'peer', sessionConversation: false };
  const tail = { uri: 'ahp-chat:/tail', backendId: 'tail', default: true };
  store.setChats('a', [lead, peer]);
  store.setChats('b', [tail]);
  store.setChatTitle('a', 'ahp-chat:/peer', 'Kqueue port');
  /*
   * A sender is kept per session and per turn, and every chat of a session
   * writes into the same map - so a move names the turns the chat owns and
   * takes those alone. The turns it left behind are still the source's, and
   * the destination's own are still the destination's.
   */
  store.setSender('a', 'turn-1', 'user:ana');
  store.setSender('a', 'turn-2', 'user:bo');
  store.setSender('b', 'tail-1', 'user:cy');

  store.moveChat('a', 'b', 'ahp-chat:/peer', ['turn-1']);
  await new Promise((tick) => { setTimeout(tick, 5); });

  expect(row(dir, 'a')).toEqual({ version: 1, id: 'a', senders: { 'turn-2': 'user:bo' }, chats: [lead] });
  expect(row(dir, 'b')).toEqual({
    version: 1,
    id: 'b',
    senders: { 'tail-1': 'user:cy', 'turn-1': 'user:ana' },
    chats: [tail, peer],
    chatTitles: { 'ahp-chat:/peer': 'Kqueue port' },
  });
  // Read back by a second store on the same folder, which is what a restart is,
  // and under the destination rather than beside it.
  store.close?.();
  const second = fileSessions({ dir });
  expect(second.chats('a')).toEqual([lead]);
  expect(second.chats('b')).toEqual([tail, peer]);
  expect(second.chatTitle('a', 'ahp-chat:/peer')).toBeUndefined();
  expect(second.chatTitle('b', 'ahp-chat:/peer')).toBe('Kqueue port');
  expect(second.sender('a', 'turn-1')).toBeUndefined();
  expect(second.sender('a', 'turn-2')).toBe('user:bo');
  expect(second.sender('b', 'turn-1')).toBe('user:ana');

  /*
   * The same move in the memory store, which is the other half of what the
   * host is handed: a host built over a folder and one built over nothing
   * have to move a chat the same way.
   */
  const memory = memorySessions();
  memory.setChats('a', [lead, peer]);
  memory.setChatTitle('a', 'ahp-chat:/peer', 'Kqueue port');
  memory.setSender('a', 'turn-1', 'user:ana');
  memory.moveChat('a', 'b', 'ahp-chat:/peer', ['turn-1']);
  expect(memory.chats('a')).toEqual([lead]);
  expect(memory.chats('b')).toEqual([peer]);
  expect(memory.chatTitle('b', 'ahp-chat:/peer')).toBe('Kqueue port');
  expect(memory.sender('a', 'turn-1')).toBeUndefined();
  expect(memory.sender('b', 'turn-1')).toBe('user:ana');
});

it('names every id it holds, on both stores, and no id it was merely asked about', async () => {
  const dir = join(root, 'sessions');
  const chat = { uri: 'ahp-chat:/one', backendId: 'one' };
  const memory = memorySessions();
  memory.setChats('a', [chat]);
  expect(memory.sessions()).toEqual(['a']);
  /*
   * Asked about is not held.
   *
   * What the host builds its chat map from is this list, and a store that
   * remembered every id anybody looked at would be a map of sessions nobody
   * has - each one read for a row that is not there.
   */
  expect(memory.chats('nobody')).toEqual([]);
  expect(memory.sessions()).toEqual(['a']);

  const store = fileSessions({ dir });
  store.setChats('a', [chat]);
  store.setChats('b', [{ uri: 'ahp-chat:/peer', backendId: 'peer' }]);
  await new Promise((tick) => { setTimeout(tick, 5); });
  expect(store.sessions().sort()).toEqual(['a', 'b']);
  // And a second store over the folder answers what the first wrote, which is
  // what the map of chats is built from before anything has listed a session.
  store.close?.();
  const second = fileSessions({ dir });
  expect(second.sessions().sort()).toEqual(['a', 'b']);
  expect(second.chats('c')).toEqual([]);
  expect(second.sessions().sort()).toEqual(['a', 'b']);
});

it('keeps whose work a session is across a restart, and forgets it with the session', async () => {
  const dir = join(root, 'sessions');
  const store = fileSessions({ dir });
  store.setOwner('a', 'user:ana');
  store.setOwner('b', 'root:builder');
  await new Promise((tick) => { setTimeout(tick, 5); });
  expect(row(dir, 'a')).toEqual({ version: 1, id: 'a', owner: 'user:ana' });
  expect(row(dir, 'b')).toEqual({ version: 1, id: 'b', owner: 'root:builder' });
  // Read back by a second store on the same folder, which is what a restart is.
  store.close?.();
  const second = fileSessions({ dir });
  expect(second.owner('a')).toBe('user:ana');
  expect(second.owner('b')).toBe('root:builder');
  expect(second.owner('nobody')).toBeUndefined();
  second.setOwner('a', undefined);
  await new Promise((tick) => { setTimeout(tick, 5); });
  expect(row(dir, 'a')?.owner).toBeUndefined();
  second.forget('b');
  await new Promise((tick) => { setTimeout(tick, 5); });
  expect(row(dir, 'b')).toBeUndefined();
  expect(memorySessions().owner('a')).toBeUndefined();
});

it('keeps who sent each turn across a restart, and forgets it with the session', async () => {
  const dir = join(root, 'sessions');
  const store = fileSessions({ dir });
  store.setOwner('a', 'user:ana');
  // Two turns, two people, one session: the turn is the only thing that says
  // which of them it was.
  store.setSender('a', 'turn-1', 'user:ana');
  store.setSender('a', 'turn-2', 'user:bo');
  await new Promise((tick) => { setTimeout(tick, 5); });
  expect(row(dir, 'a')).toEqual({
    version: 1, id: 'a', owner: 'user:ana', senders: { 'turn-1': 'user:ana', 'turn-2': 'user:bo' },
  });
  // Read back by a second store on the same folder, which is what a restart is.
  store.close?.();
  const second = fileSessions({ dir });
  expect(second.sender('a', 'turn-1')).toBe('user:ana');
  expect(second.sender('a', 'turn-2')).toBe('user:bo');
  expect(second.sender('a', 'turn-never')).toBeUndefined();
  expect(second.sender('nobody', 'turn-1')).toBeUndefined();
  // A sender cleared with `undefined` leaves nothing worth a file, the way a
  // flag read and cleared does.
  second.setSender('a', 'turn-1', undefined);
  await new Promise((tick) => { setTimeout(tick, 5); });
  expect((row(dir, 'a')?.senders as Record<string, unknown> | undefined)?.['turn-1']).toBeUndefined();
  second.forget('a');
  await new Promise((tick) => { setTimeout(tick, 5); });
  expect(row(dir, 'a')).toBeUndefined();
  expect(memorySessions().sender('a', 'turn-2')).toBeUndefined();
});

it('keeps which harness a session runs on across a restart, and forgets it with the session', async () => {
  const dir = join(root, 'sessions');
  const store = fileSessions({ dir });
  store.setProvider('a', 'claude');
  store.setProvider('b', 'claude-openrouter');
  await new Promise((tick) => { setTimeout(tick, 5); });
  expect(row(dir, 'a')).toEqual({ version: 1, id: 'a', provider: 'claude' });
  expect(row(dir, 'b')).toEqual({ version: 1, id: 'b', provider: 'claude-openrouter' });
  // Read back by a second store on the same folder, which is what a restart is.
  store.close?.();
  const second = fileSessions({ dir });
  expect(second.provider('a')).toBe('claude');
  expect(second.provider('b')).toBe('claude-openrouter');
  expect(second.provider('nobody')).toBeUndefined();
  second.setProvider('a', undefined);
  await new Promise((tick) => { setTimeout(tick, 5); });
  expect(row(dir, 'a')?.provider).toBeUndefined();
  second.forget('b');
  await new Promise((tick) => { setTimeout(tick, 5); });
  expect(row(dir, 'b')).toBeUndefined();
  expect(memorySessions().provider('a')).toBeUndefined();
});

it('keeps a session opened and not adopted external across a restart, and writes nothing once it is adopted', async () => {
  const dir = join(root, 'sessions');
  const store = fileSessions({ dir });
  store.setProvider('a', 'claude');
  store.setExternal?.('a', true);
  await new Promise((tick) => { setTimeout(tick, 5); });
  expect(row(dir, 'a')).toEqual({ version: 1, id: 'a', provider: 'claude', external: true });
  // Read back by a second store on the same folder, which is what a restart is.
  store.close?.();
  const second = fileSessions({ dir });
  expect(second.external?.('a')).toBe(true);
  second.setExternal?.('a', false);
  await new Promise((tick) => { setTimeout(tick, 5); });
  expect(row(dir, 'a')).toEqual({ version: 1, id: 'a', provider: 'claude' });
  expect(row(dir, 'a')?.external).toBeUndefined();
});

it('keeps the name a session is held under across a restart, and writes no file for a name alone', async () => {
  const dir = join(root, 'sessions');
  const store = fileSessions({ dir });
  store.setProvider('a', 'claude');
  store.setUri?.('a', 'ahp-session:/one');
  await new Promise((tick) => { setTimeout(tick, 5); });
  expect(row(dir, 'a')).toEqual({ version: 1, id: 'a', provider: 'claude', uri: 'ahp-session:/one' });
  // Read back by a second store on the same folder, which is what a restart is.
  store.close?.();
  const second = fileSessions({ dir });
  expect(second.uri?.('a')).toBe('ahp-session:/one');
  expect(second.provider('a')).toBe('claude');
  // A row that holds only a name says nothing: it is a session this host never
  // ran, so it is no file.
  second.setUri?.('lone', 'ahp-session:/lone');
  await new Promise((tick) => { setTimeout(tick, 5); });
  expect(row(dir, 'lone')).toBeUndefined();
  expect(second.uri?.('lone')).toBeUndefined();
  second.setUri?.('a', undefined);
  await new Promise((tick) => { setTimeout(tick, 5); });
  expect(row(dir, 'a')).toEqual({ version: 1, id: 'a', provider: 'claude' });
});

it('reads a file row whose name is not a string as a row with no name', async () => {
  const dir = join(root, 'sessions');
  const store = fileSessions({ dir });
  store.setProvider('a', 'claude');
  await new Promise((tick) => { setTimeout(tick, 5); });
  writeFileSync(join(dir, 'b.json'), JSON.stringify({ version: 1, id: 'b', provider: 'claude', uri: 7 }));
  writeFileSync(join(dir, 'c.json'), JSON.stringify({ version: 1, id: 'c', provider: 'claude', uri: '' }));
  store.close?.();
  const second = fileSessions({ dir });
  expect(second.uri?.('b')).toBeUndefined();
  expect(second.uri?.('c')).toBeUndefined();
  expect(second.provider('b')).toBe('claude');
  expect(second.provider('c')).toBe('claude');
});

it('keeps the folder a session works in across a restart, and reads a row without one as before', async () => {
  const dir = join(root, 'sessions');
  const store = fileSessions({ dir });
  store.setProvider('a', 'claude');
  store.setWorkingDirectory?.('a', '/home/softov/.bots/support');
  await new Promise((tick) => { setTimeout(tick, 5); });
  expect(row(dir, 'a')).toEqual({ version: 1, id: 'a', provider: 'claude', workingDirectory: '/home/softov/.bots/support' });
  store.close?.();
  const second = fileSessions({ dir });
  expect(second.workingDirectory?.('a')).toBe('/home/softov/.bots/support');
  expect(second.provider('a')).toBe('claude');
  // A row written before folders were kept reads as one with no folder, and
  // one that is not a path is ignored rather than guessed at.
  writeFileSync(join(dir, 'b.json'), JSON.stringify({ version: 1, id: 'b', flags: READ }));
  writeFileSync(join(dir, 'c.json'), JSON.stringify({ version: 1, id: 'c', provider: 'claude', workingDirectory: '' }));
  writeFileSync(join(dir, 'd.json'), JSON.stringify({ version: 1, id: 'd', provider: 'claude', workingDirectory: 7 }));
  second.close?.();
  const third = fileSessions({ dir });
  expect(third.flags('b')).toBe(READ);
  expect(third.workingDirectory?.('b')).toBeUndefined();
  expect(third.workingDirectory?.('c')).toBeUndefined();
  expect(third.workingDirectory?.('d')).toBeUndefined();
  third.setWorkingDirectory?.('a', undefined);
  await new Promise((tick) => { setTimeout(tick, 5); });
  expect(row(dir, 'a')).toEqual({ version: 1, id: 'a', provider: 'claude' });
  // A folder alone is no record: it says where a session ran, and nothing
  // else was recorded for this one.
  third.setWorkingDirectory?.('lone', '/home/softov/elsewhere');
  await new Promise((tick) => { setTimeout(tick, 5); });
  expect(row(dir, 'lone')).toBeUndefined();
  expect(third.workingDirectory?.('lone')).toBeUndefined();
});

it('keeps a session\'s attachments in a folder of its own, whatever the id says', () => {
  const dir = join(root, 'sessions');
  const store = fileSessions({ dir });
  const attachments = join(dir, 'attachments');
  /*
   * An id is an opaque key, and three of them name the folder they are written
   * in rather than one under it: `.` is that folder, `..` is the one above it,
   * and an empty id names the folder itself. A session called any of the three
   * keeps its attachments among every session's, or beside the sessions
   * directory, where removing it takes the lot. So each gets a folder of its
   * own, and a name no other id produces.
   */
  const ids = ['..', '.', 'a/../..', ''];
  const folders = ids.map((id) => store.attachmentsDir?.(id));
  for (const folder of folders) {
    expect(typeof folder).toBe('string');
    // Directly under the root, which is what strictly inside it means.
    expect(dirname(folder as string)).toBe(attachments);
  }
  expect(new Set(folders).size).toBe(ids.length);
});

it('removes a session\'s own attachments with it, and no other session\'s', async () => {
  const dir = join(root, 'sessions');
  const store = fileSessions({ dir });
  // One session nobody removes: its row, its folder and the file in it are what
  // a removal of another session has to leave where they are.
  store.setFlags('keep', READ);
  const kept = store.attachmentsDir?.('keep') as string;
  mkdirSync(kept, { recursive: true });
  writeFileSync(join(kept, 'shot.png'), 'png');
  await new Promise((tick) => { setTimeout(tick, 5); });

  const ids = ['..', '.', 'a/../..', ''];
  for (const id of ids) {
    const folder = store.attachmentsDir?.(id) as string;
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, 'shot.png'), 'png');
    store.forget(id);
  }
  await new Promise((tick) => { setTimeout(tick, 5); });

  expect(existsSync(dir)).toBe(true);
  expect(existsSync(join(dir, 'keep.json'))).toBe(true);
  expect(existsSync(join(kept, 'shot.png'))).toBe(true);
  for (const id of ids) {
    expect(existsSync(store.attachmentsDir?.(id) as string)).toBe(false);
  }
});

it('reads a row written before harnesses were kept as one nothing was recorded for', () => {
  const dir = join(root, 'sessions');
  mkdirSync(dir, { recursive: true });
  // A version 1 row from a host that had never heard of two harnesses. An
  // upgrade must not drop the sessions in it, so the missing field is read as
  // no answer rather than as a refusal.
  writeFileSync(join(dir, 'a.json'), JSON.stringify({ version: 1, id: 'a', flags: READ }));
  const store = fileSessions({ dir });
  expect(store.flags('a')).toBe(READ);
  expect(store.provider('a')).toBeUndefined();
  // And one that is not a name at all is ignored rather than guessed at.
  writeFileSync(join(dir, 'b.json'), JSON.stringify({ version: 1, id: 'b', provider: '' }));
  writeFileSync(join(dir, 'c.json'), JSON.stringify({ version: 1, id: 'c', provider: 7 }));
  store.close?.();
  const other = fileSessions({ dir });
  expect(other.provider('b')).toBeUndefined();
  expect(other.provider('c')).toBeUndefined();
});

it('records no harness on a host with no session yet', () => {
  const store = memorySessions();
  expect(store.provider('one')).toBeUndefined();
});

it('reads a row that names no owner as one nobody owns', () => {
  const dir = join(root, 'sessions');
  mkdirSync(dir, { recursive: true });
  // What a version that did not record owners wrote, and a row whose owner is
  // not a typed reference: both are ignored rather than guessed at. A turn's
  // sender is held to the same rule, one value at a time.
  const write = (id: string, one: Record<string, unknown>): void => {
    writeFileSync(join(dir, `${id}.json`), JSON.stringify({ version: 1, id, ...one }));
  };
  write('a', { flags: READ });
  write('b', { owner: 'ana' });
  write('c', { owner: 'user:' });
  write('d', { owner: 'user:ana', senders: { t1: 'ana', t2: 'user:', t3: 'user:bo' } });
  const store = fileSessions({ dir });
  expect(store.flags('a')).toBe(READ);
  expect(store.owner('a')).toBeUndefined();
  expect(store.owner('b')).toBeUndefined();
  expect(store.owner('c')).toBeUndefined();
  expect(store.sender('d', 't1')).toBeUndefined();
  expect(store.sender('d', 't2')).toBeUndefined();
  expect(store.sender('d', 't3')).toBe('user:bo');
});

it('reads an owner and a sender saved under a first-party plugin\'s old name as its id', () => {
  const dir = join(root, 'sessions');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'a.json'), JSON.stringify({ version: 1, id: 'a', owner: 'plugin:@ahpd/bot', senders: { t1: 'plugin:@ahpd/webhook' } }));
  const store = fileSessions({ dir });
  expect(store.owner('a')).toBe('plugin:bot');
  expect(store.sender('a', 't1')).toBe('plugin:webhook');
});

it('records no owner on a host with no directory to name somebody in', async () => {
  const store = memorySessions();
  await running(store);
  expect(store.owner('one')).toBeUndefined();
});

it('names the person who created a session, and the host itself for a root connection', async () => {
  const signed = memorySessions();
  await running(signed, { principal: ana });
  expect(signed.owner('one')).toBe('user:ana');

  // The deployment's own token is the host rather than somebody, and it is
  // named after the daemon so the owner is one a reader can act on.
  const root = memorySessions();
  await running(root, { root: true });
  expect(root.owner('one')).toBe('root:builder');
});

it('keeps the owner beside a session a later daemon resumes', async () => {
  const dir = join(root, 'sessions');
  const store = fileSessions({ dir });
  await running(store, { principal: ana });
  // The write is coalesced onto the next tick, so this is the restart happening
  // after it rather than a test waiting for nothing.
  await new Promise((tick) => { setTimeout(tick, 5); });

  // A second host on the same file is a daemon that came back, and the session
  // it was asked about still says who it belongs to.
  expect(row(dir, 'one')?.owner).toBe('user:ana');
});

it('keeps the host\'s keys of `_meta` when a backend says its own part moved', async () => {
  const handle: { say?: (meta: Bag) => void } = {};
  const { client, peer: p } = await running(memorySessions(), { principal: ana }, metering(echo({ path: root, pace: 0 }), handle));
  handle.say?.({ 'x.usage': { used: 10 } });
  await new Promise((tick) => { setTimeout(tick, 20); });

  // The action a client folds replaces the map whole, so it carries both parts.
  const said = p.notes.filter((note) => note.method === 'action'
    && (note.params as { channel: string; action: Bag }).channel === SESSION
    && (note.params as { action: Bag }).action.type === 'session/metaChanged').at(-1);
  expect((said?.params as { action: { _meta?: Bag } }).action._meta).toMatchObject({ 'ahpd.owner': 'user:ana', 'x.usage': { used: 10 } });
  const state = (await client.handle({ method: 'subscribe', params: { channel: SESSION } }) as {
    snapshot: { state: { _meta?: Bag } };
  }).snapshot.state;
  expect(state._meta).toMatchObject({ 'ahpd.owner': 'user:ana', 'x.usage': { used: 10 } });
});

it('says on the wire who sent a turn and whose a session is, and keeps it past a restart', async () => {
  const dir = join(root, 'sessions');
  const store = fileSessions({ dir });
  const { client } = await running(store, { principal: ana });
  const chat = await chatOf(client);
  await client.handle({ method: 'subscribe', params: { channel: chat } });

  // The row says whose work this is, before a word has been said in it.
  const row = (await client.handle({ method: 'subscribe', params: { channel: SESSION } }) as {
    snapshot: { state: { _meta?: Bag } };
  }).snapshot.state;
  expect(row._meta?.['ahpd.owner']).toBe('user:ana');

  await ask(client, chat, 'turn-1');
  await new Promise((tick) => { setTimeout(tick, 100); });
  const turns = await turnsOn(client, chat);
  expect(senderOn(turns[0])).toBe('user:ana');

  /*
   * And the answer outlives the process, which is the whole of what the store
   * is for: a session read out of its transcript after a restart asks a second
   * store on this file, and not the map this host let go of at turn end.
   */
  await new Promise((tick) => { setTimeout(tick, 5); });
  store.close?.();
  const after = fileSessions({ dir });
  expect(after.owner('one')).toBe('user:ana');
  expect(after.sender('one', 'turn-1')).toBe('user:ana');
});

it('keeps a turn\'s sender under the id the backend wrote it down as, so a history read back still names it', async () => {
  const store = memorySessions();
  const { client } = await running(store, { principal: ana }, naming(echo({ path: root, pace: 0 })));
  const chat = await chatOf(client);
  await client.handle({ method: 'subscribe', params: { channel: chat } });

  await ask(client, chat, 't1');
  await new Promise((tick) => { setTimeout(tick, 100); });

  /*
   * The turn as every client holds it, under the id the client chose: the
   * chat's state is what the actions said while the daemon ran it.
   */
  const turns = await turnsOn(client, chat);
  expect(turns.map((turn) => String(turn.id))).toEqual(['t1']);
  expect(senderOn(turns[0])).toBe('user:ana');
  expect(store.sender('one', 't1')).toBe('user:ana');
  // And under the id this backend wrote it as, which is what a Claude turn is
  // named by once the daemon has restarted and the history is read back.
  expect(store.sender('one', 'x1')).toBe('user:ana');
});

it('says neither who sent a turn nor whose a session is when the host has no directory', async () => {
  const store = memorySessions();
  const { client } = await running(store);
  const chat = await chatOf(client);
  await client.handle({ method: 'subscribe', params: { channel: chat } });

  const row = (await client.handle({ method: 'subscribe', params: { channel: SESSION } }) as {
    snapshot: { state: { _meta?: Bag } };
  }).snapshot.state;
  // No owner: the one key left is the folder key policy every session with a folder says.
  expect(row._meta).toEqual({ 'vscode.workingDirectoryKeyPolicy': 'matchCase' });

  await ask(client, chat, 'turn-1');
  await new Promise((tick) => { setTimeout(tick, 100); });
  const turns = await turnsOn(client, chat);
  expect(turns).toHaveLength(1);
  expect((turns[0]?.message as Bag | undefined)?._meta).toBeUndefined();
});

it('says who sent a turn on the oldest page too, not only on the tail window', async () => {
  const store = memorySessions();
  const { client, peer: on } = await running(store, { principal: ana });
  const chat = await chatOf(client);
  await client.handle({ method: 'subscribe', params: { channel: chat } });
  // More than a snapshot's worth, so there is a page before the one it carried.
  const said = PAGE + 10;
  for (let at = 0; at < said; at++) await ask(client, chat, `turn-${at}`);
  await new Promise((tick) => { setTimeout(tick, 200); });

  // A window, because a subscribe that names no view is handed every turn and
  // has nothing older to page to. The cursor it carries is the page before it.
  const first = await client.handle({
    method: 'subscribe',
    params: { channel: chat, view: { turns: PAGE } },
  }) as { snapshot: { state: { turns?: Bag[]; turnsNextCursor?: string } } };
  expect(first.snapshot.state.turns).toHaveLength(PAGE);
  expect(first.snapshot.state.turnsNextCursor).toBe('10');

  await client.handle({
    method: 'fetchTurns',
    params: { channel: chat, cursor: first.snapshot.state.turnsNextCursor },
  });
  await new Promise((tick) => { setTimeout(tick, 20); });
  const page = on.notes
    .filter((note) => note.method === 'action')
    .map((note) => (note.params as { action: Bag }).action)
    .find((action) => action.type === 'chat/turnsLoaded') as { turns?: Bag[] } | undefined;
  expect(page?.turns).toHaveLength(10);
  // The ten oldest, which is the whole of what this case is about.
  expect(page?.turns?.map((turn) => String(turn.id))).toEqual(Array.from({ length: 10 }, (_, at) => `turn-${at}`));
  expect(page?.turns?.map(senderOn)).toEqual(Array(10).fill('user:ana'));
});

it('keeps the titles chats were given, and forgets them with the session', async () => {
  const dir = join(root, 'sessions');
  const store = fileSessions({ dir });
  store.setChatTitle('a', 'ahp-chat:/one', 'Kqueue port');
  store.setChatTitle('a', 'ahp-chat:/two', 'Tests');
  await new Promise((tick) => { setTimeout(tick, 5); });
  expect(row(dir, 'a')).toEqual({
    version: 1, id: 'a', chatTitles: { 'ahp-chat:/one': 'Kqueue port', 'ahp-chat:/two': 'Tests' },
  });
  // Read back by a second store on the same folder, which is what a restart is.
  store.close?.();
  const second = fileSessions({ dir });
  expect(second.chatTitle('a', 'ahp-chat:/one')).toBe('Kqueue port');
  expect(second.chatTitle('a', 'ahp-chat:/two')).toBe('Tests');
  expect(second.chatTitle('a', 'ahp-chat:/nobody')).toBeUndefined();
  second.forget('a');
  await new Promise((tick) => { setTimeout(tick, 5); });
  expect(row(dir, 'a')).toBeUndefined();
  expect((row(dir, 'a')?.chatTitles as Record<string, unknown> | undefined)?.['ahp-chat:/one']).toBeUndefined();
});

it('keeps the title a session was given beside its chats\' own, an empty one included, and forgets it with the session', async () => {
  const dir = join(root, 'sessions');
  const store = fileSessions({ dir });
  store.setCustomTitle?.('a', 'Renamed');
  store.setChatTitle('a', 'ahp-chat:/one', 'hello');
  store.setCustomTitle?.('b', '');
  await new Promise((tick) => { setTimeout(tick, 5); });
  expect(row(dir, 'a')).toEqual({ version: 1, id: 'a', customTitle: 'Renamed', chatTitles: { 'ahp-chat:/one': 'hello' } });
  // Read back by a second store on the same folder, which is what a restart is.
  store.close?.();
  const second = fileSessions({ dir });
  expect(second.customTitle?.('a')).toBe('Renamed');
  expect(second.chatTitle('a', 'ahp-chat:/one')).toBe('hello');
  expect(second.customTitle?.('b')).toBe('');
  second.forget('a');
  await new Promise((tick) => { setTimeout(tick, 5); });
  expect(row(dir, 'a')?.customTitle).toBeUndefined();
});

it("keeps the flags a chat was given, and forgets them with the session", async () => {
  const dir = join(root, 'sessions');
  const store = fileSessions({ dir });
  store.setChatFlags('a', 'ahp-chat:/one', READ);
  store.setChatFlags('a', 'ahp-chat:/two', READ | ARCHIVED);
  await new Promise((tick) => { setTimeout(tick, 5); });
  expect(row(dir, 'a')).toEqual({
    version: 1, id: 'a', chatFlags: { 'ahp-chat:/one': READ, 'ahp-chat:/two': READ | ARCHIVED },
  });
  // Read back by a second store on the same folder, which is what a restart is.
  // A chat marked read that came back unread is the whole reason these are
  // written down rather than held in the session that is running.
  store.close?.();
  const second = fileSessions({ dir });
  expect(second.chatFlags('a', 'ahp-chat:/one')).toBe(READ);
  expect(second.chatFlags('a', 'ahp-chat:/two')).toBe(READ | ARCHIVED);
  // A chat nobody marked is idle, not unknown, because the value is a bitset.
  expect(second.chatFlags('a', 'ahp-chat:/nobody')).toBe(0);
  second.forget('a');
  await new Promise((tick) => { setTimeout(tick, 5); });
  expect(row(dir, 'a')).toBeUndefined();
  expect((row(dir, 'a')?.chatFlags as Record<string, unknown> | undefined)?.['ahp-chat:/one'] ?? 0).toBe(0);
});

/*
 * A chat's counts are kept in its session's record, as VS Code's host keeps
 * each listed chat's aggregate, so a session nothing runs lists its chats with
 * them after a restart.
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/agentHostChangesetService.ts#L1810-L1828
 */
it('keeps the counts a chat carries across a restart, and forgets one cleared', async () => {
  const dir = join(root, 'sessions');
  const store = fileSessions({ dir });
  store.setChatChanges?.('a', 'ahp-chat:/one', { files: 2, additions: 5, deletions: 1 });
  store.setChatChanges?.('a', 'ahp-chat:/two', { files: 1, additions: 1, deletions: 0 });
  await new Promise((tick) => { setTimeout(tick, 5); });
  expect(row(dir, 'a')).toEqual({
    version: 1, id: 'a',
    chatChanges: { 'ahp-chat:/one': { files: 2, additions: 5, deletions: 1 }, 'ahp-chat:/two': { files: 1, additions: 1, deletions: 0 } },
  });
  store.close?.();
  const second = fileSessions({ dir });
  expect(second.chatChanges?.('a', 'ahp-chat:/one')).toEqual({ files: 2, additions: 5, deletions: 1 });
  second.setChatChanges?.('a', 'ahp-chat:/two', undefined);
  await new Promise((tick) => { setTimeout(tick, 5); });
  expect((row(dir, 'a')?.chatChanges as Record<string, unknown> | undefined)?.['ahp-chat:/two']).toBeUndefined();
  expect((row(dir, 'a')?.chatChanges as Record<string, unknown> | undefined)?.['ahp-chat:/one']).toEqual({ files: 2, additions: 5, deletions: 1 });
});

it('writes no flags for a chat whose bits are all cleared', async () => {
  const dir = join(root, 'sessions');
  const store = fileSessions({ dir });
  store.setChatFlags('b', 'ahp-chat:/one', READ);
  await new Promise((tick) => { setTimeout(tick, 5); });
  expect(row(dir, 'b')).toMatchObject({ chatFlags: { 'ahp-chat:/one': READ } });
  // Cleared is where it started, so the file says nothing about it - a store
  // that kept the zero would grow a key for every chat ever marked and cleared.
  // With nothing else on it the row is empty, and an empty row is no file.
  store.setChatFlags('b', 'ahp-chat:/one', 0);
  await new Promise((tick) => { setTimeout(tick, 5); });
  expect(row(dir, 'b')).toBeUndefined();
  expect((row(dir, 'b')?.chatFlags as Record<string, unknown> | undefined)?.['ahp-chat:/one'] ?? 0).toBe(0);
});

it('keeps the record of a nested session across a restart, lists it, and forgets it with the session', async () => {
  const dir = join(root, 'sessions');
  const record = {
    provider: 'cofold', machine: 'box', inner: 'n1', title: 'In the box',
    createdAt: '2026-10-06T10:00:00.000Z', modifiedAt: '2026-10-06T10:05:00.000Z', workingDirectories: ['file:///srv/app'],
  };
  const store = fileSessions({ dir });
  store.setNested?.('n1', record);
  await new Promise((tick) => { setTimeout(tick, 5); });
  expect(row(dir, 'n1')).toEqual({ version: 1, id: 'n1', nested: record });
  store.close?.();
  const second = fileSessions({ dir });
  expect(second.nested?.('n1')).toEqual(record);
  expect(second.nestedSessions?.()).toEqual([['n1', record]]);
  // A file a version before this one wrote has no record, and still reads.
  writeFileSync(join(dir, 'old.json'), JSON.stringify({ version: 1, id: 'old', provider: 'cofold' }));
  second.close?.();
  const third = fileSessions({ dir });
  expect(third.nested?.('old')).toBeUndefined();
  expect(third.provider('old')).toBe('cofold');
  // A record missing what a listing needs is ignored rather than guessed at.
  writeFileSync(join(dir, 'half.json'), JSON.stringify({ version: 1, id: 'half', nested: { provider: 'cofold' } }));
  third.close?.();
  const fourth = fileSessions({ dir });
  expect(fourth.nested?.('half')).toBeUndefined();
  fourth.forget('n1');
  await new Promise((tick) => { setTimeout(tick, 5); });
  expect(row(dir, 'n1')).toBeUndefined();
});

it('keeps the worktree a session runs in across a restart, and ignores one that is not a record', async () => {
  const dir = join(root, 'sessions');
  const tree = { repository: '/srv/app', path: '/srv/app.worktrees/agents-a1', base: 'main', branch: 'agents/a1' };
  const store = fileSessions({ dir });
  store.setWorktree?.('a', tree);
  store.setWorktree?.('b', { repository: '/srv/app', path: '/srv/app.worktrees/release', base: 'release' });
  await new Promise((tick) => { setTimeout(tick, 5); });
  expect(row(dir, 'a')).toEqual({ version: 1, id: 'a', worktree: tree });
  // Read back by a second store on the same folder, which is what a restart is.
  store.close?.();
  const second = fileSessions({ dir });
  expect(second.worktree?.('a')).toEqual(tree);
  expect(second.worktree?.('b')).toEqual({ repository: '/srv/app', path: '/srv/app.worktrees/release', base: 'release' });
  expect(second.worktree?.('nobody')).toBeUndefined();
  // A value that is not a record of strings is ignored rather than guessed at,
  // since this record decides which tree a host takes away.
  writeFileSync(join(dir, 'c.json'), JSON.stringify({ version: 1, id: 'c', provider: 'echo', worktree: { repository: '/srv/app', path: 7, base: 'main' } }));
  writeFileSync(join(dir, 'd.json'), JSON.stringify({ version: 1, id: 'd', provider: 'echo', worktree: { repository: '/srv/app', path: '/x', base: 'main', branch: '' } }));
  writeFileSync(join(dir, 'e.json'), JSON.stringify({ version: 1, id: 'e', provider: 'echo', worktree: 'not a record' }));
  second.close?.();
  const third = fileSessions({ dir });
  expect(third.worktree?.('c')).toBeUndefined();
  expect(third.worktree?.('d')).toBeUndefined();
  expect(third.worktree?.('e')).toBeUndefined();
  expect(third.provider('c')).toBe('echo');
  third.setWorktree?.('a', undefined);
  await new Promise((tick) => { setTimeout(tick, 5); });
  expect(row(dir, 'a')).toBeUndefined();
  expect(memorySessions().worktree?.('a')).toBeUndefined();
});

it('keeps the trees a move left a session across a restart, and drops one that is not a record', async () => {
  const dir = join(root, 'sessions');
  const left = { repository: '/srv/app', path: '/srv/app.worktrees/a1', base: 'main', branch: 'agents/a1' };
  const store = fileSessions({ dir });
  store.setAdditionalWorktrees?.('a', [left]);
  await new Promise((tick) => { setTimeout(tick, 5); });
  expect(row(dir, 'a')).toEqual({ version: 1, id: 'a', additionalWorktrees: [left] });
  // Read back by a second store on the same folder, which is what a restart is.
  store.close?.();
  const second = fileSessions({ dir });
  expect(second.additionalWorktrees?.('a')).toEqual([left]);
  expect(second.additionalWorktrees?.('nobody')).toEqual([]);
  // Each entry is read as the session's own tree is, and one that is not a
  // tree is left out, since this record decides which trees a host takes away.
  writeFileSync(join(dir, 'b.json'), JSON.stringify({ version: 1, id: 'b', provider: 'echo', additionalWorktrees: [left, { repository: '/srv/app', path: 7, base: 'main' }] }));
  second.close?.();
  const third = fileSessions({ dir });
  expect(third.additionalWorktrees?.('b')).toEqual([left]);
  third.setAdditionalWorktrees?.('a', []);
  await new Promise((tick) => { setTimeout(tick, 5); });
  expect(row(dir, 'a')).toBeUndefined();
  expect(memorySessions().additionalWorktrees?.('a')).toEqual([]);
});

it('keeps the multi-root workspace a session was made from across a restart, and ignores one that is not one', async () => {
  const dir = join(root, 'sessions');
  const workspace = { workspaceFile: 'file:///srv/app/app.code-workspace' };
  const store = fileSessions({ dir });
  store.setMultiRoot?.('a', workspace);
  await new Promise((tick) => { setTimeout(tick, 5); });
  expect(row(dir, 'a')).toEqual({ version: 1, id: 'a', multiRoot: workspace });
  // Read back by a second store on the same folder, which is what a restart is.
  store.close?.();
  const second = fileSessions({ dir });
  expect(second.multiRoot?.('a')).toEqual(workspace);
  writeFileSync(join(dir, 'b.json'), JSON.stringify({ version: 1, id: 'b', provider: 'echo', multiRoot: { workspaceFile: 'app.code-workspace' } }));
  second.close?.();
  expect(fileSessions({ dir }).multiRoot?.('b')).toBeUndefined();
});

it('keeps the time the host archived a session across a restart, and ignores one that is not a time', async () => {
  const dir = join(root, 'sessions');
  const store = fileSessions({ dir });
  store.setAutoArchivedAt?.('a', '2026-10-15T08:00:00.000Z');
  await new Promise((tick) => { setTimeout(tick, 5); });
  expect(row(dir, 'a')).toEqual({ version: 1, id: 'a', autoArchivedAt: '2026-10-15T08:00:00.000Z' });
  // Read back by a second store on the same folder, which is what a restart is.
  store.close?.();
  const second = fileSessions({ dir });
  expect(second.autoArchivedAt?.('a')).toBe('2026-10-15T08:00:00.000Z');
  expect(second.autoArchivedAt?.('nobody')).toBeUndefined();
  // A value that is not a time is ignored, since this time decides which session a host deletes.
  writeFileSync(join(dir, 'b.json'), JSON.stringify({ version: 1, id: 'b', provider: 'echo', autoArchivedAt: 'yesterday' }));
  writeFileSync(join(dir, 'c.json'), JSON.stringify({ version: 1, id: 'c', provider: 'echo', autoArchivedAt: 7 }));
  second.close?.();
  const third = fileSessions({ dir });
  expect(third.autoArchivedAt?.('b')).toBeUndefined();
  expect(third.autoArchivedAt?.('c')).toBeUndefined();
  third.setAutoArchivedAt?.('a', undefined);
  await new Promise((tick) => { setTimeout(tick, 5); });
  expect(row(dir, 'a')).toBeUndefined();
  expect(memorySessions().autoArchivedAt?.('a')).toBeUndefined();
});

it('starts empty and says so when a file cannot be read', () => {
  const dir = join(root, 'sessions');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'a.json'), 'this is not json');
  const said: string[] = [];
  const store = fileSessions({ dir, onProblem: (message) => said.push(message) });
  // A warning and an empty store, never a refusal: losing which rows were
  // archived is worth saying out loud, and is not worth refusing to start over.
  expect(store.flags('anything')).toBe(0);
  expect(said.join(' ')).toContain('Could not read');
});

it('skips a file it cannot read and reads the others', () => {
  const dir = join(root, 'sessions');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'a.json'), 'this is not json');
  writeFileSync(join(dir, 'b.json'), JSON.stringify({ version: 1, id: 'b', flags: READ }));
  const said: string[] = [];
  const store = fileSessions({ dir, onProblem: (message) => said.push(message) });
  expect(store.flags('a')).toBe(0);
  expect(store.flags('b')).toBe(READ);
  expect(said.join(' ')).toContain('Could not read');
});

it('ignores a file written by a version that shaped it differently', () => {
  const dir = join(root, 'sessions');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'a.json'), JSON.stringify({ version: 2, id: 'a', flags: 64 }));
  const said: string[] = [];
  const store = fileSessions({ dir, onProblem: (message) => said.push(message) });
  expect(store.flags('a')).toBe(0);
  expect(said.join(' ')).toContain('not a session store this version can read');
});

it('keeps a file it cannot read where it is, and no write replaces it', async () => {
  const dir = join(root, 'sessions');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'a.json'), 'this is not json');
  const said: string[] = [];
  const store = fileSessions({ dir, onProblem: (message) => said.push(message) });
  store.setFlags('a', READ);
  await new Promise((tick) => { setTimeout(tick, 5); });
  expect(readdirSync(dir)).toEqual(['a.json']);
  expect(readFileSync(join(dir, 'a.json'), 'utf8')).toBe('this is not json');
  expect(store.damaged?.().get('a')).toBe('it is not JSON');
  expect(store.sessions()).toEqual([]);
  expect(said.join(' ')).toContain('left in place');
  expect(said.join(' ')).not.toContain('this is not json');
});

it('reads a file that is null, of a version it does not know, or of another id as damaged', () => {
  const dir = join(root, 'sessions');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'n.json'), 'null');
  writeFileSync(join(dir, 'v.json'), JSON.stringify({ version: 2, id: 'v', flags: 64 }));
  writeFileSync(join(dir, 'w.json'), JSON.stringify({ version: 1, id: 'other', flags: 64 }));
  const store = fileSessions({ dir });
  expect([...(store.damaged?.().keys() ?? [])].sort()).toEqual(['n', 'v', 'w']);
  expect(store.flags('other')).toBe(0);
  expect(store.sessions()).toEqual([]);
});

it('removes a damaged file on forget, and leaves it on a prune', () => {
  const dir = join(root, 'sessions');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'a.json'), 'broken');
  writeFileSync(join(dir, 'b.json'), 'broken');
  const store = fileSessions({ dir });
  store.prune!(() => true);
  expect(readdirSync(dir).sort()).toEqual(['a.json', 'b.json']);
  store.forget('a');
  expect(readdirSync(dir)).toEqual(['b.json']);
  expect([...(store.damaged?.().keys() ?? [])]).toEqual(['b']);
});

it('reads an explicitly repaired row on restart without discarding an unsupported version', () => {
  const dir = join(root, 'sessions');
  mkdirSync(dir, { recursive: true });
  const newer = JSON.stringify({ version: 2, id: 'a', flags: 64 });
  writeFileSync(join(dir, 'a.json'), newer);
  const store = fileSessions({ dir });
  store.setFlags('a', READ);
  const aside = readdirSync(dir).filter((name) => name.startsWith('a.json.unreadable-'));
  expect(aside).toHaveLength(0);
  expect(readFileSync(join(dir, 'a.json'), 'utf8')).toBe(newer);
  writeFileSync(join(dir, 'a.json'), JSON.stringify({ version: 1, id: 'a', flags: READ }));
  store.close?.();
  expect(fileSessions({ dir }).flags('a')).toBe(READ);
});

it('forgets a session in a directory it read, and keeps one in a directory it did not', async () => {
  const dir = join(root, 'sessions');
  const worktree = join(root, '.worktrees', 'ahpd');
  // Two rows a daemon that ran both of these sessions carries, with the provider
  // it recorded for each: one opened here, one opened in a git worktree.
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'near.json'), JSON.stringify({ version: 1, id: 'near', flags: ARCHIVED, provider: 'echo' }));
  writeFileSync(join(dir, 'far.json'), JSON.stringify({ version: 1, id: 'far', flags: ARCHIVED, provider: 'echo' }));
  const store = fileSessions({ dir });

  /*
   * What a real catalogue is: the paths the harness was configured with, and
   * nothing else. A session opened in a worktree ran somewhere no listing has
   * ever read, which is why its row must not be read as a session that went.
   */
  let offered: Listed[] = [
    { id: 'near', title: 'Near', createdAt: '2026-01-01T00:00:00.000Z', modifiedAt: '2026-01-01T00:00:00.000Z', workingDirectories: [uriOf(root)] },
    { id: 'far', title: 'Far', createdAt: '2026-01-01T00:00:00.000Z', modifiedAt: '2026-01-01T00:00:00.000Z', workingDirectories: [uriOf(worktree)] },
  ];
  const { client } = await running(store, undefined, { ...echo({ path: root, pace: 0 }), list: async () => offered });
  // Both listed once, so this host knows where each of them ran.
  await client.handle({ method: 'listSessions', params: { channel: ROOT } });
  // Then both transcripts are deleted outside ahpd, and no backend lists either.
  offered = [];
  await client.handle({ method: 'listSessions', params: { channel: ROOT } });
  await new Promise((tick) => { setTimeout(tick, 5); });
  expect(row(dir, 'near')).toBeUndefined();
  expect(store.flags('near')).toBe(0);
  // The one in the worktree was never in anything this host read, so its owner
  // and its bits are still worth keeping.
  expect(row(dir, 'far')).toMatchObject({ version: 1, id: 'far', flags: ARCHIVED });
  expect(store.flags('far')).toBe(ARCHIVED);
});

it('forgets nothing when a backend refused to list', async () => {
  const dir = join(root, 'sessions');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'gone.json'), JSON.stringify({ version: 1, id: 'gone', flags: ARCHIVED }));
  const store = fileSessions({ dir });
  // A second harness that is not signed in lists nothing, and says so by
  // refusing: every row it would have offered would look like a transcript
  // deleted outside this host, so nothing at all may go.
  const offline: Agent = {
    ...echo({ path: root, pace: 0 }),
    provider: 'offline',
    list: async () => { throw new Error('not signed in'); },
  };
  const host = createHost({ path: root, agents: [echo({ path: root, pace: 0 }), offline], sessions: store });
  const client = host.accept(peer());
  await client.handle({
    method: 'initialize',
    params: { clientId: 'probe', protocolVersions: ['0.9.0'], initialSubscriptions: [ROOT] },
  });
  await client.handle({ method: 'listSessions', params: { channel: ROOT } });
  await new Promise((tick) => { setTimeout(tick, 5); });
  expect(row(dir, 'gone')).toEqual({ version: 1, id: 'gone', flags: ARCHIVED });
  expect(store.flags('gone')).toBe(ARCHIVED);
});

it('reports background write failure and strictly commits the same pending row after repair', async () => {
  /*
   * A file underneath where the directory has to be, so `mkdir` answers
   * ENOTDIR and nothing can be written there.
   *
   * What must not happen is the throw reaching the caller: `setFlags` is
   * called from inside a dispatched action, and a store that threw would turn
   * somebody archiving a row into a refused action - which is a worse answer
   * than a bit that was not written down.
   */
  const dir = join(root, 'blocked', 'sessions');
  mkdirSync(dir, { recursive: true });
  const said: string[] = [];
  const store = fileSessions({ dir, onProblem: (m) => said.push(m) });
  // Break one row's publication path while retaining the actual writer lock.
  // Removing its owning directory would destroy custody rather than test I/O retry.
  mkdirSync(join(dir, 'a.json'));
  expect(() => store.setFlags('a', ARCHIVED)).not.toThrow();
  await new Promise((tick) => { setTimeout(tick, 5); });
  expect(said.join(' ')).toContain('Could not write');
  // And it is still usable: the bit is in memory even though the file is not.
  expect(store.flags('a')).toBe(ARCHIVED);
  // Admission must observe a failed write even after the background attempt
  // logged it. Repairing the resource permits the SAME pending row to commit.
  await expect(store.commit('a')).rejects.toThrow(/blocked/);
  rmSync(join(dir, 'a.json'), { recursive: true });
  await store.commit('a');
  expect(row(join(root, 'blocked', 'sessions'), 'a')).toEqual({ version: 1, id: 'a', flags: ARCHIVED });
  store.close?.();
  expect(fileSessions({ dir }).flags('a')).toBe(ARCHIVED);
  await expect(store.commit('a')).rejects.toThrow(/session store is closed/);
});

/**
 * A host on an empty store, with one session each for ana and ben.
 *
 * Two connections on one host, because that is where a catalogue and the
 * owners behind its rows meet: each person starts a session, and the owner is
 * the principal the connection was accepted as. Ana starts two, so a filtered
 * page can be asked for a second page.
 */
async function twoOwners() {
  const ben: Principal = { id: 'ben', roles: [], can: () => true, memberships: ['backend'], teams: [{ id: 'backend' }] };
  const host = createHost({
    path: root,
    agents: [echo({ path: root, pace: 0 })],
    sessions: memorySessions(),
    users: people(),
    hostName: HOST,
  });
  const anaClient = host.accept(peer(), ana);
  const benClient = host.accept(peer(), ben);
  await anaClient.handle({
    method: 'initialize',
    params: { clientId: 'ana', protocolVersions: ['0.9.0'], initialSubscriptions: [ROOT] },
  });
  await benClient.handle({
    method: 'initialize',
    params: { clientId: 'ben', protocolVersions: ['0.9.0'], initialSubscriptions: [ROOT] },
  });
  const made = [[anaClient, 'ahp-session:/ana-one'], [anaClient, 'ahp-session:/ana-two'], [benClient, 'ahp-session:/ben-one']] as const;
  for (const [client, uri] of made) {
    await client.handle({ method: 'createSession', params: { channel: uri, provider: 'echo' } });
    // Its first message, which lists it: a session made fresh is provisional
    // until then, as VS Code's host keeps one. On the chat the host minted.
    const minted = ((await client.handle({ method: 'subscribe', params: { channel: uri } })) as { snapshot: { state: { defaultChat: string } } }).snapshot.state.defaultChat;
    await client.handle({
      method: 'dispatchAction',
      params: { channel: minted, action: { type: 'chat/turnStarted', turnId: 'first', startedAt: new Date().toISOString(), message: { origin: { kind: 'user' }, text: 'hi' } } },
    });
  }
  await new Promise((tick) => { setTimeout(tick, 100); });
  return { anaClient, benClient };
}

/** What a listing answered, as a client reads it. */
type Listing = { items: { resource: string }[]; nextCursor?: string };

it('answers only the sessions the caller owns, when it asks for its own', async () => {
  const { anaClient, benClient } = await twoOwners();
  const mine = await anaClient.handle({
    method: 'listSessions',
    params: { channel: ROOT, _meta: { 'ahpd.owner': 'me' } },
  }) as Listing;
  expect(mine.items.map((row) => row.resource).sort()).toEqual(['ahp-session:/ana-one', 'ahp-session:/ana-two']);
  const theirs = await benClient.handle({
    method: 'listSessions',
    params: { channel: ROOT, _meta: { 'ahpd.owner': 'me' } },
  }) as Listing;
  expect(theirs.items.map((row) => row.resource)).toEqual(['ahp-session:/ben-one']);
});

it('answers every session when no owner is asked for', async () => {
  const { anaClient } = await twoOwners();
  const listed = await anaClient.handle({ method: 'listSessions', params: { channel: ROOT } }) as Listing;
  expect(listed.items.map((row) => row.resource).sort())
    .toEqual(['ahp-session:/ana-one', 'ahp-session:/ana-two', 'ahp-session:/ben-one']);
});

it('pages a filtered listing on the filtered rows', async () => {
  const { anaClient } = await twoOwners();
  const first = await anaClient.handle({
    method: 'listSessions',
    params: { channel: ROOT, _meta: { 'ahpd.owner': 'me' }, limit: 1 },
  }) as Listing;
  expect(first.items).toHaveLength(1);
  expect(first.nextCursor).toBeDefined();
  const second = await anaClient.handle({
    method: 'listSessions',
    params: { channel: ROOT, _meta: { 'ahpd.owner': 'me' }, limit: 1, cursor: first.nextCursor },
  }) as Listing;
  expect(second.items).toHaveLength(1);
  // The second page is the other row she owns, and it is the last one.
  expect(second.nextCursor).toBeUndefined();
  const seen = [...first.items, ...second.items].map((row) => row.resource).sort();
  expect(seen).toEqual(['ahp-session:/ana-one', 'ahp-session:/ana-two']);
});

it('refuses an owner filter that is not me', async () => {
  const { anaClient } = await twoOwners();
  await expect(anaClient.handle({
    method: 'listSessions',
    params: { channel: ROOT, _meta: { 'ahpd.owner': 'team:x' } },
  })).rejects.toMatchObject({ code: -32602 });
});

const reserved: SessionCreation = { phase: 'reserved', initialPrompt: 'pending', prompt: 'hello', instructions: ['be brief'] };

it('keeps a creation in the row, and reads it back on a reopen', async () => {
  const dir = join(root, 'sessions');
  const store = fileSessions({ dir });
  store.setCreation('a', reserved);
  await store.commit('a');
  expect((row(dir, 'a') as { creation: unknown }).creation).toEqual(reserved);
  store.close?.();
  const again = fileSessions({ dir });
  expect(again.creation('a')).toEqual(reserved);
  again.setCreation('a', { ...reserved, phase: 'complete', initialPrompt: 'settled' });
  await again.commit('a');
  // Fork (#37472): one writer per folder, so the reopen follows the close.
  again.close?.();
  expect(fileSessions({ dir }).creation('a')).toMatchObject({ phase: 'complete', initialPrompt: 'settled' });
});

it('keeps a creation in memory, and commits at once', async () => {
  const store = memorySessions();
  store.setCreation('a', reserved);
  await store.commit('a');
  expect(store.creation('a')).toEqual(reserved);
  store.setCreation('a', undefined);
  expect(store.creation('a')).toBeUndefined();
  expect(store.sessions()).toEqual([]);
});

// Fork (#38120, @dev/6 adc64b0b): a resume launches from the stored plugins and model config, so a malformed one
// damages the row instead of reaching the launch. The valid control loads.
it('reads a creation with a malformed captured plugin or a nested model config value as damaged', () => {
  const dir = join(root, 'sessions');
  mkdirSync(dir, { recursive: true });
  const creation = {
    phase: 'reserved', initialPrompt: 'none',
    customizations: [{ type: 'plugin', id: 'local', uri: 'file:///fixture/plugin', name: 'Local', load: { kind: 'loaded' } }],
    model: { id: 'echo', config: { verbosity: 'brief' } },
  };
  const rows: Record<string, unknown> = {
    valid: creation,
    plugin: { ...creation, customizations: [{ id: 'local', uri: 'file:///fixture/plugin' }] },
    model: { ...creation, model: { id: 'echo', config: { verbosity: { value: 'brief' } } } },
  };
  for (const [id, stored] of Object.entries(rows)) {
    writeFileSync(join(dir, `${id}.json`), JSON.stringify({ version: 1, id, owner: 'user:fixture', creation: stored }));
  }
  const store = fileSessions({ dir, onProblem: () => {} });
  expect(store.creation('valid')).toEqual(creation);
  expect(store.creation('plugin')).toBeUndefined();
  expect(store.creation('model')).toBeUndefined();
  expect([...(store.damaged?.().keys() ?? [])].sort()).toEqual(['model', 'plugin']);
  store.close?.();
});

it('reads a row with a creation it cannot read as damaged', () => {
  const dir = join(root, 'sessions');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'a.json'), JSON.stringify({ version: 1, id: 'a', creation: { phase: 'soon', initialPrompt: 'none' } }));
  const store = fileSessions({ dir, onProblem: () => {} });
  expect(store.damaged?.().get('a')).toContain('creation');
  expect(store.creation('a')).toBeUndefined();
});

it('rejects a refused commit, keeps the change and still writes the other rows', async () => {
  const dir = join(root, 'sessions');
  const said: string[] = [];
  const store = fileSessions({ dir, onProblem: (message) => said.push(message) });
  store.setCreation('a', reserved);
  store.setFlags('b', READ);
  // A folder where the file goes, with something in it: the write cannot replace it.
  mkdirSync(join(dir, 'a.json', 'held'), { recursive: true });
  await expect(store.commit('a')).rejects.toThrow('Could not write');
  expect(store.creation('a')).toEqual(reserved);
  expect(row(dir, 'b')).toMatchObject({ flags: READ });
  rmSync(join(dir, 'a.json'), { recursive: true, force: true });
  await store.commit('a');
  expect((row(dir, 'a') as { creation: unknown }).creation).toEqual(reserved);
});

it('rejects a commit of a damaged row and leaves its file', async () => {
  const dir = join(root, 'sessions');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'a.json'), 'broken');
  const store = fileSessions({ dir, onProblem: () => {} });
  store.setCreation('a', reserved);
  await expect(store.commit('a')).rejects.toThrow('left as it is');
  expect(readFileSync(join(dir, 'a.json'), 'utf8')).toBe('broken');
});
