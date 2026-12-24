import { createServer } from 'node:http';
import { once } from 'node:events';
import { botChatAgent } from '../src/chat.js';
import type { Start } from '@ahpd/sdk';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { memoryRecords } from '../../sdk/src/resources/records.js';
import { backSessions, currentBacks, frontSessions, frontsOf, sessionsOf } from '../src/names.js';
import { botStore } from '../src/store.js';
import { botWake } from '../src/wake.js';
import { checkRecord } from '../src/record.js';
import type { ChatMessage, TurnHandle } from '../src/chat.js';
import type { AgentChange, BotSessions, WakeSeams } from '../src/wake.js';
import type { BotRecord } from '../src/record.js';
import type { Bag } from '../../sdk/src/types/common.js';
import type { ChatRequest } from '../../sdk/src/types/plugin.js';
import type { Owner } from '../../sdk/src/types/usage.js';

/*
 * A message said to a bot wakes the Back chat of its Front.
 *
 * What is checked here is the road between the two chats of one session: the
 * Back chat found by its `tool` origin, or started there and made by the Front
 * turn's `subagent` call, the turn the message becomes in it, and the Front turn
 * left open while it is answered. Nothing is refused here, so nothing ends a
 * Front turn but a notice naming a cause.
 *
 * The host's own halves are stubs: what starts a chat, what reads a session's
 * chats and a chat's turn, and what carries an action are all the plugin's, and
 * `plugin.ts` is where those are real. What the wake decides is the order they
 * happen in, and that is what these cases watch.
 */

/** The session every case below talks in, as this host holds it. */
const CHAT = 'bot-chat:/one';

/** The person of that session, whose talk it is. */
const PERSON: Owner = 'user:ana';

/**
 * Where the bots work in these cases.
 *
 * A real, empty folder, because a wake writes the bot's files before it starts
 * the Back and a folder nothing may write is a wake these cases would be
 * measuring for the wrong reason.
 */
const WORKSPACE = mkdtempSync(join(tmpdir(), 'ahpd-bot-wake-'));

/** One bot, as the store holds it. */
const bot = (over: Partial<BotRecord> = {}): BotRecord => ({
  id: 'backer',
  name: 'Backer',
  labels: [],
  body: 'robot',
  color: 'red',
  provider: 'base',
  workspace: WORKSPACE,
  owner: 'user:soft',
  createdAt: '2026-10-16T00:00:00.000Z',
  updatedAt: '2026-10-16T00:00:00.000Z',
  ...over,
});

/** The Front: the session's default chat, which a message names as the one it came from. */
const MAIN = 'ahp-chat:/main';

/** The Back chat the first start mints. */
const BACK = 'ahp-chat:/back-1';

/** One message in a Front, as `chat.ts` hands the plugin one. */
const message = (turnId: string, text: string, session = CHAT, chat = MAIN): ChatMessage => ({ session, chat, bot: 'backer', turnId, text });

/**
 * The text a woken message carries: the context block, one blank line, then
 * the person's own words. What is in the block, and what the Front shows, is
 * `bot-context.test.ts`; here it is only in the way of the words.
 */
const carrying = (said: string, main = MAIN): RegExp =>
  new RegExp(`^<context>\\nmain chat: ${main}\\nthis chat: agent-host-session://bot-chat/[^\\n]+\\nfrom: ana\\ntime: [^\\n]+\\n</context>\\n\\n${said}$`);

/** A handle over a Front turn, and what was said through it. */
interface Recorded {
  handle: TurnHandle;
  /** What the turn was answered with. */
  replies: string[];
  /** What a post added to the turn, which leaves it open. */
  posts: string[];
  /** What the turn was ended with instead of an answer. */
  notices: string[];
  /** One entry per ending, which is the only way a handle says it was used. */
  endings: string[];
  /** What the turn failed with. */
  failures: string[];
  /** The `subagent` calls the turn showed: the chat, the title and the call id. */
  calls: { chat: string; title: string; toolCallId?: string }[];
  /**
   * The steers said to be sent on and those taken out, by the Front's ids, and
   * whether the turn they went into has ended, which hands a steer back.
   */
  steering: { sent: string[]; consumed: string[]; ended: boolean };
}

const turn = (): Recorded => {
  const replies: string[] = [];
  const posts: string[] = [];
  const notices: string[] = [];
  const endings: string[] = [];
  const failures: string[] = [];
  const calls: Recorded['calls'] = [];
  const steering = { sent: [] as string[], consumed: [] as string[], ended: false };
  const handle: TurnHandle = {
    complete: (text) => {
      if (text === undefined) endings.push('ended');
      else replies.push(text);
    },
    responsePart: (text) => { posts.push(text); },
    notice: (text) => { notices.push(text); },
    fail: (message) => { failures.push(message); },
    subagent: (chat, title, toolCallId) => { calls.push({ chat, title, ...(toolCallId === undefined ? {} : { toolCallId }) }); },
    steeringSent: (id) => {
      if (steering.ended) return false;
      steering.sent.push(id);
      return true;
    },
    steeringConsumed: (id) => { steering.consumed.push(id); },
  };
  return { handle, replies, posts, notices, endings, failures, calls, steering };
};

/** One chat of a session, as its state lists it. */
type Listed = { resource: string; origin?: Bag };

/**
 * A wake over one host, with everything the host owns stubbed.
 *
 * The collections and the store are real. The sessions' chats are a map that a
 * start adds a chat to with the origin it asked for, `backChat` reads a Back off
 * the same map by that origin, and `send` records what it was asked to carry
 * rather than carrying it.
 *
 * `seeded` is what an earlier daemon left: Front rows and the rows of the Back
 * sessions it started, which say whose bot a session is.
 * `users: false` is a host with no users directory, which records no session's
 * owner.
 */
