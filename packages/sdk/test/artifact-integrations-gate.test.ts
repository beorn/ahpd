import { describe, expect, it } from 'vitest';
import { createHost, echo, machine, peer as hostPeer } from './support/host.js';
import { memorySessions } from '../src/sessions/sessions.js';
import type { Bag } from '../src/types/common.js';

/*
 * What a window is told of artifact integrations, and what the root key
 * `artifactIntegrations` does to a request.
 *
 * `initialize` says `vscode.artifactIntegrations: 1` whatever the key says, as
 * the reference host's server exists whatever it says; the key refuses a new
 * `acquire`, and a subscription already open stays open.
 * https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/meta/agentHostArtifactIntegrationMeta.ts#L15-L32
 */

const ROOT = 'ahp-root://';
const stamp = new Date(0).toISOString();

const metaOf = (answer: unknown): Bag => ((answer as { _meta?: Bag })._meta ?? {});

/** A host holding one session with one pull request entry, and a root config the case moves with a window's own push. */
const hostWith = (artifactIntegrations: boolean) => {
  const store = memorySessions();
  store.setProvider('kept', 'echo');
  store.setArtifacts?.('kept', [{ id: 'a1', type: 'pullRequest', label: 'The fix', isArtifact: true, link: 'https://github.com/softov/ahpd/pull/1' }]);
  const agent = {
    ...echo({ path: '/tmp', pace: 0 }),
    list: async () => [{ id: 'kept', title: 'Kept', createdAt: stamp, modifiedAt: stamp, workingDirectories: ['file:///tmp'] }],
    transcript: async () => [],
  };
  const held: Bag = { artifactIntegrations };
  const host = createHost({
    path: '/tmp', agents: [agent], sessions: store, ...machine(),
    rootConfigStore: { read: () => ({ ...held }), write: (value: Bag) => { Object.assign(held, value); } },
  } as never);
  return host;
};

const joined = async (host: ReturnType<typeof hostWith>) => {
  const client = host.accept(hostPeer());
  const said = await client.handle({ method: 'initialize', params: { clientId: 'w', protocolVersions: ['0.9.0'], initialSubscriptions: [ROOT] } });
  const listed = await client.handle({ method: 'listSessions', params: { channel: ROOT } }) as { items: { resource: string }[] };
  const session = listed.items[0]?.resource ?? '';
  await client.handle({ method: 'subscribe', params: { channel: session } });
  return { client, said, session };
};

const push = (client: { handle(r: { method: string; params: unknown }): Promise<unknown> }, on: boolean) => client.handle({
  method: 'dispatchAction',
  params: { channel: ROOT, clientSeq: 1, action: { type: 'root/configChanged', config: { artifactIntegrations: on } } },
});

const acquire = (client: { handle(r: { method: string; params: unknown }): Promise<unknown> }, session: string, subscription: string) =>
  client.handle({ method: 'vscode/artifactIntegrations', params: { kind: 'acquire', subscription, session, artifactId: 'a1' } });

describe('what initialize says', () => {
  it('initialize says vscode.artifactIntegrations 1 with the root key off and on', async () => {
    for (const on of [false, true]) {
      const { said } = await joined(hostWith(on));
      expect(metaOf(said)['vscode.artifactIntegrations']).toBe(1);
    }
  });

  it('initialize says nothing of artifact notices', async () => {
    for (const on of [false, true]) {
      const { said } = await joined(hostWith(on));
      expect(metaOf(said)).not.toHaveProperty('vscode.artifactIntegrationNotices');
    }
  });
});

describe('the root key', () => {
  it('acquire with the key off fails in VS Code\'s words', async () => {
    const { client, session } = await joined(hostWith(false));
    await expect(acquire(client, session, 's1')).rejects.toThrow('Artifact integrations are disabled.');
  });

  it('a subscription opened with the key on stays open after it turns off', async () => {
    const { client, session } = await joined(hostWith(true));
    expect(await acquire(client, session, 's1')).toMatchObject({ kind: 'artifact', revision: 0 });
    await push(client, false);
    await expect(acquire(client, session, 's2')).rejects.toThrow('Artifact integrations are disabled.');
    // The one open still answers, and still releases.
    expect(await client.handle({ method: 'vscode/artifactIntegrations', params: { kind: 'history', subscription: 's1' } })).toEqual({ kind: 'history', runs: [] });
    expect(await client.handle({ method: 'vscode/artifactIntegrations', params: { kind: 'release', subscription: 's1' } })).toEqual({ kind: 'ok' });
  });

  it('acquire succeeds again once the key turns on', async () => {
    const { client, session } = await joined(hostWith(false));
    await expect(acquire(client, session, 's1')).rejects.toThrow('Artifact integrations are disabled.');
    await push(client, true);
    expect(await acquire(client, session, 's1')).toMatchObject({ kind: 'artifact', revision: 0 });
  });
});

