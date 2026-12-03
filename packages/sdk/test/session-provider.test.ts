import { expect, describe, it } from 'vitest';
import { createHost, ROOT } from '../src/host.js';
import { chatUriFor } from '../src/host/channels.js';
import { echo } from '../../../examples/echo/agent.js';
import { idOf } from '../src/sessions/catalog.js';
import { memorySessions } from '../src/sessions/sessions.js';
import type { Agent, Start } from '../src/types/agent.js';
import type { Peer } from '../src/types/rpc.js';
import type { Session } from '../src/types/session.js';
import type { SessionStore } from '../src/types/sessions.js';
import type { Principal } from '../src/types/users.js';

/*
 * Which harness a session runs on.
 *
 * Two harnesses can read the same transcripts, so the id alone does not say
 * whose a row is or which endpoint resumes it. A transcript never says either
 * - the host picks the agent when a session is created, resumed or forked, and
 * that is the one moment it knows.
 *
 * The backend here names its own ids, which is the half a real harness gets
 * right and the example does not: the id the host chose and the id the
 * transcript is written under are one name for a created session and two for a
 * fork.
 */

const DIR = '/tmp/ahpd-provider';

const peer = (): Peer => ({
  send: () => {}, notify: () => {}, request: async () => ({}), answered: () => {}, close: () => {},
});

const settle = async (times = 40): Promise<void> => {
  for (let i = 0; i < times; i++) await new Promise((r) => { setTimeout(r, 0); });
};

/**
 * The example backend, under an id of its own choosing.
 *
 * A created session keeps the id the host gave it, because that is what a
 * Claude harness does with a UUID; a fork is written under a fresh transcript
 * id, which is the one no store would have a name for otherwise.
 */
function backend(provider = 'echo'): Agent {
  const base = echo({ path: DIR, pace: 0 });
  return {
    ...base,
    provider,
    chats: { ...base.chats, fork: true },
    create: (start: Start) => {
      const session = base.create(start);
      return {
        ...session,
        agentId: () => (start.forkAt !== undefined ? `forked-${idOf(start.chatUri)}` : `own-${idOf(start.uri)}`),
        forkPoint: () => 'the-prompt',
      };
    },
  };
}

/**
 * The example backend, under an id it names only once it has spoken.
 *
 * A real harness writes its transcript under an id it chooses while it streams
 * its first answer, not one it was handed, so a fork and a session the host
 * named itself have no id of their own until a turn has ended.
 */
function late(provider = 'echo'): Agent {
  const base = echo({ path: DIR, pace: 0 });
  return {
    ...base,
    provider,
    chats: { ...base.chats, fork: true },
    create: (start: Start) => {
      // A fork inherits turns from its source; only this chat's own completion names its new transcript.
      let namedByOwnTurn = false;
      const session = base.create({ ...start, emit: (channel, action) => {
        if (channel === 'chat' && action.type === 'chat/turnComplete') namedByOwnTurn = true;
        start.emit(channel, action);
      } });
      const named = start.forkAt !== undefined ? `forked-${idOf(start.chatUri)}` : `own-${idOf(start.uri)}`;
      return {
        ...session,
        agentId: () => (namedByOwnTurn ? named : undefined),
        forkPoint: () => 'the-prompt',
      };
    },
  };
}

const uri = 'ahp-session:/made';

/** The chat the host minted for a session, read off its state as a client reads it. */
const minted = async (client: { handle(request: unknown): Promise<unknown> }, session = uri): Promise<string> =>
  ((await client.handle({ method: 'subscribe', params: { channel: session } })) as { snapshot: { state: { defaultChat: string } } }).snapshot.state.defaultChat;

/**
 * The example backend, which keeps each chat under the id it was handed.
 *
 * A chat of a session is a conversation of its own, and this is the backend
 * half of that: the id the host names a chat by is the one its transcript is
 * kept under, so a session's chats are as many conversations as it has.
 */
function keeping(provider: string): Agent {
  const base = echo({ path: DIR, pace: 0 });
  return {
    ...base,
    provider,
    create: (start: Start): Session =>
      base.create(start.chatId === undefined ? start : { ...start, resume: start.chatId }),
  };
}
/**
 * A host on one store, with the backend behind it.
 *
 * `starts` and `who` make the connection one a plugin of the host's own holds,
 * which is what a wake from a seat comes through: the host reads the plugin to
 * answer which agent the caller's turn runs on (#38259).
 */