async function sitting(
  record: BotRecord = bot(),
  mayUse?: (owner: Owner, provider: string | undefined) => boolean,
  seeded: { fronts?: string[]; backs?: string[]; users?: boolean } = {},
  agentChange: AgentChange = 'new',
  /** The plugin's option, the sessions nobody watches, and the refusal of a start that names a mode its agent does not offer. */
  modes: { option?: string; unwatched?: string[]; refuseConfig?: string } = {},
  /** Seams a case adds, given the chats of each session. */
  more: (chats: Map<string, Listed[]>) => Partial<WakeSeams> = () => ({}),
) {
  const records = memoryRecords();
  const store = botStore(
    await records.collection('bots', { body: 'instructions' }),
    await records.collection('bots-gone'),
    () => {},
  );
  await store.put(record);
  const backsRows = await records.collection(sessionsOf(record.id));
  const backs = backSessions(() => backsRows);
  const frontsRows = await records.collection(frontsOf(record.id));
  const fronts = frontSessions(() => frontsRows);

  /** The chats of each session, by the session's URI. */
  const chats = new Map<string, Listed[]>([[CHAT, [{ resource: MAIN, origin: { kind: 'user' } }]]]);
  /** Whose each session is: a URI absent here is one this host no longer has. */
  const owners = new Map<string, Owner>([[CHAT, PERSON]]);
  /** The turn running in a Back chat, where a case names one. */
  const running = new Map<string, string>();
  const posts = new Map<string, string[]>();
  const starts: { session: string; wanted: ChatRequest }[] = [];
  const sent: { channel: string; action: Bag }[] = [];
  const problems: string[] = [];
  /** What the reader answered for the session while a start was still running. */
  const during: (Record<string, string> | undefined)[] = [];
  /** What a start is refused with, where the host refuses one. */
  let startRefusal: string | undefined;
  /** What a held start waits on, for a case that acts while one is still running. */
  let held: Promise<void> | undefined;
  /** What a send is refused with, where the host refuses one. */
  let sendRefusal: string | undefined;
  /** What a held send waits on, for a case that acts while one is on its way. */
  let sendHeld: Promise<void> | undefined;
  let minted = 0;

  for (const session of seeded.fronts ?? []) await fronts.put(record.id, 'ana', session);
  for (const session of seeded.backs ?? []) await backs.put(record.id, 'ana', 'work', session);

  const sessions: BotSessions = { owner: async (uri) => owners.get(uri), hasUsers: seeded.users ?? true };

  const currentRows = await memoryRecords().collection('backs');
  const wake = botWake({
    store,
    fronts,
    backs,
    sessions,
    // What a first wake writes into the folder: the real plugin fills the
    // template, and these cases are about the message rather than the file.
    agents: async (one) => `# ${one.name}\n`,
    current: currentBacks(() => currentRows),
    backChat: async (session, front, named) => (chats.get(session) ?? [])
      .find((one) => one.origin?.['kind'] === 'tool' && one.origin['chat'] === front && (named === undefined || one.resource === named))?.resource,
    startChat: async (session, wanted) => {
      if (startRefusal !== undefined) throw new Error(startRefusal);
      // The host's refusal of a mode the agent the Back runs on does not offer.
      if (modes.refuseConfig !== undefined && wanted.config !== undefined) throw new Error(modes.refuseConfig);
      starts.push({ session, wanted });
      // Asked the way the host asks it at the first tool list, with the start
      // still running.
      during.push(wake.bindings(session));
      if (held !== undefined) await held;
      minted += 1;
      const uri = `ahp-chat:/back-${minted}`;
      chats.set(session, [...chats.get(session) ?? [], { resource: uri, ...(wanted.origin === undefined ? {} : { origin: wanted.origin }) }]);
      return uri;
    },
    look: async (chat) => {
      const turn = running.get(chat);
      return { chat, posts: posts.get(chat) ?? [], ...(turn === undefined ? {} : { turn }) };
    },
    send: async (channel, action) => {
      sent.push({ channel, action });
      const refusal = sendRefusal, pause = sendHeld;
      sendHeld = undefined;
      if (pause !== undefined) await pause;
      return refusal;
    },
    ...(mayUse === undefined ? {} : { mayUse }),
    ...(modes.unwatched === undefined ? {} : { watched: (session: string) => !modes.unwatched?.includes(session) }),
    problem: (line) => { problems.push(line); },
    ...more(chats),
  }, 'post', 'text', agentChange, modes.option);

  return {
    wake, current: currentBacks(() => currentRows), backs, fronts, starts, sent, problems, running, posts, store, during, chats, owners,
    refuseStart: (line: string) => { startRefusal = line; },
    /** Hold every start from here, and answer with what lets them go. */
    holdStart: (): (() => void) => {
      let go = (): void => {};
      held = new Promise<void>((resolve) => { go = () => { resolve(); }; });
      return go;
    },
    refuseSend: (line: string | undefined) => { sendRefusal = line; },
    /** Hold every send from here, and answer with what lets them go. */
    holdSend: (): (() => void) => {
      let go = (): void => {};
      sendHeld = new Promise<void>((resolve) => { go = () => { resolve(); }; });
      return go;
    },
  };
}

it('starts a Back chat in the Front\'s session on the bot\'s provider and model, made by the Front turn\'s subagent call', async () => {
  const one = await sitting(bot({ provider: 'claude', model: 'claude-sonnet-5' }));
  const said = turn();

  await one.wake.woken(message('t1', 'hello'), said.handle);

  expect(one.starts).toHaveLength(1);
  const { session, wanted } = one.starts[0]!;
  expect(session).toBe(CHAT);
  expect(wanted).toMatchObject({
    provider: 'claude',
    model: 'claude-sonnet-5',
    title: '@main/backer/ana',
    // `post_message` is opt-in, so a chat that does not name it is never
    // offered it; the bot tools are the bot's to name, and it names none.
    tools: ['post_message', 'send_message'],
    origin: { kind: 'tool', chat: MAIN },
  });
  // The origin names the call the Front turn shows, which links the Back.
  const origin = wanted.origin as { toolCallId: string };
  expect(said.calls).toEqual([{ chat: BACK, title: 'Backer', toolCallId: origin.toolCallId }]);
});

it('starts a Back on the bot\'s preset alone, and on the host\'s default where the bot names no agent', async () => {
  // A preset is a session whose backend and settings are already decided, so it
  // wins over the provider and the model rather than sitting beside them.
  const preset = await sitting(bot({ preset: 'loud', provider: 'claude', model: 'claude-sonnet-5' }));
  await preset.wake.woken(message('t1', 'hello'), turn().handle);
  expect(preset.starts[0]?.wanted.provider).toBe('loud');
  expect(preset.starts[0]?.wanted).not.toHaveProperty('model');

  // A bot that names no backend says nothing about one: the host runs the chat
  // on its default agent.
  const quiet = { ...bot() };
  delete quiet.provider;
  const none = await sitting(quiet);
  await none.wake.woken(message('t1', 'hello'), turn().handle);
  expect(none.starts[0]?.wanted).not.toHaveProperty('provider');
});

it('refuses a wake whose record, edited by hand, names bot-chat as its agent', async () => {
  const one = await sitting(bot({ provider: 'bot-chat' }));
  const said = turn();

  await one.wake.woken(message('t1', 'hello'), said.handle);

  expect(one.starts).toEqual([]);
  expect(said.failures).toEqual(['Backer was not woken: A bot cannot run on bot-chat, the agent people talk to it through.']);
});

it('refuses a wake whose record names an agent the bot\'s owner may not use', async () => {
  // The owner asked about is the bot's, `user:soft`, and not the `user:ana` who
  // is talking: a chat the host starts for the person would otherwise reach an
  // agent only the bot's owner can be refused.
  const asked: Owner[] = [];
  const one = await sitting(bot({ provider: 'theirs' }), (owner, provider) => {
    asked.push(owner);
    return provider !== 'theirs';
  });
  const said = turn();

  await one.wake.woken(message('t1', 'hello'), said.handle);

  expect(asked).toEqual(['user:soft']);
  expect(one.starts).toEqual([]);
  expect(one.sent).toEqual([]);
  expect(said.failures).toEqual(['Backer was not woken: No provider called theirs']);
  expect(said.notices).toEqual([]);
});

