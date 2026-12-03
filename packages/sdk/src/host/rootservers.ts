/**
 * The host's own MCP servers, as one session takes them.
 *
 * Two things stand between the host's `mcpServers` and a session. The record
 * of the session's agent may name the servers it is offered, and the host
 * narrows the map to them before any backend sees it. A header of an `http`
 * server and an `env` value of a `stdio` one may name a vault secret, which is
 * read here when the session opens, with the reader an agent record's `env` is
 * read with: the value reaches the server the session is handed and nothing
 * else.
 */

import { AGENT_SECRETS, RecordGaps, resolved } from '../channels/owners.js';
import { mayRead, secretRef } from '../access/vault.js';
import { reason } from '../utils/values.js';
import type { ConfiguredMcpServer, McpServer } from '../types/agent.js';
import type { SecretWork, Vault } from '../types/vault.js';

/** What a session's root servers are read with. */
export interface RootServersAsked {
  /** The host's own servers, as they are configured. */
  servers: Record<string, ConfiguredMcpServer> | undefined;
  /** The id of the session's agent, which a refusal names. */
  agent: string;
  /** The names the agent's record lists, or `undefined` for every one. */
  named: readonly string[] | undefined;
  /** Where a server's secret is read from. */
  vault: Vault | undefined;
  /** The session's work, which decides whose secrets a server may name. */
  work: SecretWork;
}

/** What one secret-bearing map of a server is, and what a refusal calls it. */
type SecretField = 'header' | 'env';

/**
 * One server's headers or `env`, with each secret they name read.
 *
 * Each name is held to the scope rule first, so a value that names another
 * person's secret is refused before the vault is asked. A refusal names the
 * server, the field, the name and the secret, and never a value.
 */
const readSecretMap = async (
  name: string,
  field: SecretField,
  map: Record<string, unknown>,
  vault: Vault | undefined,
  work: SecretWork,
): Promise<Record<string, string>> => {
  const said = (key: string, secret: string, why: string): Error =>
    new Error(`mcpServers.${name} ${field} ${key} names ${secret}: ${why}`);
  for (const [key, value] of Object.entries(map)) {
    const secret = secretRef(value);
    if (secret === undefined) continue;
    let may: boolean;
    try { may = mayRead(secret, work); }
    catch (error) { throw said(key, secret, reason(error)); }
    if (!may) throw said(key, secret, 'it is not a secret this session may read');
  }
  try {
    return await resolved(map, 'host', vault, AGENT_SECRETS) as Record<string, string>;
  }
  catch (error) {
    if (!(error instanceof RecordGaps)) throw error;
    const gap = error.gaps[0];
    const secret = gap?.ref.startsWith('secret:') === true ? gap.ref.slice('secret:'.length) : undefined;
    const key = Object.entries(map).find(([, value]) => secretRef(value) === secret)?.[0];
    if (secret === undefined || key === undefined) throw new Error(`mcpServers.${name}: ${error.message}`);
    throw said(key, secret, gap?.text ?? error.message);
  }
};

/**
 * The host's servers this session is offered, each secret they name read.
 *
 * Every one when the agent's record names none, only the ones it names when it
 * does, and none for an empty list. A name the host does not hold fails the
 * session, saying the agent and the server, because a session short of a
 * server its record asked for is a session that does other work than it says.
 */
export const rootServersFor = async (asked: RootServersAsked): Promise<Record<string, McpServer>> => {
  const servers = asked.servers ?? {};
  const names = asked.named ?? Object.keys(servers);
  const out: Record<string, McpServer> = {};
  for (const name of names) {
    const server = Object.hasOwn(servers, name) ? servers[name] : undefined;
    if (server === undefined) {
      throw new Error(`agent ${asked.agent} names the MCP server ${name}, and the host's mcpServers holds no ${name}`);
    }
    if (server.type === 'http') {
      out[name] = server.headers === undefined
        ? server as McpServer
        : { ...server, headers: await readSecretMap(name, 'header', server.headers, asked.vault, asked.work) };
      continue;
    }
    out[name] = server.env === undefined
      ? server as McpServer
      : { ...server, env: await readSecretMap(name, 'env', server.env, asked.vault, asked.work) };
  }
  return out;
};