function serving(
  store: SessionStore,
  agents: Agent[],
  given: Peer = peer(),
  options: { starts?: Record<string, { by: string }>; who?: Principal } = {},
) {
  const host = createHost({ path: DIR, agents, sessions: store, ...(options.starts === undefined ? {} : { agentStarts: options.starts }) });
  const client = host.accept(given, options.who);
  void (async () => {
    await client.handle({
      method: 'initialize',
      params: { clientId: 'probe', protocolVersions: ['0.9.0'], initialSubscriptions: [ROOT] },
    });
  })();
  return { host, client };
}

/** Say something to a chat, and wait for the turn to be over. */
async function talk(client: ReturnType<typeof serving>['client'], channel: string, turnId: string): Promise<void> {
  client.handle({
    method: 'dispatchAction',
    params: { channel, action: { type: 'chat/turnStarted', turnId, startedAt: new Date().toISOString(), message: { text: 'hi', origin: { kind: 'user' } } } },
  });
  await settle();
}

/** The store, with a record of every provider row written to it. */
function counting(): SessionStore & { writes: string[] } {
  const store = memorySessions();
  const writes: string[] = [];
  return {
    ...store,
    writes,
    setProvider: (id, value) => {
      writes.push(id);
      store.setProvider(id, value);
    },
  };
}

it('records the harness a session was created on, under both ids it answers to', async () => {
  const store = memorySessions();
  const { client } = serving(store, [backend()]);
  await settle();
  await client.handle({ method: 'createSession', params: { channel: uri, provider: 'echo' } });

  expect(store.provider('made')).toBe('echo');
  // The transcript is written under the id the backend chose, and that is the
  // one a catalogue of files will list.
  expect(store.provider('own-made')).toBe('echo');
  expect(store.provider('never-started')).toBeUndefined();
});

it('records nothing for a session refused before it runs', async () => {
  const store = memorySessions();
  const { client } = serving(store, [backend()]);
  await settle();
  await expect(client.handle({ method: 'createSession', params: { channel: uri, provider: 'nothing' } }))
    .rejects.toMatchObject({ code: -32002 });
  expect(store.provider('made')).toBeUndefined();
});

it('records the harness a session is resumed on after a restart', async () => {
  const store = memorySessions();
  const agent = backend();
  // A host that ran the session to the end and stopped, which is what leaves
  // a row in the backend's catalogue and nothing in the store.
  const first = serving(store, [agent]);
  await settle();
  await first.client.handle({ method: 'createSession', params: { channel: uri, provider: 'echo' } });
  first.client.handle({
    method: 'dispatchAction',
    params: { channel: await minted(first.client), action: { type: 'chat/turnStarted', turnId: 't1', startedAt: new Date().toISOString(), message: { origin: { kind: 'user' }, text: 'hi' } } },
  });
  await settle();
  await first.client.handle({ method: 'disposeSession', params: { channel: uri } });
  await settle();
  expect(store.provider('made')).toBeUndefined();

  // A daemon that came back, asked to say the first thing about a row it has
  // never listed: the catalogue is what teaches it whose the row is, and the
  // turn is what starts it.
  const second = serving(store, [agent]);
  await settle();
  await second.client.handle({ method: 'listSessions', params: { channel: ROOT } });
  second.client.handle({
    method: 'dispatchAction',
    params: { channel: await minted(second.client), action: { type: 'chat/turnStarted', turnId: 't2', startedAt: new Date().toISOString(), message: { origin: { kind: 'user' }, text: 'again' } } },
  });
  await settle();
  expect(store.provider('made')).toBe('echo');
  // The id the transcript is written under is the one the turn resumed from.
  expect(store.provider('own-made')).toBe('echo');
});

it('records the harness a fork was cut on, under the id the new transcript is written under', async () => {
  const store = memorySessions();
  const { client } = serving(store, [backend()]);
  await settle();
  await client.handle({ method: 'createSession', params: { channel: uri, provider: 'echo' } });
  client.handle({
    method: 'dispatchAction',
    params: { channel: await minted(client), action: { type: 'chat/turnStarted', turnId: 't1', startedAt: new Date().toISOString(), message: { origin: { kind: 'user' }, text: 'hi' } } },
  });
  await settle();
  await client.handle({
    method: 'createChat',
    params: { channel: uri, chat: 'ahp-chat:/copy', source: { kind: 'fork', chat: await minted(client), turnId: 't1' } },
  });
  await settle();
  await talk(client, 'ahp-chat:/copy', 't2');

  // A fork is a second transcript under an id nobody chose, and the harness it
  // was cut on is the only thing that says where opening it resumes.
  expect(store.provider('forked-copy')).toBe('echo');
});

