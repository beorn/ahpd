import { createServer, type Server, type Socket } from 'node:net';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createHost, ROOT } from '../src/host.js';
import { fileUsers } from '../src/access/users.js';
import { echo } from '../../../examples/echo/agent.js';
import * as gate from './users-gate-helpers.js';
import type { Peer } from '../src/types/rpc.js';

/*
 * TCP channels, from the connection that opens one.
 *
 * A client names a destination on this host's network, the host opens a
 * socket to it and answers nothing until the client subscribes with windowed
 * delivery. The channel belongs to the connection that made it, the socket is
 * held paused until that subscription, and a channel nobody subscribes to is
 * closed after thirty seconds.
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

/** Wait for a condition, a macrotask at a time, with `setImmediate` so a fake clock can be on. */
const until = async (done: () => boolean, tries = 200): Promise<void> => {
  for (let i = 0; i < tries && !done(); i++) await new Promise((resolve) => { setImmediate(resolve); });
};

/** Everything a case made, undone after it. */
const made: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const one of made.splice(0).reverse()) await one();
});

/** A connected host that has handshaken and holds nothing else. */
async function ready() {
  const host = createHost({ path: '/tmp/echo', agents: [echo({ path: '/tmp/echo', pace: 0 })] });
  const p = peer();
  const client = host.accept(p);
  const opened = await client.handle({ method: 'initialize', params: { clientId: 'probe', protocolVersions: ['0.9.0'] } });
  made.push(async () => { client.close(); await host.close(); });
  return { host, client, p, opened };
}

/** A listener on this machine, its port, and the sockets it has accepted. */
async function listening(): Promise<{ server: Server; port: number; sockets: Socket[] }> {
  const sockets: Socket[] = [];
  const server = createServer((socket) => { sockets.push(socket); });
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', () => resolve()); });
  made.push(async () => {
    for (const socket of sockets) socket.destroy();
    await new Promise<void>((resolve) => { server.close(() => resolve()); });
  });
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('the listener has no port');
  return { server, port: address.port, sockets };
}

/** A port nothing listens on: a listener bound, read and closed again. */
async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', () => resolve()); });
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('the listener has no port');
  const port = address.port;
  await new Promise<void>((resolve) => { server.close(() => resolve()); });
  return port;
}

/** The offer a client makes for a TCP subscription. */
const receive = { windowBytes: 64 * 1024, maxFrameBytes: 16 * 1024 };
const flowControl = { receive };

describe('the capability', () => {
  it('says tcpConnections on a direct connection', async () => {
    const { opened } = await ready();
    expect((opened as Record<string, unknown>).tcpConnections).toEqual({});
  });
});

