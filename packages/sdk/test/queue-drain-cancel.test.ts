import { expect, it, vi } from 'vitest';
import { createQueueDrain } from '../src/host/queuedrain.js';
import { checkPendingStanding, rememberStandingCapability, STANDING_CHECK, standingTimesOf } from '../src/queued-standing.js';
import type { StandingFailure } from '../src/queued-standing.js';
import type { HostContext } from '../src/host/context.js';
import type { Bag } from '../src/types/common.js';
import type { Connection } from '../src/types/host.js';

/*
 * #39357: a cancelled turn stranded the chat's queue.
 *
 * A queued head becomes a turn once a turn ends well; a cancelled one left it
 * waiting for a turn nothing starts, and the seat held the wake until a voice
 * called it an hour later. The drain now runs after a cancel the person did
 * not ask for, and still starts nothing after one they did: agent-acp stamps
 * `reason: 'interrupted'` for a stop and `reason: 'cancelled'` for every other
 * cancel. Only a named `cancelled` drains; a cancel that carries no reason is
 * treated as a stop, since starting a turn the person stopped is the worse
 * failure (@cto's review of PR #140).
 */
function fixture(options: Pick<HostContext['options'], 'queuedMessageWithdrawal'> = {}) {
  const state: Bag = {
    activeTurn: { id: 't1' },
    queuedMessages: [{ id: 'q1', message: { text: 'the wake that was stranded' } }],
  };
  const dispatched: Bag[] = [];
  const started: string[] = [];
  const logs: string[] = [];
  const ctx = {
    options,
    byChat: new Map([['chat-1', { uri: 'session-1', chat: {} }]]),
    sessions: new Map(),
    stateOf: (chat: string) => (chat === 'chat-1' ? state : undefined),
    dispatch: (_chat: string, action: Bag) => {
      dispatched.push(action);
      const removed = action.type === 'chat/turnStarted' ? action.queuedMessageId
        : action.type === 'chat/pendingMessageRemoved' ? action.id : undefined;
      if (removed !== undefined) {
        state.queuedMessages = (state.queuedMessages as Bag[]).filter((one) => one.id !== removed);
      }
    },
    log: (line: string) => { logs.push(line); },
    ownerFor: () => undefined,
    senders: new Map(),
    kept: { setSender: () => undefined, flags: () => 0, chatFlags: () => 0 },
    forgetSender: () => undefined,
    forgetKeys: () => undefined,
    messageAttachments: () => ({ attachments: [] }),
    messageOf: (text: string) => ({ text }),
    modelIn: (model: unknown) => model,
    messageFrom: (from: unknown) => from,
    getProviderForChat: () => ({ provider: 'test' }),
    beginTurn: (run: () => unknown) => { run(); },
    beginOrRun: (...args: unknown[]) => { started.push(String(args[2])); return true; },
    cancelledTurns: new Map(),
    withSenderSaid: (start: Bag) => start,
    raiseTurnEnd: () => undefined,
  };
  return { state, drain: createQueueDrain(ctx as unknown as HostContext), dispatched, started, logs };
}

const settle = async (): Promise<void> => { await new Promise((resolve) => setTimeout(resolve, 0)); };

const rootSender = { root: true, clientId: 'hosted-delivery' } as Connection;

const wake = (ids: string[]): Bag => ({
  id: 'q1',
  message: { text: 'read inbox', _meta: { fixtureIds: ids } },
});

const terminalTurn = { type: 'chat/turnComplete', turnId: 't1' };
const ordinary = { id: 'q2', message: { text: 'ordinary prompt' } };

