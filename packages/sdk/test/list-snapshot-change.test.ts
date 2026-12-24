import { loggerOf } from '../src/log.js';
import { expect, it } from 'vitest';
import { foldHostOptions, pluginHost } from '../src/plugins/plugins.js';
import { sdkVersion } from '../src/version.js';
import type { ListKindHandle, ListRow } from '../src/types/lists.js';
import type { LoaderContext, ServedChannel } from '../src/types/plugin.js';
import type { Principal } from '../src/types/users.js';

/*
 * #42497 step 7: a change made while a snapshot is being read reaches the new subscriber.
 *
 * A subscriber is not on the watch list until its snapshot is answered, and the list recorded the URI only after
 * the rows were read, so a row that moved in between was published to nobody and was in no snapshot: the reader saw
 * the list as it stood before the change until the row moved again. The list now reads for the URI from the first
 * byte of the snapshot and publishes what moved, which the host replays after the snapshot it asked for.
 *
 * The stand-in takes its rows before it waits, as a query does: a change made after the rows were taken is in no
 * snapshot, so the only way it reaches the reader is the action published while the read ran.
 */

const root = '/nonexistent-snapshot-change';
const URI = 'x-ahpd-todos://';
const context = (): LoaderContext => ({ path: root, paths: [root], version: sdkVersion(), hostName: 'test', configDir: root, log: loggerOf(() => {}), say: () => {} });

/** One list whose read takes its rows, then waits on the test, so a change can be made between the two. */
function served(options: { instances?: boolean } = {}) {
  /** Where the one row a list starts with lives: the instance the test's list has, or no instance at all. */
  const home = options.instances === true ? 'prod' : '';
  const rows = new Map<string, Map<string, ListRow>>([[home, new Map([['t-1', { id: 't-1', record: { title: 'Buy milk' } }]])]]);
  /** The rows of one instance, made as the test asks for one. */
  const of = (instance: string): Map<string, ListRow> => {
    const held = rows.get(instance) ?? new Map<string, ListRow>();
    rows.set(instance, held);
    return held;
  };
  let handle: ListKindHandle | undefined;
  /** One per read: held until the test lets that read answer. */
  const gates: (() => void)[] = [];
  /** One per single-row read, held on its own: a change made while a row is read again must not hold the rows. */
  const rowGates: (() => void)[] = [];
  let hold = true;
  let holdRow = false;
  const { host, contribution } = pluginHost('todos', context());
  host.registerList({ name: 'todo', channel: 'x-ahpd-todos', title: 'Todos', sorts: ['title'], defaultSort: 'title', ...(options.instances === true ? { instances: true } : {}) });
  handle = host.registerKind({
    channel: 'x-ahpd-todos',
    name: 'todo',
    title: 'Todo',
    schema: { type: 'object', properties: { title: { type: 'string' } } },
    rows: {
      list: async (_query, instance, reader) => {
        // The rows are read first: what changed after this line is in no snapshot this read answers. A row marked
        // `secret` is one only reader `a` may see, so a second reader of the same URI answers fewer rows.
        const taken = [...of(instance ?? '').values()].filter((one) => one.record['secret'] !== true || reader?.id === 'a');
        if (hold) await new Promise<void>((resolve) => { gates.push(resolve); });
        return taken;
      },
      read: async (id, instance) => {
        if (holdRow) await new Promise<void>((resolve) => { rowGates.push(resolve); });
        return of(instance ?? '').get(id);
      },
    },
    invoke: () => undefined,
  });
  if (options.instances === true) handle.addInstance({ id: 'prod', title: 'Desk', owner: 'host' });
  const folded = foldHostOptions({ path: root, agents: [] }, [contribution]);
  expect(folded.problems).toEqual([]);
  const channel = folded.options.channels!['x-ahpd-todos'] as ServedChannel;
  const sent: { uri: string; action: Record<string, unknown> }[] = [];
  let watching: { client: string; reader: Principal | undefined }[] = [];
  channel.publish = (uri, action) => { sent.push({ uri, action }); };
  channel.subscribers = (uri) => watching;
  const settle = async (): Promise<void> => { for (let n = 0; n < 40; n += 1) await Promise.resolve(); };
  const snapshot = (uri = 'x-ahpd-todos://', reader: Principal | undefined = undefined, client = 'c1') =>
    channel.channel.snapshot(uri, reader, client) as Promise<{ records: { id: string; instance?: string }[] }>;
  const say = (id: string, instance = home) => handle!.changed(options.instances === true && instance !== '' ? instance : undefined, id);
  return {
    channel,
    sent,
    settle,
    handle: handle!,
    snapshot,
    /** A row the test makes, without saying it, so it is there before an instance that holds it comes. */
    put: (id: string, title: string, instance = home, extra: Record<string, unknown> = {}) => { of(instance).set(id, { id, record: { title, ...extra } }); },
    /** The reader is on the list now, as the host adds it once the snapshot is answered. */
    subscribe: (...seats: { client: string; reader: Principal | undefined }[]) => {
      watching = seats.length > 0 ? seats : [{ client: 'c1', reader: undefined }];
    },
    /** A row that is made, and said, while the snapshot is being read. */
    add: (id: string, title: string, instance = home) => { of(instance).set(id, { id, record: { title } }); say(id, instance); },
    /** A row that changes, and is said, while the snapshot is being read. */
    change: (id: string, title: string, instance = home) => { of(instance).set(id, { id, record: { title } }); say(id, instance); },
    /** A row that is gone, and is said gone, while the snapshot is being read. */
    remove: (id: string, instance = home) => { of(instance).delete(id); say(id, instance); },
    /** A row an instance loses while it is away, said by nobody: it went with the instance. */
    drop: (id: string, instance = home) => { of(instance).delete(id); },
    /** Hold the reads asked for from now on, so a change can be made while one of them waits. */
    holdReads: () => { hold = true; },
    /** Let the read that is waiting answer, oldest first. */
    answer: (which = 0) => { gates[which]!(); },
    letReadsPass: () => { hold = false; },
    /** Hold the single-row reads asked for from now on, so a change can be made while one of them waits. */
    holdRowReads: () => { holdRow = true; },
    /** Let every single-row read that waits answer, and the ones asked for from now on pass. */
    openRowReads: () => { holdRow = false; for (const gate of rowGates.splice(0)) gate(); },
  };
}

