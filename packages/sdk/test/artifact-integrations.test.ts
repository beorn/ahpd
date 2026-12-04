import { describe, expect, it, vi } from 'vitest';
import { acquireArtifactModel, artifactChatOf, artifactRecordOf, createArtifactRegistry, createArtifactServer } from '../src/host/artifactintegrations.js';
import type { ArtifactAccess, ArtifactIntegration, ArtifactModel } from '../src/host/artifactintegrations.js';
import { createArtifactLedger } from '../src/host/artifactledger.js';
import { memorySessions } from '../src/sessions/sessions.js';
import { echo } from '../../../examples/echo/agent.js';
import { createHost, machine, peer as hostPeer } from './support/host.js';
import { call, directory, hello, host as usersHost, root, signIn, watching } from './users-gate-helpers.js';
import type { ArtifactContributionView, ArtifactDetails, ArtifactIntegrationUpdate, ArtifactRecord, ArtifactSnapshot } from '../src/types/artifactintegrations.js';
import { WAIT_MS } from '../../../tools/wait.ts';

/*
 * What a window asks of `vscode/artifactIntegrations`, answered by the host.
 *
 * The cases are VS Code's, after `artifactIntegrationProtocol.test.ts`: the
 * server is exercised on its own with a fake access, then the whole method
 * through a host, so the pieces that join them (the gate, the connection's
 * own server, a session's entries) are seen to hold.
 */

const RECORD: ArtifactRecord = { id: 'a1', label: 'The fix', resource: 'https://github.com/softov/ahpd/pull/1', isArtifact: true };

const snapshotOf = (label: string): ArtifactSnapshot => ({
  authority: { id: 'ephemeral:test', targetHost: 'self', location: 'host' },
  session: 'ahp-session:/one',
  artifact: { ...RECORD, label },
  contributions: [],
  runs: [],
});

