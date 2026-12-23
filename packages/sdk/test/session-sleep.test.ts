/*
 * A quiet session sleeps.
 *
 * A live session holds its agent between turns. With nothing in hand for
 * `sleepAfterMinutes`, over `sessionResidencyLimit`, or archived, the host lets
 * the agent go with `close('stopping')`, and the session stays in the
 * catalogue, the same as after a daemon restart. What keeps it awake: a
 * running turn or a message pending in its chat, a person being asked
 * something, `resumable()` false, `busy()` true, and a client subscribed to it.
 *
 * Its state stays resident, asleep or not, until the residency lets the
 * session go: archived, or the least recent while more sessions are resident
 * than the limit, and never while a client watches it.
 *
 * The clock is the host's `now` and `timer`, so a case moves time and fires
 * the minute sweep by hand.
 */

import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { chatReducer } from '@microsoft/agent-host-protocol';
import { createHost } from '../src/host.js';
import { memorySessions } from '../src/sessions/sessions.js';
import { shellTerminals } from '../src/machines/terminals.js';
import { echo } from '../../../examples/echo/agent.js';
import type { Agent, Start } from '../src/types/agent.js';
import type { Bag } from '../src/types/common.js';
import type { HostOptions } from '../src/types/host.js';
import type { Session } from '../src/types/session.js';
import type { Peer } from '../src/types/rpc.js';
import type { Terminal } from '../src/types/terminals.js';
import { WAIT_MS } from '../../../tools/wait.ts';
import { clearFolder } from '../../../tools/holders.ts';

let made: string[] = [];
afterEach(() => {
  for (const dir of made) clearFolder(dir);
  made = [];
});

const temp = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'ahpd-sleep-'));
  made.push(dir);
  return dir;
};

const peer = (): Peer => ({
  send: () => {},
  notify: () => {},
  request: async () => ({}),
  answered: () => {},
  close: () => {},
});

const settle = async (times = 8): Promise<void> => {
  for (let i = 0; i < times; i++) await new Promise((r) => { setTimeout(r, 0); });
};

const until = async (ready: () => boolean, ms = WAIT_MS): Promise<void> => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (ready()) return;
    await settle(1);
  }
  throw new Error(`still waiting after ${ms} ms`);
};

/** What a case sets on the sessions the backend makes, and reads back from them. */
interface Knobs {
  /** How many times a session's agent was started, a wake included. */
  starts?: number;
  /** Each `close` call, with the reason it was handed. */
  closes: ('dispose' | 'stopping' | undefined)[];
  /** The id of each session a `close` was called on. */
  closed?: string[];
  resumable?: boolean;
  busy?: boolean;
  /** A chat state to answer in place of the backend's own. */
  state?: (state: Bag) => Bag;
  /** A `SessionStatus` to answer in place of the backend's own. */
  status?: number;
  /** Whether a turn sent now fails, as a client can resume it. */
  fail?: boolean;
  /** What a `close` waits on before it finishes, as an agent slow to exit. */
  exiting?: Promise<void>;
  /** What a read of the record answers in place of the turns the backend kept. */
  read?: (turns: Bag[]) => Bag[];
}

/** The echo backend, with the knobs a case turns. */
const wrapped = (dir: string, knobs: Knobs): Agent => {
  const base = echo({ path: dir, pace: 0 });
  return {
    ...base,
    transcript: async (id, at) => {
      const turns = await base.transcript?.(id, at);
      return knobs.read === undefined || turns === undefined
        ? turns
        : knobs.read(turns as unknown as Bag[]) as unknown as typeof turns;
    },
    create: (start: Start): Session => {
      const session = base.create(start);
      knobs.starts = (knobs.starts ?? 0) + 1;
      return {
        ...session,
        close: (reason?: 'dispose' | 'stopping') => {
          knobs.closes.push(reason);
          knobs.closed?.push(session.agentId() ?? '');
          const exiting = knobs.exiting;
          if (exiting === undefined) return session.close(reason);
          return exiting.then(() => session.close(reason));
        },
        resumable: () => knobs.resumable ?? true,
        busy: () => knobs.busy ?? false,
        status: () => knobs.status ?? session.status(),
        sendMessage: (turnId, text, from, attachments, options) => {
          if (knobs.fail !== true) return session.sendMessage(turnId, text, from, attachments, options);
          start.emit('chat', {
            type: 'chat/error',
            turnId,
            duration: 0,
            part: { kind: 'error', error: { errorType: 'turnFailed', message: '429 rate limited' }, resumable: true },
          });
          return undefined;
        },
        chatState: () => {
          const state = session.chatState() as Bag;
          return knobs.state === undefined ? state : knobs.state(state);
        },
      };
    },
  };
};

/** A clock a case moves: `now` it reads, and the sweep's timer it fires. */
const clock = () => {
  let at = Date.parse('2026-10-10T12:00:00Z');
  const armed: (() => void)[] = [];
  return {
    now: (): Date => new Date(at),
    timer: (fire: () => void): { cancel(): void } => {
      armed.push(fire);
      return { cancel: () => { const i = armed.indexOf(fire); if (i >= 0) armed.splice(i, 1); } };
    },
    /** Move time by `minutes`, then run the sweep once. */
    pass: (minutes: number): void => {
      at += minutes * 60_000;
      const due = armed.splice(0);
      for (const fire of due) fire();
    },
  };
};

type Options = Partial<Pick<HostOptions, 'sleepAfterMinutes' | 'sessionResidencyLimit' | 'terminals' | 'onEvent'
  | 'agentOffSessions' | 'clientToolCallDisconnectTimeoutMs' | 'disabledAgents'>> & {
  /** Agents served beside `echo`. */
  also?: Agent[];
  rootClientId?: string;
};