/** What a reader holds: the rows its snapshot answered, then each action taken by id, as the host replays them. */
const holds = (records: { id: string; instance?: string }[], sent: { action: Record<string, unknown> }[]): string[] => {
  const name = (instance: unknown, id: unknown): string => `${instance === undefined ? '' : `${String(instance)}/`}${String(id)}`;
  const have = new Set(records.map((one) => name(one.instance, one.id)));
  for (const one of sent) {
    const type = String(one.action['type']);
    if (type.endsWith('/instances')) continue;
    if (type.endsWith('/removed')) have.delete(name(one.action['instance'], one.action['id']));
    else have.add(name(one.action['instance'], one.action['id']));
  }
  return [...have];
};

/** The rows the actions name, such as `added t-2` or `removed prod/t-1`, in the order they went out. */
const told = (sent: { action: Record<string, unknown> }[]): string[] =>
  sent.map((one) => {
    const type = String(one.action['type']);
    const instance = one.action['instance'];
    return `${type.slice(type.indexOf('/') + 1)} ${instance === undefined ? '' : `${String(instance)}/`}${String(one.action['id'])}`;
  });

it('publishes a row added while the snapshot is being read, so the subscriber hears it after the snapshot', async () => {
  const t = served();
  const pending = t.snapshot();
  await t.settle();
  t.add('t-2', 'Water plants');
  await t.settle();
  t.answer();
  const state = await pending;
  await t.settle();
  // The snapshot answers the rows the read took, and the change is published for this URI, which the host replays
  // after the snapshot it asked for.
  expect(state.records.map((one) => one.id)).toEqual(['t-1']);
  expect(told(t.sent)).toEqual(['added t-2']);
  expect(t.sent[0]).toMatchObject({ uri: 'x-ahpd-todos://', action: { record: { title: 'Water plants' } } });
});

it('publishes a row changed while the snapshot is being read, not only one that appeared', async () => {
  const t = served();
  const pending = t.snapshot();
  await t.settle();
  t.change('t-1', 'Buy oat milk');
  await t.settle();
  t.answer();
  await pending;
  await t.settle();
  // The row was in the answer as it stood before the change, so the reader is told it changed rather than added.
  expect(told(t.sent)).toEqual(['changed t-1']);
  expect(t.sent[0]!.action).toMatchObject({ type: 'x-ahpd-todos/changed', record: { title: 'Buy oat milk' } });
});

it('publishes a row removed while the snapshot is being read, which the snapshot still carries', async () => {
  const t = served();
  const pending = t.snapshot();
  await t.settle();
  t.remove('t-1');
  await t.settle();
  t.answer();
  const state = await pending;
  await t.settle();
  // The read took the row before it went, so the snapshot answers it; the reader is told it is gone.
  expect(state.records.map((one) => one.id)).toEqual(['t-1']);
  expect(told(t.sent)).toEqual(['removed t-1']);
});

