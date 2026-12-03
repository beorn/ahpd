import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, expect, it, vi } from 'vitest';
import type { Bag } from '@ahpd/sdk';

/*
 * A subagent's chat read back after a restart, when the lead ran the agent
 * again or sent it a message while it ran.
 *
 * The CLI keeps one file per agent and writes both into it: a run again is a
 * user entry of its own, which reads back as the chat's next turn, as the live
 * chat draws it, and a message the agent took in mid-run is a `queued_command`
 * attachment, which reads back as a steer in the turn it came in, as the live
 * turn draws it. These lay the real files of both captures.
 */

const sdk = vi.hoisted(() => ({
  sessions: [] as Record<string, unknown>[],
  messages: [] as Record<string, unknown>[],
  /** How many times the SDK was asked for a session's workers. */
  listed: 0,
}));

vi.mock('@anthropic-ai/claude-agent-sdk', async () => (await import('../../sdk/test/support/warmed.js')).warmed({
  listSessions: async () => sdk.sessions,
  // One session by id, out of the same store: how a past session's own
  // directory is settled without listing every path to find it.
  getSessionInfo: async (id: string) => sdk.sessions.find((one) => one['sessionId'] === id),
  getSessionMessages: async () => sdk.messages,
  // The SDK's readers of a session's workers, over the files a case lays: the
  // agent ids in their files' order, and a worker's entries with
  // `toolUseResult` left out, as the SDK leaves it out.
  listSubagents: async () => {
    sdk.listed += 1;
    return readdirSync(subagentsDir()).filter((name) => name.endsWith('.jsonl'))
      .map((name) => name.slice('agent-'.length, -'.jsonl'.length)).sort();
  },
  getSubagentMessages: async (_session: string, agentId: string) =>
    readFileSync(join(subagentsDir(), `agent-${agentId}.jsonl`), 'utf8').split('\n').filter((one) => one !== '')
      .map((one) => {
        const { toolUseResult: _left, ...kept } = JSON.parse(one) as Record<string, unknown>;
        return kept;
      }),
  createSdkMcpServer: () => ({}),
  /*
   * A CLI that answers each message it is sent with one line of text and the
   * end of the turn, which is all a resumed session needs to go live.
   */
  query: ({ prompt }: { prompt: AsyncIterable<unknown> }) => ({
    async *[Symbol.asyncIterator]() {
      let n = 0;
      for await (const _message of prompt) {
        n += 1;
        yield {
          type: 'assistant', parent_tool_use_id: null,
          message: { id: `live-${n}`, model: 'claude-opus-5', content: [{ type: 'text', text: 'Still here.' }] },
        };
        yield { type: 'result', subtype: 'success', is_error: false, duration_ms: 1, stop_reason: 'end_turn' };
      }
    },
    interrupt: async () => {},
    setPermissionMode: async () => {},
    setModel: async () => {},
    applyFlagSettings: async () => {},
    toggleMcpServer: async () => {},
    reconnectMcpServer: async () => {},
    setMcpServers: async () => {},
    initializationResult: async () => ({}),
    mcpServerStatus: async () => [],
    reloadSkills: async () => ({ skills: [] }),
    reloadPlugins: async () => ({ plugins: [] }),
    supportedModels: async () => [],
    streamInput: async () => {},
    close: () => {},
  }),
}));

const { claude } = await import('../src/claude.js');

const DIR = '/home/user/project';
const SESSION = '22222222-3333-4444-8555-666666666666';
const line = (value: unknown): string => `${JSON.stringify(value)}\n`;
const frame = (kind: 'user' | 'assistant', uuid: string, message: unknown): Record<string, unknown> => ({
  type: kind, uuid, timestamp: '2020-01-01T00:00:00.000Z', message,
});

const CONFIG = mkdtempSync(join(tmpdir(), 'ahpd-resumed-'));
const before = process.env.CLAUDE_CONFIG_DIR;
process.env.CLAUDE_CONFIG_DIR = CONFIG;
afterAll(() => {
  if (before === undefined) delete process.env.CLAUDE_CONFIG_DIR;
  else process.env.CLAUDE_CONFIG_DIR = before;
});

const subagentsDir = (): string => join(CONFIG, 'projects', DIR.replace(/[^A-Za-z0-9]/g, '-'), SESSION, 'subagents');

/** A captured agent file, as the CLI wrote it. */
const capture = (name: string): string => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');

/**
 * A session whose one `Agent` call ran the worker the fixture `file` holds,
 * linked by its meta file.
 */
