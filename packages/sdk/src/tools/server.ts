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
import { isAbsolute } from 'node:path';
import { INVALID_PARAMS } from '../rpc.js';
import { coveringSelector, pathOfFileUri, resolveTarget, selectorText } from '../access/resourcerules.js';
import { actorFields } from '../access/actor.js';
import type { ActorRecord } from '../access/actor.js';
import { formatAccessLine } from '../access/auditline.js';
import { declaredToolPaths, valueAt } from '../host/toolpaths.js';
import { toMcpContent } from './mcpcontent.js';
import type { LogLevel } from '../log.js';
import type { BoundTool } from '../types/agent.js';
import type { ResourceRuleAnswer } from '../types/users.js';
import { DEFAULT_CLIENT_TOOL_TIMEOUT_MS, type ClientCallAnswer } from './clientcalls.js';

/** Where these endpoints are served, on the host's own listener. */
export const TOOLS_PREFIX = '/ahp-mcp';

/** The revision of the MCP Streamable HTTP transport this package speaks. */
export const MCP_PROTOCOL = '2025-06-18';

/** Streamable HTTP session and protocol headers shared by server and client. */
export const MCP_SESSION_HEADER = 'mcp-session-id';
export const MCP_PROTOCOL_HEADER = 'mcp-protocol-version';

