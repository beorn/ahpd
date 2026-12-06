import { expect, it } from 'vitest';
import { createTurn } from '../src/session/turn.js';
import type { Bag } from '@ahpd/sdk';
import type { SessionContext } from '../src/session/context.js';

/*
 * #41279 (b): a queued message never vanishes in silence.
 *
 * A prompt the host said the start of can wait behind a turn the server still
 * runs. When the bridge will never send it - the server went away, or the turn
 * was stopped - it is answered as a failed send on its own turn, so the person
 * reads why, rather than being left with a start nothing finishes. The host
 * serializes turns, so this queue is reached by a stop a backend ignored and by
 * the host's own sends; whatever puts a prompt there, the rule is the same.
 */
const waiting = () => {
  const said: Bag[] = [];
  const ctx = {
    emit: (_channel: string, action: Bag) => { said.push(action); },
    start: { emit: (_channel: string, action: Bag) => { said.push(action); } },
    inside: undefined,
    turns: new Map(),
    disposed: false,
    // A turn the server still runs: nothing new is sent until it ends.
    active: { id: 'held', startedAt: new Date(0).toISOString() },
    agentTurnId: undefined,
    pendingTurns: [],
    replaced: new Set<string>(),
    cancelRequested: false,
  } as unknown as SessionContext;
  return { ctx, said, turn: createTurn(ctx) };
};

it('answers a queued prompt as a failed send when its server went away, and rejects what sendMessage returned', async () => {
  const { ctx, said, turn } = waiting();
  const handed = turn.sendMessage('queued', 'and this', undefined, { origin: { kind: 'user' } });
  const refused = handed.catch((error: unknown) => error);
  expect(ctx.pendingTurns.map((one) => one.turnId)).toEqual(['queued']);

  turn.unsentPending("Not sent: the agent's server went away before this message ran. Send it again.");

  expect(ctx.pendingTurns).toEqual([]);
  expect(said).toMatchObject([{
    type: 'chat/error',
    turnId: 'queued',
    part: { kind: 'error', error: { errorType: 'sendFailed', message: "Not sent: the agent's server went away before this message ran. Send it again." } },
  }]);
  expect(String(await refused)).toBe("Error: Not sent: the agent's server went away before this message ran. Send it again.");
});

it('answers a queued prompt the stop cleared, in the same words the stop gives the person', async () => {
  const { ctx, said, turn } = waiting();
  const handed = turn.sendMessage('waiting', 'and that', undefined, { origin: { kind: 'user' } });
  const refused = handed.catch((error: unknown) => error);

  turn.unsentPending('Not sent: the turn was cancelled.');

  expect(ctx.pendingTurns).toEqual([]);
  expect(said).toMatchObject([{
    type: 'chat/error',
    turnId: 'waiting',
    part: { kind: 'error', error: { errorType: 'sendFailed', message: 'Not sent: the turn was cancelled.' } },
  }]);
  expect(String(await refused)).toBe('Error: Not sent: the turn was cancelled.');
});
