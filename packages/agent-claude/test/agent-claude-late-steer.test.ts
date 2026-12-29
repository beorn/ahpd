import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { chatReducer } from '@microsoft/agent-host-protocol';
import { steerOf } from '@ahpd/sdk';
import type { Bag } from '@ahpd/sdk';

/*
 * A steering message the turn could not take in before its last answer.
 *
 * The CLI reads a message pushed while a turn runs at the turn's next tool
 * boundary. A message that arrives after the last one, while the model writes
 * its answer, is run by the CLI as a turn of its own: the first result, a
 * second `system/init`, the frames that answer the message, and a second
 * result. Each frame and result names the client uuids it answers in
 * `user_message_uuids`, and `command_lifecycle` frames say when the CLI queued,
 * started and completed each one.
 *
 * The fixtures are trimmed from real captures of the SDK this package depends
 * on (0.3.301, its bundled CLI 2.1.301), model `haiku`,
 * `includePartialMessages`:
 * - `claude-late-steer.jsonl`: a second message at the first text delta of a
 *   turn with no tool call;
 * - `claude-folded-steer.jsonl`: one at the tool call of a turn running
 *   `sleep 4`, in the same session;
 * - `claude-cancelled-steer.jsonl`: one at the first text delta of a turn that
 *   was interrupted once the CLI had queued it, which the CLI ran after the
 *   stop, and then a third prompt sent after that message's result;
 * - `claude-folded-stop.jsonl`: a turn interrupted at its first text delta
 *   after the CLI folded in a message sent at its tool call;
 * - `claude-failed-steer.jsonl`: a turn that failed at a turn limit of one,
 *   with a message sent as its tool's result arrived, which the CLI ran after
 *   the failure.
 * Trimmed: the `system/init` frames to the fields this host reads, thinking
 * signatures shortened, and the rate limit events left out.
 *
 * The `-transcript` fixtures are what the SDK's own transcript reader returned
 * for the same sessions, with the same signatures shortened.
 * `claude-folded-stop-transcript.jsonl` is a session that stopped a turn with a
 * message queued and then one with a message folded in, and
 * `claude-tool-stop-transcript.jsonl` one that stopped a turn while its tool
 * call ran.
 *
 * A read here is the backend's alone. The host reads a message the CLI ran
 * after the turn's last answer back as a turn of its own, as VS Code's replay
 * starts a turn at every prompt, which `host-local-turns.test.ts` in the sdk
 * drives with these same captures.
 */

const sdk = vi.hoisted(() => {
  const state = {
    held: [] as Record<string, unknown>[],
    wake: undefined as (() => void) | undefined,
    /** What the session handed the CLI, in order. */
    handed: [] as Bag[],
    /** The options of each CLI the session started, in order. */
    started: [] as Bag[],
    /** What the SDK's transcript reader returns. */
    messages: [] as Record<string, unknown>[],
    /** What the CLI answers when asked for its context, where a case lets it be asked. */
    context: undefined as (() => Promise<unknown>) | undefined,
    /** The uuids the session asked the CLI to cancel, and whether the CLI still held them. */
    cancelled: [] as string[],
    holds: true,
    /** Whether the CLI leaves that request unanswered, what it was asked in order, and how often it was closed. */
    silent: false,
    /** A program without `cancel_async_message`, as an SDK older than the one this package expects. */
    noCancel: false,
    asked: [] as string[],
    closed: 0,
    reset() {
      state.held = []; state.wake = undefined; state.handed = []; state.started = []; state.messages = [];
      state.cancelled = []; state.holds = true; state.context = undefined;
      state.silent = false; state.noCancel = false; state.asked = []; state.closed = 0;
    },
    push(...frames: Record<string, unknown>[]) {
      state.held.push(...frames);
      state.wake?.();
      state.wake = undefined;
    },
  };
  return state;
});

vi.mock('@anthropic-ai/claude-agent-sdk', async () => (await import('../../sdk/test/support/warmed.js')).warmed({
  createSdkMcpServer: (given: Record<string, unknown>) => ({ type: 'sdk', name: given.name, tools: given.tools }),
  getSessionMessages: async () => sdk.messages,
  query: (given: { prompt: AsyncGenerator<Bag>; options?: Bag }) => {
    sdk.started.push(given.options ?? {});
    // Into the array of the case that started this query, so a prompt that
    // comes after the case has ended is not read by the next one.
    const handed = sdk.handed;
    void (async () => { for await (const one of given.prompt) handed.push(one); })();
    // A closed CLI's stream ends, and the frames that come after are the next CLI's.
    let closed = false;
    const handle = {
      async *[Symbol.asyncIterator]() {
        for (;;) {
          while (sdk.held.length === 0 && !closed) await new Promise<void>((resolve) => { sdk.wake = resolve; });
          if (closed) return;
          yield sdk.held.shift() as Record<string, unknown>;
        }
      },
      interrupt: async () => { sdk.asked.push('interrupt'); },
      get getContextUsage() { return sdk.context; },
      // The SDK's request for the CLI's `cancel_async_message`, answering whether it still held the message.
      cancelAsyncMessage: async (uuid: string) => {
        sdk.asked.push('cancel');
        sdk.cancelled.push(uuid);
        return sdk.silent ? new Promise<boolean>(() => {}) : sdk.holds;
      },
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
      close: () => {
        closed = true;
        sdk.closed += 1;
        sdk.wake?.();
        sdk.wake = undefined;
      },
    };
    if (sdk.noCancel) delete (handle as { cancelAsyncMessage?: unknown }).cancelAsyncMessage;
    return handle;
  },
}));

const { createSession } = await import('../src/session.js');
const { turnsOf } = await import('../src/transcript.js');

const fixture = (name: string): Record<string, unknown>[] => readFileSync(
  new URL(`./fixtures/${name}`, import.meta.url),
  'utf8',
).split('\n').filter((line) => line.trim() !== '').map((line) => JSON.parse(line) as Record<string, unknown>);

const settle = async (times = 30): Promise<void> => {
  for (let i = 0; i < times; i++) await new Promise((r) => { setImmediate(r); });
};

/** The late and the folded captures, one session: its prompts by the uuid each was sent under. */
const FIRST = '9975eb65-d506-4ab4-a8e6-6b318497c4e1';
const LATE = '46569a15-a821-8da6-9ea4-802e84d5af14';
const TOOL = '34c360d4-3f3a-4633-8f85-551354bb6668';
const FOLDED = '7e5694fd-eb5f-8b42-88a6-5eb2f7464e74';
/** The stop capture's. */
const STOPPED = '624de920-26a9-4fbf-b003-2ee6adf70168';
const SURVIVOR = 'cf45d386-073e-8d42-90d8-c9f220a3d39d';
const GAMMA = '9a9f0415-a3b9-4dd3-8784-8ecb598426be';
/** A stop after the CLI folded a steering message in. */
const FOLD_STOPPED = '932db394-2ecd-4674-9536-593a3644009b';
const FOLD_STEER = 'df6deef5-26bc-45aa-81b0-10339b67e721';
/** A turn that failed at its turn limit with a steering message queued. */
const LIMITED = '0bbc4aff-8f2b-4536-a33a-8d0587e38461';
const AFTER_LIMIT = 'efe5b13b-5b99-8a8e-88c6-aec14eb8e451';

