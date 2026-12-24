import { loggerOf } from '../src/log.js';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeEach, expect, it, vi } from 'vitest';
import { invokeOperation, OPERATION_COMMAND, pluginOperationChannels } from '../src/kinds/operations.js';
import { foldHostOptions, pluginHost } from '../src/plugins/plugins.js';
import { sdkVersion } from '../src/version.js';
import type { HostOptions } from '../src/types/host.js';
import type { ListKindHandle, ListRow } from '../src/types/lists.js';
import type { Contribution, LoaderContext } from '../src/types/plugin.js';
import { actions, claude, createHost, hello, machine, peer, resetSdk, settle } from './support/host.js';

vi.mock('@anthropic-ai/claude-agent-sdk', async () => (await import('./support/claude-sdk.js')).fake);

beforeEach(resetSdk);

/*
 * A list end to end, through `createHost`: a todo plugin declares
 * `x-ahpd-todos` and its todo kind, and an issue plugin adds a kind to it. A
 * client reads the list in `ahpd.channels`, a second one subscribes, and the
 * first runs create, complete and remove through `x-ahpd/invokeOperation`,
 * which the daemon serves over every folded channel. Unloading the issue
 * plugin is a live fold, and the list loses its kind.
 */

const HERE = dirname(fileURLToPath(import.meta.url));
const LIST = 'x-ahpd-todos://';

const context = (): LoaderContext => ({
  path: HERE, paths: [HERE], version: sdkVersion(), hostName: 'test', configDir: HERE, log: loggerOf(() => {}), say: () => {},
});

/** The todos the todo kind keeps, across folds. */
const todos = new Map<string, ListRow>();

/** The todo plugin: the list and its kind, keeping rows in `todos`. */
const todoPlugin = (): Contribution => {
  const { host, contribution } = pluginHost('todos', context(), { contracts: { lists: ['todo'], kinds: ['todo'] } });
  host.registerList({ name: 'todo', channel: 'x-ahpd-todos', title: 'Todos', filters: [{ field: 'done', type: 'boolean' }], sorts: ['title'] });
  let next = 0;
  const handle: ListKindHandle = host.registerKind({
    channel: 'x-ahpd-todos',
    name: 'todo',
    title: 'Todo',
    description: 'One thing to do.',
    schema: { type: 'object', required: ['title'], properties: { title: { type: 'string', title: 'Title' }, done: { type: 'boolean', title: 'Done' } } },
    operations: [{ id: 'complete', label: 'Done', icon: 'check', offered: (record) => record['done'] !== true }],
    rows: { list: () => [...todos.values()], read: (id) => todos.get(id) },
    invoke: (operation, row, input) => {
      if (operation === 'create') {
        next += 1;
        const id = `t-${String(next)}`;
        todos.set(id, { id, record: { done: false, ...input } });
        handle.changed(undefined, id);
        return id;
      }
      if (operation === 'remove') todos.delete(row!.id);
      if (operation === 'complete') todos.set(row!.id, { ...row!, record: { ...row!.record, done: true } });
      handle.changed(undefined, row!.id);
      return undefined;
    },
  });
  return contribution;
};

/** The issue plugin: one kind in the todo list, with one row. */
const issuePlugin = (): Contribution => {
  const { host, contribution } = pluginHost('issues', context(), { contracts: { kinds: ['issue'] } });
  host.registerKind({
    channel: 'x-ahpd-todos',
    name: 'issue',
    title: 'Issue',
    schema: { type: 'object', properties: { title: { type: 'string' } } },
    rows: { list: () => [{ id: 'i-1', record: { title: 'A broken build' } }], read: (id) => (id === 'i-1' ? { id, record: { title: 'A broken build' } } : undefined) },
    invoke: () => undefined,
  });
  return contribution;
};

/**
 * A plugin whose one kind reads its rows slowly: `gate` holds `list()` open, so
 * a row may change while a subscriber's first read is still running.
 */
