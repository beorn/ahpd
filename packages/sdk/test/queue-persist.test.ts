import { cpSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { WAIT_MS } from '../../../tools/wait.ts';
import { clearFolderSoon } from '../../../tools/holders.ts';
import { echo } from '../../../examples/echo/agent.js';
import { createHost } from '../src/host.js';
import { fileSessions } from '../src/sessions/sessions.js';
import type { Agent } from '../src/types/agent.js';
import type { Bag } from '../src/types/common.js';
import type { Peer } from '../src/types/rpc.js';
import type { SessionStore } from '../src/types/sessions.js';

/*
 * #40764: a queued input the host acknowledged outlives the host.
 *
 * An integrated fork acknowledged two queued inputs in a live chat, was killed,
 * and reopened the conversation with neither: the queue lived in memory only
 * outside a profile handoff. These cases hold an ordinary queued input to the
 * session store before it is acknowledged, and read it back through a second
 * host opened on a copy of the store taken at the acknowledgement, which is
 * what a SIGKILL leaves on disk.
 */

const SESSION = 'ahp-session:/steady';

const peer = (): Peer & { notes: { method: string; params: unknown }[] } => {
  const notes: { method: string; params: unknown }[] = [];
  return {
    notes,
    send: () => {},
    notify: (method, params) => notes.push({ method, params }),
    request: async () => ({}),
    answered: () => {},
    close: () => {},
  };
};

const settle = async (times = 40): Promise<void> => {
  for (let i = 0; i < times; i++) await new Promise((r) => { setTimeout(r, 0); });
};

type Note = { channel: string; action: Bag; origin?: { clientSeq: number }; rejectionReason?: string };

/** The host's answer to one of the client's actions, once it has given it. */
const answerTo = (p: ReturnType<typeof peer>, channel: string, clientSeq: number): Note | undefined => p.notes
  .filter((n) => n.method === 'action')
  .map((n) => n.params as Note)
  .find((e) => e.channel === channel && e.origin?.clientSeq === clientSeq);

const until = async (done: () => boolean | Promise<boolean>, what: string, seen?: () => unknown): Promise<void> => {
  const end = Date.now() + WAIT_MS;
  while (!(await done())) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}${seen === undefined ? '' : `; last seen: ${JSON.stringify(seen())}`}`);
    await new Promise((r) => { setTimeout(r, 10); });
  }
};

/** Every queued input the store's files hold, as `[id, sender, text]`: what a SIGKILL leaves on disk. */
const onDisk = (dir: string): unknown[] => readdirSync(dir).filter((name) => name.endsWith('.json')).flatMap((name) => {
  const row = JSON.parse(readFileSync(join(dir, name), 'utf8')) as { queued?: { pending: { id: string; sender: string; message: Bag }[] }[] };
  return (row.queued ?? []).flatMap((entry) => entry.pending.map((input) => [input.id, input.sender, input.message.text]));
});

/**
 * A new host on the store a kill left. The example keeps its conversations in
 * memory, so the new process's copy holds none; a real backend reads its own
 * back, the turn the kill cut short among them. That one turn stands in for it.
 */
const restart = async (dir: string, killed: string, chat: string, onEvent?: (line: string, level?: string) => void, base = steady(dir, 0)) => {
  const cut = { id: 't1', startedAt: new Date().toISOString(), message: { text: 'first words here', origin: { kind: 'user' as const } }, state: 'complete' as const, responseParts: [] };
  const read = base.transcript;
  const transcript: Agent['transcript'] = async (...args) => (await read?.(...args)) ?? [cut] as unknown as Awaited<ReturnType<NonNullable<Agent['transcript']>>>;
  const store = fileSessions({ dir: killed });
  const again = createHost({ path: dir, agents: [{ ...base, transcript }], sessions: store, ...(onEvent === undefined ? {} : { onEvent }) });
  onTestFinished(async () => { await again.close(); });
  const p = peer();
  const client = again.accept(p, undefined, true);
  await client.handle({ method: 'initialize', params: { clientId: 'again', protocolVersions: ['0.9.0'] } });
  const state = async (): Promise<Bag> => ((await client.handle({ method: 'subscribe', params: { channel: chat } })) as { snapshot: { state: Bag } }).snapshot.state;
  return { store, state, p };
};

/** The example under one name, taking the steering it is handed while its turn runs, as host-steering.test.ts's does. */
const steady = (dir: string, pace: number): Agent => {
  const base = echo({ path: dir, pace });
  return {
    ...base,
    provider: 'steady',
    displayName: 'Steady backend',
    create: (start) => {
      const session = base.create(start);
      return {
        ...session,
        sendSteeringMessage: ({ id, text }) => {
          if (session.chatState().activeTurn === undefined) return false;
          start.emit('chat', { type: 'chat/pendingMessageSet', kind: 'steering', id, message: { text, origin: { kind: 'user' } } });
          return true;
        },
      };
    },
  };
};

/** A store whose commits wait until the case lets each go, or refuse. */
function gated(store: SessionStore) {
  const waiting: { resolve: () => void; reject: (error: Error) => void }[] = [];
  let refuse = false;
  let refuseLeft = 0;
  let held = false;
  let refused = 0;
  const wrapped: SessionStore = new Proxy(store, {
    get: (target, key, receiver) => key !== 'commit' ? Reflect.get(target, key, receiver) as unknown
      : async (id: string) => {
        if (refuse) { refused += 1; throw new Error('the disk is full'); }
        if (refuseLeft > 0) { refuseLeft -= 1; refused += 1; throw new Error('the disk is full'); }
        if (held) await new Promise<void>((resolve, reject) => { waiting.push({ resolve, reject }); });
        await target.commit(id);
      },
  });
  return {
    store: wrapped,
    hold: () => { held = true; },
    refuse: () => { refuse = true; },
    refuseOnce: (times = 1) => { refuseLeft += times; },
    refusals: () => refused,
    release: () => { held = false; for (const one of waiting.splice(0)) one.resolve(); },
    fail: () => { held = false; for (const one of waiting.splice(0)) one.reject(new Error('the disk is full')); },
    waiting: () => waiting.length,
  };
}

/** A host with a long turn running in its chat, so what is queued waits behind it. */
async function running(home: string, store: SessionStore, agent = steady(home, 10_000)) {
  const p = peer();
  const host = createHost({ path: home, agents: [agent], sessions: store });
  onTestFinished(async () => { await host.close(); });
  // On the deployment's own token, as the fleet's seats connect: a sender the host can name.
  const client = host.accept(p, undefined, true);
  await client.handle({ method: 'initialize', params: { clientId: 'probe', protocolVersions: ['0.9.0'] } });
  await client.handle({ method: 'createSession', params: { channel: SESSION, provider: 'steady' } });
  const opened = await client.handle({ method: 'subscribe', params: { channel: SESSION } }) as { snapshot: { state: { defaultChat: string } } };
  const chat = opened.snapshot.state.defaultChat;
  await client.handle({ method: 'subscribe', params: { channel: chat } });
  await client.handle({
    method: 'dispatchAction',
    params: { channel: chat, clientSeq: 1, action: { type: 'chat/turnStarted', turnId: 't1', startedAt: new Date().toISOString(), message: { origin: { kind: 'user' }, text: 'first words here' } } },
  });
  await settle();
  const queue = (clientSeq: number, id: string, text: string) => client.handle({
    method: 'dispatchAction',
    params: { channel: chat, clientSeq, action: { type: 'chat/pendingMessageSet', kind: 'queued', id, message: { text, origin: { kind: 'user' } } } },
  });
  const steer = (clientSeq: number, id: string, text: string) => client.handle({
    method: 'dispatchAction',
    params: { channel: chat, clientSeq, action: { type: 'chat/pendingMessageSet', kind: 'steering', id, message: { text, origin: { kind: 'user' } } } },
  });
  /** A person's second start while t1 runs: the host queues it rather than replacing the turn. */
  const start = (clientSeq: number, turnId: string, text: string) => client.handle({
    method: 'dispatchAction',
    params: { channel: chat, clientSeq, action: { type: 'chat/turnStarted', turnId, startedAt: new Date().toISOString(), message: { text, origin: { kind: 'user' } } } },
  });
  const state = async (): Promise<Bag> => ((await client.handle({ method: 'subscribe', params: { channel: chat } })) as { snapshot: { state: Bag } }).snapshot.state;
  const archive = () => client.handle({
    method: 'dispatchAction',
    params: { channel: SESSION, action: { type: 'session/isArchivedChanged', isArchived: true } },
  });
  return { p, host, chat, queue, steer, start, state, archive };
}

const queuedIds = (state: Bag): unknown[] => ((state.queuedMessages as Bag[] | undefined) ?? []).filter((one) => one.kind !== 'steering').map((one) => one.id);

/** The one sentence a chat is told when its waiting list could not be saved (#49373). */
const NOT_SAVED = (why: string): string =>
  `The list of waiting messages couldn't be saved (${why}). They still run, unless this host restarts before then.`;

/** Every notice part the chat's turns hold, in order. */
const noticeParts = (state: Bag): Bag[] => ((state.turns as Bag[] | undefined) ?? [])
  .flatMap((turn) => (Array.isArray(turn.responseParts) ? turn.responseParts as Bag[] : []))
  .filter((part) => part.kind === 'systemNotification');

it.each([
  { boundary: 'while closing', when: 'close' },
  { boundary: 'during the admission write', when: 'write' },
  { boundary: 'after the daemon holds new turns', when: 'hold' },
])('keeps a queued input for the next host when stopping $boundary (#45376)', async ({ when }) => {
  const dir = mkdtempSync(join(tmpdir(), 'ahpd-queue-close-'));
  onTestFinished(async () => { await clearFolderSoon(dir); });
  const sessions = join(dir, 'sessions');
  const accepted: { turnId: string; text: string }[] = [];
  const base = steady(dir, 0);
  let finish: (() => void) | undefined;
  const held: Agent = {
    ...base,
    create: async (start) => {
      const session = await base.create(start);
      return {
        ...session,
        sendMessage: (turnId, text) => {
          accepted.push({ turnId, text });
          if (turnId === 't1') finish = () => start.emit('chat', { type: 'chat/turnComplete', turnId, duration: 1 });
        },
      };
    },
  };
  const gate = gated(fileSessions({ dir: sessions }));
  onTestFinished(() => gate.release());
  const first = await running(dir, gate.store, held);
  const id = 'coalesced-wake-close-proof';
  const text = 'queued while the host is stopping';
  await first.queue(2, id, text);
  await until(() => answerTo(first.p, first.chat, 2) !== undefined, 'the queued wake acknowledgement');
  expect(answerTo(first.p, first.chat, 2)?.rejectionReason).toBeUndefined();
  expect(onDisk(sessions)).toEqual([[id, 'root:host', text]]);
  if (finish === undefined) throw new Error('The backend did not accept the held turn');
  if (when === 'write') {
    gate.hold();
    finish();
    await until(() => gate.waiting() === 1, 'the queued wake admission write');
  } else if (when === 'hold') {
    first.host.refuseTurns('This host is stopping');
    finish();
    // The daemon waits for its stopping handlers before it closes the host.
    await settle(2);
  }
  const closing = first.host.close();
  if (when === 'write') gate.release();
  if (when === 'close') finish();
  await closing;
  const actions = (p: ReturnType<typeof peer>) => p.notes
    .filter((note) => note.method === 'action' && (note.params as Note).channel === first.chat)
    .map((note) => (note.params as Note).action);
  const starts = (p: ReturnType<typeof peer>) => actions(p)
    .filter((action) => action.type === 'chat/turnStarted' && action.queuedMessageId === id);
  expect(starts(first.p), 'closing must not publish a queued start').toEqual([]);
  expect(accepted, 'the closing backend only received the original turn').toEqual([{ turnId: 't1', text: 'first words here' }]);
  expect(onDisk(sessions), 'the old host still holds the queued input on disk').toEqual([[id, 'root:host', text]]);

  const restored: Agent = {
    ...base,
    create: async (start) => {
      const session = await base.create(start);
      return {
        ...session,
        sendMessage: (turnId, message, from, attachments) => {
          accepted.push({ turnId, text: message });
          return session.sendMessage(turnId, message, from, attachments);
        },
      };
    },
  };
  const again = await restart(dir, sessions, first.chat, undefined, restored);
  await until(async () => {
    const now = await again.state().catch(() => undefined);
    return now !== undefined && ((now.turns as Bag[] | undefined) ?? [])
      .some((turn) => turn.state === 'complete' && (turn.message as Bag).text === text);
  }, 'the recovered queued wake to complete');
  await until(() => onDisk(sessions).length === 0, 'the delivered wake to leave the file store');
  const delivered = accepted.filter((entry) => entry.text === text);
  expect(delivered).toHaveLength(1);
  expect(starts(again.p).map((action) => action.turnId)).toEqual([delivered[0]!.turnId]);
  expect(actions(again.p).filter((action) => action.type === 'chat/turnComplete' && action.turnId === delivered[0]!.turnId)).toHaveLength(1);
});

it('writes an ordinary queued input to the session store before it acknowledges it, and acknowledges nothing it could not write', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ahpd-queue-persist-'));
  onTestFinished(async () => { await clearFolderSoon(dir); });
  const gate = gated(fileSessions({ dir: join(dir, 'sessions') }));
  const { p, chat, queue, state } = await running(dir, gate.store);

  gate.hold();
  void queue(2, 'q1', 'look there');
  await until(() => gate.waiting() > 0, 'the queued input to be committed');
  expect(answerTo(p, chat, 2), 'no acknowledgement while its write is pending').toBeUndefined();
  gate.release();
  await until(() => answerTo(p, chat, 2) !== undefined, 'the acknowledgement');
  expect(answerTo(p, chat, 2)?.rejectionReason).toBeUndefined();
  // What is on disk at the acknowledgement.
  expect(onDisk(join(dir, 'sessions'))).toEqual([['q1', 'root:host', 'look there']]);

  // A write the store refuses is no acknowledgement, and the queue is as it was.
  gate.refuse();
  await queue(3, 'q2', 'and here');
  await until(() => answerTo(p, chat, 3) !== undefined, 'the refusal');
  expect(answerTo(p, chat, 3)?.rejectionReason).toEqual(expect.any(String));
  expect(queuedIds(await state())).toEqual(['q1']);
});