it('records a fork under its own id once the first turn that names it ends', async () => {
  const store = memorySessions();
  const { client } = serving(store, [late()]);
  await settle();
  await client.handle({ method: 'createSession', params: { channel: uri, provider: 'echo' } });
  await talk(client, await minted(client), 't1');
  await client.handle({
    method: 'createChat',
    params: { channel: uri, chat: 'ahp-chat:/copy', source: { kind: 'fork', chat: await minted(client), turnId: 't1' } },
  });
  await settle();

  // Nothing has been said on the fork yet, so the backend has not said what its
  // transcript is called either - and an id guessed now would be a guess.
  expect(store.provider('forked-copy')).toBeUndefined();

  await talk(client, 'ahp-chat:/copy', 't2');
  expect(store.provider('forked-copy')).toBe('echo');
});

it('records a session the host named itself under the id its backend picks', async () => {
  const store = memorySessions();
  const { client } = serving(store, [late()]);
  await settle();
  await client.handle({ method: 'createSession', params: { channel: 'ahp-session:/plain', provider: 'echo' } });
  await settle();

  // The session is on the harness from the moment it starts; the transcript it
  // writes is not under an id anybody chose yet.
  expect(store.provider('plain')).toBe('echo');
  expect(store.provider('own-plain')).toBeUndefined();

  await talk(client, await minted(client, 'ahp-session:/plain'), 't1');
  expect(store.provider('own-plain')).toBe('echo');
});

it('records the transcript id once, and writes nothing on the turns after', async () => {
  const store = counting();
  const { client } = serving(store, [late()]);
  await settle();
  await client.handle({ method: 'createSession', params: { channel: 'ahp-session:/plain', provider: 'echo' } });
  await settle();
  await talk(client, await minted(client, 'ahp-session:/plain'), 't1');
  expect(store.writes).toEqual(['plain', 'own-plain']);

  // Every turn ends the same way, and the answer does not change: a store
  // rewritten per turn is a store being written to for nothing.
  await talk(client, await minted(client, 'ahp-session:/plain'), 't2');
  expect(store.writes).toEqual(['plain', 'own-plain']);
});

it('keeps the harness a session runs on through a change of directory', async () => {
  const store = memorySessions();
  const { client } = serving(store, [backend()]);
  await settle();
  await client.handle({ method: 'createSession', params: { channel: uri, provider: 'echo' } });
  await client.handle({
    method: 'dispatchAction',
    params: { channel: await minted(client), action: { type: 'chat/turnStarted', turnId: 't1', startedAt: new Date().toISOString(), message: { origin: { kind: 'user' }, text: 'hi' } } },
  });
  await settle();
  await client.handle({ method: 'createChat', params: { channel: uri, chat: 'ahp-chat:/second' } });
  await settle();

  // An ordinary second chat is not a fork and records nothing of its own: it
  // is a chat in a session that already says which harness it runs on.
  expect(store.provider('own-second')).toBeUndefined();
  expect(store.provider('made')).toBe('echo');
});

it('names the harness each of two backends a session runs on', async () => {
  const store = memorySessions();
  const { client } = serving(store, [backend('one'), backend('two')]);
  await settle();
  await client.handle({ method: 'createSession', params: { channel: uri, provider: 'two' } });
  expect(store.provider('made')).toBe('two');
});

/*
 * A session is one harness; a chat of it can be another.
 *
 * Which harness a chat runs on is the chat's, and a session that has a chat on
 * another backend is still the session it was: the provider its row carries,
 * and what a resume records, are the session's own. What is written down for
 * the chat is the chat's, and a start that does not know it leaves it there.
 */
it('leaves the session\'s provider as its own when a chat of it was recorded on another backend', async () => {
  const store = memorySessions();
  const one = keeping('one');
  const two = keeping('two');
  const first = serving(store, [one, two]);
  await settle();
  await first.client.handle({ method: 'createSession', params: { channel: uri, provider: 'one' } });
  await first.client.handle({ method: 'createChat', params: { channel: uri, chat: 'ahp-chat:/peer' } });
  await settle();
  await talk(first.client, uri, 't1');
  await talk(first.client, 'ahp-chat:/peer', 't2');
  expect(store.provider('made')).toBe('one');

  // The row of the chat, as one opened on another backend leaves it.
  const opened = { provider: 'two', config: { voice: 'shouty' } };
  store.setChats('made', store.chats('made').map((chat) =>
    (chat.uri === 'ahp-chat:/peer' ? { ...chat, ...opened } : chat)));

  /*
   * A daemon that came back, and a turn on that chat, which is what starts it:
   * the session is one backend's and the chat is another's, and recording the
   * session under the chat's would send every later resume to the wrong one.
   */
  const second = serving(store, [one, two]);
  await settle();
  await second.client.handle({ method: 'listSessions', params: { channel: ROOT } });
  await talk(second.client, 'ahp-chat:/peer', 't3');

  expect(store.provider('made')).toBe('one');
  expect(store.chats('made').find((chat) => chat.uri === 'ahp-chat:/peer')).toMatchObject(opened);
});