const slowPlugin = (rows: Map<string, ListRow>, gate: Promise<void>) => {
  const { host, contribution } = pluginHost('slow', context(), { contracts: { lists: ['thing'], kinds: ['thing'] } });
  host.registerList({ name: 'thing', channel: 'x-ahpd-things', title: 'Things' });
  let began = (): void => {};
  const reading = new Promise<void>((resolve) => { began = resolve; });
  const handle: ListKindHandle = host.registerKind({
    channel: 'x-ahpd-things',
    name: 'thing',
    title: 'Thing',
    schema: { type: 'object', properties: { title: { type: 'string' }, done: { type: 'boolean' } } },
    rows: { list: async () => { began(); await gate; return [...rows.values()]; }, read: (id) => rows.get(id) },
    invoke: () => undefined,
  });
  return { contribution, handle, reading };
};

/**
 * A plugin whose one kind reads slowly twice over: `listGate` holds `list()`
 * open, and `readGate` holds one row's `read`, so a change can land after the
 * rows are read and while the keys held for the answer are being told.
 */
const heldPlugin = (rows: Map<string, ListRow>, rowId: string) => {
  const { host, contribution } = pluginHost('slow', context(), { contracts: { lists: ['thing'], kinds: ['thing'] } });
  host.registerList({ name: 'thing', channel: 'x-ahpd-things', title: 'Things' });
  let reads = 0;
  let openList = (): void => {};
  let openRead = (): void => {};
  let beganList = (): void => {};
  let beganRead = (): void => {};
  const listGate = new Promise<void>((resolve) => { openList = resolve; });
  const readGate = new Promise<void>((resolve) => { openRead = resolve; });
  const reading = new Promise<void>((resolve) => { beganList = resolve; });
  const readingRow = new Promise<void>((resolve) => { beganRead = resolve; });
  const handle: ListKindHandle = host.registerKind({
    channel: 'x-ahpd-things',
    name: 'thing',
    title: 'Thing',
    schema: { type: 'object', properties: { title: { type: 'string' }, done: { type: 'boolean' } } },
    rows: {
      list: async () => { beganList(); await listGate; return [...rows.values()]; },
      read: async (id) => { if (id === rowId && (reads += 1) === 2) { beganRead(); await readGate; } return rows.get(id); },
    },
    invoke: () => undefined,
  });
  return { contribution, handle, reading, readingRow, openList, openRead };
};

/**
 * A plugin whose kind takes its rows when a `list()` call begins, then holds
 * the answer until that call's gate is opened: two reads may overlap, and the
 * one that began first answers last with fewer rows.
 */
const listGatePlugin = (rows: Map<string, ListRow>) => {
  const { host, contribution } = pluginHost('slow', context(), { contracts: { lists: ['thing'], kinds: ['thing'] } });
  host.registerList({ name: 'thing', channel: 'x-ahpd-things', title: 'Things' });
  const opens: (() => void)[] = [];
  const begins: Promise<void>[] = [];
  const handle: ListKindHandle = host.registerKind({
    channel: 'x-ahpd-things',
    name: 'thing',
    title: 'Thing',
    schema: { type: 'object', properties: { title: { type: 'string' } } },
    rows: {
      list: async () => {
        let open = (): void => {};
        let began = (): void => {};
        const gate = new Promise<void>((resolve) => { open = resolve; });
        begins.push(new Promise<void>((resolve) => { began = resolve; }));
        opens.push(open);
        const atCall = [...rows.values()];
        began();
        await gate;
        return atCall;
      },
      read: (id) => rows.get(id),
    },
    invoke: () => undefined,
  });
  return { contribution, handle, began: (call: number) => begins[call]!, open: (call: number) => opens[call]!() };
};