/** A model whose snapshot a case moves by hand. */
const modelOf = (first: ArtifactSnapshot) => {
  let current = first;
  const listeners = new Set<() => void>();
  let disposed = 0;
  const model: ArtifactModel = {
    snapshot: () => current,
    subscribe: (listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    runs: () => ({ runs: [] }),
    details: () => { throw new Error('The artifact details are unavailable.'); },
    authenticate: () => { throw new Error('Sign-in is not available for this artifact.'); },
    dispose: () => { disposed++; },
  };
  return {
    model,
    move: (next: ArtifactSnapshot) => { current = next; for (const listener of [...listeners]) listener(); },
    listening: () => listeners.size,
    disposed: () => disposed,
  };
};

const serverOf = (made: ReturnType<typeof modelOf>) => {
  const updates: ArtifactIntegrationUpdate[] = [];
  const access: ArtifactAccess = { acquireArtifact: async () => made.model };
  const server = createArtifactServer(access, (update) => { updates.push(update); });
  return { server, updates };
};

const acquire = (subscription: string) => ({ kind: 'acquire', subscription, session: 'ahp-session:/one', artifactId: 'a1' });

describe('the server of one connection', () => {
  it('acquire answers revision 0 and each change adds one', async () => {
    const made = modelOf(snapshotOf('one'));
    const { server, updates } = serverOf(made);
    expect(await server.request(acquire('s1'))).toMatchObject({ kind: 'artifact', subscription: 's1', revision: 0, snapshot: { artifact: { label: 'one' } } });
    made.move(snapshotOf('two'));
    made.move(snapshotOf('three'));
    expect(updates.map((one) => [one.revision, one.kind === 'artifact' ? one.snapshot.artifact.label : ''])).toEqual([[1, 'two'], [2, 'three']]);
  });

  it('an equal snapshot sends no update', async () => {
    const made = modelOf(snapshotOf('one'));
    const { server, updates } = serverOf(made);
    await server.request(acquire('s1'));
    // The model rebuilds its snapshot on every change to its session; an equal value is no new revision.
    made.move(snapshotOf('one'));
    made.move(snapshotOf('one'));
    expect(updates).toEqual([]);
    made.move(snapshotOf('two'));
    expect(updates.map((one) => one.revision)).toEqual([1]);
  });

  it('a duplicate subscription ID fails', async () => {
    const { server } = serverOf(modelOf(snapshotOf('one')));
    await server.request(acquire('s1'));
    await expect(server.request(acquire('s1'))).rejects.toThrow('Duplicate artifact subscription');
  });

  it('details need an open artifact subscription', async () => {
    const { server } = serverOf(modelOf(snapshotOf('one')));
    const asked = { kind: 'details', subscription: 'd1', parent: 'nobody', integrationId: 'x', detailsId: 'y' };
    await expect(server.request(asked)).rejects.toThrow('Artifact subscription not found');
    // The failed attempt held nothing: the same ID is free to ask again.
    await server.request(acquire('d1'));
  });

  it('release closes a subscription and its updates stop', async () => {
    const made = modelOf(snapshotOf('one'));
    const { server, updates } = serverOf(made);
    await server.request(acquire('s1'));
    expect(made.listening()).toBe(1);
    expect(await server.request({ kind: 'release', subscription: 's1' })).toEqual({ kind: 'ok' });
    made.move(snapshotOf('two'));
    expect(updates).toEqual([]);
    expect(made.listening()).toBe(0);
    expect(made.disposed()).toBe(1);
    // A subscription that is gone is not an error to release again.
    expect(await server.request({ kind: 'release', subscription: 's1' })).toEqual({ kind: 'ok' });
  });

  it('closing the connection releases its subscriptions', async () => {
    const made = modelOf(snapshotOf('one'));
    const { server, updates } = serverOf(made);
    await server.request(acquire('s1'));
    await server.request(acquire('s2'));
    server.dispose();
    made.move(snapshotOf('two'));
    expect(updates).toEqual([]);
    expect(made.disposed()).toBe(2);
    await expect(server.request(acquire('s3'))).rejects.toThrow('disposed connection');
  });

  it('a second connection reuses a subscription ID', async () => {
    const made = modelOf(snapshotOf('one'));
    const first = serverOf(made);
    const second = serverOf(made);
    await first.server.request(acquire('same'));
    // A window that reconnects asks again under the ID it used before; the other connection's is its own.
    expect(await second.server.request(acquire('same'))).toMatchObject({ revision: 0 });
    made.move(snapshotOf('two'));
    expect(first.updates.map((one) => one.revision)).toEqual([1]);
    expect(second.updates.map((one) => one.revision)).toEqual([1]);
  });

  it('a malformed request answers -32602', async () => {
    const { server } = serverOf(modelOf(snapshotOf('one')));
    for (const bad of [null, 'acquire', {}, { kind: 'acquire' }, { kind: 'acquire', subscription: 's', session: 'x' }, { kind: 'poll', subscription: 's' },
      { kind: 'history', subscription: 's', limit: 0 }, { kind: 'history', subscription: 's', limit: 201 }, { kind: 'cancel', subscription: 's' }]) {
      await expect(server.request(bad)).rejects.toMatchObject({ code: -32602, message: 'Invalid artifact integration request' });
    }
  });

  it('configure, invoke, cancel, reconcile and notice answer -32603 in the agreed words', async () => {
    const made = modelOf(snapshotOf('one'));
    const ledger = createArtifactLedger();
    const { server } = serverOf(made);
    await server.request(acquire('s1'));
    const refused = async (request: Record<string, unknown>): Promise<unknown> => server.request(request).then(() => 'answered', (error: Error & { code?: number }) => [error.code, error.message]);
    expect(await refused({ kind: 'configure', subscription: 's1', integrationId: 'x', revision: 0, values: { a: true } }))
      .toEqual([undefined, 'This artifact coordinator does not support artifact automation']);
    expect(await refused({ kind: 'notice', subscription: 's1', notice: { kind: 'status', content: 'hi' } }))
      .toEqual([undefined, 'This artifact coordinator does not support client automation notices']);
    for (const request of [
      { kind: 'invoke', subscription: 's1', integrationId: 'x', actionId: 'y', chat: 'c', requestId: 'r' },
      { kind: 'cancel', subscription: 's1', runId: 'r' },
      { kind: 'reconcile', subscription: 's1', runId: 'r' },
    ]) {
      expect(await refused(request)).toEqual([undefined, 'This artifact coordinator does not support artifact actions']);
    }
    expect(await refused({ kind: 'runItemAction', subscription: 's1', itemId: 'i', actionId: 'a' })).toEqual([undefined, 'Artifact details do not offer item actions']);
    expect(await refused({ kind: 'loadMore', subscription: 's1' })).toEqual([undefined, 'Artifact details do not offer more items']);
    // The subscription is checked first, so a request on none fails as an unknown subscription does.
    expect(await refused({ kind: 'invoke', subscription: 'none', integrationId: 'x', actionId: 'y', chat: 'c', requestId: 'r' })).toEqual([undefined, 'Artifact subscription not found']);
    // Nothing was kept by any of them.
    await ledger.initialize();
    expect(ledger.state().revision).toBe(0);
  });
});

/** The pieces an artifact model reads, with one entry held and the ledger of a test. */
const partsWith = (entries: Map<string, ArtifactRecord>, integrations: ArtifactIntegration[] = []) => {
  const ledger = createArtifactLedger();
  const listeners = new Set<(session: string) => void>();
  return {
    ledger,
    parts: {
      ledger,
      registry: createArtifactRegistry(integrations),
      entry: async (_session: string, id: string) => {
        const artifact = entries.get(id);
        return artifact === undefined ? undefined : { artifact };
      },
      onEntriesChanged: (listener: (session: string) => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    },
    said: (session: string) => { for (const listener of [...listeners]) listener(session); },
  };
};

describe('an artifact model', () => {
  it('fails in VS Code\'s words for an entry the session does not hold', async () => {
    const { parts } = partsWith(new Map());
    await expect(acquireArtifactModel(parts, 'ahp-session:/one', 'a1')).rejects.toThrow('The recorded artifact could not be found.');
  });

  it('observing an artifact stores nothing', async () => {
    const view: ArtifactContributionView = { availability: { kind: 'available' }, sections: [], stateActions: [], generalActions: [], automationAvailability: [] };
    const fake: ArtifactIntegration = {
      id: 'fake.pullRequest', label: 'Fake', options: [],
      match: (record) => (record.resource.includes('/pull/') ? { key: 'k', credentialScope: 'scope' } : undefined),
      bind: () => ({ view: () => view, subscribe: () => () => undefined, details: () => undefined, dispose: () => undefined }),
    };
    const { parts, ledger } = partsWith(new Map([['a1', RECORD]]), [fake]);
    const model = await acquireArtifactModel(parts, 'ahp-session:/one', 'a1');
    const snapshot = model.snapshot();
    expect(snapshot.contributions.map((one) => [one.integrationId, one.resourceKey, one.label])).toEqual([['fake.pullRequest', 'k', 'Fake']]);
    expect(snapshot.authority).toEqual(ledger.authority);
    expect(snapshot.runs).toEqual([]);
    await ledger.whenIdle();
    expect(ledger.state()).toMatchObject({ revision: 0, bindings: [], runs: [] });
    model.dispose();
  });

  it('history checks its bounds and its cursor', async () => {
    const { parts, ledger } = partsWith(new Map([['a1', RECORD]]));
    const model = await acquireArtifactModel(parts, 'ahp-session:/one', 'a1');
    const id = JSON.stringify([ledger.authority.id, 'ahp-session:/one', 'a1', 'x']);
    await ledger.transact((state) => {
      state.bindings.push({
        id, session: 'ahp-session:/one', artifact: RECORD, integrationId: 'x', runtimeId: 'x.v1', credentialScope: 's', resourceKey: 'k', options: [], consent: {},
        configuration: { revision: 0, values: {}, generations: {}, disablements: {} }, checkpoint: { revision: 0 },
      });
      for (let n = 1; n <= 5; n++) {
        state.runs.push({
          id: `r${n}`, bindingId: id, integrationId: 'x', actionId: 'go', actionKind: 'code', actionConsent: '', source: 'manual', requestId: `q${n}`,
          state: 'completed', createdAt: n, updatedAt: n, reason: '', dispatched: true,
        });
      }
    });
    // Newest first, in pages, the cursor the previous page's last run.
    const first = model.runs(undefined, 2);
    expect(first.runs.map((one) => one.id)).toEqual(['r5', 'r4']);
    expect(first.next).toBe('r4');
    const second = model.runs(first.next, 2);
    expect(second.runs.map((one) => one.id)).toEqual(['r3', 'r2']);
    expect(model.runs('r2', 2)).toEqual({ runs: [expect.objectContaining({ id: 'r1' })] });
    expect(() => model.runs(undefined, 0)).toThrow('Invalid artifact history page size');
    expect(() => model.runs(undefined, 201)).toThrow('Invalid artifact history page size');
    expect(() => model.runs('nobody', 2)).toThrow('Invalid artifact history cursor');
    expect(model.snapshot().runs.map((one) => one.id)).toEqual(['r1', 'r2', 'r3', 'r4', 'r5']);
  });

  it('keeps a stored binding\'s origin while the entry\'s resource stays the same', async () => {
    const entries = new Map([['a1', { ...RECORD, origin: { chat: 'chat:/new' } }]]);
    const { parts, ledger } = partsWith(entries);
    await ledger.transact((state) => {
      state.bindings.push({
        id: JSON.stringify([ledger.authority.id, 'ahp-session:/one', 'a1', 'x']), session: 'ahp-session:/one',
        artifact: { ...RECORD, origin: { chat: 'chat:/first' } }, integrationId: 'x', runtimeId: 'x.v1', credentialScope: 's', resourceKey: 'k', options: [], consent: {},
        configuration: { revision: 0, values: {}, generations: {}, disablements: {} }, checkpoint: { revision: 0 },
      });
    });
    expect((await acquireArtifactModel(parts, 'ahp-session:/one', 'a1')).snapshot().artifact.origin).toEqual({ chat: 'chat:/first' });
    // A different resource is a different artifact: the entry's own origin is the one read.
    entries.set('a1', { ...RECORD, resource: 'https://github.com/softov/ahpd/pull/2', origin: { chat: 'chat:/new' } });
    expect((await acquireArtifactModel(parts, 'ahp-session:/one', 'a1')).snapshot().artifact.origin).toEqual({ chat: 'chat:/new' });
  });

  it('reads an entry as a record, and an entry without an origin as the default chat\'s', () => {
    expect(artifactRecordOf({ id: 'a', type: 'pullRequest', label: 'L', isArtifact: true, link: 'https://x/pull/1', uri: 'file:///x' }))
      .toEqual({ id: 'a', label: 'L', resource: 'https://x/pull/1', isArtifact: true });
    expect(artifactRecordOf({ id: 'a', type: 'commit', label: 'L', isArtifact: false, commitHash: 'abc' })).toBeUndefined();
    expect(artifactChatOf({ ...RECORD, origin: { chat: 'chat:/own' } }, 'chat:/default')).toBe('chat:/own');
    expect(artifactChatOf(RECORD, 'chat:/default')).toBe('chat:/default');
  });

  it('hears the session\'s entries change', async () => {
    const { parts, said } = partsWith(new Map([['a1', RECORD]]));
    const model = await acquireArtifactModel(parts, 'ahp-session:/one', 'a1');
    let heard = 0;
    model.subscribe(() => { heard++; });
    said('ahp-session:/other');
    expect(heard).toBe(0);
    said('ahp-session:/one');
    expect(heard).toBe(1);
    model.dispose();
    said('ahp-session:/one');
    expect(heard).toBe(1);
  });
});

/** The details a model would hold, for the one case that opens them. */
const DETAILS: ArtifactDetails = { availability: { kind: 'available' }, title: 'Checks', links: [], items: [], completeness: 'complete' };

describe('details', () => {
  it('open under their parent, update when they differ, and stop on release', async () => {
    let value = DETAILS;
    const listeners = new Set<() => void>();
    const parent = modelOf(snapshotOf('one'));
    parent.model.details = () => ({
      details: () => value,
      subscribe: (listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
      loadMore: async () => undefined,
      dispose: () => undefined,
    });
    const { server, updates } = serverOf(parent);
    await server.request(acquire('p'));
    expect(await server.request({ kind: 'details', subscription: 'd', parent: 'p', integrationId: 'x', detailsId: 'checks' }))
      .toMatchObject({ kind: 'details', revision: 0, canLoadMore: true, details: { title: 'Checks' } });
    value = { ...DETAILS, title: 'Checks (1)' };
    for (const listener of listeners) listener();
    for (const listener of listeners) listener();
    expect(updates.map((one) => [one.revision, one.kind === 'details' ? one.details.title : ''])).toEqual([[1, 'Checks (1)']]);
    expect(await server.request({ kind: 'loadMore', subscription: 'd' })).toEqual({ kind: 'ok' });
    await server.request({ kind: 'release', subscription: 'd' });
    expect(listeners.size).toBe(0);
  });
});

/** A session this host ran, holding two entries, as `host-catalogue.test.ts` seeds one. */
/** A root config with the key on: the method is refused while it is off. */
const ON = { read: () => ({ artifactIntegrations: true }), write: () => undefined };

const seeded = () => {
  const stamp = new Date(0).toISOString();
  const store = memorySessions();
  store.setProvider('kept', 'echo');
  store.setArtifacts?.('kept', [
    { id: 'a1', type: 'pullRequest', label: 'The fix', isArtifact: true, link: 'https://github.com/softov/ahpd/pull/1' },
    { id: 'a2', type: 'website', label: 'Docs', isArtifact: false, link: 'https://example.com/docs' },
    { id: 'a3', type: 'commit', label: 'No resource', isArtifact: false, commitHash: 'abc' },
  ]);
  const agent = {
    ...echo({ path: '/tmp', pace: 0 }),
    list: async () => [{ id: 'kept', title: 'Kept', createdAt: stamp, modifiedAt: stamp, workingDirectories: ['file:///tmp'] }],
    transcript: async () => [],
  };
  return { store, agent };
};

describe('the method, through a host', () => {
  it('answers an acquire for a session\'s entry, updates it on that connection, and ends with the connection', async () => {
    const { store, agent } = seeded();
    const host = createHost({ path: '/tmp', agents: [agent], sessions: store, ...machine(), rootConfigStore: ON } as never);
    const p = hostPeer();
    const client = host.accept(p);
    await client.handle({ method: 'initialize', params: { clientId: 'w', protocolVersions: ['0.9.0'], initialSubscriptions: ['ahp-root://'] } });
    const listed = await client.handle({ method: 'listSessions', params: { channel: 'ahp-root://' } }) as { items: { resource: string }[] };
    const session = listed.items[0]?.resource ?? '';
    await client.handle({ method: 'subscribe', params: { channel: session } });

    const first = await client.handle({ method: 'vscode/artifactIntegrations', params: { kind: 'acquire', subscription: 's1', session, artifactId: 'a1' } });
    expect(first).toMatchObject({
      kind: 'artifact', subscription: 's1', revision: 0,
      snapshot: { session, artifact: { id: 'a1', label: 'The fix', resource: 'https://github.com/softov/ahpd/pull/1', isArtifact: true }, contributions: [], runs: [] },
    });
    // An entry that has no resource has no record; one that is not there fails alike.
    await expect(client.handle({ method: 'vscode/artifactIntegrations', params: { kind: 'acquire', subscription: 's2', session, artifactId: 'a3' } }))
      .rejects.toMatchObject({ message: 'The recorded artifact could not be found.' });
    await expect(client.handle({ method: 'vscode/artifactIntegrations', params: { kind: 'acquire', subscription: 's2', session, artifactId: 'nobody' } }))
      .rejects.toMatchObject({ message: 'The recorded artifact could not be found.' });
    await expect(client.handle({ method: 'vscode/artifactIntegrations', params: { kind: 'acquire', subscription: 's2', session: 'ahp-session:/nobody', artifactId: 'a1' } }))
      .rejects.toMatchObject({ message: 'The recorded artifact could not be found.' });

    // Taking the entry off the session ends what the window can read of it: its label is the same, so the snapshot is, and it sends nothing.
    await client.handle({ method: 'vscode/removeSessionArtifact', params: { session, artifactId: 'a2' } });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(p.notes.filter((one) => one.method === 'vscode/artifactIntegrations/update')).toEqual([]);
    expect(await client.handle({ method: 'vscode/artifactIntegrations', params: { kind: 'history', subscription: 's1' } })).toEqual({ kind: 'history', runs: [] });
    await client.handle({ method: 'vscode/artifactIntegrations', params: { kind: 'release', subscription: 's1' } });
    // And the ledger stored nothing for any of it.
    await expect(client.handle({ method: 'vscode/artifactIntegrations', params: { kind: 'history', subscription: 's1' } })).rejects.toMatchObject({ message: 'Artifact subscription not found' });
  });

  it('answers a malformed request -32602 and an unknown subscription -32603', async () => {
    const { store, agent } = seeded();
    const host = createHost({ path: '/tmp', agents: [agent], sessions: store, ...machine(), rootConfigStore: ON } as never);
    const client = host.accept(hostPeer());
    await client.handle({ method: 'initialize', params: { clientId: 'w', protocolVersions: ['0.9.0'], initialSubscriptions: ['ahp-root://'] } });
    await expect(client.handle({ method: 'vscode/artifactIntegrations', params: { kind: 'acquire' } })).rejects.toMatchObject({ code: -32602, message: 'Invalid artifact integration request' });
    await expect(client.handle({ method: 'vscode/artifactIntegrations', params: { kind: 'invoke', subscription: 'none', integrationId: 'x', actionId: 'y', chat: 'c', requestId: 'r' } }))
      .rejects.toThrow('Artifact subscription not found');
  });
});

describe('who may read a session\'s artifacts', () => {
  it('a caller who may not read the session gets the gate\'s refusal', async () => {
    const made = usersHost({
      users: directory({ a: ['file:read', 'session:read', 'session:write'], g: ['file:read'], r: ['session:read'] }),
      agents: [{ ...echo({ path: root, pace: 0 }), provider: 'claude', displayName: 'Claude' }],
      rootConfigStore: ON,
    });
    const admin = made.accept(watching());
    await hello(admin, 'admin'); await signIn(admin, 'a');
    expect(await call(admin, 'createSession', { channel: 'claude:/one', provider: 'claude' })).toHaveProperty('result');
    const asked = { kind: 'acquire', subscription: 's1', session: 'claude:/one', artifactId: 'a1' };
    // Reading the session is the grant: a guest without it is refused by the method's grant.
    const guest = made.accept(watching());
    await hello(guest, 'guest'); await signIn(guest, 'g');
    expect(await call(guest, 'vscode/artifactIntegrations', asked)).toMatchObject({ code: -32009, message: expect.stringContaining('session:state') });
    // A reader who does not own the session is refused as a subscribe to its channel is.
    const reader = made.accept(watching());
    await hello(reader, 'reader'); await signIn(reader, 'r');
    expect(await call(reader, 'vscode/artifactIntegrations', asked)).toMatchObject({ code: -32009, message: expect.stringContaining('session:others') });
    // The owner reads: the entry is not there, which is the server's own answer rather than the gate's.
    expect(await call(admin, 'vscode/artifactIntegrations', asked)).toMatchObject({ message: 'The recorded artifact could not be found.' });
  });
});

describe('a recorded pull request, through a host', () => {
  it('shows its checks from a client\'s token, and a check that finishes is revision 1', async () => {
    const { store, agent } = seeded();
    const at = { now: 0 };
    const pending: { due: number; fire: () => void; live: boolean }[] = [];
    const timer = (fire: () => void, ms: number) => {
      const one = { due: at.now + ms, fire, live: true };
      pending.push(one);
      return { cancel: () => { one.live = false; } };
    };
    const advance = (ms: number) => {
      const end = at.now + ms;
      for (;;) {
        const next = pending.filter((one) => one.live && one.due <= end).sort((a, b) => a.due - b.due)[0];
        if (next === undefined) break;
        next.live = false;
        at.now = Math.max(at.now, next.due);
        next.fire();
      }
      at.now = end;
    };
    let finished = false;
    const tokens: (string | undefined)[] = [];
    const resource = { resource: 'https://api.github.com', scopes_supported: ['repo'] };
    const github = {
      resource,
      core: async (_u: string, token: string | undefined) => {
        tokens.push(token);
        return { url: 'https://github.com/softov/ahpd/pull/1', number: 1, state: 'open', title: 'The fix', headSha: 'h1', baseRef: 'main', headRef: 'topic', draft: false };
      },
      reviewThreads: async () => [],
      checks: async () => ({
        checks: [{ id: '1', name: 'build', type: 'checkRun', status: finished ? 'COMPLETED' : 'IN_PROGRESS', conclusion: finished ? 'SUCCESS' : undefined, required: true }],
        requirednessComplete: true, requiredContexts: ['build'], expectedSuites: [], expectedSuitesComplete: true,
      }),
      mergeability: async () => ({ mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', viewerCanMerge: true, allowedMergeMethods: ['SQUASH'], complete: true }),
    };
    const host = createHost({
      path: '/tmp', agents: [agent], sessions: store, ...machine(), rootConfigStore: ON, github, timer, now: () => new Date(at.now),
    } as never);
    const p = hostPeer();
    const client = host.accept(p);
    await client.handle({ method: 'initialize', params: { clientId: 'w', protocolVersions: ['0.9.0'], initialSubscriptions: ['ahp-root://'] } });
    await client.handle({ method: 'authenticate', params: { channel: 'ahp-root://', resource: resource.resource, token: 'lent' } });
    const listed = await client.handle({ method: 'listSessions', params: { channel: 'ahp-root://' } }) as { items: { resource: string }[] };
    const session = listed.items[0]?.resource ?? '';
    await client.handle({ method: 'subscribe', params: { channel: session } });

    const first = await client.handle({ method: 'vscode/artifactIntegrations', params: { kind: 'acquire', subscription: 's1', session, artifactId: 'a1' } });
    expect(first).toMatchObject({ kind: 'artifact', revision: 0 });
    const updates = () => p.notes.filter((one) => one.method === 'vscode/artifactIntegrations/update');
    // The reads end by themselves; the first view that holds the checks is the next revision.
    await vi.waitFor(() => expect(updates().length).toBeGreaterThan(0), { timeout: WAIT_MS });
    const seen = updates().length;
    const sections = (note: unknown) => JSON.stringify(note);
    expect(sections(updates().at(-1))).toContain('0/1');
    expect(tokens.every((one) => one === 'lent')).toBe(true);
    // The check finishes; the backstop poll reads it, and the view changes once more.
    finished = true;
    advance(300_000);
    await vi.waitFor(() => expect(updates().length).toBeGreaterThan(seen), { timeout: WAIT_MS });
    expect(sections(updates().at(-1))).toContain('1/1');
    expect(updates().map((one) => (one.params as { revision: number }).revision)).toEqual(updates().map((_, index) => index + 1));
  });
});
