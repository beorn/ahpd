import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { subagentChatUri } from '@ahpd/sdk';
import type { BackgroundTask, Bag, SubagentChat, SubagentRequest } from '@ahpd/sdk';

/*
 * A subagent the lead runs again after it finished.
 *
 * The CLI keeps one transcript per agent and runs a finished one again under
 * the same task id: on a `SendMessage` to it, whose `task_started` names the
 * `SendMessage` call, or on a message queued to it that it ended before
 * reading, whose `task_started` names the first call. Either way the agent's
 * messages name the first call. These replay the real captures of both, and
 * check that each run is a turn of the one worker chat, that the row a client
 * lists opens that chat, and that the run's end ends its turn.
 */

/**
 * The SDK's stream as a queue a test pushes frames into.
 *
 * Pulled one frame at a time, so a test can push a run of frames, let the
 * session settle and read what it said before the next run.
 */
const sdk = vi.hoisted(() => {
  interface Feed { held: Record<string, unknown>[]; wake: (() => void) | undefined }
  const fresh = (): Feed => ({ held: [], wake: undefined });
  const state = {
    canUseTool: undefined as undefined | ((name: string, input: Bag, about?: Bag) => Promise<unknown>),
    /** The hooks the last query was built with. */
    hooks: undefined as undefined | Record<string, { matcher?: string; hooks: ((input: Bag, id: unknown, about: Bag) => Promise<unknown>)[] }[]>,
    /** The feed the next query reads, and the one `push` writes to. */
    feed: fresh(),
    /** The task ids `stopTask` was asked to stop, in order. */
    stopped: [] as string[],
    /** Start a new feed for the next session. */
    reset() { state.feed = fresh(); state.stopped = []; },
    /** Queue frames for the current session to read. */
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
    // The CLI reads every prompt it is handed, which is when a turn's prompt leaves the queue.
    if (typeof prompt === 'object' && prompt !== null && Symbol.asyncIterator in prompt) {
      void (async () => { for await (const _ of prompt as AsyncIterable<unknown>) { /* read */ } })();
    }
    sdk.canUseTool = options.canUseTool as typeof sdk.canUseTool;
    sdk.hooks = options.hooks as typeof sdk.hooks;
    const feed = sdk.feed;
    return {
      async *[Symbol.asyncIterator]() {
        for (;;) yield await sdk.next(feed);
      },
      interrupt: async () => {},
      stopTask: async (id: string) => { sdk.stopped.push(id); },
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


const fixture = (name: string): Record<string, unknown>[] => readFileSync(
  new URL(`./fixtures/${name}`, import.meta.url),
  'utf8',
).split('\n').filter((line) => line.trim() !== '').map((line) => JSON.parse(line) as Record<string, unknown>);

const settle = async (times = 30): Promise<void> => {
  for (let i = 0; i < times; i++) await new Promise((r) => { setImmediate(r); });
};

const SESSION = 'ahp-session:/again';
const LEAD = 'ahp-chat:/again';

/** One turn of a worker chat, as the fake seam saw it. */
interface Turn { id: string; prompt: string; actions: Bag[]; ended?: string }

/**
 * A session on the fake feed, with a host seam that opens worker chats and
 * opens a worker's next turn, keeping each turn's actions apart.
 */
async function open() {
  sdk.reset();
  const workers = new Map<string, Turn[]>();
  const lead: Bag[] = [];
  const tasks = { set: [] as { chat: string; task: BackgroundTask }[], remove: [] as { chat: string; id: string }[] };
  const turnOf = (uri: string, turns: Turn[], turn: Turn): SubagentChat => ({
    uri,
    turnId: turn.id,
    emit: (action) => { turn.actions.push(action as Bag); },
    end: (state) => { turn.ended ??= state; },
    next: (prompt) => {
      const last = turns.at(-1) as Turn;
      if (last.ended === undefined) return turnOf(uri, turns, last);
      const opened: Turn = { id: `wturn-${turns.length + 1}`, prompt, actions: [] };
      turns.push(opened);
      return turnOf(uri, turns, opened);
    },
  });
  const subagent = (toolCallId: string, request: SubagentRequest): SubagentChat => {
    const turns: Turn[] = [{ id: 'wturn-1', prompt: request.prompt ?? '', actions: [] }];
    workers.set(toolCallId, turns);
    return turnOf(subagentChatUri(SESSION, toolCallId), turns, turns[0] as Turn);
  };
  const session = createSession({
    uri: SESSION,
    chatUri: LEAD,
    cwd: mkdtempSync(join(tmpdir(), 'ahpd-again-')),
    emit: (_channel, action) => { lead.push(action as Bag); },
    subagent,
    subagentChatOf: (toolCallId: string) => subagentChatUri(SESSION, toolCallId),
    backgroundTasks: {
      set: (chat, task) => { tasks.set.push({ chat, task }); },
      remove: (chat, id) => { tasks.remove.push({ chat, id }); },
    },
  });
  await settle();
  session.sendMessage('t1', 'go');
  await settle();
  return { session, workers, tasks, lead };
}

/** The `subagent` block a call of the lead chat completed with. */
const linkOf = (lead: Bag[], toolCallId: string): Bag | undefined => lead
  .filter((one) => one.type === 'chat/toolCallComplete' && one.toolCallId === toolCallId)
  .flatMap((one) => ((one.result as Bag | undefined)?.content ?? []) as Bag[])
  .find((block) => block.type === 'subagent');

/** The text a turn's parts say, joined. */
const textOf = (turn: Turn | undefined): string => (turn?.actions ?? []).map((action) => {
  if (action.type === 'chat/delta') return String(action.content ?? '');
  if (action.type === 'chat/responsePart') return String((action.part as Bag | undefined)?.content ?? '');
  return '';
}).join('');

/** Frames up to and including the first one `pick` matches. */
const upTo = (lines: Record<string, unknown>[], pick: (one: Record<string, unknown>) => boolean): Record<string, unknown>[] =>
  lines.slice(0, lines.findIndex(pick) + 1);

const isStart = (one: Record<string, unknown>): boolean => one.type === 'system' && one.subtype === 'task_started';

it('runs a finished agent again on SendMessage as the next turn of its chat', async () => {
  const lines = fixture('claude-subagent-resumed.jsonl');
  const { session, workers, tasks } = await open();
  const agent = 'toolu_014E9ANkbA2wChf5oyRDAt6E';
  const chat = subagentChatUri(SESSION, agent);

  // Everything up to the second run's start: the first run has ended.
  const second = lines.findIndex((one, at) => isStart(one) && at > lines.findIndex(isStart));
  sdk.push(...lines.slice(0, second + 1));
  await settle();
  const turns = workers.get(agent) as Turn[];
  expect(workers.size).toBe(1);
  expect(turns).toHaveLength(2);
  expect(turns[0]).toMatchObject({ prompt: 'Reply with the word hi and nothing else.', ended: 'complete' });
  expect(textOf(turns[0])).toContain('hi');
  expect(turns[1]).toMatchObject({ prompt: 'Reply with the word bye and nothing else.' });
  expect(turns[1]?.ended).toBeUndefined();
  // The row of the second run opens the agent's chat, not one of the SendMessage call's.
  const rows = tasks.set.filter((one) => one.task.kind === 'subagent');
  expect(rows.at(-1)?.task).toMatchObject({ kind: 'subagent', chat });

  sdk.push(...lines.slice(second + 1));
  await settle();
  expect(textOf(turns[1])).toContain('bye');
  /*
   * A worker's message comes as one frame per block, each at index 0, and no
   * stream draws it: its thinking and its answer are two parts, not one part
   * the answer is dropped from.
   */
  expect(turns[1]?.actions.filter((one) => one.type === 'chat/responsePart').map((one) => (one.part as Bag).kind)).toEqual(['reasoning', 'markdown']);
  expect(turns[1]?.ended).toBe('complete');
  expect(workers.size).toBe(1);
  session.close();
});

it('runs an agent again on a message queued to it that it ended before reading', async () => {
  const lines = fixture('claude-subagent-queued-after-end.jsonl');
  const { session, workers } = await open();
  const agent = 'toolu_01D9QAwYWapTcDyNDA6exPxp';

  sdk.push(...lines);
  await settle();
  const turns = workers.get(agent) as Turn[];
  expect(workers.size).toBe(1);
  expect(turns.map((one) => [one.prompt.slice(0, 20), one.ended])).toEqual([
    ['Run the Bash command', 'complete'],
    ['Also say the word ex', 'complete'],
  ]);
  expect(textOf(turns[1])).toContain('extra');
  session.close();
});

it('keeps a later run of an agent ended when the host offers no next turn', async () => {
  const lines = fixture('claude-subagent-resumed.jsonl');
  sdk.reset();
  const opened: string[] = [];
  const said: Bag[] = [];
  const session = createSession({
    uri: SESSION,
    chatUri: LEAD,
    cwd: mkdtempSync(join(tmpdir(), 'ahpd-again-')),
    emit: () => {},
    subagent: (toolCallId: string): SubagentChat => {
      opened.push(toolCallId);
      return { uri: subagentChatUri(SESSION, toolCallId), turnId: 'only', emit: (action) => { said.push(action as Bag); }, end: () => {} };
    },
    subagentChatOf: (toolCallId: string) => subagentChatUri(SESSION, toolCallId),
  });
  await settle();
  session.sendMessage('t1', 'go');
  await settle();
  sdk.push(...lines);
  await settle();
  expect(opened).toEqual(['toolu_014E9ANkbA2wChf5oyRDAt6E']);
  expect(said.map((one) => (one.part as Bag | undefined)?.content ?? one.content).join('')).not.toContain('bye');
  session.close();
});

it('draws a message sent to a running agent as a steer in its turn', async () => {
  const lines = fixture('claude-subagent-queued-midrun.jsonl');
  const { session, workers } = await open();
  const agent = 'toolu_01FvRKXe4bcrqSk3h8pCWwYi';

  sdk.push(...lines);
  await settle();
  const turns = workers.get(agent) as Turn[];
  expect(turns).toHaveLength(1);
  const parts = turns[0]?.actions.filter((one) => one.type === 'chat/responsePart').map((one) => one.part as Bag) ?? [];
  const steer = parts.findIndex((part) => part.kind === 'systemNotification');
  expect(parts[steer]).toMatchObject({ content: 'Also say the word extra when you reply.' });
  // Said when the lead's call says it was queued, while the agent's `ls /` ran.
  const calls = turns[0]?.actions.filter((one) => one.type === 'chat/toolCallStart') ?? [];
  expect(calls.length).toBeGreaterThan(2);
  expect(textOf(turns[0])).toContain('done extra');
  expect(turns[0]?.ended).toBe('complete');
  session.close();
});

it('draws no steer for a SendMessage that ran a finished agent again', async () => {
  const lines = fixture('claude-subagent-resumed.jsonl');
  const { session, workers } = await open();
  sdk.push(...lines);
  await settle();
  const turns = workers.get('toolu_014E9ANkbA2wChf5oyRDAt6E') as Turn[];
  const steers = turns.flatMap((turn) => turn.actions).filter((one) => (one.part as Bag | undefined)?.kind === 'systemNotification');
  expect(steers).toEqual([]);
  session.close();
});

it('links the agent\'s chat from the SendMessage call that ran it again, and from one that steered it', async () => {
  for (const [name, agent, send] of [
    ['claude-subagent-resumed.jsonl', 'toolu_014E9ANkbA2wChf5oyRDAt6E', 'toolu_018wQLR916inuvBDFNb3mX5t'],
    ['claude-subagent-queued-midrun.jsonl', 'toolu_01FvRKXe4bcrqSk3h8pCWwYi', 'toolu_018ug9Y4ebqnqyn1NcJWKxKu'],
  ] as const) {
    const { session, lead } = await open();
    // Turn by turn, as the person sent each of the lead's turns in the capture.
    const lines = fixture(name);
    let turn = 1;
    for (let from = 0; from < lines.length;) {
      const end = lines.findIndex((one, at) => at >= from && one.type === 'result');
      const to = end === -1 ? lines.length : end + 1;
      sdk.push(...lines.slice(from, to));
      await settle();
      from = to;
      if (from < lines.length) {
        turn += 1;
        session.sendMessage(`t${turn}`, 'next');
        await settle();
      }
    }
    const spawned = linkOf(lead, agent);
    expect(spawned).toMatchObject({ type: 'subagent', resource: subagentChatUri(SESSION, agent) });
    expect(linkOf(lead, send), name).toEqual(spawned);
    session.close();
  }
});