/** A plugin whose one kind is read-only: the host keeps it, and nobody changes it through the list. */
const keptPlugin = (): Contribution => {
  const { host, contribution } = pluginHost('kept', context(), { contracts: { lists: ['thing'], kinds: ['kept'] } });
  host.registerList({ name: 'thing', channel: 'x-ahpd-things', title: 'Things' });
  host.registerKind({
    channel: 'x-ahpd-things',
    name: 'kept',
    title: 'Kept',
    readOnly: true,
    schema: { type: 'object', properties: { title: { type: 'string' } } },
    rows: { list: () => [{ id: 'k-1', record: { title: 'A build log' } }], read: (id) => (id === 'k-1' ? { id, record: { title: 'A build log' } } : undefined) },
    invoke: () => undefined,
  });
  return contribution;
};

/** A host over the plugins, with the daemon's operation command over whatever fold it holds now. */
function served(contributions: Contribution[] = [todoPlugin(), issuePlugin()]) {
  let held: HostOptions | undefined;
  const base: HostOptions = {
    path: HERE,
    agents: [claude({ paths: [HERE] })],
    ...machine(),
    // The daemon lists the command's own grant, as it does for its other channels.
    grants: { operation: { operations: ['invoke'] } },
    methods: {
      [OPERATION_COMMAND]: {
        by: 'ahpd',
        name: OPERATION_COMMAND,
        method: invokeOperation({ channels: () => pluginOperationChannels(held?.channels), check: () => {} }),
      },
    },
  };
  const fold = (contributions: Contribution[]): HostOptions => {
    const folded = foldHostOptions(base, contributions);
    expect(folded.problems).toEqual([]);
    held = folded.options;
    return held;
  };
  return { host: createHost(fold(contributions)), fold };
}

/** A client watching the root, and what it was sent. */
async function clientOf(host: ReturnType<typeof createHost>, id: string) {
  const p = peer();
  const client = host.accept(p);
  const ready = await client.handle(hello(['0.9.0'], { clientId: id, initialSubscriptions: ['ahp-root://'] })) as { snapshots: { state: { _meta: Record<string, unknown> } }[] };
  return { p, client, meta: ready.snapshots[0]!.state._meta };
}

/** The `ahpd.channels` entry of the list. */
const entryOf = (meta: Record<string, unknown>) =>
  (meta['ahpd.channels'] as { scheme: string; kinds?: Record<string, { operations: { id: string }[] }> }[]).find((one) => one.scheme === 'x-ahpd-todos');

it('lists the list in ahpd.channels with both kinds and every operation in full', async () => {
  todos.clear();
  const { host } = served();
  const { meta } = await clientOf(host, 'ana');
  const entry = entryOf(meta)!;
  expect(entry).toMatchObject({ scheme: 'x-ahpd-todos', title: 'Todos', grant: 'todo:get' });
  expect(Object.keys(entry.kinds!)).toEqual(['todo', 'issue']);
  expect(entry.kinds!['todo']).toMatchObject({
    title: 'Todo',
    description: 'One thing to do.',
    operations: [
      { id: 'todo/create', label: 'Todo', scopes: ['list'], grant: 'todo:put', input: { required: ['title'] } },
      { id: 'todo/update', label: 'Edit', scopes: ['todo'], grant: 'todo:put' },
      { id: 'todo/remove', label: 'Remove', confirmation: 'Remove this todo?', scopes: ['todo'], grant: 'todo:delete' },
      { id: 'todo/complete', label: 'Done', icon: 'check', scopes: ['todo'], grant: 'todo:put' },
    ],
  });
  // A status is the channel's, and a kind's offered is the host's: neither is advertised.
  expect(entry.kinds!['todo']!.operations[0]).not.toHaveProperty('status');
  expect(entry.kinds!['todo']!.operations[3]).not.toHaveProperty('offered');
});