it('restores two acknowledged queued inputs after the host is killed, in order, by their sender, and runs each once', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ahpd-queue-persist-'));
  onTestFinished(async () => { await clearFolderSoon(dir); });
  const first = await running(dir, fileSessions({ dir: join(dir, 'sessions') }));
  await first.queue(2, 'q1', 'first queued');
  await first.queue(3, 'q2', 'second queued');
  await until(() => answerTo(first.p, first.chat, 3) !== undefined, 'both acknowledgements');
  expect(answerTo(first.p, first.chat, 2)?.rejectionReason).toBeUndefined();
  expect(answerTo(first.p, first.chat, 3)?.rejectionReason).toBeUndefined();
  // The kill: what is on disk now is all a new host gets. The first host is
  // closed only afterwards, and on another copy.
  const killed = join(dir, 'killed');
  cpSync(join(dir, 'sessions'), killed, { recursive: true });

  const { store, state } = await restart(dir, killed, first.chat);
  expect(onDisk(killed), 'the store a kill leaves holds both inputs').toEqual([['q1', 'root:host', 'first queued'], ['q2', 'root:host', 'second queued']]);
  let last: unknown;
  const said = (one: Bag): string => String(((one.message ?? {}) as Bag).text ?? '');
  await until(async () => {
    // Refused until the new host has read its stored sessions back.
    const now = await state().catch((error: unknown) => { last = String(error); return undefined; });
    if (now === undefined) return false;
    last = { turns: ((now.turns as Bag[] | undefined) ?? []).map((one) => [said(one), one.state]), queued: queuedIds(now), active: now.activeTurn !== undefined };
    const turns = (now.turns as Bag[] | undefined) ?? [];
    return turns.filter((one) => one.state === 'complete' && said(one).endsWith('queued')).length >= 2 && queuedIds(now).length === 0;
  }, 'both restored inputs to run', () => last);
  await settle();
  const turns = ((await state()).turns as Bag[]).filter((one) => said(one).endsWith('queued'));
  expect(turns.map((one) => [said(one), one.state])).toEqual([['first queued', 'complete'], ['second queued', 'complete']]);
  // Run as their kept sender, not merely run.
  expect(turns.map((one) => store.sender('steady', String(one.id)))).toEqual(['root:host', 'root:host']);
  // Settled: the store holds none of them, so a further restart runs nothing again.
  expect(onDisk(killed)).toEqual([]);
});

