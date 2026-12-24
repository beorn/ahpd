/**
 * The host's own tools, served to a backend as an MCP server over HTTP.
 *
 * A backend that cannot call the host's tools in-process - an ACP agent, which
 * asks its client for them - needs them as a server rather than as a field, and
 * this is that server: JSON-RPC written by hand, over streamable HTTP, on the
 * daemon's own listener rather than a port of its own.
 *
 * One path and one bearer token per session, and nothing else answers. A token
 * names one path and no other, so a session holding a token can reach its own
 * tools and not a neighbour's, and the path stops answering when the session
 * does.
 *
 * Enough of the 2025-06-18 transport for a client that initializes, lists and
 * calls: one message per request, a JSON answer, and - for a backend that asks
 * for one - a server-to-client stream carrying the one thing this server has to
 * say unprompted, that the session's tools changed. A `GET` opens that stream
 * when the backend asked to be notified, and is refused as the transport allows
 * for a server with no stream when it did not.
 *
 * A tool a client runs is in the same list as the host's own, because that is
 * how a backend offers them; the difference is that a `tools/call` for one is
 * handed to the runner the backend gave this server rather than run here.
 */

import { timingSafeEqual } from 'node:crypto';
import { INVALID_PARAMS } from '../rpc.js';
import { toMcpContent } from './mcpcontent.js';
import type { LogLevel } from '../log.js';
import type { BoundTool } from '../types/agent.js';
import { DEFAULT_CLIENT_TOOL_TIMEOUT_MS, type ClientCallAnswer } from './clientcalls.js';

/** Where these endpoints are served, on the host's own listener. */
export const TOOLS_PREFIX = '/ahp-mcp';

/** The revision of the transport this server speaks. */
const PROTOCOL = '2025-06-18';

/** One text encoder for every stream this server writes to. */
const ENCODER = new TextEncoder();

/**
 * How a backend is told the session's tools changed.
 *
 * `notify` declares `listChanged` on `initialize`, opens a `GET` stream and
 * sends `notifications/tools/list_changed` down it, which is what an agent that
 * watches for the notification needs. `list` declares nothing and refuses a
 * `GET`, leaving the change to be found by the next `tools/list` - which is
 * enough for an agent that re-lists when it needs to.
 */
export type ToolsChanged = 'notify' | 'list';

/**
 * Run a client's tool, for a backend that cannot do it here.
 *
 * The tool as the host bound it - so the backend can see whose it is - the
 * arguments as the model wrote them, and the request's `_meta` as it came, so a
 * call id an agent put there is readable. The answer is what the client said
 * its tool did, which is what the agent is told.
 */
export type RunClientTool = (
  tool: BoundTool,
  input: Record<string, unknown>,
  meta: Record<string, unknown> | undefined,
) => Promise<ClientCallAnswer>;

/**
 * Asked before this server runs a tool, and whether it may.
 *
 * A backend that is in the path of every call asks its own question and has no
 * use for this. An ACP agent calls this server over HTTP with its client out of
 * the path, so the server itself is the only place a person can be asked before
 * the tool runs - the backend supplies the question, and a `false` answer is the
 * call refused, with the model told so in the tool's own result. It is handed
 * what `RunClientTool` is, the request's `_meta` among them, so the call an
 * agent named there is the one the question is put on.
 */
export type MayRunTool = (
  tool: BoundTool,
  input: Record<string, unknown>,
  meta: Record<string, unknown> | undefined,
) => Promise<boolean> | boolean;

/**
 * One line a served MCP server writes to its own log.
 *
 * The message is what a client reads in that server's output channel, and the
 * level says which subscriptions it reaches. A request's headers never go into
 * one: the authorization header is the token that reaches the upstream.
 */
export interface McpTrafficLine {
  level: LogLevel;
  message: string;
}

/** Where a served server's log is written as its traffic passes. */
export type McpTraffic = (line: McpTrafficLine) => void;

/** Tell the log a line, never letting a log that throws fail the traffic. */
const told = (traffic: McpTraffic | undefined, line: McpTrafficLine): void => {
  try {
    traffic?.(line);
  }
  catch {
    // A record is worth less than the request it describes.
  }
};

/** One session's endpoint, as a backend is handed it. */
export interface ToolsEndpoint {
  /** Where the server is, absolute, on the host's own listener. */
  readonly url: string;
  /** The bearer token every call on it must present. */
  readonly token: string;
  /**
   * Serve these tools from now on, in place of the ones it was opened with.
   *
   * A client's tools come and go with the client, so the list a session offers
   * is not fixed the way the host's own are. Replaces rather than merges,
   * because a tool taken away has to be able to go.
   */
  setTools(tools: BoundTool[]): void;
  /** Take it back, so the path stops answering. */
  close(): void;
}

/**
 * A pass-through to one upstream MCP server, for a backend that can only be
 * handed a URL and headers when its session opens.
 *
 * The agent is given this URL and this endpoint's own token. The upstream's
 * token stays here and is read on every request, so a renewed one applies on
 * the next request with no reconnect.
 */
