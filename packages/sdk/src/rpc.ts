/**
 * JSON-RPC 2.0 framing.
 *
 * Decodes incoming frames, dispatches them to a handler and encodes the
 * replies. It holds no socket: `Wire` is the only thing it writes through, and
 * `listen.ts` connects that to whichever runtime's WebSocket is in use.
 *
 * A message with no `id` is a notification and receives no reply, whatever the
 * handler returns.
 *
 * The readers a handler takes a request's params through live here too, beside
 * the code they refuse with: a param of the wrong shape is `INVALID_PARAMS`
 * whichever method it arrived at, and the sentence is the same one.
 */

import type { Bounding, Defer, Handler, Peer, Request, Wire } from './types/rpc.js';

export const PARSE_ERROR = -32700;
export const INVALID_REQUEST = -32600;
export const METHOD_NOT_FOUND = -32601;
export const INVALID_PARAMS = -32602;

/**
 * The two codes a session store answers about its own rows.
 *
 * `OWNED_CREATION_NOT_FOUND` is a row a create-or-fail put was told it owned and
 * that is not there any more; `RESUME_METADATA_MISSING` is a row parked for a
 * resume whose metadata a restart could not bring back. Both codes mean "this
 * session", never "this host".
 */
export const OWNED_CREATION_NOT_FOUND = -32013;
export const RESUME_METADATA_MISSING = -32014;
/**
 * A session id two loaded bridges both list and no record names an owner for.
 *
 * Opening, resuming or attaching it would be a guess at whose conversation it
 * is; the refusal names both providers and asks for one open from the
 * session's own harness, which is what records the owner (#37272 follow-up,
 * @cto c4f9b13b). Stable so a client can branch on it, never on the sentence.
 */
export const SESSION_PROVIDER_AMBIGUOUS = -32015;
export const INTERNAL_ERROR = -32603;

/**
 * The refusal of a session id two bridges list and no record names an owner
 * for: `SESSION_PROVIDER_AMBIGUOUS` and the sentence that names both.
 */
export const sessionProviderAmbiguous = (id: string, providers: readonly string[]): RpcError =>
  new RpcError(
    SESSION_PROVIDER_AMBIGUOUS,
    `session ${id} is listed by ${providers.join(' and ')} and no record says whose it is; open it from its own harness once so the host records it`,
  );

/**
 * The refusal of a record another owner holds: `INVALID_PARAMS` and its own words, marked as an access refusal.
 *
 * The mark is what lets the host write the access line for it wherever it is caught, since the modules that
 * throw it have no connection or log of their own. `record` is the id the message names.
 */
export const ownerRefusal = (message: string, record: string): RpcError =>
  new RpcError(INVALID_PARAMS, message, { access: 'deny', rule: 'owner', record });

/** Whether an error is one `ownerRefusal` built, and the record it names. */
export const ownerRefused = (error: unknown): { record: string } | undefined => {
  if (!(error instanceof RpcError) || error.code !== INVALID_PARAMS) return undefined;
  const data = error.data as { access?: unknown; rule?: unknown; record?: unknown } | undefined;
  return data?.access === 'deny' && data.rule === 'owner' && typeof data.record === 'string' ? { record: data.record } : undefined;
};

/**
 * An error carrying a JSON-RPC code, and whatever the client needs to act.
 *
 * The fields are declared and assigned rather than written as constructor
 * parameter properties, which are the one piece of TypeScript in this
 * codebase that *emits* code: a runtime that only strips types cannot run
 * them, and running this source unbuilt is worth more than the two lines.
 */
export class RpcError extends Error {
  /** The JSON-RPC error code. */
  readonly code: number;
  /** Structured detail for the client, where there is any. */
  readonly data?: unknown;

  constructor(code: number, message: string, data?: unknown) {
    super(message);
    this.name = 'RpcError';
    this.code = code;
    this.data = data;
  }
}

/*
 * The readers a request's params go through, one per kind of field.
 *
 * A handler reads a client's value through one of these rather than testing
 * the shape itself. A wrong value is then refused in one sentence whichever
 * method it arrived at: `<key> must be <what>`. `what` is the caller's,
 * because only the method knows whether its string is a URI, a name or a path.
 * Every refusal here carries `INVALID_PARAMS`.
 *
 * A key that was left out and a key sent as the wrong thing are two answers.
 * `optionalStringParam` returns `undefined` for the first and refuses the
 * second, because a request that names no key sends no key at all.
 */