/** One host and one client watching the root. */
async function serving(knobs: Knobs, options: Options = {}) {
  const dir = temp();
  const time = clock();
  const { also = [], rootClientId, ...rest } = options;
  const host = createHost({
    path: dir,
    agents: [wrapped(dir, knobs), ...also],
    sessions: memorySessions(),
    now: time.now,
    timer: time.timer,
    ...rest,
  });
  const client = host.accept(peer(), undefined, rootClientId !== undefined);
  await client.handle({
    method: 'initialize',
    params: { clientId: rootClientId ?? 'window', protocolVersions: ['0.9.0'], initialSubscriptions: ['ahp-root://'] },
  });

  /** A session on `provider` with one finished turn, and the channels it is read on. */
  const open = async (name: string, provider = 'echo') => {
    const channel = `ahp-session:/${name}`;
    /** The session's own name, which the catalogue lists it by. */
    const resource = `ahp-session:/${name}`;
    await client.handle({ method: 'createSession', params: { channel, provider } });
    const opened = await client.handle({ method: 'subscribe', params: { channel } }) as {
      snapshot: { state: { defaultChat: string } };
    };
    const chatUri = opened.snapshot.state.defaultChat;
    await client.handle({ method: 'subscribe', params: { channel: chatUri } });
    const say = async (text: string, clientSeq = 0): Promise<void> => {
      const before = await turns(chatUri);
      await client.handle({
        method: 'dispatchAction',
        params: { channel: chatUri, clientSeq, action: { type: 'chat/turnStarted', turnId: `${name}-${String(before)}`, startedAt: new Date().toISOString(), message: { text, origin: { kind: 'user' } } } },
      });
      for (let i = 0; i < 200 && await turns(chatUri) === before; i++) await settle(1);
    };
    await say('hello');
    /** Stop watching the session and its chat, which leaves it free to sleep. */
    const leave = async (): Promise<void> => {
      await client.handle({ method: 'unsubscribe', params: { channel: chatUri } });
      await client.handle({ method: 'unsubscribe', params: { channel } });
    };
    /** A queued message set, or taken back. */
    const queue = async (id: string, text: string): Promise<void> => {
      await client.handle({
        method: 'dispatchAction',
        params: { channel: chatUri, action: { type: 'chat/pendingMessageSet', kind: 'queued', id, message: { text, origin: { kind: 'user' } } } },
      });
    };
    const unqueue = async (id: string): Promise<void> => {
      await client.handle({ method: 'dispatchAction', params: { channel: chatUri, action: { type: 'chat/pendingMessageRemoved', kind: 'queued', id } } });
    };
    return { channel, resource, chatUri, say, leave, queue, unqueue };
  };

  const turns = async (chatUri: string): Promise<number> => {
    const read = await client.handle({ method: 'subscribe', params: { channel: chatUri } }) as { snapshot: { state: Bag } };
    return (read.snapshot.state.turns as Bag[]).length;
  };

  const root = async (): Promise<Bag> =>
    ((await client.handle({ method: 'subscribe', params: { channel: 'ahp-root://' } })) as { snapshot: { state: Bag } }).snapshot.state;
  /** The sessions the root says are running a turn. */
  const active = async (): Promise<number> => Number((await root()).activeSessions);
  /** The sessions whose agent runs now: every start less every close. */
  const awake = (): number => (knobs.starts ?? 0) - knobs.closes.length;
  const listed = async (): Promise<string[]> => {
    const rows = await client.handle({ method: 'listSessions', params: { channel: 'ahp-root://' } }) as { items: { resource: string }[] };
    return rows.items.map((one) => one.resource);
  };

  /** A session nothing was said in yet, which its client does not watch. */
  const draft = async (name: string): Promise<string> => {
    const channel = `ahp-session:/${name}`;
    await client.handle({ method: 'createSession', params: { channel, provider: 'echo' } });
    return channel;
  };
  /** An archive of a session, as a client offers it. */
  const archive = async (channel: string, clientSeq: number): Promise<void> => {
    await client.handle({
      method: 'dispatchAction',
      params: { channel, clientSeq, action: { type: 'session/isArchivedChanged', isArchived: true } },
    });
  };

  return { host, client, time, open, draft, archive, active, awake, listed, dir };
}

it('sleeps a session quiet for longer than the timeout', async () => {
  const knobs: Knobs = { closes: [] };
  const { time, open, awake } = await serving(knobs);
  const one = await open('one');
  await one.leave();
  expect(awake()).toBe(1);

  time.pass(29);
  await settle();
  expect(awake()).toBe(1);

  time.pass(2);
  await until(() => knobs.closes.length > 0);
  expect(awake()).toBe(0);
});

it('keeps a session awake while a turn runs or a message is queued', async () => {
  const knobs: Knobs = { closes: [] };
  const { time, open, awake } = await serving(knobs);
  const one = await open('one');
  // Queued behind a failure a client can resume, which holds the chat's queue.
  knobs.fail = true;
  await one.say('again');
  delete knobs.fail;
  await one.queue('q', 'next');
  await one.leave();

  time.pass(31);
  await settle();
  expect(awake()).toBe(1);
  expect(knobs.closes).toEqual([]);

  await one.unqueue('q');
  // The removal is shown once the store has it (#40764), before the clock moves.
  await settle();
  // `SessionStatus` 8, in progress: a turn running.
  knobs.status = 8;
  time.pass(31);
  await settle();
  expect(awake()).toBe(1);

  delete knobs.status;
  time.pass(1);
  await until(() => knobs.closes.length > 0);
  expect(awake()).toBe(0);
});

it('keeps a session awake while a tool confirmation or an input request waits', async () => {
  const knobs: Knobs = { closes: [] };
  const { time, open, awake } = await serving(knobs);
  const one = await open('one');
  await one.leave();

  const waiting = (part: Bag) => (state: Bag): Bag => ({ ...state, activeTurn: { id: 'asking', message: { text: 'go' }, responseParts: [part] } });
  knobs.state = waiting({ kind: 'toolCall', toolCall: { toolCallId: 'c', status: 'pending-confirmation' } });
  time.pass(31);
  await settle();
  expect(awake()).toBe(1);

  knobs.state = waiting({ kind: 'inputRequest', id: 'r', questions: [] });
  time.pass(31);
  await settle();
  expect(awake()).toBe(1);
  expect(knobs.closes).toEqual([]);
});

it('keeps a session awake when resumable answers false', async () => {
  const knobs: Knobs = { closes: [], resumable: false };
  const { time, open, awake } = await serving(knobs);
  const one = await open('one');
  await one.leave();
  time.pass(31);
  await settle();
  expect(awake()).toBe(1);
  expect(knobs.closes).toEqual([]);
});

it('keeps a session awake when busy answers true', async () => {
  const knobs: Knobs = { closes: [], busy: true };
  const { time, open, awake } = await serving(knobs);
  const one = await open('one');
  await one.leave();
  time.pass(31);
  await settle();
  expect(awake()).toBe(1);

  knobs.busy = false;
  time.pass(1);
  await until(() => knobs.closes.length > 0);
  expect(awake()).toBe(0);
});

it('does not count a client subscribe as activity', async () => {
  const knobs: Knobs = { closes: [] };
  const { client, time, open, awake } = await serving(knobs);
  const one = await open('one');
  await one.leave();

  time.pass(20);
  // A look and away again: presence, not work in the session.
  await client.handle({ method: 'subscribe', params: { channel: one.channel } });
  await client.handle({ method: 'unsubscribe', params: { channel: one.channel } });
  time.pass(11);
  await until(() => knobs.closes.length > 0);
  expect(awake()).toBe(0);
});

it('keeps a session awake while a client is subscribed to it', async () => {
  const knobs: Knobs = { closes: [] };
  const { time, open, awake } = await serving(knobs);
  await open('one');
  time.pass(31);
  await settle();
  time.pass(60);
  await settle();
  expect(awake()).toBe(1);
  expect(knobs.closes).toEqual([]);
});