describe('opening one', () => {
  it('opens a socket to a local listener on this host\'s network', async () => {
    const { client } = await ready();
    const { port, sockets } = await listening();
    const result = await client.handle({
      method: 'createTcpConnection',
      params: { channel: 'ahp-tcp:/open', host: '127.0.0.1', port },
    });
    expect(result).toEqual({});
    await until(() => sockets.length === 1);
    expect(sockets[0]?.destroyed).toBe(false);
  });

  it('refuses a channel that is not an ahp-tcp URI', async () => {
    const { client } = await ready();
    const { port } = await listening();
    for (const channel of ['ahp-session:/x', 'file:///tmp/x', 'ahp-tcp:', 'ahp-tcp:/a b', 'ahp-tcp:/a?b', 'ahp-tcp:/a#b']) {
      await expect(client.handle({
        method: 'createTcpConnection',
        params: { channel, host: '127.0.0.1', port },
      })).rejects.toMatchObject({ name: 'RpcError', code: -32602 });
    }
  });

  it('refuses a blank host or a port outside 1 to 65535', async () => {
    const { client } = await ready();
    const { port } = await listening();
    const targets = [
      { host: '', port },
      { host: 'a b', port },
      { host: '127.0.0.1', port: 0 },
      { host: '127.0.0.1', port: 65536 },
      { host: '127.0.0.1', port: 1.5 },
      { host: '127.0.0.1', port: '80' },
    ];
    for (const target of targets) {
      await expect(client.handle({
        method: 'createTcpConnection',
        params: { channel: 'ahp-tcp:/bad', ...target },
      })).rejects.toMatchObject({ name: 'RpcError', code: -32602 });
    }
  });

  it('refuses a channel in use and keeps the connection it already has', async () => {
    const { client } = await ready();
    const { port, sockets } = await listening();
    const params = { channel: 'ahp-tcp:/taken', host: '127.0.0.1', port };
    expect(await client.handle({ method: 'createTcpConnection', params })).toEqual({});
    await until(() => sockets.length === 1);
    await expect(client.handle({ method: 'createTcpConnection', params })).rejects.toMatchObject({ code: -32010 });
    expect(sockets.length).toBe(1);
    expect(sockets[0]?.destroyed).toBe(false);
  });

  it('answers TcpConnectionOpenFailed when the socket fails to open', async () => {
    const { client } = await ready();
    const port = await freePort();
    await expect(client.handle({
      method: 'createTcpConnection',
      params: { channel: 'ahp-tcp:/refused', host: '127.0.0.1', port },
    })).rejects.toMatchObject({ code: -32012 });
  });

  it('sends no data before the subscribe', async () => {
    const { client, p } = await ready();
    // The destination writes at once; the socket is paused until a window exists.
    const sockets: Socket[] = [];
    const server = createServer((socket) => { sockets.push(socket); socket.write('early'); });
    await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', () => resolve()); });
    made.push(async () => {
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((resolve) => { server.close(() => resolve()); });
    });
    const address = server.address();
    if (address === null || typeof address === 'string') throw new Error('the listener has no port');
    await client.handle({
      method: 'createTcpConnection',
      params: { channel: 'ahp-tcp:/quiet', host: '127.0.0.1', port: address.port },
    });
    await until(() => sockets.length === 1);
    await new Promise((resolve) => { setImmediate(resolve); });
    expect(p.sent.filter((one) => one.method === 'tcp/data')).toEqual([]);
  });
});