export interface ProxyEndpoint {
  /** Where the agent reaches the upstream, on the host's own listener. */
  readonly url: string;
  /** The bearer token the agent presents here; never the upstream's. */
  readonly token: string;
  /** Take it back: in-flight requests end, and the path answers 404. */
  close(): void;
}

/**
 * An upstream refusing the token it was sent, with what its `WWW-Authenticate`
 * challenge named: the scope it wants, and where its RFC 9728 metadata is.
 */
export interface UpstreamRefusal {
  status: 401 | 403;
  scope?: string;
  metadataUrl?: string;
}

/** What one proxy endpoint is opened with. Fixed at open: a request can change none of it. */
export interface ProxyUpstream {
  /** The upstream server's URL, from the session's own configuration. */
  url: string;
  /**
   * What the server is called, as its configuration names it.
   *
   * A failure of the pass-through names it, or the host of its URL when this is
   * absent.
   */
  name?: string;
  /** Headers its configuration names, sent on every request. */
  headers?: Record<string, string>;
  /**
   * How long one request that carries a body may wait for the answer, and
   * between two events of a stream, in milliseconds.
   *
   * Unset is the host's own `clientToolTimeoutMs`; zero is no bound. A `GET`
   * asks for the server's stream, which is silent between events by design, so
   * it has no bound past its headers.
   */
  timeoutMs?: number;
  /**
   * The most one event-stream answer may run in total, in milliseconds.
   *
   * Unset is the host's own `mcpStreamMaxMs`; zero is no maximum.
   */
  streamMaxMs?: number;
  /** The token to send now, in place of a configured Authorization while it answers one. */
  tokenNow?: () => string | undefined;
  /** Told when the upstream refuses the token it was sent. */
  refused?: (refusal: UpstreamRefusal) => void;
  /**
   * Hold a `tools/call` the upstream answered 401, where its request names a
   * call this backend knows by `params._meta.callId`.
   *
   * The answer is the token to send the request again with, or nothing to pass
   * the 401 on as it came. Nothing is held without a call id on the request, and
   * the id is the only thing read: never the order or the arguments. `signal`
   * ends the wait when the endpoint closes.
   */
  hold?: (callId: string, refusal: UpstreamRefusal, signal: AbortSignal) => Promise<string | undefined>;
}

/** What a `ToolsServers` was built from. */
export interface ToolsServerOptions {
  /**
   * Where the host's listener is, read when an endpoint opens rather than
   * held: the host is built before the port is bound.
   *
   * Undefined is a host with nothing to serve on - a daemon over stdio, or one
   * still binding - and an endpoint that cannot be opened at all.
   */
  origin(): string | undefined;
  /** What this server is called in `initialize`. */
  name?: string;
  /** Its version, likewise. */
  version?: string;
  /**
   * How long a host tool may run before its call is failed, in milliseconds.
   *
   * The same bound a client's tool call has, from `clientToolTimeoutMs`, so a
   * tool that never settles ends the call either way. Unset is zero (no limit).
   */
  timeoutMs?: number;
  /**
   * The most one event-stream answer through a pass-through may run in total,
   * in milliseconds, from `mcpStreamMaxMs`.
   *
   * Zero is no maximum, which is the default. A pass-through's own `streamMaxMs`
   * wins over this.
   */
  streamMaxMs?: number;
  /** Where a call that ran out is said, once. */
  onProblem?: (message: string) => void;
}

/**
 * Every tools endpoint this host is serving.
 *
 * The `request` is what a listener mounts beside its own answers: it takes the
 * paths under {@link TOOLS_PREFIX} and answers `undefined` for anything else,
 * so a host that serves an API of its own is a host that tries one and then the
 * other.
 */
export interface ToolsServers {
  /**
   * Open an endpoint serving these tools, under a path and a token of its own.
   *
   * `runClient` is the backend's, for the tools in this list that it owns - a
   * backend with none to run passes nothing and a `tools/call` for one is
   * refused, which is what it was before. `toolsChanged` is how it wants to
   * hear that the list moved, and leaving it out is `list`. `mayRun` is asked
   * before a call is run at all, and answers whether it may.
   */
  open(
    tools: BoundTool[],
    runClient?: RunClientTool,
    toolsChanged?: ToolsChanged,
    mayRun?: MayRunTool,
    traffic?: McpTraffic,
  ): ToolsEndpoint | undefined;
  /**
   * Open a pass-through to one upstream MCP server, under a path and a token
   * of its own. Undefined where nothing can be served, as for `open`.
   *
   * `traffic` is told about each request and answer the pass-through carries,
   * for the server's own log. It is never told a request header.
   */
  openProxy(upstream: ProxyUpstream, traffic?: McpTraffic): ProxyEndpoint | undefined;
  /** Answer a request for one of the endpoints open here, or nothing for a path that is not one. */
  request(request: Request): Promise<Response | undefined>;
}

