import { describe, expect, it, vi } from 'vitest';
import { artifactStatusTools, ARTIFACT_STATUS_DATA_NOTE } from '../src/tools/artifactstatus.js';
import { hostTools } from '../src/tools/index.js';
import type { ArtifactModel } from '../src/host/artifactintegrations.js';
import type { Bag } from '../src/types/common.js';
import type { ArtifactStatusAccessor, ToolCall } from '../src/types/host.js';
import type { ArtifactAvailability, ArtifactContributionSnapshot, ArtifactDetails, ArtifactSnapshot } from '../src/types/artifactintegrations.js';
import { WAIT_MS } from '../../../tools/wait.ts';

/*
 * `get_artifact_status`, in the shape and the words of VS Code's tool.
 *
 * The cases are those of `artifactIntegrationServerTools.test.ts`; the waits
 * of 10 s and 5 s run on a timer a case moves by hand.
 * https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/test/node/artifactIntegrationServerTools.test.ts#L198-L408
 */

const PR = 'https://github.com/octo/widgets/pull/42';
const tool = artifactStatusTools()[0]!;

const entry = (id: string, over: Bag = {}): Bag => ({ id, type: 'pullRequest', label: `Entry ${id}`, isArtifact: true, link: `https://github.com/octo/widgets/pull/${id}`, ...over });

const details = (title: string, count = 0, over: Partial<ArtifactDetails> = {}): ArtifactDetails => ({
  availability: { kind: 'available' }, title, links: [], completeness: 'complete',
  items: Array.from({ length: count }, (_, index) => ({ id: `i${index}`, label: `Item ${index}`, description: 'about it', icon: { id: 'check' }, resource: `https://x/${index}` })) as never,
  ...over,
});

const contribution = (id: string, over: Partial<ArtifactContributionSnapshot> = {}, availability: ArtifactAvailability = { kind: 'available' }): ArtifactContributionSnapshot => ({
  integrationId: id, label: id === 'github.pullRequest' ? 'GitHub Pull Request' : id,
  view: {
    availability,
    main: { label: '#42', icon: { id: 'git-pull-request' }, detailsId: 'main', description: 'Open pull request: Example change' },
    sections: [{ id: 'checks', label: '2/2', description: '2 of 2 checks completed', icon: { id: 'pass' }, detailsId: 'checks' }],
    lists: [{ id: 'checks', label: 'Checks', detailsId: 'checks' }],
    stateActions: [], generalActions: [], automationAvailability: [],
  },
  actions: [], options: [], configuration: { revision: 0, values: {}, generations: {}, disablements: {} },
  ...over,
});

const snapshotOf = (contributions: ArtifactContributionSnapshot[], runs: ArtifactSnapshot['runs'] = []): ArtifactSnapshot => ({
  authority: { id: 'ephemeral:test', targetHost: 'self', location: 'host' }, session: 'ahp-session:/one',
  artifact: { id: '42', label: 'x', resource: PR, isArtifact: true }, contributions, runs,
});