it('keeps idle seats through the steward reconnect grace, then releases an expired watch', async () => {
  const knobs: Knobs = { closes: [], closed: [] };
  const events: string[] = [];
  const clientId = 'hab-ahp-steward-4eac2660-2453-479e-afa4-ad8774191e22';
  const grace = 30_000;
  const { host, client, open, time, awake } = await serving(knobs, {
    rootClientId: clientId, sessionResidencyLimit: 1, clientToolCallDisconnectTimeoutMs: grace,
    onEvent: (line) => events.push(line),
  });
  const one = await open('one');
  const two = await open('two');
  expect(awake()).toBe(2);

  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  try {
    client.close();
    await vi.advanceTimersByTimeAsync(1_100);
    expect(knobs.closes).toEqual([]);

    const stranger = host.accept(peer());
    const hello = { clientId, protocolVersions: ['0.9.0'] };
    await stranger.handle({ method: 'initialize', params: hello });
    await stranger.handle({ method: 'subscribe', params: { channel: one.chatUri } });
    await stranger.handle({ method: 'unsubscribe', params: { channel: one.chatUri } });
    stranger.close();
    expect(knobs.closes).toEqual([]);

    const replacement = host.accept(peer(), undefined, true);
    await replacement.handle({ method: 'initialize', params: hello });
    for (const channel of [one.chatUri, two.chatUri]) {
      await replacement.handle({ method: 'subscribe', params: { channel } });
    }
    await vi.advanceTimersByTimeAsync(grace);
    expect(knobs.starts).toBe(2);
    expect(knobs.closes).toEqual([]);
    expect(events.some((line) => line.includes('released its residency watch'))).toBe(false);

    replacement.close();
    await vi.advanceTimersByTimeAsync(grace - 1);
    expect(knobs.closes).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(knobs.closed).toEqual(['one']);
    expect(events).toContain(`steward ${clientId} released its residency watch for ${one.channel} after ${grace} ms disconnected`);
    time.pass(31);
    await vi.advanceTimersByTimeAsync(0);
    expect(knobs.closed).toEqual(['one', 'two']);
  } finally {
    vi.useRealTimers();
  }
});

it('keeps the state of a session asleep while it is resident, and replays a client back from a drop', async () => {
  /*
   * The reference host lets a session's state go only as its residency does:
   * archived, or the least recent over the limit. A session asleep and
   * unwatched under the limit keeps it, so a client that comes back is
   * replayed onto the state it holds.
   * https://github.com/microsoft/vscode/blob/a4e689ae13ef7a1fe9b515656b51c9be7c274294/src/vs/platform/agentHost/node/agentSessionResidency.ts#L292-L299
   */
  const knobs: Knobs = { closes: [] };
  const { host, client, time, open } = await serving(knobs);
  const one = await open('one');
  await one.leave();
  time.pass(31);
  await until(() => knobs.closes.length > 0);

  // A look at the chat asleep, and away again.
  const seen = await client.handle({ method: 'subscribe', params: { channel: one.chatUri } }) as { snapshot: { fromSeq: number } };
  await client.handle({ method: 'unsubscribe', params: { channel: one.chatUri } });
  client.close();

  // The record moves, which a state let go would be read again from: the
  // state held is what the client comes back to.
  knobs.read = (turns) => turns.map((turn) => ({ ...turn, state: 'cancelled' }));
  const back = host.accept(peer());
  const answer = await back.handle({
    method: 'reconnect',
    params: { clientId: 'window', lastSeenServerSeq: seen.snapshot.fromSeq, subscriptions: [one.channel, one.chatUri] },
  }) as { type: string };
  expect(answer.type).toBe('replay');
  const held = await back.handle({ method: 'subscribe', params: { channel: one.chatUri } }) as { snapshot: { state: Bag } };
  expect(((held.snapshot.state.turns ?? []) as Bag[]).map((turn) => turn.state)).not.toContain('cancelled');
});

it('replays to a client back from a drop onto what it holds, its session let go and opened again meanwhile', async () => {
  /*
   * A baseline is owed only for a channel a client holds with no snapshot from
   * this process: a session the residency let go is opened again from its
   * record and replayed onto what the client holds, as VS Code's host replays
   * onto a session it evicted and restored.
   * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/protocolServerHandler.ts#L692-L704
   */
  const knobs: Knobs = { closes: [], closed: [] };
  const { host, client, open } = await serving(knobs, { sessionResidencyLimit: 1 });
  const one = await open('one');
  const seen = await client.handle({ method: 'subscribe', params: { channel: one.chatUri } }) as { snapshot: { fromSeq: number } };
  await open('two');
  // Two sessions over a limit of one, and the least recent is free once
  // nobody watches it.
  client.close();
  await until(() => knobs.closes.length > 0);
  expect(knobs.closed).toEqual(['one']);

  const back = host.accept(peer());
  const answer = await back.handle({
    method: 'reconnect',
    params: { clientId: 'window', lastSeenServerSeq: seen.snapshot.fromSeq, subscriptions: [one.channel, one.chatUri] },
  });
  expect(answer).toMatchObject({ type: 'replay', missing: [] });
});

it('refuses a chat on a session whose state it let go, in VS Code\'s words', async () => {
  /*
   * A session the residency let go has no state here, and VS Code's host
   * refuses a chat on a session it has no state for.
   * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/protocolServerHandler.ts#L2260-L2264
   */
  const knobs: Knobs = { closes: [], closed: [] };
  const { client, open } = await serving(knobs, { sessionResidencyLimit: 1 });
  const one = await open('one');
  await one.leave();
  await open('two');
  await until(() => knobs.closes.length > 0);
  expect(knobs.closed).toEqual(['one']);
  await expect(client.handle({ method: 'createChat', params: { channel: one.channel, chat: 'ahp-chat:/another' } }))
    .rejects.toMatchObject({ code: -32001, message: `Session not found: ${one.channel}` });
});

it('subscribes a client at initialize to a session whose state it does not hold with no snapshot, owing it the baseline its reconnect is answered with', async () => {
  /*
   * A state channel with nothing held for it is subscribed at initialize
   * with no snapshot and owes its client a baseline: the client's cursor says
   * it saw every action, and nothing about the state it applied them to, so
   * a reconnect naming the channel is answered with snapshots, and one after
   * the baseline is given is replayed, as VS Code's host owes it.
   * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/protocolServerHandler.ts#L1204-L1241
   * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/protocolServerHandler.ts#L1385-L1391
   */
  const knobs: Knobs = { closes: [], closed: [] };
  const { host, open } = await serving(knobs, { sessionResidencyLimit: 1 });
  const one = await open('one');
  await one.leave();
  await open('two');
  await until(() => knobs.closes.length > 0);
  expect(knobs.closed).toEqual(['one']);

  const fresh = host.accept(peer());
  const said = await fresh.handle({
    method: 'initialize',
    params: { clientId: 'fresh', protocolVersions: ['0.9.0'], initialSubscriptions: ['ahp-root://', one.channel] },
  }) as { serverSeq: number; snapshots: { resource: string; fromSeq: number }[] };
  expect(said.snapshots.map((one_) => one_.resource)).toEqual(['ahp-root://']);
  fresh.close();

  const back = host.accept(peer());
  const owed = await back.handle({
    method: 'reconnect',
    params: { clientId: 'fresh', lastSeenServerSeq: said.serverSeq, subscriptions: ['ahp-root://', one.channel] },
  }) as { type: string; snapshots: { resource: string; fromSeq: number }[] };
  expect(owed.type).toBe('snapshot');
  expect(owed.snapshots.map((one_) => one_.resource)).toEqual(['ahp-root://', one.channel]);
  back.close();

  const again = await host.accept(peer()).handle({
    method: 'reconnect',
    params: { clientId: 'fresh', lastSeenServerSeq: Math.max(...owed.snapshots.map((one_) => one_.fromSeq)), subscriptions: ['ahp-root://', one.channel] },
  });
  expect(again).toMatchObject({ type: 'replay', missing: [] });
});

