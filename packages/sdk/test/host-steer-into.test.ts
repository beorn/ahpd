/**
 * hh #39624: a message offered to one running turn joins it or comes back, and this host never starts it.
 *
 * Unmarked steering a turn did not take is started by this host as the next turn. The plugin that offered it holds the
 * permission to start it, so it has to hear "not taken" as something other than the plain removal that means "taken".
 */
import { expect, it } from 'vitest';
import { createHost } from '../src/host.js';
import { echo } from '../../../examples/echo/agent.js';
import type { Start } from '../src/types/agent.js';
import type { Bag } from '../src/types/common.js';
import type { Peer } from '../src/types/rpc.js';

const DIR = '/tmp/ahpd-steer-into';

const settle = async (): Promise<void> => { for (let i = 0; i < 40; i++) await new Promise((r) => { setTimeout(r, 0); }); };

/** A chat with turn `a` running, on a backend that answers each hand-off as `answer` says. */
async function running(answer: (id: string, emit: (action: Bag) => void) => boolean | Promise<boolean>) {
  const notes: { method: string; params: unknown }[] = [];
  const peer: Peer = { send: () => {}, notify: (method, params) => { notes.push({ method, params }); }, request: async () => ({}), answered: () => {}, close: () => {} };
  const base = echo({ path: DIR, pace: 10_000 });
  const handed: string[] = [];
  let emit: (action: Bag) => void = () => {};
  const host = createHost({ path: DIR, agents: [{ ...base, provider: 'steady', displayName: 'Steady', create: (start: Start) => {
    emit = (action) => { start.emit('chat', action as never); };
    return { ...base.create(start), sendSteeringMessage: ({ id }) => { handed.push(id); return answer(id, emit); } };
  } }] });
  const client = host.accept(peer);
  const hello = await client.handle({ method: 'initialize', params: { clientId: 'probe', protocolVersions: ['0.9.0'] } }) as { _meta?: Bag };
  const uri = 'ahp-session:/steady';
  await client.handle({ method: 'createSession', params: { channel: uri, provider: 'steady' } });
  const chat = (await client.handle({ method: 'subscribe', params: { channel: uri } }) as { snapshot: { state: { defaultChat: string } } }).snapshot.state.defaultChat;
  await client.handle({ method: 'subscribe', params: { channel: chat } });
  let clientSeq = 0;
  const dispatch = async (action: Bag): Promise<void> => {
    clientSeq += 1;
    await client.handle({ method: 'dispatchAction', params: { channel: chat, clientSeq, action } });
    await settle();
  };
  const turn = (turnId: string) => dispatch({ type: 'chat/turnStarted', turnId, startedAt: new Date().toISOString(), message: { text: turnId, origin: { kind: 'user' } } });
  const offer = (id: string, into?: string) => dispatch({ type: 'chat/pendingMessageSet', kind: 'steering', id,
    message: { text: id, origin: { kind: 'user' }, ...(into === undefined ? {} : { _meta: { 'ahpd.steerInto': into } }) } });
  const said = (type: string): Bag[] => notes.filter((one) => one.method === 'action').map((one) => one.params as { channel: string; action: Bag })
    .filter((one) => one.channel === chat && one.action.type === type).map((one) => one.action);
  const answers = () => said('chat/pendingMessageRemoved').map((one) => [one.id, (one._meta as Bag | undefined)?.['ahpd.notTaken'] ?? 'taken']);
  const starts = () => said('chat/turnStarted').map((one) => one.queuedMessageId ?? one.turnId);
  const state = async (): Promise<Bag> => (await client.handle({ method: 'subscribe', params: { channel: chat } }) as { snapshot: { state: Bag } }).snapshot.state;
  await turn('a');
  return { hello, handed, emit: async (action: Bag) => { emit(action); await settle(); }, dispatch, turn, offer, answers, starts, state };
}

const complete = { type: 'chat/turnComplete', turnId: 'a', duration: 1 };
const failure = { type: 'chat/error', turnId: 'a', duration: 1, part: { kind: 'error', error: { errorType: 'sendFailed', message: 'down' } } };
const taken = { type: 'chat/pendingMessageRemoved', kind: 'steering' };

it('says that it can, taken is a plain removal, and nothing else starts', async () => {
  const at = await running((id, emit) => { emit({ ...taken, id }); return true; });
  expect(at.hello._meta?.['ahpd.steerInto']).toEqual({});
  await at.offer('b', 'a');
  await at.emit(complete);
  expect(at.answers()).toEqual([['b', 'taken']]);
  expect(at.starts()).toEqual(['a']);
});