it.each([
  { name: 'all represented rows have settled', ids: ['answered', 'also-answered'], expectedStart: 'q2' },
  { name: 'a joined row is still pending', ids: ['answered', 'still-open'], expectedStart: 'q1' },
  { name: 'settlement is unknown', ids: ['answered', 'unknown'], expectedStart: 'q1' },
])('admits the right queue head when $name', async ({ ids, expectedStart }) => {
  const { state, drain, dispatched, logs } = fixture({
    queuedMessageWithdrawal: ({ meta }) =>
      (meta.fixtureIds as string[]).every((id) => id === 'answered' || id === 'also-answered') ? ids.join(', ') : undefined,
  });
  state.queuedMessages = [wake(ids), ordinary];
  drain.pendingSet('chat-1', 'q1', rootSender);
  state.activeTurn = undefined;
  drain.turnEnded('chat-1', terminalTurn);
  await settle();

  expect(dispatched.filter((action) => action.type === 'chat/turnStarted').map((action) => action.queuedMessageId)).toEqual([expectedStart]);
  if (expectedStart === 'q2') {
    expect(dispatched).toContainEqual({ type: 'chat/pendingMessageRemoved', kind: 'queued', id: 'q1' });
    expect(logs.filter((line) => line.includes('q1') && line.includes('answered, also-answered'))).toHaveLength(1);
  } else {
    expect(dispatched.some((action) => action.type === 'chat/pendingMessageRemoved')).toBe(false);
  }
});

it('rechecks the queue when a pending wake joins during a settled read', async () => {
  const initial = wake(['answered']);
  let finish: (reason: string) => void = () => { throw new Error('admission lookup did not start'); };
  const { state, drain, dispatched } = fixture({
    queuedMessageWithdrawal: ({ meta }) =>
      (meta.fixtureIds as string[]).includes('still-open') ? undefined : new Promise<string>((resolve) => { finish = resolve; }),
  });
  state.queuedMessages = [initial];
  drain.pendingSet('chat-1', 'q1', rootSender);
  state.activeTurn = undefined;
  drain.turnEnded('chat-1', terminalTurn);
  await settle();
  state.queuedMessages = [wake(['answered', 'still-open'])];
  drain.pendingSet('chat-1', 'q1', rootSender);
  finish('answered');
  await settle();
  expect(dispatched).toEqual([expect.objectContaining({ type: 'chat/turnStarted', queuedMessageId: 'q1' })]);
  expect(dispatched[0]?.message).toMatchObject({ _meta: { fixtureIds: ['answered', 'still-open'] } });
});

it('starts the head when its withdrawal check fails or exceeds the deadline', async () => {
  vi.useFakeTimers();
  try {
    const errors = [
      { reason: 'failed', check: () => { throw new Error('lookup failed'); } },
      { reason: 'timed out', check: () => new Promise<string>(() => {}) },
    ];
    for (const { reason, check } of errors) {
      const { state, drain, dispatched, logs } = fixture({ queuedMessageWithdrawal: check });
      state.queuedMessages = [wake(['answered'])];
      drain.pendingSet('chat-1', 'q1', rootSender);
      state.activeTurn = undefined;
      drain.turnEnded('chat-1', terminalTurn);
      await vi.runAllTimersAsync();
      expect(dispatched).toEqual([expect.objectContaining({ type: 'chat/turnStarted', queuedMessageId: 'q1' })]);
      expect(logs.some((line) => line.includes(reason))).toBe(true);
    }
  } finally {
    vi.useRealTimers();
  }
});

/** hh #39624: at the turn's own end, before anything else is said on the chat. */
it.each(['chat/turnComplete', 'chat/error'])('gives a message offered to the turn back at its %s, and never starts it', async (type) => {
  const { state, drain, dispatched, started } = fixture();
  state.queuedMessages = [];
  state.steeringMessage = { id: 's1', message: { text: 'offered', _meta: { 'ahpd.steerInto': 't1' } } };
  drain.pendingSet('chat-1', 's1', rootSender);
  expect(dispatched).toEqual([]);
  delete state.activeTurn;
  drain.turnEnded('chat-1', { type, turnId: 't1' });
  expect(dispatched).toEqual([{ type: 'chat/pendingMessageRemoved', kind: 'steering', id: 's1', _meta: { 'ahpd.notTaken': 'returned' } }]);
  delete state.steeringMessage;
  await settle();
  expect(started).toEqual([]);
});

it('a cancelled turn that was not a stop starts the queued head', async () => {
  const { state, drain, dispatched, started } = fixture();
  state.activeTurn = undefined;
  drain.turnEnded('chat-1', { type: 'chat/turnCancelled', turnId: 't1', duration: 5, reason: 'cancelled' });
  await settle();
  expect(started).toHaveLength(1);
  const start = dispatched.find((action) => action.type === 'chat/turnStarted');
  expect(start?.queuedMessageId).toBe('q1');
});