const ALPHA_TEXT = 'Reply with exactly the word ALPHA and nothing else.';
const BETA_TEXT = 'Reply with exactly the word BETA and nothing else.';
const DONE_TEXT = 'Run the shell command `sleep 4` with the Bash tool, then reply with exactly the word DONE.';
const BETA2_TEXT = 'Also, at the very end of your reply, add the word BETA2.';
const COUNT_TEXT = 'Count from 1 to 60, one number per line, and nothing else.';
const GAMMA_TEXT = 'Reply with exactly the word GAMMA and nothing else.';
const SLEEP_COUNT_TEXT = 'Run the shell command `sleep 3` with the Bash tool, then count from 1 to 40, one number per line.';
const SLEEP_DONE_TEXT = 'Run the shell command `sleep 3` with the Bash tool, then reply with exactly the word DONE.';

/** Where a capture's frames stop for something to be sent: just after the frame `at` finds. */
const splitAfter = (frames: Record<string, unknown>[], at: (frame: Bag) => boolean): [Record<string, unknown>[], Record<string, unknown>[]] => {
  const index = frames.findIndex((frame) => at(frame as Bag));
  if (index < 0) throw new Error('the capture has no such frame');
  return [frames.slice(0, index + 1), frames.slice(index + 1)];
};

const isDelta = (frame: Bag): boolean => frame.type === 'stream_event' && (frame.event as Bag).type === 'content_block_delta';
const isToolCall = (frame: Bag): boolean => frame.type === 'assistant'
  && ((frame.message as Bag).content as Bag[]).some((block) => block.type === 'tool_use');

/** The late capture, cut at the first text delta, where the probe sent its second message. */
const late = (): [Record<string, unknown>[], Record<string, unknown>[]] => splitAfter(fixture('claude-late-steer.jsonl'), isDelta);

/** The folded capture, cut at the tool call, where the probe sent its second message. */
const folded = (): [Record<string, unknown>[], Record<string, unknown>[]] => splitAfter(fixture('claude-folded-steer.jsonl'), isToolCall);

/** Every record with one client uuid put in another's place, as the CLI would have written it. */
const renamed = (frames: Record<string, unknown>[], from: string, to: string): Record<string, unknown>[] =>
  frames.map((frame) => JSON.parse(JSON.stringify(frame).split(from).join(to)) as Record<string, unknown>);

/**
 * The uuid the session handed the CLI its steering message under, once the
 * CLI has read it after the turn's prompt.
 */
const lastSent = async (): Promise<string> => {
  await vi.waitFor(() => { expect(sdk.handed.length).toBeGreaterThanOrEqual(2); }, { timeout: 10_000 });
  return String(sdk.handed.at(-1)?.uuid ?? '');
};

/**
 * A turn a client sends, as the host takes it: refused while the chat has an
 * active turn, which is the host's rule in `packages/sdk/src/host/lifecycle.ts`,
 * and begun otherwise. Whether it was begun.
 */
const hostSends = (session: { chatState: () => unknown; sendMessage: (turnId: string, text: string) => unknown }, turnId: string, text: string): boolean => {
  if ((session.chatState() as Bag).activeTurn !== undefined) return false;
  session.sendMessage(turnId, text);
  return true;
};

/** The chat a client builds from the state it started with and every chat action after it. */
const replayed = (before: Bag, chat: Bag[]): Bag =>
  chat.reduce<Bag>((state, action) => chatReducer(state as never, action as never) as unknown as Bag, before);

/**
 * A session, and what its chat's clients are told, the host's actions among
 * them: the host says a client's start before it hands the session the turn,
 * and a client's stop of the chat's turn before it tells the session to stop.
 */
async function opened(options: { log?: (line: string) => void } = {}, noCancel = false) {
  sdk.reset();
  sdk.noCancel = noCancel;
  const chat: Bag[] = [];
  const backend = createSession({
    uri: 'ahp-session:/late',
    chatUri: 'ahp-chat:/late',
    cwd: mkdtempSync(join(tmpdir(), 'ahpd-late-steer-')),
    ...options,
    // Copied as sent, as the wire would carry it: a part announced empty is filled in place afterwards.
    emit: (channel, action) => {
      if (channel === 'chat') chat.push(structuredClone(action) as Bag);
    },
  });
  await settle();
  // A copy: the state a session answers holds its own lists, which the turns that follow fill.
  const before = structuredClone(backend.chatState()) as Bag;
  const session = {
    ...backend,
    sendMessage: (turnId: string, text: string): void => {
      chat.push({ type: 'chat/turnStarted', turnId, startedAt: new Date().toISOString(), message: { text, origin: { kind: 'user' } } });
      backend.sendMessage(turnId, text);
    },
    abort: (): void => {
      const running = (replayed(before, chat).activeTurn as Bag | undefined)?.id;
      if (running !== undefined) chat.push({ type: 'chat/turnCancelled', turnId: running, duration: 0 });
      backend.abort();
    },
  };
  return { session, chat, before };
}

/** The prose of one turn, part by part. */
const prose = (turn: Bag): string[] => ((turn.responseParts ?? []) as Bag[])
  .filter((part) => part.kind === 'markdown' || steerOf(part) !== undefined)
  .map((part) => (steerOf(part) === undefined ? '' : 'steer: ') + String(part.content ?? ''));

/** What a client shows of each turn: its id, how it ended, the message it answers and whose that is, and its prose. */
const history = (turns: Bag[]): unknown[] => turns.map((turn) => [
  turn.id,
  turn.state,
  (turn.message as Bag).text,
  ((turn.message as Bag).origin as Bag | undefined)?.kind,
  prose(turn),
]);

/** The turns a transcript reads back as, from what the SDK's reader returns for it. */
async function readBack(messages: Record<string, unknown>[]): Promise<Bag[]> {
  sdk.messages = messages;
  return await turnsOf('session') as unknown as Bag[];
}

const said = (one: Bag): unknown => (one.message as Bag).content;

/** The late capture through a session, the steering message sent under `id`. */
async function liveLate(id: string) {
  const live = await opened();
  const [first, rest] = late();
  live.session.sendMessage(FIRST, ALPHA_TEXT);
  await settle();
  sdk.push(...first);
  await settle();
  expect(live.session.sendSteeringMessage?.({ id, text: BETA_TEXT })).toBe(true);
  await settle();
  const steered = await lastSent();
  sdk.push(...renamed(rest, LATE, steered));
  await settle();
  return { ...live, steered };
}

/** The folded capture through a session. */
async function liveFolded() {
  const live = await opened();
  const [first, rest] = folded();
  live.session.sendMessage(TOOL, DONE_TEXT);
  await settle();
  sdk.push(...first);
  await settle();
  expect(live.session.sendSteeringMessage?.({ id: 's-folded', text: BETA2_TEXT })).toBe(true);
  await settle();
  const steered = await lastSent();
  sdk.push(...renamed(rest, FOLDED, steered));
  await settle();
  return { ...live, steered };
}

/**
 * The stop capture through a session: the turn stopped once the CLI has queued
 * the steering message, which closes that CLI with the message in it, and the
 * capture's third prompt sent after the stop, which the next CLI answers.
 */
async function liveStop() {
  const live = await opened();
  const [first, rest] = splitAfter(fixture('claude-cancelled-steer.jsonl'), isDelta);
  const [queued, afterStop] = splitAfter(rest, (frame) => frame.type === 'command_lifecycle' && frame.command_uuid === SURVIVOR);
  const [answered, third] = splitAfter(afterStop, (frame) => frame.type === 'result'
    && (frame.user_message_uuids as string[]).includes(SURVIVOR));
  live.session.sendMessage(STOPPED, COUNT_TEXT);
  await settle();
  sdk.push(...first);
  await settle();
  expect(live.session.sendSteeringMessage?.({ id: 's-stop', text: BETA_TEXT })).toBe(true);
  await settle();
  const steered = await lastSent();
  sdk.push(...renamed(queued, SURVIVOR, steered));
  await settle();
  live.session.abort();
  await settle();
  // The CLI the stop kept runs the steering message it held, as the capture's did.
  sdk.push(...renamed(answered, SURVIVOR, steered));
  await settle();
  live.session.sendMessage(GAMMA, GAMMA_TEXT);
  await settle();
  sdk.push(...renamed(third, SURVIVOR, steered));
  await settle();
  return { ...live, steered };
}