/*
 * The headers a request carries upstream, and the ones an answer carries back.
 *
 * Allow-lists, so the endpoint's own bearer, the daemon's cookies and host, and
 * hop-by-hop headers never cross. `WWW-Authenticate` does not come back: the
 * host's client signs in to the upstream, never the agent.
 */
const FORWARDED = ['accept', 'content-type', 'mcp-session-id', 'mcp-protocol-version', 'last-event-id'];
const RETURNED = ['content-type', 'mcp-session-id', 'mcp-protocol-version', 'cache-control'];

/** One open proxy endpoint. */
interface Proxied extends ProxyUpstream {
  token: string;
  inflight: Set<AbortController>;
  /** Where this server's log is written as its traffic passes, where a log was given. */
  traffic?: McpTraffic | undefined;
  /** How long one call may run before it is aborted, in milliseconds: zero is no limit. */
  timeoutMs: number;
  /** The most one event-stream answer may run in total, in milliseconds: zero is no maximum. */
  streamMaxMs: number;
}

/** One parameter of a `WWW-Authenticate` challenge: `scope` (RFC 6750 §3) or `resource_metadata` (RFC 9728 §5.1). */
const paramIn = (challenge: string | null, name: 'scope' | 'resource_metadata'): string | undefined =>
  new RegExp(`\\b${name}="([^"]*)"`, 'u').exec(challenge ?? '')?.[1];

/**
 * The call id a request names, when it is a `tools/call` that carries one.
 *
 * An ACP agent that pairs its MCP request with its own tool call puts the ACP
 * call's id in `params._meta.callId`; Codex does. Nothing else is read, so a
 * request without that field is one this proxy never holds.
 */
const callIdIn = (body: ArrayBuffer | undefined): string | undefined => {
  if (body === undefined || body.byteLength === 0) return undefined;
  let said: unknown;
  try {
    said = JSON.parse(new TextDecoder().decode(body));
  }
  catch {
    return undefined;
  }
  if (typeof said !== 'object' || said === null) return undefined;
  const message = said as { method?: unknown; params?: unknown };
  if (message.method !== 'tools/call') return undefined;
  if (typeof message.params !== 'object' || message.params === null) return undefined;
  const meta = (message.params as { _meta?: unknown })._meta;
  if (typeof meta !== 'object' || meta === null) return undefined;
  const callId = (meta as { callId?: unknown }).callId;
  return typeof callId === 'string' && callId !== '' ? callId : undefined;
};

/** The JSON-RPC method a request body names, where it names one. */
const methodIn = (body: ArrayBuffer | undefined): string | undefined => {
  if (body === undefined || body.byteLength === 0) return undefined;
  let said: unknown;
  try {
    said = JSON.parse(new TextDecoder().decode(body));
  }
  catch {
    return undefined;
  }
  if (typeof said !== 'object' || said === null || Array.isArray(said)) return undefined;
  const method = (said as { method?: unknown }).method;
  return typeof method === 'string' ? method : undefined;
};

/**
 * The id the request a body carries asks an answer for.
 *
 * `undefined` for a notification, a batch and a body this proxy cannot read:
 * none of them asks for an answer, so there is no id to put on an error either.
 */
const requestIdIn = (body: ArrayBuffer | undefined): unknown => {
  if (body === undefined || body.byteLength === 0) return undefined;
  let said: unknown;
  try {
    said = JSON.parse(new TextDecoder().decode(body));
  }
  catch {
    return undefined;
  }
  if (typeof said !== 'object' || said === null || Array.isArray(said)) return undefined;
  return (said as { id?: unknown }).id;
};

/**
 * What a failure of the pass-through calls the upstream.
 *
 * Its configured name, or the host of its URL when it has none. A URL this
 * cannot read is said as it is, because a failure may be the reason it was
 * never read.
 */
const upstreamLabel = (proxied: Proxied): string => {
  if (proxied.name !== undefined) return proxied.name;
  try {
    return new URL(proxied.url).host;
  }
  catch {
    return proxied.url;
  }
};

/**
 * Forward one request to the endpoint's upstream and stream its answer back.
 *
 * The upstream is the one the endpoint opened with, never one the request
 * names, and a redirect is refused rather than followed.
 *
 * A 401 to a `tools/call` that names a call may be held: the backend is told
 * which call, and answers the token to send the request again with. The body is
 * read once and sent again as it is, so the retry is the same request with the
 * new token and nothing else. A hold that answers nothing passes the 401 on as
 * it came.
 */
