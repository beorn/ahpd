import { loggerOf } from '../src/log.js';
import { AhpErrorCodes } from '@microsoft/agent-host-protocol';
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, expect, it, vi } from 'vitest';
import { idOf, uriFor } from '../src/sessions/catalog.js';
import { ROOT } from '../src/host.js';
import { foldHostOptions, pluginHost } from '../src/plugins/plugins.js';
import { fileSessions, memorySessions } from '../src/sessions/sessions.js';
import { sdkVersion } from '../src/version.js';
import {
  claude, createHost, echo, machine, resetSdk, sdk,
} from './support/host.js';
import {
  directory, hello, peer, signIn,
} from './users-gate-helpers.js';
import type { Agent, Start } from '../src/types/agent.js';
import type { AgentOwner } from '../src/types/agents.js';
import type { HostOptions } from '../src/types/host.js';
import type { LoaderContext } from '../src/types/plugin.js';
import type { Grant } from '../src/types/users.js';
import { WAIT_MS } from '../../../tools/wait.ts';
import { WORK } from './support/work.js';

vi.mock('@anthropic-ai/claude-agent-sdk', async () => (await import('./support/claude-sdk.js')).fake);

beforeEach(resetSdk);

/*
 * A plugin starting a session for somebody.
 *
 * A backend a plugin registers runs turns for whoever is at the keyboard, and a
 * plugin whose own work needs a session - a bot, a machine that has to be talked
 * to - has nobody to be. This is the seam: the plugin names an owner, its host
 * starts the session as that owner taking the steps an automation's run takes,
 * and everything the host already asks of work started for a person is asked
 * here too.
 */

const DIR = WORK;

/** The context every plugin in this repository is handed, without a daemon. */
const context = (): LoaderContext => ({
  path: DIR, paths: [DIR], version: sdkVersion(), hostName: 'test', configDir: DIR, log: loggerOf(() => {}), say: () => {},
});

/** Yield between looks until `done` says so, so a fast run is not timed by ticks. */
const until = async (done: () => boolean, what: string, ms = WAIT_MS): Promise<void> => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (done()) return;
    await new Promise((r) => { setTimeout(r, 1); });
  }
  throw new Error(`${what} never happened in ${ms} ms`);
};

/** A client signed in as `who`, which is what puts them in the host's book. */
async function open(host: ReturnType<typeof createHost>, who: string) {
  const client = host.accept(peer());
  await hello(client, who);
  await signIn(client, who);
  return client;
}

/**
 * One host, one plugin that starts sessions, and the sessions it starts.
 *
 * The plugin is folded into the host the way the loader folds it, rather than
 * being handed a host built by hand: `startSession` reaches a live host through
 * the contribution, so a version of this that skipped the fold would be testing
 * something no daemon does.
 */
function starting(tokens: Record<string, Grant[]> | undefined, over: Partial<HostOptions> = {}) {
  const sessions = over.sessions ?? memorySessions();
  const { host: plugin, contribution } = pluginHost('bots', context(), { sessions: () => sessions });
  const base: HostOptions = {
    path: DIR,
    agents: [claude({ paths: [DIR] })],
    ...machine(),
    sessions,
    ...(tokens === undefined ? {} : { users: directory(tokens) }),
    ...over,
  };
  const { options, problems } = foldHostOptions(base, [contribution]);
  const host = createHost(options);
  return { plugin, host, sessions, problems };
}

/** The same, with the one person these cases are about already signed in. */
const startingWith = async (tokens: Record<string, Grant[]>, who: string, over: Partial<HostOptions> = {}) => {
  const made = starting(tokens, over);
  const client = await open(made.host, who);
  return { ...made, client };
};

/** The refusal, or the result, whichever the host answered with. */
const refused = async (one: Promise<unknown>) => one.then(
  () => undefined,
  (error: { code?: number; message: string; data?: unknown }) => ({
    code: error.code, message: error.message, data: error.data,
  }),
);

it('starts a session for an owner, and it is theirs', async () => {
  const { plugin, host, sessions } = starting({ soft: ['session:*'] });
  const client = await open(host, 'soft');

  const uri = await plugin.startSession({ owner: 'user:soft', prompt: 'Say hello to the bot' });

  // Whose it is, recorded the way every other owned session is: the host opened
  // it as `forWhom` of the owner, which is what a resume and a charge read.
  expect(sessions.owner(idOf(uri))).toBe('user:soft');

  // And it is in the catalogue a client of theirs reads, which is the half that
  // makes it a session they have rather than one that merely exists.
  const listed = await client.handle({ method: 'listSessions', params: { channel: ROOT } }) as {
    items: { resource: string }[];
  };
  expect(listed.items.map((one) => one.resource)).toContain(uri);

  // The prompt is the first turn: a session nobody has said anything in is a
  // session that does nothing, which is the whole reason a plugin asks.
  await until(() => sdk.said.some((line) => line.includes('Say hello to the bot')), 'the first turn');
});