/** What the stop capture's turn had said when it was stopped: the count up to 25. */
const STOPPED_PROSE = Array.from({ length: 25 }, (_, at) => String(at + 1)).join('\n');

it('answers a steering message the CLI runs after the turn\'s last answer inside that turn', async () => {
  const { chat, before } = await liveLate(LATE);

  // The CLI was handed the steering message under the uuid its frames answer.
  await vi.waitFor(() => { expect(sdk.handed.map((one) => one.uuid)).toEqual([FIRST, LATE]); }, { timeout: 10_000 });
  // One turn, begun by the client and ended once, after the answer to the steer.
  expect(chat.filter((one) => one.type === 'chat/turnStarted')).toHaveLength(1);
  const ends = chat.filter((one) => one.type === 'chat/turnComplete' || one.type === 'chat/error');
  expect(ends).toHaveLength(1);
  expect(ends[0]).toMatchObject({ type: 'chat/turnComplete', turnId: FIRST });

  const state = replayed(before, chat);
  expect(state.activeTurn).toBeUndefined();
  const turns = state.turns as Bag[];
  expect(history(turns)).toEqual([[FIRST, 'complete', ALPHA_TEXT, 'user', ['ALPHA', `steer: ${BETA_TEXT}`, 'BETA']]]);
  // The turn is charged for both of the CLI's turns: the second result's running total.
  expect(((turns[0] as Bag).usage as Bag)?._meta).toMatchObject({ 'ahpd.cost': { amount: 0.00179864, currency: 'USD' } });
});

/**
 * The late capture up to its first result, with the CLI asked for its context
 * and not yet answering, the frames of the message sent late, and the answer.
 */
async function asked() {
  const live = await opened();
  const frames = fixture('claude-late-steer.jsonl');
  const end = frames.findIndex((frame) => frame.type === 'result') + 1;
  const queued = (frame: Record<string, unknown>): boolean => frame.type === 'command_lifecycle' && frame.command_uuid === LATE;
  live.session.sendMessage(FIRST, ALPHA_TEXT);
  await settle();
  let answered = (): void => {};
  sdk.context = () => new Promise<void>((resolve) => { answered = resolve; });
  sdk.push(...frames.slice(0, end).filter((frame) => !queued(frame)));
  await settle();
  const answer = async (): Promise<void> => {
    sdk.context = undefined;
    answered();
    await settle();
  };
  return { ...live, answer, rest: [...frames.slice(0, end).filter(queued), ...frames.slice(end)] };
}

it('answers a steering message that comes while the CLI is asked for its context at the end of the turn', async () => {
  const { session, chat, before, answer, rest } = await asked();
  expect(session.sendSteeringMessage?.({ id: LATE, text: BETA_TEXT })).toBe(true);
  await settle();
  expect(await lastSent()).toBe(LATE);
  await answer();
  sdk.push(...rest);
  await settle();

  expect(chat.filter((one) => one.type === 'chat/turnComplete' || one.type === 'chat/error')).toMatchObject([{ type: 'chat/turnComplete', turnId: FIRST }]);
  const turns = replayed(before, chat).turns as Bag[];
  expect(history(turns)).toEqual([[FIRST, 'complete', ALPHA_TEXT, 'user', ['ALPHA', `steer: ${BETA_TEXT}`, 'BETA']]]);
  // Charged for both of the CLI's turns, as when the message comes before the first result.
  expect(((turns[0] as Bag).usage as Bag)?._meta).toMatchObject({ 'ahpd.cost': { amount: 0.00179864, currency: 'USD' } });
});

it('leaves a turn stopped while the CLI is asked for its context as the stop ended it, and the turn sent after it running', async () => {
  const { session, chat, answer } = await asked();
  session.abort();
  await settle();
  session.sendMessage(GAMMA, GAMMA_TEXT);
  await settle();
  await answer();

  expect(chat.some((one) => one.type === 'chat/turnComplete')).toBe(false);
  const state = session.chatState() as Bag;
  expect(history(state.turns as Bag[])).toEqual([[FIRST, 'cancelled', ALPHA_TEXT, 'user', ['ALPHA']]]);
  expect((state.activeTurn as Bag | undefined)?.id).toBe(GAMMA);
});

/*
 * Ordinary steering keeps VS Code's priority. A message offered to one running turn waits for the next input.
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/claude/claudeAgentSession.ts#L1271-L1282
 */
it('uses the default priority for a prompt, now for ordinary steering and next for an offer to this turn', async () => {
  const { session } = await opened();
  session.sendMessage(FIRST, ALPHA_TEXT);
  await settle();
  sdk.push(...late()[0]);
  await settle();
  session.sendSteeringMessage?.({ id: LATE, text: BETA_TEXT });
  session.sendSteeringMessage?.({ id: GAMMA, text: GAMMA_TEXT, from: { _meta: { 'ahpd.steerInto': FIRST } } });
  await vi.waitFor(() => {
    expect(sdk.handed.map((one) => [one.uuid, one.priority])).toEqual([[FIRST, undefined], [LATE, 'now'], [GAMMA, 'next']]);
  }, { timeout: 10_000 });
});

/*
 * A steering message a client takes back while the CLI holds it is withdrawn
 * through the CLI's `cancel_async_message`, as VS Code's Copilot withdraws one
 * its SDK holds, and the turn ends at the answer to its own prompt; one the CLI
 * no longer held runs, and the turn waits for its answer, as Copilot keeps one
 * already delivered.
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/copilot/copilotAgentSession.ts#L6884-L6905
 */
const withdrawn = async (holds: boolean) => {
  const live = await opened();
  sdk.holds = holds;
  const [first, rest] = late();
  const [answered, after] = splitAfter(rest, (frame) => frame.type === 'result');
  live.session.sendMessage(FIRST, ALPHA_TEXT);
  await settle();
  sdk.push(...first);
  await settle();
  expect(live.session.sendSteeringMessage?.({ id: LATE, text: BETA_TEXT })).toBe(true);
  await settle();
  live.session.withdrawSteeringMessage?.(LATE);
  await settle();
  sdk.push(...answered);
  await settle();
  return { ...live, after };
};

it('withdraws a steering message the CLI holds through its cancel, and ends the turn at its own answer', async () => {
  const { chat } = await withdrawn(true);
  expect(sdk.cancelled).toEqual([LATE]);
  expect(chat.filter((one) => one.type === 'chat/turnComplete').map((one) => one.turnId)).toEqual([FIRST]);
});

it('keeps a steering message the CLI no longer held, and ends the turn at its answer', async () => {
  const { chat, after } = await withdrawn(false);
  expect(sdk.cancelled).toEqual([LATE]);
  expect(chat.filter((one) => one.type === 'chat/turnComplete')).toEqual([]);
  sdk.push(...after);
  await settle();
  expect(chat.filter((one) => one.type === 'chat/turnComplete').map((one) => one.turnId)).toEqual([FIRST]);
});

