/**
 * One MCP server's own log, as a channel.
 *
 * The channel is VS Code's template, `ahp-otlp://mcp-logs/<session>/<server>/{level}`,
 * with the session and the server name in base64url: a segment that survives a
 * client's URI normalization, which would otherwise decode a `%2F` into a `/`
 * and split a server name in two.
 *
 * A record can hold an MCP payload, tool arguments, a path and a server's
 * stderr, so it reaches only the connections subscribed to that server's
 * channel. It is never written to the host's own log, its OTLP channels or an
 * exporter.
 * https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/otlp/mcpServerLogsChannel.ts#L6-L50
 */

import { LOG_LEVELS } from '../log.js';
import type { LogLevel } from '../log.js';
import type { Bag } from '../types/common.js';
import type { HostContext } from './context.js';
import { exportLogs } from './telemetry.js';

/** The `_meta` key on an `McpServerCustomization` that names its server's log channel. */
export const MCP_SERVER_LOGS_META_KEY = 'vscode.agentHost/mcpServerLogs';

const PREFIX = 'ahp-otlp://mcp-logs/';
const MATCH = /^ahp-otlp:\/\/mcp-logs\/([A-Za-z0-9_-]+)\/([A-Za-z0-9_-]+)\/([^/?#]+)$/i;

/** A parsed channel: whose log it is, and the least severe record it carries. */
export interface McpServerLogChannel {
  readonly session: string;
  readonly server: string;
  readonly level: LogLevel;
}

/** One record written for a server, as the writer a host hands its backends. */
export type McpServerLogWrite = (session: string, server: string, level: LogLevel, record: string) => void;

/** What the host serves for an MCP server's log: its writer, and no second destination. */
export interface McpLogs {
  write: McpServerLogWrite;
}

/** A segment in base64url, as VS Code encodes one: no padding, so the `/` of a name never appears. */
const encoded = (value: string): string => Buffer.from(value, 'utf8').toString('base64url');

/** The text of a segment, or nothing when it is not the canonical base64url of one. */
const decoded = (segment: string): string | undefined => {
  const text = Buffer.from(segment, 'base64url').toString('utf8');
  return Buffer.from(text, 'utf8').toString('base64url') === segment ? text : undefined;
};

/** The template an MCP server's customization advertises under {@link MCP_SERVER_LOGS_META_KEY}. */
export const mcpServerLogsTemplate = (session: string, server: string): string =>
  `${PREFIX}${encoded(session)}/${encoded(server)}/{level}`;

/** The channel a client expands a template to, or nothing when it names no server's log. */
export const parseMcpServerLogsChannel = (channel: string): McpServerLogChannel | undefined => {
  const match = MATCH.exec(channel);
  if (match === null) return undefined;
  const session = decoded(match[1] as string);
  const server = decoded(match[2] as string);
  const said = (match[3] as string).toLowerCase();
  const level = LOG_LEVELS.find((one) => one === said);
  if (session === undefined || server === undefined || level === undefined) return undefined;
  return { session, server, level };
};

/**
 * The customization with its server's log channel in `_meta`.
 *
 * The backend's own `_meta` is kept: a server may carry other keys there, and
 * only this one is the host's to write.
 */
export const withMcpServerLogs = (customization: Bag, session: string, server: string): Bag => {
  const meta = typeof customization._meta === 'object' && customization._meta !== null ? customization._meta as Bag : {};
  return {
    ...customization,
    _meta: { ...meta, [MCP_SERVER_LOGS_META_KEY]: mcpServerLogsTemplate(session, server) },
  };
};

/** A host's MCP server logs, sent to the connections that subscribed to each server's channel. */
export const createMcpLogs = (ctx: Pick<HostContext, 'connections'>): McpLogs => {
  /** The resource every record is attributed to, as the host's own log attributes its lines. */
  const resource: Bag = {
    attributes: [
      { key: 'service.name', value: { stringValue: 'ahpd' } },
      { key: 'service.start_time', value: { stringValue: new Date().toISOString() } },
    ],
  };

  /**
   * Write one record for a server, and send it to nobody else.
   *
   * A subscription is a channel with the least severe record it wants, and a
   * record reaches every one whose band includes its severity - a WARN record
   * reaches a `debug` subscription and not an `error` one - as the host's own
   * log channel filters. Matched by the session and server a channel names,
   * so a subscriber to one server is never sent another's traffic.
   */
  const write: McpServerLogWrite = (session, server, level, record): void => {
    const reached = LOG_LEVELS.slice(0, LOG_LEVELS.indexOf(level) + 1);
    const payload = exportLogs(record, level, resource);
    for (const connection of ctx.connections) {
      for (const channel of connection.activeSubscriptions) {
        const parsed = parseMcpServerLogsChannel(channel);
        if (parsed === undefined || parsed.session !== session || parsed.server !== server) continue;
        if (!reached.includes(parsed.level)) continue;
        connection.peer.notify('otlp/exportLogs', { channel, payload });
      }
    }
  };

  return { write };
};