/*
 * #42460: hab queues a Tribe wake behind a seat's running turn; the seat is then
 * archived, which ends that turn, and the input stays kept. On hab1's Trial host
 * the next start woke six archived sessions for such inputs and ran them, one as
 * a seat that ran elsewhere by then. An archived session is not woken for them:
 * they stay kept, said once, for when it is restored.
 */
it('wakes no archived session for the queued inputs it kept, and keeps them', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ahpd-queue-persist-'));
  onTestFinished(async () => { await clearFolderSoon(dir); });
  const first = await running(dir, fileSessions({ dir: join(dir, 'sessions') }));
  await first.queue(2, 'q1', 'first queued');
  await until(() => answerTo(first.p, first.chat, 2) !== undefined, 'the acknowledgement');
  await first.archive();
  await settle();
  const killed = join(dir, 'killed');
  cpSync(join(dir, 'sessions'), killed, { recursive: true });

  const lines: string[] = [];
  await restart(dir, killed, first.chat, (line) => { lines.push(line); });
  await settle(10);
  expect(lines.filter((line) => line.startsWith('resumed ')), 'nothing was woken').toEqual([]);
  expect(lines.filter((line) => line.includes('is archived') && line.includes('1 queued input'))).toHaveLength(1);
  expect(onDisk(killed), 'the input is still kept').toEqual([['q1', 'root:host', 'first queued']]);
});

