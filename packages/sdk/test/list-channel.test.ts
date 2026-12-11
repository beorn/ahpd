import { loggerOf } from '../src/log.js';
import { expect, it } from 'vitest';
import { invokeOperation, pluginOperationChannels } from '../src/kinds/operations.js';
import { foldHostOptions, pluginHost } from '../src/plugins/plugins.js';
import { LIST_REFUSAL, listRefusal, refusalOf } from '../src/lists/refusal.js';
import { RpcError } from '../src/rpc.js';
import { sdkVersion } from '../src/version.js';
import type { ListKindHandle, ListRow } from '../src/types/lists.js';
import type { LoaderContext, ServedChannel } from '../src/types/plugin.js';
import type { Principal } from '../src/types/users.js';

/*
 * A list served by the fold: `todos` declares `x-ahpd-todos` and a todo kind
 * that keeps its rows in memory, and `issues` adds an issue kind with no
 * `done` field. The channel is driven as the host drives it: its snapshot is
 * read, `publish` and `subscribers` are set on the served entry, and
 * `x-ahpd/invokeOperation` runs its operations.
 */

const root = '/nonexistent-list-channel';
const context = (): LoaderContext => ({ path: root, paths: [root], version: sdkVersion(), hostName: 'test', configDir: root, log: loggerOf(() => {}), say: () => {} });

const holding = (grants: string[]): Principal => ({ id: 'ana', roles: [], can: (grant: string) => grants.includes(grant) });

const TODO_SCHEMA = {
  type: 'object',
  required: ['title'],
  properties: { title: { type: 'string' }, done: { type: 'boolean' } },
};

/** The two plugins, the fold, the command, and what each subscriber was sent. */
function served(options: { issuesThrow?: boolean; issuesRefuse?: boolean } = {}) {
  const todos = new Map<string, ListRow>([
    ['t-milk', { id: 't-milk', owner: 'user:ana', record: { title: 'Buy milk', done: false } }],
    ['t-bob', { id: 't-bob', owner: 'user:ana', record: { title: 'Call Bob', done: true } }],
  ]);
  const invoked: string[] = [];
  let handle: ListKindHandle | undefined;
  let next = 0;
  const { host: todoPlugin, contribution: todoContribution } = pluginHost('todos', context());
  todoPlugin.registerList({
    name: 'todo',
    channel: 'x-ahpd-todos',
    title: 'Todos',
    filters: [{ field: 'done', type: 'boolean' }],
    search: ['title'],
    sorts: ['title'],
    defaultSort: 'title',
  });
  handle = todoPlugin.registerKind({
    channel: 'x-ahpd-todos',
    name: 'todo',
    title: 'Todo',
    schema: TODO_SCHEMA,
    operations: [
      { id: 'complete', label: 'Done', offered: (record) => record['done'] !== true },
      { id: 'reopen', label: 'Not done', offered: (record) => record['done'] === true },
    ],
    rows: {
      list: (query) => [...todos.values()].filter((row) => (query.filters['done'] ?? []).every((value) => String(row.record['done']) === value)),
      read: (id) => todos.get(id),
    },
    invoke: (operation, row, input) => {
      invoked.push(operation);
      if (operation === 'create') {
        next += 1;
        const id = `t-${String(next)}`;
        todos.set(id, { id, record: { done: false, ...input } });
        handle!.changed(undefined, id);
        return id;
      }
      if (operation === 'remove') todos.delete(row!.id);
      if (operation === 'complete') todos.set(row!.id, { ...row!, record: { ...row!.record, done: true } });
      handle!.changed(undefined, row!.id);
      return undefined;
    },
  });
  const { host: issuePlugin, contribution: issueContribution } = pluginHost('issues', context());
  issuePlugin.registerKind({
    channel: 'x-ahpd-todos',
    name: 'issue',
    title: 'Issue',
    schema: { type: 'object', properties: { title: { type: 'string' }, priority: { type: 'string', enum: ['low', 'high'] } } },
    rows: {
      list: () => {
        if (options.issuesThrow === true) throw new Error('the tracker is down');
        if (options.issuesRefuse === true) throw listRefusal('TOO_MANY_ROWS', '3 issues match; this list answers at most 2. Narrow it by priority.', { count: 3, cap: 2 });
        return [{ id: 'i-1', record: { title: 'A broken build', priority: 'high' } }];
      },
      read: (id) => (id === 'i-1' ? { id: 'i-1', record: { title: 'A broken build', priority: 'high' } } : undefined),
    },
    invoke: () => undefined,
  });
  const folded = foldHostOptions({ path: root, agents: [] }, [todoContribution, issueContribution]);
  expect(folded.problems).toEqual([]);
  const channel = folded.options.channels!['x-ahpd-todos'] as ServedChannel;
  const sent: { uri: string; action: Record<string, unknown> }[] = [];
  const watching = new Set<string>();
  channel.publish = (uri, action) => { sent.push({ uri, action }); };
  channel.subscribers = (uri) => (watching.has(uri) ? [{ client: 'c1', reader: undefined }] : []);
  const subscribe = async (uri: string): Promise<Record<string, unknown>> => {
    const state = await channel.channel.snapshot(uri, undefined, 'c1') as Record<string, unknown>;
    watching.add(uri);
    return state;
  };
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
  /** Let the reads a changed starts settle. */
  const settle = async (): Promise<void> => { for (let n = 0; n < 5; n += 1) await Promise.resolve(); };
  return { folded, channel, subscribe, invoke, invoked, sent, settle, todos };
}

