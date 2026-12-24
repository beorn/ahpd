/*
 * A backend hears when a client starts to watch one of its sessions, and when
 * the last client stops.
 *
 * Watching any channel of the session (the session channel itself, a chat
 * channel, or annotations) counts as watching the session, as session GC
 * counts it. A second watcher calls nothing; the last unsubscribe, a closed
 * connection, and a reconnect that drops the channel each call `false` once.
 * A throw from `watched` is caught and logged at `warn` so the watch goes on.
 */

import { expect, it } from 'vitest';
import { createHost } from '../src/host.js';
import { echo } from '../../../examples/echo/agent.js';
import type { Agent } from '../src/types/agent.js';
import type { Peer } from '../src/types/rpc.js';

const DIR = '/tmp/ahpd-session-watched';

const peer = (): Peer => ({
  send: () => {},
  notify: () => {},
  request: async () => ({}),
  answered: () => {},
  close: () => {},
});

const hello = (clientId: string, initialSubscriptions: string[] = []) => ({
  method: 'initialize',
  params: { clientId, protocolVersions: ['0.9.0'], initialSubscriptions },
});

const settle = async (times = 20): Promise<void> => {
  for (let i = 0; i < times; i++) await new Promise((r) => { setTimeout(r, 0); });
};

/** Wrap echo so each spawned session records every `watched(on)` call it hears. */
const spyAgent = (onWatch?: (on: boolean, index: number) => void) => {
  const base = echo({ path: DIR, pace: 0 });
  const calls: { index: number; on: boolean }[] = [];
  let created = 0;
  const agent: Agent = {
    ...base,
    schema: () => ({
      type: 'object',
      properties: { mode: { type: 'string', title: 'Mode', sessionMutable: false } },
    }),
    create: (start) => {
      const index = created++;
      const session = base.create(start);
      return {
        ...session,
        watched: (on: boolean) => {
          calls.push({ index, on });
          onWatch?.(on, index);
        },
      };
    },
  };
  return { agent, calls };
};

it('calls watched(true) on the first subscribe and nothing on a second subscribe', async () => {
  const { agent, calls } = spyAgent();
  const host = createHost({ path: DIR, agents: [agent] });
  try {
    const a = host.accept(peer());
    const b = host.accept(peer());
    await a.handle(hello('client-a'));
    await b.handle(hello('client-b'));

    const uri = 'ahp-session:/one';
    await a.handle({ method: 'createSession', params: { channel: uri, provider: 'echo' } });
    expect(calls).toEqual([]);

    const opened = await a.handle({ method: 'subscribe', params: { channel: uri } }) as {
      snapshot: { state: { defaultChat: string } };
    };
    const chatUri = opened.snapshot.state.defaultChat;
    expect(calls).toEqual([{ index: 0, on: true }]);

    // Second subscription from the same client on the chat channel calls nothing.
    await a.handle({ method: 'subscribe', params: { channel: chatUri } });
    // Second client subscribing to the session calls nothing.
    await b.handle({ method: 'subscribe', params: { channel: uri } });
    expect(calls).toEqual([{ index: 0, on: true }]);
  } finally {
    await host.close();
  }
});

it('calls watched(false) once when the last watcher unsubscribes', async () => {
  const { agent, calls } = spyAgent();
  const host = createHost({ path: DIR, agents: [agent] });
  try {
    const a = host.accept(peer());
    const b = host.accept(peer());
    await a.handle(hello('client-a'));
    await b.handle(hello('client-b'));

    const uri = 'ahp-session:/unsub';
    await a.handle({ method: 'createSession', params: { channel: uri, provider: 'echo' } });
    await a.handle({ method: 'subscribe', params: { channel: uri } });
    await b.handle({ method: 'subscribe', params: { channel: uri } });
    expect(calls).toEqual([{ index: 0, on: true }]);

    await a.handle({ method: 'unsubscribe', params: { channel: uri } });
    expect(calls).toEqual([{ index: 0, on: true }]);

    await b.handle({ method: 'unsubscribe', params: { channel: uri } });
    expect(calls).toEqual([{ index: 0, on: true }, { index: 0, on: false }]);

    // A duplicate unsubscribe calls nothing.
    await b.handle({ method: 'unsubscribe', params: { channel: uri } });
    expect(calls).toEqual([{ index: 0, on: true }, { index: 0, on: false }]);
  } finally {
    await host.close();
  }
});

it('calls watched(false) once when the last watcher closes its connection', async () => {
  const { agent, calls } = spyAgent();
  const host = createHost({ path: DIR, agents: [agent] });
  try {
    const a = host.accept(peer());
    await a.handle(hello('client-a'));

    const uri = 'ahp-session:/closed';
    await a.handle({ method: 'createSession', params: { channel: uri, provider: 'echo' } });
    await a.handle({ method: 'subscribe', params: { channel: uri } });
    expect(calls).toEqual([{ index: 0, on: true }]);

    a.close();
    expect(calls).toEqual([{ index: 0, on: true }, { index: 0, on: false }]);
  } finally {
    await host.close();
  }
});

it('calls watched(false) once when a reconnect drops the channel, and nothing when it keeps it', async () => {
  const { agent, calls } = spyAgent();
  const host = createHost({ path: DIR, agents: [agent] });
  try {
    const a = host.accept(peer());
    await a.handle(hello('client-a'));

    const uri = 'ahp-session:/reconnect';
    await a.handle({ method: 'createSession', params: { channel: uri, provider: 'echo' } });
    await a.handle({ method: 'subscribe', params: { channel: uri } });
    expect(calls).toEqual([{ index: 0, on: true }]);

    // Reconnect keeping the channel calls nothing new.
    await a.handle({
      method: 'reconnect',
      params: { clientId: 'client-a', lastSeenServerSeq: 0, subscriptions: [uri] },
    });
    expect(calls).toEqual([{ index: 0, on: true }]);

    // Reconnect dropping the channel calls watched(false) once.
    await a.handle({
      method: 'reconnect',
      params: { clientId: 'client-a', lastSeenServerSeq: 0, subscriptions: [] },
    });
    expect(calls).toEqual([{ index: 0, on: true }, { index: 0, on: false }]);
  } finally {
    await host.close();
  }
});

