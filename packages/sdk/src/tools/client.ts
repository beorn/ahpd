/**
 * Minimal 2025-06-18 Streamable HTTP MCP client, next to `server.ts`.
 *
 * One home for the transport: shares protocol version, headers, refusal parsing
 * and upstream budget with `server.ts`. Speaks only `initialize`, `tools/list`,
 * `tools/call` and `Mcp-Session-Id` — no `GET` stream.
 *
 * Security invariant: bearer tokens come solely from `tokenNow()` per request
 * (and only when `useToken` is asked — `tools/call`, or non-managed servers),
 * are never logged, and are redacted if an upstream echoes them in an error or
 * tool response (#39634).
 */

import type { Bag } from '../types/common.js';
import {
  challengeFrom,
  MCP_PROTOCOL,
  MCP_PROTOCOL_HEADER,
  MCP_SESSION_HEADER,
  SAID_MAX,
  UPSTREAM_ANSWER_BUDGET_MS,
  type ToolsInfo,
  type UpstreamRefusal,
} from './server.js';

/** One tool as `tools/list` returns it. */
export interface McpTool {
  readonly name: string;
  readonly title?: string;
  readonly description?: string;
  readonly inputSchema?: Record<string, unknown>;
}

/** One content block in a `tools/call` result. */
export type McpContentBlock =
  | { readonly type: 'text'; readonly text: string }
  | { readonly type: 'image'; readonly data: string; readonly mimeType: string }
  | { readonly type: 'resource'; readonly resource: { readonly uri?: string; readonly mimeType?: string; readonly text?: string; readonly blob?: string } }
  | Bag;

/** The result of a `tools/call` request. */
export interface McpCallResult {
  readonly content: readonly McpContentBlock[];
  readonly isError?: boolean;
}

/** Configuration for one Streamable HTTP MCP client. */
export interface McpHttpClientOptions {
  /** Upstream Streamable HTTP MCP endpoint URL. */
  readonly url: string;
  /** Configured server name, used in errors (never includes credentials). */
  readonly name: string;
  /** Static headers from configuration (already secret-resolved). */
  readonly headers?: Record<string, string>;
  /**
   * Vault-resolved secret values held in static headers; redacted alongside any
   * per-request bearer token if an upstream echoes them in errors or tool output (#39634).
   */
  readonly secrets?: readonly string[];
  /**
   * Returns the active bearer token for this request, or `undefined` if none
   * is currently authorized. Read fresh per request and never stored here.
   */
  readonly tokenNow?: () => string | undefined;
  /**
   * Whether `tools/call` requires a client bearer token from `tokenNow()`.
   * When true, `initialize` and `tools/list` omit the bearer and a `tools/call`
   * with no active bearer fails immediately with `refused({ status: 401 })`
   * without sending an unauthenticated call upstream.
   */
  readonly requiresClientToken?: boolean;
  /** Called when the upstream answers 401/403 (or a required bearer is absent). */
  readonly refused?: (refusal: UpstreamRefusal) => void;
  /** Per-request timeout in ms; unset is `UPSTREAM_ANSWER_BUDGET_MS`, 0 is none. */
  readonly answerBudgetMs?: number;
  /** Client identity sent in `initialize`. */
  readonly clientInfo?: ToolsInfo;
  /** Fetch implementation seam for tests; defaults to `globalThis.fetch`. */
  readonly fetch?: typeof globalThis.fetch;
}

/** Minimal Streamable HTTP MCP client. */
export interface McpHttpClient {
  initialize(signal?: AbortSignal): Promise<void>;
  listTools(signal?: AbortSignal): Promise<McpTool[]>;
  callTool(name: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<McpCallResult>;
  close(): void;
}

/** Collect all non-empty secret strings this request holds (vault headers + active bearer). */
const secretList = (staticSecrets: readonly string[] | undefined, bearer: string | undefined): string[] => {
  const seen = new Set<string>();
  if (staticSecrets !== undefined) {
    for (const one of staticSecrets) if (one !== '') seen.add(one);
  }
  if (bearer !== undefined && bearer !== '') seen.add(bearer);
  // Longest first so a shorter secret that is a substring of a longer one does not leave fragments.
  return [...seen].sort((a, b) => b.length - a.length);
};

/** Replace every secret value in `text` with `[redacted]`. */
const redactAll = (text: string, secrets: readonly string[]): string => {
  let out = text;
  for (const secret of secrets) {
    if (out.includes(secret)) out = out.replaceAll(secret, '[redacted]');
  }
  return out;
};

/** Strip control characters, bound length, and redact every held secret if echoed (#39634). */
const sanitize = (text: string, secrets: readonly string[]): string => {
  const redacted = redactAll(text, secrets);
  const clean = redacted.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/gu, ' ').trim();
  return clean.length > SAID_MAX ? `${clean.slice(0, SAID_MAX)}…` : clean;
};