describe('the wait for a subscriber', () => {
  it('closes a channel nobody subscribes to after thirty seconds', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const { client } = await ready();
      const { port, sockets } = await listening();
      await client.handle({
        method: 'createTcpConnection',
        params: { channel: 'ahp-tcp:/unread', host: '127.0.0.1', port },
      });
      await until(() => sockets.length === 1);
      const closed = new Promise<void>((resolve) => { sockets[0]?.once('close', () => resolve()); });
      await vi.advanceTimersByTimeAsync(30_000);
      await closed;
      expect(sockets[0]?.destroyed).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps a channel that is subscribed to', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const { client } = await ready();
      const { port, sockets } = await listening();
      const channel = 'ahp-tcp:/read';
      await client.handle({ method: 'createTcpConnection', params: { channel, host: '127.0.0.1', port } });
      await until(() => sockets.length === 1);
      await client.handle({ method: 'subscribe', params: { channel, flowControl } });
      await vi.advanceTimersByTimeAsync(30_000);
      expect(sockets[0]?.destroyed).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('subscribing', () => {
  it('answers with the accepted limits and an empty state', async () => {
    const { client, p } = await ready();
    const { port } = await listening();
    const channel = 'ahp-tcp:/subscribed';
    await client.handle({ method: 'createTcpConnection', params: { channel, host: '127.0.0.1', port } });
    const answer = await client.handle({ method: 'subscribe', params: { channel, flowControl } }) as {
      flowControl?: { clientReceive: Record<string, number>; hostReceive: Record<string, number> };
    };
    expect(answer.flowControl).toEqual({
      clientReceive: { windowBytes: receive.windowBytes, maxFrameBytes: receive.maxFrameBytes, maximumFrameBytes: receive.maxFrameBytes },
      hostReceive: { windowBytes: receive.windowBytes, maxFrameBytes: receive.maxFrameBytes, maximumFrameBytes: receive.maxFrameBytes },
    });
    const snapshot = p.sent.find((one) => one.method === 'channel/snapshot')?.params as {
      channel?: string; snapshot?: { resource?: string; state?: unknown; fromSeq?: number };
    };
    expect(snapshot?.channel).toBe(channel);
    expect(snapshot?.snapshot?.resource).toBe(channel);
    expect(snapshot?.snapshot?.state).toEqual({});
    expect(typeof snapshot?.snapshot?.fromSeq).toBe('number');
  });

  it('refuses a subscribe with no flowControl', async () => {
    const { client } = await ready();
    const { port } = await listening();
    const channel = 'ahp-tcp:/unwindowed';
    await client.handle({ method: 'createTcpConnection', params: { channel, host: '127.0.0.1', port } });
    await expect(client.handle({ method: 'subscribe', params: { channel } }))
      .rejects.toMatchObject({ name: 'RpcError', code: -32602 });
  });

  it('refuses a subscribe from another connection', async () => {
    const { host, client } = await ready();
    const { port } = await listening();
    const channel = 'ahp-tcp:/mine';
    await client.handle({ method: 'createTcpConnection', params: { channel, host: '127.0.0.1', port } });

    const otherPeer = peer();
    const other = host.accept(otherPeer);
    await other.handle({ method: 'initialize', params: { clientId: 'other', protocolVersions: ['0.9.0'] } });
    await expect(other.handle({ method: 'subscribe', params: { channel, flowControl } }))
      .rejects.toMatchObject({ name: 'RpcError', code: -32008 });
    other.close();
  });
});

/*
 * The client's half of a TCP channel, as the other end of the window.
 *
 * The host sends its bytes whole or as `channel/frame` pieces, and credits the
 * client's bytes once the destination has taken them. A test that reads has to
 * do both halves or the window never moves: what it takes, it credits, and the
 * credit the host gives is what lets it send again.
 */
interface Read {
  /** What the client has taken, decoded. */
  chunks: Buffer[];
  bytes: number;
  eof: boolean;
  reset: boolean;
  /** UTF-16 bytes the client has taken, as the host counts them. */
  taken: number;
  /** The latest `consumedBytes` the host gave for what the client sent. */
  credited: number;
  /** UTF-16 bytes the client has sent, as the host counts them. */
  sent: number;
  /** The `channel/frame` pieces not yet joined. */
  pieces: string;
  /** How much of the peer's record has been read. */
  at: number;
}

const reading = (): Read => ({
  chunks: [], bytes: 0, eof: false, reset: false, taken: 0, credited: 0, sent: 0, pieces: '', at: 0,
});

/** The UTF-16 size the host gives a message, which is what its window counts. */
const sized = (message: { method: string; params: unknown }): number =>
  JSON.stringify({ jsonrpc: '2.0', method: message.method, params: message.params }).length * 2;

/**
 * Take everything the host has sent on the channel since the last call,
 * credit it, and read the credit the host gave the client.
 */
async function absorb(
  client: { handle(request: { method: string; params: Record<string, unknown> }): Promise<unknown> },
  p: { sent: { method: string; params: unknown }[] },
  channel: string,
  read: Read,
): Promise<void> {
  const take = (method: string, params: Record<string, unknown>): void => {
    if (method === 'tcp/data') {
      const chunk = Buffer.from(typeof params.data === 'string' ? params.data : '', 'base64');
      read.chunks.push(chunk);
      read.bytes += chunk.length;
    } else if (method === 'tcp/eof') read.eof = true;
    else if (method === 'tcp/reset') read.reset = true;
  };
  for (; read.at < p.sent.length; read.at++) {
    const one = p.sent[read.at] as { method: string; params: unknown };
    const params = (one.params ?? {}) as Record<string, unknown>;
    if (params.channel !== channel) continue;
    if (one.method === 'channel/credit') {
      read.credited = Math.max(read.credited, typeof params.consumedBytes === 'number' ? params.consumedBytes : 0);
      continue;
    }
    read.taken += sized(one);
    if (one.method === 'channel/frame') {
      read.pieces += typeof params.data === 'string' ? params.data : '';
      if (params.final === true) {
        let inner: { method?: unknown; params?: unknown };
        try { inner = JSON.parse(read.pieces) as { method?: unknown; params?: unknown }; }
        catch { inner = {}; }
        read.pieces = '';
        if (typeof inner.method === 'string') take(inner.method, (inner.params ?? {}) as Record<string, unknown>);
      }
      continue;
    }
    take(one.method, params);
  }
  await client.handle({ method: 'channel/credit', params: { channel, consumedBytes: read.taken } });
}

/** One macrotask, so a socket's callbacks and the host's credit can run. */
const tick = async (): Promise<void> => new Promise((resolve) => { setImmediate(resolve); });

/** Push one root config key, and wait for the host to hold it. */
async function configure(
  client: { handle(request: { method: string; params: Record<string, unknown> }): Promise<unknown> },
  key: string,
  value: number,
): Promise<void> {
  await client.handle({
    method: 'dispatchAction',
    params: { channel: ROOT, action: { type: 'root/configChanged', config: { [key]: value } } },
  });
  for (let i = 0; i < 6; i++) await tick();
}

describe('the bytes', () => {
  it('echoes four megabytes each way within a 256 KiB window', async () => {
    const { client, p } = await ready();
    const sockets: Socket[] = [];
    const server = createServer((socket) => { sockets.push(socket); socket.pipe(socket); });
    await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', () => resolve()); });
    made.push(async () => {
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((resolve) => { server.close(() => resolve()); });
    });
    const address = server.address();
    if (address === null || typeof address === 'string') throw new Error('the listener has no port');
    const channel = 'ahp-tcp:/echo';
    const windowBytes = 256 * 1024;
    await client.handle({ method: 'createTcpConnection', params: { channel, host: '127.0.0.1', port: address.port } });
    await client.handle({
      method: 'subscribe',
      params: { channel, flowControl: { receive: { windowBytes, maxFrameBytes: 16 * 1024 } } },
    });

    const read = reading();
    const total = 4 * 1024 * 1024;
    const chunk = Buffer.alloc(8 * 1024, 0x61);
    const deadline = Date.now() + 30_000;
    for (let sent = 0; sent < total;) {
      await absorb(client, p, channel, read);
      if (Date.now() > deadline) throw new Error(`the echo stalled at ${sent} sent and ${read.bytes} read`);
      if (read.sent - read.credited >= windowBytes) {
        await tick();
        continue;
      }
      const size = Math.min(chunk.length, total - sent);
      const params = { channel, data: chunk.subarray(0, size).toString('base64') };
      read.sent += sized({ method: 'tcp/data', params });
      await client.handle({ method: 'tcp/data', params });
      sent += size;
    }
    // The client's end travels the other way: the destination sees it and
    // ends in turn, which is what closes the host's readable side.
    const eof = { method: 'tcp/eof', params: { channel } };
    read.sent += sized(eof);
    await client.handle(eof);
    while (!read.eof) {
      await absorb(client, p, channel, read);
      if (Date.now() > deadline) throw new Error(`the echo did not end at ${read.bytes} of ${total}`);
      await tick();
    }
    expect(read.bytes).toBe(total);
    expect(Buffer.concat(read.chunks).every((byte) => byte === 0x61)).toBe(true);
  }, 40_000);

  it('half closes: the destination\'s last bytes come before its end', async () => {
    const { client, p } = await ready();
    const heard: string[] = [];
    const sockets: Socket[] = [];
    const server = createServer((socket) => {
      sockets.push(socket);
      socket.on('data', (chunk: Buffer) => { heard.push(chunk.toString()); });
      socket.on('end', () => { socket.end('bye'); });
    });
    await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', () => resolve()); });
    made.push(async () => {
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((resolve) => { server.close(() => resolve()); });
    });
    const address = server.address();
    if (address === null || typeof address === 'string') throw new Error('the listener has no port');
    const channel = 'ahp-tcp:/half';
    await client.handle({ method: 'createTcpConnection', params: { channel, host: '127.0.0.1', port: address.port } });
    await client.handle({ method: 'subscribe', params: { channel, flowControl } });

    const read = reading();
    await client.handle({ method: 'tcp/data', params: { channel, data: Buffer.from('hello').toString('base64') } });
    await client.handle({ method: 'tcp/eof', params: { channel } });
    const deadline = Date.now() + 10_000;
    while (!read.eof) {
      await absorb(client, p, channel, read);
      if (Date.now() > deadline) throw new Error('the half close never ended');
      await tick();
    }
    expect(heard.join('')).toBe('hello');
    expect(Buffer.concat(read.chunks).toString()).toBe('bye');
  });

  it('sends tcp/reset when the destination fails', async () => {
    const { client, p } = await ready();
    const sockets: Socket[] = [];
    const server = createServer((socket) => { sockets.push(socket); });
    await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', () => resolve()); });
    made.push(async () => {
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((resolve) => { server.close(() => resolve()); });
    });
    const address = server.address();
    if (address === null || typeof address === 'string') throw new Error('the listener has no port');
    const channel = 'ahp-tcp:/failed';
    await client.handle({ method: 'createTcpConnection', params: { channel, host: '127.0.0.1', port: address.port } });
    await client.handle({ method: 'subscribe', params: { channel, flowControl } });
    await until(() => sockets.length === 1);
    const read = reading();
    sockets[0]?.resetAndDestroy();
    const deadline = Date.now() + 10_000;
    while (!read.reset) {
      await absorb(client, p, channel, read);
      if (Date.now() > deadline) throw new Error('the reset never arrived');
      await tick();
    }
    expect(read.reset).toBe(true);
  });

  it('destroys the destination on a client\'s tcp/reset', async () => {
    const { client, p } = await ready();
    const { port, sockets } = await listening();
    const channel = 'ahp-tcp:/reset';
    await client.handle({ method: 'createTcpConnection', params: { channel, host: '127.0.0.1', port } });
    await client.handle({ method: 'subscribe', params: { channel, flowControl } });
    await until(() => sockets.length === 1);
    const closed = new Promise<void>((resolve) => { sockets[0]?.once('close', () => resolve()); });
    await client.handle({ method: 'tcp/reset', params: { channel } });
    await closed;
    // A reset answers nothing: the client said it, so it is not told again.
    expect(p.sent.filter((one) => one.method === 'tcp/reset')).toEqual([]);
  });
});

describe('the grant', () => {
  it('refuses a createTcpConnection from a role without tcp:connect', async () => {
    const made = gate.host({ users: gate.directory({ reader: ['file:read', 'session:read'] }) });
    const client = made.accept(peer());
    await gate.hello(client, 'reader');
    await gate.signIn(client, 'reader');
    const { port } = await listening();
    await expect(client.handle({
      method: 'createTcpConnection',
      params: { channel: 'ahp-tcp:/refused', host: '127.0.0.1', port },
    })).rejects.toMatchObject({
      name: 'RpcError',
      code: -32009,
      message: 'reader may not tcp:connect here',
    });
  });

  it('opens from a role holding only tcp:connect', async () => {
    const made = gate.host({ users: gate.directory({ opener: ['tcp:connect'] }) });
    const client = made.accept(peer());
    await gate.hello(client, 'opener');
    await gate.signIn(client, 'opener');
    const { port, sockets } = await listening();
    const result = await client.handle({
      method: 'createTcpConnection',
      params: { channel: 'ahp-tcp:/opened', host: '127.0.0.1', port },
    });
    expect(result).toEqual({});
    await until(() => sockets.length === 1);
  });

  it('opens from the built-in member role', async () => {
    const users = fileUsers({ path: join(gate.root, 'users.json') });
    await users.add('m', ['member']);
    const secret = await users.mint('m');
    const made = gate.host({ users });
    const client = made.accept(peer());
    await gate.hello(client, 'm');
    await gate.signIn(client, secret);
    const { port, sockets } = await listening();
    const result = await client.handle({
      method: 'createTcpConnection',
      params: { channel: 'ahp-tcp:/member', host: '127.0.0.1', port },
    });
    expect(result).toEqual({});
    await until(() => sockets.length === 1);
  });
});

describe('the limits', () => {
  const open = (client: { handle(request: { method: string; params: Record<string, unknown> }): Promise<unknown> }, channel: string, port: number) =>
    client.handle({ method: 'createTcpConnection', params: { channel, host: '127.0.0.1', port } });

  it('refuses a third connection past tcpConnectionsPerClient', async () => {
    const { client } = await ready();
    const { port } = await listening();
    await configure(client, 'tcpConnectionsPerClient', 2);
    expect(await open(client, 'ahp-tcp:/one', port)).toEqual({});
    expect(await open(client, 'ahp-tcp:/two', port)).toEqual({});
    await expect(open(client, 'ahp-tcp:/three', port)).rejects.toMatchObject({
      code: -32012,
      message: expect.stringContaining('tcpConnectionsPerClient'),
    });
  });

  it('refuses a third connection past tcpConnectionsPerHost', async () => {
    const { client } = await ready();
    const { port } = await listening();
    await configure(client, 'tcpConnectionsPerHost', 2);
    expect(await open(client, 'ahp-tcp:/one', port)).toEqual({});
    expect(await open(client, 'ahp-tcp:/two', port)).toEqual({});
    await expect(open(client, 'ahp-tcp:/three', port)).rejects.toMatchObject({
      code: -32012,
      message: expect.stringContaining('tcpConnectionsPerHost'),
    });
  });

  it('refuses a third connection past tcpConnectionsPerPerson', async () => {
    const made = gate.host({ users: gate.directory({ holder: ['tcp:connect', 'config:change'] }) });
    const client = made.accept(peer());
    await gate.hello(client, 'holder');
    await gate.signIn(client, 'holder');
    const { port } = await listening();
    await configure(client, 'tcpConnectionsPerPerson', 2);
    expect(await open(client, 'ahp-tcp:/one', port)).toEqual({});
    expect(await open(client, 'ahp-tcp:/two', port)).toEqual({});
    await expect(open(client, 'ahp-tcp:/three', port)).rejects.toMatchObject({
      code: -32012,
      message: expect.stringContaining('tcpConnectionsPerPerson'),
    });
  });

  it('frees a place when a connection closes', async () => {
    const { client } = await ready();
    const { port, sockets } = await listening();
    await configure(client, 'tcpConnectionsPerClient', 2);
    expect(await open(client, 'ahp-tcp:/one', port)).toEqual({});
    expect(await open(client, 'ahp-tcp:/two', port)).toEqual({});
    for (const channel of ['ahp-tcp:/one', 'ahp-tcp:/two']) {
      await client.handle({ method: 'subscribe', params: { channel, flowControl } });
    }
    await until(() => sockets.length === 2);
    const closed = new Promise<void>((resolve) => { sockets[0]?.once('close', () => resolve()); });
    await client.handle({ method: 'tcp/reset', params: { channel: 'ahp-tcp:/one' } });
    await closed;
    expect(await open(client, 'ahp-tcp:/three', port)).toEqual({});
  });
});

describe('the end of a channel', () => {
  it('closes the sockets of a closed connection', async () => {
    const { client } = await ready();
    const { port, sockets } = await listening();
    const channel = 'ahp-tcp:/dropped';
    await client.handle({ method: 'createTcpConnection', params: { channel, host: '127.0.0.1', port } });
    await client.handle({ method: 'subscribe', params: { channel, flowControl } });
    await until(() => sockets.length === 1);
    const closed = new Promise<void>((resolve) => { sockets[0]?.once('close', () => resolve()); });
    client.close();
    await closed;
  });

  it('lists a requested TCP channel in a replay\'s missing', async () => {
    const { host, client } = await ready();
    const { port } = await listening();
    const channel = 'ahp-tcp:/away';
    await client.handle({ method: 'createTcpConnection', params: { channel, host: '127.0.0.1', port } });

    const otherPeer = peer();
    const other = host.accept(otherPeer);
    const result = await other.handle({
      method: 'reconnect',
      params: { clientId: 'probe', subscriptions: [channel], lastSeenServerSeq: 1_000_000 },
    }) as { type?: string; missing?: string[]; snapshots?: unknown };
    expect(result.type).toBe('replay');
    expect(result.missing).toContain(channel);
    expect(result.snapshots).toBeUndefined();
    other.close();
  });
});
