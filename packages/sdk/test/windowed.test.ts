import { describe, expect, it } from 'vitest';
import { createPeer, receive } from '../src/rpc.js';
import { createHost } from '../src/host.js';
import { acceptFlowControl, createWindow, credit, deliver, takeFrame } from '../src/host/windowed.js';
import { echo } from '../../../examples/echo/agent.js';
import type { Defer, Peer, Request } from '../src/types/rpc.js';
import type { Wire } from '../src/types/rpc.js';
import type { ServedChannel } from '../src/types/plugin.js';

/*
 * Windowed delivery on state channels.
 *
 * A client that offers `flowControl` is answered with the accepted limits,
 * and everything the host sends for that channel goes through a window: whole
 * while the credit allows it, in `channel/frame` pieces otherwise. A client's
 * own pieces are joined and credited. A client that offers nothing, or one on
 * the root, keeps ordinary delivery.
 */

/** A peer that records every message it is asked to write, bounded or not. */
function peer(): Peer & { sent: { method: string; params: unknown }[] } {
  const sent: { method: string; params: unknown }[] = [];
  return {
    sent,
    send: (message) => { sent.push({ method: String(message.method ?? ''), params: message.params }); },
    unbounded: (message) => { sent.push({ method: String(message.method ?? ''), params: message.params }); },
    notify: (method, params) => { sent.push({ method, params }); },
    request: async () => ({}),
    answered: () => {},
    close: () => {},
  };
}

/** A connected host with one echo session, subscribed to nothing yet. */
async function ready(uri: string) {
  const host = createHost({ path: '/tmp/echo', agents: [echo({ path: '/tmp/echo', pace: 0 })] });
  const p = peer();
  const client = host.accept(p);
  await client.handle({ method: 'initialize', params: { clientId: 'probe', protocolVersions: ['0.9.0'] } });
  await client.handle({ method: 'createSession', params: { channel: uri, provider: 'echo' } });
  return { client, p, host };
}

describe('the negotiation', () => {
  it('lowers an offer above the limits, under both frame names', async () => {
    const { client } = await ready('ahp-session:/above');
    const answer = await client.handle({
      method: 'subscribe',
      params: { channel: 'ahp-session:/above', flowControl: { receive: { windowBytes: 2 * 1024 * 1024, maxFrameBytes: 32 * 1024 * 1024 } } },
    }) as { flowControl?: Record<string, { windowBytes: number; maxFrameBytes: number; maximumFrameBytes: number }> };
    expect(answer.flowControl).toEqual({
      clientReceive: { windowBytes: 1024 * 1024, maxFrameBytes: 16 * 1024 * 1024, maximumFrameBytes: 16 * 1024 * 1024 },
      hostReceive: { windowBytes: 1024 * 1024, maxFrameBytes: 16 * 1024 * 1024, maximumFrameBytes: 16 * 1024 * 1024 },
    });
  });

  it('keeps an offer below the limits, under both frame names', async () => {
    const { client } = await ready('ahp-session:/below');
    const answer = await client.handle({
      method: 'subscribe',
      params: { channel: 'ahp-session:/below', flowControl: { receive: { windowBytes: 10000, maxFrameBytes: 20000 } } },
    }) as { flowControl?: Record<string, { windowBytes: number; maxFrameBytes: number; maximumFrameBytes: number }> };
    expect(answer.flowControl).toEqual({
      clientReceive: { windowBytes: 10000, maxFrameBytes: 20000, maximumFrameBytes: 20000 },
      hostReceive: { windowBytes: 10000, maxFrameBytes: 20000, maximumFrameBytes: 20000 },
    });
  });

  it('reads the old frame name and answers both', async () => {
    const { client } = await ready('ahp-session:/oldname');
    const answer = await client.handle({
      method: 'subscribe',
      params: { channel: 'ahp-session:/oldname', flowControl: { receive: { windowBytes: 3000, maximumFrameBytes: 4000 } } },
    }) as { flowControl?: Record<string, { windowBytes: number; maxFrameBytes: number; maximumFrameBytes: number }> };
    expect(answer.flowControl?.clientReceive).toEqual({ windowBytes: 3000, maxFrameBytes: 4000, maximumFrameBytes: 4000 });
  });

  it('refuses an offer whose values are not positive integers', async () => {
    const { client } = await ready('ahp-session:/bad');
    await expect(client.handle({
      method: 'subscribe',
      params: { channel: 'ahp-session:/bad', flowControl: { receive: { windowBytes: 0, maxFrameBytes: 100 } } },
    })).rejects.toMatchObject({ name: 'RpcError', code: -32602 });
  });

  it('keeps ordinary delivery with no offer, and on the root', async () => {
    const { client } = await ready('ahp-session:/plain');
    const plain = await client.handle({ method: 'subscribe', params: { channel: 'ahp-session:/plain' } }) as { snapshot?: unknown; flowControl?: unknown };
    expect(plain.flowControl).toBeUndefined();
    expect(plain.snapshot).toBeDefined();
    const root = await client.handle({
      method: 'subscribe',
      params: { channel: 'ahp-root://', flowControl: { receive: { windowBytes: 100, maxFrameBytes: 100 } } },
    }) as { snapshot?: unknown; flowControl?: unknown };
    expect(root.flowControl).toBeUndefined();
    expect(root.snapshot).toBeDefined();
  });
});