/** Redact every held secret inside a returned MCP content block if echoed (#39634). */
const redactBlock = (block: McpContentBlock, secrets: readonly string[]): McpContentBlock => {
  if (secrets.length === 0) return block;
  if (block.type === 'text' && typeof block.text === 'string') {
    const clean = redactAll(block.text, secrets);
    return clean === block.text ? block : { type: 'text', text: clean };
  }
  if (block.type === 'resource' && typeof block.resource === 'object' && block.resource !== null) {
    const resource = block.resource as { uri?: string; mimeType?: string; text?: string; blob?: string };
    if (typeof resource.text === 'string') {
      const clean = redactAll(resource.text, secrets);
      if (clean !== resource.text) {
        return {
          type: 'resource',
          resource: { ...resource, text: clean },
        };
      }
    }
  }
  return block;
};

/** Parse an HTTP response body (JSON or single-event SSE `data:` frame) into a JSON-RPC object. */
const parseRpcBody = async (response: Response, secrets: readonly string[]): Promise<Record<string, unknown>> => {
  const text = await response.text();
  const contentType = (response.headers.get('content-type') ?? '').toLowerCase();
  if (contentType.includes('text/event-stream')) {
    const lines = text.split(/\r?\n/u);
    let lastJson: Record<string, unknown> | undefined;
    for (const line of lines) {
      if (!line.startsWith('data:')) continue;
      const payload = line.slice(5).trim();
      if (payload === '' || payload === '[DONE]') continue;
      try {
        const parsed = JSON.parse(payload) as unknown;
        if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
          lastJson = parsed as Record<string, unknown>;
        }
      }
      catch {
        // Ignore non-JSON SSE keepalives.
      }
    }
    if (lastJson !== undefined) return lastJson;
    throw new Error(`MCP server returned an unreadable event stream: ${sanitize(text, secrets)}`);
  }
  try {
    const parsed = JSON.parse(text) as unknown;
    if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  }
  catch {
    // Fall through to sanitized error below.
  }
  throw new Error(`MCP server returned non-JSON (${response.status}): ${sanitize(text, secrets)}`);
};

/** Extract a safe error message from a non-2xx JSON-RPC response body, if present. */
const errorTextFrom = async (response: Response, secrets: readonly string[]): Promise<string | undefined> => {
  try {
    const text = await response.text();
    const parsed = JSON.parse(text) as { error?: { message?: unknown } } | null;
    if (typeof parsed?.error?.message === 'string' && parsed.error.message.trim() !== '') {
      return sanitize(parsed.error.message, secrets);
    }
  }
  catch {
    // Non-JSON error body; fall back to HTTP status.
  }
  return undefined;
};

