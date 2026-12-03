/**
 * Windowed delivery for state channels.
 *
 * A client offers `flowControl` on a `subscribe` or a `reconnect`. This host
 * accepts it on every non-root state channel, answers the accepted limits,
 * and holds one window per channel for the life of the subscription. A
 * message on a windowed channel goes whole while the credit allows it, and
 * in `channel/frame` pieces otherwise; a client's own pieces are joined
 * within the host's receive window and credited back.
 *
 * Every size is UTF-16 bytes, the protocol's unit: two bytes for each UTF-16
 * code unit of the message's text.
 */

import { INVALID_PARAMS, RpcError } from '../rpc.js';
import type { Peer } from '../types/rpc.js';
import { isRootChannel } from './channels.js';
import { FRAME_BYTES, WINDOW_BYTES } from './limits.js';

/** The limits one direction of a windowed subscription is held to, with both frame names. */
export interface ReceiveLimits {
  windowBytes: number;
  maxFrameBytes: number;
  maximumFrameBytes: number;
}

/** The accepted flow control for one windowed subscription. */
export interface FlowControl {
  /** Limits for data the host sends to the client. */
  clientReceive: ReceiveLimits;
  /** Limits for data the client sends to the host. */
  hostReceive: ReceiveLimits;
}

/** Whether a value is a positive integer, as a window and a frame limit must be. */
const positiveInteger = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0;

/** Two bytes for each UTF-16 code unit, which is what a JS string's length counts. */
const utf16 = (text: string): number => text.length * 2;

/**
 * The accepted limits for a client's offer, or nothing when the channel takes
 * none.
 *
 * The root never takes flow control, and a subscribe with no offer keeps
 * ordinary delivery. An offer is read from `flowControl.receive`; the frame
 * limit is read under `maxFrameBytes` or `maximumFrameBytes`, as VS Code's
 * transition reads either. Each accepted value is the lower of the offered
 * value and this host's own limit, and the frame limit is answered under both
 * names, as VS Code answers both. An offer whose values are not positive
 * integers is refused.
 */
export const acceptFlowControl = (channel: string, params: Record<string, unknown>): FlowControl | undefined => {
  if (isRootChannel(channel)) return undefined;
  const offer = (params.flowControl as { receive?: unknown } | undefined)?.receive;
  if (offer === undefined || offer === null) return undefined;
  if (typeof offer !== 'object' || Array.isArray(offer)) {
    throw new RpcError(INVALID_PARAMS, 'flowControl.receive must be an object');
  }
  const bag = offer as Record<string, unknown>;
  const windowBytes = bag.windowBytes;
  const frameBytes = bag.maxFrameBytes ?? bag.maximumFrameBytes;
  if (!positiveInteger(windowBytes) || !positiveInteger(frameBytes)) {
    throw new RpcError(INVALID_PARAMS, 'flowControl.receive.windowBytes and its frame limit must be positive integers');
  }
  const window = Math.min(windowBytes, WINDOW_BYTES);
  const frame = Math.min(frameBytes, FRAME_BYTES);
  return {
    clientReceive: { windowBytes: window, maxFrameBytes: frame, maximumFrameBytes: frame },
    hostReceive: { windowBytes: window, maxFrameBytes: frame, maximumFrameBytes: frame },
  };
};

/** One JSON-RPC notification waiting to be sent, with the credit it costs. */
interface Waiting {
  message: Record<string, unknown>;
  size: number;
}

/**
 * One window of a subscribed channel, held on the connection and dropped at
 * unsubscribe and at close.
 *
 * The sending side holds the credit left and the notifications waiting; the
 * receiving side holds the pieces of the message being reassembled.
 */
export interface Window {
  /** The host's own channel, what the connection watches. */
  channel: string;
  /** What this window may hold from the client, for data the host sends. */
  clientReceive: ReceiveLimits;
  /** What this window may hold from the host, for data the client sends. */
  hostReceive: ReceiveLimits;
  peer: Peer;
  /** UTF-16 bytes sent since the subscription began. */
  sent: number;
  /** The client's last `consumedBytes`, what it has released of what was sent. */
  consumed: number;
  /** Notifications still to send, in order: whole messages and frame pieces. */
  waiting: Waiting[];
  /** Whether the window is held back: nothing is sent until it is released. */
  held: boolean;
  /** The joined pieces of the message the client is sending, not yet complete. */
  received: string;
  /** UTF-16 bytes of the client's frames taken since the subscription began. */
  taken: number;
  /** UTF-16 bytes of the client's frames credited back. */
  credited: number;
}

