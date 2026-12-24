/**
 * The MCP servers a pi session is handed.
 *
 * pi runs in the daemon's process and knows nothing of `Start.mcpServers`, so
 * each server is connected here, its tools become host tools pi is built with,
 * and its state is a customization row of the session. A server's token is held
 * here and read on each request, so a renewal applies with no reconnect.
 */

import { connectMcp, effectsOf, inputSchemaOf, outputOf, toolNameOf } from '@cofold/mcp-client';
import {
  bag, createMcpHttpClient, highteaTools, looksLikeCredentialHeader, managedTurnOf,
  mcpServerCustomization, protectedResource, reason, secretRef, withMcpServerLogs,
} from '@ahpd/sdk';
import type { Bag, HttpMcpServer, LogLevel, McpCallResult, McpServer, McpTool, McpTrafficLine, ToolEffects, UpstreamRefusal } from '@ahpd/sdk';

/** What a server's row says of it, as the protocol's `McpServerState`. */
type Row = Bag;

export interface ServerTool {
  tool: McpTool;
  effects?: ToolEffects;
  call(input: Record<string, unknown>, signal?: AbortSignal): Promise<McpCallResult>;
}

interface ServerConnection {
  tools: ServerTool[];
  close(): void | Promise<void>;
}

/** One server as this session holds it. */
interface Held {
  name: string;
  id: string;
  config: McpServer;
  state: Row;
  /** Whether this server has already been connected or explicitly stopped. */
  tried: boolean;
  connection?: ServerConnection | undefined;
  /** The connection being made, which a stop or a close abandons. */
  connecting?: symbol | undefined;
  /** The active connect attempt, awaited when a start arrives mid-connect. */
  inFlight?: Promise<void> | undefined;
  /** The targeted token a client lent, for an `http` server. */
  token?: string | undefined;
  bearers: Map<string, { token: string; deliveryId: string; expiresAt: number }>;
}

export interface PiMcpOptions {
  /** The session's uri, which names the rows. */
  uri: string;
  chat?: string;
  servers: Record<string, McpServer>;
  /** What a `stdio` server starts from in place of the daemon's whole environment. */
  baseEnv: Readonly<Record<string, string>>;
  /** Where a `stdio` server starts when it names no folder. */
  cwd: string;
  /** Called when a row or a tool list changed; `force` re-emits even if unchanged. */
  changed(force?: boolean): void;
  /** Called when an alias id (such as a client plugin's child row) moves state. */
  stateChanged?(id: string, state: Row): void;
  log?(line: string, level?: LogLevel): void;
  secret?(name: string): string | undefined | Promise<string | undefined>;
  runningTurn?(): string | undefined;
  finishedTurn?(id: string): boolean;
  /**
   * One record for a server's own log, the host's `Start.mcpServerLog`.
   * Absent on a host that keeps no server logs, and then the rows name no log.
   */
  serverLog?(server: string, line: McpTrafficLine): void;
  /** For a test: how a server is connected. */
  connect?: typeof connectMcp;
  fetch?: typeof fetch;
}

export interface PiMcp {
  /** Whether this session holds any server. */
  readonly any: boolean;
  /** Connect each server not yet tried, and wait for them. */
  open(): Promise<void>;
  /** The rows, one customization per server. */
  rows(): Bag[];
  /** The tools of the servers that are connected. */
  tools(): ServerTool[];
  /** Monotonic version incremented whenever a server connects or disconnects. */
  version(): number;
  start(id: string): Promise<boolean>;
  stop(id: string): Promise<boolean>;
  /** A client's token for the server whose row has this id. */
  authenticated(id: string, token: string, resource?: string): Promise<boolean>;
  /** The token of the server whose row has this id ran out. */
  expired(id: string): Promise<boolean>;
  dropTurnBearers(id: string): void;
  bearerCount(): number;
  close(): Promise<void>;
}

/**
 * How long a server may take to answer `initialize` and its first listing.
 *
 * pi's build waits for every server before its first turn, so a server that
 * never answers would hold the turn forever: it fails at this bound instead,
 * as cofold's own client and agent-claude's skill reader bound it.
 */
const STARTUP_MS = 10_000;

/** How long one tool call may wait when the server's entry sets no bound, cofold's own default. */
const CALL_MS = 60_000;

/**
 * The server name in a customization id's `#mcp=<name>` fragment, matching
 * both this backend's own rows (`pi-internal:/mcp/<name>#mcp=<name>`) and a
 * client plugin's child rows (`<plugin-uri>/.mcp.json#mcp=<name>`).
 */
const serverNamed = (id: string): string | undefined => {
  const at = id.indexOf('#mcp=');
  if (at === -1) return undefined;
  try { return decodeURIComponent(id.slice(at + '#mcp='.length)); }
  catch { return undefined; }
};

