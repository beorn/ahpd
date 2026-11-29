import { expect, it } from 'vitest';
import { createQueueDrain } from '../src/host/queuedrain.js';
import type { HostContext } from '../src/host/context.js';
import type { Bag } from '../src/types/common.js';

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
function fixture() {
  const state: Bag = {
    activeTurn: { id: 't1' },
    queuedMessages: [{ id: 'q1', message: { text: 'the wake that was stranded' } }],
  };
  const dispatched: Bag[] = [];
  const started: string[] = [];
  const ctx = {
    byChat: new Map([['chat-1', { uri: 'session-1', chat: {} }]]),
    sessions: new Map(),
    stateOf: (chat: string) => (chat === 'chat-1' ? state : undefined),
    dispatch: (_chat: string, action: Bag) => { dispatched.push(action); },
    log: () => undefined,
    ownerFor: () => undefined,
    senders: new Map(),
    kept: { setSender: () => undefined },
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
  return { state, drain: createQueueDrain(ctx as unknown as HostContext), dispatched, started };
}

const settle = async (): Promise<void> => { await new Promise((resolve) => setTimeout(resolve, 0)); };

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