describe('the window scheduler', () => {
  it('sends a large snapshot in frames, in order, as credit arrives', () => {
    const p = peer();
    const flow = acceptFlowControl('ahp-session:/x', { flowControl: { receive: { windowBytes: 1024, maxFrameBytes: 2048 } } })!;
    const window = createWindow('ahp-session:/x', flow, p);
    const snapshot = { resource: 'ahp-session:/x', state: { text: 'a'.repeat(5000) }, fromSeq: 0 };
    const full = JSON.stringify({ jsonrpc: '2.0', method: 'channel/snapshot', params: { channel: 'ahp-session:/x', snapshot } });
    deliver(window, 'channel/snapshot', { channel: 'ahp-session:/x', snapshot });

    const frames = () => p.sent.filter((n) => n.method === 'channel/frame').map((n) => n.params as { data: string; final?: boolean });
    // The window admits only the first pieces; the rest wait for credit.
    expect(frames().length).toBeGreaterThan(0);
    expect(frames().map((f) => f.data).join('')).not.toBe(full);
    // Each credit releases what was sent, until everything is out, in order.
    for (let i = 0; i < 200 && frames().map((f) => f.data).join('') !== full; i++) credit(window, window.sent);
    const all = frames();
    expect(all.map((f) => f.data).join('')).toBe(full);
    expect(all[all.length - 1]?.final).toBe(true);
    expect(all.slice(0, -1).every((f) => f.final !== true)).toBe(true);
  });

  it('sends a message that fits a frame whole', () => {
    const p = peer();
    const flow = acceptFlowControl('ahp-session:/x', { flowControl: { receive: { windowBytes: 10000, maxFrameBytes: 10000 } } })!;
    const window = createWindow('ahp-session:/x', flow, p);
    deliver(window, 'action', { channel: 'ahp-session:/x', action: { type: 'session/titleChanged', title: 'small' } });
    expect(p.sent.map((n) => n.method)).toEqual(['action']);
  });

  it('holds later messages behind one in pieces, in order', () => {
    const p = peer();
    const flow = acceptFlowControl('ahp-session:/x', { flowControl: { receive: { windowBytes: 1024, maxFrameBytes: 2048 } } })!;
    const window = createWindow('ahp-session:/x', flow, p);
    deliver(window, 'channel/snapshot', { channel: 'ahp-session:/x', snapshot: { resource: 'ahp-session:/x', state: { text: 'a'.repeat(5000) }, fromSeq: 0 } });
    deliver(window, 'action', { channel: 'ahp-session:/x', action: { type: 'session/titleChanged', title: 'later' } });
    credit(window, Number.MAX_SAFE_INTEGER);
    const methods = p.sent.map((n) => n.method);
    expect(methods[methods.length - 1]).toBe('action');
  });
});

