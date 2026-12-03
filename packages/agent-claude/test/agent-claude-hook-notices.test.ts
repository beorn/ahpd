import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import type { Bag } from '@ahpd/sdk';

/*
 * What a person's hook did, drawn in the chat it ran in.
 *
 * The CLI reports a hook's events only when `includeHookEvents` is set: a
 * `hook_response` says a hook failed and carries the `systemMessage` a Stop
 * hook warned with, and an `informational` says a prompt was blocked or shows
 * that warning. The notices and their fields are VS Code's, taken from its
 * `agentSystemNotificationMeta.ts`; the words are Copilot's, as the brief at
 * `git://56177b1ec` states them.
 */

const sdk = vi.hoisted(() => {
  interface Feed { held: Record<string, unknown>[]; wake: (() => void) | undefined }
  const fresh = (): Feed => ({ held: [], wake: undefined });
  const state = {
    /** The feed the next query reads, and the one `push` writes to. */
    feed: fresh(),
    /** The options the last query was built with. */
    options: undefined as Record<string, unknown> | undefined,
    reset() { state.feed = fresh(); state.options = undefined; },
    push(...frames: Record<string, unknown>[]) {
      const feed = state.feed;
      feed.held.push(...frames);
      feed.wake?.();
      feed.wake = undefined;
    },
    /** One feed's next frame, once one is queued. */
    async next(feed: Feed): Promise<Record<string, unknown>> {
      while (feed.held.length === 0) await new Promise<void>((resolve) => { feed.wake = resolve; });
      return feed.held.shift() as Record<string, unknown>;
    },
  };
  return state;
});