const forward = async (request: Request, proxied: Proxied): Promise<Response> => {
  const base = new Headers(proxied.headers);
  base.delete('authorization');
  const configured = Object.entries(proxied.headers ?? {}).find(([name]) => name.toLowerCase() === 'authorization')?.[1];
  for (const name of FORWARDED) {
    const value = request.headers.get(name);
    if (value !== null) base.set(name, value);
  }
  const body = request.method === 'GET' || request.method === 'HEAD' ? undefined : await request.arrayBuffer();
  /*
   * The server's own log: the request as the agent made it, and the answer the
   * upstream gave. The body may carry a tool's arguments, which is why this
   * traffic never reaches the host's log or its telemetry - and the headers are
   * left out entirely, because one of them is the token the upstream wants.
   */
  const bodyText = body === undefined || body.byteLength === 0 ? undefined : new TextDecoder().decode(body);
  told(proxied.traffic, {
    level: 'debug',
    message: `request ${methodIn(body) ?? request.method}${bodyText === undefined ? '' : ` ${bodyText}`}`,
  });
  const abort = new AbortController();
  proxied.inflight.add(abort);
  /*
   * The bound of a request that carries a body, and the cap of an event-stream
   * answer, run on a controller of their own.
   *
   * A call that runs out is answered with a JSON-RPC error, where an endpoint
   * that closes is only let go of. The two are told apart by which controller
   * aborted.
   */
  const expiry = new AbortController();
  let idleTimer: ReturnType<typeof setTimeout> | undefined;
  let capTimer: ReturnType<typeof setTimeout> | undefined;
  let capStarted = false;
  /** Which bound ran out, for the sentence the call is answered with. */
  let expired: 'idle' | 'cap' | undefined;
  const expire = (why: 'idle' | 'cap'): void => {
    expired = why;
    expiry.abort();
  };
  /*
   * Start, or restart, the bound of the answer under way.
   *
   * A request that carries a body is bound until the answer's last byte, and an
   * event stream starts the bound again at each event that passes through. A
   * `GET` asks for the server's stream, which is silent between events by
   * design, so it is unbound once its headers came.
   */
  const arm = (): void => {
    if (idleTimer !== undefined) clearTimeout(idleTimer);
    idleTimer = proxied.timeoutMs > 0 ? setTimeout(() => { expire('idle'); }, proxied.timeoutMs) : undefined;
  };
  /**
   * Start the cap of an event-stream answer, once, from its first byte.
   *
   * Only the answer to a request that carries a body is capped: a `GET` stream
   * is meant to last, and it keeps no bound past its headers (Softov,
   * 2026-12-02).
   */
  const startCap = (): void => {
    if (capStarted) return;
    capStarted = true;
    if (body !== undefined && proxied.streamMaxMs > 0) capTimer = setTimeout(() => { expire('cap'); }, proxied.streamMaxMs);
  };
  /** Let go of the bound while a person is asked for a token. */
  const pause = (): void => {
    if (idleTimer !== undefined) clearTimeout(idleTimer);
    idleTimer = undefined;
  };
  /*
   * Let go of the call, once: its answer ended, or it ended here.
   *
   * The `inflight` entry is owed exactly once, whether the answer ended
   * cleanly, errored or was cancelled.
   */
  const done = (): void => {
    pause();
    if (capTimer !== undefined) clearTimeout(capTimer);
    capTimer = undefined;
    proxied.inflight.delete(abort);
  };
  const failed = (message: string): Response => {
    done();
    told(proxied.traffic, { level: 'error', message });
    return json(502, failure(null, -32001, message));
  };
  /** The sentence a call that ran out is answered with. */
  const runOutMessage = (): string => expired === 'cap'
    ? `${upstreamLabel(proxied)} ran past its ${proxied.streamMaxMs} ms stream maximum`
    : `${upstreamLabel(proxied)} did not answer within ${proxied.timeoutMs} ms`;
  /**
   * The answer to a call that ran out: its own JSON-RPC error, where it asked
   * for one, and nothing where it was a notification.
   */
  const runOutAnswer = (): Response => {
    const id = requestIdIn(body);
    told(proxied.traffic, { level: 'error', message: runOutMessage() });
    return id === undefined
      ? new Response(null, { status: 202 })
      : json(200, failure(id, -32001, runOutMessage()));
  };
  const signal = AbortSignal.any([abort.signal, expiry.signal]);
  const send = async (token: string | undefined): Promise<Response> => {
    const headers = new Headers(base);
    if (token !== undefined) headers.set('authorization', `Bearer ${token}`);
    else if (configured !== undefined) headers.set('authorization', configured);
    /*
     * The bound a client's tool call has, so an upstream that does not answer
     * with headers is let go of rather than held until the endpoint closes.
     */
    arm();
    const answer = await fetch(proxied.url, {
      method: request.method,
      headers,
      ...(body === undefined ? {} : { body }),
      redirect: 'manual',
      signal,
    });
    // A `GET` is the stream itself, and it is silent between events by design.
    if (body === undefined) pause();
    return answer;
  };
  let answer: Response;
  try {
    answer = await send(proxied.tokenNow?.());
  }
  catch {
    return failed(`${upstreamLabel(proxied)} could not be reached`);
  }
  /*
   * One retry at most: a 401 held for a token is sent again once, and a second
   * 401 from that retry is passed on rather than held again.
   */
  let mayHold = true;
  /** Told when a hold took the bound off the answer, so it can be put back. */
  let paused = false;
  for (;;) {
    if (answer.status >= 300 && answer.status < 400) {
      done();
      await answer.body?.cancel();
      told(proxied.traffic, {
        level: 'error',
        message: `${upstreamLabel(proxied)} answered ${answer.status}, a redirect this proxy does not follow`,
      });
      return json(502, failure(null, -32001, `${upstreamLabel(proxied)} answered ${answer.status}, a redirect this proxy does not follow`));
    }
    if (answer.status !== 401 && answer.status !== 403) break;
    const challenge = answer.headers.get('www-authenticate');
    const scope = paramIn(challenge, 'scope');
    const metadataUrl = paramIn(challenge, 'resource_metadata');
    const refusal: UpstreamRefusal = {
      status: answer.status,
      ...(scope === undefined ? {} : { scope }),
      ...(metadataUrl === undefined ? {} : { metadataUrl }),
    };
    proxied.refused?.(refusal);
    const callId = mayHold && answer.status === 401 ? callIdIn(body) : undefined;
    if (callId === undefined || proxied.hold === undefined) break;
    mayHold = false;
    // The wait is on a person, not on the upstream, so the bound is not its end.
    pause();
    paused = true;
    const token = await proxied.hold(callId, refusal, abort.signal);
    if (token === undefined) break;
    // The refused answer is not read: the same request goes again with the new token.
    await answer.body?.cancel();
    try {
      answer = await send(token);
      paused = false;
    }
    catch {
      return failed(`${upstreamLabel(proxied)} could not be reached`);
    }
  }
  // The final answer, after any refusal a person answered by signing in: one
  // request has one answer, and a 4xx or 5xx is the server reporting an error.
  told(proxied.traffic, {
    level: answer.status >= 400 ? 'error' : 'trace',
    message: `answer ${answer.status}`,
  });
  const back = new Headers();
  for (const name of RETURNED) {
    const value = answer.headers.get(name);
    if (value !== null) back.set(name, value);
  }
  if (answer.body === null) {
    done();
    return new Response(null, { status: answer.status, headers: back });
  }
  // A hold left the final answer unbound; the answer it is passed on is bound again.
  if (paused && body !== undefined) arm();
  const events = (answer.headers.get('content-type') ?? '').toLowerCase().includes('text/event-stream');
  /*
   * Pass an event stream through, bounded: each chunk restarts the idle bound,
   * and the first starts the cap. A bound that runs out ends the stream with
   * one last event carrying the JSON-RPC error; an endpoint that closes only
   * errors it, because there is nobody left to answer.
   */
  const boundedStream = (source: ReadableStream<Uint8Array>): ReadableStream<Uint8Array> => {
    const reader = source.getReader();
    let gone = false;
    return new ReadableStream<Uint8Array>({
      async pull(controller) {
        let part: Awaited<ReturnType<typeof reader.read>>;
        try {
          part = await reader.read();
        }
        catch (problem) {
          done();
          if (gone) return;
          if (!abort.signal.aborted && expiry.signal.aborted) {
            // The headers are already the agent's, so the refusal is one last event.
            const id = requestIdIn(body);
            told(proxied.traffic, { level: 'error', message: runOutMessage() });
            if (id !== undefined) controller.enqueue(ENCODER.encode(`data: ${JSON.stringify(failure(id, -32001, runOutMessage()))}\n\n`));
            controller.close();
            return;
          }
          controller.error(problem);
          return;
        }
        if (gone) return;
        if (part.done) {
          done();
          controller.close();
          return;
        }
        // An event arrives as one chunk in an MCP stream, so the bound starts again here.
        // A `GET` stream is silent between events by design, and keeps no bound.
        if (body !== undefined) arm();
        startCap();
        controller.enqueue(part.value);
      },
      cancel() {
        gone = true;
        done();
        void reader.cancel();
      },
    });
  };
  /*
   * A JSON answer is read whole within the bound rather than streamed through:
   * a body cut off in the middle is a parse error the agent can do nothing
   * with, where the JSON-RPC error is the call's own answer.
   */
  if (!events && body !== undefined && proxied.timeoutMs > 0) {
    let whole: ArrayBuffer | undefined;
    try {
      whole = await answer.arrayBuffer();
    }
    catch {
      whole = undefined;
    }
    done();
    if (whole === undefined) {
      if (!abort.signal.aborted && expiry.signal.aborted) return runOutAnswer();
      const why = `${upstreamLabel(proxied)} stopped before it answered`;
      told(proxied.traffic, { level: 'error', message: why });
      return json(502, failure(null, -32001, why));
    }
    return new Response(whole.byteLength === 0 ? null : whole, { status: answer.status, headers: back });
  }
  if (events && body !== undefined && (proxied.timeoutMs > 0 || proxied.streamMaxMs > 0)) {
    return new Response(boundedStream(answer.body), { status: answer.status, headers: back });
  }
  const transform = new TransformStream<Uint8Array, Uint8Array>({ flush: done, cancel: done });
  // A source that errors aborts the writable side and never runs `flush`, so
  // the pipe's rejection is the other way the call ends.
  void answer.body.pipeTo(transform.writable).catch(done);
  return new Response(transform.readable, { status: answer.status, headers: back });
};