it('creates, completes and removes a todo through invokeOperation, and a second client gets each action', async () => {
  todos.clear();
  const { host } = served();
  const ana = await clientOf(host, 'ana');
  const bo = await clientOf(host, 'bo');
  const opened = await bo.client.handle({ method: 'subscribe', params: { channel: LIST } }) as { snapshot: { state: { records: { id: string }[] } } };
  expect(opened.snapshot.state.records.map((one) => one.id)).toEqual(['i-1']);

  const invoke = (operationId: string, extra: Record<string, unknown> = {}) =>
    ana.client.handle({ method: OPERATION_COMMAND, params: { channel: LIST, operationId, ...extra } });
  expect(await invoke('todo/create', { input: { title: 'Buy milk' } })).toMatchObject({ id: 't-1', kind: 'todo', record: { title: 'Buy milk', done: false } });
  await settle();
  await invoke('todo/complete', { target: { id: 't-1' } });
  await settle();
  await invoke('todo/remove', { target: { id: 't-1' } });
  await settle();

  const told = actions(bo.p, LIST).map((one) => one.action).filter((one) => one['id'] === 't-1');
  expect(told[0]).toMatchObject({ type: 'x-ahpd-todos/added', record: { title: 'Buy milk', done: false } });
  expect(told.some((one) => one['type'] === 'x-ahpd-todos/changed' && (one['record'] as { done: boolean }).done)).toBe(true);
  expect(told.at(-1)).toEqual({ type: 'x-ahpd-todos/removed', id: 't-1' });
});

it('drops a kind from the entry and the snapshot when its plugin unloads', async () => {
  todos.clear();
  const { host, fold } = served();
  expect(host.replace(fold([todoPlugin()]))).toBeUndefined();
  await settle();
  const { client, meta } = await clientOf(host, 'cy');
  expect(Object.keys(entryOf(meta)!.kinds!)).toEqual(['todo']);
  const opened = await client.handle({ method: 'subscribe', params: { channel: LIST } }) as { snapshot: { state: { records: unknown[] } } };
  expect(opened.snapshot.state.records).toEqual([]);
});

it('tells a subscriber of a change made while its first read is still running', async () => {
  // #42497 step 7: a row that changes between the read and the answer used to be
  // lost for that subscriber until the row changed again.
  const things = new Map<string, ListRow>([['g-1', { id: 'g-1', record: { title: 'Buy milk', done: false } }]]);
  let release = (): void => {};
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const { contribution, handle, reading } = slowPlugin(things, gate);
  const { host } = served([contribution]);
  const bo = peer();
  const client = host.accept(bo);
  await client.handle(hello(['0.9.0'], { clientId: 'bo' }));

  // The snapshot is being read now, and the row changes before it is answered.
  const opening = client.handle({ method: 'subscribe', params: { channel: 'x-ahpd-things://' } });
  await reading;
  things.set('g-1', { id: 'g-1', record: { title: 'Buy milk', done: true } });
  handle.changed(undefined, 'g-1');
  await settle();
  release();
  const opened = await opening as { snapshot: { state: { records: { id: string }[] } } };
  await settle();

  expect(opened.snapshot.state.records.map((one) => one.id)).toEqual(['g-1']);
  const told = actions(bo, 'x-ahpd-things://').map((one) => one.action).filter((one) => one['id'] === 'g-1');
  expect(told.at(-1)).toMatchObject({ type: 'x-ahpd-things/changed', record: { title: 'Buy milk', done: true } });
});