// An input a turn admitted may have reached its backend before the kill. A host that starts again never runs it a
// second time: it says so once, forgets it, and runs the input behind it (#40764; reconciling it is slice 2).
it('runs no input a turn had admitted before the kill, says so once, and runs the next', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ahpd-queue-persist-'));
  onTestFinished(async () => { await clearFolderSoon(dir); });
  const first = await running(dir, fileSessions({ dir: join(dir, 'sessions') }));
  await first.queue(2, 'q1', 'first queued');
  await first.queue(3, 'q2', 'second queued');
  await until(() => answerTo(first.p, first.chat, 3) !== undefined, 'both acknowledgements');
  const killed = join(dir, 'killed');
  cpSync(join(dir, 'sessions'), killed, { recursive: true });
  // The kill came after q1's admission was written: its entry names the turn that took it.
  const row = readdirSync(killed).filter((name) => name.endsWith('.json')).map((name) => join(killed, name))
    .find((path) => (JSON.parse(readFileSync(path, 'utf8')) as Bag).queued !== undefined);
  if (row === undefined) throw new Error(`no row in ${killed} holds queued inputs`);
  const saved = JSON.parse(readFileSync(row, 'utf8')) as { queued: { pending: Bag[] }[] };
  saved.queued[0]!.pending[0]!.admittedTurnId = 'admitted-before-the-kill';
  writeFileSync(row, JSON.stringify(saved));

  const said: [string, string][] = [];
  const { state } = await restart(dir, killed, first.chat, (line, level) => { said.push([line, String(level)]); });
  const text = (one: Bag): string => String(((one.message ?? {}) as Bag).text ?? '');
  let last: unknown;
  await until(async () => {
    const now = await state().catch((error: unknown) => { last = String(error); return undefined; });
    if (now === undefined) return false;
    last = { turns: ((now.turns as Bag[] | undefined) ?? []).map((one) => [text(one), one.state]), queued: queuedIds(now) };
    return ((now.turns as Bag[] | undefined) ?? []).some((one) => one.state === 'complete' && text(one) === 'second queued') && queuedIds(now).length === 0;
  }, 'the input behind it to run', () => last);
  await settle();
  const turns = ((await state()).turns as Bag[]).filter((one) => text(one).endsWith('queued'));
  expect(turns.map((one) => [text(one), one.state]), 'q1 never ran again').toEqual([['second queued', 'complete']]);
  // And the chat says so, as the host's own notice turn, not only the log.
  const notices = ((await state()).turns as Bag[]).flatMap((one) => ((one.responseParts as Bag[] | undefined) ?? [])
    .filter((part) => part.kind === 'systemNotification').map((part) => [part.content, (part._meta as Bag | undefined)?.kind]));
  expect(notices).toEqual([['A queued message may not have run before the host restarted. Resend it if it is still needed.', 'queuedInputMayNotHaveRun']]);
  expect(said.filter(([line]) => line.includes('may have run before the host stopped'))).toEqual([
    [`${first.chat}: queued input q1 may have run before the host stopped; not run again`, 'warn'],
  ]);
  expect(onDisk(killed)).toEqual([]);
});