/*
 * The replay onto a released session holds: a client that held the chat from
 * before the release, replayed what landed after the chat was read back from
 * its record, holds what a client subscribing now is served. The actions since
 * the release apply to the state read back, so this is the condition that
 * replay rests on.
 */
it('leaves a client replayed onto a chat read back after its release with what a new subscriber is served', async () => {
  const knobs: Knobs = { closes: [], closed: [] };
  const { host, client, open } = await serving(knobs, { sessionResidencyLimit: 1 });
  const one = await open('one');
  const seen = await client.handle({ method: 'subscribe', params: { channel: one.chatUri } }) as {
    snapshot: { state: Bag; fromSeq: number };
  };
  await open('two');
  client.close();
  await until(() => knobs.closes.length > 0);
  expect(knobs.closed).toEqual(['one']);

  // Read back from its record by another window, and something said after.
  const other = host.accept(peer());
  await other.handle({ method: 'initialize', params: { clientId: 'other', protocolVersions: ['0.9.0'] } });
  await other.handle({ method: 'subscribe', params: { channel: one.chatUri } });
  await other.handle({
    method: 'dispatchAction',
    params: { channel: one.chatUri, action: { type: 'chat/draftChanged', draft: { text: 'after the release', origin: { kind: 'user' } } } },
  });
  await settle(4);

  const back = host.accept(peer());
  const answer = await back.handle({
    method: 'reconnect',
    params: { clientId: 'window', lastSeenServerSeq: seen.snapshot.fromSeq, subscriptions: [one.chatUri] },
  }) as { type: string; actions: { channel: string; action: Bag }[] };
  expect(answer.type).toBe('replay');
  const replayed = answer.actions
    .filter((one_) => one_.channel === one.chatUri)
    .reduce((state, one_) => chatReducer(state as never, one_.action as never) as unknown as Bag, seen.snapshot.state);
  const newcomer = host.accept(peer());
  await newcomer.handle({ method: 'initialize', params: { clientId: 'newcomer', protocolVersions: ['0.9.0'] } });
  const fresh = await newcomer.handle({ method: 'subscribe', params: { channel: one.chatUri } }) as {
    snapshot: { state: Bag };
  };
  /*
   * Compared with each turn's start and the chat's last change taken off,
   * which VS Code's own restore reads from the agent's record: a restored turn
   * starts at its SDK message's time, and a restored default chat last changed
   * at the agent's modified time, so its replay onto a restored session holds
   * the record's.
   * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/claude/claudeReplayMapper.ts#L287
   * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/claude/claudeReplayMapper.ts#L354
   * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/agentService.ts#L14773
   */
  const untimed = ({ modifiedAt: _at, ...state }: Bag): Bag => ({
    ...state,
    turns: ((state.turns ?? []) as Bag[]).map(({ startedAt: _started, ...turn }) => turn),
  });
  expect(untimed(replayed)).toEqual(untimed(fresh.snapshot.state));
});

/*
 * A chat read back from its record holds no queue where nothing is queued, as
 * it held none live: the protocol's reducer clears an emptied queue to
 * nothing, and VS Code's host opens a chat's state with none.
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/common/state/sessionState.ts#L660-L676
 */
it('reads a chat back after its release with no queue where nothing is queued, as it held live', async () => {
  const knobs: Knobs = { closes: [], closed: [] };
  const { host, client, open } = await serving(knobs, { sessionResidencyLimit: 1 });
  const one = await open('one');
  const live = await client.handle({ method: 'subscribe', params: { channel: one.chatUri } }) as { snapshot: { state: Bag } };
  await open('two');
  client.close();
  await until(() => knobs.closes.length > 0);
  expect(knobs.closed).toEqual(['one']);

  const other = host.accept(peer());
  await other.handle({ method: 'initialize', params: { clientId: 'other', protocolVersions: ['0.9.0'] } });
  const back = await other.handle({ method: 'subscribe', params: { channel: one.chatUri } }) as { snapshot: { state: Bag } };
  expect(live.snapshot.state).not.toHaveProperty('queuedMessages');
  expect(back.snapshot.state).not.toHaveProperty('queuedMessages');
});

/*
 * A finished turn reads back after its release as the chat held it, complete:
 * the protocol's `Turn` says how each turn ended, and a read after a release
 * serves the turns the backend kept.
 * https://github.com/microsoft/agent-host-protocol/blob/v1.0.0/types/channels-chat/state.ts#L710-L730
 */
it('reads a finished turn back after its release as complete, as the chat held it', async () => {
  const knobs: Knobs = { closes: [], closed: [] };
  const { host, client, open } = await serving(knobs, { sessionResidencyLimit: 1 });
  const one = await open('one');
  const live = await client.handle({ method: 'subscribe', params: { channel: one.chatUri } }) as { snapshot: { state: Bag } };
  await open('two');
  client.close();
  await until(() => knobs.closes.length > 0);
  expect(knobs.closed).toEqual(['one']);

  const other = host.accept(peer());
  await other.handle({ method: 'initialize', params: { clientId: 'other', protocolVersions: ['0.9.0'] } });
  const back = await other.handle({ method: 'subscribe', params: { channel: one.chatUri } }) as { snapshot: { state: Bag } };
  const ended = (state: Bag): unknown[] => ((state.turns ?? []) as Bag[]).map((turn) => turn.state);
  expect(ended(live.snapshot.state)).toEqual(['complete']);
  expect(ended(back.snapshot.state)).toEqual(['complete']);
});

/*
 * A session's default chat holds no title of its own until it is given one,
 * and reads as its session's, live and read back: the backend titles the
 * session from its first message, and the chat goes on reading as the session,
 * as VS Code's host keeps a default chat's title empty while it inherits its
 * session's.
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/agentHostStateManager.ts#L1668-L1675
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/agentHostStateManager.ts#L1733-L1738
 */