it('answers a snapshot with the rows of both kinds, in the default sort, each with its kind and operations', async () => {
  const { subscribe } = served();
  const state = await subscribe('x-ahpd-todos://');
  expect(state['records']).toEqual([
    { id: 'i-1', kind: 'issue', record: { title: 'A broken build', priority: 'high' }, operations: ['issue/update', 'issue/remove'] },
    { id: 't-milk', kind: 'todo', owner: 'user:ana', record: { title: 'Buy milk', done: false }, operations: ['todo/update', 'todo/remove', 'todo/complete'] },
    { id: 't-bob', kind: 'todo', owner: 'user:ana', record: { title: 'Call Bob', done: true }, operations: ['todo/update', 'todo/remove', 'todo/reopen'] },
  ]);
  expect(state['operations']).toEqual([{ id: 'todo/create', status: 'idle' }, { id: 'issue/create', status: 'idle' }]);
});

it('leaves out the rows of a kind with no done field while done is set, and refuses a filter the list does not declare', async () => {
  const { subscribe } = served();
  const state = await subscribe('x-ahpd-todos://?done=true');
  expect((state['records'] as { id: string }[]).map((one) => one.id)).toEqual(['t-bob']);
  await expect(subscribe('x-ahpd-todos://?colour=red')).rejects.toThrow(/no filter colour/);
  await expect(subscribe('x-ahpd-todos://?sort=priority')).rejects.toThrow(/sorts by title, not priority/);
});

it('answers the other kind\'s rows when one kind throws', async () => {
  const { subscribe, folded } = served({ issuesThrow: true });
  const state = await subscribe('x-ahpd-todos://');
  expect((state['records'] as { id: string }[]).map((one) => one.id)).toEqual(['t-milk', 't-bob']);
  expect(folded.problems).toEqual([]);
});

// hh #42497 step 1: a kind that refuses a query (too many rows, a filter it cannot answer) is heard by the reader as
// that refusal, never as an empty or partial list; a kind that merely fails is still a warning beside the others' rows.
it('refuses the subscribe, by the kind\'s own code and words, when one kind refuses the query', async () => {
  const { subscribe, folded } = served({ issuesRefuse: true });
  const refused = await subscribe('x-ahpd-todos://').then(() => undefined, (error: unknown) => error);
  expect(refused).toBeInstanceOf(RpcError);
  expect((refused as RpcError).message).toBe('3 issues match; this list answers at most 2. Narrow it by priority.');
  expect((refused as RpcError).data).toEqual({ refused: 'TOO_MANY_ROWS', kind: 'issue', facts: { count: 3, cap: 2 } });
  expect(folded.problems).toEqual([]);
});

it('knows a refusal made by another copy of the sdk, by its registered symbol, and nothing else as one', () => {
  const foreign = Object.assign(new Error('too many'), { [Symbol.for('ahpd.list-refusal')]: { code: 'TOO_MANY_ROWS' } });
  expect(refusalOf(foreign)).toEqual({ code: 'TOO_MANY_ROWS' });
  expect(LIST_REFUSAL).toBe(Symbol.for('ahpd.list-refusal'));
  expect(refusalOf(Object.assign(new Error('no file'), { code: 'ENOENT' }))).toBeUndefined();
  expect(refusalOf('TOO_MANY_ROWS')).toBeUndefined();
  expect(() => listRefusal('too many', 'x')).toThrow(/a refusal code is UPPER_SNAKE/u);
});