it('refuses an owner who may not create a session, in the client\'s own words', async () => {
  const { plugin, client } = await startingWith({ soft: ['session:list'] }, 'soft');

  /*
   * The same question a client is asked at the door, and the same answer: a
   * plugin may not start work the person it is for could not start themselves,
   * and a refusal a client branches on has to read the same whichever door the
   * work came through.
   */
  const fromPlugin = await refused(plugin.startSession({ owner: 'user:soft', prompt: 'Say hello' }));
  const fromClient = await refused(client.handle({
    method: 'createSession', params: { channel: 'ahp-session:/mine', provider: 'claude' },
  }));
  expect(fromPlugin).toEqual(fromClient);
  expect(fromPlugin?.code).toBe(-32009);
});

/**
 * A backend that says when it was spawned, so the door and the spawn can be
 * ordered. Echo rather than the fake Claude, because the case is about when the
 * backend was asked rather than what it did.
 */
const watched = (order: string[]): Agent => {
  const base = echo({ path: DIR, pace: 0 });
  return {
    ...base,
    provider: 'watched',
    create: (start: Start) => { order.push('spawn'); return base.create(start); },
  };
};

it('names the session once, with the URI it answers, before the backend spawns', async () => {
  const order: string[] = [];
  const dir = join(DIR, `creation-${crypto.randomUUID()}`);
  const store = fileSessions({ dir });
  const base = watched(order);
  let reservedChat: string | undefined;
  const agent: Agent = { ...base, create: (start) => {
    const saved = JSON.parse(readFileSync(join(dir, `${encodeURIComponent(idOf(start.uri))}.json`), 'utf8'));
    expect(saved.creation.phase).toBe('admitted');
    expect(start.chatUri).toBe(reservedChat);
    return base.create(start);
  } };
  const { plugin, host } = await startingWith({ soft: ['session:create'] }, 'soft', { agents: [agent], sessions: store });
  const seen: string[] = [];

  const uri = await plugin.startSession({ owner: 'user:soft', provider: 'watched', prompt: 'Say hello' }, (one) => {
    order.push('named');
    seen.push(one);
    const saved = JSON.parse(readFileSync(join(dir, `${encodeURIComponent(idOf(one))}.json`), 'utf8'));
    expect(saved.owner).toBe('user:soft');
    expect(saved.provider).toBe('watched');
    expect(saved.creation).toEqual({ phase: 'reserved', initialPrompt: 'pending', prompt: 'Say hello' });
    reservedChat = saved.chats.find((chat: { default?: boolean }) => chat.default === true).uri;
  });

  // The URI the start answers is the one the plugin was told, and it was told
  // before anything was made: the tool list the backend is spawned with is the
  // one built during `isolated`, which is after this.
  expect(seen).toEqual([uri]);
  expect(order).toEqual(['named', 'spawn']);
  expect(JSON.parse(readFileSync(join(dir, `${encodeURIComponent(idOf(uri))}.json`), 'utf8')).creation.phase).toBe('complete');
  await host.close();
});

it.each(['reserved', 'admitted'] as const)('starts no backend when the %s row commit fails', async (phase) => {
  const order: string[] = [];
  const store = memorySessions();
  const failure = new Error(`cannot commit ${phase}`);
  const failing = { ...store, commit: async (id: string) => {
    if (store.creation(id)?.phase === phase) throw failure;
    await store.commit(id);
  } };
  const { plugin } = await startingWith({ soft: ['session:create'] }, 'soft', { agents: [watched(order)], sessions: failing });
  await expect(plugin.startSession({ owner: 'user:soft', provider: 'watched' }, () => { order.push('named'); })).rejects.toBe(failure);
  expect(order).toEqual(phase === 'reserved' ? [] : ['named']);
});

it.each(['sync', 'async'] as const)('refuses creation before backend spawn when the %s mapping callback fails', async (mode) => {
  const order: string[] = [];
  const { plugin } = await startingWith({ soft: ['session:create'] }, 'soft', { agents: [watched(order)] });
  const failure = new Error('mapping was not committed');
  // The rejected promise is observed here as well so the old implementation's
  // ignored callback is a failed assertion, not an unrelated unhandled rejection.
  const rejected = Promise.reject(failure);
  void rejected.catch(() => {});
  await expect(plugin.startSession({ owner: 'user:soft', provider: 'watched' }, () => {
    order.push('named');
    if (mode === 'sync') throw failure;
    return rejected;
  })).rejects.toBe(failure);
  expect(order).toEqual(['named']);
});