/** A JSON-RPC message as it arrives, which is checked before it is read. */
interface Message {
  jsonrpc?: unknown;
  id?: unknown;
  method?: unknown;
  params?: unknown;
}

/** One tool as `tools/list` answers it. */
const listed = (one: BoundTool): Record<string, unknown> => ({
  name: one.definition.name,
  ...(one.definition.description === undefined ? {} : { description: one.definition.description }),
  // MCP requires a schema and this host's is optional, because a client's tool
  // may not have one.
  inputSchema: one.definition.inputSchema ?? { type: 'object', properties: {} },
});

/** One result, in the shape a JSON-RPC answer takes. */
const result = (id: unknown, value: unknown): Record<string, unknown> => ({ jsonrpc: '2.0', id: id ?? null, result: value });

/** One failure, in the shape a JSON-RPC answer takes. */
const failure = (id: unknown, code: number, message: string): Record<string, unknown> => ({
  jsonrpc: '2.0',
  id: id ?? null,
  error: { code, message },
});

/** A JSON body, which is what every answer here is. */
const json = (status: number, value: unknown): Response =>
  new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });

/**
 * What one tools answer serves, and how it runs what it serves.
 *
 * The list itself and the three things a call may need: the runner a client's
 * tool goes to, how the list announces a change, and the question asked before
 * a tool runs where the caller is out of the path. `streams` is where the open
 * `GET` streams are kept, which a server that never notifies leaves out.
 */