it('creates, completes and removes a todo through invoke, and tells each watched URI what it means there', async () => {
  const { subscribe, invoke, invoked, sent, settle } = served();
  await subscribe('x-ahpd-todos://');
  await subscribe('x-ahpd-todos://?done=false');

  const made = await invoke('todo/create', { input: { title: 'Water plants' } }) as Record<string, unknown>;
  expect(made).toMatchObject({ id: 't-1', kind: 'todo', record: { title: 'Water plants', done: false } });
  await settle();
  const added = sent.filter((one) => one.action['type'] === 'x-ahpd-todos/added').map((one) => one.uri);
  expect(added).toEqual(['x-ahpd-todos://', 'x-ahpd-todos://?done=false']);

  sent.length = 0;
  await invoke('todo/complete', { target: { id: 't-1' } });
  await settle();
  const last = (uri: string) => sent.filter((one) => one.uri === uri && one.action['id'] === 't-1').at(-1)?.action;
  expect(last('x-ahpd-todos://')).toMatchObject({ type: 'x-ahpd-todos/changed', record: { done: true }, operations: ['todo/update', 'todo/remove', 'todo/reopen'] });
  expect(last('x-ahpd-todos://?done=false')).toEqual({ type: 'x-ahpd-todos/removed', id: 't-1' });

  sent.length = 0;
  await invoke('todo/remove', { target: { id: 't-1' } });
  await settle();
  expect(last('x-ahpd-todos://')).toEqual({ type: 'x-ahpd-todos/removed', id: 't-1' });
  expect(invoked).toEqual(['create', 'complete', 'remove']);
});

it('refuses a create whose input breaks the schema, and calls no invoke', async () => {
  const { invoke, invoked } = served();
  await expect(invoke('todo/create', { input: {} })).rejects.toThrow('input needs title');
  expect(invoked).toEqual([]);
});

it('refuses an operation a row does not offer now', async () => {
  const { invoke } = served();
  await expect(invoke('todo/complete', { target: { id: 't-bob' } })).rejects.toThrow(/not offered on t-bob/);
});

it('reads one row at todo://<id>, from the kind that holds it', async () => {
  const { folded } = served();
  const provider = folded.options.resourceProviders!['todo']!;
  const read = await provider.read('todo://i-1');
  expect(JSON.parse(String(read.data))).toMatchObject({ id: 'i-1', kind: 'issue' });
  await expect(provider.read('todo://nothing')).rejects.toThrow();
});

it('asks todo:get of a subscriber, and lists the list\'s grants', () => {
  const { folded, channel } = served();
  expect(channel.channel.grant).toBe('todo:get');
  expect(folded.options.grants?.['todo']?.operations).toEqual(['get', 'put', 'delete']);
});

/*
 * hh #42498: a list whose rows sit in several places at once. `nodes` holds
 * each place a note is listed in, and the list filters it with `any`. The
 * kind answers every row whatever the query asks, so the snapshot is cut by
 * the same matcher a change is sent by.
 */
function placed() {
  const notes = new Map<string, ListRow>([
    ['n-1', { id: 'n-1', record: { title: 'In both', nodes: ['plan', 'roadmap'], state: 'open' } }],
    ['n-2', { id: 'n-2', record: { title: 'Plan only', nodes: ['plan'], state: 'done' } }],
    ['n-3', { id: 'n-3', record: { title: 'Nowhere', nodes: [], state: 'open' } }],
  ]);
  let handle: ListKindHandle | undefined;
  const { host, contribution } = pluginHost('notes', context());
  host.registerList({
    name: 'note',
    channel: 'x-ahpd-notes',
    title: 'Notes',
    filters: [{ field: 'nodes', type: 'any' }, { field: 'state', type: 'enum' }],
    sorts: ['title'],
    defaultSort: 'title',
  });
  handle = host.registerKind({
    channel: 'x-ahpd-notes',
    name: 'note',
    title: 'Note',
    schema: { type: 'object', properties: { title: { type: 'string' }, nodes: { type: 'array', items: { type: 'string' } }, state: { type: 'string', enum: ['open', 'done'] } } },
    rows: { list: () => [...notes.values()], read: (id) => notes.get(id) },
    invoke: () => undefined,
  });
  const folded = foldHostOptions({ path: root, agents: [] }, [contribution]);
  expect(folded.problems).toEqual([]);
  const channel = folded.options.channels!['x-ahpd-notes'] as ServedChannel;
  const sent: { uri: string; action: Record<string, unknown> }[] = [];
  const watching = new Set<string>();
  channel.publish = (uri, action) => { sent.push({ uri, action }); };
  channel.subscribers = (uri) => (watching.has(uri) ? [{ client: 'c1', reader: undefined }] : []);
  const ids = async (uri: string): Promise<string[]> => {
    const state = await channel.channel.snapshot(uri, undefined, 'c1') as { records: { id: string }[] };
    watching.add(uri);
    return state.records.map((one) => one.id);
  };
  const move = (id: string, nodes: string[]): void => {
    const row = notes.get(id)!;
    notes.set(id, { ...row, record: { ...row.record, nodes } });
    handle!.changed(undefined, id);
  };
  const settle = async (): Promise<void> => { for (let n = 0; n < 5; n += 1) await Promise.resolve(); };
  return { ids, move, sent, settle };
}