it('tells a subscriber about a row added while its snapshot was read, once it goes', async () => {
  const t = served();
  const pending = t.snapshot();
  await t.settle();
  t.add('t-2', 'Water plants');
  await t.settle();
  t.answer();
  await pending;
  await t.settle();
  t.subscribe();
  t.remove('t-2');
  await t.settle();
  // `t-2` was never in a snapshot: the keys the list holds after the read are the snapshot's rows and the one it
  // was told about, so its removal is said rather than dropped as one for a row nobody has.
  expect(told(t.sent)).toEqual(['added t-2', 'removed t-2']);
});

it('keeps a change made during the second of two reads of one URI, after the first has answered', async () => {
  const t = served();
  const first = t.snapshot();
  await t.settle();
  const second = t.snapshot();
  await t.settle();
  t.answer(0);
  await first;
  // One reader is done before it is on the list; the other is still reading when the row arrives.
  t.add('t-2', 'Water plants');
  await t.settle();
  t.answer(1);
  const state = await second;
  await t.settle();
  expect(state.records.map((one) => one.id)).toEqual(['t-1']);
  expect(told(t.sent)).toEqual(['added t-2']);
  t.subscribe();
  t.remove('t-2');
  await t.settle();
  expect(told(t.sent)).toEqual(['added t-2', 'removed t-2']);
});

it('answers without the rows of an instance that went while they were read', async () => {
  const t = served({ instances: true });
  const pending = t.snapshot();
  await t.settle();
  t.handle.removeInstance('prod');
  await t.settle();
  t.answer();
  const state = await pending;
  await t.settle();
  // A source that came or went is read again before the answer, so the answer is the list as it stands: the instance
  // is gone, and its row is in neither the snapshot nor a message the reader would then have to undo.
  expect(state.records).toEqual([]);
  expect(told(t.sent)).toEqual([]);
  expect(holds(state.records, t.sent)).toEqual([]);
});

it('answers with the rows of an instance that came while they were read, once', async () => {
  const t = served({ instances: true });
  const pending = t.snapshot();
  await t.settle();
  t.put('t-2', 'Water plants', 'qa');
  // The instance's own rows are the instance the change is about, not a read the test is holding.
  t.letReadsPass();
  t.handle.addInstance({ id: 'qa', title: 'Desk QA', owner: 'team:qa' });
  await t.settle();
  t.answer();
  const state = await pending;
  await t.settle();
  // The rows are read again, so the instance's row is in the answer itself: the reader holds it once, not twice.
  expect(state.records.map((one) => one.id)).toEqual(['t-1', 't-2']);
  expect(told(t.sent)).toEqual([]);
  expect(holds(state.records, t.sent)).toEqual(['prod/t-1', 'qa/t-2']);
});

it('answers with the rows an instance lists now when it went and came back while they were read', async () => {
  const t = served({ instances: true });
  const pending = t.snapshot();
  await t.settle();
  // The instance listings below read the list too, so they must not wait on this test's gate.
  t.letReadsPass();
  t.handle.removeInstance('prod');
  await t.settle();
  t.drop('t-1', 'prod');
  t.put('t-2', 'Water plants', 'prod');
  t.handle.addInstance({ id: 'prod', title: 'Desk', owner: 'host' });
  await t.settle();
  t.answer();
  const state = await pending;
  await t.settle();
  // It came back with another row, and the rows are read again before the answer: the reader is answered the row it
  // lists now and is told nothing about the row it lost, which that answer never carried.
  expect(state.records.map((one) => one.id)).toEqual(['t-2']);
  expect(told(t.sent)).toEqual([]);
  expect(holds(state.records, t.sent)).toEqual(['prod/t-2']);
});

it('says gone the row an open reader still held of an instance that went and came back without it', async () => {
  const t = served({ instances: true });
  t.letReadsPass();
  await t.snapshot();
  await t.settle();
  t.subscribe();
  t.holdReads();
  const pending = t.snapshot();
  await t.settle();
  t.letReadsPass();
  t.handle.removeInstance('prod');
  await t.settle();
  t.drop('t-1', 'prod');
  t.put('t-2', 'Water plants', 'prod');
  t.handle.addInstance({ id: 'prod', title: 'Desk', owner: 'host' });
  await t.settle();
  t.answer();
  const state = await pending;
  await t.settle();
  // An open reader is also sent the list of instances; the rows are what this reads. The instance was watched by the
  // time it went, so that reader is told both ways; the second snapshot is answered the rows the list holds now.
  const rows = (): string[] => told(t.sent).filter((one) => !one.startsWith('instances '));
  expect(state.records.map((one) => one.id)).toEqual(['t-2']);
  expect(holds(state.records, t.sent)).toEqual(['prod/t-2']);
  expect(rows()).toContain('removed prod/t-1');
  expect(rows()).toContain('added prod/t-2');
  // What the list holds is the row the instance lists now: a change to it is a change, and the row it lost is one
  // the reader no longer has, so it comes to the reader as a row it never had.
  const before = rows().length;
  t.change('t-2', 'Water plants more');
  t.change('t-1', 'Buy milk again');
  await t.settle();
  expect(rows().slice(before)).toEqual(['changed prod/t-2', 'added prod/t-1']);
});