export interface ToolsServing {
  /** The tools `tools/list` answers, and `tools/call` looks in. */
  tools: BoundTool[];
  /** How a client's tools in that list are run, where the caller has a runner. */
  runClient?: RunClientTool | undefined;
  /** How the list announces a change, and whether a `GET` opens a stream. */
  toolsChanged?: ToolsChanged | undefined;
  /** Asked before a call is run, for a backend that cannot be in the path. */
  mayRun?: MayRunTool | undefined;
  /** Where this server's own log is written as its requests and answers pass. */
  traffic?: McpTraffic | undefined;
  /** The `GET` streams open for this serving, where it holds any. */
  streams?: Set<ReadableStreamDefaultController<Uint8Array>> | undefined;
  /** How long a host tool may run, in milliseconds: unset is ten minutes, zero is no limit. */
  timeoutMs?: number | undefined;
  /** Where a call that ran out is said, once. */
  onProblem?: ((message: string) => void) | undefined;
}

/** What `initialize` answers as this server's name and version. */
export interface ToolsInfo {
  name: string;
  version: string;
}

/** One live session's endpoint: what it serves, who runs what, and who is listening. */
interface Serving extends ToolsServing {
  token: string;
  tools: BoundTool[];
  runClient: RunClientTool | undefined;
  toolsChanged: ToolsChanged;
  mayRun: MayRunTool | undefined;
  streams: Set<ReadableStreamDefaultController<Uint8Array>>;
}

/**
 * The server-to-client stream, held open.
 *
 * Nothing is written until the list moves: the transport calls this a stream
 * for whatever the server has to say, and the one thing this server has to say
 * is that the tools changed.
 */
const streamed = (serving: ToolsServing): Response => {
  let held: ReadableStreamDefaultController<Uint8Array> | undefined;
  const streams = serving.streams;
  const body = new ReadableStream<Uint8Array>({
    start: (controller) => { held = controller; streams?.add(controller); },
    cancel: () => { if (held !== undefined) streams?.delete(held); },
  });
  return new Response(body, {
    status: 200,
    headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' },
  });
};

/** Tell whoever is listening that this session's tools are not the ones it listed. */
const listChanged = (serving: Serving): void => {
  const said = ENCODER.encode(`data: ${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/tools/list_changed' })}\n\n`);
  for (const stream of serving.streams) stream.enqueue(said);
};

/** What a host tool's run is when the bound came first. */
const RAN_OUT = Symbol('ran out');

/**
 * A host tool's answer, or `RAN_OUT` when the bound came first.
 *
 * Zero or less is no bound, and the run is awaited as it is. A run that settles
 * after the bound is dropped: the call has been answered by then, and a second
 * answer to it would be one the model never asked for.
 */
const within = async (running: Promise<string> | string, ms: number): Promise<string | typeof RAN_OUT> => {
  if (ms <= 0) return running;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const out = new Promise<typeof RAN_OUT>((resolve) => { timer = setTimeout(() => { resolve(RAN_OUT); }, ms); });
  try {
    return await Promise.race([Promise.resolve(running), out]);
  }
  finally {
    clearTimeout(timer);
  }
};

