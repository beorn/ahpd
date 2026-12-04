/*
 * The artifact integration ledger, case by case after VS Code's own.
 * https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/artifactIntegrations/test/common/artifactIntegrations.test.ts
 */

import { createHash } from 'node:crypto';
import { expect, it } from 'vitest';
import { ArtifactStorageCommitError, artifactBindingId, createArtifactLedger } from '../src/host/artifactledger.js';
import type { ArtifactIntegrationStorage, ArtifactRun, ArtifactStoredBinding } from '../src/types/artifactintegrations.js';

/** A storage over a string, which fails the way a test says. */
function storage(initial?: string, resource = '/ledger.json') {
  const held = { text: initial, writes: 0, fail: undefined as undefined | 'before' | 'after' };
  const port: ArtifactIntegrationStorage = {
    resource,
    read: () => Promise.resolve(held.text),
    write: (text) => {
      if (held.fail === 'before') return Promise.reject(new Error('disk full'));
      held.writes++;
      held.text = text;
      return held.fail === 'after' ? Promise.reject(new ArtifactStorageCommitError(new Error('fsync'))) : Promise.resolve();
    },
  };
  return { held, port };
}

const hashOf = (resource: string): string => `host:${createHash('sha256').update(resource).digest('hex')}`;

function binding(authority: string, session: string, id = 'a1'): ArtifactStoredBinding {
  return {
    id: artifactBindingId(authority, session, id, 'github.pullRequest'), session,
    artifact: { id, resource: 'https://github.com/o/r/pull/1', label: 'PR' }, integrationId: 'github.pullRequest',
    runtimeId: 'github.pullRequest.v1', credentialScope: 'x', resourceKey: 'k', options: [], consent: {},
    configuration: { revision: 0, values: {}, generations: {}, disablements: {} }, checkpoint: { revision: 0 },
  };
}

function run(bindingId: string, id: string, state: ArtifactRun['state'] = 'completed'): ArtifactRun {
  return {
    id, bindingId, integrationId: 'github.pullRequest', actionId: 'x', actionKind: 'code', actionConsent: '', source: 'manual',
    requestId: id, state, createdAt: 1, updatedAt: 1, reason: '', dispatched: true,
  };
}

it('a missing ledger is empty at revision 0', async () => {
  const { port } = storage();
  const ledger = createArtifactLedger({ storage: port });
  await ledger.initialize();
  expect(ledger.state()).toMatchObject({ version: 1, revision: 0, bindings: [], runs: [] });
});

it('the store refuses a ledger of another authority and keeps it', async () => {
  const other = JSON.stringify({ version: 1, authority: 'host:other', revision: 3, bindings: [], runs: [] });
  const { held, port } = storage(other);
  const problems: string[] = [];
  const ledger = createArtifactLedger({ storage: port, onProblem: (message) => problems.push(message) });
  await expect(ledger.transact((state) => { state.revision = 9; })).rejects.toThrow('Invalid artifact integration ledger');
  expect(held.text).toBe(other);
  expect(held.writes).toBe(0);
  expect(problems.join('\n')).toContain('Invalid artifact integration ledger');
});

it('a change that leaves the state equal writes nothing', async () => {
  const { held, port } = storage();
  const ledger = createArtifactLedger({ storage: port });
  await ledger.transact(() => undefined);
  expect(held.writes).toBe(0);
  expect(ledger.state().revision).toBe(0);
});

it('each change raises the revision by one and writes the whole state', async () => {
  const { held, port } = storage();
  const ledger = createArtifactLedger({ storage: port });
  await ledger.transact((state) => { state.bindings.push(binding(state.authority, 's1')); });
  await ledger.transact((state) => { state.bindings.push(binding(state.authority, 's1', 'a2')); });
  expect(ledger.state().revision).toBe(2);
  expect(held.writes).toBe(2);
  expect(JSON.parse(held.text ?? '')).toEqual(ledger.state());
  // A second ledger over the same text reads what the first wrote.
  const again = createArtifactLedger({ storage: port });
  await again.initialize();
  expect(again.state().bindings).toHaveLength(2);
});

it('a write prunes settled runs to 200 per binding', async () => {
  const { port } = storage();
  const ledger = createArtifactLedger({ storage: port });
  await ledger.transact((state) => {
    const one = binding(state.authority, 's1');
    state.bindings.push(one);
    for (let index = 0; index < 205; index++) state.runs.push(run(one.id, `r${String(index)}`));
    state.runs.push(run(one.id, 'open', 'running'));
  });
  const ids = ledger.state().runs.map((one) => one.id);
  expect(ids).toHaveLength(201);
  expect(ids).toContain('open');
  expect(ids).not.toContain('r0');
  expect(ids).toContain('r204');
});

it('a failed write publishes nothing and stops later changes', async () => {
  const { held, port } = storage();
  const ledger = createArtifactLedger({ storage: port });
  await ledger.transact((state) => { state.bindings.push(binding(state.authority, 's1')); });
  held.fail = 'before';
  await expect(ledger.transact((state) => { state.bindings.push(binding(state.authority, 's1', 'a2')); })).rejects.toThrow('disk full');
  expect(ledger.state().bindings).toHaveLength(1);
  held.fail = undefined;
  await expect(ledger.transact((state) => { state.revision += 0; state.bindings.pop(); })).rejects.toThrow('disk full');
});

it('a failure after the rename publishes the state the file holds and stops later changes', async () => {
  const { held, port } = storage();
  const ledger = createArtifactLedger({ storage: port });
  held.fail = 'after';
  await expect(ledger.transact((state) => { state.bindings.push(binding(state.authority, 's1')); })).rejects.toBeInstanceOf(ArtifactStorageCommitError);
  expect(ledger.state().bindings).toHaveLength(1);
  held.fail = undefined;
  await expect(ledger.transact((state) => { state.bindings.pop(); })).rejects.toBeInstanceOf(ArtifactStorageCommitError);
});

it('a deleted session loses its bindings once nothing runs', async () => {
  const { port } = storage();
  const ledger = createArtifactLedger({ storage: port });
  await ledger.transact((state) => {
    const one = binding(state.authority, 's1');
    const two = binding(state.authority, 's1', 'a2');
    const keep = binding(state.authority, 's2');
    state.bindings.push(one, two, keep);
    state.runs.push(run(one.id, 'done'), run(two.id, 'busy', 'running'), run(keep.id, 'other'));
  });
  await ledger.forgetSession('s1');
  expect(ledger.state().bindings.map((one) => one.session + one.artifact.id)).toEqual(['s1a2', 's2a1']);
  expect(ledger.state().runs.map((one) => one.id).sort()).toEqual(['busy', 'other']);
});

it('the authority is host and the hash of the file, or ephemeral without one', () => {
  expect(createArtifactLedger({ storage: storage(undefined, '/a/ledger.json').port }).authority)
    .toEqual({ id: hashOf('/a/ledger.json'), targetHost: 'self', location: 'host' });
  const { resource: _drop, ...bare } = storage().port;
  const memory = createArtifactLedger({ storage: bare });
  expect(memory.authority.id).toMatch(/^ephemeral:[0-9a-f-]{36}$/);
  expect(createArtifactLedger().authority.id).toMatch(/^ephemeral:/);
});
