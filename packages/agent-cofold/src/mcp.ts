/**
 * The MCP servers a cofold session is handed, through `@cofold/mcp-client`.
 *
 * cofold runs in the daemon's process and has no MCP client of its own that
 * reads `Start.mcpServers`, so the servers are one `createMcpClients` set here:
 * its capability joins a turn's capabilities, and each server's state is a
 * customization row of the session. A server's targeted token is held here and
 * read on each request through the client's header function, so a renewal
 * applies with no reconnect. The shape is agent-pi's (`agent-pi/src/mcp.ts`):
 * the same rows, the same sign-in and the same start and stop.
 */

import { createMcpClients } from '@cofold/mcp-client';
import type { McpClients, McpRefusal, McpServerConfig, McpServerState } from '@cofold/mcp-client';
import type { Capability } from '@cofold/agents';
import { mcpServerCustomization, protectedResource } from '@ahpd/sdk';
import type { Bag, LogLevel, McpServer, SecretRef } from '@ahpd/sdk';

/** Why a server waits for a sign-in, as the protocol's `authRequired` says it. */
type Reason = 'required' | 'expired' | 'insufficientScope';

export interface CofoldMcpOptions {
  servers: Record<string, McpServer>;
  /** What a `stdio` server starts from in place of the daemon's whole environment. */
  baseEnv: Readonly<Record<string, string>>;
  /** Where a `stdio` server starts when it names no folder. */
  cwd: string;
  /** Called when a row changed; `force` re-emits even if unchanged. */
  changed(force?: boolean): void;
  /** Called when an alias id (such as a client plugin's child row) moves state. */
  stateChanged?(id: string, state: Bag): void;
  log?(line: string, level?: LogLevel): void;
  /** For a test: how the requests go. */
  fetch?: typeof fetch;
}

export interface CofoldMcp {
  /** Whether this session holds any server. */
  readonly any: boolean;
  /** Connect each server now, so its row says its state before the first turn. */
  open(): Promise<void>;
  /** The servers' tools for one turn, less the ones stopped. */
  capability(): Capability;
  /** The rows, one customization per server. */
  rows(): Bag[];
  start(id: string): Promise<boolean>;
  stop(id: string): Promise<boolean>;
  /** A client's token for the server whose row has this id. */
  authenticated(id: string, token: string): Promise<boolean>;
  /** The token of the server whose row has this id ran out. */
  expired(id: string): Promise<boolean>;
  close(): Promise<void>;
}

/** How long one tool call may wait when the server's entry sets no bound, cofold's own default. */
const CALL_SEC = 60;

/** The uri a server's row names, as each backend names its own servers. */
const uriOf = (name: string): string => `cofold-internal:/mcp/${encodeURIComponent(name)}`;

/** The Cofold client takes literal values and has no vault reader. */
const literalValues = (name: string, field: string, values: Record<string, string | SecretRef>): Record<string, string> =>
  Object.fromEntries(Object.entries(values).map(([key, value]) => {
    if (typeof value !== 'string') throw new Error(`MCP_SERVER_VALUE_NOT_A_STRING: ${name} ${field} ${key}`);
    return [key, value];
  }));