it('starts a Back chat on the first message, and says the second in it', async () => {
  const one = await sitting();
  const first = turn();
  await one.wake.woken(message('t1', 'hello'), first.handle);

  expect(one.starts).toHaveLength(1);
  expect(one.sent).toMatchObject([{
    channel: BACK,
    action: { type: 'chat/pendingMessageSet', kind: 'queued', message: { text: carrying('hello') } },
  }]);
  // The message in the Back is the wake's own entry, not the Front's turn.
  expect(typeof one.sent[0]?.action['id']).toBe('string');
  expect(one.sent[0]?.action['id']).not.toBe('t1');
  // No Back session row is written: the Back is found by its origin.
  expect(await one.backs.sessions('backer')).toEqual([]);
  // And the Front turn is held open, waiting on the Back that was woken.
  expect(one.wake.main(BACK)).toMatchObject({ session: CHAT, turnId: 't1', chat: BACK });

  const second = turn();
  await one.wake.woken(message('t2', 'and again'), second.handle);

  expect(one.starts).toHaveLength(1);
  expect(one.sent[1]).toMatchObject({ channel: BACK, action: { kind: 'queued', message: { text: carrying('and again') } } });
  // What the second message waits on is the second turn.
  expect(one.wake.main(BACK)).toMatchObject({ turnId: 't2', handle: second.handle });
  expect([...first.notices, ...second.notices]).toEqual([]);
  expect([...first.endings, ...second.endings]).toEqual([]);
});

it('continues the Back chat a session already has, found by its origin', async () => {
  const one = await sitting();
  // The Back an earlier talk started, which a restart leaves in the session.
  one.chats.set(CHAT, [
    { resource: MAIN, origin: { kind: 'user' } },
    { resource: 'ahp-chat:/before', origin: { kind: 'tool', chat: MAIN, toolCallId: 'call-before' } },
  ]);

  await one.wake.woken(message('t1', 'hello'), turn().handle);

  expect(one.starts).toEqual([]);
  expect(one.sent[0]?.channel).toBe('ahp-chat:/before');
  expect(one.wake.main('ahp-chat:/before')).toMatchObject({ session: CHAT, turnId: 't1' });
});

it('starts one Back for two Fronts\' messages each, and one for two messages that arrive together', async () => {
  const one = await sitting();
  const release = one.holdStart();
  const a = one.wake.woken(message('t1', 'one'), turn().handle);
  const b = one.wake.woken(message('t2', 'two'), turn().handle);
  await new Promise((done) => { setTimeout(done, 5); });
  release();
  await Promise.all([a, b]);
  expect(one.starts).toHaveLength(1);

  // A second Front of the same session, such as a webhook's thread, has a Back
  // of its own.
  one.chats.set(CHAT, [...one.chats.get(CHAT)!, { resource: 'ahp-chat:/thread', origin: { kind: 'user' } }]);
  await one.wake.woken(message('t3', 'three', CHAT, 'ahp-chat:/thread'), turn().handle);
  expect(one.starts).toHaveLength(2);
  expect(one.starts[1]?.wanted.origin).toMatchObject({ kind: 'tool', chat: 'ahp-chat:/thread' });
});

/*
 * The Back is handed the person's message as the reference Agents window sends
 * a message from one session into another: queued, an agent's, naming the
 * session and the chat it came from, and with no model, agent or attachments,
 * so the Back's defaults apply.
 * https://github.com/microsoft/vscode/blob/a4e689ae13ef7a1fe9b515656b51c9be7c274294/src/vs/sessions/contrib/remoteSessions/browser/remoteSessionMessageRouter.ts#L271-L282
 * https://github.com/microsoft/agent-host-protocol/blob/v1.0.0/types/channels-chat/state.ts#L810-L827
 */
it('hands the Back the words as an agent\'s queued message that names the Front', async () => {
  const one = await sitting();
  await one.wake.woken(message('t1', 'read this'), turn().handle);
  const action = one.sent[0]?.action ?? {};
  expect(action).toMatchObject({
    type: 'chat/pendingMessageSet',
    kind: 'queued',
    message: {
      text: carrying('read this'),
      origin: { kind: 'agent' },
      _meta: { 'vscode.chat.delegation': { sourceSession: CHAT, sourceChat: MAIN } },
    },
  });
  expect(Object.keys(action['message'] as Record<string, unknown>).sort()).toEqual(['_meta', 'origin', 'text']);
});

/*
 * A second message into the Front turn that the person did not steer is sent
 * the same way, and waits in the Back behind its running turn: the Front turn
 * is answered by the turn the last message becomes, not by the one in front.
 */
it('answers the Front turn with the turn its last message became', async () => {
  const one = await sitting();
  const said = turn();
  await one.wake.woken(message('t1', 'hello'), said.handle);
  const first = String(one.sent[0]?.action['id']);
  one.wake.taken(BACK, 'r1', first);

  await one.wake.woken(message('t1', 'stop that'), said.handle);
  const second = one.sent[1]?.action ?? {};
  expect(second).toMatchObject({ type: 'chat/pendingMessageSet', kind: 'queued', message: { text: carrying('stop that') } });
  expect(second['id']).not.toBe(first);

  one.wake.finished(BACK, 'the first answer');
  expect(said.replies).toEqual([]);
  expect(one.wake.main(BACK)).toMatchObject({ turnId: 't1', handle: said.handle });

  one.wake.taken(BACK, 'r2', String(second['id']));
  one.wake.finished(BACK, 'the second answer');
  expect(said.replies).toEqual(['the second answer']);
  expect(said.notices).toEqual([]);
});

it('steers the Back turn with a message steered into the Front turn', async () => {
  const one = await sitting();
  const said = turn();
  await one.wake.woken(message('t1', 'count to 30'), said.handle);
  one.wake.taken(BACK, 'r1', String(one.sent[0]?.action['id']));

  await one.wake.woken({ ...message('t1', 'stop at 10'), steering: 's1' }, said.handle);
  expect(one.sent[1]?.action).toMatchObject({
    type: 'chat/pendingMessageSet',
    kind: 'steering',
    message: {
      text: carrying('stop at 10'),
      origin: { kind: 'agent' },
      _meta: { 'vscode.chat.delegation': { sourceSession: CHAT, sourceChat: MAIN } },
    },
  });
  expect(said.steering.sent).toEqual(['s1']);
  expect(said.steering.consumed).toEqual(['s1']);

  one.wake.finished(BACK, 'stopped at 10');
  expect(said.replies).toEqual(['stopped at 10']);
  expect(said.notices).toEqual([]);
});