it('keeps a subscriber whose rows move again while its first read is being answered', async () => {
  // #42497 review, probe P1: the keys held for a first read are told after the
  // rows are read. A change landing in that gap used to drop the subscriber's
  // whole hold, and every later change with it: the host counts a subscriber
  // only once the snapshot returns.
  const things = new Map<string, ListRow>([
    ['g-1', { id: 'g-1', record: { title: 'Buy milk', done: false } }],
    ['g-2', { id: 'g-2', record: { title: 'Buy eggs', done: false } }],
  ]);
  const { contribution, handle, reading, readingRow, openList, openRead } = heldPlugin(things, 'g-1');
  const { host } = served([contribution]);
  const bo = peer();
  const client = host.accept(bo);
  await client.handle(hello(['0.9.0'], { clientId: 'bo' }));

  const opening = client.handle({ method: 'subscribe', params: { channel: 'x-ahpd-things://' } });
  await reading;
  // g-1 moves during the rows read, and is held for the answer.
  things.set('g-1', { id: 'g-1', record: { title: 'Buy milk', done: true } });
  handle.changed(undefined, 'g-1');
  await settle();
  openList();
  // The held key is being told now: g-1's read is what holds it open.
  await readingRow;
  things.set('g-2', { id: 'g-2', record: { title: 'Buy eggs', done: true } });
  handle.changed(undefined, 'g-2');
  await settle();
  openRead();
  const opened = await opening as { snapshot: { state: { records: { id: string }[] } } };
  await settle();

  expect(opened.snapshot.state.records.map((one) => one.id)).toEqual(['g-1', 'g-2']);
  const told = actions(bo, 'x-ahpd-things://').map((one) => one.action);
  expect(told.filter((one) => one['id'] === 'g-1').at(-1)).toMatchObject({ type: 'x-ahpd-things/changed', record: { done: true } });
  expect(told.filter((one) => one['id'] === 'g-2').at(-1)).toMatchObject({ type: 'x-ahpd-things/changed', record: { done: true } });

  // And the subscriber is still there for what changes next.
  things.set('g-1', { id: 'g-1', record: { title: 'Buy milk', done: false } });
  handle.changed(undefined, 'g-1');
  await settle();
  expect(actions(bo, 'x-ahpd-things://').map((one) => one.action).filter((one) => one['id'] === 'g-1').at(-1))
    .toMatchObject({ type: 'x-ahpd-things/changed', record: { done: false } });
});

it('tells an instance that comes while the first read of a list with instances is running', async () => {
  // #42497 review, probe P2: the instance moved while the snapshot was being
  // read, and the walk over what is watched had no entry for a URI whose read
  // had not answered yet, so it threw instead of holding the move.
  const { host, contribution } = pluginHost('desk', context(), { contracts: { lists: ['thing'], kinds: ['thing'] } });
  host.registerList({ name: 'thing', channel: 'x-ahpd-things', title: 'Things', instances: true });
  let open = (): void => {};
  let began = (): void => {};
  const gate = new Promise<void>((resolve) => { open = resolve; });
  const reading = new Promise<void>((resolve) => { began = resolve; });
  const handle: ListKindHandle = host.registerKind({
    channel: 'x-ahpd-things',
    name: 'thing',
    title: 'Thing',
    schema: { type: 'object', properties: { title: { type: 'string' } } },
    rows: {
      list: async (_query, instance) => { began(); await gate; return instance === undefined ? [] : [{ id: 'd-1', record: { title: `desk ${instance}` } }]; },
      read: (id) => (id === 'd-1' ? { id: 'd-1', record: { title: 'desk' } } : undefined),
    },
    invoke: () => undefined,
  });
  const { host: full } = served([contribution]);
  const bo = peer();
  const client = full.accept(bo);
  await client.handle(hello(['0.9.0'], { clientId: 'bo' }));
  // One instance is there already, so the read has rows to ask for.
  handle.addInstance({ id: 'prod', title: 'Desk prod' });
  const opening = client.handle({ method: 'subscribe', params: { channel: 'x-ahpd-things://' } });
  await reading;
  handle.addInstance({ id: 'dev', title: 'Desk dev' });
  await settle();
  open();
  const opened = await opening as { snapshot: { state: { instances?: { id: string }[] } } };
  await settle();
  expect(opened.snapshot.state.instances?.map((one) => one.id)).toEqual(['prod', 'dev']);
  expect(actions(bo, 'x-ahpd-things://').map((one) => one.action).filter((one) => one['id'] === 'd-1').at(-1))
    .toMatchObject({ type: 'x-ahpd-things/added', instance: 'dev' });
  expect(host).toBeDefined();
});