/*
 * One catalogue, two harnesses reading it.
 *
 * Two Claude harnesses read the same transcripts, so every session is one row
 * per harness. Which of them owns a row is not in the transcript: the host
 * recorded it when the session ran, and the row is given to that harness when
 * it is loaded. A row whose harness this host is not serving keeps its own
 * provider and waits, rather than being answered by whichever harness read the
 * file.
 */

/** When each row was written: an hour ago, inside the window of the mode that shows it. */
const STAMP = new Date(Date.now() - 60 * 60 * 1000).toISOString();

/**
 * The root's `showExternalSessions`, pushed as a window pushes it: which of the
 * sessions a backend lists that this host never ran a listing shows. A row no
 * record names a harness for is one of those.
 */
async function showExternal(client: ReturnType<typeof serving>['client']): Promise<void> {
  await client.handle({ method: 'dispatchAction', params: { channel: ROOT, action: { type: 'root/configChanged', config: { showExternalSessions: 'last30Days' } } } });
}

/** A backend over a fixed catalogue, with a record of what it was asked to start. */
function harness(provider: string, ids: string[], started: string[]): Agent {
  const base = echo({ path: DIR, pace: 0 });
  return {
    ...base,
    provider,
    list: async () => ids.map((id) => ({
      id,
      title: `${id} as ${provider}`,
      createdAt: STAMP,
      modifiedAt: STAMP,
      workingDirectories: [`file://${DIR}`],
    })),
    // A past session's turns, so a row this host has not run is openable.
    transcript: async () => [],
    create: (start: Start) => {
      started.push(start.resume ?? idOf(start.uri));
      return base.create(start);
    },
  };
}

/**
 * A plugin's own connection, as the host makes one: since #38446 it is held to the grants its entry names even with
 * no users directory, so the principal carries them. These are the ones these steps use, each named by the refusal
 * that asked for it: list and read the catalogue, show external sessions (`root/configChanged`), send a turn and see
 * its state. `session:others` lets it browse and adopt a session no record here owns yet, which a session provider
 * does on purpose and which #39713 row 4 holds to that measured grant rather than reading as nobody's.
 */
const PLUGIN_GRANTS: readonly string[] = ['session:list', 'session:read', 'session:others', 'config:change', 'chat:send', 'session:state'];
const pluginWho = (id: string, plugin: string): Principal =>
  ({ id, roles: [] as string[], plugin, can: (grant: string) => PLUGIN_GRANTS.includes(grant) }) as unknown as Principal;

/** The catalogue a client was handed, as the resources it names them by. */
async function catalogue(client: ReturnType<typeof serving>['client']): Promise<string[]> {
  const listed = await client.handle({ method: 'listSessions', params: { channel: ROOT } }) as {
    items: { resource: string }[];
  };
  return listed.items.map((one) => one.resource);
}

