import { mkdirSync } from 'node:fs';
import { expect, it } from 'vitest';
import { SUPPORTED_PROTOCOL_VERSIONS } from '@microsoft/agent-host-protocol';
import { createHost, ROOT } from '../src/host.js';
import { createPeer, receive } from '../src/rpc.js';
import { nestedAgent } from '../src/sessions/nested.js';
import { STANDING_CHECK } from '../src/queued-standing.js';
import { echo } from '../../../examples/echo/agent.js';
import { WAIT_MS } from '../../../tools/wait.ts';
import type { Agent, Start } from '../src/types/agent.js';
import type { HostOptions } from '../src/types/host.js';
import type { NestedHost } from '../src/sessions/nested.js';
import type { Handler, Wire } from '../src/types/rpc.js';
import type { Principal } from '../src/types/users.js';

/*
 * The standing check between a hub and a node.
 *
 * The first two cases drive the hub's side through the nested proxy: a real
 * `createHost` inside, reached over an in-memory pipe rather than a process,
 * and its own peer used to send the check exactly as a host inside would.
 *
 * The later cases drive the node's side directly: a real `createHost` accepting
 * a peer the test answers as the hub, so the test controls when the check is
 * answered and can watch the message wait, then start.
 */

const PROVIDER = 'cofold';
const PLUGINS = ['@ahpd/agent-cofold'];
const REPO_ROOT = '/tmp/ahpd-nested-standing';
/** The session inside, as the node names it, which the hub's relay made from the outer one. */
const INNER_SESSION = 'ahp-session:/outer';

type Bag = Record<string, any>;

/**
 * Wait for something the proxy does asynchronously, without a fixed sleep, for
 * the same time on every system: a count of tries is three times as long on
 * Windows, whose timers fire every 15 ms or so.
 */
const until = async (check: () => boolean, ms = WAIT_MS): Promise<void> => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (check()) return;
    await new Promise((resolve) => { setTimeout(resolve, 5); });
  }
  throw new Error(`still waiting after ${ms} ms`);
};

function listeners() {
  const held = new Map<string, ((...args: unknown[]) => void)[]>();
  const fire = (event: string, ...args: unknown[]): void => { for (const listener of held.get(event) ?? []) listener(...args); };
  return {
    on: (event: string, listener: (...args: unknown[]) => void): void => { held.set(event, [...(held.get(event) ?? []), listener]); },
    end: (code: number | null, signal: string | null): void => { fire('exit', code, signal); fire('close', code, signal); },
  };
}

/** One connection to a node, from the test's side of its wire. */
interface Dialed {
  out: Bag[];
  peer: ReturnType<typeof createPeer>;
  send(message: Bag): void;
  write(line: string): void;
}

/**
 * A host inside, behind a fake process, with its own peer kept.
 *
 * The peer is the node's side of the wire: the test sends the standing check
 * from it exactly as a host inside would, and the hub answers on the other
 * end. `dial` opens another connection to the same host, as a hub that went
 * and came back does.
 */