it('keeps holding for the second read of one URI when the first read fails', async () => {
  // #42497 review: two reads of one URI shared one entry, and the first one's
  // failure ended the holding the second one still needed.
  const things = new Map<string, ListRow>([['g-1', { id: 'g-1', record: { title: 'Buy milk' } }]]);
  const { host, contribution } = pluginHost('slow', context(), { contracts: { lists: ['thing'], kinds: ['thing'] } });
  host.registerList({ name: 'thing', channel: 'x-ahpd-things', title: 'Things' });
  let calls = 0;
  let openFail = (): void => {};
  let openSecond = (): void => {};
  let beganSecond = (): void => {};
  const failGate = new Promise<void>((resolve) => { openFail = resolve; });
  const secondGate = new Promise<void>((resolve) => { openSecond = resolve; });
  const secondReading = new Promise<void>((resolve) => { beganSecond = resolve; });
  const handle: ListKindHandle = host.registerKind({
    channel: 'x-ahpd-things',
    name: 'thing',
    title: 'Thing',
    schema: { type: 'object', properties: { title: { type: 'string' } } },
    rows: {
      list: async () => {
        calls += 1;
        if (calls === 1) { await failGate; throw new Error('the first read failed'); }
        beganSecond();
        await secondGate;
        return [...things.values()];
      },
      read: (id) => things.get(id),
    },
    invoke: () => undefined,
  });
  const { host: full } = served([contribution]);
  const bo = peer();
  const client = full.accept(bo);
  await client.handle(hello(['0.9.0'], { clientId: 'bo' }));
  const first = client.handle({ method: 'subscribe', params: { channel: 'x-ahpd-things://' } });
  // Taken now, so a refused first read is not an unhandled rejection later.
  const firstRefusal = first.catch((error: unknown) => error);
  const second = client.handle({ method: 'subscribe', params: { channel: 'x-ahpd-things://' } });
  await secondReading;
  openFail();
  await settle();
  things.set('g-1', { id: 'g-1', record: { title: 'Buy milk and eggs' } });
  handle.changed(undefined, 'g-1');
  await settle();
  openSecond();
  expect(await firstRefusal).toBeTruthy();
  const opened = await second as { snapshot: { state: { records: { id: string }[] } } };
  await settle();
  expect(opened.snapshot.state.records.map((one) => one.id)).toEqual(['g-1']);
  expect(actions(bo, 'x-ahpd-things://').map((one) => one.action).filter((one) => one['id'] === 'g-1').at(-1))
    .toMatchObject({ type: 'x-ahpd-things/changed', record: { title: 'Buy milk and eggs' } });
  expect(host).toBeDefined();
});

it('lists no create, update or remove for a read-only kind, and no row offers one', async () => {
  // #42497 step 6: a kind of a list a host keeps changes nothing, so a client
  // is asked to draw no button that the list would refuse.
  const { host } = served([keptPlugin()]);
  const ana = peer();
  const client = host.accept(ana);
  const ready = await client.handle(hello(['0.9.0'], { clientId: 'ana', initialSubscriptions: ['ahp-root://'] })) as { snapshots: { state: { _meta: Record<string, unknown> } }[] };
  const entry = (ready.snapshots[0]!.state._meta['ahpd.channels'] as { scheme: string; kinds?: Record<string, { operations: { id: string }[] }> }[]).find((one) => one.scheme === 'x-ahpd-things')!;
  expect(entry.kinds!['kept']!.operations).toEqual([]);

  const opened = await client.handle({ method: 'subscribe', params: { channel: 'x-ahpd-things://' } }) as { snapshot: { state: { records: { id: string; operations: string[] }[] } } };
  expect(opened.snapshot.state.records).toMatchObject([{ id: 'k-1', operations: [] }]);
});