/** One host server in the shape the client takes. */
const configOf = (name: string, server: McpServer, cwd: string, tokenOf: () => string | undefined): McpServerConfig => {
  if (server.type === 'http') {
    // The entry's bound in whole seconds, where zero is none, as the client counts it.
    const bound = server.timeoutMs === undefined ? CALL_SEC : server.timeoutMs === 0 ? 0 : Math.ceil(server.timeoutMs / 1000);
    return {
      type: 'http',
      url: server.url,
      ...(server.headers === undefined ? {} : { headers: literalValues(name, 'header', server.headers) }),
      ...(bound === 0 ? {} : { toolTimeoutSec: bound }),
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
    ...(server.env === undefined ? {} : { env: literalValues(name, 'env', server.env) }),
    cwd: server.cwd ?? cwd,
  };
};

/** The server name in a customization id's `#mcp=<name>` fragment, if present. */
const serverNamed = (id: string): string | undefined => {
  const at = id.indexOf('#mcp=');
  if (at === -1) return undefined;
  try { return decodeURIComponent(id.slice(at + '#mcp='.length)); }
  catch { return undefined; }
};

export function createCofoldMcp(options: CofoldMcpOptions): CofoldMcp {
  const names = Object.keys(options.servers);
  const nameSet = new Set(names);
  const ids = new Map(names.map((name) => [mcpServerCustomization(uriOf(name), name, {}).id as string, name]));
  const idOfName = new Map(names.map((name) => [name, mcpServerCustomization(uriOf(name), name, {}).id as string]));
  const resolve = (idOrName: string): string | undefined => {
    const exact = ids.get(idOrName);
    if (exact !== undefined) return exact;
    if (nameSet.has(idOrName)) return idOrName;
    const named = serverNamed(idOrName);
    return named !== undefined && nameSet.has(named) ? named : undefined;
  };
  /** The targeted token a client lent each `http` server. */
  const tokens = new Map<string, string>();
  /** The servers a client stopped, whose tools leave the next turn. */
  const stopped = new Set<string>();
  /** The servers whose token ran out, drawn `expired` until a token arrives. */
  const lapsed = new Set<string>();
  /** The protected resource each `http` server named, found once. */
  const resources = new Map<string, Bag>();
  let closed = false;

  const clients: McpClients = createMcpClients({
    servers: Object.fromEntries(Object.entries(options.servers).map(([name, server]) => [name, configOf(name, server, options.cwd, () => tokens.get(name))])),
    clientInfo: { name: 'ahpd-agent-cofold', version: '1' },
    baseEnv: options.baseEnv as NodeJS.ProcessEnv,
    // The base is the whole environment a server reads `${VAR}` from too.
    env: options.baseEnv as NodeJS.ProcessEnv,
    ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
    warn: (line) => { options.log?.(`@ahpd/agent-cofold: ${line}`, 'warn'); },
    // A refusal is drawn at once, without waiting for the call that met it.
    onRefusal: (refusal: McpRefusal) => { void find(refusal.server, refusal.resourceMetadata); },
  });

  /** Find a server's protected resource, once, and draw the row again. */
  const find = async (name: string, metadataUrl?: string): Promise<void> => {
    const server = options.servers[name];
    if (server?.type !== 'http' || resources.has(name)) {
      if (!closed) options.changed();
      return;
    }
    const resource = await protectedResource(server.url, name, 15_000, metadataUrl)
      .catch((): Bag => ({ resource: server.url, resource_name: name }));
    resources.set(name, resource);
    if (!closed) options.changed();
  };

  /** A server waiting for a sign-in, with its resource and the scopes it asks for. */
  const signIn = (name: string, reason: Reason, scope?: string): Bag => {
    const server = options.servers[name];
    const resource = resources.get(name) ?? { resource: server?.type === 'http' ? server.url : name, resource_name: name };
    const scopes = scope !== undefined
      ? scope.split(' ').filter((one) => one !== '')
      : Array.isArray(resource.scopes_supported) ? resource.scopes_supported.filter((one: unknown): one is string => typeof one === 'string') : [];
    return { kind: 'authRequired', reason, resource, ...(scopes.length > 0 ? { requiredScopes: scopes } : {}) };
  };

  /** A row's state, out of what the client says of the server. */
  const stateOf = (name: string, said: McpServerState | undefined): Bag => {
    if (stopped.has(name)) return { kind: 'stopped' };
    if (lapsed.has(name)) return signIn(name, 'expired');
    switch (said?.state) {
      case 'connected': return { kind: 'ready' };
      case 'needs sign-in': {
        const challenge = said.challenge;
        return signIn(name, challenge?.status === 403 && challenge.scope !== undefined ? 'insufficientScope' : 'required', challenge?.scope);
      }
      case 'failed': return { kind: 'error', error: { errorType: 'mcpServerFailed', message: said.error ?? `The "${name}" MCP server did not start` } };
      case 'disabled': return { kind: 'stopped' };
      default: return { kind: 'starting' };
    }
  };

  /** Connect one server again, and draw what it came to. */
  const connect = async (name: string): Promise<void> => {
    const said = await clients.restart(name).catch(() => undefined);
    if (said?.state === 'needs sign-in') await find(name, said.challenge?.resourceMetadata);
    else if (!closed) options.changed();
  };

  return {
    any: names.length > 0,

    open: async () => {
      await Promise.all(names.map((name) => connect(name)));
    },

    capability: () => clients.capability({ without: [...stopped] }),

    rows: () => {
      const said = new Map(clients.status().map((one) => [one.name, one]));
      return names.map((name) => mcpServerCustomization(
        uriOf(name),
        name,
        stateOf(name, said.get(name)),
        { enablement: [{ kind: 'session', enabled: !stopped.has(name) }] },
      ));
    },

    start: async (id) => {
      const name = resolve(id);
      if (name === undefined) return false;
      stopped.delete(name);
      await connect(name);
      if (!closed) {
        options.changed(true);
        if (id !== idOfName.get(name) && id.includes('#mcp=')) {
          const said = clients.status().find((one) => one.name === name);
          options.stateChanged?.(id, stateOf(name, said));
        }
      }
      return true;
    },

    stop: async (id) => {
      const name = resolve(id);
      if (name === undefined) return false;
      stopped.add(name);
      options.changed();
      if (id !== idOfName.get(name) && id.includes('#mcp=')) options.stateChanged?.(id, { kind: 'stopped' });
      return true;
    },

    authenticated: async (id, token) => {
      const name = resolve(id);
      if (name === undefined || options.servers[name]?.type !== 'http') return false;
      tokens.set(name, token);
      lapsed.delete(name);
      if (stopped.has(name)) return true;
      // Connected again, so a server that refused forgets the refusal and lists its tools.
      await connect(name);
      if (!closed && id !== idOfName.get(name) && id.includes('#mcp=')) {
        const said = clients.status().find((one) => one.name === name);
        options.stateChanged?.(id, stateOf(name, said));
      }
      return true;
    },

    expired: async (id) => {
      const name = resolve(id);
      if (name === undefined || !tokens.delete(name)) return false;
      lapsed.add(name);
      await find(name);
      if (!closed && id !== idOfName.get(name) && id.includes('#mcp=')) {
        const said = clients.status().find((one) => one.name === name);
        options.stateChanged?.(id, stateOf(name, said));
      }
      return true;
    },

    close: async () => {
      closed = true;
      await clients.close();
    },
  };
}