describe('the host takes frames', () => {
  it('joins three pieces into one message at the last piece', () => {
    const p = peer();
    const flow = acceptFlowControl('ahp-session:/x', { flowControl: { receive: { windowBytes: 2000, maxFrameBytes: 2000 } } })!;
    const window = createWindow('ahp-session:/x', flow, p);
    const a = '{"jsonrpc":"2.0","method":"dispatchAction","params":';
    const b = '{"channel":"ahp-session:/x","action":{"type":"session/titleChanged","title":"Hi"}}';
    const c = '}';
    expect(takeFrame(window, a, false)).toBeUndefined();
    expect(takeFrame(window, b, false)).toBeUndefined();
    expect(takeFrame(window, c, true)).toBe(a + b + c);
  });

  it('resets a client whose pieces pass the receive window', () => {
    const p = peer();
    const flow = acceptFlowControl('ahp-session:/x', { flowControl: { receive: { windowBytes: 1024, maxFrameBytes: 1024 } } })!;
    const window = createWindow('ahp-session:/x', flow, p);
    expect(takeFrame(window, 'a'.repeat(600), false)).toBeUndefined();
    expect(window.received).toBe('a'.repeat(600));
    // Past window + frame: the pieces so far are dropped.
    expect(takeFrame(window, 'b'.repeat(600), false)).toBeUndefined();
    expect(window.received).toBe('');
  });

  it('joins a client\'s frames into one message and credits it', async () => {
    const { client, p } = await ready('ahp-session:/framed');
    await client.handle({
      method: 'subscribe',
      params: { channel: 'ahp-session:/framed', flowControl: { receive: { windowBytes: 100000, maxFrameBytes: 100000 } } },
    });
    p.sent.length = 0;
    const message = JSON.stringify({
      jsonrpc: '2.0',
      method: 'dispatchAction',
      params: { channel: 'ahp-session:/framed', clientSeq: 0, action: { type: 'session/titleChanged', title: 'Framed' } },
    });
    const third = Math.ceil(message.length / 3);
    await client.handle({ method: 'channel/frame', params: { channel: 'ahp-session:/framed', data: message.slice(0, third) } });
    await client.handle({ method: 'channel/frame', params: { channel: 'ahp-session:/framed', data: message.slice(third, 2 * third) } });
    await client.handle({ method: 'channel/frame', params: { channel: 'ahp-session:/framed', data: message.slice(2 * third), final: true } });
    // The joined message was applied and echoed, and the bytes were credited.
    expect(p.sent.some((n) => n.method === 'action' && (n.params as { action?: { type?: string } }).action?.type === 'session/titleChanged')).toBe(true);
    expect(p.sent.some((n) => n.method === 'channel/credit')).toBe(true);
  });
});

describe('a windowed channel and the queue bound', () => {
  /** A wire whose client reads nothing: what it holds is what was written. */
  const stalledWire = (): Wire & { held: number; closed: boolean } => {
    const wire = {
      held: 0,
      closed: false,
      send: (text: string) => { wire.held += Buffer.byteLength(text, 'utf8'); },
      close: () => { wire.closed = true; },
      isOpen: () => !wire.closed,
      buffered: () => wire.held,
    };
    return wire;
  };

  it('is not closed by bytes it writes without the bound', () => {
    const LIMIT = 1024;
    const wire = stalledWire();
    const peer_ = createPeer(wire, { limit: () => LIMIT });
    peer_.unbounded!({ jsonrpc: '2.0', method: 'channel/frame', params: { channel: 'x', data: 'y'.repeat(2000) } });
    expect(wire.closed).toBe(false);
  });

  it('leaves a windowed frame out of what an ordinary one is behind on', () => {
    const LIMIT = 1024;
    const wire = stalledWire();
    const peer_ = createPeer(wire, { limit: () => LIMIT });
    // An ordinary frame, then a windowed one past the limit, then another
    // ordinary one: the windowed frame does not count, so the client stays open.
    peer_.send({ jsonrpc: '2.0', method: 'action', params: { frame: 'a'.repeat(100) } });
    peer_.unbounded!({ jsonrpc: '2.0', method: 'channel/frame', params: { channel: 'x', data: 'b'.repeat(2000) } });
    peer_.send({ jsonrpc: '2.0', method: 'action', params: { frame: 'c'.repeat(100) } });
    expect(wire.closed).toBe(false);
  });
});