/** What one message asked for, answered against these tools. */
const answered = async (
  serving: ToolsServing,
  said: Message,
  info: ToolsInfo,
  signal?: AbortSignal,
): Promise<Record<string, unknown>> => {
  const params = (said.params ?? {}) as { name?: unknown; arguments?: unknown; _meta?: unknown };
  if (said.method === 'initialize') {
    const tools = serving.toolsChanged === 'notify' ? { listChanged: true } : {};
    return result(said.id, { protocolVersion: PROTOCOL, capabilities: { tools }, serverInfo: info });
  }
  if (said.method === 'tools/list') return result(said.id, { tools: serving.tools.map(listed) });
  if (said.method !== 'tools/call') return failure(said.id, -32601, `This server answers initialize, tools/list and tools/call, not ${String(said.method)}`);
  const found = serving.tools.find((one) => one.definition.name === String(params.name));
  if (found === undefined) return failure(said.id, INVALID_PARAMS, `No tool named ${String(params.name)}`);
  const input = (params.arguments ?? {}) as Record<string, unknown>;
  /*
   * The backend's question, before either branch runs anything.
   *
   * A refusal is a failed call rather than a failed request, like a tool that
   * throws: the model is the one that made the call, so the sentence belongs in
   * the content it reads.
   */
  if (serving.mayRun !== undefined && !(await serving.mayRun(found, input, params._meta as Record<string, unknown> | undefined))) {
    return result(said.id, {
      content: [{ type: 'text', text: `${String(params.name)} was declined by a person` }],
      isError: true,
    });
  }
  /*
   * A tool that throws is a failed call and not a failed request: the model is
   * the one that has to be told, so the sentence goes in the content with
   * `isError` rather than in a JSON-RPC error the client would surface to
   * somebody who did not write the tool. A client's call goes the same way,
   * with the client's own `ok` as the error bit.
   */
  try {
    const run = found.run;
    if (run === undefined) {
      if (serving.runClient === undefined) {
        return failure(said.id, INVALID_PARAMS, `${String(params.name)} is a client's tool, which this server cannot run`);
      }
      const answer = await serving.runClient(found, input, params._meta as Record<string, unknown> | undefined);
      const content = toMcpContent(answer, String(said.id ?? ''));
      return result(said.id, answer.ok ? { content } : { content, isError: true });
    }
    /*
     * Raced against the bound a client's call has, so a host tool that never
     * settles fails the call the same way one a client runs does, rather than
     * holding the turn that made it. The caller's abort signal (an HTTP client
     * that timed out or disconnected) and the timeout both abort the call's
     * signal, so a waiting question is withdrawn at once.
     */
    const timeoutMs = serving.timeoutMs ?? DEFAULT_CLIENT_TOOL_TIMEOUT_MS;
    const timedOut = timeoutMs > 0 ? new AbortController() : undefined;
    const callSignal = timedOut === undefined
      ? signal
      : signal === undefined ? timedOut.signal : AbortSignal.any([signal, timedOut.signal]);
    const text = await within(run(input, callSignal === undefined ? undefined : { signal: callSignal }), timeoutMs);
    if (text === RAN_OUT) {
      timedOut?.abort();
      const why = `${String(params.name)} did not answer in ${Math.round(timeoutMs / 1000)} s`;
      serving.onProblem?.(`${why}, so its call was failed`);
      return result(said.id, { content: [{ type: 'text', text: why }], isError: true });
    }
    return result(said.id, { content: [{ type: 'text', text }] });
  }
  catch (error: unknown) {
    return result(said.id, {
      content: [{ type: 'text', text: error instanceof Error ? error.message : String(error) }],
      isError: true,
    });
  }
};

/**
 * Answer one request against these tools, once the caller is known.
 *
 * What a session's `/ahp-mcp/<uuid>` and the host's `/mcp` have in common:
 * the checks a request must pass - a `GET` is a stream or a refusal, a call is
 * a `POST` of one JSON-RPC message - and the answer to the three methods a
 * tools server serves. Who may ask is the caller's question, asked before this
 * and not here: the token of a session's path, the grant on `/mcp`.
 */
export const answerTools = async (request: Request, serving: ToolsServing, info: ToolsInfo): Promise<Response> => {
  if (request.method === 'GET') {
    return serving.toolsChanged === 'notify'
      ? streamed(serving)
      : json(405, failure(null, -32000, 'This tools server opens no stream; a call is a POST of one message'));
  }
  if (request.method !== 'POST') {
    return json(405, failure(null, -32000, `This tools server answers POST, not ${request.method}`));
  }
  let said: Message;
  try {
    said = await request.json() as Message;
  }
  catch {
    return json(400, failure(null, -32700, 'A call to this tools server is one JSON-RPC message'));
  }
  if (typeof said !== 'object' || said === null || Array.isArray(said)) {
    return json(400, failure(null, -32600, 'A call to this tools server is one JSON-RPC message, not a batch'));
  }
  // A notification is answered with the fact that it was heard, which is
  // `notifications/initialized` and nothing else this server expects.
  if (said.id === undefined) return new Response(null, { status: 202 });
  const method = typeof said.method === 'string' ? said.method : 'a request';
  told(serving.traffic, {
    level: 'debug',
    message: `request ${method}${said.params === undefined ? '' : ` ${JSON.stringify(said.params)}`}`,
  });
  const out = await answered(serving, said, info, request.signal);
  const outcome = out.result;
  const wentWrong = 'error' in out || (typeof outcome === 'object' && outcome !== null && (outcome as { isError?: unknown }).isError === true);
  told(serving.traffic, {
    level: wentWrong ? 'error' : 'trace',
    message: `answer ${method}${wentWrong ? ': failed' : ''}`,
  });
  return json(200, out);
};