it('sends nothing of a steer whose Front turn ended on its way', async () => {
  const one = await sitting();
  const said = turn();
  await one.wake.woken(message('t1', 'hello'), said.handle);
  said.steering.ended = true;

  await one.wake.woken({ ...message('t1', 'stop that'), steering: 's1' }, said.handle);
  expect(one.sent).toHaveLength(1);
  expect(said.steering.consumed).toEqual([]);
  expect(one.wake.main(BACK)?.waiting.size).toBe(1);
});

/*
 * A steer the Back refuses is dropped, and the Front turn goes on waiting on
 * the work it already waited on, as VS Code's agents clear a steer whose
 * sending failed and its host leaves the turn alone (codexAgent.ts
 * L6817-L6837, queueDrainContribution.ts L218-L228 at 6b68d3fe).
 */
it('drops a steer the Back refuses, and the Front turn goes on', async () => {
  const one = await sitting();
  const said = turn();
  await one.wake.woken(message('t1', 'hello'), said.handle);
  one.wake.taken(BACK, 'r1', String(one.sent[0]?.action['id']));
  one.refuseSend('The chat is archived');

  await one.wake.woken({ ...message('t1', 'stop that'), steering: 's1' }, said.handle);
  expect(said.failures).toEqual([]);
  expect(said.steering.consumed).toEqual(['s1']);
  expect(one.problems).toEqual([`a steer of t1 in ${CHAT} was dropped: Backer was not woken: The chat is archived`]);
  expect(one.wake.main(BACK)).toMatchObject({ turnId: 't1', handle: said.handle });

  one.wake.finished(BACK, 'the first answer');
  expect(said.replies).toEqual(['the first answer']);
});

it('ends the Front turn as its Back turn ended, where a steer on its way meanwhile is refused', async () => {
  const one = await sitting();
  const said = turn();
  await one.wake.woken(message('t1', 'hello'), said.handle);
  one.wake.taken(BACK, 'r1', String(one.sent[0]?.action['id']));
  const release = one.holdSend();
  one.refuseSend('The chat is archived');

  const steered = one.wake.woken({ ...message('t1', 'stop that'), steering: 's1' }, said.handle);
  await new Promise((done) => { setTimeout(done, 5); });
  expect(one.sent).toHaveLength(2);
  one.wake.finished(BACK, 'the first answer');
  expect(said.replies).toEqual([]);

  release();
  await steered;
  expect(said.replies).toEqual(['the first answer']);
  expect(said.failures).toEqual([]);
  expect(said.steering.consumed).toEqual(['s1']);
  expect(one.wake.main(BACK)).toBeUndefined();
});

it('takes back a message still waiting in the Back when its Front turn is stopped', async () => {
  const one = await sitting();
  const said = turn();
  await one.wake.woken(message('t1', 'hello'), said.handle);
  const first = String(one.sent[0]?.action['id']);

  await one.wake.stopped(CHAT, 't1');

  expect(one.sent.at(-1)).toMatchObject({
    channel: BACK,
    action: { type: 'chat/pendingMessageRemoved', kind: 'queued', id: first },
  });
  expect(one.wake.main(BACK)).toMatchObject({ session: CHAT, turnId: 't1' });
});

/*
 * A stopped Front turn stops the work behind it: the reference host cancels
 * the running turn of each subagent of a chat whose turn is stopped, with the
 * time it ran, and keeps their registrations (agentSideEffects.ts L1942,
 * L1470-L1486 at a4e689ae).
 */
it('stops the Back turn a Front turn waits on, with the time it ran, and keeps its link', async () => {
  const one = await sitting();
  const said = turn();
  await one.wake.woken(message('t1', 'hello'), said.handle);
  one.wake.taken(BACK, 'back-t1', String(one.sent[0]?.action['id']));
  one.running.set(BACK, 'back-t1');
  // A turn that ends where it began is one no time is measured for.
  await new Promise((rest) => setTimeout(rest, 5));

  await one.wake.stopped(CHAT, 't1');

  expect(one.sent.at(-1)).toMatchObject({
    channel: BACK,
    action: { type: 'chat/turnCancelled', turnId: 'back-t1' },
  });
  expect(Number(one.sent.at(-1)?.action['duration'])).toBeGreaterThan(0);
  expect(one.wake.main(BACK)).toMatchObject({ session: CHAT, turnId: 't1' });
});

it('sends no message a stop finds still on its way to a starting Back', async () => {
  const one = await sitting();
  const said = turn();
  const release = one.holdStart();
  const woke = one.wake.woken(message('t1', 'hello'), said.handle);
  await new Promise((done) => { setTimeout(done, 5); });

  await one.wake.stopped(CHAT, 't1');
  release();
  await woke;

  expect(one.starts).toHaveLength(1);
  expect(one.sent).toEqual([]);
  expect(one.wake.main(BACK)).toBeUndefined();
  expect(one.wake.posted(BACK, 'late')).toBe(false);
  expect(said.posts).toEqual([]);
  expect(said.replies).toEqual([]);
});

it('ends the Front turn failed, with why, when the host refuses the start', async () => {
  const one = await sitting();
  one.refuseStart('user:ana may not chat:create here');
  const said = turn();

  await one.wake.woken(message('t1', 'hello'), said.handle);

  // Nothing was said, so nothing is coming: the turn ends failed with why,
  // as VS Code ends a turn whose send failed, rather than one that never ends.
  expect(one.sent).toEqual([]);
  expect(said.failures).toEqual(['Backer was not woken: user:ana may not chat:create here']);
});

it('ends the Front turn with the host\'s own words when it refuses the message', async () => {
  const one = await sitting();
  one.refuseSend('plugin:bot may not send a turn to this chat');
  const said = turn();

  await one.wake.woken(message('t1', 'hello'), said.handle);

  expect(said.failures).toEqual(['Backer was not woken: plugin:bot may not send a turn to this chat']);
  expect(one.wake.main(BACK)).toBeUndefined();
});

/*
 * Whose a session is is the host's to say, as it recorded the session's owner
 * at its create, and which bot is the chat's config's. A session this host
 * does not hold, and one whose bot has gone, have nothing behind them.
 */
/*
 * A host with no users directory records no owner for any session, which is
 * the default install. The bot there is the host's own, and the talk is too.
 */
it('wakes a bot in a session with no owner on a host with no users, as the bot\'s owner', async () => {
  const one = await sitting(bot({ owner: 'root:box' }), undefined, { users: false });
  one.owners.delete(CHAT);
  const said = turn();

  await one.wake.woken(message('t1', 'hello'), said.handle);

  expect(said.failures).toEqual([]);
  expect(one.starts).toHaveLength(1);
  expect(one.starts[0]!.wanted).toMatchObject({ title: '@main/backer/root' });
  expect(String((one.sent[0]!.action['message'] as { text: string }).text)).toMatch(/\nfrom: box\n/);
});