it('lets a withdrawal go quietly when its program has no cancel, and keeps the message in its place', async () => {
  const live = await opened({}, true);
  const [first, rest] = late();
  const [answered, after] = splitAfter(rest, (frame) => frame.type === 'result');
  live.session.sendMessage(FIRST, ALPHA_TEXT);
  await settle();
  sdk.push(...first);
  await settle();
  expect(live.session.sendSteeringMessage?.({ id: LATE, text: BETA_TEXT })).toBe(true);
  await settle();
  expect(() => { live.session.withdrawSteeringMessage?.(LATE); }).not.toThrow();
  await settle();
  sdk.push(...answered);
  await settle();
  // Nothing was asked of the CLI; the message stays yielded, so the turn waits for its answer.
  expect(sdk.cancelled).toEqual([]);
  expect(live.chat.filter((one) => one.type === 'chat/turnComplete')).toEqual([]);
  sdk.push(...after);
  await settle();
  expect(live.chat.filter((one) => one.type === 'chat/turnComplete').map((one) => one.turnId)).toEqual([FIRST]);
});

it('gives a steering message whose id is not a UUID a uuid of its own, and answers it in the turn', async () => {
  const { chat, before, steered } = await liveLate('s1');

  expect(steered).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u);
  // The steering message keeps its own id where a client sees it: the host
  // said its set, and the session says its removal when the CLI reads it.
  expect(chat.filter((one) => one.type === 'chat/pendingMessageSet')).toEqual([]);
  expect(chat.filter((one) => one.type === 'chat/pendingMessageRemoved')).toEqual([expect.objectContaining({ kind: 'steering', id: 's1' })]);
  expect(history(replayed(before, chat).turns as Bag[])).toEqual([[FIRST, 'complete', ALPHA_TEXT, 'user', ['ALPHA', `steer: ${BETA_TEXT}`, 'BETA']]]);
});

it('ends the turn at its one result when the CLI folds the steering message into it', async () => {
  const { chat, before } = await liveFolded();

  const ends = chat.filter((one) => one.type === 'chat/turnComplete' || one.type === 'chat/error');
  expect(ends).toHaveLength(1);
  const state = replayed(before, chat);
  expect(state.activeTurn).toBeUndefined();
  expect(history(state.turns as Bag[])).toEqual([[TOOL, 'complete', DONE_TEXT, 'user', [`steer: ${BETA2_TEXT}`, 'DONE BETA2']]]);
});

/*
 * A stop interrupts the turn through the SDK's own `interrupt()` and keeps the
 * CLI, which runs the steering message it held once the interrupt is through:
 * the message is answered in a turn of its own that names it, as VS Code's
 * agents promote a steering message their runtime runs into a protocol turn,
 * and the next turn goes to the same CLI once that turn is over.
 * https://code.claude.com/docs/en/agent-sdk/typescript#query-object
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/copilot/copilotAgentSession.ts#L2606-L2636
 */
it('answers the steering message the CLI runs after a stop in a turn of its own that names it, and sends the next turn to the CLI it kept', async () => {
  const { chat, before, steered } = await liveStop();

  const starts = chat.filter((one) => one.type === 'chat/turnStarted');
  expect(starts.map((one) => one.turnId)).toEqual([STOPPED, steered, GAMMA]);
  expect(starts[1]).toMatchObject({ queuedMessageId: 's-stop', message: { text: BETA_TEXT, origin: { kind: 'user' } } });
  expect(sdk.started).toHaveLength(1);
  const state = replayed(before, chat);
  expect(state.activeTurn).toBeUndefined();
  expect(history(state.turns as Bag[])).toEqual([
    [STOPPED, 'cancelled', COUNT_TEXT, 'user', [STOPPED_PROSE]],
    [steered, 'complete', BETA_TEXT, 'user', ['BETA']],
    [GAMMA, 'complete', GAMMA_TEXT, 'user', ['GAMMA']],
  ]);
  // Live as read back: the transcript the CLI wrote gives the same turns.
  const read = await readBack(renamed(fixture('claude-cancelled-steer-transcript.jsonl'), SURVIVOR, steered));
  expect(history(read)).toEqual(history(state.turns as Bag[]));
});

/** hh #39624: a stop with a message offered to that turn still with the CLI, and a background task of an earlier turn. */
async function offeredStop(answer: 'gives it back' | 'keeps it' | 'is silent' | 'took it in') {
  const lines: string[] = [];
  const live = await opened({ log: (line: string) => { lines.push(line); } });
  sdk.holds = answer === 'gives it back';
  sdk.silent = answer === 'is silent';
  const [first] = late();
  const removed = () => live.chat.filter((one) => one.type === 'chat/pendingMessageRemoved').map((one) => one.id);
  live.session.sendMessage(FIRST, ALPHA_TEXT);
  await settle();
  sdk.push({ type: 'system', subtype: 'background_tasks_changed', tasks: [{ task_id: 'build' }] }, ...first);
  await settle();
  expect(live.session.sendSteeringMessage?.({ id: LATE, text: BETA_TEXT, from: { _meta: { 'ahpd.steerInto': FIRST } } })).toBe(true);
  await vi.waitFor(() => { expect(sdk.handed.map((one) => one.uuid)).toEqual([FIRST, LATE]); }, { timeout: 10_000 });
  live.session.abort();
  if (answer === 'took it in') sdk.push({ type: 'command_lifecycle', command_uuid: LATE, state: 'started' });
  live.session.sendMessage(GAMMA, GAMMA_TEXT);
  await settle();
  expect(sdk.asked).toEqual(['cancel', 'interrupt']);
  expect(sdk.cancelled).toEqual([LATE]);
  // Never said taken: the stop came first, whatever the CLI did with it after.
  expect(removed()).toEqual([]);
  return { ...live, lines };
}
const stoppedResult = (...uuids: string[]) => ({ type: 'result', subtype: 'error_during_execution', is_error: true, errors: [], user_message_uuids: uuids });

it('says an offered message taken when the CLI starts it, not when it is handed over', async () => {
  const live = await opened();
  const [first] = late();
  const removed = () => live.chat.filter((one) => one.type === 'chat/pendingMessageRemoved');
  live.session.sendMessage(FIRST, ALPHA_TEXT);
  await settle();
  sdk.push(...first);
  await settle();
  live.session.sendSteeringMessage?.({ id: LATE, text: BETA_TEXT, from: { _meta: { 'ahpd.steerInto': FIRST } } });
  await vi.waitFor(() => { expect(sdk.handed.map((one) => one.uuid)).toEqual([FIRST, LATE]); }, { timeout: 10_000 });
  sdk.push({ type: 'command_lifecycle', command_uuid: LATE, state: 'queued' });
  await settle();
  expect(removed()).toEqual([]);
  for (let i = 0; i < 2; i++) sdk.push({ type: 'command_lifecycle', command_uuid: LATE, state: 'started' });
  await settle();
  expect(removed()).toEqual([{ type: 'chat/pendingMessageRemoved', kind: 'steering', id: LATE }]);
});

it('takes an offered message back from the CLI ahead of a stop, and keeps that CLI and its background task', async () => {
  const { chat, lines } = await offeredStop('gives it back');
  sdk.push(stoppedResult(FIRST));
  await vi.waitFor(() => { expect(sdk.handed.map((one) => one.uuid)).toEqual([FIRST, LATE, GAMMA]); }, { timeout: 10_000 });
  expect([sdk.started.length, sdk.closed]).toEqual([1, 0]);
  expect(chat.filter((one) => one.type === 'chat/turnStarted').map((one) => one.turnId)).toEqual([FIRST, GAMMA]);
  expect(lines.filter((line) => line.includes('offered'))).toEqual([]);
});