/**
 * Whether a header carries the token it is checked against.
 *
 * Compared without stopping at the first difference, over buffers of one
 * length: a token is a secret, and a comparison that says how far it got is a
 * way of finding out the one that was right. The length still differs
 * observably, which is why a token is generated rather than chosen.
 */
const bearer = (header: string | null, token: string): boolean => {
  const given = Buffer.from(header ?? '', 'utf8');
  const said = Buffer.from(`Bearer ${token}`, 'utf8');
  return given.length === said.length && timingSafeEqual(given, said);
};

/**
 * The endpoints of one host, and the handler a listener mounts to serve them.
 *
 * Nothing here is started: the host asks for an endpoint per session and takes
 * it back when the session ends, and the listener is asked for the path either
 * way.
 */
export const toolServers = (options: ToolsServerOptions): ToolsServers => {
  /** What each path serves, by path. An entry is one live session's tools. */
  const serving = new Map<string, Serving>();
  /** Each open proxy endpoint, by path. */
  const proxies = new Map<string, Proxied>();
  const info = { name: options.name ?? 'ahpd', version: options.version ?? '0' };

  return {
    open: (tools, runClient, toolsChanged, mayRun, traffic) => {
      const origin = options.origin();
      if (origin === undefined) return undefined;
      const path = `${TOOLS_PREFIX}/${crypto.randomUUID()}`;
      const token = crypto.randomUUID();
      serving.set(path, {
        token,
        tools,
        runClient,
        toolsChanged: toolsChanged ?? 'list',
        mayRun,
        traffic,
        streams: new Set(),
        timeoutMs: options.timeoutMs,
        onProblem: options.onProblem,
      });
      return {
        url: `${origin.replace(/\/$/, '')}${path}`,
        token,
        setTools: (now) => {
          const live = serving.get(path);
          if (live === undefined) return;
          // Swapped before anybody is told, because the notification is what
          // sends them to `tools/list` and they have to find the new list there.
          live.tools = now;
          if (live.toolsChanged === 'notify') listChanged(live);
        },
        close: () => {
          const live = serving.get(path);
          // A stream outlives the request that opened it, so closing the path
          // is what ends it - an agent left listening to a session that is gone
          // would never hear anything again either way.
          if (live !== undefined) for (const stream of live.streams) stream.close();
          serving.delete(path);
        },
      };
    },
    openProxy: (upstream, traffic) => {
      const origin = options.origin();
      if (origin === undefined) return undefined;
      const path = `${TOOLS_PREFIX}/${crypto.randomUUID()}`;
      const token = crypto.randomUUID();
      proxies.set(path, {
        ...upstream,
        token,
        traffic,
        inflight: new Set(),
        // The server's own limits win over the host's, which are the defaults.
        timeoutMs: upstream.timeoutMs ?? options.timeoutMs ?? DEFAULT_CLIENT_TOOL_TIMEOUT_MS,
        streamMaxMs: upstream.streamMaxMs ?? options.streamMaxMs ?? 0,
      });
      return {
        url: `${origin.replace(/\/$/, '')}${path}`,
        token,
        close: () => {
          const live = proxies.get(path);
          if (live !== undefined) for (const one of live.inflight) one.abort();
          proxies.delete(path);
        },
      };
    },
    request: async (request) => {
      const path = new URL(request.url).pathname;
      const proxied = proxies.get(path);
      if (proxied !== undefined) {
        // The endpoint's own token, before anything goes upstream.
        if (!bearer(request.headers.get('authorization'), proxied.token)) {
          return json(401, failure(null, -32001, 'This MCP endpoint answers only its own session\'s token'));
        }
        return forward(request, proxied);
      }
      const found = serving.get(path);
      if (found === undefined) {
        // A path of ours nobody is serving: a session that has ended, or one
        // that never existed. Anything else is whoever answers it next.
        return path === TOOLS_PREFIX || path.startsWith(`${TOOLS_PREFIX}/`)
          ? json(404, failure(null, -32001, `No tools server at ${path}`))
          : undefined;
      }
      /*
       * The token before the method and before the body, so a caller with the
       * wrong one is told nothing about what it would have reached.
       */
      if (!bearer(request.headers.get('authorization'), found.token)) {
        return json(401, failure(null, -32001, 'This tools server answers only its own session\'s token'));
      }
      return answerTools(request, found, info);
    },
  };
};