// A client the host cannot name an owner for is answered, and its input is kept in memory only (@cto 00c4ee48):
// the host says so once for that client, and writes nothing to the store for it.
it('says once per client that inputs it cannot own are not kept across a restart', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ahpd-queue-persist-'));
  onTestFinished(async () => { await clearFolderSoon(dir); });
  const said: [string, string][] = [];
  const host = createHost({
    path: dir, agents: [steady(dir, 10_000)], sessions: fileSessions({ dir: join(dir, 'sessions') }),
    onEvent: (line, level) => { said.push([line, String(level)]); },
  });
  onTestFinished(async () => { await host.close(); });
  const p = peer();
  const client = host.accept(p);
  await client.handle({ method: 'initialize', params: { clientId: 'stranger', protocolVersions: ['0.9.0'] } });
  await client.handle({ method: 'createSession', params: { channel: 'ahp-session:/steady', provider: 'steady' } });
  const opened = await client.handle({ method: 'subscribe', params: { channel: 'ahp-session:/steady' } }) as { snapshot: { state: { defaultChat: string } } };
  const chat = opened.snapshot.state.defaultChat;
  await client.handle({ method: 'subscribe', params: { channel: chat } });
  const send = (clientSeq: number, action: Bag) => client.handle({ method: 'dispatchAction', params: { channel: chat, clientSeq, action } });
  await send(1, { type: 'chat/turnStarted', turnId: 't1', startedAt: new Date().toISOString(), message: { text: 'first words here', origin: { kind: 'user' } } });
  for (const [seq, id] of [[2, 'q1'], [3, 'q2']] as const) {
    await send(seq, { type: 'chat/pendingMessageSet', kind: 'queued', id, message: { text: `held ${id}`, origin: { kind: 'user' } } });
    await until(() => answerTo(p, chat, seq) !== undefined, `the acknowledgement of ${id}`);
    expect(answerTo(p, chat, seq)?.rejectionReason).toBeUndefined();
  }
  const lines = said.filter(([line]) => line.includes('are not kept across a restart'));
  expect(lines).toEqual([['queued inputs from stranger are not kept across a restart: no verifiable owner', 'info']]);
  expect(onDisk(join(dir, 'sessions'))).toEqual([]);
});

// The running turn takes a queued input sent again as steering, as VS Code's "Send Immediately" sends it: it is no longer
// a queued input, so a host that starts again must not run it a second time.
it('keeps a queued input no more once it is sent again as steering', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ahpd-queue-persist-'));
  onTestFinished(async () => { await clearFolderSoon(dir); });
  const { p, chat, queue, steer } = await running(dir, fileSessions({ dir: join(dir, 'sessions') }));
  await queue(2, 'q1', 'look there');
  await until(() => answerTo(p, chat, 2) !== undefined, 'the acknowledgement');
  expect(onDisk(join(dir, 'sessions'))).toEqual([['q1', 'root:host', 'look there']]);
  await steer(3, 'q1', 'look there');
  await until(() => answerTo(p, chat, 3) !== undefined, 'the steering answer');
  expect(answerTo(p, chat, 3)?.rejectionReason).toBeUndefined();
  await until(() => onDisk(join(dir, 'sessions')).length === 0, 'the kept entry to go', () => onDisk(join(dir, 'sessions')));
});

/*
 * #49373 2.2: a person's second start, while a turn runs, was answered
 * "queued" before its save was through. A save the store refuses then left an
 * unhandled rejection and told the person a message was queued that never was.
 */