it('holds a default chat with no title of its own as its session\'s, live and read back after its release', async () => {
  const knobs: Knobs = { closes: [], closed: [] };
  const { host, client, open } = await serving(knobs, { sessionResidencyLimit: 1 });
  const one = await open('one');
  const subscribed = async (to: typeof client, channel: string): Promise<Bag> =>
    ((await to.handle({ method: 'subscribe', params: { channel } })) as { snapshot: { state: Bag } }).snapshot.state;
  const live = { session: await subscribed(client, one.channel), chat: await subscribed(client, one.chatUri) };
  await open('two');
  client.close();
  await until(() => knobs.closes.length > 0);
  expect(knobs.closed).toEqual(['one']);

  const other = host.accept(peer());
  await other.handle({ method: 'initialize', params: { clientId: 'other', protocolVersions: ['0.9.0'] } });
  const back = { session: await subscribed(other, one.channel), chat: await subscribed(other, one.chatUri) };
  for (const held of [live, back]) {
    expect(held.session.title).toBe('hello');
    expect((held.session.chats as Bag[])[0]).toMatchObject({ resource: one.chatUri, title: '' });
    expect(held.chat.title).toBe('');
  }
});

/*
 * A default chat takes its session's title as its own once the session has
 * another chat, and keeps it through a rename of the session, live and read
 * back after its release: the store keeps it beside the session's own, as VS
 * Code's host snapshots a default chat's title when a chat is added and
 * restores it.
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/agentHostStateManager.ts#L1855-L1862
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/chatContributions/sessionTitle/sessionTitleContribution.ts#L74-L100
 */
it('keeps a default chat\'s own title from when its session gained a chat, through a rename, live and read back', async () => {
  const knobs: Knobs = { closes: [], closed: [] };
  const { host, client, open } = await serving(knobs, { sessionResidencyLimit: 1 });
  const one = await open('one');
  const subscribed = async (to: typeof client, channel: string): Promise<Bag> =>
    ((await to.handle({ method: 'subscribe', params: { channel } })) as { snapshot: { state: Bag } }).snapshot.state;
  const peerChat = 'ahp-chat:/peer';
  await client.handle({ method: 'createChat', params: { channel: one.channel, chat: peerChat } });
  // Something said in it, so the session sleeps with both chats.
  await client.handle({
    method: 'dispatchAction',
    params: { channel: peerChat, action: { type: 'chat/turnStarted', turnId: 'peer-0', startedAt: new Date().toISOString(), message: { text: 'second', origin: { kind: 'user' } } } },
  });
  for (let i = 0; i < 200 && ((await subscribed(client, peerChat)).turns as Bag[]).length === 0; i++) await settle(1);
  await client.handle({ method: 'dispatchAction', params: { channel: one.channel, action: { type: 'session/titleChanged', title: 'Renamed' } } });
  await settle(4);
  const live = { session: await subscribed(client, one.channel), chat: await subscribed(client, one.chatUri) };
  await open('two');
  client.close();
  await until(() => knobs.closed?.includes('one') === true);

  const other = host.accept(peer());
  await other.handle({ method: 'initialize', params: { clientId: 'other', protocolVersions: ['0.9.0'] } });
  const back = { session: await subscribed(other, one.channel), chat: await subscribed(other, one.chatUri) };
  expect(live.session.title).toBe('Renamed');
  for (const held of [live, back]) {
    expect((held.session.chats as Bag[]).find((row) => row.resource === one.chatUri)).toMatchObject({ title: 'hello' });
    expect(held.chat.title).toBe('hello');
  }
});

it('lets an archived session go once nobody watches it, whatever the count', async () => {
  // https://github.com/microsoft/vscode/blob/a4e689ae13ef7a1fe9b515656b51c9be7c274294/src/vs/platform/agentHost/node/agentSessionResidency.ts#L318-L338
  const knobs: Knobs = { closes: [] };
  const { host, client, open } = await serving(knobs);
  const one = await open('one');
  const seen = await client.handle({ method: 'subscribe', params: { channel: one.chatUri } }) as { snapshot: { fromSeq: number } };
  await client.handle({
    method: 'dispatchAction',
    params: { channel: one.channel, clientSeq: 1, action: { type: 'session/isArchivedChanged', isArchived: true } },
  });
  await settle();
  // Watched, so held.
  expect(knobs.closes).toEqual([]);

  client.close();
  await until(() => knobs.closes.length > 0);
  // Opened again from its record when its client comes back, and replayed onto what that client holds.
  const back = host.accept(peer());
  const answer = await back.handle({
    method: 'reconnect',
    params: { clientId: 'window', lastSeenServerSeq: seen.snapshot.fromSeq, subscriptions: [one.chatUri] },
  });
  expect(answer).toMatchObject({ type: 'replay', missing: [] });
});

it('sleeps the least recently used quiet session over the count limit', async () => {
  const knobs: Knobs = { closes: [], closed: [] };
  const { time, open, awake, listed } = await serving(knobs, { sessionResidencyLimit: 2 });
  const one = await open('one');
  await one.leave();
  time.pass(0.1);
  const two = await open('two');
  await two.leave();
  time.pass(0.1);
  expect(awake()).toBe(2);

  // A third session's turn start puts three over a limit of two.
  await open('three');
  await until(() => knobs.closes.length > 0);
  expect(awake()).toBe(2);
  expect(knobs.closed).toEqual(['one']);
  // The oldest turn start went, and every one of them is still listed: asleep
  // is not disposed.
  const rows = await listed();
  expect(rows).toEqual(expect.arrayContaining([one.resource, two.resource, 'ahp-session:/three']));
  expect(rows).toHaveLength(3);
});

it('counts a subscribe as recent, so the session looked at last is not the one let go', async () => {
  // https://github.com/microsoft/vscode/blob/a4e689ae13ef7a1fe9b515656b51c9be7c274294/src/vs/platform/agentHost/node/agentService.ts#L11633-L11634
  const knobs: Knobs = { closes: [], closed: [] };
  const { client, open, awake } = await serving(knobs, { sessionResidencyLimit: 2 });
  const one = await open('one');
  await one.leave();
  const two = await open('two');
  await two.leave();
  // A look at the first: it is the more recent of the two now.
  await client.handle({ method: 'subscribe', params: { channel: one.channel } });
  await client.handle({ method: 'unsubscribe', params: { channel: one.channel } });

  await open('three');
  await until(() => knobs.closes.length > 0);
  expect(awake()).toBe(2);
  expect(knobs.closed).toEqual(['two']);
});

it('sleeps an archived session at once', async () => {
  const knobs: Knobs = { closes: [] };
  const { client, open, awake } = await serving(knobs);
  const one = await open('one');
  await one.leave();
  await client.handle({
    method: 'dispatchAction',
    params: { channel: one.channel, clientSeq: 1, action: { type: 'session/isArchivedChanged', isArchived: true } },
  });
  await until(() => knobs.closes.length > 0);
  expect(awake()).toBe(0);
});