/** The string a request must carry under `key`, or a refusal naming the key. */
export const stringParam = (params: Record<string, unknown>, key: string, what = 'a string'): string => {
  const value = params[key];
  if (typeof value !== 'string') throw new RpcError(INVALID_PARAMS, `${key} must be ${what}`);
  return value;
};

/** The string a request may carry under `key`, or nothing where it carried none. */
export const optionalStringParam = (
  params: Record<string, unknown>, key: string, what = 'a string',
): string | undefined => {
  const value = params[key];
  if (value === undefined) return undefined;
  if (typeof value !== 'string') throw new RpcError(INVALID_PARAMS, `${key} must be ${what}`);
  return value;
};

/** The number a request must carry under `key`, or a refusal naming the key. */
export const numberParam = (params: Record<string, unknown>, key: string, what = 'a number'): number => {
  const value = params[key];
  if (typeof value !== 'number') throw new RpcError(INVALID_PARAMS, `${key} must be ${what}`);
  return value;
};

/**
 * Whether an error is an `RpcError`: named `RpcError`, with a numeric `code`.
 *
 * By shape rather than `instanceof`: a plugin may throw the `RpcError` of its
 * own installed copy of this package, which is another class with the same
 * fields and the same `name`. The name is part of the check because a numeric
 * `code` alone is not one: an `execFile` failure carries the child's exit
 * code there, and a Node error's `code` is a string such as `ENOENT`.
 */
const rpcShaped = (error: unknown): error is { code: number; data?: unknown } =>
  typeof error === 'object' && error !== null
  && (error as { name?: unknown }).name === 'RpcError'
  && typeof (error as { code?: unknown }).code === 'number';

/** How long a question to a client waits before it is given up on. */
export const ANSWER_TIMEOUT = 30_000;

/**
 * A question this host asked that never came back.
 *
 * Its own type rather than an `RpcError`: nothing arrived, so there is no code
 * a client chose and no data it sent. A timeout read as an error the client
 * returned is an answer attributed to somebody who never gave one.
 */
export class RpcTimeout extends Error {
  /** The method that went unanswered. */
  readonly method: string;

  constructor(method: string, ms: number) {
    super(`${method} went unanswered for ${ms}ms`);
    this.name = 'RpcTimeout';
    this.method = method;
  }
}

/** A question still in flight when the connection went away. */
export class RpcClosed extends Error {
  /** The method that was in flight. */
  readonly method: string;

  constructor(method: string) {
    super(`The connection closed with ${method} still unanswered`);
    this.name = 'RpcClosed';
    this.method = method;
  }
}

/**
 * Ask and answer over one wire.
 *
 * `bounding` is what the caller building the peer already knows about the
 * limit, and it is the same thing `Peer.bounded` sets later: a listener that
 * was given a limit binds the peer it accepts, and a host that holds a peer a
 * listener built binds it with the reader of its own root config.
 */