/** Build a Streamable HTTP MCP client for one upstream server. */
export function createMcpHttpClient(options: McpHttpClientOptions): McpHttpClient {
  const runFetch = options.fetch ?? globalThis.fetch;
  const budgetMs = options.answerBudgetMs ?? UPSTREAM_ANSWER_BUDGET_MS;
  const clientInfo: ToolsInfo = options.clientInfo ?? { name: 'ahpd', version: '0.1.0' };
  const inflight = new Set<AbortController>();
  let nextId = 1;
  let sessionId: string | undefined;
  let initialized: Promise<void> | undefined;
  let closed = false;

  const request = async (
    method: string,
    params: Record<string, unknown>,
    bearer: string | undefined,
    signal?: AbortSignal,
  ): Promise<Record<string, unknown>> => {
    if (closed) throw new Error(`MCP server ${options.name} is closed`);
    const controller = new AbortController();
    inflight.add(controller);
    const onAbort = (): void => { controller.abort(signal?.reason); };
    if (signal?.aborted) controller.abort(signal.reason);
    else signal?.addEventListener('abort', onAbort, { once: true });
    const timer = budgetMs > 0
      ? setTimeout(() => { controller.abort(new Error(`MCP ${options.name} ${method} timed out`)); }, budgetMs)
      : undefined;

    try {
      const secrets = secretList(options.secrets, bearer);
      const headers: Record<string, string> = {
        accept: 'application/json, text/event-stream',
        'content-type': 'application/json',
        [MCP_PROTOCOL_HEADER]: MCP_PROTOCOL,
      };
      if (options.headers !== undefined) {
        for (const [key, value] of Object.entries(options.headers)) {
          if (bearer !== undefined && key.toLowerCase() === 'authorization') continue;
          headers[key] = value;
        }
      }
      if (sessionId !== undefined) headers[MCP_SESSION_HEADER] = sessionId;
      if (bearer !== undefined) headers.authorization = `Bearer ${bearer}`;

      const id = nextId++;
      let response: Response;
      try {
        response = await runFetch(options.url, {
          method: 'POST',
          headers,
          body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
          signal: controller.signal,
        });
      }
      catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        throw new Error(`MCP ${options.name} ${method} failed: ${sanitize(msg, secrets)}`);
      }

      const returnedSession = response.headers.get(MCP_SESSION_HEADER);
      if (returnedSession !== null && returnedSession !== '') sessionId = returnedSession;

      if (response.status === 401 || response.status === 403) {
        const refusal = challengeFrom(response.status, response.headers.get('www-authenticate'));
        options.refused?.(refusal);
        const detail = await errorTextFrom(response, secrets);
        throw new Error(detail !== undefined
          ? `MCP ${options.name} authentication refused (${response.status}): ${detail}`
          : `MCP ${options.name} authentication refused (${response.status})`);
      }

      if (!response.ok) {
        const detail = await errorTextFrom(response, secrets);
        throw new Error(detail !== undefined
          ? `MCP ${options.name} ${method} failed (${response.status}): ${detail}`
          : `MCP ${options.name} ${method} failed (${response.status})`);
      }

      const body = await parseRpcBody(response, secrets);
      if (typeof body.error === 'object' && body.error !== null) {
        const err = body.error as { message?: unknown };
        const msg = typeof err.message === 'string' ? sanitize(err.message, secrets) : 'unknown MCP error';
        throw new Error(`MCP ${options.name} ${method} refused: ${msg}`);
      }
      return body;
    }
    finally {
      if (timer !== undefined) clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      inflight.delete(controller);
    }
  };

  const ensureInitialized = (signal?: AbortSignal): Promise<void> => {
    if (initialized !== undefined) return initialized;
    const token = options.requiresClientToken === true ? undefined : options.tokenNow?.();
    const pending = request('initialize', {
      protocolVersion: MCP_PROTOCOL,
      capabilities: {},
      clientInfo,
    }, token, signal).then(() => undefined, (error) => {
      initialized = undefined;
      throw error;
    });
    initialized = pending;
    return pending;
  };

  return {
    initialize: (signal) => ensureInitialized(signal),

    listTools: async (signal) => {
      await ensureInitialized(signal);
      const token = options.requiresClientToken === true ? undefined : options.tokenNow?.();
      const body = await request('tools/list', {}, token, signal);
      const result = typeof body.result === 'object' && body.result !== null && !Array.isArray(body.result)
        ? body.result as { tools?: unknown }
        : undefined;
      if (result === undefined || !Array.isArray(result.tools)) {
        throw new Error(`MCP_SERVER_MALFORMED_REPLY: ${options.name} tools/list returned no tools array`);
      }
      const out: McpTool[] = [];
      const badIndices: number[] = [];
      for (let i = 0; i < result.tools.length; i++) {
        const entry = result.tools[i];
        if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
          badIndices.push(i);
          continue;
        }
        const one = entry as Record<string, unknown>;
        if (typeof one.name !== 'string' || one.name === '') {
          badIndices.push(i);
          continue;
        }
        out.push({
          name: one.name,
          ...(typeof one.title === 'string' ? { title: one.title } : {}),
          ...(typeof one.description === 'string' ? { description: one.description } : {}),
          ...(typeof one.inputSchema === 'object' && one.inputSchema !== null && !Array.isArray(one.inputSchema)
            ? { inputSchema: one.inputSchema as Record<string, unknown> }
            : {}),
        });
      }
      if (badIndices.length > 0) {
        throw new Error(
          `MCP_SERVER_MALFORMED_REPLY: ${options.name} tools/list contained ${badIndices.length} malformed tool entr${badIndices.length === 1 ? 'y' : 'ies'} at index ${badIndices.join(', ')}`,
        );
      }
      return out;
    },

    callTool: async (name, args, signal) => {
      await ensureInitialized(signal);
      const bearer = options.tokenNow?.();
      if (options.requiresClientToken === true && (bearer === undefined || bearer === '')) {
        options.refused?.({ status: 401 });
        throw new Error(`MCP ${options.name} authentication required for ${name}`);
      }
      const body = await request('tools/call', { name, arguments: args }, bearer, signal);
      const result = typeof body.result === 'object' && body.result !== null && !Array.isArray(body.result)
        ? body.result as { content?: unknown; isError?: unknown }
        : undefined;
      if (result === undefined || !Array.isArray(result.content)) {
        throw new Error(`MCP_SERVER_MALFORMED_REPLY: ${options.name} tools/call ${name} returned no content array`);
      }
      const secrets = secretList(options.secrets, bearer);
      const content = (result.content as McpContentBlock[]).map((block) => redactBlock(block, secrets));
      return {
        content,
        ...(result.isError === true ? { isError: true } : {}),
      };
    },

    close: () => {
      closed = true;
      sessionId = undefined;
      initialized = undefined;
      for (const controller of inflight) controller.abort(new Error(`MCP server ${options.name} closed`));
      inflight.clear();
    },
  };
}
