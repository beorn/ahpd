import { describe, expect, it } from 'vitest';
import { clientArtifactParams, createClientArtifactEndpoint, createClientArtifactRegistry } from '../src/host/clientartifactintegrations.js';
import type { ArtifactIntegrationRequest, ArtifactSnapshot } from '../src/types/artifactintegrations.js';
import { echo } from '../../../examples/echo/agent.js';
import { call, directory, hello, host as usersHost, root, signIn, watching } from './users-gate-helpers.js';

/*
 * A window's offer of the integrations it coordinates, after VS Code's
 * `clientArtifactIntegrationEndpoint.test.ts`: the endpoint is exercised with
 * a fake window and a clock the case moves by hand.
 * https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/test/node/clientArtifactIntegrationEndpoint.test.ts#L20-L75
 */

const SNAPSHOT: ArtifactSnapshot = {
  authority: { id: 'window', targetHost: 'local', location: 'client' }, session: 'copilot:/session',
  artifact: { id: 'experiment', label: 'Experiment', resource: 'https://experiments.test/feature' }, contributions: [], runs: [],
};

const descriptor = (id: string) => ({ id, label: `Label ${id}`, automationOptions: [] });

/** An endpoint with a window that answers by `answer`, and a clock that fires only when the case says. */
const serve = (answer: (request: ArtifactIntegrationRequest) => Promise<unknown> = async () => ({ kind: 'ok' }), clientId = 'window-1', registry = createClientArtifactRegistry()) => {
  const sent: { kind: string; timeout: number }[] = [];
  const warnings: string[] = [];
  const armed: { fire: () => void; ms: number; cancelled: boolean }[] = [];
  const endpoint = createClientArtifactEndpoint({
    clientId, registry,
    send: (request, timeout) => { sent.push({ kind: request.kind, timeout }); return answer(request); },
    arm: (fire, ms) => {
      const one = { fire, ms, cancelled: false };
      armed.push(one);
      return { cancel: () => { one.cancelled = true; } };
    },
    warn: (message) => { warnings.push(message); },
  });
  return { endpoint, registry, sent, warnings, armed };
};

const failure = (work: () => unknown): string => {
  try { work(); } catch (error) { return (error as Error).message; }
  return 'no failure';
};

describe('what a window offers', () => {
  it('register keeps 100 valid descriptors and drops the invalid ones alone', () => {
    const { endpoint, registry, warnings } = serve();
    const offered = [
      ...Array.from({ length: 101 }, (_, n) => descriptor(`extension.${n}`)),
      { id: '', label: 'No id', automationOptions: [] },
      { id: 'x', label: 'a\nb', automationOptions: [] },
    ];
    endpoint.register({ integrations: offered });
    expect(registry.offers()).toHaveLength(1);
    expect(registry.offers()[0]?.integrations()).toHaveLength(100);
    expect(registry.offers()[0]?.integrations()[0]?.id).toBe('extension.0');
    expect(warnings).toEqual(['[ArtifactIntegrations] Ignored 3 invalid or excess client artifact integrations']);
    // One invalid entry does not withdraw the others.
    endpoint.register({ integrations: [descriptor('a'), { id: 'b', label: '', automationOptions: [] }] });
    expect(registry.offers()[0]?.integrations().map((one) => one.id)).toEqual(['a']);
  });

  it('an empty register withdraws the offer', () => {
    const { endpoint, registry } = serve();
    endpoint.register({ integrations: [descriptor('a')] });
    expect(registry.offers()).toHaveLength(1);
    endpoint.register({ integrations: [] });
    expect(registry.offers()).toEqual([]);
    // A later offer is kept again.
    endpoint.register({ integrations: [descriptor('b')] });
    expect(registry.offers()[0]?.integrations().map((one) => one.id)).toEqual(['b']);
  });

  it('a window that registers twice keeps one offer, with the newest descriptors', () => {
    const { endpoint, registry } = serve();
    endpoint.register({ integrations: [descriptor('a')] });
    endpoint.register({ integrations: [descriptor('a'), descriptor('b')] });
    expect(registry.offers()).toHaveLength(1);
    expect(registry.offers()[0]?.integrations().map((one) => one.id)).toEqual(['a', 'b']);
  });

  it('a reconnecting window\'s newest offer replaces its older one', () => {
    const registry = createClientArtifactRegistry();
    const older = serve(undefined, 'window-1', registry);
    const other = serve(undefined, 'window-2', registry);
    older.endpoint.register({ integrations: [descriptor('old')] });
    other.endpoint.register({ integrations: [descriptor('other')] });
    const newer = serve(undefined, 'window-1', registry);
    newer.endpoint.register({ integrations: [descriptor('new')] });
    expect(registry.offers().map((one) => [one.clientId, one.integrations()[0]?.id])).toEqual([['window-2', 'other'], ['window-1', 'new']]);
    // The older connection ending takes only its own offer, which is already gone.
    older.endpoint.dispose();
    expect(registry.offers().map((one) => one.integrations()[0]?.id)).toEqual(['other', 'new']);
    newer.endpoint.dispose();
    expect(registry.offers().map((one) => one.clientId)).toEqual(['window-2']);
  });

  it('a malformed register or update fails in VS Code\'s words', () => {
    const { endpoint, registry } = serve();
    for (const bad of [undefined, null, 'x', {}, { integrations: 'a' }]) {
      expect(failure(() => { endpoint.register(bad); })).toBe('Invalid client artifact integrations');
    }
    expect(registry.offers()).toEqual([]);
    for (const bad of [undefined, {}, { kind: 'artifact', subscription: 's', revision: -1, snapshot: SNAPSHOT }, { kind: 'artifact', subscription: 's', revision: 0, snapshot: {} },
      { kind: 'details', subscription: 's', revision: 0, details: {} }]) {
      expect(failure(() => { endpoint.update(bad); })).toBe('Invalid client artifact integration update');
    }
    endpoint.dispose();
    expect(failure(() => { endpoint.register({ integrations: [descriptor('a')] }); })).toBe('Invalid client artifact integrations');
  });

  it('hands a valid update to the offer\'s listeners', () => {
    const { endpoint, registry } = serve();
    endpoint.register({ integrations: [descriptor('a')] });
    const heard: number[] = [];
    const stop = registry.offers()[0]?.onUpdate((update) => { heard.push(update.revision); });
    endpoint.update({ kind: 'artifact', subscription: 's', revision: 3, snapshot: SNAPSHOT });
    stop?.();
    endpoint.update({ kind: 'artifact', subscription: 's', revision: 4, snapshot: SNAPSHOT });
    expect(heard).toEqual([3]);
  });
});

