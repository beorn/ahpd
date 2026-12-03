import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import type { Bag, BoundTool } from '@ahpd/sdk';

/*
 * A host tool that words the question a person is asked before it runs.
 *
 * `display` on a `HostTool` is carried to the bound tool and read by Claude's
 * question: `confirmationTitle` is the call's `confirmationTitle`,
 * `confirmationMessage` its `invocationMessage`, and `hideConfirmationInput`
 * leaves the raw input off the card. A tool with no display keeps Claude's
 * words, as VS Code's Claude agent words a host tool's question from its
 * server tool display.
 * https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/claude/claudeCanUseTool.ts#L152-L163
 */

const sdk = vi.hoisted(() => ({
  frames: [] as Record<string, unknown>[],
  canUseTool: undefined as undefined | ((name: string, input: Record<string, unknown>, about?: Record<string, unknown>) => Promise<unknown>),
}));

vi.mock('@anthropic-ai/claude-agent-sdk', async () => (await import('../../sdk/test/support/warmed.js')).warmed({
  createSdkMcpServer: (given: Record<string, unknown>) => ({ type: 'sdk', name: given.name, tools: given.tools }),
  getSessionMessages: async () => sdk.frames,
  query: ({ prompt, options }: { prompt: AsyncIterable<unknown>; options: Record<string, unknown> }) => {
    let close = (): void => {};
    const closed = new Promise<void>((resolve) => { close = resolve; });
    return {
      async *[Symbol.asyncIterator]() {
        sdk.canUseTool = options.canUseTool as typeof sdk.canUseTool;
        await prompt[Symbol.asyncIterator]().next();
        for (const frame of sdk.frames) yield frame;
        await closed;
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
      close,
    };
  },
}));

const { createSession } = await import('../src/session.js');

/** The name the CLI calls a contributed tool by. */
const CALLED = 'mcp__host__post_message';

/** A host tool as the bind hands it to a backend. */
const offered = (over: Partial<BoundTool> = {}): BoundTool => ({
  definition: {
    name: 'post_message',
    description: 'Post the reply to the main chat',
    inputSchema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] },
  },
  run: async () => 'Posted to the main chat.',
  ...over,
});

const settle = async (times = 30): Promise<void> => {
  for (let i = 0; i < times; i++) await new Promise((r) => { setImmediate(r); });
};

/** A session holding `tools`, and what it said on the wire. */
async function sessionWith(tools: BoundTool[]): Promise<{
  canUseTool: NonNullable<typeof sdk.canUseTool>;
  sent: Bag[];
}> {
  sdk.frames = [];
  const sent: Bag[] = [];
  const session = createSession({
    uri: 'ahp-session:/words',
    chatUri: 'ahp-chat:/words',
    cwd: mkdtempSync(join(tmpdir(), 'ahpd-words-')),
    emit: (_channel, action) => { sent.push(action as Bag); },
    tools,
  });
  await settle();
  // A turn running, as the CLI asks about a call only inside one.
  session.sendMessage('t1', 'go');
  await settle();
  return { canUseTool: sdk.canUseTool!, sent };
}

it('asks about a host tool with a display in its own words', async () => {
  const { canUseTool, sent } = await sessionWith([offered({
    display: (input) => ({
      confirmationTitle: 'Move this folder?',
      confirmationMessage: `Move ${String(input.text)} to a worktree?`,
    }),
  })]);

  void canUseTool(CALLED, { text: 'proj' }, { toolUseID: 'toolu_words' });
  await settle();
  const ready = sent.find((one) => one.type === 'chat/toolCallReady') as Bag;
  expect(ready).toMatchObject({
    confirmationTitle: 'Move this folder?',
    invocationMessage: 'Move proj to a worktree?',
  });
  // Not hidden: the raw input is still on the card, as it always was.
  expect(ready).toHaveProperty('toolInput');
  // The question is a host tool's, titled by the call it is about.
  expect(sent.filter((one) => one.type === 'session/inputNeededSet')).toHaveLength(1);
});

it('leaves the raw input off when the tool hides it', async () => {
  const { canUseTool, sent } = await sessionWith([offered({
    display: () => ({
      confirmationTitle: 'Post this reply?',
      confirmationMessage: 'Post the reply to the main chat?',
      hideConfirmationInput: true,
    }),
  })]);

  void canUseTool(CALLED, { text: 'secret' }, { toolUseID: 'toolu_hidden' });
  await settle();
  const ready = sent.find((one) => one.type === 'chat/toolCallReady') as Bag;
  expect(ready).toMatchObject({
    confirmationTitle: 'Post this reply?',
    invocationMessage: 'Post the reply to the main chat?',
  });
  expect(ready).not.toHaveProperty('toolInput');
});

it('keeps Claude\'s words for a tool with no display', async () => {
  const { canUseTool, sent } = await sessionWith([offered()]);

  void canUseTool(CALLED, { text: 'hello' }, { toolUseID: 'toolu_plain' });
  await settle();
  const ready = sent.find((one) => one.type === 'chat/toolCallReady') as Bag;
  expect(ready?.confirmationTitle).toBe('Allow tool from host?');
});