it.each(['keeps it', 'is silent'] as const)('closes a CLI that %s when asked for an offered message at a stop, and says what ends', async (answer) => {
  const { chat, lines } = await offeredStop(answer);
  await vi.waitFor(() => { expect(sdk.started).toHaveLength(2); }, { timeout: 10_000 });
  await vi.waitFor(() => { expect(sdk.handed.map((one) => one.uuid)).toEqual([FIRST, LATE, GAMMA]); }, { timeout: 10_000 });
  expect(sdk.closed).toBe(1);
  expect(chat.filter((one) => one.type === 'chat/turnStarted').map((one) => one.turnId)).toEqual([FIRST, GAMMA]);
  expect(lines.filter((line) => line.includes('offered'))).toEqual([expect.stringContaining('its background tasks end')]);
});

it('closes the CLI and goes on when its program cannot be asked for an offered message back', async () => {
  const lines: string[] = [];
  const live = await opened({ log: (line: string) => { lines.push(line); } }, true);
  const [first] = late();
  live.session.sendMessage(FIRST, ALPHA_TEXT);
  await settle();
  sdk.push({ type: 'system', subtype: 'background_tasks_changed', tasks: [{ task_id: 'build' }] }, ...first);
  await settle();
  expect(live.session.sendSteeringMessage?.({ id: LATE, text: BETA_TEXT, from: { _meta: { 'ahpd.steerInto': FIRST } } })).toBe(true);
  await vi.waitFor(() => { expect(sdk.handed.map((one) => one.uuid)).toEqual([FIRST, LATE]); }, { timeout: 10_000 });
  live.session.abort();
  live.session.sendMessage(GAMMA, GAMMA_TEXT);
  await settle();
  // No cancel was asked; the message stays yielded, so the CLI is closed and the next message goes.
  await vi.waitFor(() => { expect(sdk.handed.map((one) => one.uuid)).toEqual([FIRST, LATE, GAMMA]); }, { timeout: 10_000 });
  expect(sdk.closed).toBe(1);
  expect(sdk.asked).toEqual(['interrupt']);
  expect(live.chat.filter((one) => one.type === 'chat/turnStarted').map((one) => one.turnId)).toEqual([FIRST, GAMMA]);
  expect(lines.filter((line) => line.includes('offered'))).toEqual([expect.stringContaining('its background tasks end')]);
});

it('keeps a CLI that took the offered message in as the stop reached it, and says so', async () => {
  const { lines } = await offeredStop('took it in');
  expect(lines.filter((line) => line.includes('offered'))).toEqual([expect.stringContaining('after the stop')]);
  sdk.push(stoppedResult(FIRST, LATE));
  await vi.waitFor(() => { expect(sdk.handed.map((one) => one.uuid)).toEqual([FIRST, LATE, GAMMA]); }, { timeout: 10_000 });
  expect([sdk.started.length, sdk.closed]).toEqual([1, 0]);
});

it('lets a steering message the CLI was not handed go with the stop, and sends the next turn', async () => {
  const { session, chat } = await opened();
  const [first] = late();
  session.sendMessage(FIRST, ALPHA_TEXT);
  await settle();
  sdk.push(...first);
  await settle();
  // The stop comes before the CLI was handed the message.
  expect(session.sendSteeringMessage?.({ id: LATE, text: BETA_TEXT })).toBe(true);
  session.abort();
  await settle();

  await vi.waitFor(() => { expect(sdk.handed.map((one) => one.uuid)).toEqual([FIRST]); }, { timeout: 10_000 });
  expect(chat.filter((one) => one.type === 'chat/turnStarted').map((one) => one.turnId)).toEqual([FIRST]);
  // The interrupt's own result, naming the stopped prompt; nothing the stop
  // let go of holds the next turn back.
  sdk.push({ type: 'result', subtype: 'error_during_execution', is_error: true, errors: [], user_message_uuids: [FIRST] });
  session.sendMessage(GAMMA, GAMMA_TEXT);
  await settle();
  await vi.waitFor(() => { expect(sdk.handed.map((one) => one.uuid)).toEqual([FIRST, GAMMA]); }, { timeout: 10_000 });
});

it('reads a steering message the CLI took in at a tool call back in the turn it steered, and one it ran late as the prompt it wrote', async () => {
  const foldedOne = await liveFolded();
  const foldedTurns = replayed(foldedOne.before, foldedOne.chat).turns as Bag[];

  const read = await readBack(renamed(fixture('claude-steered-transcript.jsonl'), FOLDED, foldedOne.steered));
  // The folded one comes back marked by the SDK's reader, in the turn a client saw.
  expect(history(read).at(-1)).toEqual(history(foldedTurns)[0]);
  // The late one is a prompt of its own in the transcript, which the host
  // reads back as a turn of its own too.
  expect(history(read)).toEqual([
    [FIRST, 'complete', ALPHA_TEXT, 'user', ['ALPHA']],
    [LATE, 'complete', BETA_TEXT, 'user', ['BETA']],
    [TOOL, 'complete', DONE_TEXT, 'user', [`steer: ${BETA2_TEXT}`, 'DONE BETA2']],
  ]);
});

it('reads a stop back as a cancelled turn, and the steering message the CLI ran after it as a turn of its own', async () => {
  const read = await readBack(fixture('claude-cancelled-steer-transcript.jsonl'));
  expect(history(read)).toEqual([
    [STOPPED, 'cancelled', COUNT_TEXT, 'user', [STOPPED_PROSE]],
    [SURVIVOR, 'complete', BETA_TEXT, 'user', ['BETA']],
    [GAMMA, 'complete', GAMMA_TEXT, 'user', ['GAMMA']],
  ]);
});

it('reads a steering message the CLI took in before a stop back inside the stopped turn', async () => {
  const read = await readBack(fixture('claude-folded-stop-transcript.jsonl'));
  expect(history(read)).toEqual([
    ['136f888d-a4e8-4f3e-a0dc-935c62dfd988', 'cancelled', COUNT_TEXT, 'user', ['1\n2\n3\n4']],
    ['056b0890-1fcc-409a-ac24-b9fbca0270a3', 'complete', BETA_TEXT, 'user', ['BETA']],
    ['932db394-2ecd-4674-9536-593a3644009b', 'cancelled', 'Run the shell command `sleep 3` with the Bash tool, then count from 1 to 40, one number per line.', 'user', [`steer: ${BETA2_TEXT}`, '1']],
  ]);
});

it('reads a stop that came while a tool call ran back as a cancelled turn', async () => {
  const read = await readBack(fixture('claude-tool-stop-transcript.jsonl'));
  expect(history(read)).toEqual([
    ['f6f6985d-8229-4c51-9468-ce0c145f71db', 'cancelled', 'Run the shell command `sleep 8` with the Bash tool, then reply with exactly the word DONE.', 'user', []],
    ['bac3f7c1-5bc6-82a0-bf9f-fcb5bcf77548', 'complete', BETA_TEXT, 'user', ['BETA']],
  ]);
});