it('sleeps an archived session whose chat never spoke', async () => {
  const knobs: Knobs = { closes: [] };
  const { draft, archive, awake } = await serving(knobs);
  const channel = await draft('quiet');
  expect(awake()).toBe(1);
  await archive(channel, 1);
  await until(() => knobs.closes.length > 0);
  expect(awake()).toBe(0);
});

it('keeps an archived session awake when resumable answers false and its chat has turns', async () => {
  const knobs: Knobs = { closes: [], resumable: false };
  const { open, archive, awake } = await serving(knobs);
  const one = await open('one');
  await one.leave();
  await archive(one.channel, 1);
  await settle();
  expect(awake()).toBe(1);
  expect(knobs.closes).toEqual([]);
});

it('keeps a session whose chat never spoke awake past the timeout', async () => {
  const knobs: Knobs = { closes: [] };
  const { client, time, draft, awake } = await serving(knobs);
  await draft('quiet');
  // Its annotations watched, which keeps an unused draft from being removed
  // and does not keep a session awake, so the sweep is what is read here.
  await client.handle({ method: 'subscribe', params: { channel: 'ahp-annotations:/quiet' } });
  time.pass(31);
  await settle();
  time.pass(31);
  await settle();
  expect(awake()).toBe(1);
  expect(knobs.closes).toEqual([]);
});

it('#37426: a stop sleeps a never-spoken session whose chat is not resumable', async () => {
  const knobs: Knobs = { closes: [], resumable: false };
  const { client, draft, awake } = await serving(knobs);
  const channel = await draft('quiet');
  expect(awake()).toBe(1);
  await client.handle({
    method: 'dispatchAction',
    params: { channel, clientSeq: 1, action: { type: 'session/isArchivedChanged', isArchived: true, stopping: true } },
  });
  await until(() => knobs.closes.length > 0);
  expect(awake()).toBe(0);
  expect(knobs.closes).toEqual(['stopping']);
});

/*
 * #37426: the stop does not just archive. It first cancels the seat's turn on
 * one connection, drops that connection, and offers the archive on another,
 * while it watches the child go. A never-spoken seat must sleep under that
 * ordering too, or the window expires and the child is reaped with SIGTERM.
 */
it('#37426: a stop that cancels a turn and then archives still sleeps a never-spoken session', async () => {
  const knobs: Knobs = { closes: [] };
  const { client, draft, awake } = await serving(knobs);
  const channel = await draft('quiet');
  const opened = (await client.handle({ method: 'subscribe', params: { channel } })) as {
    snapshot: { state: { defaultChat: string } };
  };
  const chatUri = opened.snapshot.state.defaultChat;
  await client.handle({ method: 'subscribe', params: { channel: chatUri } });
  // The stop's first act: cancel the seat's turn on a chat it watches.
  await client.handle({
    method: 'dispatchAction',
    params: { channel: chatUri, clientSeq: 1, action: { type: 'chat/turnCancelled' } },
  });
  await settle();
  // Then it drops the watch, and offers the archive it sleeps the seat with.
  await client.handle({ method: 'unsubscribe', params: { channel: chatUri } });
  await client.handle({ method: 'unsubscribe', params: { channel } });
  await client.handle({
    method: 'dispatchAction',
    params: { channel, clientSeq: 2, action: { type: 'session/isArchivedChanged', isArchived: true } },
  });
  await until(() => knobs.closes.length > 0);
  expect(awake()).toBe(0);
});

// ahpio/ahpd#548: an archive is asked by a person, so a never-spoken chat that cannot be resumed
// sleeps for it as a stop does; one with turns stays awake. Upstream's two tests, which the rc.2
// merge 0780e3021 dropped in favour of the 0.15 form.
it('sleeps an archived session whose chat never spoke though resumable answers false', async () => {
  const knobs: Knobs = { closes: [], resumable: false };
  const { draft, archive, awake } = await serving(knobs);
  const channel = await draft('quiet');
  await archive(channel, 1);
  await until(() => knobs.closes.length > 0);
  expect(awake()).toBe(0);
});

it('keeps an archived session awake when resumable answers false and its chat has turns', async () => {
  const knobs: Knobs = { closes: [], resumable: false };
  const { open, archive, awake } = await serving(knobs);
  const one = await open('one');
  await one.leave();
  await archive(one.channel, 1);
  await settle();
  expect(awake()).toBe(1);
  expect(knobs.closes).toEqual([]);
});

it('asks for the sleep again when an archive is offered again, and says why the first was refused', async () => {
  const knobs: Knobs = { closes: [] };
  const said: string[] = [];
  const { client, draft, archive, awake } = await serving(knobs, { onEvent: (line) => { said.push(line); } });
  const channel = await draft('quiet');
  await client.handle({ method: 'subscribe', params: { channel } });
  await archive(channel, 1);
  await settle();
  expect(knobs.closes).toEqual([]);
  // #39561: the refusal names the connection that kept the sleep off, not just that one did.
  expect(said).toContain(`${channel} did not sleep for its archive: a client watches it: ${channel} watched by client window`);

  // Nothing said in it, so the residency does not count it and lets nothing go.
  await client.handle({ method: 'unsubscribe', params: { channel } });
  await settle();
  expect(awake()).toBe(1);

  // The flag is set already, and the offer asks for the sleep all the same.
  await archive(channel, 2);
  await until(() => knobs.closes.length > 0);
  expect(awake()).toBe(0);
});

it('names the watching client and its socket in a refusal', async () => {
  const knobs: Knobs = { closes: [] };
  const said: string[] = [];
  const { host, draft, archive } = await serving(knobs, { onEvent: (line) => { said.push(line); } });
  const channel = await draft('watched');
  // A second client on a socket watches it; the first watches only the root.
  const other = host.accept(peer(), undefined, undefined, { socket: 7 });
  await other.handle({ method: 'initialize', params: { clientId: 'second', protocolVersions: ['0.9.0'] } });
  await other.handle({ method: 'subscribe', params: { channel } });
  await archive(channel, 1);
  await settle();
  expect(knobs.closes).toEqual([]);
  expect(said).toContain(`${channel} did not sleep for its archive: a client watches it: ${channel} watched by client second on socket 7`);
  other.close();
});

/*
 * VS Code's host refuses an archive of a default chat without restoring the
 * session it is in.
 * https://github.com/microsoft/vscode/blob/a4e689ae13ef7a1fe9b515656b51c9be7c274294/src/vs/platform/agentHost/node/agentService.ts#L12120-L12122
 */
it('wakes nothing for an archive of a sleeping session\'s default chat, and archives nothing', async () => {
  const knobs: Knobs = { closes: [] };
  const { client, time, open, awake } = await serving(knobs);
  const one = await open('one');
  await one.leave();
  time.pass(31);
  await until(() => knobs.closes.length > 0);
  expect(awake()).toBe(0);
  const starts = knobs.starts;
  await client.handle({
    method: 'dispatchAction',
    params: { channel: one.chatUri, clientSeq: 1, action: { type: 'chat/isArchivedChanged', isArchived: true } },
  });
  await settle();
  expect(knobs.starts).toBe(starts);
  const rows = await client.handle({ method: 'listSessions', params: { channel: 'ahp-root://' } }) as {
    items: { resource: string; status: number }[];
  };
  // `SessionStatus.IsArchived` is 64.
  expect((rows.items.find((row) => row.resource === one.resource)?.status ?? 0) & 64).toBe(0);
});