export function createPiMcp(options: PiMcpOptions): PiMcp {
  const connect = options.connect ?? connectMcp;
  const held = new Map<string, Held>();
  for (const [name, config] of Object.entries(options.servers)) {
    const id = mcpServerCustomization(`pi-internal:/mcp/${encodeURIComponent(name)}`, name, {}).id as string;
    const state = config.type === 'http' && config.requiresClientToken === true
      ? { kind: 'authRequired', reason: 'required', resource: { resource: config.url, resource_name: name } }
      : { kind: 'starting' };
    held.set(name, { name, id, config, state, tried: false, bearers: new Map() });
  }
  let closed = false;
  let generation = 0;
  /** The protected resource each `http` server named, found once. */
  const resources = new Map<string, Bag>();

  /** Write one record to a server's own log, never letting a log that throws fail the server. */
  const said = (one: Held, line: McpTrafficLine): void => {
    try { options.serverLog?.(one.name, line); }
    catch { /* a log is never a reason to fail */ }
  };

  const set = (one: Held, state: Row): void => {
    if (JSON.stringify(one.state) === JSON.stringify(state)) return;
    const was = one.state.kind;
    one.state = state;
    if (state.kind === 'error') said(one, { level: 'error', message: `state error: ${String(bag(state.error).message ?? '')}` });
    else if (state.kind !== was) said(one, { level: 'info', message: `state ${state.kind}` });
    options.changed();
  };

  /** Draw a server as needing a sign-in, with its protected resource. */
  const signIn = async (one: Held, why: 'required' | 'expired' | 'insufficientScope', refusal?: UpstreamRefusal): Promise<void> => {
    if (one.config.type !== 'http') return;
    const url = one.config.url;
    const declared: Bag = { resource: url, resource_name: one.name };
    const resource = highteaTools(one.config) ? declared : resources.get(one.name)
      ?? await protectedResource(url, one.name, 15_000, refusal?.metadataUrl).catch((error: unknown) => {
        options.log?.(`@ahpd/agent-pi: protected resource discovery for "${one.name}" failed (${reason(error)}); using declared URL`, 'warn');
        return declared;
      });
    resources.set(one.name, resource);
    const scopes = refusal?.scope !== undefined
      ? refusal.scope.split(' ').filter((scope) => scope !== '')
      : Array.isArray(resource.scopes_supported) ? resource.scopes_supported.filter((scope: unknown): scope is string => typeof scope === 'string') : [];
    if (closed || one.state.kind === 'stopped') return;
    set(one, { kind: 'authRequired', reason: why, resource, ...(scopes.length > 0 ? { requiredScopes: scopes } : {}) });
  };

  const connectHttp = async (one: Held, server: HttpMcpServer, refused: (refusal: UpstreamRefusal) => void): Promise<ServerConnection> => {
    const managed = highteaTools(server);
    const headers: Record<string, string> = {};
    const secrets: string[] = [];
    for (const [name, value] of Object.entries(server.headers ?? {})) {
      if (managed && name.toLowerCase() === 'authorization') continue;
      const reference = secretRef(value);
      if (reference === undefined) {
        if (typeof value !== 'string') throw new Error(`MCP_SERVER_VALUE_NOT_A_STRING: ${one.name} header ${name} is not a string`);
        headers[name] = value;
        if (looksLikeCredentialHeader(name) && value !== '') secrets.push(value);
      }
      else {
        const held = await options.secret?.(reference);
        if (!held) throw new Error(`MCP_SERVER_SECRET_UNREADABLE: ${one.name} header ${name} names ${reference}, which the vault does not hold`);
        headers[name] = held;
        secrets.push(held);
      }
    }
    const client = createMcpHttpClient({
      url: server.url,
      name: one.name,
      headers,
      secrets,
      ...(server.requiresClientToken === undefined ? {} : { requiresClientToken: server.requiresClientToken }),
      answerBudgetMs: server.timeoutMs ?? CALL_MS,
      ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
      tokenNow: () => {
        if (!managed) return one.token;
        const id = options.runningTurn?.();
        const held = id === undefined ? undefined : one.bearers.get(id);
        return held !== undefined && held.expiresAt > Date.now() ? held.token : undefined;
      },
      refused: (refusal) => {
        if (managed) {
          const id = options.runningTurn?.();
          if (id !== undefined) one.bearers.delete(id);
        }
        else one.token = undefined;
        refused(refusal);
      },
    });
    try {
      const tools = (await client.listTools(AbortSignal.timeout(STARTUP_MS))).map((tool): ServerTool => ({
        // Named for the server that serves it, as stdio's tools are: two servers
        // may both offer `echo`, and pi is handed one flat list of names.
        tool: { ...tool, name: toolNameOf(one.name, tool.name) },
        call: async (input, signal) => {
          try {
            const answer = await client.callTool(tool.name, input, signal);
            if (answer.isError === true) said(one, { level: 'warn', message: `${tool.name} answered an error` });
            return answer;
          }
          catch (error) {
            throw new Error(`The "${one.name}" MCP server could not run ${tool.name}: ${reason(error)}`, { cause: error });
          }
        },
      }));
      return { tools, close: client.close };
    }
    catch (error) { client.close(); throw error; }
  };

  const connectStdio = async (one: Held, server: Extract<McpServer, { type: 'stdio' }>): Promise<ServerConnection> => {
    const env: Record<string, string> = {};
    const secrets: string[] = [];
    for (const [key, value] of Object.entries(server.env ?? {})) {
      const reference = secretRef(value);
      const installed = reference === undefined ? value : await options.secret?.(reference);
      if (typeof installed !== 'string') throw new Error(`MCP_SERVER_SECRET_UNREADABLE: ${one.name} environment key ${key} cannot be resolved`);
      env[key] = installed;
      if (installed !== '' && (reference !== undefined || looksLikeCredentialHeader(key))) secrets.push(installed);
    }
    const redact = (line: string): string => secrets.reduce((clean, value) => clean.replaceAll(value, '[redacted]'), line);
    const connection = await connect({
      name: one.name,
      server: {
        type: 'stdio', command: server.command, env, cwd: server.cwd ?? options.cwd,
        ...(server.args === undefined ? {} : { args: server.args }),
      },
      clientInfo: { name: 'ahpd-agent-pi', version: '1' },
      timeoutMs: STARTUP_MS,
      baseEnv: options.baseEnv as NodeJS.ProcessEnv,
      warn: (line) => {
        const clean = redact(line);
        said(one, { level: 'warn', message: clean });
        options.log?.(`@ahpd/agent-pi: ${clean}`, 'warn');
      },
    });
    const tools = connection.tools().map((tool): ServerTool => ({
      tool: {
        ...tool,
        name: toolNameOf(one.name, tool.name),
        inputSchema: inputSchemaOf(tool.inputSchema) as Record<string, unknown>,
      },
      effects: effectsOf(tool.annotations),
      call: async (input) => {
        const answer = await connection.call(tool.name, input, { timeoutMs: CALL_MS });
        const text = outputOf(answer);
        if (answer.isError === true) said(one, { level: 'warn', message: `${tool.name} answered an error` });
        return { content: [{ type: 'text', text: redact(text) }], ...(answer.isError === true ? { isError: true } : {}) };
      },
    }));
    return { tools, close: () => connection.close() };
  };

  const connectOne = async (one: Held): Promise<void> => {
    const attempt = Symbol(one.name);
    one.connecting = attempt;
    if (one.state.kind !== 'authRequired') set(one, { kind: 'starting' });
    let refusal: UpstreamRefusal | undefined;
    const required = (said: UpstreamRefusal): Promise<void> =>
      signIn(one, said.status === 403 && said.scope !== undefined ? 'insufficientScope' : 'required', said);
    try {
      const connection = one.config.type === 'http' ? await connectHttp(one, one.config, (said) => {
        if (one.connecting === attempt) refusal = said;
        else if (one.connection !== undefined) void required(said);
      }) : await connectStdio(one, one.config);
      if (one.connecting !== attempt || closed) {
        await connection.close();
        return;
      }
      one.connection = connection;
      one.connecting = undefined;
      generation += 1;
      const waiting = one.config.type === 'http' && one.config.requiresClientToken === true && one.token === undefined;
      if (!waiting) set(one, { kind: 'ready' });
      else options.changed();
    }
    catch (error: unknown) {
      if (one.connecting !== attempt || closed) return;
      one.connecting = undefined;
      if (refusal !== undefined) {
        await required(refusal);
        return;
      }
      options.log?.(`@ahpd/agent-pi: the "${one.name}" MCP server did not start: ${reason(error)}`, 'warn');
      set(one, { kind: 'error', error: { errorType: 'mcpServerFailed', message: reason(error) } });
    }
  };

  const disconnect = async (one: Held): Promise<void> => {
    one.connecting = undefined;
    one.inFlight = undefined;
    const connection = one.connection;
    if (connection !== undefined) generation += 1;
    one.connection = undefined;
    try { await connection?.close(); }
    catch (error) { options.log?.(`@ahpd/agent-pi: closing "${one.name}" MCP server failed: ${reason(error)}`, 'warn'); }
  };

  const byId = (id: string): Held | undefined => [...held.values()].find((one) => one.id === id);

  /** Resolve a server by its customization id, `#mcp=<name>` fragment, or bare name. */
  const resolve = (idOrName: string): Held | undefined => {
    const exact = byId(idOrName);
    if (exact !== undefined) return exact;
    const direct = held.get(idOrName);
    if (direct !== undefined) return direct;
    const named = serverNamed(idOrName);
    return named === undefined ? undefined : held.get(named);
  };

  /** Emit the server's state again, and mirror it to a plugin child id when targeted by one. */
  const report = (id: string, one: Held, force: boolean): void => {
    options.changed(force);
    if (id !== one.id && id.includes('#mcp=')) options.stateChanged?.(id, one.state);
  };

  return {
    any: held.size > 0,

    open: async () => {
      const pending = [...held.values()].filter((one) => !one.tried);
      for (const one of pending) one.tried = true;
      await Promise.all(pending.map((one) => connectOne(one)));
    },

    rows: () => [...held.values()].map((one) => {
      const row = mcpServerCustomization(
        `pi-internal:/mcp/${encodeURIComponent(one.name)}`,
        one.name,
        one.state,
        { enablement: [{ kind: 'session', enabled: one.state.kind !== 'stopped' }] },
      );
      // The channel a client subscribes to for what this server did, on a host that keeps one.
      return options.serverLog === undefined ? row : withMcpServerLogs(row, options.uri, one.name);
    }),

    tools: () => [...held.values()].flatMap((one) => one.connection?.tools ?? []),

    version: () => generation,

    start: async (id) => {
      const one = resolve(id);
      if (one === undefined) return false;
      one.tried = true;
      if (one.inFlight !== undefined) {
        await one.inFlight;
        report(id, one, true);
        return true;
      }
      if (one.connection !== undefined || one.connecting !== undefined) {
        report(id, one, true);
        return true;
      }
      await connectOne(one);
      report(id, one, true);
      return true;
    },

    stop: async (id) => {
      const one = resolve(id);
      if (one === undefined) return false;
      one.tried = true;
      await disconnect(one);
      set(one, { kind: 'stopped' });
      if (id !== one.id && id.includes('#mcp=')) options.stateChanged?.(id, one.state);
      return true;
    },

    authenticated: async (id, token, resource) => {
      const one = resolve(id);
      if (one === undefined || one.config.type !== 'http') {
        options.log?.(`authenticate for MCP server ${id}: this session holds no HTTP MCP server of that id`, 'warn');
        return false;
      }
      if (highteaTools(one.config)) {
        const scoped = options.chat === undefined ? undefined : managedTurnOf(token, options.chat);
        if (resource !== one.config.url || scoped === undefined || options.finishedTurn?.(scoped.turnId) === true) {
          options.log?.(`authenticate for ${one.name}: no credential for a current or upcoming delivery in this chat`, 'warn');
          return false;
        }
        const previous = one.bearers.get(scoped.turnId);
        if (previous !== undefined && previous.deliveryId !== scoped.deliveryId) {
          options.log?.(`authenticate for ${one.name}: the turn already has a different delivery`, 'warn');
          return false;
        }
        for (const [id, prior] of one.bearers) if (prior.expiresAt <= Date.now()) one.bearers.delete(id);
        one.bearers.set(scoped.turnId, { token, deliveryId: scoped.deliveryId, expiresAt: scoped.expiresAt });
        if (id !== one.id && id.includes('#mcp=')) options.stateChanged?.(id, one.state);
        return true;
      }
      one.token = token;
      if (one.state.kind === 'stopped') return true;
      if (one.connection === undefined && one.connecting === undefined) await connectOne(one);
      else if (one.state.kind === 'authRequired') set(one, { kind: 'ready' });
      if (id !== one.id && id.includes('#mcp=')) options.stateChanged?.(id, one.state);
      return true;
    },

    expired: async (id) => {
      const one = resolve(id);
      if (one === undefined || one.config.type !== 'http') return false;
      if (highteaTools(one.config)) {
        const turn = options.runningTurn?.();
        const token = turn === undefined ? undefined : one.bearers.get(turn);
        if (turn === undefined || token === undefined) return true;
        if (token.expiresAt > Date.now()) {
          options.log?.(`The running turn's bearer for ${one.name} stays until the turn ends or the bearer expires`, 'warn');
          return true;
        }
        one.bearers.delete(turn);
      }
      else {
        if (one.token === undefined) return false;
        one.token = undefined;
      }
      await signIn(one, 'expired');
      if (id !== one.id && id.includes('#mcp=')) options.stateChanged?.(id, one.state);
      return true;
    },

    dropTurnBearers: (id) => { for (const one of held.values()) one.bearers.delete(id); },
    bearerCount: () => [...held.values()].reduce((count, one) => count + one.bearers.size, 0),

    close: async () => {
      closed = true;
      await Promise.all([...held.values()].map((one) => {
        one.token = undefined;
        one.bearers.clear();
        return disconnect(one);
      }));
    },
  };
}