it('tells a subscriber already answered while another client’s first read is still running', async () => {
  // #42497 review, probe P5: a change made while one client’s rows were being
  // read used to be held for the URI alone, so a subscriber that had already
  // been answered heard nothing until the slow first read finished.
  const things = new Map<string, ListRow>([['g-1', { id: 'g-1', record: { title: 'Buy milk', done: false } }]]);
  const { contribution, handle, began, open } = listGatePlugin(things);
  const { host } = served([contribution]);
  const ana = peer();
  const bo = peer();
  const a = host.accept(ana);
  const b = host.accept(bo);
  await a.handle(hello(['0.9.0'], { clientId: 'ana' }));
  await b.handle(hello(['0.9.0'], { clientId: 'bo' }));

  const first = a.handle({ method: 'subscribe', params: { channel: 'x-ahpd-things://' } });
  await began(0);
  open(0);
  await first;
  await settle();

  // bo's read is the slow one now; ana is answered and must hear the change at once.
  const second = b.handle({ method: 'subscribe', params: { channel: 'x-ahpd-things://' } });
  await began(1);
  things.set('g-1', { id: 'g-1', record: { title: 'Buy milk', done: true } });
  handle.changed(undefined, 'g-1');
  await settle();
  expect(actions(ana, 'x-ahpd-things://').map((one) => one.action).filter((one) => one['id'] === 'g-1').at(-1))
    .toMatchObject({ type: 'x-ahpd-things/changed', record: { done: true } });

  // bo is told the same change against the rows its own read took.
  open(1);
  const opened = await second as { snapshot: { state: { records: { id: string }[] } } };
  await settle();
  expect(opened.snapshot.state.records.map((one) => one.id)).toEqual(['g-1']);
  expect(actions(bo, 'x-ahpd-things://').map((one) => one.action).filter((one) => one['id'] === 'g-1').at(-1))
    .toMatchObject({ type: 'x-ahpd-things/changed', record: { done: true } });
});

it('keeps a row a quicker read answered when an older read answers after it', async () => {
  // #42497 review, probe P6: overlapping reads used to replace what was sent for
  // a URI, so a read that answered late with fewer rows dropped a row the
  // quicker read had put there, and that row’s removal was then never told.
  const things = new Map<string, ListRow>([['g-1', { id: 'g-1', record: { title: 'Buy milk', done: false } }]]);
  const { contribution, handle, began, open } = listGatePlugin(things);
  const { host } = served([contribution]);
  const ana = peer();
  const bo = peer();
  const a = host.accept(ana);
  const b = host.accept(bo);
  await a.handle(hello(['0.9.0'], { clientId: 'ana' }));
  await b.handle(hello(['0.9.0'], { clientId: 'bo' }));

  // ana's read takes g-1 alone and waits; g-2 arrives before bo's read begins.
  const slow = a.handle({ method: 'subscribe', params: { channel: 'x-ahpd-things://' } });
  await began(0);
  things.set('g-2', { id: 'g-2', record: { title: 'Buy eggs', done: false } });
  const quick = b.handle({ method: 'subscribe', params: { channel: 'x-ahpd-things://' } });
  await began(1);
  open(1);
  const opened = await quick as { snapshot: { state: { records: { id: string }[] } } };
  await settle();
  expect(opened.snapshot.state.records.map((one) => one.id)).toEqual(['g-1', 'g-2']);

  // The older read answers last, with g-1 alone: g-2 stays counted as sent.
  open(0);
  await slow;
  await settle();
  things.delete('g-2');
  handle.changed(undefined, 'g-2');
  await settle();
  expect(actions(bo, 'x-ahpd-things://').map((one) => one.action).filter((one) => one['id'] === 'g-2').at(-1))
    .toMatchObject({ type: 'x-ahpd-things/removed', id: 'g-2' });
});
