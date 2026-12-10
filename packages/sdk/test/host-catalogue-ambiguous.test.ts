import { beforeEach, describe, expect, it, vi } from 'vitest';
import { actions, createHost, echo, hello, machine, peer, resetSdk, settle, showExternal } from './support/host.js';
import type { Agent, Listed } from '@ahpd/sdk';
import { memorySessions } from '../src/sessions/sessions.js';
import { chatUriFor } from '../src/host/channels.js';
import { WORK } from './support/work.js';
import { uriOf } from '../src/resources/fileuri.js';

/*
 * A transcript two harnesses read and no record says whose it is.
 *
 * Two backends can be configured for the same folder - a Claude, an OpenRouter
 * variant of the same CLI - and both list the transcripts in it. The id alone
 * does not say whose a row is, and a transcript never does: only what this host
 * recorded when the session ran does. Where there is no record, picking the
 * first backend that answered hands one seat's conversation to another's
 * record, whose ACP process is configured for a different session and refuses
 * the open (#37272 follow-up, @cto c4f9b13b).
 *
 * So the listing still shows the row, once, marked with both providers, and the
 * open refuses by name with a stable code. One backend alone is not a guess and
 * is left as it was.
 */

vi.mock('@anthropic-ai/claude-agent-sdk', async () => (await import('./support/claude-sdk.js')).fake);

beforeEach(resetSdk);

const PATH = WORK;
const AMBIGUOUS = 'ahpd.sessionProviderAmbiguous';

/** One row, as a backend answers it. */
const row = (id: string): Listed => ({
  id,
  title: `A row for ${id}`,
  // Inside the 30 days `showExternal` asks a listing for, so the row is shown.
  createdAt: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
  modifiedAt: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
  workingDirectories: [uriOf(PATH)],
});

/** A backend that lists these rows and nothing else. */
const lister = (provider: string, rows: Listed[]): Agent => ({
  ...echo({ path: PATH }),
  provider,
  displayName: provider,
  directories: () => [PATH],
  list: async () => rows,
  // A past session's turns, so a row this host has not run is openable.
  transcript: async () => [],
});

/** A host over these backends, with the listing `createHost` starts itself finished. */
const started = async (agents: Agent[]) => {
  const host = createHost({ path: PATH, agents, ...machine(), sessions: memorySessions() });
  const client = host.accept(peer());
  await client.handle(hello(['0.9.0']));
  await settle(40);
  await showExternal(client);
  return client;
};

const listed = async (client: { handle(request: unknown): Promise<unknown> }) =>
  await client.handle({ method: 'listSessions', params: { channel: 'ahp-root://' } }) as {
    items: { resource: string; provider: string; _meta?: Record<string, unknown> }[];
  };

describe('a row two harnesses list and no record answers for', () => {
  it('lists the row once, marked with both providers, and no owner', async () => {
    const client = await started([lister('one', [row('shared')]), lister('two', [row('shared')])]);

    const answer = await listed(client);
    expect(answer.items.map((one) => one.resource)).toEqual(['ahp-session:/shared']);
    // The empty provider is the catalogue saying it cannot answer whose it is,
    // rather than naming one of them.
    expect(answer.items[0]?.provider).toBe('');
    expect(answer.items[0]?._meta?.[AMBIGUOUS]).toEqual(['one', 'two']);
  });

  it('refuses to open it, naming both providers in a stable code', async () => {
    const watched = peer();
    const host = createHost({ path: PATH, agents: [lister('one', [row('shared')]), lister('two', [row('shared')])], ...machine(), sessions: memorySessions() });
    const client = host.accept(watched);
    await client.handle(hello(['0.9.0']));
    await settle(40);
    await showExternal(client);
    // The held row a listing left behind must not answer the open: a read may
    // draw a conversation nobody owns, but saying something in it is the use
    // that would pick a side.
    expect((await listed(client)).items).toHaveLength(1);
    await expect(client.handle({ method: 'subscribe', params: { channel: 'ahp-session:/shared' } })).resolves.toBeTruthy();

    void client.handle({
      method: 'dispatchAction',
      params: { channel: chatUriFor('ahp-session:/shared'), action: { type: 'chat/turnStarted', turnId: 't1', startedAt: new Date().toISOString(), message: { origin: { kind: 'user' }, text: 'go' } } },
    });
    await settle(40);

    const reason = 'session shared is listed by one and two and no record says whose it is; open it from its own harness once so the host records it';
    const seen = actions(watched, chatUriFor('ahp-session:/shared'));
    // The refused start, echoed with its reason, then the end of the turn it named: the client keeps the start it
    // sent until a turn ends, so a refusal alone would leave it a turn that never finishes (#41547, G7 #39629).
    expect(seen.map((one) => one.rejectionReason)).toEqual([reason, undefined]);
    expect(seen.map((one) => one.action)).toMatchObject([
      { type: 'chat/turnStarted', turnId: 't1' },
      { type: 'chat/error', turnId: 't1', part: { kind: 'error', error: { errorType: 'rejected', message: reason } } },
    ]);

    // The same refusal, with its code, on the road a window attaches one by.
    const refused = await client.handle({ method: 'vscode/importSession', params: { session: 'ahp-session:/shared' } })
      .then(() => undefined, (error: { code: number; message: string }) => error);
    expect(refused?.code).toBe(-32015);
    expect(refused?.message).toContain('one and two');
  });

  it('gives a row the store has a record for to that provider, and opens it', async () => {
    const store = memorySessions();
    store.setProvider('shared', 'two');
    const host = createHost({ path: PATH, agents: [lister('one', [row('shared')]), lister('two', [row('shared')])], ...machine(), sessions: store });
    const client = host.accept(peer());
    await client.handle(hello(['0.9.0']));
    await settle(40);
    await showExternal(client);

    const answer = await listed(client);
    expect(answer.items.map((one) => one.resource)).toEqual(['two:/shared']);
    expect(answer.items[0]?._meta?.[AMBIGUOUS]).toBeUndefined();
    await expect(client.handle({ method: 'subscribe', params: { channel: 'two:/shared' } })).resolves.toBeTruthy();
  });

  it('leaves a row only one harness lists alone', async () => {
    const client = await started([lister('one', [row('only-mine')]), lister('two', [])]);

    const answer = await listed(client);
    expect(answer.items.map((one) => one.resource)).toEqual(['ahp-session:/only-mine']);
    expect(answer.items[0]?._meta?.[AMBIGUOUS]).toBeUndefined();
    await expect(client.handle({ method: 'subscribe', params: { channel: 'ahp-session:/only-mine' } })).resolves.toBeTruthy();
  });
});