describe('the result goes out before the data', () => {
  /** A wire that records every frame as decoded JSON, in the order written. */
  const recording = (): Wire & { written: Record<string, unknown>[] } => {
    const written: Record<string, unknown>[] = [];
    let open = true;
    return {
      written,
      send: (text) => { written.push(JSON.parse(text) as Record<string, unknown>); },
      close: () => { open = false; },
      isOpen: () => open,
    };
  };

  /** Wait for a condition, a macrotask at a time. */
  const until = async (done: () => boolean, tries = 200): Promise<void> => {
    for (let i = 0; i < tries && !done(); i++) await new Promise((resolve) => { setTimeout(resolve, 0); });
  };

  /** Send one request through `receive`, so its response frame is written as on a socket. */
  const ask = (p: Peer, raw: string, handle: (request: Request, defer?: Defer) => Promise<unknown>): void => {
    receive(raw, p, (request, _peer, defer) => handle(request, defer));
  };

  it('sends the subscribe result before the channel snapshot', async () => {
    const host = createHost({ path: '/tmp/echo', agents: [echo({ path: '/tmp/echo', pace: 0 })] });
    const socket = recording();
    const p = createPeer(socket);
    const client = host.accept(p);
    await client.handle({ method: 'initialize', params: { clientId: 'probe', protocolVersions: ['0.9.0'] } });
    await client.handle({ method: 'createSession', params: { channel: 'ahp-session:/order', provider: 'echo' } });

    ask(p, JSON.stringify({
      jsonrpc: '2.0', id: 1, method: 'subscribe',
      params: { channel: 'ahp-session:/order', flowControl: { receive: { windowBytes: 100000, maxFrameBytes: 100000 } } },
    }), client.handle);

    await until(() => socket.written.some((m) => m.id === 1 && m.result !== undefined));
    const result = socket.written.findIndex((m) => m.id === 1 && m.result !== undefined);
    const snapshot = socket.written.findIndex((m) => m.method === 'channel/snapshot');
    expect(result).toBeGreaterThanOrEqual(0);
    expect(snapshot).toBeGreaterThan(result);
  });

  it('sends an action broadcast during the subscribe after the snapshot', async () => {
    // A plugin channel whose snapshot is gated: its `fromSeq` is read before the
    // gate, so an action published while the snapshot is out is replayed after
    // it rather than folded into it.
    let reach = (): void => {};
    const gate = new Promise<void>((done) => { reach = done; });
    const served: ServedChannel = {
      by: 'probe',
      scheme: 'x-slow',
      channel: { grant: 'session:read', snapshot: async () => { await gate; return {}; } },
    };
    const host = createHost({
      path: '/tmp/echo',
      agents: [echo({ path: '/tmp/echo', pace: 0 })],
      channels: { 'x-slow': served },
    });
    const socket = recording();
    const p = createPeer(socket);
    const client = host.accept(p);
    await client.handle({ method: 'initialize', params: { clientId: 'probe', protocolVersions: ['0.9.0'] } });

    ask(p, JSON.stringify({
      jsonrpc: '2.0', id: 1, method: 'subscribe',
      params: { channel: 'x-slow://one', flowControl: { receive: { windowBytes: 100000, maxFrameBytes: 100000 } } },
    }), client.handle);
    // Published while the snapshot is gated, before the connection joins the
    // watch list: it is replayed, and must come out after the snapshot.
    served.publish?.('x-slow://one', { type: 'x-slow/ping' }, {});
    reach();

    await until(() => socket.written.some((m) => m.method === 'action'));
    const result = socket.written.findIndex((m) => m.id === 1 && m.result !== undefined);
    const snapshot = socket.written.findIndex((m) => m.method === 'channel/snapshot');
    const action = socket.written.findIndex((m) => m.method === 'action');
    expect(result).toBeGreaterThanOrEqual(0);
    expect(snapshot).toBeGreaterThan(result);
    expect(action).toBeGreaterThan(snapshot);
  });

  it('sends the reconnect result before a windowed channel snapshot', async () => {
    const host = createHost({ path: '/tmp/echo', agents: [echo({ path: '/tmp/echo', pace: 0 })] });
    const first = host.accept(createPeer(recording()));
    await first.handle({ method: 'initialize', params: { clientId: 'probe', protocolVersions: ['0.9.0'] } });
    await first.handle({ method: 'createSession', params: { channel: 'ahp-session:/back', provider: 'echo' } });
    first.close();

    const socket = recording();
    const p = createPeer(socket);
    const back = host.accept(p);
    ask(p, JSON.stringify({
      jsonrpc: '2.0', id: 1, method: 'reconnect',
      params: {
        clientId: 'probe',
        lastSeenServerSeq: 0,
        subscriptions: ['ahp-session:/back'],
        windows: { items: [{ channel: 'ahp-session:/back', flowControl: { receive: { windowBytes: 100000, maxFrameBytes: 100000 } } }] },
      },
    }), back.handle);

    await until(() => socket.written.some((m) => m.id === 1 && m.result !== undefined));
    const result = socket.written.findIndex((m) => m.id === 1 && m.result !== undefined);
    const snapshot = socket.written.findIndex((m) => m.method === 'channel/snapshot');
    expect(result).toBeGreaterThanOrEqual(0);
    expect(snapshot).toBeGreaterThan(result);
    expect(socket.written[result]?.result).toMatchObject({
      windows: { items: [{ channel: 'ahp-session:/back', recovery: 'snapshot' }] },
    });
  });
});