/** A model a case moves by hand. */
const modelOf = (first: ArtifactSnapshot, lists: Record<string, ArtifactDetails> = { main: details('Example change'), checks: details('Checks (2/2)', 2) }) => {
  let current = first;
  const listeners = new Set<() => void>();
  let disposed = 0;
  let closed = 0;
  const model: ArtifactModel = {
    snapshot: () => current,
    subscribe: (listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    runs: () => ({ runs: [] }),
    details: (_integration, id) => {
      const value = lists[id];
      if (value === undefined) throw new Error('The artifact details are unavailable.');
      return { details: () => value, subscribe: () => () => undefined, dispose: () => { closed++; } };
    },
    authenticate: () => { throw new Error('Sign-in is not available for this artifact.'); },
    dispose: () => { disposed++; },
  };
  return { model, move: (next: ArtifactSnapshot) => { current = next; for (const listener of [...listeners]) listener(); }, disposed: () => disposed, closed: () => closed };
};

/** A timer a case fires by hand. */
const clock = () => {
  const pending: { ms: number; fire: () => void; live: boolean }[] = [];
  return {
    timer: (fire: () => void, ms: number) => { const one = { ms, fire, live: true }; pending.push(one); return { cancel: () => { one.live = false; } }; },
    live: () => pending.filter((one) => one.live),
    fireAll: () => { for (const one of pending.filter((other) => other.live)) { one.live = false; one.fire(); } },
  };
};

const setup = (held: Bag[], models: Record<string, ReturnType<typeof modelOf>>, integrations: { label: string; description?: string }[] = [{ label: 'GitHub Pull Request', description: 'A GitHub pull request.' }], rootConfig: Bag = { artifactIntegrations: true }) => {
  const time = clock();
  const accessor: ArtifactStatusAccessor = {
    acquire: async (id) => { const one = models[id]; if (one === undefined) throw new Error('The recorded artifact could not be found.'); return one.model; },
    integrations: () => integrations,
    timer: time.timer,
  };
  const at = { chat: 'chat:/one', turn: () => undefined, artifacts: () => [...held], rootConfig: () => rootConfig, artifactStatus: () => accessor } as unknown as ToolCall;
  const run = async (input: Bag) => JSON.parse(await tool.run(input, at) as string) as Bag;
  return { run, time, at };
};

describe('get_artifact_status', () => {
  it('reads status, details and runs as bounded data', async () => {
    const made = modelOf(snapshotOf([contribution('github.pullRequest')], Array.from({ length: 12 }, (_, index) => ({
      id: `r${index}`, bindingId: 'b', integrationId: 'github.pullRequest', actionId: 'merge', actionKind: 'code', actionConsent: 'c', source: 'manual', requestId: 'q', state: 'completed',
      createdAt: index, updatedAt: index, reason: 'done',
    })) as never), { main: details('Example change', 0, { facts: [{ id: 'f', label: 'Base', value: 'main' }] }), checks: details('Checks (2/2)', 120) });
    const { run } = setup([entry('42')], { '42': made });
    const status = await run({ artifact: '42' });
    expect(status).toMatchObject({
      note: ARTIFACT_STATUS_DATA_NOTE,
      artifact: { id: '42', label: 'Entry 42', resource: 'https://github.com/octo/widgets/pull/42', isArtifact: true },
      integrations: [{
        integrationId: 'github.pullRequest', label: 'GitHub Pull Request', runsIn: 'agentHost', status: 'available', summary: '#42: Open pull request: Example change',
        sections: [{ id: 'checks', summary: '2/2: 2 of 2 checks completed', detailsId: 'checks' }], lists: [{ id: 'checks', label: 'Checks', detailsId: 'checks' }], actions: [],
      }],
    });
    const projected = (status.integrations as Bag[])[0]!.details as Bag[];
    expect(projected.map((one) => one.detailsId)).toEqual(['main', 'checks']);
    expect(projected[0]).toMatchObject({ title: 'Example change', facts: [{ label: 'Base', value: 'main' }] });
    expect((projected[1]!.items as unknown[]).length).toBe(10);
    expect(projected[1]).toMatchObject({ omittedItems: 110 });
    expect((status.recentRuns as Bag[]).map((one) => one.id)).toEqual(['r11', 'r10', 'r9', 'r8', 'r7', 'r6', 'r5', 'r4', 'r3', 'r2']);
    expect((status.recentRuns as Bag[])[0]).toMatchObject({ state: 'completed', actionId: 'merge', updatedAt: '1970-01-01T00:00:00.011Z' });
    expect(made.disposed()).toBe(1);
    expect(made.closed()).toBe(2);

    const page = await run({ artifact: '42', detailsId: 'checks' });
    expect(page).toMatchObject({ note: ARTIFACT_STATUS_DATA_NOTE, integrationId: 'github.pullRequest', details: { detailsId: 'checks', title: 'Checks (2/2)', omittedItems: 20 } });
    expect(((page.details as Bag).items as unknown[]).length).toBe(100);
    // A link, as well as an id, finds the entry.
    expect((await run({ artifact: 'https://github.com/octo/widgets/pull/42' })).artifact).toMatchObject({ id: '42' });
  });

  it('projects actions and automation as VS Code does', async () => {
    const option = { id: 'fixCI', label: 'Fix CI', description: 'Fix failing checks.', actionIds: ['fix'], maxAttempts: 3, kind: 'boolean', defaultValue: false };
    const one = contribution('github.pullRequest', {
      actions: [{ id: 'merge', label: 'Merge', kind: 'code' }] as never,
      options: [option] as never,
      configuration: { revision: 1, values: { fixCI: true }, generations: {}, disablements: {}, grants: { fixCI: { kind: 'agent' } } } as never,
    });
    one.view = { ...one.view, stateActions: [{ id: 'merge', enabled: false, disabledReason: 'Checks are running.' }], automationAvailability: [{ id: 'fixCI', available: false, unavailableReason: 'Paused.' }] };
    const { run } = setup([entry('42')], { '42': modelOf(snapshotOf([one])) });
    const projected = ((await run({ artifact: '42' })).integrations as Bag[])[0]!;
    expect(projected.actions).toEqual([{ id: 'merge', label: 'Merge', kind: 'code', enabled: false, reason: 'Checks are running.' }]);
    expect(projected.automation).toEqual([{ id: 'fixCI', label: 'Fix CI', description: 'Fix failing checks.', on: true, value: true, offValue: false, turnedOnBy: 'agent', paused: 'Paused.' }]);
  });

  it('a list holds only artifacts with integrations, and names the kinds when none applies', async () => {
    const held = [entry('1'), entry('2', { link: 'https://example.com/x', type: 'website' }), entry('3', { link: undefined, uri: undefined, type: 'commit', commitHash: 'abc' }), entry('4')];
    const models = { '1': modelOf(snapshotOf([contribution('github.pullRequest')])), '2': modelOf(snapshotOf([])), '4': modelOf(snapshotOf([contribution('github.pullRequest')])) };
    const { run } = setup(held, models);
    const listed = await run({});
    expect(listed.note).toBe(ARTIFACT_STATUS_DATA_NOTE);
    // Newest first; the entry with no resource and the one no integration reads are left out.
    expect((listed.artifacts as Bag[]).map((one) => (one.artifact as Bag).id)).toEqual(['4', '1']);
    expect((listed.artifacts as Bag[])[0]).toEqual({
      artifact: { id: '4', label: 'Entry 4', resource: 'https://github.com/octo/widgets/pull/4', isArtifact: true },
      integrations: [{ integrationId: 'github.pullRequest', label: 'GitHub Pull Request', status: 'available', summary: '#42: Open pull request: Example change' }],
    });
    expect(listed.omittedArtifacts).toBeUndefined();
    const none = await setup([entry('2', { link: 'https://example.com/x', type: 'website' })], { '2': modelOf(snapshotOf([])) }).run({});
    expect(none).toEqual({
      note: ARTIFACT_STATUS_DATA_NOTE, artifacts: [], supportedKinds: [{ integration: 'GitHub Pull Request', appliesTo: 'A GitHub pull request.' }],
      guidance: 'No recorded artifact in this session has an integration.',
    });
    const bare = await setup([], {}, []).run({});
    expect(bare).toEqual({ note: ARTIFACT_STATUS_DATA_NOTE, artifacts: [], guidance: 'No recorded artifact in this session has an integration.' });
  });

  it('lists only the 20 newest, and says how many it left out', async () => {
    const held = Array.from({ length: 23 }, (_, index) => entry(String(index + 1)));
    const models = Object.fromEntries(held.map((one) => [one.id as string, modelOf(snapshotOf([contribution('github.pullRequest')]))]));
    const listed = await setup(held, models).run({});
    expect((listed.artifacts as unknown[]).length).toBe(20);
    expect(listed.omittedArtifacts).toBe(3);
    expect(((listed.artifacts as Bag[])[0]!.artifact as Bag).id).toBe('23');
  });

  it('a list reports an entry that cannot be read, beside the ones that can', async () => {
    const held = [entry('1'), entry('2')];
    const listed = await setup(held, { '1': modelOf(snapshotOf([contribution('github.pullRequest')])) }).run({});
    expect(listed.artifacts).toEqual([
      { artifact: { id: '2', label: 'Entry 2', resource: 'https://github.com/octo/widgets/pull/2', isArtifact: true }, error: 'The recorded artifact could not be found.' },
      expect.objectContaining({ integrations: expect.any(Array) }),
    ]);
  });

  it('an automated turn reads status', async () => {
    // The tool asks no provenance of the turn: one a person did not start, or that has none, reads alike.
    const { run, at } = setup([entry('42')], { '42': modelOf(snapshotOf([contribution('github.pullRequest')])) });
    for (const turn of [undefined, 'turn-from-agent-merge']) {
      (at as unknown as { turn(): string | undefined }).turn = () => turn;
      expect((await run({ artifact: '42' })).integrations).toHaveLength(1);
    }
    expect(tool.definition.annotations?.readOnlyHint).toBe(true);
    expect(tool.deferLoading).toBe(true);
  });

  it('an unknown artifact, an entry with no link and a lone detailsId fail in VS Code\'s words', async () => {
    const { run } = setup([entry('1'), entry('2', { link: undefined, type: 'commit', commitHash: 'abc' })], { '1': modelOf(snapshotOf([contribution('github.pullRequest')])) });
    await expect(run({ artifact: 'nobody' })).rejects.toThrow('No recorded artifact or reference matches "nobody". Use `list_artifacts_and_references` to find it, or record it with `add_artifact_or_reference` first.');
    await expect(run({ artifact: '2' })).rejects.toThrow('"Entry 2" has no link or URI, so no integration applies to it.');
    await expect(run({ detailsId: 'checks' })).rejects.toThrow('Invalid get_artifact_status input: detailsId requires artifact.');
    await expect(run({ artifact: '1', detailsId: 'nothing' })).rejects.toThrow('No integration of this artifact has details "nothing".');
    await expect(run({ artifact: '' })).rejects.toThrow('Invalid get_artifact_status input: artifact must be a non-empty string.');
    await expect(tool.run([] as never, setup([], {}).at)).rejects.toThrow('Invalid get_artifact_status input: expected an object.');
    const none = setup([entry('3')], { '3': modelOf(snapshotOf([])) });
    await expect(none.run({ artifact: '3', detailsId: 'checks' })).rejects.toThrow('No integration applies to this artifact.');
  });

  it('two integrations with one detailsId ask for integrationId', async () => {
    const made = modelOf(snapshotOf([contribution('github.pullRequest'), contribution('other.integration')]));
    const { run } = setup([entry('42')], { '42': made });
    await expect(run({ artifact: '42', detailsId: 'checks' })).rejects.toThrow('Several integrations match. Pass integrationId: github.pullRequest, other.integration.');
    expect(await run({ artifact: '42', detailsId: 'checks', integrationId: 'other.integration' })).toMatchObject({ integrationId: 'other.integration' });
    // The model was let go on a refusal as well.
    expect(made.disposed()).toBe(2);
  });

  it('the tool is absent while the root key is off, and present once it turns on', () => {
    const present = (rootConfig: Bag) => tool.isEnabledForSession?.({ rootConfig } as never);
    expect(present({})).toBe(false);
    expect(present({ artifactIntegrations: false })).toBe(false);
    expect(present({ artifactIntegrations: true })).toBe(true);
    expect(hostTools().some((one) => one.definition.name === 'get_artifact_status')).toBe(true);
  });

  it('a host with no integrations refuses in plain words', async () => {
    const at = { chat: 'c', artifacts: () => [], rootConfig: () => ({}) } as unknown as ToolCall;
    await expect(tool.run({}, at)).rejects.toThrow('Artifact integrations are not available on this host.');
  });

  it('a pull request still loading answers after 10 s with its loading status', async () => {
    const loading = snapshotOf([contribution('github.pullRequest', {}, { kind: 'loading' })]);
    const made = modelOf(loading);
    const { run, time } = setup([entry('42')], { '42': made });
    const answered = run({ artifact: '42' });
    await vi.waitFor(() => expect(time.live().map((one) => one.ms)).toEqual([10_000]), { timeout: WAIT_MS });
    time.fireAll();
    const status = await answered;
    expect(((status.integrations as Bag[])[0] as Bag).status).toBe('loading');
    // And a snapshot that settles before the time runs out answers at once, with the timer put away.
    const quick = modelOf(loading);
    const second = setup([entry('42')], { '42': quick });
    const settled = second.run({ artifact: '42' });
    await vi.waitFor(() => expect(second.time.live()).toHaveLength(1), { timeout: WAIT_MS });
    quick.move(snapshotOf([contribution('github.pullRequest')]));
    expect(((await settled).integrations as Bag[])[0]).toMatchObject({ status: 'available' });
    expect(second.time.live()).toHaveLength(0);
  });

  it('a list waits 5 s for each entry', async () => {
    const made = modelOf(snapshotOf([contribution('github.pullRequest', {}, { kind: 'loading' })]));
    const { run, time } = setup([entry('42')], { '42': made });
    const answered = run({});
    await vi.waitFor(() => expect(time.live().map((one) => one.ms)).toEqual([5_000]), { timeout: WAIT_MS });
    time.fireAll();
    expect(((await answered).artifacts as Bag[])[0]).toMatchObject({ integrations: [{ status: 'loading' }] });
  });

  it('every answer starts with the note', async () => {
    const { run } = setup([entry('42')], { '42': modelOf(snapshotOf([contribution('github.pullRequest')])) });
    for (const input of [{}, { artifact: '42' }, { artifact: '42', detailsId: 'checks' }]) {
      const raw = await tool.run(input, setup([entry('42')], { '42': modelOf(snapshotOf([contribution('github.pullRequest')])) }).at) as string;
      expect(raw.startsWith(`{"note":${JSON.stringify(ARTIFACT_STATUS_DATA_NOTE)}`)).toBe(true);
      void run;
    }
  });

  it('bounds every text an integration supplies', async () => {
    const long = 'x'.repeat(5_000);
    const made = modelOf(snapshotOf([contribution('github.pullRequest')]), { main: details(long, 0, { description: long }), checks: details('Checks', 1) });
    const status = await setup([entry('42', { label: long })], { '42': made }).run({ artifact: '42' });
    expect(((status.artifact as Bag).label as string).length).toBe(301);
    const projected = ((status.integrations as Bag[])[0]!.details as Bag[])[0]!;
    expect((projected.title as string).length).toBe(301);
    expect((projected.description as string).length).toBe(1_001);
  });
});