/** A new window for one accepted subscription, its counters at zero. */
export const createWindow = (channel: string, flow: FlowControl, peer: Peer): Window => ({
  channel,
  clientReceive: flow.clientReceive,
  hostReceive: flow.hostReceive,
  peer,
  sent: 0,
  consumed: 0,
  waiting: [],
  held: false,
  received: '',
  taken: 0,
  credited: 0,
});

/**
 * Hold a window back: everything queued while it is held waits in order.
 *
 * A windowed subscribe queues its snapshot before the subscription's result is
 * written, so the snapshot must not go out until that result is on the wire.
 * `hold` is what keeps it (and any action queued behind it) from sending.
 */
export const hold = (window: Window): void => { window.held = true; };

/**
 * Let a held window send, oldest first.
 */
export const release = (window: Window): void => {
  window.held = false;
  drain(window);
};

/** Reset a window: what it held to send and the pieces it was joining are dropped. */
export const reset = (window: Window): void => {
  window.waiting = [];
  window.sent = 0;
  window.consumed = 0;
  window.received = '';
  window.taken = 0;
  window.credited = 0;
};

/** A whole message, or the pieces a larger one is split into, as notifications to send. */
const itemsFor = (window: Window, method: string, params: unknown): Waiting[] => {
  const text = JSON.stringify({ jsonrpc: '2.0', method, params });
  if (utf16(text) <= window.clientReceive.maxFrameBytes) {
    return [{ message: { jsonrpc: '2.0', method, params }, size: utf16(text) }];
  }
  return frameItems(window, text);
};

/** Split a message's text into `channel/frame` notifications, each within the frame limit. */
const frameItems = (window: Window, text: string): Waiting[] => {
  const channel = window.channel;
  const max = window.clientReceive.maxFrameBytes;
  // The frame's fixed part, measured with the final mark so every piece is
  // sized for the largest a frame can be. The halving allows for the escaping
  // `data` goes through, which near-doubles a text that is itself JSON.
  const overhead = utf16(JSON.stringify({ jsonrpc: '2.0', method: 'channel/frame', params: { channel, data: '', final: true } }));
  const bound = Math.max(1, Math.floor((max - overhead) / 2));
  const items: Waiting[] = [];
  let at = 0;
  while (at < text.length) {
    let end = Math.min(at + bound, text.length);
    while (end > at && end < text.length && isHighSurrogate(text.charCodeAt(end - 1))) end -= 1;
    const final = end >= text.length;
    const data = text.slice(at, end);
    const frame = { jsonrpc: '2.0', method: 'channel/frame', params: { channel, data, ...(final ? { final: true } : {}) } };
    items.push({ message: frame, size: utf16(JSON.stringify(frame)) });
    at = end;
  }
  return items;
};

const isHighSurrogate = (code: number): boolean => code >= 0xd800 && code <= 0xdbff;

/** Send what the credit allows, oldest first. */
const drain = (window: Window): void => {
  // Nothing goes while the window is held, however much credit there is.
  if (window.held) return;
  while (window.waiting.length > 0) {
    // A message or frame is held while the outstanding data reaches the
    // window; the one sent before it fills can go past it.
    if (window.sent - window.consumed >= window.clientReceive.windowBytes) return;
    const next = window.waiting.shift();
    if (next === undefined) return;
    send(window.peer, next.message);
    window.sent += next.size;
  }
};

/** One message on the wire, without the queue bound a windowed channel is not held to. */
const send = (peer: Peer, message: Record<string, unknown>): void => {
  if (peer.unbounded !== undefined) peer.unbounded(message);
  else peer.send(message);
};

/**
 * Send a message on a windowed channel, whole or in pieces, held to the credit.
 */
export const deliver = (window: Window, method: string, params: unknown): void => {
  window.waiting.push(...itemsFor(window, method, params));
  drain(window);
};

/**
 * A client's `channel/credit`: release the bytes it says it has taken, and
 * send what the credit allows.
 */
export const credit = (window: Window, consumedBytes: number): void => {
  if (consumedBytes > window.consumed) window.consumed = consumedBytes;
  drain(window);
};

/**
 * A client's `channel/frame` piece, joined against the pieces before it.
 *
 * Answers the complete message's text once the piece carrying `final` is
 * taken, and nothing for the pieces before it. A piece that would take the
 * client past the host's receive window resets the channel and is dropped.
 */
export const takeFrame = (window: Window, data: string, final: boolean): string | undefined => {
  const size = utf16(data);
  if (window.taken - window.credited + size > window.hostReceive.windowBytes + window.hostReceive.maxFrameBytes) {
    reset(window);
    return undefined;
  }
  window.taken += size;
  window.received += data;
  if (!final) return undefined;
  const joined = window.received;
  window.received = '';
  return joined;
};

/** Credit a client for everything it has sent, once the host has handled it. */
export const creditTaken = (window: Window): number => {
  window.credited = window.taken;
  return window.credited;
};