it('an any filter answers a row listed in two places in each place\'s query, and the snapshot keeps only what matches', async () => {
  const { ids } = placed();
  expect(await ids('x-ahpd-notes://?nodes=plan')).toEqual(['n-1', 'n-2']);
  expect(await ids('x-ahpd-notes://?nodes=roadmap')).toEqual(['n-1']);
  expect(await ids('x-ahpd-notes://?nodes=plan,roadmap')).toEqual(['n-1', 'n-2']);
  expect(await ids('x-ahpd-notes://?nodes=elsewhere')).toEqual([]);
  expect(await ids('x-ahpd-notes://')).toEqual(['n-1', 'n-3', 'n-2']);
});

it('taking a row out of one place sends removed to that place\'s query only, and putting it in sends added', async () => {
  const { ids, move, sent, settle } = placed();
  await ids('x-ahpd-notes://?nodes=plan');
  await ids('x-ahpd-notes://?nodes=roadmap');

  move('n-1', ['roadmap']);
  await settle();
  expect(sent.filter((one) => one.action['id'] === 'n-1').map((one) => [one.uri, one.action['type']])).toEqual([
    ['x-ahpd-notes://?nodes=plan', 'x-ahpd-notes/removed'],
    ['x-ahpd-notes://?nodes=roadmap', 'x-ahpd-notes/changed'],
  ]);

  sent.length = 0;
  move('n-3', ['plan']);
  await settle();
  expect(sent.filter((one) => one.action['id'] === 'n-3').map((one) => [one.uri, one.action['type']])).toEqual([
    ['x-ahpd-notes://?nodes=plan', 'x-ahpd-notes/added'],
  ]);
});

it('a single-value filter matches as before, in the snapshot and in a change, beside an any filter', async () => {
  const { ids, move, sent, settle } = placed();
  expect(await ids('x-ahpd-notes://?state=open')).toEqual(['n-1', 'n-3']);
  expect(await ids('x-ahpd-notes://?state=done&nodes=plan')).toEqual(['n-2']);
  move('n-2', ['roadmap']);
  await settle();
  expect(sent.filter((one) => one.action['id'] === 'n-2').map((one) => [one.uri, one.action['type']])).toEqual([
    ['x-ahpd-notes://?state=done&nodes=plan', 'x-ahpd-notes/removed'],
  ]);
});