export function createPeer(wire: Wire, bounding?: Bounding): Peer {
  /*
   * The ids this host spends asking, which are its own to allocate.
   *
   * JSON-RPC numbers each direction separately - the id on a request this
   * host sends is the one the client answers with - so nothing here has to
   * avoid the ids a client is spending on its own requests.
   */
  let asked = 0;
  const waiting = new Map<number, {
    method: string;
    settle(error: Error | undefined, result?: unknown): void;
  }>();
  let bound = bounding;

  /*
   * What each frame still in the socket weighs in bytes, oldest first, and
   * what they weigh together.
   *
   * Kept because the socket reports only its total, and the total cannot say
   * which frame the client is reading: one snapshot larger than the limit is
   * a client taking a large frame, not a client that stopped. Only a wire
   * that reports a total keeps these, because only it is ever read against
   * one.
   */
  const sizes: { size: number; windowed: boolean }[] = [];
  let sized = 0;
  // The windowed frames still held, which are not counted against the bound.
  let windowedSized = 0;

  /**
   * The frames the socket has handed over, let go of: a frame is gone once
   * the frames after it account for everything the socket still holds.
   * `held` is what the socket holds now.
   */
  const drained = (held: number): void => {
    while (sizes.length > 0 && sized - (sizes[0]?.size ?? 0) >= held) {
      const gone = sizes.shift();
      if (gone === undefined) return;
      sized -= gone.size;
      if (gone.windowed) windowedSized -= gone.size;
    }
  };

  /** One frame written to the socket, weighed in the bytes it goes out as. */
  const wrote = (text: string, windowed = false): void => {
    const held = wire.buffered?.();
    if (held === undefined) return;
    drained(held);
    const size = Buffer.byteLength(text, 'utf8');
    sizes.push({ size, windowed });
    sized += size;
    if (windowed) windowedSized += size;
  };

  /**
   * Whether this client is already holding more than it may.
   *
   * The wire's own number rather than a count kept here, because it is what
   * the socket has not handed over yet: a frame the client read is a client
   * keeping up, whatever this host has sent it. Less the part of the oldest
   * frame that is not sent yet, which is the part the client has not taken:
   * what counts is what waits behind the frame it is reading, so a single
   * frame larger than the limit is sent whole and a client that stops reading
   * after it is closed on the next. A windowed channel's frames are held to
   * their credit rather than to this bound, so they are left out of it.
   *
   * False for a wire that cannot say - the in-process pair - and for a peer
   * nobody bounded: a connection with no queue behind it cannot fall behind.
   */
  const behind = (): number | undefined => {
    if (bound === undefined) return undefined;
    const held = wire.buffered?.();
    if (held === undefined) return undefined;
    drained(held);
    const holding = Math.max(0, (sizes[0]?.size ?? 0) - Math.max(0, sized - held));
    const queued = Math.max(0, held - holding - windowedSized);
    return queued > bound.limit() ? queued : undefined;
  };

  const peer: Peer = {
    send: (message) => {
      if (!wire.isOpen()) return;
      const queued = behind();
      if (queued !== undefined && bound !== undefined) {
        /*
         * Closed rather than queued behind the frames already held, and the
         * frame dropped with them: a client this far behind is not reading
         * what is in the queue either, so writing one more would be holding
         * more for somebody who has stopped. What it missed is what a
         * reconnect is answered with.
         *
         * Closed before the line is said: the line is a host log line, which
         * goes to every client watching the host's log, this one too. Said
         * first, it came back here still open and still behind, said itself
         * again, and the daemon died of the stack.
         */
        const limit = bound.limit();
        peer.close();
        bound.log?.(`held ${queued} bytes for a client that is not reading, past the ${limit} it is allowed, and was closed`, 'warn');
        return;
      }
      const text = JSON.stringify(message);
      wrote(text);
      wire.send(text);
    },
    notify: (method, params) => {
      peer.send({ jsonrpc: '2.0', method, params });
    },
    // A windowed channel's messages: held to their credit, so they are
    // written without the queue bound and without counting against it.
    unbounded: (message) => {
      if (!wire.isOpen()) return;
      const text = JSON.stringify(message);
      wrote(text, true);
      wire.send(text);
    },
    // The same socket, without this host having anything to say about the
    // frame: it was written by the host on the other end of a relayed one.
    raw: (text) => {
      if (!wire.isOpen()) return;
      wrote(text);
      wire.send(text);
    },
    request: (method, params, timeoutMs = ANSWER_TIMEOUT) => new Promise((resolve, reject) => {
      // Refused rather than sent into a closed socket, where it would sit
      // until the timeout to say what is already known.
      if (!wire.isOpen()) {
        reject(new RpcClosed(method));
        return;
      }
      const id = ++asked;
      const timer = setTimeout(() => {
        waiting.delete(id);
        reject(new RpcTimeout(method, timeoutMs));
      }, timeoutMs);
      // Unreferenced, so a question nobody is going to answer does not hold
      // the process open by itself.
      (timer as unknown as { unref?(): void }).unref?.();
      waiting.set(id, {
        method,
        settle: (error, result) => {
          clearTimeout(timer);
          if (error) reject(error);
          else resolve(result);
        },
      });
      peer.send({ jsonrpc: '2.0', id, method, params });
    }),
    answered: (message) => {
      const id = typeof message.id === 'number' ? message.id : undefined;
      if (id === undefined) return;
      const held = waiting.get(id);
      // An answer to a question this host never asked. Dropped, because there
      // is nobody to hand it to and a response deserves no reply.
      if (!held) return;
      waiting.delete(id);
      const failure = (typeof message.error === 'object' && message.error !== null
        ? message.error
        : undefined) as { code?: unknown; message?: unknown; data?: unknown } | undefined;
      if (!failure) {
        held.settle(undefined, message.result);
        return;
      }
      held.settle(new RpcError(
        typeof failure.code === 'number' ? failure.code : INTERNAL_ERROR,
        typeof failure.message === 'string' ? failure.message : 'The client refused',
        failure.data,
      ));
    },
    close: (code, reason) => {
      // Everything in flight, before the socket goes: a promise left pending
      // on a dead connection never settles at all.
      for (const [id, held] of [...waiting]) {
        waiting.delete(id);
        held.settle(new RpcClosed(held.method));
      }
      wire.close(code, reason);
    },
    // Reported rather than kept: what the socket holds is the socket's own
    // number, and it moves with what the client reads.
    buffered: () => wire.buffered?.(),
    bounded: (given) => { bound = given; },
  };
  return peer;
}

