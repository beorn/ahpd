import { loggerOf } from '../src/log.js';
import { expect, it } from 'vitest';
import { invokeOperation, pluginOperationChannels } from '../src/kinds/operations.js';
import { foldHostOptions, pluginHost } from '../src/plugins/plugins.js';
import { sdkVersion } from '../src/version.js';
import type { ListRow } from '../src/types/lists.js';
import type { LoaderContext, ServedChannel } from '../src/types/plugin.js';
import type { Principal } from '../src/types/users.js';

/*
 * #42497 step 6: a kind may declare itself read-only, so a list can serve rows a reader reads and cannot change.
 * Before this step the host listed `create`, `update` and `remove` for every kind, on the kind and on each row,
 * and the one command would try to run them, so a read-only source had to answer a change it has no way to make.
 */

const root = '/nonexistent-readonly-list';
const context = (): LoaderContext => ({ path: root, paths: [root], version: sdkVersion(), hostName: 'test', configDir: root, log: loggerOf(() => {}), say: () => {} });

const holding = (grants: string[]): Principal => ({ id: 'ana', roles: [], can: (grant: string) => grants.includes(grant) });

const ROW_SCHEMA = { type: 'object', required: ['title'], properties: { title: { type: 'string' } } };

/** One list, two kinds: a todo a reader changes, and a reading a reader only reads. */
function served() {
  const todos = new Map<string, ListRow>([['t-1', { id: 't-1', record: { title: 'Buy milk' } }]]);
  const invoked: string[] = [];
  const { host, contribution } = pluginHost('todos', context());
  host.registerList({ name: 'todo', channel: 'x-ahpd-todos', title: 'Todos', sorts: ['title'], defaultSort: 'title' });
  host.registerKind({
    channel: 'x-ahpd-todos',
    name: 'todo',
    title: 'Todo',
    schema: ROW_SCHEMA,
    rows: { list: () => [...todos.values()], read: (id) => todos.get(id) },
    invoke: (operation) => { invoked.push(operation); return undefined; },
  });
  let handle: { changed: (instance: string | undefined, id: string) => void } | undefined;
  handle = host.registerKind({
    channel: 'x-ahpd-todos',
    name: 'reading',
    title: 'Reading',
    description: 'A measurement nobody changes here',
    schema: ROW_SCHEMA,
    readOnly: true,
    operations: [{ id: 'refresh', label: 'Refresh' }],
    rows: {
      list: () => [{ id: 'r-1', record: { title: 'Hall temperature' } }],
      read: (id) => (id === 'r-1' ? { id: 'r-1', record: { title: 'Hall temperature' } } : undefined),
    },
    invoke: (operation) => { invoked.push(operation); return undefined; },
  });
  void handle;
  const folded = foldHostOptions({ path: root, agents: [] }, [contribution]);
  expect(folded.problems).toEqual([]);
  const channel = folded.options.channels!['x-ahpd-todos'] as ServedChannel;
  channel.publish = () => {};
  channel.subscribers = () => [];
  const method = invokeOperation({
    channels: () => pluginOperationChannels(folded.options.channels),
    check: (value, schema) => {
      for (const field of (schema['required'] ?? []) as string[]) {
        if (typeof value !== 'object' || value === null || !(field in value)) throw new Error(`input needs ${field}`);
      }
    },
  });
  const invoke = (operationId: string, extra: Record<string, unknown> = {}) =>
    method.handle({ channel: 'x-ahpd-todos://', operationId, ...extra }, holding(['todo:put', 'todo:delete']), 'c1');
  return { folded, channel, invoke, invoked };
}

it('lists a read-only kind with none of create, update and remove, and its own operation beside them', async () => {
  const { channel } = served();
  const state = await channel.channel.snapshot('x-ahpd-todos://', undefined, 'c1') as Record<string, unknown>;
  const records = state['records'] as { id: string; operations: string[] }[];
  const reading = records.find((one) => one.id === 'r-1');
  expect(reading?.operations).toEqual(['reading/refresh']);
  const todo = records.find((one) => one.id === 't-1');
  expect(todo?.operations).toEqual(['todo/update', 'todo/remove']);
  // The list-scope operations are the writable kind's create and the read-only kind's own verb: no `reading/create`.
  const listed = (state['operations'] as { id: string }[]).map((one) => one.id);
  expect(listed).toEqual(['todo/create']);
});

it('offers a read-only kind no create, update or remove in its kinds entry, and keeps the kind\'s own verb', () => {
  const { channel } = served();
  const kinds = channel.channel.kinds!(undefined) as Record<string, { operations: { id: string }[] }>;
  expect(kinds['reading']!.operations.map((one) => one.id)).toEqual(['reading/refresh']);
  expect(kinds['todo']!.operations.map((one) => one.id)).toEqual(['todo/create', 'todo/update', 'todo/remove']);
});

it('refuses to run create on a read-only kind, before the kind is asked to', async () => {
  const { invoke, invoked } = served();
  await expect(invoke('reading/create', { input: { title: 'Hall humidity' } })).rejects.toThrow(/No operation called reading\/create/);
  expect(invoked).toEqual([]);
});

it('still runs an operation a read-only kind declares itself', async () => {
  const { invoke, invoked } = served();
  await expect(invoke('reading/refresh', { target: { id: 'r-1' } })).resolves.toBeDefined();
  expect(invoked).toEqual(['refresh']);
});

/** A host with nothing on it but the one kind each test asks to register. */
const emptyHost = () => pluginHost('todos', context()).host;

it('refuses a readOnly that is not `true`, rather than read it as one or the other', () => {
  const host = emptyHost();
  const kind = {
    channel: 'x-ahpd-todos', name: 'reading', title: 'Reading', schema: ROW_SCHEMA,
    rows: { list: () => [], read: () => undefined }, invoke: () => undefined,
  };
  expect(() => host.registerKind({ ...kind, readOnly: true })).not.toThrow();
  expect(() => host.registerKind({ ...kind, name: 'half', readOnly: false } as never)).toThrow(/readOnly/);
});

it('refuses a read-only kind that declares one of the three it would not list', () => {
  const host = emptyHost();
  // The ids every kind's channel serves are refused for any kind, read-only or not: a kind cannot be given a
  // create, update or remove to half-list, so `readOnly` never stands beside one.
  for (const id of ['create', 'update', 'remove']) {
    expect(() => host.registerKind({
      channel: 'x-ahpd-todos', name: `reading-${id}`, title: 'Reading', schema: ROW_SCHEMA, readOnly: true,
      operations: [{ id }], rows: { list: () => [], read: () => undefined }, invoke: () => undefined,
    } as never)).toThrow(new RegExp(`operation ${id}`));
  }
});
