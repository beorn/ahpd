import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, expect, it, vi } from 'vitest';
import { mcpServerLogsTemplate } from '@ahpd/sdk';
import type { Bag, McpTrafficLine } from '@ahpd/sdk';

/*
 * A Claude session's MCP servers carry their log channel, and the log holds
 * what the CLI reports of them: a status change and an error. The CLI reports
 * no traffic, so the channel's first record says so.
 */

const sdk = vi.hoisted(() => ({ status: 'connected' as string, error: undefined as string | undefined }));

vi.mock('@anthropic-ai/claude-agent-sdk', async () => (await import('../../sdk/test/support/warmed.js')).warmed({
  createSdkMcpServer: (given: Record<string, unknown>) => ({ type: 'sdk', name: given.name, tools: given.tools }),
  query: () => {
    return {
      async *[Symbol.asyncIterator]() { await new Promise(() => {}); },
      interrupt: async () => {}, setPermissionMode: async () => {}, setModel: async () => {}, applyFlagSettings: async () => {},
      toggleMcpServer: async () => {}, reconnectMcpServer: async () => {}, setMcpServers: async () => {},
      initializationResult: async () => ({ models: [], agents: [], commands: [] }),
      mcpServerStatus: async () => [{
        name: 'desk',
        status: sdk.status,
        ...(sdk.error === undefined ? {} : { error: sdk.error }),
      }],
      reloadSkills: async () => ({ skills: [] }),
      reloadPlugins: async () => ({ plugins: [], commands: [], agents: [] }),
      supportedModels: async () => [], streamInput: async () => {}, close: () => {},
    };
  },
}));

const { createSession } = await import('../src/session.js');

beforeEach(() => { sdk.status = 'connected'; sdk.error = undefined; });

const opened = async () => {
  const lines: { server: string; line: McpTrafficLine }[] = [];
  let handshook = (): void => {};
  const shook = new Promise<void>((done) => { handshook = done; });
  const session = createSession({
    uri: `ahp-session:/${crypto.randomUUID()}`,
    chatUri: 'ahp-chat:/mcp-logs',
    cwd: mkdtempSync(join(tmpdir(), 'ahpd-mcp-logs-test-')),
    emit: () => {},
    mcpServers: { desk: { type: 'http', url: 'https://desk.example/mcp' } },
    mcpServerLog: (server: string, line: McpTrafficLine) => { lines.push({ server, line }); },
    onHandshake: () => { handshook(); },
  } as never);
  session.sendMessage('t1', 'hello');
  await shook;
  const desk = (): Bag | undefined => (session.customizations() as Bag[]).find((one) => one.name === 'desk');
  return { session, lines, desk };
};

it('advertises the channel on the server, and says first that its traffic is not logged', async () => {
  const { session, lines, desk } = await opened();
  expect((desk()?._meta as Bag)['vscode.agentHost/mcpServerLogs']).toBe(mcpServerLogsTemplate(session.uri, 'desk'));
  expect(lines).toEqual([{ server: 'desk', line: { level: 'info', message: expect.stringContaining('traffic is not logged') } }]);
  await session.close();
});

it('writes nothing on a read that changed no status', async () => {
  const { session, lines, desk } = await opened();
  expect(await session.setCustomizationEnabled(String(desk()?.id), true)).toBe(true);
  expect(lines).toHaveLength(1);
  await session.close();
});

it('writes two records for a server that fails after a pending read', async () => {
  sdk.status = 'pending';
  const { session, lines } = await opened();
  expect(lines).toHaveLength(1);
  sdk.status = 'failed';
  sdk.error = 'it did not start';
  await vi.waitFor(() => { expect(lines).toHaveLength(2); }, { timeout: 5_000 });
  expect(lines[1]).toEqual({ server: 'desk', line: { level: 'error', message: expect.stringContaining('it did not start') } });
  await session.close();
});