it('opens no turn for a steering message the CLI took in before the stop', async () => {
  const { session, chat, before } = await opened();
  const [first, rest] = splitAfter(fixture('claude-folded-stop.jsonl'), isToolCall);
  const [taken] = splitAfter(rest, isDelta);
  session.sendMessage(FOLD_STOPPED, SLEEP_COUNT_TEXT);
  await settle();
  sdk.push(...first);
  await settle();
  expect(session.sendSteeringMessage?.({ id: 's-folded', text: BETA2_TEXT })).toBe(true);
  await settle();
  const steered = await lastSent();
  sdk.push(...renamed(taken, FOLD_STEER, steered));
  await settle();
  session.abort();
  await settle();

  // The CLI had started the message inside the stopped turn, which the stop closed with it.
  expect((session.chatState() as Bag).activeTurn).toBeUndefined();
  expect(chat.filter((one) => one.type === 'chat/turnStarted')).toHaveLength(1);
  expect(chat.filter((one) => one.type === 'chat/error')).toEqual([]);
  const live = history(replayed(before, chat).turns as Bag[]);
  expect(live).toEqual([[FOLD_STOPPED, 'cancelled', SLEEP_COUNT_TEXT, 'user', [`steer: ${BETA2_TEXT}`, '1']]]);
  // Read back, the stopped turn is the one a client saw.
  const read = await readBack(renamed(fixture('claude-folded-stop-transcript.jsonl'), FOLD_STEER, steered));
  expect(history(read).slice(-1)).toEqual(live);
});

/*
 * A steering message is the turn's it went into, as the reference steering
 * entry takes the in-flight send's turn: when that turn fails, no turn opens
 * for the message, and what the CLI answers it with goes nowhere. The capture
 * stopped at its turn limit, which is no failure, so its result is made the
 * one a failure in execution gives.
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/claude/claudeSdkPipeline.ts#L454-L470
 */
it('opens no turn for a steering message the CLI holds when its turn fails', async () => {
  const { session, chat, before } = await opened();
  // The probe sent the steering message as the tool's result arrived, which is the turn's last round.
  const [first, rest] = splitAfter(fixture('claude-failed-steer.jsonl'), (frame) => frame.type === 'user');
  const [limited, answered] = splitAfter(rest, (frame) => frame.type === 'result');
  const failed = limited.map((frame) => (frame.type === 'result'
    ? { ...frame, subtype: 'error_during_execution', is_error: true, errors: ['The request failed'] }
    : frame));
  session.sendMessage(LIMITED, SLEEP_DONE_TEXT);
  await settle();
  sdk.push(...first);
  await settle();
  expect(session.sendSteeringMessage?.({ id: 's-limit', text: BETA_TEXT })).toBe(true);
  await settle();
  const steered = await lastSent();
  sdk.push(...renamed(failed, AFTER_LIMIT, steered));
  await settle();
  sdk.push(...renamed(answered, AFTER_LIMIT, steered));
  await settle();

  expect(chat.filter((one) => one.type === 'chat/error')).toEqual([expect.objectContaining({ turnId: LIMITED })]);
  expect(chat.filter((one) => one.type === 'chat/turnStarted').map((one) => one.turnId)).toEqual([LIMITED]);
  expect(history(replayed(before, chat).turns as Bag[])).toEqual([
    [LIMITED, 'error', SLEEP_DONE_TEXT, 'user', []],
  ]);
  // The CLI owes nothing once it has answered the message, so a turn sent now goes out.
  expect(hostSends(session, GAMMA, GAMMA_TEXT)).toBe(true);
  await settle();
  await vi.waitFor(() => { expect(sdk.handed.map((one) => one.uuid)).toEqual([LIMITED, steered, GAMMA]); }, { timeout: 10_000 });
});

/*
 * A turn the CLI stopped at its turn limit is no failure, as VS Code's Claude
 * mapper reads a result that is neither a failed success nor an error during
 * execution, so the turn stays open for the steering message the CLI holds and
 * ends with its answer.
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/claude/claudeMapSessionEvents.ts#L568-L577
 */
it('opens no turn for a steering message the CLI holds when its turn stops at a limit', async () => {
  const { session, chat, before } = await opened();
  // The probe sent the steering message as the tool's result arrived, which is the turn's last round.
  const [first, rest] = splitAfter(fixture('claude-failed-steer.jsonl'), (frame) => frame.type === 'user');
  const [failed, answered] = splitAfter(rest, (frame) => frame.type === 'result');
  session.sendMessage(LIMITED, SLEEP_DONE_TEXT);
  await settle();
  sdk.push(...first);
  await settle();
  expect(session.sendSteeringMessage?.({ id: 's-limit', text: BETA_TEXT })).toBe(true);
  await settle();
  const steered = await lastSent();
  sdk.push(...renamed(failed, AFTER_LIMIT, steered));
  await settle();
  sdk.push(...renamed(answered, AFTER_LIMIT, steered));
  await settle();

  expect(chat.filter((one) => one.type === 'chat/error')).toEqual([]);
  expect(chat.filter((one) => one.type === 'chat/turnComplete').map((one) => one.turnId)).toEqual([LIMITED]);
  expect(chat.filter((one) => one.type === 'chat/turnStarted').map((one) => one.turnId)).toEqual([LIMITED]);
  expect(history(replayed(before, chat).turns as Bag[])).toEqual([
    [LIMITED, 'complete', SLEEP_DONE_TEXT, 'user', [`steer: ${BETA_TEXT}`, 'BETA']],
  ]);
  // The CLI owes nothing once it has answered the message, so a turn sent now goes out.
  expect(hostSends(session, GAMMA, GAMMA_TEXT)).toBe(true);
  await settle();
  await vi.waitFor(() => { expect(sdk.handed.map((one) => one.uuid)).toEqual([LIMITED, steered, GAMMA]); }, { timeout: 10_000 });
});

/*
 * A steering message sent through the host to a turn that runs a tool call.
 *
 * The host's `handSteering` gives the pending message to the session, which
 * hands the CLI the message at once: the capture of the bundled CLI 2.1.325
 * (`claude-steer-tool-call-2-1-325.jsonl`) shows the CLI never holds a
 * `priority: 'now'` message until the turn ends, it preempts. So a message
 * still waiting for the turn's result was held before the CLI.
 */
it('hands the CLI a steering message the host holds for a turn at its tool call', async () => {
  sdk.reset();
  const { claude } = await import('../src/claude.js');
  const { createHost } = await import('../../sdk/src/host.js');
  const dir = mkdtempSync(join(tmpdir(), 'ahpd-steer-host-'));
  const host = createHost({ path: dir, agents: [claude({ paths: [dir] })] });
  const client = host.accept({ send: () => {}, notify: () => {}, request: async () => ({}), answered: () => {}, close: () => {} } as never);
  await client.handle({ method: 'initialize', params: { clientId: 'steer', protocolVersions: ['0.9.0'] } });
  const uri = 'ahp-session:/steer-host';
  await client.handle({ method: 'createSession', params: { channel: uri, provider: 'claude', workingDirectory: dir } });
  const opened = await client.handle({ method: 'subscribe', params: { channel: uri } }) as { snapshot: { state: { defaultChat: string } } };
  const chatUri = opened.snapshot.state.defaultChat;
  await client.handle({ method: 'subscribe', params: { channel: chatUri } });

  const TURN = '63ae2f36-36e1-4397-b47d-abad29bf0290';
  const STEER = 'eee4ba54-4a65-4255-aaf9-66d69c71fd9a';
  const [first, rest] = splitAfter(fixture('claude-steer-tool-call-2-1-325.jsonl'), isToolCall);
  void client.handle({
    method: 'dispatchAction',
    params: { channel: chatUri, clientSeq: 1, action: { type: 'chat/turnStarted', turnId: TURN, startedAt: new Date().toISOString(), message: { text: SLEEP_DONE_TEXT, origin: { kind: 'user' } } } },
  });
  await settle(100);
  sdk.push(...first);
  await settle(100);
  await client.handle({
    method: 'dispatchAction',
    params: { channel: chatUri, clientSeq: 2, action: { type: 'chat/pendingMessageSet', kind: 'steering', id: STEER, message: { text: BETA2_TEXT, origin: { kind: 'user' } } } },
  });
  await settle(100);

  // The turn has not ended, and the CLI was handed the steering message under its id.
  expect(sdk.handed.map((one) => one.uuid)).toEqual([TURN, STEER]);

  // The CLI preempts the turn and answers the steer: all of it is one turn, ended at the steer's result.
  sdk.push(...rest);
  await settle(100);
  const state = ((await client.handle({ method: 'subscribe', params: { channel: chatUri } })) as { snapshot: { state: Bag } }).snapshot.state;
  const turns = (state.turns as Bag[]) ?? [];
  expect(turns.map((one) => [one.id, one.state])).toEqual([[TURN, 'complete']]);
  expect(state.activeTurn).toBeUndefined();
  expect(state.steeringMessage).toBeUndefined();
});

