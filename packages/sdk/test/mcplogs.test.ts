import { expect, it } from 'vitest';
import {
  MCP_SERVER_LOGS_META_KEY, createMcpLogs, mcpServerLogsTemplate, parseMcpServerLogsChannel, withMcpServerLogs,
} from '../src/host/mcplogs.js';
import { call, directory, hello, host, watching, withRole } from './users-gate-helpers.js';
import type { Bag } from '../src/types/common.js';
import type { Connection } from '../src/types/host.js';

/*
 * An MCP server's log, as a channel of its own.
 *
 * Worth its own file because the channel is the one place a server's traffic
 * and its errors are written, and the one place they must not leak from: a
 * record can hold a tool's arguments, a path and a server's stderr, so only the
 * connections that subscribed to that server's channel are sent it.
 */

const segment = (value: string): string => Buffer.from(value, 'utf8').toString('base64url');

/** The channel a client gets by expanding a template with a level. */
const channelOf = (session: string, server: string, level: string): string =>
  mcpServerLogsTemplate(session, server).replace('{level}', level);

type Note = { method: string; params: { channel: string; payload: Bag } };

/** A connection watching these channels, and what it was told. */
function subscriber(...channels: string[]): { connection: Connection; notes: Note[] } {
  const notes: Note[] = [];
  const connection = {
    activeSubscriptions: new Set(channels),
    peer: {
      notify: (method: string, params: unknown) => { notes.push({ method, params: params as Note['params'] }); },
    },
  };
  return { connection: connection as unknown as Connection, notes };
}

const logsFor = (...subscribers: { connection: Connection }[]) =>
  createMcpLogs({ connections: new Set(subscribers.map((one) => one.connection)) });

it('builds VS Code\'s template, with the session and server in base64url', () => {
  const session = 'ahp-session:/a';
  const server = 'tools/one';
  // Base64url is not decoration: a server name may hold a `/`, and a client
  // that normalized the URI would split it into two segments.
  expect(mcpServerLogsTemplate(session, server))
    .toBe(`ahp-otlp://mcp-logs/${segment(session)}/${segment(server)}/{level}`);
  expect(parseMcpServerLogsChannel(channelOf(session, server, 'debug')))
    .toEqual({ session, server, level: 'debug' });
});

it('refuses a channel whose segments are not base64url or whose level is not one', () => {
  expect(parseMcpServerLogsChannel('ahp-otlp://mcp-logs/!!/c2VydmVy/info')).toBeUndefined();
  expect(parseMcpServerLogsChannel(`ahp-otlp://mcp-logs/${segment('a')}/${segment('b')}/loud`)).toBeUndefined();
  expect(parseMcpServerLogsChannel('ahp-otlp://logs/info')).toBeUndefined();
});

it('reaches the subscriber of one server and no subscriber of another', () => {
  const one = subscriber(channelOf('ahp-session:/a', 'one', 'trace'));
  const otherServer = subscriber(channelOf('ahp-session:/a', 'two', 'trace'));
  const otherSession = subscriber(channelOf('ahp-session:/b', 'one', 'trace'));
  logsFor(one, otherServer, otherSession).write('ahp-session:/a', 'one', 'debug', 'tools/call ran');

  expect(one.notes.map((note) => note.method)).toEqual(['otlp/exportLogs']);
  expect(one.notes[0]?.params.channel).toBe(channelOf('ahp-session:/a', 'one', 'trace'));
  expect(otherServer.notes).toEqual([]);
  expect(otherSession.notes).toEqual([]);
});

it('sends a record to the subscriptions whose level it reaches, and not the others', () => {
  const wide = subscriber(channelOf('ahp-session:/a', 'one', 'debug'));
  const narrow = subscriber(channelOf('ahp-session:/a', 'one', 'warn'));
  const wrote = logsFor(wide, narrow);

  wrote.write('ahp-session:/a', 'one', 'info', 'started');
  expect(wide.notes).toHaveLength(1);
  expect(narrow.notes).toEqual([]);

  wrote.write('ahp-session:/a', 'one', 'error', 'failed');
  expect(wide.notes).toHaveLength(2);
  expect(narrow.notes).toHaveLength(1);
});

it('writes no record to the host log', () => {
  const hostLog = subscriber('ahp-otlp://logs', 'ahp-otlp://logs/trace');
  const server = subscriber(channelOf('ahp-session:/a', 'one', 'trace'));
  logsFor(hostLog, server).write('ahp-session:/a', 'one', 'info', 'a record');

  expect(hostLog.notes).toEqual([]);
  expect(server.notes).toHaveLength(1);
});

it('sends the record as an ExportLogsServiceRequest', () => {
  const one = subscriber(channelOf('ahp-session:/a', 'one', 'trace'));
  logsFor(one).write('ahp-session:/a', 'one', 'warn', 'something odd');

  const record = ((one.notes[0]?.params.payload as Bag).resourceLogs as Bag[])[0]?.scopeLogs as Bag[];
  const line = ((record[0]?.logRecords as Bag[])[0]) ?? {};
  expect(line.severityText).toBe('WARN');
  expect(line.body).toEqual({ stringValue: 'something odd' });
});

it('advertises the template on the customization\'s _meta, keeping the keys already there', () => {
  const customization = withMcpServerLogs({ type: 'mcpServer', name: 'one', _meta: { other: true } }, 'ahp-session:/a', 'one');
  expect(customization._meta).toEqual({
    other: true,
    [MCP_SERVER_LOGS_META_KEY]: mcpServerLogsTemplate('ahp-session:/a', 'one'),
  });
});

it('accepts a subscription to a server\'s log as a stateless channel', async () => {
  const made = host();
  const client = made.accept(watching());
  await hello(client);
  await call(client, 'createSession', { channel: 'base:/a', provider: 'base' });

  // No snapshot: what a server wrote before the subscribe is gone, as the
  // protocol says of a telemetry channel.
  expect(await call(client, 'subscribe', { channel: channelOf('base:/a', 'one', 'trace') }))
    .toEqual({ result: {} });
});

it('requires both log-channel access and access to the session the log names', async () => {
  const made = host({
    users: directory({
      ana: ['session:read', 'session:write', 'file:watch'],
      bo: ['session:read', 'file:watch'],
      cy: ['session:read', 'session:write'],
      dee: ['file:watch'],
    }),
  });
  const ana = await withRole(made, 'ana');
  await call(ana.client, 'createSession', { channel: 'base:/mine', provider: 'base' });
  const channel = channelOf('base:/mine', 'one', 'trace');

  expect(await call(ana.client, 'subscribe', { channel })).toEqual({ result: {} });

  const bo = await withRole(made, 'bo');
  expect(await call(bo.client, 'subscribe', { channel }))
    .toMatchObject({ code: -32009, message: expect.stringContaining('@gate/session-others') });

  const cy = await withRole(made, 'cy');
  expect(await call(cy.client, 'createSession', { channel: 'base:/cy', provider: 'base' })).toHaveProperty('result');
  expect(await call(cy.client, 'subscribe', { channel: channelOf('base:/cy', 'one', 'trace') }))
    .toMatchObject({ code: -32009, message: expect.stringContaining('file:watch') });

  const dee = await withRole(made, 'dee');
  expect(await call(dee.client, 'subscribe', { channel }))
    .toMatchObject({ code: -32009, message: expect.stringContaining('session:state') });
});
