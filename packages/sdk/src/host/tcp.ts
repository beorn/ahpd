/**
 * TCP channels, served by one connection.
 *
 * A client names a destination and the host opens a socket to it on this
 * host's own network. The socket is paused until the client subscribes, which
 * it does with windowed delivery; the subscription's state is empty, because
 * the bytes travel outside any state channel. Bytes go both ways as
 * `tcp/data` within the window, the ends close with `tcp/eof`, and a failure
 * is a `tcp/reset` that bypasses the window, as AHP's TCP channel says.
 *
 * A channel belongs to the connection that made it and to nothing else: no
 * other connection can see it, and it ends with the connection. A channel
 * nobody subscribes to within thirty seconds is closed, as VS Code's host
 * closes one.
 *
 * https://github.com/microsoft/agent-host-protocol/blob/spec/v1.1.0/docs/specification/tcp-channel.md
 * https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentHostTcpConnections.ts
 */

import { createConnection, type Socket } from 'node:net';
import { INVALID_PARAMS, RpcError } from '../rpc.js';
import { tcpConnectionsPerClient, tcpConnectionsPerHost, tcpConnectionsPerPerson } from './limits.js';
import type { Defer } from '../types/rpc.js';
import type { ConnectionContext, HostContext } from './context.js';
import { acceptFlowControl, createWindow, creditTaken, deliver, hold, release, reset, takeFrame } from './windowed.js';
import type { Window } from './windowed.js';

/** The code AHP gives a TCP channel that is not on this transport. */
const NOT_FOUND = -32008;
/** The code AHP gives a channel that is already in use. */
const ALREADY_EXISTS = -32010;
/** The code AHP gives a destination this host could not open. */
const TCP_CONNECTION_OPEN_FAILED = -32012;

/** How long a channel waits for its subscriber, as VS Code's host waits. */
const LEASE_MS = 30_000;

/**
 * The channel shape AHP gives a TCP channel, and the destination a socket may
 * name: a host or address and nothing that would make it a URL.
 */