/*
 * A steering message sent through the host to a turn that runs a tool call.
 *
 * The host's `handSteering` gives the pending message to the session, which
 * hands the CLI the message at once: the capture of the bundled CLI 2.1.325
 * (`claude-steer-tool-call-2-1-325.jsonl`) shows the CLI never holds a
 * `priority: 'now'` message until the turn ends, it preempts. So a message
 * still waiting for the turn's result was held before the CLI.
 */
it('hands the CLI a steering message the host holds for the second turn of a session', async () => {
  sdk.reset();
  const { claude } = await import('../src/claude.js');
  const { createHost } = await import('../../sdk/src/host.js');
  const dir = mkdtempSync(join(tmpdir(), 'ahpd-steer-host-'));
  const host = createHost({ path: dir, agents: [claude({ paths: [dir] })] });
  const client = host.accept({ send: () => {}, notify: () => {}, request: async () => ({}), answered: () => {}, close: () => {} } as never);
  await client.handle({ method: 'initialize', params: { clientId: 'steer', protocolVersions: ['0.9.0'] } });
  const uri = 'ahp-session:/steer-host-two';
  await client.handle({ method: 'createSession', params: { channel: uri, provider: 'claude', workingDirectory: dir } });
  const opened = await client.handle({ method: 'subscribe', params: { channel: uri } }) as { snapshot: { state: { defaultChat: string } } };
  const chatUri = opened.snapshot.state.defaultChat;
  await client.handle({ method: 'subscribe', params: { channel: chatUri } });

  const ONE = '11111111-2222-4333-8444-555555555555';
  const TURN = '63ae2f36-36e1-4397-b47d-abad29bf0290';
  const STEER = 'eee4ba54-4a65-4255-aaf9-66d69c71fd9a';
  const [first, rest] = splitAfter(fixture('claude-steer-tool-call-2-1-325.jsonl'), isToolCall);
  void client.handle({
    method: 'dispatchAction',
    params: { channel: chatUri, clientSeq: 9, action: { type: 'chat/turnStarted', turnId: ONE, startedAt: new Date().toISOString(), message: { text: ALPHA_TEXT, origin: { kind: 'user' } } } },
  });
  await settle(100);
  sdk.push({ type: 'result', subtype: 'success', is_error: false, duration_ms: 1, stop_reason: 'end_turn', user_message_uuids: [ONE] });
  await settle(100);
  void client.handle({
    method: 'dispatchAction',
    params: { channel: chatUri, clientSeq: 1, action: { type: 'chat/turnStarted', turnId: TURN, startedAt: new Date().toISOString(), message: { text: SLEEP_DONE_TEXT, origin: { kind: 'user' } } } },
  });
  await settle(100);
  sdk.push(...first);
  await settle(100);
  await client.handle({
    method: 'dispatchAction',
    params: { channel: chatUri, clientSeq: 2, action: { type: 'chat/pendingMessageSet', kind: 'steering', id: STEER, message: { text: BETA2_TEXT, origin: { kind: 'user' } } } },
  });
  await settle(100);

  // The turn has not ended, and the CLI was handed the steering message under its id.
  expect(sdk.handed.map((one) => one.uuid)).toEqual([ONE, TURN, STEER]);

  // The CLI preempts the turn and answers the steer: all of it is one turn, ended at the steer's result.
  sdk.push(...rest);
  await settle(100);
  const state = ((await client.handle({ method: 'subscribe', params: { channel: chatUri } })) as { snapshot: { state: Bag } }).snapshot.state;
  const turns = (state.turns as Bag[]) ?? [];
  expect(turns.map((one) => [one.id, one.state])).toEqual([[ONE, 'complete'], [TURN, 'complete']]);
  expect(state.activeTurn).toBeUndefined();
  expect(state.steeringMessage).toBeUndefined();
});


/*
 * The same at the first text delta, where the CLI 2.1.325 aborts the stream.
 *
 * The host's `handSteering` gives the pending message to the session, which
 * hands the CLI the message at once: the capture of the bundled CLI 2.1.325
 * (`claude-steer-first-delta-2-1-325.jsonl`) shows the CLI never holds a
 * `priority: 'now'` message until the turn ends, it preempts. So a message
 * still waiting for the turn's result was held before the CLI.
 */
it('hands the CLI a steering message the host holds for a turn at its first text delta', async () => {
  sdk.reset();
  const { claude } = await import('../src/claude.js');
  const { createHost } = await import('../../sdk/src/host.js');
  const dir = mkdtempSync(join(tmpdir(), 'ahpd-steer-host-d-'));
  const host = createHost({ path: dir, agents: [claude({ paths: [dir] })] });
  const client = host.accept({ send: () => {}, notify: () => {}, request: async () => ({}), answered: () => {}, close: () => {} } as never);
  await client.handle({ method: 'initialize', params: { clientId: 'steer', protocolVersions: ['0.9.0'] } });
  const uri = 'ahp-session:/steer-host-delta';
  await client.handle({ method: 'createSession', params: { channel: uri, provider: 'claude', workingDirectory: dir } });
  const opened = await client.handle({ method: 'subscribe', params: { channel: uri } }) as { snapshot: { state: { defaultChat: string } } };
  const chatUri = opened.snapshot.state.defaultChat;
  await client.handle({ method: 'subscribe', params: { channel: chatUri } });

  const TURN = '3500e740-9ade-43ef-90f4-76a1d572c999';
  const STEER = '95b3d8db-5dfe-4c0b-87ff-71be5dca5b60';
  const [first, rest] = splitAfter(fixture('claude-steer-first-delta-2-1-325.jsonl'), isDelta);
  void client.handle({
    method: 'dispatchAction',
    params: { channel: chatUri, clientSeq: 1, action: { type: 'chat/turnStarted', turnId: TURN, startedAt: new Date().toISOString(), message: { text: ALPHA_TEXT, origin: { kind: 'user' } } } },
  });
  await settle(100);
  sdk.push(...first);
  await settle(100);
  await client.handle({
    method: 'dispatchAction',
    params: { channel: chatUri, clientSeq: 2, action: { type: 'chat/pendingMessageSet', kind: 'steering', id: STEER, message: { text: BETA_TEXT, origin: { kind: 'user' } } } },
  });
  await settle(100);

  // The turn has not ended, and the CLI was handed the steering message under its id.
  expect(sdk.handed.map((one) => one.uuid)).toEqual([TURN, STEER]);

  // The CLI preempts the turn and answers the steer: all of it is one turn, ended at the steer's result.
  sdk.push(...rest);
  await settle(100);
  const state = ((await client.handle({ method: 'subscribe', params: { channel: chatUri } })) as { snapshot: { state: Bag } }).snapshot.state;
  const turns = (state.turns as Bag[]) ?? [];
  expect(turns.map((one) => [one.id, one.state])).toEqual([[TURN, 'complete']]);
  expect(state.activeTurn).toBeUndefined();
  expect(state.steeringMessage).toBeUndefined();
});