/** The revision of the transport this server speaks. */
const PROTOCOL = MCP_PROTOCOL;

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
  /** The paths the host resolved from the tool's `resourceInputs`, when it declares any. */
  resources?: readonly string[],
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
  /** What this upstream is called, so a bound's refusal can name it (#39585). */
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
   * The fork's original spelling for the answer timeout, in milliseconds.
   * `timeoutMs` takes precedence when both are supplied.
   */
  answerBudgetMs?: number;
  /** Wait for a replacement credential for the named call, with endpoint cancellation. */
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
  /**
   * Where a decision about a rule-bounded caller's call is written down.
   *
   * One line per refusal and per allow of a call that named paths, on the same
   * observability path the host's own `access` lines take (#39713, ADR-0037).
   */
  onDecision?: (line: string) => void;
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
   * before a call is run at all, and answers whether it may. `caller` is who
   * the endpoint serves, and is what the access lines name and hold (#39713).
   */
  open(
    tools: BoundTool[],
    runClient?: RunClientTool,
    toolsChanged?: ToolsChanged,
    mayRun?: MayRunTool,
    caller?: () => ServingCaller | Promise<ServingCaller>,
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

const DECODER = new TextDecoder();

/** One open proxy endpoint. */
interface Proxied extends ProxyUpstream {
  token: string;
  inflight: Set<AbortController>;
  traffic?: McpTraffic | undefined;
  timeoutMs: number;
  streamMaxMs: number;
}

/** One parameter of a `WWW-Authenticate` challenge: `scope` (RFC 6750 §3) or `resource_metadata` (RFC 9728 §5.1). */
export const paramIn = (challenge: string | null, name: 'scope' | 'resource_metadata'): string | undefined =>
  new RegExp(`\\b${name}="([^"]*)"`, 'u').exec(challenge ?? '')?.[1];

/** Parse a 401/403 `WWW-Authenticate` header into an `UpstreamRefusal`. */
export const challengeFrom = (status: 401 | 403, challenge: string | null): UpstreamRefusal => {
  const scope = paramIn(challenge, 'scope');
  const metadataUrl = paramIn(challenge, 'resource_metadata');
  return {
    status,
    ...(scope === undefined ? {} : { scope }),
    ...(metadataUrl === undefined ? {} : { metadataUrl }),
  };
};

/** The call id a single tools/call request carries for its backend. */
const callIdIn = (body: ArrayBuffer | undefined): string | undefined => {
  if (body === undefined || body.byteLength === 0) return undefined;
  let request: { method?: unknown; params?: unknown } | null;
  try {
    request = JSON.parse(DECODER.decode(body));
  }
  catch {
    return undefined;
  }
  if (request?.method !== 'tools/call' || typeof request.params !== 'object' || request.params === null) return undefined;
  const meta = (request.params as { _meta?: unknown })._meta;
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
 * The sentence an upstream refusal said, when it said a JSON-RPC error.
 *
 * A server that refuses a bearer often answers with its own message, and that
 * message is the one a model can act on; a server that said nothing gets ours.
 *
 * It is another server's text, though, and it lands in an agent's context, so
 * it is bounded and stripped of control characters before it goes on
 * (#38864, @cto 2026-11-28).
 */
export const SAID_MAX = 500;

/**
 * The request a frame carries, named for a refusal: `tools/call hightea_thread_read`, or just its method.
 */
const requestLabel = (sent: ArrayBuffer | undefined, method: string): string => {
  if (sent === undefined) return method;
  try {
    const said = JSON.parse(DECODER.decode(sent)) as unknown;
    const one = (Array.isArray(said) ? said[0] : said) as { method?: unknown; params?: { name?: unknown } } | null;
    const called = typeof one?.method === 'string' ? one.method : method;
    const name = one?.params?.name;
    return typeof name === 'string' && name !== '' ? `${called} ${name}` : called;
  }
  catch {
    return method;
  }
};

/** A bound in seconds as a sentence carries it: `30`, `0.25`. */
const secondsOf = (ms: number): string => (ms % 1000 === 0 ? String(ms / 1000) : (ms / 1000).toFixed(2).replace(/0+$/u, '').replace(/\.$/u, ''));

const saidBy = (text: string): string | undefined => {
  try {
    const said = JSON.parse(text) as unknown;
    const one = (Array.isArray(said) ? said[0] : said) as { error?: { message?: unknown } } | null;
    const message = one?.error?.message;
    if (typeof message !== 'string') return undefined;
    const clean = message.replace(/[\u0000-\u001f\u007f-\u009f]/gu, ' ').replace(/\s+/gu, ' ').trim();
    if (clean === '') return undefined;
    return clean.length > SAID_MAX ? `${clean.slice(0, SAID_MAX - 1)}…` : clean;
  }
  catch {
    return undefined;
  }
};

/**
 * A refusal said as the JSON-RPC answer to every request in the frame.
 *
 * Nothing in a refused frame ran, so each request that carried an id gets the
 * same error, and a frame of notifications - which carry none - gets nothing
 * (`undefined`): there is nobody to tell.
 */
const refusedFrame = (sent: ArrayBuffer | undefined, message: string): unknown => {
  let said: unknown;
  try {
    said = sent === undefined ? undefined : JSON.parse(DECODER.decode(sent)) as unknown;
  }
  catch {
    return failure(null, -32001, message);
  }
  const one = (message_: unknown): Record<string, unknown> | undefined => {
    if (typeof message_ !== 'object' || message_ === null) return failure(null, -32001, message);
    const id = (message_ as { id?: unknown }).id;
    return id === undefined ? undefined : failure(id, -32001, message);
  };
  if (!Array.isArray(said)) return one(said);
  const answers = said.map(one).filter((answer): answer is Record<string, unknown> => answer !== undefined);
  return answers.length === 0 ? undefined : answers;
};

/** The configured name or host used in upstream failure messages. */
const upstreamLabel = (proxied: Proxied): string => {
  if (proxied.name !== undefined) return proxied.name;
  try { return new URL(proxied.url).host; }
  catch { return 'The upstream MCP server'; }
};

/**
 * Forward one request to the endpoint's upstream and stream its answer back.
 *
 * The upstream is the one the endpoint opened with, never one the request
 * names, and a redirect is refused rather than followed.
 */
const forward = async (request: Request, proxied: Proxied): Promise<Response> => {
  const headers = new Headers(proxied.headers);
  headers.delete('authorization');
  for (const name of FORWARDED) {
    const value = request.headers.get(name);
    if (value !== null) headers.set(name, value);
  }
  const abort = new AbortController();
  proxied.inflight.add(abort);
  let sent: ArrayBuffer | undefined;
  try {
    sent = request.method === 'GET' || request.method === 'HEAD' ? undefined : await request.arrayBuffer();
  }
  catch (error) {
    proxied.inflight.delete(abort);
    throw error;
  }
  // Trace only the served channel's request body. Headers carry credentials.
  if (proxied.traffic !== undefined) {
    const text = sent === undefined || sent.byteLength === 0 ? '' : ` ${DECODER.decode(sent)}`;
    told(proxied.traffic, { level: 'debug', message: `request ${methodIn(sent) ?? request.method}${text}` });
  }
  const budgetMs = proxied.timeoutMs;
  const budget = new AbortController();
  let expiry: ReturnType<typeof setTimeout> | undefined;
  let cap: ReturnType<typeof setTimeout> | undefined;
  let expired: 'idle' | 'cap' | undefined;
  const expire = (reason: 'idle' | 'cap'): void => {
    if (expired !== undefined) return;
    expired = reason;
    budget.abort();
  };
  /** Start the bound again: from now until the answer, or until its next event. */
  const arm = (): void => {
    if (expiry !== undefined) clearTimeout(expiry);
    expiry = budgetMs > 0 ? setTimeout(() => { expire('idle'); }, budgetMs) : undefined;
  };
  /** Let the bound go: the answer arrived whole, or the caller has gone. */
  const hold = (): void => {
    if (expiry !== undefined) clearTimeout(expiry);
    expiry = undefined;
  };
  const done = (): void => {
    hold();
    if (cap !== undefined) clearTimeout(cap);
    proxied.inflight.delete(abort);
  };
  /** The upstream's silence, in one sentence named for it (#39585). */
  const waited = (): string => {
    const name = upstreamLabel(proxied);
    if (expired === 'cap') return `${name} ran past its ${proxied.streamMaxMs} ms stream maximum`;
    return `${name} tools upstream did not answer in ${secondsOf(budgetMs)} s (server ${name}, request ${requestLabel(sent, request.method)})`;
  };
  /** What that silence is answered with: the call's own error, in the call's own place. */
  const silence = (): Response => {
    const message = waited();
    told(proxied.traffic, { level: 'error', message });
    const said = refusedFrame(sent, message);
    return said === undefined ? new Response(null, { status: 202 }) : json(200, said);
  };
  const failed = (message: string): Response => {
    told(proxied.traffic, { level: 'error', message });
    return json(502, failure(null, -32001, message));
  };
  arm();
  const signal = AbortSignal.any([abort.signal, budget.signal]);
  // The turn can end while the sender is still writing the body.
  let token = proxied.tokenNow?.();
  const configured = Object.entries(proxied.headers ?? {}).find(([name]) => name.toLowerCase() === 'authorization')?.[1];
  let answer: Response;
  let retried = false;
  for (;;) {
    if (token !== undefined) headers.set('authorization', `Bearer ${token}`);
    else if (configured !== undefined) headers.set('authorization', configured);
    try {
      answer = await fetch(proxied.url, {
        method: request.method,
        headers,
        ...(sent === undefined ? {} : { body: sent }),
        redirect: 'manual',
        signal,
      });
    }
    catch {
      done();
      if (sent !== undefined && !abort.signal.aborted && budget.signal.aborted) return silence();
      return failed(`${upstreamLabel(proxied)} could not be reached`);
    }
    if (sent === undefined) hold();
    if (answer.status >= 300 && answer.status < 400) {
      done();
      await answer.body?.cancel();
      return failed(`${upstreamLabel(proxied)} answered ${answer.status}, a redirect this proxy does not follow`);
    }
    if (answer.status !== 401 && answer.status !== 403) break;
    const challenge = challengeFrom(answer.status, answer.headers.get('www-authenticate'));
    // A sign-in may have arrived while this request was out. On a proxy that holds calls,
    // let the pending call take that sign-in below. The refusal belongs only to what we sent.
    if (proxied.hold === undefined || proxied.tokenNow?.() === token) proxied.refused?.(challenge);
    const callId = !retried && answer.status === 401 && proxied.hold !== undefined ? callIdIn(sent) : undefined;
    if (callId !== undefined && proxied.hold !== undefined) {
      // The backend owns the sign-in wait. Restart the network budget when it ends.
      hold();
      let next: string | undefined;
      try {
        next = await proxied.hold(callId, challenge, abort.signal);
      }
      catch (error) {
        answer.body?.cancel().catch(() => undefined);
        done();
        throw error;
      }
      arm();
      if (next !== undefined && !abort.signal.aborted) {
        await answer.body?.cancel();
        token = next;
        retried = true;
        continue;
      }
    }
    /*
     * A refusal is not an answer to a call (#38864, @cto 2026-11-28): the agent is told, in the tool's own
     * result, that the server needs a sign-in, and the person is the one offered it - through the ACP
     * `authRequired` the refusal above raises. Handed the bare status, an agent's MCP client has neither a
     * result nor a challenge to act on and holds the call open until its own timeout, which is the silence
     * this pass-through exists to avoid. So the status stops here and only the sentence goes on.
     */
    // Read under the same bound: a refusal whose own body stalls is still a refusal, and
    // the status alone is enough to say what happened.
    const said = await answer.text().catch(() => '');
    done();
    told(proxied.traffic, { level: 'error', message: `answer ${answer.status}` });
    const refusal = refusedFrame(sent, saidBy(said) ?? `This server needs a sign-in: the request was refused with ${String(answer.status)} before it ran`);
    return refusal === undefined ? new Response(null, { status: 202 }) : json(200, refusal);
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
  const events = (answer.headers.get('content-type') ?? '').toLowerCase().includes('text/event-stream');
  if (answer.body === null) {
    done();
    return new Response(null, { status: answer.status, headers: back });
  }
  /*
   * A whole answer is collected under the bound rather than streamed through:
   * a body cut off mid-JSON is a parse error a model cannot act on, where the
   * named refusal is the call's own answer (@cto 2026-11-30). An event stream
   * is not a whole answer - it arrives over time by design - so it is passed
   * through, with the bound restarted on each event, and the refusal written
   * into the stream where none comes.
   */
  if (sent !== undefined && budgetMs > 0 && !events) {
    let whole: ArrayBuffer | undefined;
    try {
      whole = await answer.arrayBuffer();
    }
    catch {
      whole = undefined;
    }
    done();
    if (whole === undefined) {
      if (!abort.signal.aborted && budget.signal.aborted) return silence();
      return failed(`${upstreamLabel(proxied)} stopped before it answered`);
    }
    return new Response(whole.byteLength === 0 ? null : whole, { status: answer.status, headers: back });
  }
  const reader = answer.body.getReader();
  let gone = false;
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const part = await reader.read();
        if (gone) return;
        if (part.done) {
          done();
          controller.close();
          return;
        }
        if (events && sent !== undefined) {
          arm();
          if (cap === undefined && proxied.streamMaxMs > 0) {
            cap = setTimeout(() => { expire('cap'); }, proxied.streamMaxMs);
          }
        }
        controller.enqueue(part.value);
      }
      catch (problem) {
        done();
        if (gone) return;
        if (!abort.signal.aborted && budget.signal.aborted) {
          const message = waited();
          told(proxied.traffic, { level: 'error', message });
          const said = refusedFrame(sent, message);
          if (said !== undefined) controller.enqueue(ENCODER.encode(`data: ${JSON.stringify(said)}\n\n`));
          controller.close();
          return;
        }
        controller.error(problem);
      }
    },
    cancel: () => { gone = true; done(); return reader.cancel(); },
  });
  return new Response(body, { status: answer.status, headers: back });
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
 * Who one tools endpoint serves, and what a file call of theirs reaches.
 *
 * The two are one answer because they are one question asked per call: a rule
 * bounds an actor, and a line that named the rule without the actor would be a
 * decision nobody can be asked about afterwards. `who` is the principal's id,
 * as `admission.ts` writes it on its own lines; `unknown` is a host that has a
 * users directory and cannot name whose call this is, and it is said rather
 * than dropped (#39713, ADR-0037).
 */
export interface ServingCaller {
  /** The principal the access lines name. */
  readonly who: string;
  /**
   * The same actor as a record, with what ahpd proved about the principal and
   * the Hightea member the caller asserted (#39713). The lines below write the
   * record's fields; `who` stays the one id every reader already matches on.
   */
  readonly actor?: ActorRecord;
  /** What a file call of theirs reaches, read afresh at each call. */
  readonly reach: ResourceRuleAnswer;
}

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
  /** Who the caller is and what their file rules reach, asked at each call, where the caller is bounded. */
  caller?: (() => ServingCaller | Promise<ServingCaller>) | undefined;
  /** How long a host tool may run, in milliseconds: unset is ten minutes, zero is no limit. */
  timeoutMs?: number | undefined;
  /** Where a call that ran out is said, once. */
  onProblem?: ((message: string) => void) | undefined;
  /** Where a rule decision is written down, where the caller records them. */
  onDecision?: ((line: string) => void) | undefined;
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
  caller: (() => ServingCaller | Promise<ServingCaller>) | undefined;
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

/*
 * How long a call may stand unanswered before the agent is told that it did.
 *
 * Long enough for a slow round trip to an upstream, short enough that a turn is
 * not spent waiting out a call that has wedged. Silence is the one failure a
 * model cannot read: it sees neither an answer nor a reason, so it retries, and
 * a retry behind a call that never settles buys a second turn of the same. The
 * sentence goes in the content beside an `isError`, where a throw's does, since
 * the model made the call (#39059).
 */
const ANSWER_BUDGET_MS = 60_000;

/*
 * How long a pass-through may wait for its upstream's answer (#39585).
 *
 * Separate from ANSWER_BUDGET_MS because it bounds a network wait, not a
 * tool's own work: the child's MCP client gives up at 300 s, and until then a
 * stopped upstream is silence - neither an answer nor a reason to stop
 * retrying. A server whose answers are slow by design says so with its own
 * `answerBudgetMs`.
 */
export const UPSTREAM_ANSWER_BUDGET_MS = 30_000;

/**
 * One tool's work, refused to this server's clock rather than to the work's own.
 *
 * A tool that never answers keeps whatever holds it wedged - that is the tool's
 * bug and not this server's to cure - but the caller is told, by name and to the
 * millisecond, which tool left it waiting.
 */
const withinBudget = async <T>(name: string, work: T | Promise<T>): Promise<T> => {
  let expiry: ReturnType<typeof setTimeout> | undefined;
  const silent = new Promise<never>((_, refuse) => {
    expiry = setTimeout(
      () => refuse(new Error(`${name} did not answer within ${ANSWER_BUDGET_MS / 1000} s`)),
      ANSWER_BUDGET_MS,
    );
  });
  try {
    return await Promise.race([Promise.resolve(work), silent]);
  } finally {
    if (expiry !== undefined) clearTimeout(expiry);
  }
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

/**
 * What a rule-bounded caller's tool call may reach (#39713 slice 2, ADR-0037).
 *
 * A tool names the input properties that hold a path, and the host resolves
 * each through the disk and holds it to the caller's file rules exactly as a
 * `file:get` request is held. Three answers are the tool's to give, and the
 * difference between two of them is the whole contract:
 *
 * - no `resourceInputs` at all is undeclared, and a bounded caller is refused
 *   rather than guessed at - reading a path out of an argument nobody declared
 *   is the string-prefix mistake the first slice removed;
 * - `resourceInputs: []` is the host's declaration that the tool touches no
 *   file, and the call is allowed with no resource named;
 * - a client's tool (`owner` set) cannot be declared by this host and is
 *   refused whatever it carries.
 *
 * A declared path is refused if it is missing, is not a string, is relative,
 * names a non-file scheme or resolves outside the caller's rules. An omitted
 * schema-optional path can be skipped when a schema-required path is also
 * declared and checked.
 */
const heldToRules = async (
  serving: ToolsServing,
  found: BoundTool,
  input: Record<string, unknown>,
): Promise<{ refused?: string; line?: string; allow?: string; resources: string[] }> => {
  const caller = await serving.caller?.();
  if (caller === undefined || caller.reach.kind === 'unbounded') return { resources: [] };
  // The actor on every line, so a decision is a question that can be asked
  // afterwards; an unreachable principal is written down as unknown rather
  // than left off the line it decided (#39713).
  const actor = caller.who;
  const ids = caller.actor === undefined ? { actor } : actorFields(caller.actor);
  const reach = caller.reach;
  const name = found.definition.name;
  if (reach.kind === 'broken') {
    return {
      refused: `${name} is refused: ${reach.problem}`,
      line: formatAccessLine('deny', { ...ids, tool: name, resource: '-', rule: '-', reason: 'broken-rule' }),
      resources: [],
    };
  }
  const rules = reach.selectors.map(selectorText).join(' ');
  /*
   * A client's tool is refused whatever it says: the host did not write it and
   * cannot declare what it touches, so there is nothing to hold to a rule. An
   * empty list is the opposite - the host's own declaration that the tool
   * touches no file - and is allowed as such, recorded with no resource.
   */
  if (found.owner !== undefined) {
    return {
      refused: `${name} is refused: it is a client's tool, and a bounded role reaches only the tools this host declares`,
      line: formatAccessLine('deny', { ...ids, tool: name, resource: '-', rule: rules, reason: 'client-tool' }),
      resources: [],
    };
  }
  const declared = declaredToolPaths(found);
  if (declared === undefined) {
    return {
      refused: `${name} is refused: cannot find the resource ${name} touches, so a bounded role is refused`,
      line: formatAccessLine('deny', { ...ids, tool: name, resource: '-', rule: rules, reason: 'no-declared-resource' }),
      resources: [],
    };
  }
  if (declared.length === 0) return { resources: [], allow: formatAccessLine('allow', { ...ids, tool: name, resource: '-', rule: rules }) };
  const schema = found.definition.inputSchema;
  const required = schema?.required ?? [];
  const hasRequiredPath = declared.some((key) => required.includes(key));
  const resources: string[] = [];
  for (const key of declared) {
    const said = Object.hasOwn(input, key) ? input[key] : valueAt(input, key);
    if (said === undefined && hasRequiredPath && !required.includes(key) && Object.hasOwn(schema?.properties ?? {}, key)) continue;
    if (typeof said !== 'string') {
      return {
        refused: `${name} is refused: ${key} names no file path, so a bounded role is refused`,
        line: formatAccessLine('deny', { ...ids, tool: name, resource: '-', rule: rules, reason: `no-target-in-${key}` }),
        resources: [],
      };
    }
    // A URI with a scheme that is not `file:` names something this host does
    // not read off its own disk, so it is refused by its scheme rather than
    // guessed at as a path that happens to begin with a colon. A Windows drive
    // letter is a path and not a scheme.
    const scheme = /^([A-Za-z][A-Za-z0-9+.-]*):/u.exec(said);
    if (scheme !== null && scheme[1] !== 'file' && !/^[A-Za-z]:[\\/]/u.test(said)) {
      return {
        refused: `${name} is refused: ${JSON.stringify(said)} is a ${scheme[1]} URI, not a file this host reads`,
        line: formatAccessLine('deny', { ...ids, tool: name, resource: said, rule: rules, reason: 'not-a-file-scheme' }),
        resources: [],
      };
    }
    const path = said.startsWith('file:') ? pathOfFileUri(said) : { ok: true as const, value: said };

    if (!path.ok) {
      return {
        refused: `${name} is refused: ${path.problem}`,
        line: formatAccessLine('deny', { ...ids, tool: name, resource: said, rule: rules, reason: 'not-a-path' }),
        resources: [],
      };
    }
    // A tool resolves a relative path against its own session workspace, and
    // this check would resolve it against the daemon's - two different files,
    // one allowed and one opened. A bounded role must name the absolute path.
    if (!isAbsolute(path.value)) {
      return {
        refused: `${name} is refused: ${key} is a relative path; a bounded role must name an absolute one`,
        line: formatAccessLine('deny', { ...ids, tool: name, resource: said, rule: rules, reason: 'relative-path' }),
        resources: [],
      };
    }
    const target = resolveTarget(path.value);
    if (!target.ok) {
      return {
        refused: `${name} is refused: ${target.problem}`,
        line: formatAccessLine('deny', { ...ids, tool: name, resource: said, rule: rules, reason: 'does-not-resolve' }),
        resources: [],
      };
    }
    if (coveringSelector(reach.selectors, target.value) === undefined) {
      return {
        refused: `${name} is refused here: ${target.value} is outside ${rules}`,
        line: formatAccessLine('deny', { ...ids, tool: name, resource: target.value, rule: rules, reason: 'outside-rule' }),
        resources: [],
      };
    }
    resources.push(target.value);
  }
  return { resources, allow: formatAccessLine('allow', { ...ids, tool: name, resource: resources.join(','), rule: rules }) };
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
   * The rules first, because they are the narrowest thing a caller holds.
   *
   * A bounded caller's call is refused here when the tool names no path or
   * names one outside its folders, and the refusal is a failed call rather
   * than a failed request, as the question below is.
   */
  const ruled = await heldToRules(serving, found, input);
  if (ruled.refused !== undefined) {
    if (ruled.line !== undefined) serving.onDecision?.(ruled.line);
    return result(said.id, { content: [{ type: 'text', text: ruled.refused }], isError: true });
  }
  /*
   * The backend's question, before either branch runs anything.
   *
   * A refusal is a failed call rather than a failed request, like a tool that
   * throws: the model is the one that made the call, so the sentence belongs in
   * the content it reads.
   */
  if (serving.mayRun !== undefined && !(await serving.mayRun(found, input, params._meta as Record<string, unknown> | undefined, ruled.resources))) {
    return result(said.id, {
      content: [{ type: 'text', text: `${String(params.name)} was declined by a person` }],
      isError: true,
    });
  }
  // Written only once the call will run: a person declining after the rules
  // allowed it is a different decision, recorded where it is made.
  if (ruled.allow !== undefined) serving.onDecision?.(ruled.allow);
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
      const answer = await withinBudget(
        String(params.name),
        serving.runClient(found, input, params._meta as Record<string, unknown> | undefined),
      );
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
    const timeoutMs = serving.timeoutMs ?? ANSWER_BUDGET_MS;
    const timedOut = timeoutMs > 0 ? new AbortController() : undefined;
    const callSignal = timedOut === undefined
      ? signal
      : signal === undefined ? timedOut.signal : AbortSignal.any([signal, timedOut.signal]);
    const text = await within(run(input, callSignal === undefined ? undefined : { signal: callSignal }), timeoutMs);
    if (text === RAN_OUT) {
      timedOut?.abort();
      const why = `${String(params.name)} did not answer within ${Math.round(timeoutMs / 1000)} s`;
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
    open: (tools, runClient, toolsChanged, mayRun, caller, traffic) => {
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
        caller,
        traffic,
        streams: new Set(),
        timeoutMs: options.timeoutMs,
        onProblem: options.onProblem,
        onDecision: options.onDecision,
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
        timeoutMs: upstream.timeoutMs ?? upstream.answerBudgetMs ?? options.timeoutMs ?? UPSTREAM_ANSWER_BUDGET_MS,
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