it('ends a turn in a session with no owner on a host with users', async () => {
  const one = await sitting();
  one.owners.delete(CHAT);
  const said = turn();

  await one.wake.woken(message('t1', 'hello'), said.handle);

  expect(said.failures).toEqual([`${CHAT} is a session this host does not hold`]);
  expect(one.starts).toEqual([]);
});

it('ends a turn in a session the host does not hold, or whose bot has gone', async () => {
  const one = await sitting();
  const stray = turn();
  await one.wake.woken(message('t1', 'hello', 'bot-chat:/stray'), stray.handle);
  expect(stray.failures).toEqual(['bot-chat:/stray is a session this host does not hold']);

  const gone = turn();
  await one.wake.woken({ ...message('t2', 'hello'), bot: 'nobody' }, gone.handle);
  expect(gone.failures).toEqual(['There is no bot nobody.']);
  expect([...stray.endings, ...stray.notices, ...gone.endings, ...gone.notices]).toEqual([]);
  expect(one.sent).toEqual([]);
});

it('answers the bot\'s connectors for the session while its Back is still starting', async () => {
  const one = await sitting(bot({ connectors: { work: 'connectors://ap-resend/account-123' } }));

  await one.wake.woken(message('t1', 'hello'), turn().handle);

  // The host asks the reader at the Back's first tool list, which is built
  // while the chat is still being started.
  expect(one.during).toEqual([{ work: 'connectors://ap-resend/account-123' }]);
});

it('answers a talk\'s session with the bot\'s connectors, as the bot is now', async () => {
  const one = await sitting(bot({ connectors: { work: 'connectors://ap-resend/account-123' } }));
  // The host asks about every session it has, and this one is no bot's.
  expect(one.wake.bindings('ahp-session:/nobody')).toBeUndefined();

  await one.wake.woken(message('t1', 'hello'), turn().handle);
  expect(one.wake.bindings(CHAT)).toEqual({ work: 'connectors://ap-resend/account-123' });

  await one.store.put(bot({ connectors: { personal: 'connectors://ap-resend/account-456' } }));
  expect(one.wake.bindings(CHAT)).toEqual({ personal: 'connectors://ap-resend/account-456' });

  await one.store.put(bot());
  expect(one.wake.bindings(CHAT)).toBeUndefined();
});

it('answers nothing for a session whose bot is gone', async () => {
  const one = await sitting(bot({ connectors: { work: 'connectors://ap-resend/account-123' } }));
  await one.wake.woken(message('t1', 'hello'), turn().handle);
  expect(one.wake.bindings(CHAT)).toBeDefined();

  await one.store.remove('backer');
  expect(one.wake.bindings(CHAT)).toBeUndefined();
});

it('answers the sessions an earlier daemon left from the bot\'s rows, a talk\'s and an older Back\'s', async () => {
  const one = await sitting(
    bot({ connectors: { work: 'connectors://ap-resend/account-123' } }),
    undefined,
    { fronts: ['bot-chat:/before'], backs: ['ahp-session:/back-before'] },
  );
  // `woken` waits for the rows to be read once, when the wake is built.
  await one.wake.woken(message('t1', 'hello'), turn().handle);

  expect(one.wake.bindings('bot-chat:/before')).toEqual({ work: 'connectors://ap-resend/account-123' });
  expect(one.wake.bindings('ahp-session:/back-before')).toEqual({ work: 'connectors://ap-resend/account-123' });
});

/** A whole Front turn of a wake: woken, and its Back ended, so nothing waits on it. */
const answered = async (one: Awaited<ReturnType<typeof sitting>>, id: string, back: string): Promise<void> => {
  await one.wake.woken(message(id, 'hello'), turn().handle);
  for (const { action } of one.sent) {
    const queued = (action as { id?: string }).id;
    if (queued !== undefined) one.wake.taken(back, `b-${id}`, queued);
  }
  one.wake.finished(back, 'done');
};
/** The Back chat each message was sent to, in order. */
const sentTo = (one: Awaited<ReturnType<typeof sitting>>): string[] => one.sent.map((each) => each.channel);
const SECOND = 'ahp-chat:/back-2';

it('starts a new Back once the bot names another agent or model, and goes on with one it still names', async () => {
  const one = await sitting(bot({ provider: 'claude', model: 'sonnet' }));
  await answered(one, 't1', BACK);
  await answered(one, 't2', BACK);
  await one.store.put(bot({ provider: 'pi' }));
  await answered(one, 't3', SECOND);
  await answered(one, 't4', SECOND);
  await one.store.put(bot({ provider: 'pi', model: 'big' }));
  await answered(one, 't5', 'ahp-chat:/back-3');
  expect(sentTo(one)).toEqual([BACK, BACK, SECOND, SECOND, 'ahp-chat:/back-3']);
  expect(one.starts.map((each) => [each.wanted.provider, each.wanted.model])).toEqual([['claude', 'sonnet'], ['pi', undefined], ['pi', 'big']]);
});

it('goes on with the old Back where agentChange is keep', async () => {
  const one = await sitting(bot({ provider: 'claude' }), undefined, {}, 'keep');
  await answered(one, 't1', BACK);
  await one.store.put(bot({ provider: 'pi' }));
  await answered(one, 't2', BACK);
  expect(sentTo(one)).toEqual([BACK, BACK]);
  expect(one.starts).toHaveLength(1);
});

it('waits with a changed agent while the old Back runs a turn, or a Front turn waits on it', async () => {
  const one = await sitting(bot({ provider: 'claude' }));
  await one.wake.woken(message('t1', 'hello'), turn().handle);
  await one.store.put(bot({ provider: 'pi' }));
  // The Front turn t1 still waits on the first Back.
  await answered(one, 't2', BACK);
  // Nothing waits, and the Back still runs a turn of its own.
  one.running.set(BACK, 'own');
  await answered(one, 't3', BACK);
  one.running.delete(BACK);
  await answered(one, 't4', SECOND);
  expect(sentTo(one)).toEqual([BACK, BACK, BACK, SECOND]);
});

it('takes a Back from before its row was kept as one the bot names now', async () => {
  const one = await sitting(bot({ provider: 'claude' }));
  one.chats.set(CHAT, [...one.chats.get(CHAT) ?? [], { resource: 'ahp-chat:/older', origin: { kind: 'tool', chat: MAIN, toolCallId: 'c' } }]);
  await answered(one, 't1', 'ahp-chat:/older');
  expect(one.starts).toEqual([]);
  expect(await one.current.get('backer', MAIN)).toEqual({ chat: 'ahp-chat:/older', agent: 'claude', model: '', mode: '' });
  await one.store.put(bot({ provider: 'pi' }));
  await answered(one, 't2', BACK);
  expect(sentTo(one)).toEqual(['ahp-chat:/older', BACK]);
});