it('takes a change made before the snapshot is asked for once, as the snapshot\'s own row', async () => {
  const t = served();
  t.letReadsPass();
  const state = await t.snapshot();
  await t.settle();
  expect(state.records.map((one) => one.id)).toEqual(['t-1']);
  expect(t.sent).toEqual([]);
});

it('keeps the rows another reader of one URI was sent when a second reader sees fewer', async () => {
  const t = served({ instances: true });
  // One row only reader `a` may see, as a row of another team's desk would be.
  t.put('x-1', 'Secret', 'prod', { secret: true });
  const a: Principal = { id: 'a', roles: [] };
  const b: Principal = { id: 'b', roles: [] };
  t.letReadsPass();
  const first = await t.snapshot(URI, a, 'c1');
  await t.settle();
  t.subscribe({ client: 'c1', reader: a });
  const second = await t.snapshot(URI, b, 'c2');
  await t.settle();
  t.subscribe({ client: 'c1', reader: a }, { client: 'c2', reader: b });
  t.remove('x-1', 'prod');
  await t.settle();
  expect(first.records.map((one) => `${one.instance}/${one.id}`)).toEqual(['prod/t-1', 'prod/x-1']);
  expect(second.records.map((one) => `${one.instance}/${one.id}`)).toEqual(['prod/t-1']);
  // The URI is read for both readers at once, and the rows a reader was sent stay its own: the second answer is not
  // all the URI holds, so the row only the first may see is still said gone when it goes.
  expect(told(t.sent)).toEqual(['removed prod/x-1']);
  expect(holds(first.records, t.sent)).toEqual(['prod/t-1']);
  expect(holds(second.records, t.sent)).toEqual(['prod/t-1']);
});

it('answers without the rows of a source that went while a row was being read again', async () => {
  const t = served({ instances: true });
  t.letReadsPass();
  t.handle.addInstance({ id: 'test', title: 'Test', owner: 'host' });
  t.put('s-1', 'Other', 'test');
  t.holdReads();
  const pending = t.snapshot();
  await t.settle();
  // A row moves while the rows are read, and is read again after them.
  t.change('t-1', 'Buy milk again');
  await t.settle();
  t.holdRowReads();
  t.letReadsPass();
  // One read per instance: both answer the rows they took before the source went.
  t.answer(0);
  t.answer(1);
  await t.settle();
  // While that row is read again, the other source goes: a row taken before it went is no longer the list.
  t.handle.removeInstance('test');
  await t.settle();
  t.openRowReads();
  const state = await pending;
  await t.settle();
  t.subscribe();
  // The rows are read again, so the answer is the list as it stands, and the row it never carried is not said gone.
  expect(state.records.map((one) => `${one.instance}/${one.id}`)).toEqual(['prod/t-1']);
  expect(told(t.sent)).toEqual([]);
  expect(holds(state.records, t.sent)).toEqual(['prod/t-1']);
});

it('keeps watching a URI when another row moves while one row is read again', async () => {
  const t = served({ instances: true });
  t.put('t-2', 'Water plants', 'prod');
  t.holdReads();
  const pending = t.snapshot();
  await t.settle();
  t.change('t-1', 'Buy milk again');
  await t.settle();
  t.holdRowReads();
  t.letReadsPass();
  t.answer(0);
  await t.settle();
  // While `t-1` is read again another row moves, and its own read waits behind that one.
  t.change('t-2', 'Water plants more');
  await t.settle();
  t.openRowReads();
  const state = await pending;
  await t.settle();
  t.subscribe();
  const before = told(t.sent).length;
  // Reading a row again while another moves is no reason to forget the URI: what moves after the answer is said,
  // both a row that comes and one that goes.
  t.add('n-1', 'New');
  await t.settle();
  t.remove('t-1', 'prod');
  await t.settle();
  expect(told(t.sent).slice(before)).toEqual(['added prod/n-1', 'removed prod/t-1']);
  expect(holds(state.records, t.sent)).toEqual(['prod/t-2', 'prod/n-1']);
});