it('answers a person\'s second start only once its save is through, and says the reason when the save fails (#49373)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ahpd-queue-second-start-'));
  onTestFinished(async () => { await clearFolderSoon(dir); });
  const gate = gated(fileSessions({ dir: join(dir, 'sessions') }));
  onTestFinished(() => gate.release());
  const { p, chat, start, state } = await running(dir, gate.store);

  // Held: no answer while the save is still being written.
  gate.hold();
  void start(2, 't2', 'second words here');
  await until(() => gate.waiting() > 0, 'the second start to be saved');
  expect(answerTo(p, chat, 2), 'no answer before the save is through').toBeUndefined();
  gate.release();
  await until(() => answerTo(p, chat, 2) !== undefined, 'the answer to the second start');
  expect(answerTo(p, chat, 2)?.rejectionReason).toContain('your message is queued and starts when that turn ends');
  expect(onDisk(join(dir, 'sessions'))).toEqual([['t2', 'root:host', 'second words here']]);
  expect(queuedIds(await state())).toContain('t2');

  // A store that refuses the save is told as a refusal, and nothing is queued.
  gate.refuse();
  await start(3, 't3', 'a third start');
  await until(() => answerTo(p, chat, 3) !== undefined, 'the refusal of the third start');
  expect(answerTo(p, chat, 3)?.rejectionReason).toContain('the disk is full');
  expect(queuedIds(await state())).not.toContain('t3');
  expect(onDisk(join(dir, 'sessions'))).toEqual([['t2', 'root:host', 'second words here']]);
});

/** A host whose backend's turns the case ends itself, as `chat/turnComplete` or `chat/error`. */
async function ending(dir: string, store?: SessionStore) {
  const accepted: { turnId: string; text: string }[] = [];
  let emitAgent: ((action: Bag) => void) | undefined;
  const base = steady(dir, 0);
  const held: Agent = {
    ...base,
    create: async (started) => {
      emitAgent = (action) => { started.emit('chat', action); };
      const session = await base.create(started);
      return { ...session, sendMessage: (turnId, text) => { accepted.push({ turnId, text }); } };
    },
  };
  const run = await running(dir, store ?? fileSessions({ dir: join(dir, 'sessions') }), held);
  const end = (action: Bag): void => {
    if (emitAgent === undefined) throw new Error('the agent was not started');
    emitAgent(action);
  };
  return { accepted, end, ...run };
}

/*
 * #49373 2.3: a turn the host ended by its own time limit (`timedOut`) left the
 * next queued message waiting: the drain looked before the settle had dropped
 * the admitted entry. A backend's own failure still starts nothing.
 */
it('starts the next queued message after a turn the host ended by its own time limit (#49373)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ahpd-queue-timedout-'));
  onTestFinished(async () => { await clearFolderSoon(dir); });
  const { p, chat, queue, accepted, end } = await ending(dir);
  await queue(2, 'q1', 'first queued');
  await queue(3, 'q2', 'second queued');
  await until(() => answerTo(p, chat, 3) !== undefined, 'both acknowledgements');
  expect(answerTo(p, chat, 2)?.rejectionReason).toBeUndefined();

  // t1 ends well: the queued head becomes the next turn.
  end({ type: 'chat/turnComplete', turnId: 't1', duration: 1 });
  await until(() => accepted.some((one) => one.text === 'first queued'), 'the queued head to start');
  const admitted = accepted.find((one) => one.text === 'first queued') as { turnId: string; text: string };

  // That turn ends by the host's own time limit: the next queued message starts.
  end({ type: 'chat/error', turnId: admitted.turnId, duration: 1, part: { kind: 'error', error: { errorType: 'timedOut', message: 'the turn ran past its bound' } } });
  await until(() => accepted.some((one) => one.text === 'second queued'), 'the next queued message after a timed out turn');
  await settle();
  expect(accepted.filter((one) => one.text === 'first queued')).toHaveLength(1);
  expect(accepted.filter((one) => one.text === 'second queued')).toHaveLength(1);
});

it('starts nothing after a backend\'s own failure (sendFailed), only after the host\'s time limit (#49373)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ahpd-queue-sendfailed-'));
  onTestFinished(async () => { await clearFolderSoon(dir); });
  const { p, chat, queue, accepted, end } = await ending(dir);
  await queue(2, 'q1', 'first queued');
  await queue(3, 'q2', 'second queued');
  await until(() => answerTo(p, chat, 3) !== undefined, 'both acknowledgements');

  end({ type: 'chat/turnComplete', turnId: 't1', duration: 1 });
  await until(() => accepted.some((one) => one.text === 'first queued'), 'the queued head to start');
  const admitted = accepted.find((one) => one.text === 'first queued') as { turnId: string; text: string };

  end({ type: 'chat/error', turnId: admitted.turnId, duration: 1, part: { kind: 'error', error: { errorType: 'sendFailed', message: 'the server went away' } } });
  await settle(20);
  expect(accepted.some((one) => one.text === 'second queued'), 'a backend failure starts nothing').toBe(false);
});

/*
 * #49373 2.4: the save that settles an admitted entry failing left the chat's
 * queue stopped until the host restarted, with only a log line. The queue now
 * moves on, the chat is told, and nothing is run twice.
 */