it('awaits the mapping callback before the backend spawns', async () => {
  const order: string[] = [];
  const { plugin } = await startingWith({ soft: ['session:create'] }, 'soft', { agents: [watched(order)] });
  const uri = await plugin.startSession({ owner: 'user:soft', provider: 'watched' }, async () => {
    order.push('named');
    await new Promise<void>((resolve) => { setImmediate(resolve); });
    order.push('mapped');
  });
  expect(uri).toMatch(/^ahp-session:\//);
  expect(order).toEqual(['named', 'mapped', 'spawn']);
});

it.each(['admission', 'backend', 'legacy backend'])('resumes a plugin-owned start on disk after a failure at %s', async (point) => {
  const dir = join(DIR, `restart-${crypto.randomUUID()}`);
  const store = fileSessions({ dir });
  const owner = 'plugin:bots';
  const restart = point === 'admission' ? `${dir}-snapshot` : dir;
  const failure = new Error('interrupted start');
  const commit = store.commit.bind(store);
  store.commit = async (id) => {
    await commit(id);
    if (point === 'admission' && store.creation(id)?.phase === 'admitted') {
      // Preserve the committed bytes before graceful shutdown can roll them back.
      const file = `${encodeURIComponent(id)}.json`;
      mkdirSync(restart);
      copyFileSync(join(dir, file), join(restart, file));
      throw failure;
    }
  };
  const create = vi.fn(() => { throw failure; });
  // With a users directory the host has already stored a null billing scope before reservation.
  const first = starting(undefined, { sessions: store, agents: [{ ...watched([]), promptStart: 'reported', create }] });
  let uri = '';
  try {
    await expect(first.plugin.startSession({ owner, provider: 'watched', workingDirectory: DIR }, (one) => {
      uri = one;
    })).rejects.toThrow('interrupted start');
    expect(create).toHaveBeenCalledTimes(point === 'admission' ? 0 : 1);
  } finally { await first.host.close(); }

  const id = idOf(uri);
  const path = join(restart, `${id}.json`);
  const saved = JSON.parse(readFileSync(path, 'utf8'));
  expect(saved.uri).toBe(uri);
  if (point === 'legacy backend') {
    delete saved.uri;
    writeFileSync(path, JSON.stringify(saved));
  }
  const order: string[] = [];
  const next = starting(undefined, { sessions: fileSessions({ dir: restart }), agents: [watched(order)] });
  try {
    expect(next.sessions.creation(id)).toEqual({ phase: 'admitted', initialPrompt: 'none' });
    expect(next.sessions.uri?.(id)).toBe(uri);
    const chat = next.sessions.chats(id)[0]?.uri;
    expect(await next.plugin.sessionOwner(uri)).toBe(owner);
    await expect(next.plugin.startSession({ owner: 'plugin:other', resume: uri })).rejects.toThrow();
    expect(await next.plugin.startSession({ owner, resume: uri })).toBe(uri);
    expect(await next.plugin.startSession({ owner, resume: uri })).toBe(uri);
    expect(next.sessions.chats(id)[0]?.uri).toBe(chat);
    expect(next.sessions.creation(id)).toEqual({ phase: 'complete', initialPrompt: 'none' });
    expect(order).toEqual(['spawn']);
  } finally { await next.host.close(); }
});

it('recovers only an unambiguous silent plugin reservation missing its name on disk', async () => {
  const dir = join(DIR, `legacy-${crypto.randomUUID()}`);
  mkdirSync(dir, { recursive: true });
  const owner = 'plugin:bots';
  const saved = (ambiguous: boolean) => {
    const id = crypto.randomUUID();
    const chat = { uri: `ahp-chat:/${crypto.randomUUID()}`, default: true, neverSpoken: true, backendId: id };
    const row = {
      version: 1, id, owner, provider: 'watched', config: {},
      creation: { phase: 'admitted', initialPrompt: 'none' },
      chats: ambiguous ? [chat, { ...chat, uri: `ahp-chat:/${crypto.randomUUID()}` }] : [chat],
    };
    writeFileSync(join(dir, `${id}.json`), JSON.stringify(row));
    return uriFor(id);
  };
  const other = saved(true);
  const uri = saved(false);
  const order: string[] = [];
  const { host, plugin } = starting(undefined, { sessions: fileSessions({ dir }), agents: [watched(order)] });
  try {
    await expect(plugin.sessionOwner(other)).rejects.toThrow('no canonical URI');
    await expect(plugin.startSession({ owner, resume: other })).rejects.toThrow('exact owned creation');
    await expect(plugin.startSession({ owner: 'plugin:other', resume: uri })).rejects.toThrow('exact owned creation');
    await expect(plugin.startSession({ owner, resume: `watched:/${idOf(uri)}` })).rejects.toThrow('exact owned creation');
    expect(order).toEqual([]);
    expect(await plugin.sessionOwner(uri)).toBe(owner);
    expect(await plugin.startSession({ owner, resume: uri })).toBe(uri);
    expect(await plugin.startSession({ owner, resume: uri })).toBe(uri);
    expect(order).toEqual(['spawn']);
  } finally { await host.close(); }
  const reopened = fileSessions({ dir });
  try {
    expect(reopened.uri?.(idOf(uri))).toBe(uri);
    expect(reopened.creation(idOf(uri))).toEqual({ phase: 'complete', initialPrompt: 'none' });
    expect(reopened.uri?.(idOf(other))).toBeUndefined();
  } finally { reopened.close?.(); }
});

it('resumes the same reservation after a lost mapping acknowledgment', async () => {
  const order: string[] = [];
  const { plugin, sessions } = await startingWith({ soft: ['session:create'] }, 'soft', { agents: [watched(order)] });
  let mapped = '';
  const failure = new Error('mapping acknowledgment lost');
  await expect(plugin.startSession({ owner: 'user:soft', provider: 'watched', title: 'Original request' }, (uri) => {
    mapped = uri;
    throw failure;
  })).rejects.toBe(failure);
  const chat = sessions.chats(idOf(mapped))[0]?.uri;
  expect(chat).toBeTypeOf('string');
  expect(await plugin.startSession({ owner: 'user:soft', resume: mapped })).toBe(mapped);
  expect(sessions.chats(idOf(mapped))[0]?.uri).toBe(chat);
  expect(sessions.customTitle?.(idOf(mapped))).toBe('Original request');
  expect(order).toEqual(['spawn']);
});

it('serializes two recoverers behind the original naming callback', async () => {
  const order: string[] = [];
  const { plugin } = await startingWith({ soft: ['session:create'] }, 'soft', { agents: [watched(order)] });
  const gate = Promise.withResolvers<void>();
  let mapped = '';
  const original = plugin.startSession({ owner: 'user:soft', provider: 'watched' }, async (uri) => {
    mapped = uri;
    await gate.promise;
  });
  await until(() => mapped !== '', 'reservation naming');
  const recovering = [plugin.startSession({ owner: 'user:soft', resume: mapped }), plugin.startSession({ owner: 'user:soft', resume: mapped })];
  expect(order).toEqual([]);
  gate.resolve();
  expect(await Promise.all([original, ...recovering])).toEqual([mapped, mapped, mapped]);
  expect(order).toEqual(['spawn']);
});

it('keeps the authoritative backend binding before a recovered provider opens', async () => {
  const store = memorySessions();
  const base = watched([]);
  const agent: Agent = { ...base, create: (start) => {
    expect(store.chats(idOf(start.uri))[0]?.backendId).toBe('authoritative-native');
    return base.create(start);
  } };
  const { plugin } = await startingWith({ soft: ['session:create'] }, 'soft', { agents: [agent], sessions: store });
  let uri = '';
  await expect(plugin.startSession({ owner: 'user:soft', provider: 'watched' }, (named) => {
    uri = named;
    throw new Error('lost acknowledgment');
  })).rejects.toThrow('lost acknowledgment');
  const id = idOf(uri);
  store.setCreation(id, { ...store.creation(id)!, phase: 'admitted' });
  store.setChats(id, store.chats(id).map((chat) => ({ ...chat, backendId: 'authoritative-native' })));
  expect(await plugin.startSession({ owner: 'user:soft', resume: uri })).toBe(uri);
});

// #49011: OpenCode answers a load of a session it no longer holds with JSON-RPC invalid params
// (-32602) and `Invalid params: session not found: <backend id>`. A resume that meets it is a
// session-not-found refusal naming the session and its backend id, not an internal error whose
// message is the only place the id appears.
it('refuses a resume whose backend says the session is gone with its code and the session', async () => {
  const dir = join(DIR, `opencode-gone-${crypto.randomUUID()}`);
  const owner = 'user:soft';
  const first = await startingWith({ soft: ['session:create'] }, 'soft', { agents: [watched([])], sessions: fileSessions({ dir }) });
  let uri = '';
  try {
    uri = await first.plugin.startSession({ owner, provider: 'watched' });
  } finally { await first.host.close(); }

  const store = fileSessions({ dir });
  const id = idOf(uri);
  store.setChats(id, store.chats(id).map((chat) => ({ ...chat, backendId: 'ses_testbackend12345' })));
  const base = watched([]);
  const gone: Agent = {
    ...base,
    transcript: async (asked) => {
      throw Object.assign(new Error(`Invalid params: session not found: ${asked}`), { code: -32602 });
    },
  };
  const next = await startingWith({ soft: ['session:create'] }, 'soft', { agents: [gone], sessions: store });
  try {
    expect(await refused(next.plugin.startSession({ owner, resume: uri }))).toEqual({
      code: AhpErrorCodes.SessionNotFound,
      message: `Session not found: ${uri} (watched backend session ses_testbackend12345)`,
      data: { session: uri, backendId: 'ses_testbackend12345' },
    });
  } finally { await next.host.close(); }
});

it('rejects a naming callback awaiting its own reservation resume', async () => {
  const order: string[] = [];
  const { plugin } = await startingWith({ soft: ['session:create'] }, 'soft', { agents: [watched(order)] });
  await expect(plugin.startSession({ owner: 'user:soft', provider: 'watched' }, async (uri) => {
    await plugin.startSession({ owner: 'user:soft', resume: uri });
  })).rejects.toThrow(/own.*lifecycle/);
  expect(order).toEqual([]);
});

it('keeps its store open beyond close grace until an accepted callback settles', async () => {
  const store = memorySessions();
  const closed = vi.fn();
  store.close = closed;
  const { plugin, host } = await startingWith({ soft: ['session:create'] }, 'soft', { sessions: store });
  const gate = Promise.withResolvers<void>();
  let named = false;
  const starting = plugin.startSession({ owner: 'user:soft' }, async () => { named = true; await gate.promise; });
  const ending = starting.catch(() => undefined);
  await until(() => named, 'pending naming callback');
  vi.useFakeTimers();
  try {
    const closing = host.close();
    await vi.advanceTimersByTimeAsync(6000);
    expect(closed).not.toHaveBeenCalled();
    gate.resolve();
    await ending;
    await closing;
    expect(closed).toHaveBeenCalledOnce();
  } finally { gate.resolve(); vi.useRealTimers(); }
});

// @failure A completed initial prompt remains an uncertain admission on disk; @level l2; @consumer SessionCreation.initialPrompt.
it('durably settles the initial prompt after its actual terminal event', async () => {
  const dir = join(DIR, `prompt-settled-${crypto.randomUUID()}`);
  const store = fileSessions({ dir });
  const acknowledgment = Promise.withResolvers<void>();
  const commit = store.commit.bind(store);
  let settling = false;
  store.commit = async (id) => {
    if (store.creation(id)?.initialPrompt === 'settled') {
      settling = true;
      await acknowledgment.promise;
    }
    await commit(id);
  };
  const base = echo({ path: DIR, pace: 0 });
  let completed = false;
  const agent: Agent = { ...base, create: (start) => base.create({
    ...start,
    emit: (channel, action) => {
      start.emit(channel, action);
      if (channel === 'chat' && action.type === 'chat/turnComplete') completed = true;
    },
  }) };
  const { plugin, host } = await startingWith({ soft: ['session:create'] }, 'soft', { agents: [agent], sessions: store });
  let closing: Promise<void> | undefined;
  try {
    const uri = await plugin.startSession({ owner: 'user:soft', provider: 'echo', prompt: 'Finish this turn' });
    await until(() => completed && settling, 'initial prompt terminal event and durable acknowledgment');
    vi.useFakeTimers();
    closing = host.close();
    await vi.advanceTimersByTimeAsync(6000);
    expect(() => fileSessions({ dir })).toThrow(/already has a writer/);
    acknowledgment.resolve();
    await closing;
    vi.useRealTimers();
    const successor = fileSessions({ dir });
    try { expect(successor.creation(idOf(uri))?.initialPrompt).toBe('settled'); }
    finally { successor.close?.(); }
  } finally {
    acknowledgment.resolve();
    vi.useRealTimers();
    await (closing ?? host.close());
  }
});

it('makes no backend when the plugin\'s door rejects, and keeps the reservation', async () => {
  const order: string[] = [];
  const { plugin, sessions } = await startingWith({ soft: ['session:create'] }, 'soft', { agents: [watched(order)] });
  let named = '';

  const failure = await refused(plugin.startSession({ owner: 'user:soft', provider: 'watched', prompt: 'Say hello' }, async (one) => {
    named = one;
    throw new Error('nobody is listening');
  }));

  // The plugin never durably learned the name, so nothing ran.
  expect(failure?.message).toBe('nobody is listening');
  expect(order).toEqual([]);
  expect(sessions.creation(idOf(named))).toMatchObject({ phase: 'reserved', initialPrompt: 'pending', prompt: 'Say hello' });
  // And the owner of that reservation is still answered, without a restore.
  expect(await plugin.sessionOwner(named)).toBe('user:soft');
  expect(await plugin.sessionOwner(`${named}x`)).toBeUndefined();
});

it('waits for a door that answers a promise before it makes a backend', async () => {
  const order: string[] = [];
  const { plugin } = await startingWith({ soft: ['session:create'] }, 'soft', { agents: [watched(order)] });

  await plugin.startSession({ owner: 'user:soft', provider: 'watched', prompt: 'Say hello' }, async () => {
    await new Promise((done) => { setTimeout(done, 20); });
    order.push('saved');
  });

  expect(order).toEqual(['saved', 'spawn']);
});

it('keeps the session reserved and on disk while the door runs, and complete after the start', async () => {
  const { plugin, sessions } = await startingWith({ soft: ['session:create'] }, 'soft', { agents: [watched([])] });
  const seen: unknown[] = [];

  const uri = await plugin.startSession({ owner: 'user:soft', provider: 'watched', prompt: 'Say hello', instructions: ['be brief'] }, (one) => {
    seen.push(sessions.creation(idOf(one)), sessions.owner(idOf(one)), sessions.uri?.(idOf(one)));
  });

  expect(seen).toEqual([
    { phase: 'reserved', initialPrompt: 'pending', prompt: 'Say hello', instructions: ['be brief'] },
    'user:soft',
    uri,
  ]);
  expect(sessions.creation(idOf(uri))?.phase).toBe('complete');
  // The prompt was sent, and its turn ending settles it.
  expect(['admitted', 'settled']).toContain(sessions.creation(idOf(uri))?.initialPrompt);
  await until(() => sessions.creation(idOf(uri))?.initialPrompt === 'settled', 'the first prompt settling');
});

it('keeps a start with no prompt as none', async () => {
  const { plugin, sessions } = await startingWith({ soft: ['session:create'] }, 'soft');
  const uri = await plugin.startSession({ owner: 'user:soft' });
  expect(sessions.creation(idOf(uri))).toEqual({ phase: 'complete', initialPrompt: 'none' });
});

it('finishes a reserved session under the same URI, with one backend and one first prompt', async () => {
  const order: string[] = [];
  const { plugin, sessions } = await startingWith({ soft: ['session:create'] }, 'soft', { agents: [watched(order)] });
  let uri = '';
  await refused(plugin.startSession({ owner: 'user:soft', provider: 'watched', prompt: 'Say hello' }, (one) => {
    uri = one;
    throw new Error('crashed');
  }));
  expect(order).toEqual([]);

  const again = await plugin.startSession({ owner: 'user:soft', resume: uri });

  expect(again).toBe(uri);
  expect(order).toEqual(['spawn']);
  expect(sessions.creation(idOf(uri))?.phase).toBe('complete');
  // A second resume of a complete session answers the URI and starts nothing.
  expect(await plugin.startSession({ owner: 'user:soft', resume: uri })).toBe(uri);
  await until(() => sessions.creation(idOf(uri))?.initialPrompt === 'settled', 'the first prompt settling');
  expect(await plugin.startSession({ owner: 'user:soft', resume: uri })).toBe(uri);
  expect(order).toEqual(['spawn']);
});

it('sends the first prompt once when a resume finishes a start', async () => {
  const { plugin } = await startingWith({ soft: ['session:create'] }, 'soft');
  let uri = '';
  await refused(plugin.startSession({ owner: 'user:soft', prompt: 'Say resumed hello' }, (one) => {
    uri = one;
    throw new Error('crashed');
  }));
  await plugin.startSession({ owner: 'user:soft', resume: uri });
  await plugin.startSession({ owner: 'user:soft', resume: uri });
  await until(() => sdk.said.some((line) => line.includes('Say resumed hello')), 'the first turn');
  expect(sdk.said.filter((line) => line.includes('Say resumed hello'))).toHaveLength(1);
});

it('never sends a first prompt the row says may have gone', async () => {
  const { plugin, sessions } = await startingWith({ soft: ['session:create'] }, 'soft');
  let uri = '';
  await refused(plugin.startSession({ owner: 'user:soft', prompt: 'Say gone hello' }, (one) => {
    uri = one;
    throw new Error('crashed');
  }));
  // A crash after the host wrote `admitted` and before it knew the send landed.
  sessions.setCreation(idOf(uri), { ...sessions.creation(idOf(uri))!, phase: 'admitted', initialPrompt: 'admitted' });

  expect(await plugin.startSession({ owner: 'user:soft', resume: uri })).toBe(uri);
  expect(sdk.said.some((line) => line.includes('Say gone hello'))).toBe(false);
});

it('refuses a resume by anyone but the owner, and by a plugin for a URI it never reserved', async () => {
  const { plugin, host, sessions } = await startingWith({ soft: ['session:create'], ben: ['session:create'] }, 'soft');
  await open(host, 'ben');
  let uri = '';
  await refused(plugin.startSession({ owner: 'user:soft', prompt: 'Say hello' }, (one) => {
    uri = one;
    throw new Error('crashed');
  }));

  const other = await refused(plugin.startSession({ owner: 'user:ben', resume: uri }));
  const unknown = await refused(plugin.startSession({ owner: 'user:soft', resume: 'ahp-session:/never' }));
  // Fork (#39008): the typed OWNED_CREATION_NOT_FOUND (-32013), one answer for both.
  expect(other?.code).toBe(-32013);
  expect(unknown?.code).toBe(-32013);
  expect(sessions.creation(idOf(uri))?.phase).toBe('reserved');
});

it('refuses a resume that carries more than its owner and its URI, or a door', () => {
  const { plugin } = starting({ soft: ['session:create'] });

  expect(() => plugin.startSession({ owner: 'user:soft', resume: 'ahp-session:/a', prompt: 'more' } as never))
    .toThrow(/owner and resume only/);
  expect(() => plugin.startSession({ owner: 'user:soft', resume: 'ahp-session:/a' }, () => {}))
    .toThrow(/no door for a session that already has its name/);
  expect(() => plugin.startSession({ owner: 'user:soft', resume: '' } as never)).toThrow(/the exact URI/);
});

it('makes one session when a resume comes while the original start is still in its door', async () => {
  const order: string[] = [];
  const { plugin } = await startingWith({ soft: ['session:create'] }, 'soft', { agents: [watched(order)] });
  let release: () => void = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  let named = '';
  const origin = plugin.startSession({ owner: 'user:soft', provider: 'watched', prompt: 'Say hello' }, async (one) => {
    named = one;
    await held;
  });
  await until(() => named !== '', 'the door being called');

  const resumed = plugin.startSession({ owner: 'user:soft', resume: named });
  await new Promise((done) => { setTimeout(done, 30); });
  expect(order).toEqual([]);
  release();

  expect(await origin).toBe(named);
  expect(await resumed).toBe(named);
  expect(order).toEqual(['spawn']);
});

it('refuses a door that is not a function, at the boundary', () => {
  const { plugin } = starting({ soft: ['session:create'] });

  expect(() => plugin.startSession({ owner: 'user:soft' }, 'nobody' as never))
    .toThrow(/plugin bots: startSession needs the door to be a function to call with the session's URI, or nothing/);
});

it('asks for computer:write when the config names a source, as a run does', async () => {
  // Named the way an automation names one and a client names one: a source is a
  // machine made for this session, and making one is the grant.
  const asking = { owner: 'user:soft' as const, config: { computer: 'store:code' }, prompt: 'Say hello' };

  const asking_ = await startingWith({ soft: ['session:create'] }, 'soft');
  expect(await refused(asking_.plugin.startSession(asking)))
    .toMatchObject({ code: -32009, message: 'soft may not computer:write here' });

  // And held, the same call gets past that question: what stops it then names
  // the machine rather than the person, which is what says the two are not the
  // same refusal.
  const granted = await startingWith({ soft: ['session:create', 'computer:*'] }, 'soft');
  const stopped = await refused(granted.plugin.startSession(asking));
  expect(stopped?.message).toContain('store:code');
});

/*
 * A chat a plugin starts inside a session it already has.
 *
 * A bot wakes to answer somebody and says what it has to say in a chat of that
 * session - a Back chat may run a harness the Front does not - so the seam is
 * a chat by name, on a backend by name, with that backend's config.
 */

/**
 * A second backend, recording every chat it is asked to start.
 *
 * Echo rather than the fake Claude: the point of the case is which agent the
 * chat went to, and a backend that records its own start says that without a
 * turn having to run. `voice` is a key of its own, so what a config was
 * checked against can be told apart.
 */
const other = (starts: Start[]): Agent => {
  const base = echo({ path: DIR, pace: 0 });
  return {
    ...base,
    provider: 'other',
    schema: () => {
      const schema = base.schema();
      const properties = { ...(schema.properties as Record<string, Record<string, unknown>>) };
      properties.voice = { type: 'string', title: 'Voice' };
      return { ...schema, properties };
    },
    create: (start: Start) => { starts.push(start); return base.create(start); },
  };
};

/*
 * The backend these cases run on, owned by the person at the keyboard.
 *
 * A record of one's own is an agent a person may use without `session:write`,
 * and that is what these cases need: a host agent takes `session:write` to be
 * started on, and that grant covers a chat's group as well, because a chat's
 * groups are the session's - so a role holding it can never be one that may not
 * add a chat.
 */
const OWN = new Map<string, AgentOwner>([['claude', 'user:soft'], ['other', 'user:soft']]);

/** One session the person started, which the plugin then adds a chat to. */
const started = async (
  client: ReturnType<ReturnType<typeof createHost>['accept']>, name = 'back',
): Promise<string> => {
  // A machine of the session's own and a key its own backend declares: what
  // reaches a chat of another backend and what must not is read off these.
  await client.handle({
    method: 'createSession',
    params: { channel: `ahp-session:/${name}`, provider: 'claude', config: { computer: '', permissionMode: 'plan' } },
  });
  return `ahp-session:/${name}`;
};

it('starts a chat on the backend the plugin names, with that backend\'s config', async () => {
  const starts: Start[] = [];
  const { plugin, client } = await startingWith({ soft: ['session:create', 'session:read', 'chat:create'] }, 'soft', {
    agents: [claude({ paths: [DIR] }), other(starts)],
    agentOwners: () => OWN,
  });
  const session = await started(client);

  const chat = await plugin.startChat(session, { provider: 'other', config: { voice: 'loud' }, prompt: 'Say hello' });
  expect(chat).toMatch(/^ahp-chat:\/[0-9a-f-]+$/);

  // Started on the backend it named, handed the config it asked for.
  expect(starts).toHaveLength(1);
  expect(starts[0]?.settings).toMatchObject({ voice: 'loud' });
  /*
   * The session's machine reaches the chat, because no backend owns
   * `computer`, and the session backend's own key does not: `permissionMode`
   * is Claude's, and means nothing to a harness asked for this chat.
   */
  expect(starts[0]?.settings.computer).toBe('');
  expect(starts[0]?.settings).not.toHaveProperty('permissionMode');

  // The chat is one of the session's, and the session is still Claude's.
  const snapshot = (await client.handle({ method: 'subscribe', params: { channel: session } }) as {
    snapshot: { state: { provider?: string; chats: { resource: string }[] } };
  }).snapshot;
  expect(snapshot.state.provider).toBe('claude');
  expect(snapshot.state.chats.map((one) => one.resource)).toContain(chat);
});

it('refuses a chat the session\'s owner may not create, in the client\'s own words', async () => {
  const { plugin, client } = await startingWith({ soft: ['session:create', 'session:read'] }, 'soft', {
    agentOwners: () => OWN,
  });
  const session = await started(client);

  /*
   * The same question a client is asked at the door, and the same answer: a
   * plugin may not add a chat the person the session belongs to could not have
   * added themselves. The session was made and the chat was not.
   */
  const fromPlugin = await refused(plugin.startChat(session, { prompt: 'Say hello' }));
  const fromClient = await refused(client.handle({
    method: 'createChat', params: { channel: session, chat: 'ahp-chat:/second' },
  }));
  expect(fromPlugin).toEqual(fromClient);
  expect(fromPlugin).toMatchObject({ code: -32009, message: 'soft may not chat:create here' });
});

it('refuses a backend it does not have, and a value that backend does not take', async () => {
  const starts: Start[] = [];
  const { plugin, client } = await startingWith({ soft: ['session:create', 'session:read', 'chat:create'] }, 'soft', {
    agents: [claude({ paths: [DIR] }), other(starts)],
    agentOwners: () => OWN,
  });
  const session = await started(client);

  // A backend this host does not hold is refused rather than quietly started
  // on the session's own: the plugin asked for a harness, and did not get it.
  expect(await refused(plugin.startChat(session, { provider: 'nobody', prompt: 'Say hello' })))
    .toMatchObject({ message: 'No agent provider registered for: nobody' });

  // And a value the named backend's schema refuses, before anything starts.
  const refusedValue = await refused(plugin.startChat(session, {
    provider: 'other', config: { voice: 42 }, prompt: 'Say hello',
  }));
  expect(refusedValue?.message).toContain('voice 42 is not a value other takes');
  // Neither refusal made a chat.
  expect(starts).toHaveLength(0);
});