/*
 * VS Code's host takes a chat's read on a session it has not restored into
 * the session's record without restoring it, the session's read bit
 * following, and says the client's action.
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/agentService.ts#L12557-L12577
 */
it('marks a sleeping session\'s chat read and unread without waking it, and the session follows', async () => {
  const knobs: Knobs = { closes: [] };
  const { client, time, open, awake } = await serving(knobs);
  const one = await open('one');
  await one.leave();
  time.pass(31);
  await until(() => knobs.closes.length > 0);
  expect(awake()).toBe(0);
  const starts = knobs.starts;
  const status = async (): Promise<number> => ((await client.handle({ method: 'listSessions', params: { channel: 'ahp-root://' } })) as {
    items: { resource: string; status: number }[];
  }).items.find((row) => row.resource === one.resource)?.status ?? 0;
  for (const isRead of [false, true, false]) {
    await client.handle({
      method: 'dispatchAction',
      params: { channel: one.chatUri, clientSeq: 1, action: { type: 'chat/isReadChanged', isRead } },
    });
    await settle();
    // `SessionStatus.IsRead` is 32.
    expect((await status()) & 32).toBe(isRead ? 32 : 0);
  }
  expect(knobs.starts).toBe(starts);
});

it('closes each chat with close(\'stopping\'), and keeps its terminals and rule state', async () => {
  const knobs: Knobs = { closes: [] };
  const shells = shellTerminals();
  const opened: Terminal[] = [];
  const { client, time, open, awake } = await serving(knobs, {
    terminals: { create: (options) => { const one = shells.create(options); opened.push(one); return one; } },
  });
  const one = await open('one');
  await client.handle({
    method: 'createTerminal',
    params: { channel: 'ahp-terminal:/kept', claim: { kind: 'session', session: one.resource, chat: one.chatUri }, cwd: `file://${tmpdir()}` },
  });
  expect(opened).toHaveLength(1);
  await one.leave();

  time.pass(31);
  await until(() => knobs.closes.length > 0);
  expect(awake()).toBe(0);
  expect(knobs.closes).toEqual(['stopping']);
  // The shell is the session's still: running, and listed on the root.
  expect(opened[0]?.exitCode()).toBeUndefined();
  const terminals = ((await client.handle({ method: 'subscribe', params: { channel: 'ahp-root://' } })) as {
    snapshot: { state: { terminals: { resource: string }[] } };
  }).snapshot.state.terminals;
  expect(terminals.map((one) => one.resource)).toContain('ahp-terminal:/kept');
  opened[0]?.close();
});

it('lists a sleeping session in the catalogue, and counts it among no sessions running a turn, as VS Code\'s host', async () => {
  const knobs: Knobs = { closes: [] };
  const { time, open, active, awake, listed } = await serving(knobs);
  const one = await open('one');
  await one.leave();
  time.pass(31);
  await until(() => knobs.closes.length > 0);
  expect(awake()).toBe(0);
  // Asleep is not disposed, and a session asleep runs no turn.
  expect(await active()).toBe(0);
  expect(await listed()).toContain(one.resource);
});

/*
 * Under `agentOffSessions: finish`, turning an agent off lets a running turn
 * finish and then puts the session to sleep. A session with no running turn
 * sleeps at once, as under `sleep`.
 */
it('puts a quiet session to sleep at once when its agent is turned off, under agentOffSessions finish', async () => {
  const knobs: Knobs = { closes: [] };
  const { host, open, awake } = await serving(knobs, { agentOffSessions: 'finish' });
  await open('one');
  expect(awake()).toBe(1);

  // A client that watches it does not keep it awake.
  await host.agentTurnedOff('echo');
  expect(knobs.closes).toEqual(['stopping']);
  expect(awake()).toBe(0);
});

it('puts a session to sleep when its turn ends, not before, when its agent is turned off under agentOffSessions finish', async () => {
  const knobs: Knobs = { closes: [] };
  const { host, time, open, awake } = await serving(knobs, { agentOffSessions: 'finish' });
  await open('one');
  // `SessionStatus` 8, in progress: a turn running.
  knobs.status = 8;

  await host.agentTurnedOff('echo');
  expect(knobs.closes).toEqual([]);
  expect(awake()).toBe(1);

  delete knobs.status;
  time.pass(0);
  await until(() => knobs.closes.length > 0);
  expect(knobs.closes).toEqual(['stopping']);
  expect(awake()).toBe(0);
});

for (const agentOffSessions of ['sleep', 'finish'] as const) {
  it(`puts a session whose chat cannot be resumed to sleep when its agent is turned off, and keeps it awake past the timeout, under agentOffSessions ${agentOffSessions}`, async () => {
    const knobs: Knobs = { closes: [], resumable: false };
    const { host, time, open, awake } = await serving(knobs, { agentOffSessions });
    const one = await open('one');
    await one.leave();

    // Its quiet does not let it go: there is no conversation to resume it by.
    time.pass(31);
    await settle();
    expect(awake()).toBe(1);

    // Its agent turned off does: the chat keeps its turns, and stops.
    await host.agentTurnedOff('echo');
    await until(() => knobs.closes.length > 0);
    expect(knobs.closes).toEqual(['stopping']);
    expect(awake()).toBe(0);
  });
}

it('keeps a session of another agent awake when one agent is turned off, under agentOffSessions finish', async () => {
  const knobs: Knobs = { closes: [] };
  const theirs: Knobs = { closes: [] };
  const { host, open } = await serving(knobs, { agentOffSessions: 'finish', also: [{ ...wrapped(temp(), theirs), provider: 'other' }] });
  await open('one');
  await open('two', 'other');

  await host.agentTurnedOff('echo');
  expect(knobs.closes).toEqual(['stopping']);
  expect(theirs.closes).toEqual([]);
});

/*
 * Off means off: a person's message during the last turn keeps nothing
 * awake. A start is refused as any turn on an agent turned off is, and a
 * queued message stays pending in the chat's state through the sleep, until
 * the agent is on again and the session wakes.
 */
it('puts a session to sleep after its turn though a person sends it a message, under agentOffSessions finish', async () => {
  const knobs: Knobs = { closes: [] };
  const off = new Set<string>();
  const { host, time, open, awake } = await serving(knobs, { agentOffSessions: 'finish', disabledAgents: () => off });
  const one = await open('one');
  await open('two');
  knobs.status = 8;
  off.add('echo');
  await host.agentTurnedOff('echo');
  expect(knobs.closes).toEqual([]);

  await one.say('still here');
  delete knobs.status;
  time.pass(0);
  await until(() => knobs.closes.length === 2);
  expect(knobs.closes).toEqual(['stopping', 'stopping']);
  expect(awake()).toBe(0);
});