/** A host with the Claude agent and one chat, and a way to dispatch to it. */
async function hosted(name: string) {
  sdk.reset();
  const { claude } = await import('../src/claude.js');
  const { createHost } = await import('../../sdk/src/host.js');
  const dir = mkdtempSync(join(tmpdir(), 'ahpd-steer-host-'));
  const host = createHost({ path: dir, agents: [claude({ paths: [dir] })] });
  const client = host.accept({ send: () => {}, notify: () => {}, request: async () => ({}), answered: () => {}, close: () => {} } as never);
  await client.handle({ method: 'initialize', params: { clientId: 'steer', protocolVersions: ['0.9.0'] } });
  const uri = `ahp-session:/${name}`;
  await client.handle({ method: 'createSession', params: { channel: uri, provider: 'claude', workingDirectory: dir } });
  const opened = await client.handle({ method: 'subscribe', params: { channel: uri } }) as { snapshot: { state: { defaultChat: string } } };
  const chatUri = opened.snapshot.state.defaultChat;
  await client.handle({ method: 'subscribe', params: { channel: chatUri } });
  let seq = 0;
  const dispatch = (action: Bag) => client.handle({ method: 'dispatchAction', params: { channel: chatUri, clientSeq: ++seq, action } });
  const state = async (): Promise<Bag> => ((await client.handle({ method: 'subscribe', params: { channel: chatUri } })) as { snapshot: { state: Bag } }).snapshot.state;
  return {
    state,
    start: (turnId: string, text: string) => { void dispatch({ type: 'chat/turnStarted', turnId, startedAt: new Date().toISOString(), message: { text, origin: { kind: 'user' } } }); },
    steer: async (id: string, text: string) => { await dispatch({ type: 'chat/pendingMessageSet', kind: 'steering', id, message: { text, origin: { kind: 'user' } } }); },
  };
}

/*
 * A steering message pushed at `message_start`, before the model wrote anything.
 *
 * The CLI 2.1.325 aborts the request, and its first result is an
 * `error_during_execution` with `terminal_reason: aborted_streaming` that names
 * the turn's prompt. The steering message is with the CLI, so that result ends
 * nothing and shows nothing, as a `success` result of the same abort ends
 * nothing; the turn ends at the result that names the steering message.
 */
it('keeps the turn open through the error result of a steering preempt before the model wrote anything', async () => {
  const live = await hosted('steer-start');
  const TURN = '276e5653-eacc-4ccc-a758-e844c30c59ae';
  const STEER = '8069a7d8-b22c-4b05-b780-de7f2da81a8b';
  const [first, rest] = splitAfter(fixture('claude-steer-message-start-2-1-325.jsonl'), (frame) => frame.type === 'stream_event' && (frame.event as Bag).type === 'message_start');
  live.start(TURN, ALPHA_TEXT);
  await settle(100);
  sdk.push(...first);
  await settle(100);
  await live.steer(STEER, BETA_TEXT);
  await settle(100);
  expect(sdk.handed.map((one) => one.uuid)).toEqual([TURN, STEER]);

  const result = rest.findIndex((frame) => frame.type === 'result');
  sdk.push(...rest.slice(0, result + 1));
  await settle(100);
  // The abort ended nothing, and said nothing.
  const during = await live.state();
  expect((during.activeTurn as Bag | undefined)?.id).toBe(TURN);
  expect(JSON.stringify(during)).not.toContain('ede_diagnostic');

  sdk.push(...rest.slice(result + 1));
  await settle(100);
  const state = await live.state();
  const turns = (state.turns as Bag[]) ?? [];
  expect(turns.map((one) => [one.id, one.state])).toEqual([[TURN, 'complete']]);
  expect(JSON.stringify(turns)).not.toContain('"kind":"error"');
  expect(state.activeTurn).toBeUndefined();
});

it('still fails the turn on an error result that is no steering preempt', async () => {
  const live = await hosted('steer-error');
  const TURN = '276e5653-eacc-4ccc-a758-e844c30c59ae';
  live.start(TURN, ALPHA_TEXT);
  await settle(100);
  sdk.push({ type: 'result', subtype: 'error_during_execution', is_error: true, terminal_reason: 'aborted_streaming', errors: ['boom'], user_message_uuids: [TURN] });
  await settle(100);
  const turns = ((await live.state()).turns as Bag[]) ?? [];
  expect(turns.map((one) => [one.id, one.state])).toEqual([[TURN, 'error']]);
});

/*
 * A turn whose CLI runs a command of its own for a background task's
 * notification. The command's `result` names no prompt, and it must not end the
 * host's turn, which would make the session decline every steering message
 * until the CLI's real end.
 */
it('keeps the turn open through a result that names no prompt, and hands the CLI a steer after it', async () => {
  const live = await hosted('steer-background');
  const TURN = '1d4cb0b7-81c5-4122-9498-431be2c0ae6d';
  const STEER = '98cbe69a-d2c0-4c61-9176-44186ba64471';
  const frames = fixture('claude-steer-background-2-1-325.jsonl');
  const [first] = splitAfter(frames, isToolCall);
  const notification = frames.slice(frames.findIndex((frame, at) => at > 57 && frame.type === 'system' && frame.subtype === 'init'));
  live.start(TURN, SLEEP_DONE_TEXT);
  await settle(100);
  sdk.push(...first);
  await settle(100);
  sdk.push(...notification);
  await settle(100);
  expect(((await live.state()).activeTurn as Bag | undefined)?.id).toBe(TURN);

  await live.steer(STEER, BETA_TEXT);
  await settle(100);
  expect(sdk.handed.map((one) => one.uuid)).toEqual([TURN, STEER]);
});

/*
 * A command the CLI runs of its own while no turn of the host's is open, such
 * as its answer to a background task's notification. The host shows it as a
 * turn of its own, and that turn ends at the command's result, which names no
 * prompt: only a result inside a host turn that still waits on its own prompt
 * is skipped. Before, the turn stayed open for good and the session read busy.
 */
it('ends a turn the CLI opened for its own command at that command\'s result', async () => {
  const live = await hosted('cli-own-turn');
  const TURN = '1d4cb0b7-81c5-4122-9498-431be2c0ae6d';
  const frames = fixture('claude-steer-background-2-1-325.jsonl');
  const endOfTurn = frames.findIndex((frame) => frame.type === 'result') + 1;
  const own = frames.slice(frames.findIndex((frame, at) => at > 57 && frame.type === 'system' && frame.subtype === 'init'));
  live.start(TURN, SLEEP_DONE_TEXT);
  await settle(100);
  sdk.push(...frames.slice(0, endOfTurn));
  await settle(100);
  expect((await live.state()).activeTurn).toBeUndefined();

  // The task's end, said while no turn is open, so the CLI's command opens one as its notice.
  const notice = frames.find((frame) => frame.type === 'system' && frame.subtype === 'task_notification');
  sdk.push(...(notice === undefined ? [] : [notice]), ...own);
  await settle(100);
  const state = await live.state();
  expect(state.activeTurn).toBeUndefined();
  const turns = (state.turns as Bag[]) ?? [];
  expect(turns).toHaveLength(2);
  expect(turns[1]?.state).toBe('complete');
});