it('starts a new Back where the one its row names is gone, and not an older one of the Front', async () => {
  const one = await sitting(bot({ provider: 'claude' }));
  await answered(one, 't1', BACK);
  await one.store.put(bot({ provider: 'pi' }));
  await answered(one, 't2', SECOND);
  one.chats.set(CHAT, (one.chats.get(CHAT) ?? []).filter((each) => each.resource !== SECOND));
  await answered(one, 't3', 'ahp-chat:/back-3');
  expect(sentTo(one)).toEqual([BACK, SECOND, 'ahp-chat:/back-3']);
});

it('reads the current Back off its row in another daemon', async () => {
  const records = memoryRecords();
  const rows = await records.collection('backs');
  await currentBacks(() => rows).put('backer', MAIN, { chat: SECOND, agent: 'pi', model: '', mode: 'auto' });
  expect(await currentBacks(() => rows).get('backer', MAIN)).toEqual({ chat: SECOND, agent: 'pi', model: '', mode: 'auto' });
});

it('commits only the root Back call for the original queued turn after successful completion', async () => {
  const one = await sitting();
  const said = turn();
  const replies: string[] = [];
  said.handle.managed = { current: () => true, reply: async text => { replies.push(text); } };
  await one.wake.woken(message('t1', 'ask'), said.handle);
  const source = { toolCallId: 'call', turn: () => 'r1' };
  one.running.set(BACK, 'r1');
  one.posts.set(BACK, ['call']);
  one.wake.taken(BACK, 'r1', 'not-our-queue');
  expect(await one.wake.post(CHAT, BACK, 'unrelated', source)).toBe(false);
  one.wake.taken(BACK, 'r1', String(one.sent[0]?.action['id']));
  expect(await one.wake.post(CHAT, BACK, 'worker', { ...source, from: 'worker' })).toBe(false);
  expect(await one.wake.post(CHAT, BACK, 'missing')).toBe(false);
  expect(await one.wake.post(CHAT, BACK, 'previous', { ...source, turn: () => 'old' })).toBe(false);
  expect(await one.wake.post(CHAT, BACK, 'wrong', { ...source, toolCallId: 'other' })).toBe(false);
  expect(await one.wake.post(CHAT, BACK, 'answer', source)).toBe(true);
  expect(replies).toEqual([]);
  one.wake.finished(BACK, 'old', undefined, 'old');
  expect(replies).toEqual([]);
  one.wake.finished(BACK, 'ignore', undefined, 'r1');
  one.wake.finished(BACK, 'again', undefined, 'r1');
  await Promise.resolve();
  expect(replies).toEqual(['answer']);
  expect(said.endings).toEqual(['ended']);
});

it('keeps a reused Back silent on stale calls, duplicate posts, failed turns and absent posts', async () => {
  const one = await sitting();
  const replies: string[] = [];
  for (const mode of ['duplicate', 'failed', 'silent', 'cancelled']) {
    const said = turn();
    let current = true;
    said.handle.managed = { current: () => current, reply: async text => { replies.push(text); } };
    await one.wake.woken(message(mode, 'ask'), said.handle);
    one.running.set(BACK, mode);
    one.posts.set(BACK, [mode]);
    one.wake.taken(BACK, mode, String(one.sent.at(-1)?.action['id']));
    const source = { toolCallId: mode, turn: () => mode };
    if (mode !== 'silent') {
      const post = one.wake.post(CHAT, BACK, 'answer', source);
      if (mode === 'cancelled') current = false;
      expect(await post).toBe(current);
    }
    if (mode === 'duplicate') expect(await one.wake.post(CHAT, BACK, 'again', source)).toBe(false);
    one.wake.finished(BACK, 'fallback', mode === 'failed' ? 'failed' : undefined, mode);
    if (current) expect(said.failures).toHaveLength(1);
  }
  expect(replies).toEqual([]);
});

it('keeps overlapping Front deliveries separate when the second Back answers first', async () => {
  const one = await sitting();
  const calls: unknown[] = [];
  const tokens = new Map<string, string>();
  const server = createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const { method, params, id } = JSON.parse(raw);
    const delivery = tokens.get(req.headers.authorization ?? '');
    if (method !== 'initialize' && !delivery) { res.writeHead(401).end(); return; }
    if (method === 'tools/call') calls.push([delivery, params.name, params.arguments]);
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ jsonrpc: '2.0', id, result: method === 'initialize' ? {}
      : { content: [{ type: 'text', text: 'marker-' + delivery }] } }));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('No loopback port');
  const url = 'http://127.0.0.1:' + address.port + '/mcp';
  const finished: string[] = [];
  const heard: string[] = [];
  const agent = botChatAgent(mkdtempSync(join(tmpdir(), 'front-')), one.store, (message, handle) => {
    heard.push(message.text);
    void one.wake.woken(message, handle);
  }, undefined, undefined, undefined, { bot: 'backer', server: 'local', read: 'question', reply: 'answer' });
  const open = async (delivery: string) => {
    const uri = 'bot-chat:/' + delivery, chatUri = 'ahp-chat:/' + delivery;
    const turnId = 'turn-' + delivery;
    one.owners.set(uri, PERSON);
    one.chats.set(uri, [{ resource: chatUri, origin: { kind: 'user' } }]);
    const session = await agent.create({
      uri, chatUri, sessionConversation: true, settings: { bot: 'backer' },
      mcpServers: { local: { type: 'http', url } }, schema: () => ({}),
      emit: (_: string, action: Bag) => { if (action.type === 'chat/turnComplete') finished.push(String(action.turnId)); },
    } as unknown as Start);
    const target = session.customizations?.()[0]?.id as string;
    const token = 'fixture.' + Buffer.from(JSON.stringify({
      chatId: chatUri, deliveryId: delivery, turnId, exp: Date.now() / 1000 + 60,
    })).toString('base64url') + '.fixture';
    tokens.set('Bearer ' + token, delivery);
    return { session, target, token, uri, turnId };
  };
  const a = await open('first'), b = await open('second');
  try {
    for (const [index, front] of [a, b].entries()) {
      const { session, target, token, turnId } = front;
      session.sendMessage(turnId, 'untrusted');
      expect(await session.authenticated?.(url, front === a ? b.token : a.token, target)).toBe(false);
      expect(await session.authenticated?.(url, token, target)).toBe(true);
      await vi.waitFor(() => expect(one.sent).toHaveLength(index + 1));
      const { channel, action } = one.sent[index]!;
      one.running.set(channel, 'root-' + turnId);
      one.posts.set(channel, ['call-' + turnId]);
      one.wake.taken(channel, 'root-' + turnId, String(action.id));
    }
    expect(heard).toEqual(['marker-first', 'marker-second']);
    expect(finished).toEqual([]);
    for (const [index, front, other, text] of [[1, b, a, 'marker-second'], [0, a, b, 'marker-first']] as const) {
      const { channel } = one.sent[index]!;
      const source = { toolCallId: 'call-' + front.turnId, turn: () => 'root-' + front.turnId };
      expect(await one.wake.post(other.uri, channel, 'swapped', source)).toBe(false);
      expect(await one.wake.post(front.uri, channel, 'stale', { ...source, toolCallId: 'call-' + other.turnId })).toBe(false);
      expect(await one.wake.post(front.uri, channel, text, source)).toBe(true);
      one.wake.finished(channel, '', undefined, source.turn());
      one.wake.finished(channel, '', undefined, source.turn());
      await vi.waitFor(() => expect(finished.at(-1)).toBe(front.turnId));
      expect(await one.wake.post(front.uri, channel, 'late', source)).toBe(false);
    }
    expect(finished).toEqual([b.turnId, a.turnId]);
    expect(calls).toEqual([
      ['first', 'question', {}], ['second', 'question', {}],
      ['second', 'answer', { text: 'marker-second' }], ['first', 'answer', { text: 'marker-first' }],
    ]);
  } finally {
    a.session.close();
    b.session.close();
    server.close();
  }
});