const TCP_CHANNEL = /^ahp-tcp:[^\s?#]+$/;
const NOT_A_HOST = /[\s/?#@]/;
/** A channel URI is at most this long, as VS Code's host takes one. */
const MAX_CHANNEL = 256;
/** A host name is at most this long, as VS Code's host takes one. */
const MAX_HOST = 253;

/** One destination socket, and the subscription that reads it when it has one. */
interface TcpEntry {
  channel: string;
  socket: Socket;
  /** The timer that closes a channel nobody subscribes to. */
  lease: ReturnType<typeof setTimeout>;
  /** The window the subscription made, once it has one. */
  window?: Window;
  /** Whether the socket's readers are attached and it is being read. */
  flowing: boolean;
  /** Whether the destination has ended its side of the conversation. */
  ended: boolean;
  /** Whether the client has said it will send no more. */
  clientEnded: boolean;
  /** The person the connection was opened for, whose count it is against. */
  person?: string;
  /** Whether this socket is still counted against the three limits. */
  counted: boolean;
}

/** Two bytes for each UTF-16 code unit, the protocol's unit of size. */
const utf16 = (text: string): number => text.length * 2;

/**
 * Whether the client has taken everything the host may send: the window has
 * messages waiting or its credit is spent, so the socket stops being read
 * until a `channel/credit` releases it.
 */
const saturated = (window: Window): boolean =>
  window.waiting.length > 0 || window.sent - window.consumed >= window.clientReceive.windowBytes;

/** What one connection's TCP channels answer. */
export interface TcpConnections {
  /** The methods this connection serves, spread into its handler table. */
  methods: Record<string, (params: Record<string, unknown>, defer?: Defer) => Promise<unknown>>;
  /** A subscribe to one of this connection's TCP channels. */
  subscribe(channel: string, params: Record<string, unknown>, defer?: Defer): Promise<unknown>;
  /**
   * One piece of a message the client sent as `channel/frame` on one of this
   * connection's TCP channels. Answers whether it was one.
   */
  frame(channel: string, params: Record<string, unknown>): boolean;
  /** A client's `tcp/data`, `tcp/eof` or `tcp/reset`, sent whole. */
  received(method: string, params: Record<string, unknown>): void;
  /** A client's `channel/credit`, already taken by its window. */
  credited(channel: string): void;
  /** Let one channel go, as `unsubscribe` does. */
  release(channel: string): void;
  /** Close every socket this connection still holds. */
  close(): void;
}

/**
 * The TCP channels one connection owns.
 *
 * The map is this connection's alone: a channel another connection opened is
 * not here, so its subscribe is answered `NotFound` rather than reaching a
 * socket it never made.
 */
export const createTcpConnections = (ctx: HostContext, conn: ConnectionContext): TcpConnections => {
  const entries = new Map<string, TcpEntry>();

  /**
   * Give a socket's place back, once, whether it went with its channel or
   * closed while its window still had bytes to deliver.
   */
  const uncount = (entry: TcpEntry): void => {
    if (!entry.counted) return;
    entry.counted = false;
    ctx.tcpOpen.total -= 1;
    if (entry.person !== undefined) {
      const held = (ctx.tcpOpen.people.get(entry.person) ?? 1) - 1;
      if (held <= 0) ctx.tcpOpen.people.delete(entry.person);
      else ctx.tcpOpen.people.set(entry.person, held);
    }
  };

  /**
   * Let one channel go: its timer, its subscription and its socket.
   *
   * Called once per entry, however many of its events arrive: an entry that
   * has already left the map is one a later event is about and nothing more.
   */
  const remove = (entry: TcpEntry): void => {
    if (entries.get(entry.channel) !== entry) return;
    entries.delete(entry.channel);
    uncount(entry);
    clearTimeout(entry.lease);
    conn.windows.delete(entry.channel);
    conn.connection.activeSubscriptions.delete(entry.channel);
    entry.socket.destroy();
  };

  /**
   * Let a channel go once nothing it holds still owes the client something.
   *
   * A socket that closed with messages still in its window keeps the channel
   * alive until the client's credit has drained them: the window, unlike the
   * socket, is the connection's, and the bytes it holds have not gone out.
   */
  const settle = (entry: TcpEntry): void => {
    if (entries.get(entry.channel) !== entry) return;
    if (entry.window !== undefined && entry.window.waiting.length > 0) return;
    remove(entry);
  };

  /**
   * Send the client one message through the channel's window, and stop reading
   * the socket while the credit it costs is spent.
   */
  const sendThrough = (entry: TcpEntry, method: string, params: unknown): void => {
    if (entry.window === undefined) return;
    deliver(entry.window, method, params);
    if (saturated(entry.window)) entry.socket.pause();
  };

  /**
   * Read the socket, once the client's subscription is answered.
   *
   * The socket was paused when it opened, so nothing is read before there is a
   * window to send it through. Its bytes go as `tcp/data`, its end as
   * `tcp/eof`, and a failure as a `tcp/reset` outside the window.
   */
  const begin = (entry: TcpEntry): void => {
    if (entry.flowing || entry.window === undefined || entry.socket.destroyed) return;
    entry.flowing = true;
    entry.socket.on('data', (chunk: Buffer) => {
      sendThrough(entry, 'tcp/data', { channel: entry.channel, data: chunk.toString('base64') });
    });
    entry.socket.on('end', () => {
      entry.ended = true;
      sendThrough(entry, 'tcp/eof', { channel: entry.channel });
      if (entry.clientEnded) settle(entry);
    });
    entry.socket.resume();
  };

  /**
   * Act on one message from the client, which the window has already counted.
   *
   * `tcp/eof` ends the socket's writable side and is credited at once, as the
   * protocol flushes credit when an end is consumed. `tcp/data` is credited
   * once the socket has taken the bytes, which is what stops the client from
   * sending faster than the destination reads them.
   */
  const accept = (entry: TcpEntry, method: string, params: Record<string, unknown>): void => {
    const window = entry.window;
    if (window === undefined) return;
    const creditNow = (): void => {
      if (entries.get(entry.channel) !== entry || entry.window !== window) return;
      conn.connection.peer.notify('channel/credit', { channel: entry.channel, consumedBytes: creditTaken(window) });
    };
    if (method === 'tcp/eof') {
      if (!entry.clientEnded) {
        entry.clientEnded = true;
        entry.socket.end();
      }
      creditNow();
      return;
    }
    if (method !== 'tcp/data' || entry.clientEnded) return;
    const data = typeof params.data === 'string' ? params.data : '';
    if (data === '') return;
    entry.socket.write(Buffer.from(data, 'base64'), creditNow);
  };

  /**
   * A client's `channel/frame` piece on a TCP channel: joined here, because
   * the bytes were already counted against the receive window as the pieces
   * arrived, and the credit goes back once the message is acted on.
   */
  const frame = (channel: string, params: Record<string, unknown>): boolean => {
    const entry = entries.get(channel);
    if (entry === undefined || entry.window === undefined) return false;
    const window = entry.window;
    const joined = takeFrame(window, typeof params.data === 'string' ? params.data : '', params.final === true);
    if (joined === undefined) return true;
    let message: Record<string, unknown>;
    try { message = JSON.parse(joined) as Record<string, unknown>; }
    catch { return true; }
    const method = typeof message.method === 'string' ? message.method : '';
    const inner = (typeof message.params === 'object' && message.params !== null ? message.params : {}) as Record<string, unknown>;
    if (inner.channel !== channel) return true;
    if (method === 'tcp/reset') { remove(entry); return true; }
    accept(entry, method, inner);
    return true;
  };

  /**
   * A client's TCP notification, sent whole rather than in frames.
   *
   * `tcp/reset` does not touch the window, as the protocol says controls
   * bypass it. The other two are counted here, so every message the client
   * sends is against the same window whether it was framed or not.
   */
  const received = (method: string, params: Record<string, unknown>): void => {
    const channel = typeof params.channel === 'string' ? params.channel : '';
    const entry = entries.get(channel);
    if (entry === undefined || entry.window === undefined) return;
    if (method === 'tcp/reset') { remove(entry); return; }
    if (entry.clientEnded && method === 'tcp/data') return;
    const window = entry.window;
    const size = utf16(JSON.stringify({ jsonrpc: '2.0', method, params }));
    if (window.taken - window.credited + size > window.hostReceive.windowBytes + window.hostReceive.maxFrameBytes) {
      // Past the window, as a frame past it is: the counters go back to zero
      // and the message is dropped.
      reset(window);
      return;
    }
    window.taken += size;
    accept(entry, method, params);
  };

  /**
   * The client's `channel/credit`, already given to the window: start the
   * socket reading again when there is room, and let a channel whose socket is
   * gone go once its last queued message is out.
   */
  const credited = (channel: string): void => {
    const entry = entries.get(channel);
    if (entry === undefined || entry.window === undefined) return;
    if (entry.window.waiting.length === 0 && entry.socket.destroyed) {
      settle(entry);
      return;
    }
    if (!saturated(entry.window) && !entry.socket.destroyed) entry.socket.resume();
  };

  /** Let one channel go, as `unsubscribe` does: its socket and its window. */
  const releaseChannel = (channel: string): void => {
    const entry = entries.get(channel);
    if (entry !== undefined) remove(entry);
  };

  /**
   * A socket, from its creation until it connects or fails.
   *
   * A close before `connect` is a failure too: the destination went away while
   * the host was opening it, which is the same answer as a refusal.
   */
  const opened = (entry: TcpEntry): Promise<void> => new Promise<void>((resolve, reject) => {
    const socket = entry.socket;
    const cleanup = (): void => {
      socket.off('connect', onConnect);
      socket.off('close', onClose);
      socket.off('error', onError);
    };
    const onConnect = (): void => { cleanup(); resolve(); };
    const onClose = (): void => { cleanup(); reject(new Error('TCP destination closed while opening')); };
    const onError = (error: Error): void => { cleanup(); reject(error); };
    socket.once('connect', onConnect);
    socket.once('close', onClose);
    socket.once('error', onError);
  });

  const createTcpConnection = async (params: Record<string, unknown>): Promise<unknown> => {
    const channel = typeof params.channel === 'string' ? params.channel : '';
    const host = typeof params.host === 'string' ? params.host : '';
    const port = params.port;
    if (!TCP_CHANNEL.test(channel) || channel.length > MAX_CHANNEL
      || host.length === 0 || host.length > MAX_HOST || NOT_A_HOST.test(host)
      || typeof port !== 'number' || !Number.isInteger(port) || port < 1 || port > 65535) {
      throw new RpcError(INVALID_PARAMS, 'Invalid TCP connection target');
    }
    if (entries.has(channel)) throw new RpcError(ALREADY_EXISTS, 'TCP channel already exists');
    /*
     * A socket is counted from the create, not from the connect: it is one
     * file descriptor on this host's network as soon as it starts opening, and
     * a destination that never answers is exactly the one worth a bound. The
     * person is read now, so a sign-in after the fact does not move an open
     * socket to a count it was never admitted against.
     */
    const person = conn.connection.principal?.id;
    if (entries.size >= tcpConnectionsPerClient(ctx.rootConfig)) {
      throw new RpcError(TCP_CONNECTION_OPEN_FAILED, 'TCP connection limit reached: tcpConnectionsPerClient');
    }
    if (ctx.tcpOpen.total >= tcpConnectionsPerHost(ctx.rootConfig)) {
      throw new RpcError(TCP_CONNECTION_OPEN_FAILED, 'TCP connection limit reached: tcpConnectionsPerHost');
    }
    if (person !== undefined && (ctx.tcpOpen.people.get(person) ?? 0) >= tcpConnectionsPerPerson(ctx.rootConfig)) {
      throw new RpcError(TCP_CONNECTION_OPEN_FAILED, 'TCP connection limit reached: tcpConnectionsPerPerson');
    }
    const socket = createConnection({ host, port, allowHalfOpen: true });
    // Nothing is read before the client subscribes: the subscription's window
    // is what carries the bytes, and a channel nobody subscribes to is closed.
    socket.pause();
    const entry: TcpEntry = {
      channel,
      socket,
      lease: setTimeout(() => remove(entry), LEASE_MS),
      flowing: false,
      ended: false,
      clientEnded: false,
      counted: true,
      ...(person === undefined ? {} : { person }),
    };
    entries.set(channel, entry);
    ctx.tcpOpen.total += 1;
    if (person !== undefined) ctx.tcpOpen.people.set(person, (ctx.tcpOpen.people.get(person) ?? 0) + 1);
    try {
      await opened(entry);
      if (entries.get(channel) !== entry) throw new Error('TCP channel closed while opening');
    } catch {
      remove(entry);
      throw new RpcError(TCP_CONNECTION_OPEN_FAILED, 'Unable to open TCP destination');
    }
    /*
     * A destination that fails later says so on its channel: a `tcp/reset`,
     * which is a control and bypasses the window, and then the channel is
     * gone. A close with nothing owed lets the channel go once its window is
     * empty, since what it already delivered may still be waiting for credit.
     */
    socket.on('error', () => {
      if (entry.window !== undefined) conn.connection.peer.notify('tcp/reset', { channel: entry.channel });
      remove(entry);
    });
    socket.on('close', () => { uncount(entry); settle(entry); });
    return {};
  };

  const subscribe = async (channel: string, params: Record<string, unknown>, defer?: Defer): Promise<unknown> => {
    const entry = entries.get(channel);
    if (entry === undefined || entry.socket.destroyed) {
      throw new RpcError(NOT_FOUND, 'TCP channel not found on this transport');
    }
    // A TCP channel is always windowed: an offer is what holds its bytes to
    // the client's credit, and a subscribe without one has no shape to answer.
    const flow = acceptFlowControl(channel, params);
    if (flow === undefined) throw new RpcError(INVALID_PARAMS, 'TCP requires windowed delivery limits');
    clearTimeout(entry.lease);
    const window = createWindow(channel, flow, conn.connection.peer);
    hold(window);
    entry.window = window;
    conn.windows.set(channel, window);
    conn.connection.activeSubscriptions.add(channel);
    deliver(window, 'channel/snapshot', {
      channel,
      snapshot: { resource: channel, state: {}, fromSeq: ctx.serverSeq },
    });
    /*
     * The result answers before the snapshot, as on every windowed channel:
     * the window is released once the result has been written, and now where
     * there is no wire to wait for. The socket starts being read only then,
     * so no data reaches the client before its subscribe is answered.
     */
    const start = (): void => {
      release(window);
      begin(entry);
    };
    if (defer === undefined) start();
    else defer(start);
    return { flowControl: flow };
  };

  return {
    methods: { createTcpConnection },
    subscribe,
    frame,
    received,
    credited,
    release: releaseChannel,
    close(): void {
      for (const entry of [...entries.values()]) remove(entry);
    },
  };
};