it('a cancelled turn with no reason starts nothing, because unknown is a stop', async () => {
  const { state, drain, started } = fixture();
  state.activeTurn = undefined;
  drain.turnEnded('chat-1', { type: 'chat/turnCancelled', turnId: 't1', duration: 5 });
  await settle();
  expect(started).toHaveLength(0);
});

it("a person's stop still starts nothing", async () => {
  const { state, drain, started } = fixture();
  state.activeTurn = undefined;
  drain.turnEnded('chat-1', { type: 'chat/turnCancelled', turnId: 't1', duration: 5, reason: 'interrupted' });
  await settle();
  expect(started).toHaveLength(0);
});

it('keeps a marked host stop pending when the backend stamped it as cancelled', async () => {
  const { state, drain, started } = fixture();
  state.activeTurn = undefined;
  drain.askStop('chat-1', 't1');
  drain.turnEnded('chat-1', { type: 'chat/turnCancelled', turnId: 't1', duration: 5, reason: 'cancelled' });
  await settle();
  expect(started).toHaveLength(0);
});

it('refuses unclassified queued work on an older nested hub connection', async () => {
  const { state, drain, dispatched, started } = fixture();
  const nested = { root: true, clientId: 'ahpd-nested-fixture' } as Connection;
  drain.pendingSet('chat-1', 'q1', nested);

  state.activeTurn = undefined;
  drain.turnEnded('chat-1', { type: 'chat/turnComplete', turnId: 't1' });
  await settle();

  expect(started).toHaveLength(0);
  expect(dispatched).toContainEqual(expect.objectContaining({
    type: 'chat/error',
    part: expect.objectContaining({ error: expect.objectContaining({ errorType: 'hub-no-standing-capability' }) }),
  }));
});

const standingHub = (request: Connection['peer']['request']): Connection => {
  const hub: Connection = {
    root: true,
    clientId: 'ahpd-nested-fixture',
    connectedAt: 0,
    activeSubscriptions: new Set(),
    tokens: new Map(),
    peer: {
      request,
      send: () => {},
      notify: () => {},
      answered: () => {},
      close: () => {},
    },
  };
  rememberStandingCapability(hub, { [STANDING_CHECK]: true });
  return hub;
};

it('reports an invalid standing reply by name and waits for a valid admission', async () => {
  let attempts = 0;
  const hub = standingHub(async () => ++attempts === 1 ? { admit: false, reason: 'unexpected' } : { admit: true });
  const reports: StandingFailure[] = [];

  await expect(checkPendingStanding(hub, 'session-1', 'q1', standingTimesOf(undefined), () => true,
    (failure) => { reports.push(failure); })).resolves.toBeUndefined();
  expect(reports).toEqual([{ reason: 'hub-answer-invalid', detail: expect.stringContaining('unexpected') }]);
  expect(attempts).toBe(2);
});

it('checks standing even when the node configures no retries', async () => {
  const hub = standingHub(async () => ({ admit: false, reason: 'principal-removed' }));

  await expect(checkPendingStanding(hub, 'session-1', 'q1', standingTimesOf({ askAfterMs: [] }), () => true, () => {}))
    .resolves.toEqual({ reason: 'principal-removed' });
});

it('refuses the revoked principal’s queued turn and drains the next message', async () => {
  const { state, drain, dispatched, started } = fixture();
  let standing = true;
  const removed = { principal: { standing: () => standing } } as Connection;
  (state.queuedMessages as Bag[]).push({ id: 'q2', message: { text: 'the remaining member’s request' } });
  drain.pendingSet('chat-1', 'q1', removed);

  standing = false;
  state.activeTurn = undefined;
  drain.turnEnded('chat-1', { type: 'chat/turnComplete', turnId: 't1' });
  await settle();

  const [refused, next] = dispatched.filter((action) => action.type === 'chat/turnStarted');
  expect(refused?.queuedMessageId).toBe('q1');
  expect(next?.queuedMessageId).toBe('q2');
  expect(dispatched.find((action) => action.type === 'chat/error')).toMatchObject({
    turnId: refused?.turnId,
    part: { error: { errorType: 'principal-removed' } },
  });
  expect(started).toEqual([next?.turnId]);
});
