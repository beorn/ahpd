/**
 * The MCP servers a pi session is handed, through `@cofold/mcp-client`.
 *
 * pi runs in the daemon's process and knows nothing of `Start.mcpServers`, so
 * each server is connected here, its tools become host tools pi is built with,
 * and its state is a customization row of the session. A server's token is held
 * here and read on each request, so a renewal applies with no reconnect.
 */

import { connectMcp, effectsOf, inputSchemaOf, McpRefusal, outputOf, toolNameOf } from '@cofold/mcp-client';
import type { McpConnection, McpServerConfig } from '@cofold/mcp-client';
import { bag, mcpServerCustomization, protectedResource, withMcpServerLogs } from '@ahpd/sdk';
import type { Bag, BoundTool, LogLevel, McpServer, McpTrafficLine } from '@ahpd/sdk';

/** What a server's row says of it, as the protocol's `McpServerState`. */
type Row = Bag;

/** One server as this session holds it. */
interface Held {
  name: string;
  id: string;
  config: McpServer;
  state: Row;
  /** Whether this server has already been connected or explicitly stopped. */
  tried: boolean;
  connection?: McpConnection | undefined;
  /** The connection being made, which a stop or a close abandons. */
  connecting?: symbol | undefined;
  /** The active connect attempt, awaited when a start arrives mid-connect. */
  inFlight?: Promise<void> | undefined;
  /** The targeted token a client lent, for an `http` server. */
  token?: string | undefined;
  /** The tools as listed, with the connection that serves them. */
  tools: BoundTool[];
}