it('moves the queue on when the settle save is refused, and says so in the chat (#49373)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ahpd-queue-settle-refused-'));
  onTestFinished(async () => { await clearFolderSoon(dir); });
  const gate = gated(fileSessions({ dir: join(dir, 'sessions') }));
  onTestFinished(() => gate.release());
  const { p, chat, queue, accepted, end, state } = await ending(dir, gate.store);
  await queue(2, 'q1', 'first queued');
  await queue(3, 'q2', 'second queued');
  await until(() => answerTo(p, chat, 3) !== undefined, 'both acknowledgements');

  end({ type: 'chat/turnComplete', turnId: 't1', duration: 1 });
  await until(() => accepted.some((one) => one.text === 'first queued'), 'the queued head to start');
  const admitted = accepted.find((one) => one.text === 'first queued') as { turnId: string; text: string };

  // The admitted turn ends, and the store refuses the save that settles it.
  gate.refuseOnce();
  end({ type: 'chat/turnComplete', turnId: admitted.turnId, duration: 1 });
  await until(() => accepted.some((one) => one.text === 'second queued'), 'the queue to move on past the refused save');
  await settle();
  expect(accepted.filter((one) => one.text === 'first queued')).toHaveLength(1);
  expect(accepted.filter((one) => one.text === 'second queued')).toHaveLength(1);
  // The person is told in the chat, not only in the log.
  const turns = ((await state()).turns as Bag[] | undefined) ?? [];
  const notice = turns.flatMap((turn) => (Array.isArray(turn.responseParts) ? turn.responseParts as Bag[] : []))
    .find((part) => part.kind === 'systemNotification');
  expect(notice?.content, 'a notice in the chat says the waiting list could not be saved').toBe(NOT_SAVED('the disk is full'));
});

/*
 * #49373 2.4, the save at a job's start: the write that admits a queued message
 * was refused, and the queue was released with only a log line. The chat is
 * told, the message stays waiting, and the next thing that moves the chat tries
 * the queue again; nothing retries itself in a loop.
 */
it('says the waiting list could not be saved when the admit save is refused, and tries again when a new message comes (#49373)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ahpd-queue-admit-refused-'));
  onTestFinished(async () => { await clearFolderSoon(dir); });
  const gate = gated(fileSessions({ dir: join(dir, 'sessions') }));
  onTestFinished(() => gate.release());
  const { p, chat, queue, accepted, end, state } = await ending(dir, gate.store);
  await queue(2, 'q1', 'first queued');
  await until(() => answerTo(p, chat, 2) !== undefined, 'the first acknowledgement');

  // t1 ends; the drain tries to admit q1 and the store refuses that save once.
  gate.refuseOnce();
  end({ type: 'chat/turnComplete', turnId: 't1', duration: 1 });
  await until(() => gate.refusals() === 1, 'the refused admit save');
  await settle();
  expect(accepted.filter((one) => one.text !== 'first words here'), 'nothing starts on a refused admit save').toEqual([]);

  // The chat says the waiting list could not be saved.
  const notices = async (): Promise<string[]> => {
    const turns = ((await state()).turns as Bag[] | undefined) ?? [];
    return turns.flatMap((turn) => (Array.isArray(turn.responseParts) ? turn.responseParts as Bag[] : []))
      .filter((part) => part.kind === 'systemNotification')
      .map((part) => String(part.content ?? ''));
  };
  expect(await notices()).toContain(NOT_SAVED('the disk is full'));
  // It stays waiting, and does not try itself again in a loop.
  expect(queuedIds(await state())).toEqual(['q1']);
  await settle(20);
  expect(gate.refusals(), 'no retry loop by itself').toBe(1);
  expect(accepted.filter((one) => one.text !== 'first words here')).toEqual([]);

  // A second message comes: the chat moves, the queue is tried again, both run in order, once.
  await queue(3, 'q2', 'second queued');
  await until(() => accepted.some((one) => one.text === 'first queued'), 'the first queued message to start');
  const first = accepted.find((one) => one.text === 'first queued') as { turnId: string; text: string };
  end({ type: 'chat/turnComplete', turnId: first.turnId, duration: 1 });
  await until(() => accepted.some((one) => one.text === 'second queued'), 'the second queued message to start');
  await settle();
  expect(accepted.filter((one) => one.text !== 'first words here').map((one) => one.text)).toEqual(['first queued', 'second queued']);
});

/*
 * #49373 2.4, the notice and a running turn: the save that settles an admitted
 * entry is slow, a person's new message starts its own job in that moment, and
 * the save then fails. The notice must not take the running job's place; it
 * waits for that job's end and stands after it, once.
 */