function laid(file: string, prompt: string): void {
  const project = join(CONFIG, 'projects', DIR.replace(/[^A-Za-z0-9]/g, '-'));
  mkdirSync(subagentsDir(), { recursive: true });
  for (const name of readdirSync(subagentsDir())) writeFileSync(join(subagentsDir(), name), '');
  sdk.messages = [
    frame('user', 'u1', { role: 'user', content: 'spawn one' }),
    frame('assistant', 'a1', {
      id: 'm1', model: 'claude-opus-5',
      content: [{ type: 'tool_use', id: 'toolu_agent', name: 'Agent', input: { subagent_type: 'general-purpose', description: 'Worker', prompt } }],
    }),
    frame('user', 'u2', { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_agent', content: 'launched' }] }),
    // The lead's message to the agent, by its id, and one to an agent it does not have.
    frame('assistant', 'a2', {
      id: 'm2', model: 'claude-opus-5',
      content: [{ type: 'tool_use', id: 'toolu_send', name: 'SendMessage', input: { to: 'w1', message: 'more' } }],
    }),
    frame('user', 'u3', { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_send', content: 'sent' }] }),
    frame('assistant', 'a3', {
      id: 'm3', model: 'claude-opus-5',
      content: [{ type: 'tool_use', id: 'toolu_other', name: 'SendMessage', input: { to: 'nobody', message: 'hello' } }],
    }),
    frame('user', 'u4', { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_other', content: 'sent' }] }),
  ];
  sdk.sessions = [{ sessionId: SESSION, lastModified: Date.now(), cwd: DIR, summary: 'Resumed' }];
  writeFileSync(join(project, `${SESSION}.jsonl`), sdk.messages.map(line).join(''));
  writeFileSync(join(subagentsDir(), 'agent-w1.meta.json'), JSON.stringify({ agentType: 'general-purpose', description: 'Worker', toolUseId: 'toolu_agent', spawnDepth: 1 }));
  writeFileSync(join(subagentsDir(), 'agent-w1.jsonl'), capture(file));
}

/** The text a restored turn's parts say, by kind. */
const said = (turn: Bag | undefined, kind: string): string => ((turn?.responseParts ?? []) as Bag[])
  .filter((part) => part.kind === kind).map((part) => String(part.content ?? '')).join('');

it('reads an agent run again as the next turn of its chat', async () => {
  laid('claude-subagent-resumed-transcript.jsonl', 'Reply with the word hi and nothing else.');
  const found = await claude({ paths: [DIR] }).subagents?.(SESSION);
  const worker = found?.find((one) => one.toolCallId === 'toolu_agent');
  const turns = (worker?.turns ?? []) as Bag[];
  expect(turns).toHaveLength(2);
  expect((turns[0]?.message as Bag).text).toBe('Reply with the word hi and nothing else.');
  expect(said(turns[0], 'markdown')).toContain('hi');
  // The CLI's own words around the message, as its file holds them.
  expect(String((turns[1]?.message as Bag).text)).toContain('Reply with the word bye and nothing else.');
  expect(said(turns[1], 'markdown')).toContain('bye');
});

it('reads a message the agent took in mid-run as a steer in its turn', async () => {
  laid('claude-subagent-queued-midrun-transcript.jsonl', 'Run these Bash commands one at a time.');
  const found = await claude({ paths: [DIR] }).subagents?.(SESSION);
  const turns = (found?.find((one) => one.toolCallId === 'toolu_agent')?.turns ?? []) as Bag[];
  expect(turns).toHaveLength(1);
  const parts = turns[0]?.responseParts as Bag[];
  const steer = parts.findIndex((part) => part.kind === 'systemNotification' && part.content === 'Also say the word extra when you reply.');
  expect(steer).toBeGreaterThan(0);
  // Where the agent took it in: after the calls it had made, before its answer.
  expect(parts.slice(0, steer).some((part) => part.kind === 'toolCall')).toBe(true);
  expect(said(turns[0], 'markdown')).toContain('done extra');
});

it('names the SendMessage calls that sent a worker a message, for its chat to be linked from them', async () => {
  laid('claude-subagent-resumed-transcript.jsonl', 'Reply with the word hi and nothing else.');
  const found = await claude({ paths: [DIR] }).subagents?.(SESSION);
  expect(found?.find((one) => one.toolCallId === 'toolu_agent')?.resumedBy).toEqual(['toolu_send']);
});