describe('a row two harnesses both list', () => {
  it('is listed once', async () => {
    const one: string[] = [];
    const two: string[] = [];
    const store = memorySessions();
    const { client } = serving(store, [
      harness('one', ['shared', 'mine'], one),
      harness('two', ['shared', 'mine'], two),
    ]);
    await settle();
    await showExternal(client);
    expect(await catalogue(client)).toEqual(['ahp-session:/shared', 'ahp-session:/mine']);
  });

  it('goes to the harness the host recorded, whichever one loaded first', async () => {
    for (const order of [['one', 'two'], ['two', 'one']]) {
      const store = memorySessions();
      store.setProvider('shared', 'two');
      const one: string[] = [];
      const two: string[] = [];
      const { client } = serving(store, [
        harness('one', ['shared'], one),
        harness('two', ['shared'], two),
      ]);
      await settle();
      // The row is one conversation, and it is `two`'s because that is where
      // it ran - not because that is where the answer came from first.
      expect(await catalogue(client)).toEqual(['two:/shared']);
    }
  });

  /*
   * #38259: a row from before the host recorded providers, listed by two
   * harnesses, is nobody's. Answering with the one that listed it first is a
   * guess, and on a host where two seats share one account it hands a seat's
   * conversation to another seat's record, whose ACP process is configured for
   * a different conversation and refuses the open (@cto b41e5443).
   */
  it('is nobody\'s when nothing was recorded, and a turn refuses rather than guessing', async () => {
    const refusals: unknown[] = [];
    const one: string[] = [];
    const two: string[] = [];
    const store = counting();
    const { client } = serving(store, [
      harness('one', ['unrecorded'], one),
      harness('two', ['unrecorded'], two),
    ], {
      ...peer(),
      notify: (_method, params) => {
        const refused = (params as Record<string, unknown>)['rejectionReason'];
        if (refused !== undefined) refusals.push(refused);
      },
    });
    await settle();
    await showExternal(client);
    // Listed, because a person can still see a conversation nobody owns.
    expect(await catalogue(client)).toEqual(['ahp-session:/unrecorded']);

    client.handle({
      method: 'dispatchAction',
      params: { channel: chatUriFor('ahp-session:/unrecorded'), action: { type: 'chat/turnStarted', turnId: 't1', startedAt: new Date().toISOString(), message: { origin: { kind: 'user' }, text: 'go' } } },
    });
    await settle();

    // Refused by name, with the stable `SESSION_PROVIDER_AMBIGUOUS` code
    // (#37272 follow-up, @cto c4f9b13b): a turn would pick one of the two
    // harnesses, and picking is the guess this row must not take.
    expect(refusals).toEqual(['session unrecorded is listed by one and two and no record says whose it is; open it from its own harness once so the host records it']);
    expect(one).toEqual([]);
    expect(two).toEqual([]);
    // Nothing was written, so nothing was guessed durably either.
    expect(store.writes).toEqual([]);
    expect(store.provider('unrecorded')).toBeUndefined();
  });

  /*
   * The other half of #38259: nobody's is not stranded. A plugin starts one
   * agent, and a turn that comes through it says whose the conversation is -
   * the seat's own record, never a listing order. The provider written then is
   * the write a running session makes, so a restart binds the row the same way.
   */
  it('is the asking plugin\'s agent once it opens the row, and stays that way across a restart', async () => {
    const one: string[] = [];
    const two: string[] = [];
    const store = counting();
    const seat = pluginWho('plugin:hab', 'hab-plugin-ag');
    const refusals: unknown[] = [];
    const { client } = serving(store, [
      harness('one', ['unrecorded'], one),
      harness('two', ['unrecorded'], two),
    ], {
      ...peer(),
      notify: (_method, params) => {
        const refused = (params as Record<string, unknown>)['rejectionReason'];
        if (refused !== undefined) refusals.push(refused);
      },
    }, { starts: { two: { by: 'hab-plugin-ag' }, one: { by: 'someone-else' } }, who: seat });
    await settle();
    await showExternal(client);
    expect(await catalogue(client)).toEqual(['ahp-session:/unrecorded']);

    await talk(client, chatUriFor('ahp-session:/unrecorded'), 't1');

    expect(refusals).toEqual([]);
    // The agent the caller names, recorded through the write a session that ran makes.
    expect(store.provider('unrecorded')).toBe('two');
    expect(store.writes).toEqual(['unrecorded']);
    expect(one).toEqual([]);
    expect(two).toEqual(['unrecorded']);

    // A restart: a fresh host over the same store lists the row as `two`'s,
    // with one harness or two reading the folder.
    const after = memorySessions();
    after.setProvider('unrecorded', 'two');
    const restarted = serving(after, [
      harness('one', ['unrecorded'], []),
      harness('two', ['unrecorded'], []),
    ]);
    await settle();
    expect(await catalogue(restarted.client)).toEqual(['two:/unrecorded']);
  });

  /*
   * #38259 (@dev/review2): the claim is written before the open proves it, so
   * an open that refuses must take it back. The shared-account case is one
   * seat's turn opening a row the host bound to another seat's record, which
   * agent-acp refuses with "no matching configured ACP process authority". If
   * the wrong record kept the row, `kept.provider` would be set, no listing
   * would adopt it again, and the seat that can open it would be refused from
   * then on - the misassignment this fix removes, written down for good.
   */
  it('is nobody\'s again when the open that claims it refuses, and the right plugin opens it next', async () => {
    const one: string[] = [];
    const two: string[] = [];
    const store = counting();
    const refusing: Agent = {
      ...harness('one', ['unrecorded'], one),
      // What agent-acp answers when the record's ACP process is configured for
      // another conversation: the open this fix must not adopt around.
      create: (): never => {
        throw new Error('one: this conversation has no matching configured ACP process authority');
      },
    };
    const { host, client } = serving(store, [refusing, harness('two', ['unrecorded'], two)], peer(), {
      starts: { one: { by: 'wrong-plugin' }, two: { by: 'hab-plugin-ag' } },
      who: pluginWho('plugin:wrong', 'wrong-plugin'),
    });
    await settle();
    await showExternal(client);
    expect(await catalogue(client)).toEqual(['ahp-session:/unrecorded']);

    await talk(client, chatUriFor('ahp-session:/unrecorded'), 't1');

    // Written and taken back: no provider, no owner, still the neutral name,
    // and still listed, so the harness that can open it adopts it next.
    expect(store.provider('unrecorded')).toBeUndefined();
    expect(one).toEqual([]);
    expect(two).toEqual([]);
    expect(await catalogue(client)).toEqual(['ahp-session:/unrecorded']);
    // Browsable as nobody's: the empty provider, not the agent that reads it.
    const seen = await client.handle({ method: 'subscribe', params: { channel: 'ahp-session:/unrecorded' } }) as {
      snapshot: { state: { provider: string } };
    };
    expect(seen.snapshot.state.provider).toBe('');

    const right = host.accept(peer(), pluginWho('plugin:hab', 'hab-plugin-ag'));
    void right.handle({
      method: 'initialize',
      params: { clientId: 'probe', protocolVersions: ['0.9.0'], initialSubscriptions: [ROOT] },
    });
    await settle();
    await talk(right, chatUriFor('ahp-session:/unrecorded'), 't2');

    expect(store.provider('unrecorded')).toBe('two');
    expect(one).toEqual([]);
    expect(two).toEqual(['unrecorded']);
  });

  /*
   * A row whose agent is not loaded is refused as VS Code's restore refuses a
   * session it finds no agent for: -32001, the code its client takes as final.
   * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/agentService.ts#L14103-L14108
   */
  it('keeps the recorded provider when that harness is not loaded, and waits for it', async () => {
    const one: string[] = [];
    const two: string[] = [];
    const store = memorySessions();
    store.setProvider('shared', 'two');
    const { client } = serving(store, [harness('one', ['shared'], one)]);
    await settle();

    // Not `one:/shared`: listed under the reader's id it would be opened by
    // whichever agent answered, and the conversation would move endpoints on a
    // daemon that merely failed to load one plugin.
    expect(await catalogue(client)).toEqual(['two:/shared']);
    await expect(client.handle({ method: 'subscribe', params: { channel: 'two:/shared' } }))
      .rejects.toMatchObject({ code: -32001, message: 'No agent for session: two:/shared' });
    // Nothing moved it, so it is the same conversation once `two` is back.
    expect(store.provider('shared')).toBe('two');
    expect(one).toEqual([]);
  });

  it('refuses a turn to a row whose agent is not loaded, as VS Code\'s restore refuses it', async () => {
    const refusals: unknown[] = [];
    const store = memorySessions();
    store.setProvider('shared', 'two');
    const one: string[] = [];
    const { client } = serving(store, [harness('one', ['shared'], one)], {
      ...peer(),
      // Only refusals: a listing also says the root's count of sessions.
      notify: (_method, params) => {
        const refused = (params as Record<string, unknown>)['rejectionReason'];
        if (refused !== undefined) refusals.push(refused);
      },
    });
    await settle();
    await catalogue(client);

    client.handle({
      method: 'dispatchAction',
      params: { channel: chatUriFor('two:/shared'), action: { type: 'chat/turnStarted', turnId: 't1', startedAt: new Date().toISOString(), message: { origin: { kind: 'user' }, text: 'go' } } },
    });
    await settle();

    // The turn is refused to the client rather than run on the harness that
    // happened to read the transcript, which is what would rewrite the record.
    expect(refusals).toEqual(['No agent for session: two:/shared']);
    expect(store.provider('shared')).toBe('two');
    expect(one).toEqual([]);
  });

  it('opens on its own harness once the one it was recorded for is loaded', async () => {
    const store = memorySessions();
    store.setProvider('shared', 'two');
    const one: string[] = [];
    const two: string[] = [];
    const { client } = serving(store, [
      harness('one', ['shared'], one),
      harness('two', ['shared'], two),
    ]);
    await settle();
    expect(await catalogue(client)).toEqual(['two:/shared']);
    client.handle({
      method: 'dispatchAction',
      params: { channel: await minted(client, 'two:/shared'), action: { type: 'chat/turnStarted', turnId: 't1', startedAt: new Date().toISOString(), message: { origin: { kind: 'user' }, text: 'go' } } },
    });
    await settle();

    expect(two).toEqual(['shared']);
    expect(one).toEqual([]);
  });

  it('refuses a session created over a row whose agent is not loaded, as VS Code\'s restore refuses it', async () => {
    const one: string[] = [];
    const store = memorySessions();
    store.setProvider('shared', 'two');
    const { client } = serving(store, [harness('one', ['shared'], one)]);
    await settle();
    await catalogue(client);

    // The row belongs to `two`, so creating a session over `one:/shared` would
    // be a second conversation under an id that already has one, and
    // `recordSessionProvider` would write `one` over the record on the way out.
    await expect(client.handle({ method: 'createSession', params: { channel: 'one:/shared', provider: 'one' } }))
      .rejects.toMatchObject({ code: -32001, message: 'No agent for session: two:/shared' });
    expect(store.provider('shared')).toBe('two');
    expect(one).toEqual([]);
  });

  /*
   * A session's marks are read without its agent, as VS Code reads a
   * session's annotations without restoring its provider.
   * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/agentService.ts#L14267-L14278
   */
  it('serves and keeps the marks of a row whose agent is not loaded', async () => {
    const store = memorySessions();
    store.setProvider('shared', 'two');
    const one: string[] = [];
    const notes: Record<string, unknown>[] = [];
    const { client } = serving(store, [harness('one', ['shared'], one)], {
      ...peer(),
      notify: (_method, params) => { notes.push(params as Record<string, unknown>); },
    });
    await settle();
    await catalogue(client);

    // A client hydrates a session by subscribing to its turns, its config and
    // its marks.
    await expect(client.handle({ method: 'subscribe', params: { channel: 'two:/shared/annotations' } }))
      .resolves.toMatchObject({ snapshot: { resource: 'two:/shared/annotations' } });
    const annotation = {
      id: 'a1', origin: { session: 'two:/shared' }, resource: 'file:///x', resolved: false,
      entries: [{ id: 'e1', text: 'one' }],
    };
    client.handle({ method: 'dispatchAction', params: { channel: 'two:/shared/annotations', clientSeq: 1, action: { type: 'annotations/set', annotation } } });
    await settle();
    const answer = notes.find((note) => (note['origin'] as { clientSeq?: number } | undefined)?.clientSeq === 1);
    expect(answer).toMatchObject({ action: { type: 'annotations/set' } });
    expect(answer?.['rejectionReason']).toBeUndefined();
    expect(store.provider('shared')).toBe('two');
  });

  it('answers every other road to a row whose agent is not loaded as VS Code\'s restore does', async () => {
    const refusals: string[] = [];
    const store = memorySessions();
    store.setProvider('shared', 'two');
    const one: string[] = [];
    const { client } = serving(store, [harness('one', ['shared'], one)], {
      ...peer(),
      // Only refusals: a listing also says the root's count of sessions.
      notify: (_method, params) => {
        const refused = (params as Record<string, unknown>)['rejectionReason'];
        if (refused !== undefined) refusals.push(refused as string);
      },
    });
    await settle();
    await catalogue(client);

    // The older turns, the session's config and a draft: three roads that all
    // end at a transcript this host cannot read, each refused as the restore
    // they need is.
    // A page is refused as VS Code's host refuses a channel it holds no chat
    // state for, in its words.
    await expect(client.handle({ method: 'fetchTurns', params: { channel: chatUriFor('two:/shared') } }))
      .rejects.toMatchObject({ code: -32001, message: `Session not found: ${chatUriFor('two:/shared')}` });

    for (const [channel, action] of [
      ['two:/shared', { type: 'session/configChanged', config: { voice: 'shouty' } }],
      [chatUriFor('two:/shared'), { type: 'chat/draftChanged', draft: { text: 'go' } }],
    ] as [string, Record<string, unknown>][]) {
      client.handle({ method: 'dispatchAction', params: { channel, action } });
      await settle();
    }

    expect(refusals).toEqual(Array<string>(2).fill('No agent for session: two:/shared'));
    // Nothing of the row was written either.
    expect(store.config('shared')).toBeUndefined();
  });

  /*
   * A row whose agent is not loaded, disposed (#39031).
   *
   * The road above is the one a turn takes, and a disposal is not that road:
   * it opens nothing, so it needs no agent to run it. Refused with -32001 it
   * was a row nothing could retire, because the harness that read the file
   * kept listing it. So it goes, under a mark, since that harness still lists
   * the conversation. The conversation itself stays: no loaded agent owns it,
   * and a delete handed to the reader is a delete by the wrong owner (#38259).
   */
  it('disposes a row whose agent is not loaded, with an answer that says so, and the mark that keeps it gone', async () => {
    const one: string[] = [];
    const store = memorySessions();
    store.setProvider('shared', 'two');
    const { client } = serving(store, [harness('one', ['shared'], one)]);
    await settle();
    expect(await catalogue(client)).toEqual(['two:/shared']);

    for (const params of [{ channel: 'two:/shared' }, { channel: 'two:/shared', preserveProviderSession: true }]) {
      if (params.preserveProviderSession === true) {
        // The same answer for an unlist, which is the call hab's retirement makes.
        store.setUnlisted?.('shared', false);
        store.setProvider('shared', 'two');
        expect(await catalogue(client)).toEqual(['two:/shared']);
      }
      expect(await client.handle({ method: 'disposeSession', params })).toEqual({
        kind: 'disposed-orphan', provider: 'two', providerSessionId: 'shared', directory: DIR, chatsRemoved: 0,
      });
      // The row went, and the reader's listing does not bring it back.
      expect(store.provider('shared')).toBeUndefined();
      expect(store.unlisted?.('shared')).toBe(true);
      expect(await catalogue(client)).toEqual([]);
      // And the second answer is the one any session this host never heard of gets.
      await expect(client.handle({ method: 'disposeSession', params }))
        .rejects.toMatchObject({ code: -32001, message: 'No agent for session: two:/shared' });
    }
    // Nothing was started, and nothing was asked of the reader.
    expect(one).toEqual([]);
  });

  /*
   * And one whose conversation has a name of its own, as a codex session's
   * does: the reader lists it under that name, so the mark holds it too, and
   * the answer's `providerSessionId` is the name the mark holds.
   */
  it('keeps a disposed orphan gone when its conversation has an id of its own', async () => {
    const one: string[] = [];
    const store = memorySessions();
    store.setProvider('host-id', 'two');
    store.setChats('host-id', [{ uri: chatUriFor('two:/host-id'), backendId: 'conv-1', default: true }]);
    const { client } = serving(store, [harness('one', ['conv-1'], one)]);
    await settle();
    // Every row a backend lists, so a resurrected conversation would show.
    await showExternal(client);
    expect(await catalogue(client)).toEqual(['two:/host-id']);

    expect(await client.handle({ method: 'disposeSession', params: { channel: 'two:/host-id', preserveProviderSession: true } })).toMatchObject({
      kind: 'disposed-orphan', provider: 'two', providerSessionId: 'conv-1', chatsRemoved: 1,
    });
    expect(store.unlisted?.('host-id')).toBe(true);
    expect(store.unlisted?.('conv-1')).toBe(true);
    expect(await catalogue(client)).toEqual([]);
    expect(one).toEqual([]);
  });

  /*
   * And a subscribe to it is answered from the mark, before any backend is
   * asked: an unlisted id is not one a client reaches by naming it, so a
   * listing cannot change the answer, and a codex listing on a real host
   * takes seconds (#39031: 15 s per subscribe, past hab's 10 s proof wait).
   */
  it('answers a subscribe to an unlisted id without listing again', async () => {
    const one: string[] = [];
    const store = memorySessions();
    store.setProvider('host-id', 'two');
    store.setChats('host-id', [{ uri: chatUriFor('two:/host-id'), backendId: 'conv-1', default: true }]);
    const base = harness('one', ['conv-1'], one);
    let listings = 0;
    const counted: Agent = { ...base, list: async (...args) => { listings += 1; return await base.list!(...args); } };
    const { client } = serving(store, [counted]);
    await settle();
    await showExternal(client);
    expect(await catalogue(client)).toEqual(['two:/host-id']);
    await client.handle({ method: 'disposeSession', params: { channel: 'two:/host-id' } });

    const before = listings;
    for (const channel of ['two:/host-id', 'ahp-session:/host-id', 'ahp-session:/conv-1']) {
      await expect(client.handle({ method: 'subscribe', params: { channel } }))
        .rejects.toMatchObject({ code: -32001 });
    }
    expect(listings).toBe(before);
    expect(one).toEqual([]);
  });

  it('leaves a row only one harness lists alone', async () => {
    const one: string[] = [];
    const two: string[] = [];
    const store = memorySessions();
    const { client } = serving(store, [
      harness('one', ['only-mine'], one),
      harness('two', ['only-theirs'], two),
    ]);
    await settle();
    await showExternal(client);
    expect(await catalogue(client)).toEqual(['ahp-session:/only-mine', 'ahp-session:/only-theirs']);
  });

  it('resumes on the harness the row was kept for', async () => {
    const one: string[] = [];
    const two: string[] = [];
    const store = memorySessions();
    store.setProvider('shared', 'two');
    const { client } = serving(store, [
      harness('one', ['shared'], one),
      harness('two', ['shared'], two),
    ]);
    await settle();
    await catalogue(client);

    client.handle({
      method: 'dispatchAction',
      params: { channel: await minted(client, 'two:/shared'), action: { type: 'chat/turnStarted', turnId: 't1', startedAt: new Date().toISOString(), message: { origin: { kind: 'user' }, text: 'go' } } },
    });
    await settle();

    // Opening a row asks the backend it was kept for, which is the whole
    // point of keeping it: the other harness would resume it on another
    // endpoint, and under another key.
    expect(two).toEqual(['shared']);
    expect(one).toEqual([]);
  });
});