it('holds the settle notice while a new message runs its job, and writes it after that job (#49373)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ahpd-queue-settle-held-'));
  onTestFinished(async () => { await clearFolderSoon(dir); });
  const gate = gated(fileSessions({ dir: join(dir, 'sessions') }));
  onTestFinished(() => gate.release());
  const { p, chat, queue, start, accepted, end, state } = await ending(dir, gate.store);
  await queue(2, 'q1', 'first queued');
  await until(() => answerTo(p, chat, 2) !== undefined, 'the acknowledgement');

  // t1 ends well; q1 becomes the next turn.
  end({ type: 'chat/turnComplete', turnId: 't1', duration: 1 });
  await until(() => accepted.some((one) => one.text === 'first queued'), 'the queued head to start');
  const admitted = accepted.find((one) => one.text === 'first queued') as { turnId: string; text: string };

  // q1 ends while the store holds the settle save.
  gate.hold();
  end({ type: 'chat/turnComplete', turnId: admitted.turnId, duration: 1 });
  await until(() => gate.waiting() > 0, 'the held settle save');

  // A person's new message starts a job while that save is still pending.
  await start(4, 't2', 'second job');
  await until(() => accepted.some((one) => one.turnId === 't2'), 'the new job to start');
  expect((await state()).activeTurn, 'the new job runs').toMatchObject({ id: 't2' });

  // The save fails: the notice is held, and the running job keeps its place.
  gate.fail();
  await settle(20);
  expect((await state()).activeTurn, 'the running job keeps its place').toMatchObject({ id: 't2' });
  expect(noticeParts(await state()), 'no notice while the new job runs').toEqual([]);
  expect(accepted.filter((one) => one.turnId === 't2')).toHaveLength(1);

  // The job answers and ends: its answer stays, and the notice stands after it, once.
  end({ type: 'chat/responsePart', turnId: 't2', part: { kind: 'markdown', id: 'p1', content: 'the new answer' } });
  end({ type: 'chat/turnComplete', turnId: 't2', duration: 1 });
  await settle(20);
  const turns = ((await state()).turns as Bag[] | undefined) ?? [];
  const job = turns.find((turn) => turn.id === 't2') as Bag | undefined;
  expect(job?.state, 'the new job ended normally').toBe('complete');
  expect((job?.responseParts as Bag[] | undefined)?.some((part) => part.kind === 'markdown' && part.content === 'the new answer'), 'the answer is there').toBe(true);
  expect(noticeParts(await state()).map((part) => part.content), 'the notice stands once').toEqual([NOT_SAVED('the disk is full')]);
  const last = turns.at(-1) as Bag | undefined;
  expect(last?.id, 'the notice is the last turn, after the job').not.toBe('t2');
  expect(last?.state).toBe('complete');
  expect((last?.responseParts as Bag[] | undefined)?.map((part) => part.kind)).toEqual(['systemNotification']);
  expect(turns.indexOf(job as Bag), 'the job is in history before the notice').toBeLessThan(turns.indexOf(last as Bag));
  expect(accepted.filter((one) => one.turnId === 't2')).toHaveLength(1);
});

/*
 * #49373 2.4, a failed turn's notice and the queue: the admitted turn ends with
 * a resumable `sendFailed` and the save that settles it fails too. The notice
 * is written after the failed turn; holdsTheQueue must still read the failed
 * turn, not the notice, and keep the waiting messages held.
 */
it('still holds the waiting messages when a resumable failure and a refused settle save write a notice (#49373)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ahpd-queue-sendfailed-notice-'));
  onTestFinished(async () => { await clearFolderSoon(dir); });
  const gate = gated(fileSessions({ dir: join(dir, 'sessions') }));
  onTestFinished(() => gate.release());
  const { p, chat, queue, accepted, end, state } = await ending(dir, gate.store);
  await queue(2, 'q1', 'first queued');
  await queue(3, 'q2', 'second queued');
  await until(() => answerTo(p, chat, 3) !== undefined, 'both acknowledgements');

  end({ type: 'chat/turnComplete', turnId: 't1', duration: 1 });
  await until(() => accepted.some((one) => one.text === 'first queued'), 'the queued head to start');
  const admitted = accepted.find((one) => one.text === 'first queued') as { turnId: string; text: string };

  // That turn ends with a resumable sendFailed, and the settle save is refused.
  gate.refuseOnce();
  end({
    type: 'chat/error', turnId: admitted.turnId, duration: 1,
    part: { kind: 'error', error: { errorType: 'sendFailed', message: 'the server went away' }, resumable: true },
  });
  await until(() => gate.refusals() === 1, 'the refused settle save');
  await settle();
  expect(noticeParts(await state()).map((part) => part.content), 'the chat is told').toEqual([NOT_SAVED('the disk is full')]);
  expect(accepted.filter((one) => one.text === 'second queued'), 'a resumable failure starts nothing').toEqual([]);

  // A new message comes: the notice stands last in the chat, and the queue stays held.
  await queue(4, 'q3', 'third queued');
  await until(() => answerTo(p, chat, 4) !== undefined, 'the third acknowledgement');
  await settle(20);
  expect(accepted.filter((one) => one.text === 'second queued' || one.text === 'third queued'), 'the waiting messages stay held').toEqual([]);
  expect(queuedIds(await state())).toEqual(['q2', 'q3']);
  expect(noticeParts(await state()).map((part) => part.content), 'the notice stands once').toEqual([NOT_SAVED('the disk is full')]);
});