describe('what the host asks of a window', () => {
  it('sends a request with the root channel, under a 60-second deadline it cancels on an answer', async () => {
    const { endpoint, registry, sent, armed } = serve(async (request) => ({ kind: 'artifact', subscription: request.subscription, revision: 0, snapshot: SNAPSHOT }));
    endpoint.register({ integrations: [descriptor('a')] });
    const answer = await registry.offers()[0]?.request({ kind: 'acquire', subscription: 's1', session: SNAPSHOT.session, artifactId: 'experiment' });
    expect(answer).toMatchObject({ kind: 'artifact', revision: 0 });
    expect(sent).toEqual([{ kind: 'acquire', timeout: 60_000 }]);
    expect(armed.map((one) => [one.ms, one.cancelled])).toEqual([[60_000, true]]);
    expect(clientArtifactParams({ kind: 'release', subscription: 's1' })).toEqual({ kind: 'release', subscription: 's1', channel: 'ahp-root://' });
  });

  it('refuses an answer that is not one, in VS Code\'s words', async () => {
    const { endpoint, registry } = serve(async () => ({ kind: 'nonsense' }));
    endpoint.register({ integrations: [descriptor('a')] });
    await expect(registry.offers()[0]?.request({ kind: 'release', subscription: 's1' })).rejects.toThrow('Invalid client artifact integration response');
  });

  it('the endpoint settles release itself after the connection ends', async () => {
    const { endpoint, registry, sent } = serve(async (request) => (request.kind === 'acquire'
      ? { kind: 'artifact', subscription: request.subscription, revision: 0, snapshot: SNAPSHOT }
      : { kind: 'ok' }));
    endpoint.register({ integrations: [descriptor('a')] });
    const offer = registry.offers()[0];
    await offer?.request({ kind: 'acquire', subscription: 's1', session: SNAPSHOT.session, artifactId: 'experiment' });
    endpoint.dispose();
    const refused = await Promise.allSettled([
      offer?.request({ kind: 'configure', subscription: 's1', integrationId: 'a', revision: 0, values: { auto: true } }),
      offer?.request({ kind: 'acquire', subscription: 's2', session: SNAPSHOT.session, artifactId: 'experiment' }),
    ]);
    expect(refused.map((one) => one.status)).toEqual(['rejected', 'rejected']);
    expect(refused.map((one) => (one as PromiseRejectedResult).reason.message)).toEqual(Array(2).fill('The VS Code window disconnected; the request was not sent'));
    expect(await offer?.request({ kind: 'release', subscription: 's1' })).toEqual({ kind: 'ok' });
    // Only the first request was ever sent.
    expect(sent).toEqual([{ kind: 'acquire', timeout: 60_000 }]);
    expect(registry.offers()).toEqual([]);
  });

  it('the endpoint gives up on a window that does not answer in 60 seconds', async () => {
    const { endpoint, registry, sent, armed, warnings } = serve(() => new Promise(() => undefined));
    endpoint.register({ integrations: [descriptor('a')] });
    const asked = registry.offers()[0]?.request({ kind: 'acquire', subscription: 's1', session: SNAPSHOT.session, artifactId: 'experiment' }).then(() => 'answered', (error: Error) => error.message);
    expect(armed).toHaveLength(1);
    expect(armed[0]?.ms).toBe(60_000);
    armed[0]?.fire();
    expect(await asked).toBe('The VS Code window did not respond in time; the outcome of this request is uncertain.');
    expect(sent).toEqual([{ kind: 'acquire', timeout: 60_000 }]);
    expect(warnings).toEqual([]);
  });
});

describe('who may offer', () => {
  it('a caller without session:artifacts gets the gate\'s refusal', async () => {
    const made = usersHost({
      users: directory({ a: ['file:read', 'session:artifacts'], g: ['file:read'] }),
      agents: [{ ...echo({ path: root, pace: 0 }), provider: 'claude', displayName: 'Claude' }],
    });
    const offer = { integrations: [descriptor('a')] };
    const guest = made.accept(watching());
    await hello(guest, 'guest'); await signIn(guest, 'g');
    for (const method of ['vscode/clientArtifactIntegrations/register', 'vscode/clientArtifactIntegrations/update']) {
      expect(await call(guest, method, offer)).toMatchObject({ code: -32009, message: expect.stringContaining('session:artifacts') });
    }
    const admin = made.accept(watching());
    await hello(admin, 'admin'); await signIn(admin, 'a');
    expect(await call(admin, 'vscode/clientArtifactIntegrations/register', offer)).toHaveProperty('result');
    expect(await call(admin, 'vscode/clientArtifactIntegrations/register', {})).toMatchObject({ message: 'Invalid client artifact integrations' });
    expect(await call(admin, 'vscode/clientArtifactIntegrations/update', {})).toMatchObject({ message: 'Invalid client artifact integration update' });
  });
});