/**
 * The `result` a response frame carries, from whatever a handler returned.
 *
 * A result has to be a value, and `undefined` is not one: a handler that
 * returns nothing would leave the key off the frame, which a client reads as
 * an answer that never arrived rather than as an empty one. So it becomes `{}`
 * - what the protocol declares for the methods that declare an object there.
 * A `null` is a value the protocol declares in its own right, and it is sent
 * as one.
 *
 * One function rather than the choice made at the send site, because the wire
 * test records through it. A recording taken from the handler's return would
 * hold `undefined` where the socket carries `{}`, and would pass a check of
 * the frame the wire never ran.
 */
export const resultFrame = (returned: unknown): unknown => (returned === undefined ? {} : returned);

/**
 * One frame in, and whatever it deserves back.
 *
 * AHP is JSON-RPC with one deviation worth knowing: a *notification* is a
 * message with no `id`, and the client sends two of them - `unsubscribe` and
 * `dispatchAction`. Answering a notification is a protocol error, so the
 * absence of an id is what decides whether a reply is written, never the
 * handler's return value.
 */
export function receive(raw: string, peer: Peer, handle: Handler): void {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    peer.send({ jsonrpc: '2.0', id: null, error: { code: PARSE_ERROR, message: 'Not JSON' } });
    return;
  }

  const message = (typeof parsed === 'object' && parsed !== null ? parsed : {}) as Record<string, unknown>;
  const method = typeof message.method === 'string' ? message.method : undefined;
  // No id is a notification. Not "an id we did not read" - the difference
  // decides whether anything is written back at all.
  const id = typeof message.id === 'number' ? message.id : undefined;

  /*
   * A response, which is a message carrying an answer and naming no method.
   *
   * Read before anything decides the frame is malformed. This used to answer
   * `-32600 No method` to every answer a client gave, which is a JSON-RPC
   * violation - a response is not a request and gets no reply - and it made
   * the whole reverse direction unusable: asking a client anything produced
   * an answer this host then argued with.
   */
  if (method === undefined && ('result' in message || 'error' in message)) {
    peer.answered(message);
    return;
  }

  if (!method) {
    if (id !== undefined) {
      peer.send({ jsonrpc: '2.0', id, error: { code: INVALID_REQUEST, message: 'No method' } });
    }
    return;
  }

  const params = (typeof message.params === 'object' && message.params !== null
    ? message.params
    : {}) as Record<string, unknown>;

  void (async () => {
    const deferred: (() => void)[] = [];
    const defer: Defer = (after) => { deferred.push(after); };
    try {
      const result = await handle({ method, params }, peer, defer);
      if (id !== undefined) peer.send({ jsonrpc: '2.0', id, result: resultFrame(result) });
      // What the handler held back until its answer was out, in order. The
      // answer is already written, so a step that throws must not reach the
      // catch below and answer the same id a second time; the steps after it
      // still run.
      for (const after of deferred) {
        try { after(); }
        catch { /* the answer stands; nothing is sent for a late step */ }
      }
    } catch (error) {
      if (id === undefined) return;
      const shaped = rpcShaped(error);
      const text = error instanceof Error ? error.message : String(error);
      peer.send({
        jsonrpc: '2.0',
        id,
        error: {
          code: shaped ? error.code : INTERNAL_ERROR,
          message: text,
          ...(shaped && error.data !== undefined ? { data: error.data } : {}),
        },
      });
    }
  })();
}