it('counts a watch of a chat channel as a watch of the session', async () => {
  const { agent, calls } = spyAgent();
  const host = createHost({ path: DIR, agents: [agent] });
  try {
    const a = host.accept(peer());
    await a.handle(hello('client-a'));

    const uri = 'ahp-session:/chat-only';
    await a.handle({ method: 'createSession', params: { channel: uri, provider: 'echo' } });
    const opened = await a.handle({ method: 'subscribe', params: { channel: uri } }) as {
      snapshot: { state: { defaultChat: string } };
    };
    const chatUri = opened.snapshot.state.defaultChat;
    await a.handle({ method: 'subscribe', params: { channel: chatUri } });
    await a.handle({ method: 'unsubscribe', params: { channel: uri } });
    // Still watched via its chat channel.
    expect(calls).toEqual([{ index: 0, on: true }]);

    await a.handle({ method: 'unsubscribe', params: { channel: chatUri } });
    expect(calls).toEqual([{ index: 0, on: true }, { index: 0, on: false }]);

    // Subscribing directly to the chat channel alone tells watched(true).
    await a.handle({ method: 'subscribe', params: { channel: chatUri } });
    expect(calls).toEqual([{ index: 0, on: true }, { index: 0, on: false }, { index: 0, on: true }]);
  } finally {
    await host.close();
  }
});

it('catches a throw from watched, logs at warn, and leaves the subscribe working', async () => {
  const logged: { level: string; line: string }[] = [];
  const { agent, calls } = spyAgent(() => { throw new Error('boom'); });
  const host = createHost({
    path: DIR,
    agents: [agent],
    onEvent: (line, level = 'info') => { logged.push({ level, line }); },
  });
  try {
    const a = host.accept(peer());
    await a.handle(hello('client-a'));

    const uri = 'ahp-session:/throws';
    await a.handle({ method: 'createSession', params: { channel: uri, provider: 'echo' } });
    const sub = await a.handle({ method: 'subscribe', params: { channel: uri } }) as { snapshot?: unknown };
    expect(sub.snapshot).toBeDefined();
    expect(calls).toEqual([{ index: 0, on: true }]);
    expect(logged.some((entry) => entry.level === 'warn' && entry.line.includes('boom'))).toBe(true);
  } finally {
    await host.close();
  }
});

it('does not call watched(false) when a watched session is disposed', async () => {
  const { agent, calls } = spyAgent();
  const host = createHost({ path: DIR, agents: [agent] });
  try {
    const a = host.accept(peer());
    await a.handle(hello('client-a'));

    const uri = 'ahp-session:/disposed';
    await a.handle({ method: 'createSession', params: { channel: uri, provider: 'echo' } });
    await a.handle({ method: 'subscribe', params: { channel: uri } });
    expect(calls).toEqual([{ index: 0, on: true }]);

    await a.handle({ method: 'disposeSession', params: { channel: uri } });
    await a.handle({ method: 'unsubscribe', params: { channel: uri } });
    expect(calls).toEqual([{ index: 0, on: true }]);
  } finally {
    await host.close();
  }
});

it('calls watched(true) on the replacement session when a watched session restarts', async () => {
  const { agent, calls } = spyAgent();
  const host = createHost({ path: DIR, agents: [agent] });
  try {
    const a = host.accept(peer());
    await a.handle(hello('client-a'));

    const uri = 'ahp-session:/restarted';
    await a.handle({
      method: 'createSession',
      params: { channel: uri, provider: 'echo', config: { mode: 'first' } },
    });
    const opened = await a.handle({ method: 'subscribe', params: { channel: uri } }) as {
      snapshot: { state: { defaultChat: string } };
    };
    const chatUri = opened.snapshot.state.defaultChat;
    expect(calls).toEqual([{ index: 0, on: true }]);

    await a.handle({
      method: 'dispatchAction',
      params: { channel: uri, action: { type: 'session/configChanged', config: { mode: 'second' } } },
    });
    await a.handle({
      method: 'dispatchAction',
      params: {
        channel: chatUri,
        action: { type: 'chat/turnStarted', turnId: 't1', startedAt: new Date().toISOString(), message: { text: 'go', origin: { kind: 'user' } } },
      },
    });
    await settle();

    // The replacement session (index 1) hears watched(true) while the client is still subscribed.
    expect(calls).toEqual([{ index: 0, on: true }, { index: 1, on: true }]);

    await a.handle({ method: 'unsubscribe', params: { channel: uri } });
    expect(calls).toEqual([{ index: 0, on: true }, { index: 1, on: true }, { index: 1, on: false }]);
  } finally {
    await host.close();
  }
});

it('leaves a session without watched working as before', async () => {
  const host = createHost({ path: DIR, agents: [echo({ path: DIR, pace: 0 })] });
  try {
    const a = host.accept(peer());
    await a.handle(hello('client-a'));

    const uri = 'ahp-session:/plain';
    await a.handle({ method: 'createSession', params: { channel: uri, provider: 'echo' } });
    const sub = await a.handle({ method: 'subscribe', params: { channel: uri } }) as { snapshot?: unknown };
    expect(sub.snapshot).toBeDefined();
    await a.handle({ method: 'unsubscribe', params: { channel: uri } });
  } finally {
    await host.close();
  }
});
