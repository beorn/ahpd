import { expect, it } from 'vitest';
import { createQueueDrain } from '../src/host/queuedrain.js';
import type { HostContext } from '../src/host/context.js';
import type { Bag } from '../src/types/common.js';

/*
 * #39380 (@cto review of the follow-up head): a cancel that names itself
 * `interrupted` - a sleep, deliberately - starts nothing, which is right: the
 * seat is parking and must not be handed a turn. The queue is not lost by
 * that, and this pins why: the NEXT turn that ends well drains the queue as it
 * always has, so a slept seat's stranded wake starts when the seat wakes and
 * its delivery turn completes. Without this arm, `interrupted` could strand a
 * queue until something else happened to complete a turn, and nobody would
 * know which way it went.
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

it("a turned ended as a person's stop starts nothing, and the next completed turn starts the head", async () => {
  const { state, drain, dispatched, started } = fixture();
  state.activeTurn = undefined;
  drain.turnEnded('chat-1', { type: 'chat/turnCancelled', turnId: 't1', duration: 5, reason: 'interrupted' });
  await settle();
  expect(started).toHaveLength(0);
  drain.turnEnded('chat-1', { type: 'chat/turnComplete', turnId: 't2', duration: 5 });
  await settle();
  expect(started).toHaveLength(1);
  const start = dispatched.find((action) => action.type === 'chat/turnStarted');
  expect(start?.queuedMessageId).toBe('q1');
});