/** A host under `finish` whose `echo` is off, with one session whose turn runs, and readers of its chat. */
async function offDuringATurn(knobs: Knobs) {
  const off = new Set<string>();
  const served = await serving(knobs, { agentOffSessions: 'finish', disabledAgents: () => off });
  const one = await served.open('one');
  /** The chat's state as a client is served it. */
  const chat = async (): Promise<Bag> =>
    ((await served.client.handle({ method: 'subscribe', params: { channel: one.chatUri } })) as { snapshot: { state: Bag } }).snapshot.state;
  const queued = async (): Promise<unknown[]> => ((await chat()).queuedMessages as Bag[] | undefined ?? []).map((one) => one.id);
  const said = async (): Promise<unknown[]> => ((await chat()).turns as Bag[]).map((turn) => (turn.message as Bag).text);
  knobs.status = 8;
  off.add('echo');
  await served.host.agentTurnedOff('echo');
  await one.queue('q', 'after the turn');
  await settle();
  return { ...served, off, one, queued, said };
}

it('keeps a message queued during the last turn pending through the sleep, and runs it once the agent is on, under agentOffSessions finish', async () => {
  const knobs: Knobs = { closes: [] };
  const { host, time, awake, off, queued, said } = await offDuringATurn(knobs);
  expect(await queued()).toEqual(['q']);
  delete knobs.status;
  time.pass(0);
  await until(() => knobs.closes.length > 0);
  await settle();
  expect(awake()).toBe(0);
  // Asleep with the message still pending, and no turn run for it.
  expect(await queued()).toEqual(['q']);
  expect(await said()).toEqual(['hello']);

  // On again, the session wakes for the message, and it runs.
  off.delete('echo');
  await host.agentTurnedOn('echo');
  for (let i = 0; i < 200 && (await said()).length < 2; i++) await settle(1);
  expect(awake()).toBe(1);
  expect(await said()).toEqual(['hello', 'after the turn']);
  expect(await queued()).toEqual([]);
});

it('runs a message queued during the last turn on a session still awake when the agent is turned on again, under agentOffSessions finish', async () => {
  const knobs: Knobs = { closes: [] };
  const { host, time, awake, off, queued, said } = await offDuringATurn(knobs);
  expect(await queued()).toEqual(['q']);

  off.delete('echo');
  await host.agentTurnedOn('echo');
  for (let i = 0; i < 200 && (await said()).length < 2; i++) await settle(1);
  expect(await said()).toEqual(['hello', 'after the turn']);
  expect(await queued()).toEqual([]);
  // The sleep the disable asked for is dropped: nothing was woken, and nothing sleeps.
  delete knobs.status;
  time.pass(0);
  await settle();
  expect(knobs.starts).toBe(1);
  expect(knobs.closes).toEqual([]);
  expect(awake()).toBe(1);
});

it('leaves a session asleep that holds no queued message when its agent is turned on again, under agentOffSessions finish', async () => {
  const knobs: Knobs = { closes: [] };
  const off = new Set<string>();
  const { host, open, awake } = await serving(knobs, { agentOffSessions: 'finish', disabledAgents: () => off });
  await open('one');
  off.add('echo');
  await host.agentTurnedOff('echo');
  expect(awake()).toBe(0);

  off.delete('echo');
  await host.agentTurnedOn('echo');
  await settle();
  expect(knobs.starts).toBe(1);
  expect(awake()).toBe(0);
});

it('never sleeps with sleepAfterMinutes 0 and sessionResidencyLimit 0', async () => {
  const knobs: Knobs = { closes: [] };
  const { time, open, awake } = await serving(knobs, { sleepAfterMinutes: 0, sessionResidencyLimit: 0 });
  const one = await open('one');
  await one.leave();
  await (await open('two')).leave();
  time.pass(24 * 60);
  await settle();
  expect(awake()).toBe(2);
  expect(knobs.closes).toEqual([]);
});

it('waits on host close for a sleep whose agent is still closing', async () => {
  const knobs: Knobs = { closes: [] };
  const { host, time, open } = await serving(knobs);
  const one = await open('one');
  await one.leave();
  let exited!: () => void;
  knobs.exiting = new Promise<void>((done) => { exited = done; });

  time.pass(31);
  await until(() => knobs.closes.length > 0);
  let closed = false;
  void host.close().then(() => { closed = true; });
  await settle();
  expect(closed).toBe(false);

  exited();
  await until(() => closed);
  expect(closed).toBe(true);
});

/*
 * A session the residency let go gives its turns back too.
 *
 * The parsed-turns cache is an accelerator, not the record: a released session
 * that kept its turns here held a chat nobody was looking at for the life of
 * the process, which is the memory #45969 measured - 40 stored chats, every one
 * watched, 226 MB; all clients gone, 74 MB. What is owed after each release is
 * one read of the transcript on the next open, and this counts it: the same
 * session opened twice from its record reads it twice.
 */
it('drops a released session\'s cached turns, so opening it again reads its transcript', async () => {
  const reads: number[] = [];
  const knobs: Knobs = {
    closes: [],
    closed: [],
    read: (turns) => {
      reads.push(turns.length);
      return turns;
    },
  };
  const { client, time, open } = await serving(knobs, { sessionResidencyLimit: 1 });
  const watch = async (one: { channel: string; chatUri: string }): Promise<void> => {
    await client.handle({ method: 'subscribe', params: { channel: one.channel } });
    await client.handle({ method: 'subscribe', params: { channel: one.chatUri } });
  };
  const unwatch = async (one: { channel: string; chatUri: string }): Promise<void> => {
    await client.handle({ method: 'unsubscribe', params: { channel: one.chatUri } });
    await client.handle({ method: 'unsubscribe', params: { channel: one.channel } });
  };
  const one = await open('one');
  await one.leave();
  // Asleep past the default half hour, and its state still resident: its row
  // is not one the catalogue knows, so nothing evicts it here.
  time.pass(31);
  await until(() => knobs.closes.length > 0);
  const two = await open('two');
  await two.leave();
  // Two resident over a limit of one, so the sweep lets the oldest go.
  time.pass(1);
  await settle();
  // Read back from its transcript, once, and its turns kept: the cache this
  // case is about, filled.
  await watch(one);
  await unwatch(one);
  expect(reads).toEqual([1]);
  const three = await open('three');
  await three.leave();
  // Read after the two younger sessions, so it is the oldest again and the
  // sweep lets the same session go a second time.
  await watch(two);
  await unwatch(two);
  await watch(three);
  await unwatch(three);
  time.pass(1);
  await settle();
  // Released, and what it read is not kept: the record answers again, which
  // is one more read of it than the cache would have asked for.
  const before = reads.length;
  await watch(one);
  await unwatch(one);
  expect(reads.length).toBe(before + 1);
});