it('keeps a later Back occupant when an earlier managed send fails or is cancelled', async () => {
  const one = await sitting();
  const first = turn(), second = turn();
  let live = true;
  first.handle.managed = { current: () => live, reply: async () => {} };
  second.handle.managed = { current: () => true, reply: async () => {} };
  const release = one.holdSend();
  one.refuseSend('first refused');
  const pending = one.wake.woken(message('old', 'old'), first.handle);
  await vi.waitFor(() => expect(one.sent).toHaveLength(1));
  live = false;
  await one.wake.stopped(CHAT, 'old');
  // Only the original send remains in flight.
  one.refuseSend(undefined);
  await one.wake.woken(message('new', 'new'), second.handle);
  one.running.set(BACK, 'r2');
  one.posts.set(BACK, ['new-call']);
  one.wake.taken(BACK, 'r2', String(one.sent.at(-1)?.action.id));
  release();
  await pending;
  expect(first.failures).toEqual([]);
  expect(await one.wake.post(CHAT, BACK, 'late', { toolCallId: 'old-call', turn: () => 'r2' })).toBe(false);
  expect(await one.wake.post(CHAT, BACK, 'right', { toolCallId: 'new-call', turn: () => 'r2' })).toBe(true);
  await one.wake.stopped(CHAT, 'new');
  expect(one.sent.at(-1)?.action).toMatchObject({ type: 'chat/turnCancelled', turnId: 'r2' });
});
/*
 * The permission mode a Back starts in: the bot's, else the plugin option's.
 * A Back with none named keeps its agent's own, which asks: a person in their
 * talk, and the bot's owner in its private session. A mode the agent
 * does not offer is not passed, and a mode edit reaches a running Back at its
 * next message, where a person's own change stays until the bot's changes.
 */
/** The config each Back was started with, in order. */
const startedWith = (one: Awaited<ReturnType<typeof sitting>>): unknown[] => one.starts.map((each) => each.wanted.config);
/** The modes the wake set on running Backs, as `<chat> <mode>`. */
const modesSet = (one: Awaited<ReturnType<typeof sitting>>): string[] => one.sent
  .filter((each) => each.action['type'] === 'chat/configChanged')
  .map((each) => `${each.channel} ${String((each.action['config'] as Bag)['permissionMode'])}`);

it('starts a Back in the bot\'s mode, which wins over the plugin option', async () => {
  const one = await sitting(bot({ permissionMode: 'plan' }), undefined, {}, 'new', { option: 'acceptEdits' });
  await answered(one, 't1', BACK);
  expect(startedWith(one)).toEqual([{ permissionMode: 'plan' }]);
});

it('starts a Back in the plugin option where the bot names none', async () => {
  const one = await sitting(bot(), undefined, {}, 'new', { option: 'acceptEdits' });
  await answered(one, 't1', BACK);
  expect(startedWith(one)).toEqual([{ permissionMode: 'acceptEdits' }]);
});

it('starts a Back nobody watches with no mode where neither names one, and in auto where the bot names it', async () => {
  const watched = await sitting(bot(), undefined, {}, 'new', {});
  await answered(watched, 't1', BACK);
  expect(startedWith(watched)).toEqual([undefined]);

  // A private session's Back asks the bot's owner, as any session asks.
  const unwatched = await sitting(bot(), undefined, {}, 'new', { unwatched: [CHAT] });
  await answered(unwatched, 't1', BACK);
  expect(startedWith(unwatched)).toEqual([undefined]);
  expect(unwatched.starts[0]?.wanted.title).toBe('@main/backer/private');

  // A bot whose mode is auto runs alone.
  const alone = await sitting(bot({ permissionMode: 'auto' }), undefined, {}, 'new', { unwatched: [CHAT] });
  await answered(alone, 't1', BACK);
  expect(startedWith(alone)).toEqual([{ permissionMode: 'auto' }]);
});

it('starts the Back on its agent\'s own mode where the host refuses a mode the agent does not offer, and says so', async () => {
  const one = await sitting(bot({ permissionMode: 'bypassPermissions' }), undefined, {}, 'new', { refuseConfig: 'permissionMode "bypassPermissions" is not a value base takes' });
  await answered(one, 't1', BACK);
  expect(startedWith(one)).toEqual([undefined]);
  expect(one.problems).toEqual(['backer\'s Back did not start in bypassPermissions, so it starts on its agent\'s own mode: permissionMode "bypassPermissions" is not a value base takes']);
});

it('sets a mode edit on the running Back at its next message, and leaves a person\'s own change while the bot\'s stays', async () => {
  const one = await sitting(bot({ permissionMode: 'plan' }), undefined, {}, 'new', {});
  await answered(one, 't1', BACK);
  // The bot names the same mode, so whatever the person set on the Back stays.
  await answered(one, 't2', BACK);
  expect(modesSet(one)).toEqual([]);

  await one.store.put(bot({ permissionMode: 'acceptEdits' }));
  await answered(one, 't3', BACK);
  expect(modesSet(one)).toEqual([`${BACK} acceptEdits`]);
  expect(one.starts).toHaveLength(1);
  // Set once: the next message finds the row says it.
  await answered(one, 't4', BACK);
  expect(modesSet(one)).toEqual([`${BACK} acceptEdits`]);
  expect(await one.current.get('backer', MAIN)).toMatchObject({ chat: BACK, mode: 'acceptEdits' });

  // A mode the bot no longer names leaves the Back's as it is.
  await one.store.put(bot());
  await answered(one, 't5', BACK);
  expect(modesSet(one)).toEqual([`${BACK} acceptEdits`]);
});