// hh #44322 (@cto fa59f9f1): scalar `value` filter shares `enum`'s matcher for string/number/integer fields,
// excludes kinds whose field is non-scalar, and caps values filters (value, enum, any) at 100 values with named refusal.
it('a value filter matches scalar string, number and integer fields in snapshot and live deltas, excluding non-scalar kinds', async () => {
  const rows = new Map<string, ListRow>([
    ['i-1', { id: 'i-1', record: { address: '@i/1', rank: 1, score: 1.5, title: 'One' } }],
    ['i-2', { id: 'i-2', record: { address: '@i/2', rank: 2, score: 2.5, title: 'Two' } }],
    ['i-3', { id: 'i-3', record: { address: '@i/3', rank: 3, score: 3.5, title: 'Three' } }],
  ]);
  let handle: ListKindHandle | undefined;
  const { host: p1, contribution: c1 } = pluginHost('issues', context());
  p1.registerList({
    name: 'issue',
    channel: 'x-ahpd-issues',
    title: 'Issues',
    filters: [
      { field: 'address', type: 'value' },
      { field: 'rank', type: 'value' },
      { field: 'score', type: 'value' },
    ],
    sorts: ['title'],
    defaultSort: 'title',
  });
  handle = p1.registerKind({
    channel: 'x-ahpd-issues',
    name: 'issue',
    title: 'Issue',
    schema: {
      type: 'object',
      properties: {
        address: { type: 'string' },
        rank: { type: 'integer' },
        score: { type: 'number' },
        title: { type: 'string' },
      },
    },
    rows: { list: () => [...rows.values()], read: (id) => rows.get(id) },
    invoke: () => undefined,
  });
  // A second kind whose `address` field is a non-scalar array must not take part in `?address=...`.
  const { host: p2, contribution: c2 } = pluginHost('other', context());
  p2.registerKind({
    channel: 'x-ahpd-issues',
    name: 'other',
    title: 'Other',
    schema: {
      type: 'object',
      properties: {
        address: { type: 'array', items: { type: 'string' } },
        title: { type: 'string' },
      },
    },
    rows: { list: () => [{ id: 'o-1', record: { address: ['@i/1'], title: 'Non-scalar' } }], read: () => undefined },
    invoke: () => undefined,
  });

  const folded = foldHostOptions({ path: root, agents: [] }, [c1, c2]);
  expect(folded.problems).toEqual([]);
  const channel = folded.options.channels!['x-ahpd-issues'] as ServedChannel;
  const sent: { uri: string; action: Record<string, unknown> }[] = [];
  const watching = new Set<string>();
  channel.publish = (uri, action) => { sent.push({ uri, action }); };
  channel.subscribers = (uri) => (watching.has(uri) ? [{ client: 'c1', reader: undefined }] : []);
  const ids = async (uri: string): Promise<string[]> => {
    const state = await channel.channel.snapshot(uri, undefined, 'c1') as { records: { id: string }[] };
    watching.add(uri);
    return state.records.map((one) => one.id);
  };

  expect(await ids('x-ahpd-issues://?address=@i/1,@i/3')).toEqual(['i-1', 'i-3']);
  expect(await ids('x-ahpd-issues://?rank=2')).toEqual(['i-2']);
  expect(await ids('x-ahpd-issues://?score=1.5,3.5')).toEqual(['i-1', 'i-3']);

  rows.set('i-2', { id: 'i-2', record: { address: '@i/1', rank: 2, score: 2.5, title: 'Two' } });
  handle!.changed(undefined, 'i-2');
  for (let n = 0; n < 5; n += 1) await Promise.resolve();
  expect(sent.filter((one) => one.action['id'] === 'i-2').map((one) => [one.uri, one.action['type']])).toEqual([
    ['x-ahpd-issues://?address=@i/1,@i/3', 'x-ahpd-issues/added'],
    ['x-ahpd-issues://?rank=2', 'x-ahpd-issues/changed'],
  ]);
});

it('caps values filters (value, enum, any) at 100 values with a named refusal', async () => {
  const { host, contribution } = pluginHost('capped', context());
  host.registerList({
    name: 'capped',
    channel: 'x-ahpd-capped',
    title: 'Capped',
    filters: [
      { field: 'address', type: 'value' },
      { field: 'state', type: 'enum' },
      { field: 'tags', type: 'any' },
    ],
  });
  host.registerKind({
    channel: 'x-ahpd-capped',
    name: 'capped',
    title: 'Capped',
    schema: {
      type: 'object',
      properties: {
        address: { type: 'string' },
        state: { type: 'string', enum: ['open', 'done'] },
        tags: { type: 'array', items: { type: 'string' } },
      },
    },
    rows: { list: () => [], read: () => undefined },
    invoke: () => undefined,
  });
  const folded = foldHostOptions({ path: root, agents: [] }, [contribution]);
  const channel = folded.options.channels!['x-ahpd-capped'] as ServedChannel;
  const values = (n: number) => Array.from({ length: n }, (_, i) => `v${i}`).join(',');

  for (const field of ['address', 'state', 'tags']) {
    await expect(channel.channel.snapshot(`x-ahpd-capped://?${field}=${values(100)}`, undefined, 'c1')).resolves.toBeDefined();
    await expect(channel.channel.snapshot(`x-ahpd-capped://?${field}=${values(101)}`, undefined, 'c1'))
      .rejects.toThrow(new RegExp(`filter ${field} takes at most 100 values, got 101`));
  }
});
