import type { Bag } from '../types/common.js';

/*
 * The limits on what this host holds: what it queues for a client that is not
 * reading, and the TCP connections it keeps open.
 *
 * A client that reads slower than the host writes leaves every frame it has
 * not taken in its socket's queue, and nothing in the protocol bounds that
 * queue: a socket sends while it is open, and what it holds until the client
 * reads it is the socket's own business. The same is true of the replay
 * buffer, which counts envelopes and not their size - a thousand actions
 * carrying large tool outputs are a thousand envelopes, whatever they weigh.
 *
 * Both are root config keys with defaults, so a host nobody configured is
 * bounded the way a configured one is, and `0` sets no limit, VS Code's: its
 * host writes to an open socket whatever the socket holds and replays by the
 * count alone.
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/webSocketTransport.ts#L80-L85
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/protocolServerHandler.ts#L4247-L4250
 *
 * They are read where they are used rather than held, so a value pushed while
 * the host runs is in force for the next send and not at the next restart.
 *
 * A TCP connection costs a file descriptor and a socket on this host's own
 * network, so it is counted where it is opened: one limit for a connection,
 * one for the host, and one for a person across their connections. They are
 * read at the create, as the byte limits are read at the send.
 */

/** What one client's queue may hold before this host stops writing to it, 16 MiB. */
export const CLIENT_QUEUE_BYTES = 16 * 1024 * 1024;

/** What the replay buffer may hold, 32 MiB. */
export const REPLAY_BYTES = 32 * 1024 * 1024;

/** The most TCP connections one AHP connection may hold open, VS Code's 256. */
export const TCP_CONNECTIONS_PER_CLIENT = 256;

/** The most TCP connections this host may hold open across its connections, VS Code's 512. */
export const TCP_CONNECTIONS_PER_HOST = 512;

/** The most TCP connections one person may hold open across their connections, 256. */
export const TCP_CONNECTIONS_PER_PERSON = 256;

/** The most credit a state channel's window offers, 1 MiB, VS Code's state channel window. */
export const WINDOW_BYTES = 1024 * 1024;

/** The most one frame of a state channel may carry, 16 MiB, VS Code's state channel frame. */
export const FRAME_BYTES = 16 * 1024 * 1024;

/**
 * The least limit either key may be pushed to, 1 MiB.
 *
 * Below it is a host that closes a client under any burst at all and a replay
 * buffer that cannot hold a page of a busy session's turns, which is not a
 * limit anybody means. A value under it other than `0`, and one that is not a
 * safe integer, reads as the key's default rather than as itself.
 */
export const MINIMUM_LIMIT_BYTES = 1024 * 1024;

/**
 * One of the two, as it stands now: the pushed value where it is usable, no
 * limit for `0`, and the default otherwise.
 *
 * The schema's `minimum` is not what holds a value off the wire - a client
 * pushes what it likes under a declared key and `actions.ts` keeps it - so the
 * check is here, at the reading, which is also the only place that knows
 * whether the value was ever pushed at all.
 */
const limitOf = (rootConfig: Bag, key: string, fallback: number): number => {
  const pushed = rootConfig[key];
  if (pushed === 0) return Number.POSITIVE_INFINITY;
  return typeof pushed === 'number' && Number.isSafeInteger(pushed) && pushed >= MINIMUM_LIMIT_BYTES ? pushed : fallback;
};

/** The most a client's queue may hold for it before this host closes the wire. */
export const clientQueueBytes = (rootConfig: Bag): number => limitOf(rootConfig, 'clientQueueBytes', CLIENT_QUEUE_BYTES);

/** The most the replay buffer may hold, counted in the bytes of its envelopes' text. */
export const replayBytes = (rootConfig: Bag): number => limitOf(rootConfig, 'replayBytes', REPLAY_BYTES);

/**
 * One of the three connection counts, as it stands now: the pushed value where
 * it is a usable count, no limit for `0`, and the default otherwise.
 *
 * The least is 1 rather than `MINIMUM_LIMIT_BYTES`: a small host may mean a
 * count of one, where a megabyte of queue is not a limit anybody means.
 */
const countOf = (rootConfig: Bag, key: string, fallback: number): number => {
  const pushed = rootConfig[key];
  if (pushed === 0) return Number.POSITIVE_INFINITY;
  return typeof pushed === 'number' && Number.isSafeInteger(pushed) && pushed >= 1 ? pushed : fallback;
};

/** The most TCP connections one AHP connection may hold open. */
export const tcpConnectionsPerClient = (rootConfig: Bag): number =>
  countOf(rootConfig, 'tcpConnectionsPerClient', TCP_CONNECTIONS_PER_CLIENT);

/** The most TCP connections this host may hold open across its connections. */
export const tcpConnectionsPerHost = (rootConfig: Bag): number =>
  countOf(rootConfig, 'tcpConnectionsPerHost', TCP_CONNECTIONS_PER_HOST);

/** The most TCP connections one person may hold open across their connections. */
export const tcpConnectionsPerPerson = (rootConfig: Bag): number =>
  countOf(rootConfig, 'tcpConnectionsPerPerson', TCP_CONNECTIONS_PER_PERSON);