vi.mock('@anthropic-ai/claude-agent-sdk', async () => (await import('../../sdk/test/support/warmed.js')).warmed({
  createSdkMcpServer: (given: Record<string, unknown>) => ({ type: 'sdk', name: given.name, tools: given.tools }),
  query: ({ prompt, options }: { prompt: unknown; options: Record<string, unknown> }) => {
    sdk.options = options;
    // The CLI reads every prompt it is handed, which is when a turn's prompt leaves the queue.
    if (typeof prompt === 'object' && prompt !== null && Symbol.asyncIterator in prompt) {
      void (async () => { for await (const _ of prompt as AsyncIterable<unknown>) { /* read */ } })();
    }
    const feed = sdk.feed;
    return {
      async *[Symbol.asyncIterator]() {
        for (;;) yield await sdk.next(feed);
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
    };
  },
}));

const { createSession } = await import('../src/session.js');

const settle = async (times = 40): Promise<void> => {
  for (let i = 0; i < times; i++) await new Promise((r) => { setImmediate(r); });
};

/** Replay frames through a real session and collect what it emitted. */
async function replay(frames: Record<string, unknown>[]): Promise<Bag[]> {
  sdk.reset();
  const main: Bag[] = [];
  const session = createSession({
    uri: 'ahp-session:/hooks',
    chatUri: 'ahp-chat:/hooks',
    cwd: mkdtempSync(join(tmpdir(), 'ahpd-hooks-')),
    emit: (_channel, action) => { main.push(action as Bag); },
  });
  // The turn the frames answer.
  session.sendMessage('t1', 'go');
  await settle();
  sdk.push(...frames);
  await settle();
  return main;
}

/** Every system notification the session's chat received. */
const notices = (main: Bag[]): Bag[] => main
  .filter((one) => one.type === 'chat/responsePart')
  .map((one) => one.part as Bag)
  .filter((one) => one.kind === 'systemNotification');

it('asks the CLI for the hook events, which it does not send by default', async () => {
  await replay([]);
  expect(sdk.options?.includeHookEvents).toBe(true);
});

it('says a hook that failed as a warning', async () => {
  const main = await replay([{
    type: 'system', subtype: 'hook_response', hook_id: 'h1', hook_name: 'UserPromptSubmit', hook_event: 'UserPromptSubmit',
    output: 'hook broke\n', stdout: '', stderr: 'hook broke\n', exit_code: 1, outcome: 'error', uuid: 'u1', session_id: 'cli-1',
  }]);

  expect(notices(main)).toEqual([{
    kind: 'systemNotification',
    content: 'The UserPromptSubmit hook failed: hook broke',
    _meta: {
      kind: 'hook',
      severity: 'warning',
      hook: { type: 'UserPromptSubmit', outcome: 'failed', message: 'hook broke' },
    },
  }]);
});

it('says a prompt a hook blocked as an error, in that prompt\'s turn', async () => {
  const main = await replay([
    {
      type: 'system', subtype: 'hook_response', hook_id: 'h2', hook_name: 'UserPromptSubmit', hook_event: 'UserPromptSubmit',
      output: '{"decision":"block","reason":"Prompt blocked by the test hook"}\n',
      stdout: '{"decision":"block","reason":"Prompt blocked by the test hook"}\n',
      stderr: '', exit_code: 0, outcome: 'success', uuid: 'u2', session_id: 'cli-1',
    },
    {
      type: 'system', subtype: 'informational', level: 'warning', prevent_continuation: true,
      content: 'UserPromptSubmit operation blocked by hook:\nPrompt blocked by the test hook\n\nOriginal prompt: Reply with the single word: ok',
      prompt_submit_outcome: { kind: 'blocked_by_hook', prompt_kept: false, reason: 'Prompt blocked by the test hook' },
      uuid: 'u3', session_id: 'cli-1',
    },
  ]);

  expect(notices(main)).toEqual([{
    kind: 'systemNotification',
    content: 'A hook blocked this prompt: Prompt blocked by the test hook',
    _meta: {
      kind: 'hook',
      severity: 'error',
      hook: { outcome: 'blocked', message: 'Prompt blocked by the test hook' },
    },
  }]);
});

it('says the warning a hook wrote, once, as a warning', async () => {
  const main = await replay([
    {
      type: 'system', subtype: 'hook_response', hook_id: 'h3', hook_name: 'Stop', hook_event: 'Stop',
      output: '{"systemMessage":"Stop hook warning for the test"}\n',
      stdout: '{"systemMessage":"Stop hook warning for the test"}\n',
      stderr: '', exit_code: 0, outcome: 'success', uuid: 'u4', session_id: 'cli-1',
    },
    {
      type: 'system', subtype: 'informational', level: 'notice',
      content: 'Stop says: Stop hook warning for the test', uuid: 'u5', session_id: 'cli-1',
    },
  ]);

  expect(notices(main)).toEqual([{
    kind: 'systemNotification',
    content: 'Warning from the Stop hook: Stop hook warning for the test',
    _meta: {
      kind: 'hook',
      severity: 'warning',
      hook: { type: 'Stop', outcome: 'warned', message: 'Stop hook warning for the test' },
    },
  }]);
});

it('says nothing for a failed callback hook, which is ahpd\'s own', async () => {
  const main = await replay([
    {
      type: 'system', subtype: 'hook_response', hook_id: 'h4', hook_name: 'UserPromptSubmit:Callback', hook_event: 'UserPromptSubmit',
      output: 'hook broke\n', stdout: '', stderr: 'hook broke\n', exit_code: 1, outcome: 'error', uuid: 'u6', session_id: 'cli-1',
    },
    {
      type: 'system', subtype: 'informational', level: 'notice',
      content: 'UserPromptSubmit says: hook broke', uuid: 'u7', session_id: 'cli-1',
    },
  ]);

  expect(notices(main)).toEqual([]);
});

it('says nothing for a status line that is no hook\'s', async () => {
  const main = await replay([
    { type: 'system', subtype: 'informational', level: 'info', content: 'Ran 3 tests', uuid: 'u8', session_id: 'cli-1' },
  ]);

  expect(notices(main)).toEqual([]);
});