it('the control: unmarked steering nobody took is still started by this host', async () => {
  const at = await running(() => false);
  await at.offer('b');
  await at.emit(complete);
  expect(at.answers()).toEqual([]);
  expect(at.starts()).toEqual(['a', 'b']);
});

it.each([['ends', complete], ['fails', failure]])('comes back when nobody took it before the turn %s', async (_name, end) => {
  const at = await running(() => false);
  await at.offer('b', 'a');
  expect(at.answers()).toEqual([]);
  await at.emit(end);
  expect(at.answers()).toEqual([['b', 'returned']]);
  expect(at.starts()).toEqual(['a']);
  expect((await at.state()).steeringMessage).toBeUndefined();
});

it('comes back at once when the backend refuses it, and the turn runs on', async () => {
  const at = await running(async () => false);
  await at.offer('b', 'a');
  expect(at.answers()).toEqual([['b', 'returned']]);
  expect(at.handed).toEqual(['b']);
  await at.emit(complete);
  expect(at.starts()).toEqual(['a']);
});

it.each([
  { name: 'taken', sent: true, answer: 'taken' },
  { name: 'refused', sent: false, answer: 'returned' },
])('waits for a backend that answers $name only after the turn ended, then lets the queue go on', async ({ sent, answer }) => {
  let settleHand: (sent: boolean) => void = () => {};
  const at = await running(() => new Promise<boolean>((resolve) => { settleHand = resolve; }));
  await at.offer('b', 'a');
  await at.dispatch({ type: 'chat/pendingMessageSet', kind: 'queued', id: 'c', message: { text: 'c', origin: { kind: 'user' } } });
  await at.emit(complete);
  expect(at.answers()).toEqual([]);
  if (sent) await at.emit({ ...taken, id: 'b' });
  settleHand(sent);
  await settle();
  expect(at.answers()).toEqual([['b', answer]]);
  expect(at.starts()).toEqual(['a', 'c']);
});

it('does not come back while the backend still has it, though another message took its place', async () => {
  let settleHand: (sent: boolean) => void = () => {};
  const at = await running((id) => (id === 'b' ? new Promise<boolean>((resolve) => { settleHand = resolve; }) : false));
  await at.offer('b', 'a');
  await at.offer('d');
  await at.emit({ type: 'chat/usage', turnId: 'a', usage: {} });
  expect(at.answers()).toEqual([]);
  await at.emit({ ...taken, id: 'b' });
  settleHand(true);
  await settle();
  expect(at.answers()).toEqual([['b', 'taken']]);
});

it('is unclear when the hand-off broke, and when a backend that took it ended without a word', async () => {
  const broken = await running(async () => { throw new Error('gone'); });
  await broken.offer('b', 'a');
  expect(broken.answers()).toEqual([['b', 'unclear']]);
  const silent = await running(() => true);
  await silent.offer('b', 'a');
  await silent.emit(failure);
  expect(silent.answers()).toEqual([['b', 'unclear']]);
  expect([...broken.starts(), ...silent.starts()]).toEqual(['a', 'a']);
});

it.each([
  { name: 'not handed on', answer: () => false },
  { name: 'handed on, not answered', answer: () => new Promise<boolean>(() => {}) },
])('a stop takes it out as stopped and starts nothing: $name', async ({ answer }) => {
  const at = await running(answer);
  await at.offer('b', 'a');
  await at.dispatch({ type: 'chat/turnCancelled', turnId: 'a', duration: 0 });
  expect(at.answers()).toEqual([['b', 'stopped']]);
  expect(at.starts()).toEqual(['a']);
});

it('never joins another turn: offered too late, to a turn that is not running, or replaced', async () => {
  const at = await running(() => false);
  await at.offer('b', 'gone');
  await at.offer('c', 'a');
  await at.offer('d');
  expect(at.answers()).toEqual([['b', 'returned'], ['c', 'returned']]);
  expect(at.handed).not.toContain('b');
  const idle = await running(() => true);
  await idle.emit(complete);
  await idle.offer('e', 'a');
  expect(idle.answers()).toEqual([['e', 'returned']]);
  expect(idle.starts()).toEqual(['a']);
  await idle.turn('f');
  expect(idle.handed).toEqual([]);
});
