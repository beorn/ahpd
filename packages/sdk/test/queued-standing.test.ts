import { expect, it } from 'vitest';
import { createQueueDrain } from '../src/host/queuedrain.js';
import { REMOVED_TURN } from '../src/host/common.js';
import type { HostContext } from '../src/host/context.js';
import type { Bag } from '../src/types/common.js';
import type { Connection } from '../src/types/host.js';
import type { Owner } from '../src/types/usage.js';
import type { Principal } from '../src/types/users.js';

/*
 * A queued message starts while the person who queued it still stands.
 *
 * The drain keeps the principal with the message, and both the drain and
 * `beginOrRun` ask it again before the turn begins. A person removed while
 * their message waited ends it `rejected` with `principal-removed`, and the
 * queue goes on with the message behind it.
 */

function fixture() {
  const state: Bag = { activeTurn: { id: 't1' }, queuedMessages: [] as Bag[] };
  const dispatched: Bag[] = [];
  const started: string[] = [];
  const calls: unknown[][] = [];
  const known = new Map<Owner, Principal>();
  const ctx = {
    byChat: new Map([['chat-1', { uri: 'session-1', chat: {} }]]),
    sessions: new Map(),
    options: {},
    stateOf: (chat: string) => (chat === 'chat-1' ? state : undefined),
    dispatch: (_chat: string, action: Bag) => {
      dispatched.push(action);
      if (action.type === 'chat/turnStarted') {
        state.queuedMessages = (state.queuedMessages as Bag[]).filter((one) => one.id !== action.queuedMessageId);
      }
      if (action.type === 'chat/pendingMessageSet' && action.kind === 'queued') {
        state.queuedMessages = [...(state.queuedMessages as Bag[]), { id: action.id, message: action.message }];
      }
    },
    log: () => undefined,
    ownerFor: () => undefined,
    principalFor: (owner: Owner | undefined) => (owner === undefined ? undefined : known.get(owner)),
    senders: new Map(),
    kept: { setSender: () => undefined, flags: () => 0, chatFlags: () => 0 },
    forgetSender: () => undefined,
    forgetKeys: () => undefined,
    messageAttachments: () => ({ attachments: [] }),
    messageOf: (text: string) => ({ text }),
    modelIn: (model: unknown) => model,
    messageFrom: (from: unknown) => from,
    getProviderForChat: () => ({ provider: 'test' }),
    beginTurn: (begin: () => unknown, refused: (why: string) => void) => {
      const answer = begin();
      if (typeof answer === 'string') refused(answer);
    },
    beginOrRun: (...args: unknown[]) => {
      calls.push(args);
      const principal = args[11] as Principal | undefined;
      if (principal?.standing?.() === false) return REMOVED_TURN;
      started.push(String(args[2]));
      return undefined;
    },
    cancelledTurns: new Map(),
    withSenderSaid: (start: Bag) => start,
    raiseTurnEnd: () => undefined,
  };
  return { state, drain: createQueueDrain(ctx as unknown as HostContext), dispatched, started, calls, known };
}

const settle = async (): Promise<void> => { await new Promise((resolve) => { setTimeout(resolve, 0); }); };

it('ends a removed sender\'s queued message as rejected and starts the next', async () => {
  const { state, drain, dispatched, started } = fixture();
  let standing = true;
  const removed = { principal: { id: 'ana', roles: [], can: () => true, standing: () => standing } } as unknown as Connection;
  (state.queuedMessages as Bag[]).push({ id: 'q1', message: { text: 'the removed member\'s request' } });
  drain.pendingSet('chat-1', 'q1', removed);
  (state.queuedMessages as Bag[]).push({ id: 'q2', message: { text: 'the remaining member\'s request' } });

  standing = false;
  state.activeTurn = undefined;
  drain.turnEnded('chat-1', { type: 'chat/turnComplete', turnId: 't1' }, undefined);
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

it('ends a host-queued message as rejected when its owner has been removed', async () => {
  const { state, drain, dispatched, started, known } = fixture();
  let standing = true;
  known.set('team:one', { id: 'ana', roles: [], can: () => true, standing: () => standing });
  drain.enqueue('chat-1', 'q1', 'the wake', undefined, { owner: 'team:one' });

  standing = false;
  state.activeTurn = undefined;
  drain.drainQueue('chat-1');
  await settle();

  expect(dispatched.find((action) => action.type === 'chat/error')).toMatchObject({
    part: { error: { errorType: 'principal-removed' } },
  });
  expect(started).toEqual([]);
});

it('starts a host-queued message whose owner was never met, as it did before', async () => {
  const { drain, dispatched, started, calls, state } = fixture();
  drain.enqueue('chat-1', 'q1', 'the wake', undefined, { owner: 'team:none' });

  state.activeTurn = undefined;
  drain.drainQueue('chat-1');
  await settle();

  expect(started).toHaveLength(1);
  expect(calls[0]?.[11]).toBeUndefined();
  expect(dispatched.some((action) => action.type === 'chat/error')).toBe(false);
});