const innerHost = (agent: Agent, more: Partial<HostOptions> = {}, { root = false }: { root?: boolean } = {}) => {
  mkdirSync(REPO_ROOT, { recursive: true });
  const host = createHost({ path: REPO_ROOT, agents: [agent], ...more });
  const listenersOut: ((chunk: unknown) => void)[] = [];
  const dial = (echo?: (text: string) => void): Dialed => {
    const out: Bag[] = [];
    const wire: Wire = {
      send: (text) => {
        try { out.push(JSON.parse(text) as Bag); } catch { /* one frame per write */ }
        echo?.(`${text}\n`);
      },
      close: () => { /* the fake process stays open until the test ends it */ },
      isOpen: () => true,
    };
    const peer = createPeer(wire);
    const accepted = host.accept(peer, undefined, root);
    const handler: Handler = (request) => accepted.handle(request);
    const write = (line: string): void => { receive(line, peer, handler); };
    return {
      out, peer, write,
      send: (message) => { write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`); },
    };
  };
  const first = dial((text) => { for (const listener of listenersOut) listener(text); });
  const ends = listeners();
  const messages: Bag[] = [];
  const proc = {
    stdin: {
      write: (text: string): void => {
        for (const line of String(text).split('\n')) {
          if (line.trim() === '') continue;
          messages.push(JSON.parse(line) as Bag);
          first.write(line);
        }
      },
      on: () => { /* an in-memory pipe never fails */ },
      end: () => { /* nor closes under the writer */ },
    },
    stdout: { on: (_event: string, listener: (chunk: unknown) => void) => { listenersOut.push(listener); } },
    stderr: { on: () => { /* nothing reads it here */ } },
    on: ends.on,
    kill: () => { setImmediate(() => { ends.end(null, 'SIGTERM'); }); return true; },
  } as unknown as NestedHost;
  return { host, proc, peer: first.peer, messages, out: first.out, dial };
};

/** The least a session is, for a proxy driven without the host. */
const start = (emit: (channel: 'session' | 'chat' | 'terminal', action: Bag) => void): Start => ({
  uri: 'ahp-session:/outer',
  chatUri: 'ahp-chat:/outer',
  settings: { computer: 'computer://box' },
  emit,
} as unknown as Start);

/** The echo backend, under the provider the inner host serves. */
const backend = (pace = 0): Agent => ({ ...echo({ path: REPO_ROOT, pace }), provider: PROVIDER, displayName: 'Cofold' });

/** What a session emitted, in order, with the channel it came out on. */
const recorder = (): { seen: { channel: string; action: Bag }[]; emit: (channel: 'session' | 'chat' | 'terminal', action: Bag) => void } => {
  const seen: { channel: string; action: Bag }[] = [];
  return { seen, emit: (channel, action) => { seen.push({ channel, action }); } };
};

/** The dispatch the hub wrote to the node for an action, if it has reached it. */
const relayed = (messages: Bag[], type: string, match: (action: Bag) => boolean): boolean =>
  messages.some((message) => message.method === 'dispatchAction'
    && message.params?.action?.type === type
    && match(message.params.action as Bag));

/** A person whose standing the test can take away, as the directory does when someone is removed. */
const person = (): { principal: Principal; gone: () => void } => {
  let standing = true;
  return {
    principal: { id: 'user:ana', roles: [], can: () => true, standing: () => standing },
    gone: () => { standing = false; },
  };
};

/** Long enough that the node's turn is still running while the test asks twice. */
const SLOW = Array.from({ length: 80 }, (_, at) => `word${at}`).join(' ');

/** The activity a node shows while the hub has not said whether a sender stands. */
const WAITING = 'Waiting for the hub to confirm standing';

/** A frame the test sends a node, as its hub does. */
const toNode = (node: ReturnType<typeof innerHost>, message: Bag): void => {
  node.proc.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
};

let request = 0;
let sequence = 0;

/** A request to a node, as its hub asks one, and what it answered. */
const askNode = async (node: ReturnType<typeof innerHost>, method: string, params: unknown): Promise<Bag> => {
  const id = ++request;
  toNode(node, { id, method, params });
  await until(() => node.out.some((one) => one.id === id && (one.result !== undefined || one.error !== undefined)));
  const answer = node.out.find((one) => one.id === id) as Bag;
  if (answer.error !== undefined) throw new Error(`${method}: ${String((answer.error as Bag).message)}`);
  return answer.result as Bag;
};

/** What a node said on one channel, in order. */
const sentOn = (node: ReturnType<typeof innerHost>, channel: string): Bag[] =>
  node.out
    .filter((one) => one.method === 'action' && one.params?.channel === channel)
    .map((one) => one.params.action as Bag);

/** The checks a node asked the hub. */
const askedFrom = (node: ReturnType<typeof innerHost>): Bag[] =>
  node.out.filter((one) => one.method === STANDING_CHECK && one.id !== undefined);

/** Answer every check the node asked that this test has not answered yet. */
const answerAll = (node: ReturnType<typeof innerHost>, answered: Set<unknown>, result: Bag): void => {
  for (const check of askedFrom(node)) {
    if (answered.has(check.id)) continue;
    answered.add(check.id);
    toNode(node, { id: check.id, result });
  }
};

/** A request to a connection the test dialled to a node, and what it answered. */
const askWire = async (wire: Dialed, method: string, params: unknown): Promise<Bag> => {
  const id = ++request;
  wire.send({ id, method, params });
  await until(() => wire.out.some((one) => one.id === id && (one.result !== undefined || one.error !== undefined)));
  const answer = wire.out.find((one) => one.id === id) as Bag;
  if (answer.error !== undefined) throw new Error(`${method}: ${String((answer.error as Bag).message)}`);
  return answer.result as Bag;
};

/** What a dialled connection heard on one channel, in order. */
const sentOnWire = (wire: Dialed, channel: string): Bag[] =>
  wire.out
    .filter((one) => one.method === 'action' && one.params?.channel === channel)
    .map((one) => one.params.action as Bag);

/** The checks a dialled connection carried to the hub. */
const askedOn = (wire: Dialed): Bag[] =>
  wire.out.filter((one) => one.method === STANDING_CHECK && one.id !== undefined);

/** Answer every check a dialled connection asked that this test has not answered yet. */
const answerOn = (wire: Dialed, answered: Set<unknown>, result: Bag): void => {
  for (const check of askedOn(wire)) {
    if (answered.has(check.id)) continue;
    answered.add(check.id);
    wire.send({ id: check.id, result });
  }
};

/** Introduce the test as the node's hub, make it a session, and watch both channels. */
const openOnNode = async (
  node: ReturnType<typeof innerHost>, { check = true }: { check?: boolean } = {},
): Promise<{ session: string; chat: string }> => {
  const session = 'ahp-session:/one';
  await askNode(node, 'initialize', {
    channel: ROOT,
    clientId: 'ahpd-nested-test',
    protocolVersions: [...SUPPORTED_PROTOCOL_VERSIONS],
    ...(check ? { _meta: { [STANDING_CHECK]: true } } : {}),
  });
  await askNode(node, 'createSession', { channel: session, provider: PROVIDER });
  const listed = await askNode(node, 'subscribe', { channel: session });
  const chat = (listed.snapshot as Bag | undefined)?.state?.defaultChat;
  if (typeof chat !== 'string') throw new Error(`the session named no default chat: ${JSON.stringify(listed).slice(0, 256)}`);
  await askNode(node, 'subscribe', { channel: chat });
  return { session, chat };
};

/** Queue a message as the hub relays one. */
const queueOnNode = (node: ReturnType<typeof innerHost>, chat: string, id: string): void => {
  toNode(node, {
    method: 'dispatchAction',
    params: {
      channel: chat,
      clientSeq: ++sequence,
      action: { type: 'chat/pendingMessageSet', kind: 'queued', id, message: { text: 'later', origin: { kind: 'user' } } },
    },
  });
};

it('the hub answers admit, then principal-removed once the person is gone', async () => {
  const inner = innerHost(backend(50), {}, { root: true });
  const { emit } = recorder();
  const agent = nestedAgent(backend(), { plugins: PLUGINS, start: async () => inner.proc, timeoutMs: 1_000 });
  const session = agent.create(start(emit));
  const { principal, gone } = person();

  session.relay?.('chat', {
    type: 'chat/pendingMessageSet',
    kind: 'queued',
    id: 'q1',
    message: { text: SLOW, origin: { kind: 'user' } },
  }, undefined, principal);

  // The message reaching the node is the hub's own dispatch, sent after the
  // hub kept the source beside that transport.
  await until(() => relayed(inner.messages, 'chat/pendingMessageSet', (action) => action.id === 'q1'));

  const admitted = await inner.peer.request(STANDING_CHECK, { session: INNER_SESSION, id: 'q1' }, 2_000);
  expect(admitted).toEqual({ admit: true });

  gone();
  const removed = await inner.peer.request(STANDING_CHECK, { session: INNER_SESSION, id: 'q1' }, 2_000);
  expect(removed).toEqual({ admit: false, reason: 'principal-removed' });

  await session.close();
});

it('a message id the hub never relayed answers queued-origin-unknown', async () => {
  const inner = innerHost(backend());
  const { emit } = recorder();
  const agent = nestedAgent(backend(), { plugins: PLUGINS, start: async () => inner.proc, timeoutMs: 1_000 });
  const session = agent.create(start(emit));

  session.sendMessage('t1', 'hello');
  await until(() => relayed(inner.messages, 'chat/turnStarted', (action) => action.turnId === 't1'));

  const unknown = await inner.peer.request(STANDING_CHECK, { session: INNER_SESSION, id: 'never-relayed' }, 2_000);
  expect(unknown).toEqual({ admit: false, reason: 'queued-origin-unknown' });

  await session.close();
});

it('a node starts a relayed message once the hub admits it', async () => {
  const node = innerHost(backend(), {}, { root: true });
  const { chat } = await openOnNode(node);

  queueOnNode(node, chat, 'q1');
  await until(() => askedFrom(node).length > 0);

  // Nothing started while the hub had not answered.
  expect(sentOn(node, chat).some((action) => action.type === 'chat/turnStarted')).toBe(false);

  answerAll(node, new Set(), { admit: true });
  await until(() => sentOn(node, chat).some((action) => action.type === 'chat/turnStarted' && action.queuedMessageId === 'q1'));

  expect(sentOn(node, chat).some((action) => action.type === 'chat/error')).toBe(false);
});

it('a node ends a relayed message rejected when the hub says the person is gone', async () => {
  const node = innerHost(backend(), {}, { root: true });
  const { chat } = await openOnNode(node);

  queueOnNode(node, chat, 'q1');
  await until(() => askedFrom(node).length > 0);

  answerAll(node, new Set(), { admit: false, reason: 'principal-removed' });
  await until(() => sentOn(node, chat).some((action) => action.type === 'chat/error' && action.part?.error?.errorType === 'principal-removed'));

  const sent = sentOn(node, chat);
  expect(sent.some((action) => action.type === 'chat/turnStarted' && action.queuedMessageId === 'q1')).toBe(true);
  expect(sent.some((action) => action.type === 'chat/turnComplete')).toBe(false);
});

it('a message the hub does not answer holds with the waiting activity, then starts on admit', async () => {
  // Shorter than the defaults, so the asks run out inside the test.
  const node = innerHost(backend(), { standingCheck: { askAfterMs: [0, 10], askLimitMs: 20, drainAfterMs: [100, 1_000] } }, { root: true });
  const { chat } = await openOnNode(node);

  const began = Date.now();
  queueOnNode(node, chat, 'q1');
  await until(() => sentOn(node, chat).some((action) => action.type === 'chat/activityChanged' && action.activity === WAITING));

  // The settings, not the defaults: the hold is reached in a fraction of a second.
  expect(Date.now() - began).toBeLessThan(900);
  expect(askedFrom(node).length).toBeGreaterThanOrEqual(2);
  expect(sentOn(node, chat).some((action) => action.type === 'chat/turnStarted')).toBe(false);

  const answered = new Set<unknown>();
  await until(() => {
    answerAll(node, answered, { admit: true });
    return sentOn(node, chat).some((action) => action.type === 'chat/turnStarted' && action.queuedMessageId === 'q1');
  });

  // Admitted, so the waiting activity goes.
  await until(() => sentOn(node, chat).some((action) => action.type === 'chat/activityChanged' && action.activity === undefined));
});

it('the hub introducing itself again drains work it held', async () => {
  // The holds are long, so only the hub coming back can drain this. The one
  // ask gets a second: the first hub never answers it, and the hub that comes
  // back must answer inside it, which 20 ms is not on Windows, whose timers
  // fire every 15 ms or so.
  const node = innerHost(backend(), { standingCheck: { askAfterMs: [0], askLimitMs: 1_000, drainAfterMs: [60_000, 120_000] } }, { root: true });
  const { chat } = await openOnNode(node);

  queueOnNode(node, chat, 'q1');
  await until(() => sentOn(node, chat).some((action) => action.type === 'chat/activityChanged' && action.activity === WAITING));

  // A host answers one initialize on a connection, so the hub that comes
  // back dials again, under the same client id, and is asked from there.
  const again = node.dial();
  await askWire(again, 'initialize', {
    channel: ROOT,
    clientId: 'ahpd-nested-test',
    protocolVersions: [...SUPPORTED_PROTOCOL_VERSIONS],
    _meta: { [STANDING_CHECK]: true },
  });
  await askWire(again, 'subscribe', { channel: chat });
  await until(() => askedOn(again).length > 0);

  answerOn(again, new Set(), { admit: true });
  await until(() => sentOnWire(again, chat).some((action) => action.type === 'chat/turnStarted' && action.queuedMessageId === 'q1'));
});

it('a hub without the check has its queued work refused', async () => {
  const node = innerHost(backend(), {}, { root: true });
  const { chat } = await openOnNode(node, { check: false });

  queueOnNode(node, chat, 'q1');
  await until(() => sentOn(node, chat).some((action) => action.type === 'chat/error'
    && action.part?.error?.errorType === 'hub-no-standing-capability'));

  // The hub was never asked, and the message did not run.
  expect(askedFrom(node)).toEqual([]);
  const sent = sentOn(node, chat);
  expect(sent.some((action) => action.type === 'chat/turnStarted' && action.queuedMessageId === 'q1')).toBe(true);
  expect(sent.some((action) => action.type === 'chat/turnComplete')).toBe(false);
});