export interface PiMcpOptions {
  /** The session's uri, which names the rows. */
  uri: string;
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
  tools(): BoundTool[];
  /** Monotonic version incremented whenever a server connects or disconnects. */
  version(): number;
  start(id: string): Promise<boolean>;
  stop(id: string): Promise<boolean>;
  /** A client's token for the server whose row has this id. */
  authenticated(id: string, token: string): Promise<boolean>;
  /** The token of the server whose row has this id ran out. */
  expired(id: string): Promise<boolean>;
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

/** One call's bound: the `http` entry's `timeoutMs`, where zero is none, or `CALL_MS`. */
const callBound = (server: McpServer): { timeoutMs?: number } => {
  const set = server.type === 'http' ? server.timeoutMs : undefined;
  if (set === 0) return {};
  return { timeoutMs: set ?? CALL_MS };
};

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** One host server in the shape the client takes, or the way it cannot. */
const configOf = (server: McpServer, cwd: string, tokenOf: () => string | undefined): McpServerConfig => {
  if (server.type === 'http') {
    return {
      type: 'http',
      url: server.url,
      ...(server.headers === undefined ? {} : { headers: server.headers }),
      // Read on each request, so a token that came or changed after the connect applies at once.
      headersFor: () => {
        const token = tokenOf();
        return token === undefined ? {} : { Authorization: `Bearer ${token}` };
      },
    };
  }
  return {
    type: 'stdio',
    command: server.command,
    ...(server.args === undefined ? {} : { args: server.args }),
    ...(server.env === undefined ? {} : { env: server.env }),
    cwd: server.cwd ?? cwd,
  };
};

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
    held.set(name, { name, id, config, state: { kind: 'starting' }, tried: false, tools: [] });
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
    const was = one.state.kind;
    one.state = state;
    if (state.kind === 'error') said(one, { level: 'error', message: `state error: ${String(bag(state.error).message ?? '')}` });
    else if (state.kind !== was) said(one, { level: 'info', message: `state ${state.kind}` });
    options.changed();
  };

  /** Draw a server as needing a sign-in, with its protected resource. */
  const signIn = async (one: Held, reason: 'required' | 'expired' | 'insufficientScope', refusal?: McpRefusal): Promise<void> => {
    if (one.config.type !== 'http') return;
    const url = one.config.url;
    const resource = resources.get(one.name)
      ?? await protectedResource(url, one.name, 15_000, refusal?.resourceMetadata).catch((): Bag => ({ resource: url, resource_name: one.name }));
    resources.set(one.name, resource);
    const scopes = refusal?.scope !== undefined
      ? refusal.scope.split(' ').filter((scope) => scope !== '')
      : Array.isArray(resource.scopes_supported) ? resource.scopes_supported.filter((scope: unknown): scope is string => typeof scope === 'string') : [];
    if (closed) return;
    set(one, { kind: 'authRequired', reason, resource, ...(scopes.length > 0 ? { requiredScopes: scopes } : {}) });
  };

  /** The refusal a request met: drawn at once, without waiting for the call that met it. */
  const refused = (refusal: McpRefusal): void => {
    const one = held.get(refusal.server);
    if (one === undefined || one.state.kind === 'stopped') return;
    void signIn(one, refusal.status === 403 && refusal.scope !== undefined ? 'insufficientScope' : 'required', refusal);
  };

  const toolsOf = (one: Held, connection: McpConnection): BoundTool[] => connection.tools().map((tool): BoundTool => {
    const name = toolNameOf(one.name, tool.name);
    return {
      definition: {
        name,
        ...(tool.title === undefined ? {} : { title: tool.title }),
        description: tool.description ?? tool.title ?? tool.name,
        inputSchema: inputSchemaOf(tool.inputSchema) as never,
      },
      effects: effectsOf(tool.annotations),
      run: async (input) => {
        const answer = await connection.call(tool.name, input, callBound(one.config));
        const text = outputOf(answer);
        if (answer.isError === true) {
          said(one, { level: 'warn', message: `${tool.name} answered an error` });
          throw new Error(text === '' ? `The "${one.name}" MCP server failed the call to ${tool.name}` : text);
        }
        return text;
      },
    };
  });

  const connectOne = (one: Held): Promise<void> => {
    const attempt = Symbol(one.name);
    one.connecting = attempt;
    set(one, { kind: 'starting' });
    let run: Promise<void> | undefined;
    run = (async (): Promise<void> => {
      try {
        const connection = await connect({
          name: one.name,
          server: configOf(one.config, options.cwd, () => one.token),
          clientInfo: { name: 'ahpd-agent-pi', version: '1' },
          timeoutMs: STARTUP_MS,
          baseEnv: options.baseEnv as NodeJS.ProcessEnv,
          ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
          warn: (line) => { said(one, { level: 'warn', message: line }); options.log?.(`@ahpd/agent-pi: ${line}`, 'warn'); },
          onRefusal: refused,
        });
        if (one.connecting !== attempt || closed) {
          await connection.close().catch(() => undefined);
          return;
        }
        one.connection = connection;
        one.tools = toolsOf(one, connection);
        one.connecting = undefined;
        generation += 1;
        set(one, { kind: 'ready' });
      }
      catch (error: unknown) {
        if (one.connecting !== attempt || closed) return;
        one.connecting = undefined;
        if (one.tools.length > 0) generation += 1;
        one.tools = [];
        if (error instanceof McpRefusal) {
          await signIn(one, error.status === 403 && error.scope !== undefined ? 'insufficientScope' : 'required', error);
          return;
        }
        options.log?.(`@ahpd/agent-pi: the "${one.name}" MCP server did not start: ${messageOf(error)}`, 'warn');
        set(one, { kind: 'error', error: { errorType: 'mcpServerFailed', message: messageOf(error) } });
      }
      finally {
        if (one.inFlight === run) one.inFlight = undefined;
      }
    })();
    one.inFlight = run;
    return run;
  };

  const disconnect = async (one: Held): Promise<void> => {
    one.connecting = undefined;
    one.inFlight = undefined;
    const connection = one.connection;
    const hadTools = one.tools.length > 0;
    one.connection = undefined;
    one.tools = [];
    if (connection !== undefined || hadTools) generation += 1;
    await connection?.close().catch(() => undefined);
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

    tools: () => [...held.values()].flatMap((one) => one.tools),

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
      if (one.connection !== undefined && one.connection.closed === undefined) {
        report(id, one, true);
        return true;
      }
      if (one.connection !== undefined) await disconnect(one);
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

    authenticated: async (id, token) => {
      const one = resolve(id);
      if (one === undefined || one.config.type !== 'http') return false;
      one.token = token;
      if (one.state.kind === 'stopped') return true;
      if (one.connection === undefined || one.connection.closed !== undefined) {
        if (one.connection !== undefined) await disconnect(one);
        await connectOne(one);
      }
      else if (one.state.kind === 'authRequired') set(one, { kind: 'ready' });
      if (id !== one.id && id.includes('#mcp=')) options.stateChanged?.(id, one.state);
      return true;
    },

    expired: async (id) => {
      const one = resolve(id);
      if (one === undefined || one.config.type !== 'http' || one.token === undefined) return false;
      one.token = undefined;
      await signIn(one, 'expired');
      if (id !== one.id && id.includes('#mcp=')) options.stateChanged?.(id, one.state);
      return true;
    },

    close: async () => {
      closed = true;
      await Promise.all([...held.values()].map((one) => disconnect(one)));
    },
  };
}