it('says a mode the host refused on a running Back, and goes on with the message', async () => {
  const one = await sitting(bot({ permissionMode: 'plan' }), undefined, {}, 'new', {});
  await answered(one, 't1', BACK);
  await one.store.put(bot({ permissionMode: 'auto' }));
  one.refuseSend('A subagent chat inherits its config from the chat that spawned it.');
  await one.wake.woken(message('t2', 'hello'), turn().handle);
  expect(one.problems).toContain(`${BACK} kept its permission mode: A subagent chat inherits its config from the chat that spawned it.`);
});

/*
 * A session a Back started wakes that Back when it goes quiet or ends: the
 * host's `child_finished` names the parent and the chat that started the
 * child, and the Back is told with the filled `wake-finished.md`.
 */

/** The seams a finished child is found through: the `tool` origins, the Front of each session, and the template. */
const finishing = (chats: Map<string, Listed[]>): Partial<WakeSeams> => ({
  parentOf: async (session, chat) => {
    const origin = (chats.get(session) ?? []).find((one) => one.resource === chat)?.origin;
    return origin?.['kind'] === 'tool' && typeof origin['chat'] === 'string' ? origin['chat'] : undefined;
  },
  front: async (session, chat) => (session === CHAT && chat === MAIN ? turn().handle : undefined),
  frontOf: async (session) => (session === CHAT ? MAIN : undefined),
  wakeText: (name, words) => `${name}: ${words['session']} ${words['title']} ${words['status']}`,
});

/** The finished wakes sent, as `<chat> <text>`. */
const finishedSent = (one: Awaited<ReturnType<typeof sitting>>): string[] => one.sent
  .filter((each) => String((each.action['message'] as Bag | undefined)?.['text'] ?? '').startsWith('wake-finished.md'))
  .map((each) => `${each.channel} ${String((each.action['message'] as Bag)['text'])}`);

const CHILD = 'ahp-session:/child';

it('wakes the Back of a talk that started a session, when that session goes quiet', async () => {
  const one = await sitting(bot(), undefined, {}, 'new', {}, finishing);
  await answered(one, 't1', BACK);

  await one.wake.childFinished({ session: CHAT, child: CHILD, chat: BACK, title: 'Port', ended: false });

  expect(finishedSent(one)).toEqual([`${BACK} wake-finished.md: ${CHILD} Port idle`]);
  const action = one.sent.at(-1)?.action;
  expect(action).toMatchObject({ type: 'chat/pendingMessageSet', kind: 'queued', message: { origin: { kind: 'agent' } } });
});

it('wakes the Back above a worker that started the session, and the Front\'s Back where no chat is named', async () => {
  const one = await sitting(bot(), undefined, {}, 'new', {}, finishing);
  await answered(one, 't1', BACK);
  one.chats.set(CHAT, [...one.chats.get(CHAT) ?? [], { resource: 'ahp-chat:/worker', origin: { kind: 'tool', chat: BACK } }]);

  await one.wake.childFinished({ session: CHAT, child: CHILD, chat: 'ahp-chat:/worker', ended: true });
  await one.wake.childFinished({ session: CHAT, child: CHILD, ended: true });

  expect(finishedSent(one)).toEqual([
    `${BACK} wake-finished.md: ${CHILD} ${CHILD} ended`,
    `${BACK} wake-finished.md: ${CHILD} ${CHILD} ended`,
  ]);
});

it('wakes the Back of a bot\'s private session, which no person watches', async () => {
  const one = await sitting(bot(), undefined, {}, 'new', { unwatched: [CHAT] }, finishing);
  await answered(one, 't1', BACK);

  await one.wake.childFinished({ session: CHAT, child: CHILD, chat: BACK, ended: false });

  expect(finishedSent(one)).toEqual([`${BACK} wake-finished.md: ${CHILD} ${CHILD} idle`]);
});

it('wakes nothing for a child of a session that is no bot\'s', async () => {
  const one = await sitting(bot(), undefined, {}, 'new', {}, finishing);
  await answered(one, 't1', BACK);
  const before = one.sent.length;

  await one.wake.childFinished({ session: 'ahp-session:/other', child: CHILD, chat: 'ahp-chat:/other', ended: false });

  expect(one.sent).toHaveLength(before);
  expect(one.problems).toEqual([]);
});

it('queues two messages for two finishes together', async () => {
  const one = await sitting(bot(), undefined, {}, 'new', {}, finishing);
  await answered(one, 't1', BACK);

  await Promise.all([
    one.wake.childFinished({ session: CHAT, child: CHILD, chat: BACK, ended: false }),
    one.wake.childFinished({ session: CHAT, child: 'ahp-session:/second', chat: BACK, ended: false }),
  ]);

  expect(finishedSent(one)).toHaveLength(2);
  const ids = one.sent.slice(-2).map((each) => each.action['id']);
  expect(new Set(ids).size).toBe(2);
});

/*
 * The opt-in tools a bot names: `bot_create`, `bot_update`, `group_create` and
 * `post_message`, off by default. `post_message` is offered to every Back as
 * before, until the plan's open question on it is answered.
 */

it('offers a bot that names no tools none of bot_create, bot_update and group_create', async () => {
  const one = await sitting(bot());
  await one.wake.woken(message('t1', 'hello'), turn().handle);
  expect(one.starts[0]?.wanted.tools).toEqual(['post_message', 'send_message']);
});

it('offers a bot the tools it names', async () => {
  const one = await sitting(bot({ tools: ['bot_create', 'post_message'] }));
  await one.wake.woken(message('t1', 'hello'), turn().handle);
  expect(one.starts[0]?.wanted.tools).toEqual(['post_message', 'send_message', 'bot_create']);
});

it('offers group_create to a bot whose tools name it, and only to that bot', async () => {
  const named = await sitting(bot({ tools: ['group_create'] }));
  await named.wake.woken(message('t1', 'hello'), turn().handle);
  expect(named.starts[0]?.wanted.tools).toEqual(['post_message', 'send_message', 'group_create']);
  const other = await sitting(bot({ tools: ['bot_update'] }));
  await other.wake.woken(message('t1', 'hello'), turn().handle);
  expect(other.starts[0]?.wanted.tools).not.toContain('group_create');
});

it('refuses a write that names a tool outside the four, and keeps the four in their own order', () => {
  expect(() => checkRecord('backer', { name: 'Backer', tools: ['bot_create', 'rm_rf'] })).toThrow('rm_rf is not a tool a bot may name');
  expect(() => checkRecord('backer', { name: 'Backer', tools: 'bot_create' })).toThrow(/tools is a list/);
  expect(checkRecord('backer', { name: 'Backer', tools: ['group_create', 'bot_create', 'bot_create'] }).tools).toEqual(['bot_create', 'group_create']);
  // An empty list clears it, and an edit that leaves it out keeps it.
  expect(checkRecord('backer', { name: 'Backer', tools: [] }).tools).toBeUndefined();
  expect(checkRecord('backer', { name: 'Backer' }, bot({ tools: ['bot_update'] })).tools).toEqual(['bot_update']);
});

