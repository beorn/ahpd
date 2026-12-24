import { loggerOf } from '../src/log.js';
import { expect, it } from 'vitest';
import { invokeOperation, pluginOperationChannels } from '../src/kinds/operations.js';
import { foldHostOptions, pluginHost } from '../src/plugins/plugins.js';
import { LIST_REFUSAL, listRefusal, refusalOf } from '../src/lists/refusal.js';
import { RpcError } from '../src/rpc.js';
import { sdkVersion } from '../src/version.js';
import type { ListKindHandle, ListQuery, ListRow } from '../src/types/lists.js';
import type { LoaderContext, ServedChannel } from '../src/types/plugin.js';
import type { Principal } from '../src/types/users.js';
import { call, directory, hello, host, root as hostRoot, watching as watchPeer, withRole } from './users-gate-helpers.js';
import type { Bag } from './users-gate-helpers.js';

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
  properties: { title: { type: 'string' }, done: { type: 'boolean' }, node: { type: 'string' } },
};

/** The two plugins, the fold, the command, and what each subscriber was sent. */
function served(options: { issuesThrow?: boolean; issuesRefuse?: boolean; page?: number; honorPage?: boolean; beforeAnswer?: () => Promise<void> } = {}) {
  const todos = new Map<string, ListRow>([
    ['t-milk', { id: 't-milk', owner: 'user:ana', record: { title: 'Buy milk', done: false, node: 'pm/plan' } }],
    ['t-bob', { id: 't-bob', owner: 'user:ana', record: { title: 'Call Bob', done: true, node: 'pm/other' } }],
  ]);
  const invoked: string[] = [];
  const pages: (ListQuery['page'])[] = [];
  let handle: ListKindHandle | undefined;
  let next = 0;
  const { host: todoPlugin, contribution: todoContribution } = pluginHost('todos', context());
  todoPlugin.registerList({
    name: 'todo',
    channel: 'x-ahpd-todos',
    title: 'Todos',
    filters: [{ field: 'done', type: 'boolean' }, { field: 'node', type: 'value' }],
    search: ['title'],
    sorts: ['title'],
    defaultSort: 'title',
    ...(options.page === undefined ? {} : { page: { size: options.page } }),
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
      list: (query) => {
        pages.push(query.page);
        let rows = [...todos.values()].filter((row) => (query.filters['done'] ?? []).every((value) => String(row.record['done']) === value));
        // A kind that keeps its rows elsewhere reads only its own page, as a source with a cursor does.
        if (options.honorPage === true && query.page !== undefined) {
          const sort = query.sort ?? 'title';
          const way = sort.startsWith('-') ? -1 : 1;
          const after = query.page.after;
          const byCodeUnit = (one: string, two: string): number => (one < two ? -1 : one > two ? 1 : 0);
          rows = rows
            .filter((row) => after === undefined
              || way * byCodeUnit(String(row.record[sort.replace(/^-/, '')]), String(after.value)) > 0
              || (String(row.record[sort.replace(/^-/, '')]) === String(after.value) && byCodeUnit(row.id, after.id) > 0))
            .slice(0, query.page.size);
        }
        return options.beforeAnswer?.().then(() => rows) ?? rows;
      },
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
  return { folded, channel, subscribe, invoke, invoked, sent, settle, todos, pages, change: (id: string) => handle!.changed(undefined, id) };
}

it('answers a snapshot with the rows of both kinds, in the default sort, each with its kind and operations', async () => {
  const { subscribe } = served();
  const state = await subscribe('x-ahpd-todos://');
  expect(state['records']).toEqual([
    { id: 'i-1', kind: 'issue', record: { title: 'A broken build', priority: 'high' }, operations: ['issue/update', 'issue/remove'] },
    { id: 't-milk', kind: 'todo', owner: 'user:ana', record: { title: 'Buy milk', done: false, node: 'pm/plan' }, operations: ['todo/update', 'todo/remove', 'todo/complete'] },
    { id: 't-bob', kind: 'todo', owner: 'user:ana', record: { title: 'Call Bob', done: true, node: 'pm/other' }, operations: ['todo/update', 'todo/remove', 'todo/reopen'] },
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

// hh #42497 step 2: a scalar value filter matches a field's whole value, so a list is read "under this node"; a kind that
// lacks the field takes no part in the query, as it does for every filter.
it('filters by a text field, equal to the value asked, and leaves out a kind with no such field', async () => {
  const { subscribe } = served();
  const ids = (state: Record<string, unknown>) => (state['records'] as { id: string }[]).map((one) => one.id);
  expect(ids(await subscribe('x-ahpd-todos://?node=pm%2Fplan'))).toEqual(['t-milk']);
  expect(ids(await subscribe('x-ahpd-todos://?node=pm'))).toEqual([]);
  expect(ids(await subscribe('x-ahpd-todos://?node=pm%2Fplan,pm%2Fother'))).toEqual(['t-milk', 't-bob']);
});

// hh #42497 step 3: a list that declares a page answers one page and an opaque cursor for the next; the page merges
// every kind in one order, keyed so no row repeats or goes missing across a page boundary.
it('answers one page of the merged list, then the rest after its opaque cursor', async () => {
  const { subscribe, pages } = served({ page: 2 });
  const ids = (state: Record<string, unknown>) => (state['records'] as { id: string }[]).map((one) => one.id);
  const first = await subscribe('x-ahpd-todos://');
  expect(ids(first)).toEqual(['i-1', 't-milk']);
  // Each kind is asked one row past the page, so the host can tell there is more; the todo kind's first page starts at
  // the beginning, and its second at the last todo it sent.
  expect(pages[0]).toEqual({ size: 3 });
  const cursor = first['nextCursor'];
  expect(typeof cursor).toBe('string');
  const second = await subscribe(`x-ahpd-todos://?cursor=${encodeURIComponent(String(cursor))}`);
  expect(ids(second)).toEqual(['t-bob']);
  expect(pages[1]).toMatchObject({ size: 3, after: { value: 'Buy milk', id: 't-milk' } });
  expect(second).not.toHaveProperty('nextCursor');
  const whole = await served({ page: 3 }).subscribe('x-ahpd-todos://');
  expect(whole).not.toHaveProperty('nextCursor');
});

it('honors a smaller requested page and refuses a cursor used with a different page size', async () => {
  const { subscribe } = served({ page: 2 });
  const first = await subscribe('x-ahpd-todos://?limit=1');
  expect(first['records']).toMatchObject([{ id: 'i-1' }]);
  const cursor = encodeURIComponent(String(first['nextCursor']));
  const next = await subscribe(`x-ahpd-todos://?limit=1&cursor=${cursor}`);
  expect(next['records']).toMatchObject([{ id: 't-milk' }]);
  await expect(subscribe(`x-ahpd-todos://?limit=2&cursor=${cursor}`)).rejects.toThrow(/not one a page/);
  await expect(subscribe('x-ahpd-todos://?limit=3')).rejects.toThrow(/limit.*1 to 2/);
});

it('keeps one order across pages when two rows carry the same sort value', async () => {
  const { subscribe, todos } = served({ page: 1 });
  todos.set('t-milk', { ...todos.get('t-milk')!, record: { ...todos.get('t-milk')!.record, title: 'A broken build' } });
  const ids = (state: Record<string, unknown>) => (state['records'] as { id: string }[]).map((one) => one.id);
  const seen: string[] = [];
  let uri = 'x-ahpd-todos://';
  for (let pages = 0; pages < 4; pages += 1) {
    const state = await subscribe(uri);
    seen.push(...ids(state));
    const cursor = state['nextCursor'];
    if (typeof cursor !== 'string') break;
    uri = `x-ahpd-todos://?cursor=${encodeURIComponent(cursor)}`;
  }
  expect(seen).toEqual(['i-1', 't-milk', 't-bob']);
});

it('asks each kind for its own page after where it stopped, so a source that pages reads no row twice', async () => {
  const { subscribe, pages } = served({ page: 1, honorPage: true });
  const ids = (state: Record<string, unknown>) => (state['records'] as { id: string }[]).map((one) => one.id);
  const seen: string[] = [];
  let uri = 'x-ahpd-todos://';
  for (let count = 0; count < 4; count += 1) {
    const state = await subscribe(uri);
    seen.push(...ids(state));
    const cursor = state['nextCursor'];
    if (typeof cursor !== 'string') break;
    uri = `x-ahpd-todos://?cursor=${encodeURIComponent(cursor)}`;
  }
  expect(seen).toEqual(['i-1', 't-milk', 't-bob']);
  expect(pages.map((one) => one?.after?.id)).toEqual([undefined, undefined, 't-milk']);
});

/**
 * One list whose only kind pages at its own store, ordered by (sort value, id) in
 * code units as a SQL source does. Its ids are read in a different order by locale,
 * so a merged page that ties by locale sends a row twice or loses it.
 */
function pagingServed(titles: Readonly<Record<string, string>>, defaultSort = 'title') {
  const rows = new Map<string, ListRow>(Object.entries(titles).map(([id, title]) => [id, { id, record: { title } }]));
  const asked: (ListQuery['page'])[] = [];
  const { host: plugin, contribution } = pluginHost('pager', context());
  plugin.registerList({
    name: 'item',
    channel: 'x-ahpd-items',
    title: 'Items',
    sorts: ['title'],
    defaultSort,
    page: { size: 1 },
  });
  plugin.registerKind({
    channel: 'x-ahpd-items',
    name: 'item',
    title: 'Item',
    schema: { type: 'object', properties: { title: { type: 'string' } } },
    rows: {
      list: (query) => {
        asked.push(query.page);
        const byCodeUnit = (one: string, two: string): number => (one < two ? -1 : one > two ? 1 : 0);
        const sort = String(query.sort ?? 'title').replace(/^-/, '');
        const way = String(query.sort ?? '').startsWith('-') ? -1 : 1;
        let out = [...rows.values()].sort((one, two) => way * byCodeUnit(String(one.record[sort]), String(two.record[sort]))
          || byCodeUnit(one.id, two.id));
        const after = query.page?.after;
        if (after !== undefined) {
          out = out.filter((one) => String(one.record[sort]) === String(after.value)
            ? byCodeUnit(one.id, after.id) > 0
            : way * byCodeUnit(String(one.record[sort]), String(after.value)) > 0);
        }
        return query.page === undefined ? out : out.slice(0, query.page.size);
      },
      read: (id) => rows.get(id),
    },
    invoke: () => undefined,
  });
  const folded = foldHostOptions({ path: root, agents: [] }, [contribution]);
  expect(folded.problems).toEqual([]);
  const channel = folded.options.channels!['x-ahpd-items'] as ServedChannel;
  channel.publish = () => {};
  channel.subscribers = () => [];
  const subscribe = async (uri: string): Promise<Record<string, unknown>> => await channel.channel.snapshot(uri, undefined, 'c1') as Record<string, unknown>;
  return { subscribe, asked };
}

it('reads a source that pages in code-unit id order across three pages, each row once and in order', async () => {
  const { subscribe, asked } = pagingServed({ B: 'same', a: 'same', z: 'same' });
  const ids = (state: Record<string, unknown>) => (state['records'] as { id: string }[]).map((one) => one.id);
  const seen: string[] = [];
  let uri = 'x-ahpd-items://';
  for (let count = 0; count < 5; count += 1) {
    const state = await subscribe(uri);
    seen.push(...ids(state));
    const cursor = state['nextCursor'];
    if (typeof cursor !== 'string') break;
    uri = `x-ahpd-items://?cursor=${encodeURIComponent(cursor)}`;
  }
  // Code units read "B" before "a", while locale reads "a" first: the merged tie order has to be the store's.
  expect(seen).toEqual(['B', 'a', 'z']);
  expect(seen).not.toEqual([...seen].sort((one, two) => one.localeCompare(two)));
  expect(asked.map((one) => one?.after?.id)).toEqual([undefined, 'B', 'a']);
});

it('uses the same default descending text order as a kind that pages at its source', async () => {
  const { subscribe } = pagingServed({ upper: 'B', lower: 'a', last: 'z' }, '-title');
  const seen: string[] = [];
  let uri = 'x-ahpd-items://';
  for (let count = 0; count < 4; count += 1) {
    const state = await subscribe(uri);
    seen.push(...(state['records'] as { id: string }[]).map((row) => row.id));
    const cursor = state['nextCursor'];
    if (typeof cursor !== 'string') break;
    uri = `x-ahpd-items://?cursor=${encodeURIComponent(cursor)}`;
  }
  expect(seen).toEqual(['last', 'lower', 'upper']);
});

it('breaks a sort tie across different kinds by the row key', async () => {
  const { subscribe, todos } = served({ page: 1 });
  todos.set('a-first', { id: 'a-first', record: { title: 'A broken build' } });
  const first = await subscribe('x-ahpd-todos://');
  expect(first['records']).toMatchObject([{ id: 'a-first' }]);
  const second = await subscribe(`x-ahpd-todos://?cursor=${encodeURIComponent(String(first['nextCursor']))}`);
  expect(second['records']).toMatchObject([{ id: 'i-1' }]);
});

it('refuses a cursor from another query or a word it did not mint, and takes no cursor on a list that does not page', async () => {
  const { subscribe } = served({ page: 2 });
  const first = await subscribe('x-ahpd-todos://');
  const cursor = encodeURIComponent(String(first['nextCursor']));
  await expect(subscribe(`x-ahpd-todos://?sort=-title&cursor=${cursor}`)).rejects.toThrow(/not one a page/);
  await expect(subscribe('x-ahpd-todos://?cursor=not-a-cursor')).rejects.toThrow(/not one a page/);
  const { subscribe: otherHost } = served({ page: 2 });
  await expect(otherHost(`x-ahpd-todos://?cursor=${cursor}`)).rejects.toThrow(/not one a page/);
  const { subscribe: unpaged } = served();
  await expect(unpaged('x-ahpd-todos://?cursor=anything')).rejects.toThrow(/answers every row/);
});

const projectedSearch = { mode: 'match' as const, text: 'Ana', filter: { state: ['open'] }, matchingOwners: ['owner,one', 'user:ana'], scope: 'member-a:projection-1' };
const projectedAddress = (search: ListQuery['projectedSearch'] = projectedSearch, cursor?: string, size = 2) =>
  `x-ahpd-issues://?${new URLSearchParams({ limit: String(size), projectedSearch: JSON.stringify(search), ...(cursor === undefined ? {} : { cursor }) })}`;

function projectedFixture(supported: boolean) {
  const { host: plugin, contribution } = pluginHost('issues', context());
  plugin.registerList({
    name: 'issue', channel: 'x-ahpd-issues', title: 'Issues', page: { size: 500 },
    sorts: ['title'], defaultSort: 'title', ...(supported ? { projectedSearch: true as const } : {}),
  });
  const asks: { query: ListQuery; reader: string | undefined }[] = [];
  const row = (id: string): ListRow => ({ id, record: { title: id } });
  const handle = plugin.registerKind({
    channel: 'x-ahpd-issues', name: 'issue', title: 'Issue', schema: TODO_SCHEMA, invoke: () => undefined,
    rows: {
      list: (query, _instance, reader) => {
        asks.push({ query, reader: reader?.id });
        if (query.projectedSearch === undefined) return [row('ordinary')];
        if (query.projectedSearch.mode === 'owners') return query.projectedSearch.scope === 'unowned-only'
          ? { rows: [{ id: 'unowned-generation-key', record: { owner: null, title: 'private unowned title' } }], total: 1 }
          : { rows: [{ id: 'opaque-owner-key', record: { owner: 'owner,one', title: 'private issue title' } }], total: 1 };
        if (query.page?.cursor !== undefined) {
          if (query.page.cursor !== 'opaque-source-cursor' || query.projectedSearch.scope !== projectedSearch.scope) {
            throw listRefusal('INVALID_CURSOR', 'The source generation or scope changed. Read again from the start.');
          }
          return { rows: [row('second-page')], total: 3 };
        }
        return { rows: [row('z-source-first'), row('a-source-second')], total: 3, nextCursor: 'opaque-source-cursor' };
      },
      read: (id) => row(id),
    },
  });
  const folded = foldHostOptions({ path: hostRoot, agents: [] }, [contribution]);
  expect(folded.problems).toEqual([]);
  return { asks, handle, made: host({ ...folded.options, users: directory({ reader: ['issue:get'], denied: [] }) }) };
}

it('passes projected search through the list grant and preserves source order, total and continuation', async () => {
  const { asks, handle, made } = projectedFixture(true);
  const denied = await withRole(made, 'denied');
  expect(await call(denied.client, 'subscribe', { channel: projectedAddress() })).toMatchObject({ code: -32009 });
  expect(asks).toEqual([]);

  const reader = await withRole(made, 'reader');
  const read = async (channel: string) => await call(reader.client, 'subscribe', { channel }) as Bag;
  expect(await read('x-ahpd-issues://?projectedSearch=')).toMatchObject({
    code: -32602, message: 'x-ahpd-issues:// takes projectedSearch in owners or match mode.',
  });
  expect(asks).toEqual([]);
  expect(await read(projectedAddress())).toMatchObject({ result: { snapshot: { state: {
    records: [{ id: 'z-source-first' }, { id: 'a-source-second' }], total: 3, nextCursor: 'opaque-source-cursor',
  } } } });
  expect(asks[0]).toEqual({ query: { filters: {}, projectedSearch, page: { size: 2 } }, reader: 'reader' });
  expect(await read(projectedAddress(projectedSearch, 'opaque-source-cursor', 1))).toMatchObject({ result: { snapshot: { state: {
    records: [{ id: 'second-page' }], total: 3,
  } } } });
  expect(asks[1]?.query.page).toEqual({ size: 1, cursor: 'opaque-source-cursor' });
  expect(await read(projectedAddress({ ...projectedSearch, scope: 'different' }, 'opaque-source-cursor'))).toMatchObject({
    message: 'The source generation or scope changed. Read again from the start.', data: { refused: 'INVALID_CURSOR' },
  });
  expect(await read('x-ahpd-issues://?projectedSearch=%7B%22scope%22%3A%22member-a%22%7D')).toMatchObject({
    message: expect.stringMatching(/takes projectedSearch in owners or match mode/),
  });
  expect(asks).toHaveLength(3);
  expect(await read('x-ahpd-issues://')).toMatchObject({ result: { snapshot: { state: { records: [{ id: 'ordinary' }] } } } });
  handle.changed(undefined, 'ordinary');
  // Wait for the normal URI to receive a real row update, then check the projected page did not receive one.
  const updates = () => reader.seen.seen.filter(({ method, params }) => method === 'action' && params.action?.id === 'ordinary');
  await expect.poll(() => updates().map(({ params }) => params.channel)).toContain('x-ahpd-issues://');
  expect(updates().every(({ params }) => params.channel === 'x-ahpd-issues://')).toBe(true);
});

it('returns only an opaque key and raw owner in owners mode, and keeps a blank match in match mode', async () => {
  const { asks, made } = projectedFixture(true);
  const reader = await withRole(made, 'reader');
  const owners = { mode: 'owners' as const, scope: projectedSearch.scope };
  const read = async (channel: string) => await call(reader.client, 'subscribe', { channel }) as Bag;
  const response = await read(projectedAddress(owners));
  expect(response.result?.snapshot.state.records).toEqual([{ id: 'opaque-owner-key', record: { owner: 'owner,one' } }]);
  expect(asks[0]?.query.projectedSearch).toEqual(owners);
  const blank = { mode: 'match' as const, text: '', filter: {}, matchingOwners: [], scope: projectedSearch.scope };
  expect((await read(projectedAddress(blank))).result?.snapshot.state.records).toMatchObject([{ id: 'z-source-first' }, { id: 'a-source-second' }]);
  expect(asks[1]?.query.projectedSearch).toEqual(blank);
});

it('keeps a generation key when all admitted rows are unowned', async () => {
  const { made } = projectedFixture(true);
  const reader = await withRole(made, 'reader');
  const response = await call(reader.client, 'subscribe', { channel: projectedAddress({ mode: 'owners', scope: 'unowned-only' }) }) as Bag;
  expect(response.result?.snapshot.state).toEqual({ records: [{ id: 'unowned-generation-key', record: { owner: null } }], total: 1 });
});

it('refuses projectedSearch before calling a kind on a list without the capability', async () => {
  const { asks, made } = projectedFixture(false);
  const reader = await withRole(made, 'reader');
  const result = await call(reader.client, 'subscribe', { channel: projectedAddress() });
  expect(result).toMatchObject({ message: expect.stringMatching(/x-ahpd-issues.*does not support projectedSearch/) });
  expect(asks).toEqual([]);
});

it('replays a row changed during the first page read at a sequence beyond the snapshot', async () => {
  const entered = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const fixture = served({ page: 2, beforeAnswer: () => { entered.resolve(); return release.promise; } });
  const made = host({ ...fixture.folded.options, path: hostRoot });
  const peer = watchPeer();
  const client = made.accept(peer);
  await hello(client, 'first-page');
  const uri = 'x-ahpd-todos://';
  const subscribed = call(client, 'subscribe', { channel: uri });
  await entered.promise;
  const held = fixture.todos.get('t-milk')!;
  fixture.todos.set(held.id, { ...held, record: { ...held.record, done: true } });
  fixture.change(held.id);
  await fixture.settle();
  release.resolve();
  const { result: { snapshot } } = await subscribed as Bag;
  expect(snapshot.state.records.find((row: ListRow) => row.id === held.id).record.done).toBe(false);
  const updates = peer.seen.filter(({ method, params }) => method === 'action'
    && params.channel === uri && params.action?.id === held.id);
  expect(updates).toHaveLength(1);
  expect(updates[0]!.params.action.record.done).toBe(true);
  expect(updates[0]!.params.serverSeq).toBeGreaterThan(snapshot.fromSeq);
});

it('tells a paged URI only about the rows its page holds, and the next page about the rows after it', async () => {
  const { subscribe, invoke, sent, settle } = served({ page: 2 });
  const firstUri = 'x-ahpd-todos://';
  const first = await subscribe(firstUri);
  const secondUri = `x-ahpd-todos://?cursor=${encodeURIComponent(String(first['nextCursor']))}`;
  const second = await subscribe(secondUri);
  expect((second['records'] as { id: string }[]).map((one) => one.id)).toEqual(['t-bob']);

  sent.length = 0;
  // "Bz" sorts after the first page's last row and before the second page's, so only the second page hears of it.
  await invoke('todo/create', { input: { title: 'Bz', node: 'x' } });
  await settle();
  const addedOn = (uri: string) => sent.filter((one) => one.uri === uri && one.action['type'] === 'x-ahpd-todos/added').map((one) => one.action['id']);
  expect(addedOn(firstUri)).toEqual([]);
  expect(addedOn(secondUri)).toEqual(['t-1']);

  sent.length = 0;
  // "Aa" sorts before the first page's rows: the first page hears of it, and the second page's start bound leaves it out.
  await invoke('todo/create', { input: { title: 'Aa' } });
  await settle();
  expect(addedOn(firstUri)).toEqual(['t-2']);
  expect(addedOn(secondUri)).toEqual([]);

  sent.length = 0;
  // A row already on the first page changes; the second page is not told.
  await invoke('todo/complete', { target: { id: 't-milk' } });
  await settle();
  const changedOn = (uri: string) => sent.filter((one) => one.uri === uri && one.action['type'] === 'x-ahpd-todos/changed').map((one) => one.action['id']);
  expect(changedOn(firstUri).at(-1)).toBe('t-milk');
  expect(changedOn(secondUri)).toEqual([]);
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

// hh #45584: an Issue without an Updated time sorts last in both directions, and pages and cursors agree with the
// unpaged order. The direction must not be applied to the "a missing value goes last" answer.
function datedServed(options: { page?: number; rows?: ListRow[] } = {}) {
  const rows: ListRow[] = options.rows ?? [
    { id: 'd-old', record: { title: 'old', updatedAt: '2026-12-01T00:00:00Z' } },
    { id: 'd-mid', record: { title: 'mid', updatedAt: '2026-12-08T00:00:00Z' } },
    { id: 'd-new', record: { title: 'new', updatedAt: '2026-12-14T00:00:00Z' } },
    { id: 'd-late', record: { title: 'late', updatedAt: '2026-12-15T00:00:00Z' } },
    { id: 'u-1', record: { title: 'undated one' } },
    { id: 'u-2', record: { title: 'undated two' } },
  ];
  const { host: plugin, contribution } = pluginHost('dates', context());
  plugin.registerList({
    name: 'issue',
    channel: 'x-ahpd-dates',
    title: 'Issues',
    filters: [],
    sorts: ['updatedAt'],
    defaultSort: '-updatedAt',
    ...(options.page === undefined ? {} : { page: { size: options.page } }),
  });
  plugin.registerKind({
    channel: 'x-ahpd-dates',
    name: 'issue',
    title: 'Issue',
    schema: { type: 'object', properties: { title: { type: 'string' }, updatedAt: { type: 'string' } } },
    rows: { list: () => rows, read: (id) => rows.find((one) => one.id === id) },
    invoke: () => undefined,
  });
  const folded = foldHostOptions({ path: root, agents: [] }, [contribution]);
  expect(folded.problems).toEqual([]);
  const channel = folded.options.channels!['x-ahpd-dates'] as ServedChannel;
  channel.publish = () => {};
  channel.subscribers = () => [];
  const subscribe = (uri: string): Promise<Record<string, unknown>> => channel.channel.snapshot(uri, undefined, 'c1') as Promise<Record<string, unknown>>;
  const ids = (state: Record<string, unknown>): string[] => (state['records'] as { id: string }[]).map((one) => one.id);
  return { subscribe, ids };
}

it('sorts a missing Updated time last ascending and descending, unpaged', async () => {
  const { subscribe, ids } = datedServed();
  expect(ids(await subscribe('x-ahpd-dates://?sort=updatedAt'))).toEqual(['d-old', 'd-mid', 'd-new', 'd-late', 'u-1', 'u-2']);
  expect(ids(await subscribe('x-ahpd-dates://?sort=-updatedAt'))).toEqual(['d-late', 'd-new', 'd-mid', 'd-old', 'u-1', 'u-2']);
});

it('reads every row exactly once through pages, across the step from dated to undated', async () => {
  const { subscribe, ids } = datedServed({ page: 2 });
  const seen: string[] = [];
  let uri = 'x-ahpd-dates://?sort=-updatedAt';
  for (let pages = 0; pages < 10; pages += 1) {
    const state = await subscribe(uri);
    seen.push(...ids(state));
    const cursor = state['nextCursor'];
    if (typeof cursor !== 'string') break;
    uri = `x-ahpd-dates://?cursor=${encodeURIComponent(cursor)}`;
  }
  expect(seen).toEqual(['d-late', 'd-new', 'd-mid', 'd-old', 'u-1', 'u-2']);
});

it('opens on the newest dated issues with 29,482 made-up issues', async () => {
  const rows: ListRow[] = Array.from({ length: 29_482 }, (_, n) => {
    const record: Record<string, unknown> = { title: `issue ${n}` };
    if (n % 1_000 !== 0) record['updatedAt'] = new Date(Date.UTC(2026, 0, 1) + n * 60_000).toISOString();
    return { id: `i-${String(n).padStart(5, '0')}`, record };
  });
  const { subscribe } = datedServed({ page: 100, rows });
  const first = await subscribe('x-ahpd-dates://');
  const records = first['records'] as { id: string; record: Record<string, unknown> }[];
  expect(records).toHaveLength(100);
  expect(records[0]!.id).toBe('i-29481');
  expect(records.every((one) => typeof one.record['updatedAt'] === 'string')).toBe(true);
});

/*
 * hh #42497 step 4: a range filter, asked as `from..to`, keeps the rows whose value falls inside it, inclusive at
 * both ends, one end left open. Numbers compare by size when the value and both bounds are numbers and anything else
 * compares as text by code unit, so a date is an ISO string with both bounds written the same way. The same rule keeps
 * a change out of a subscription, and a cursor is bound to the range it was minted for.
 */
function ranged(options: { page?: number } = {}) {
  const { host: plugin, contribution } = pluginHost('bookings', context());
  plugin.registerList({
    name: 'booking',
    channel: 'x-ahpd-bookings',
    title: 'Bookings',
    filters: [{ field: 'start', type: 'range' }, { field: 'seats', type: 'range' }],
    sorts: ['start'],
    defaultSort: 'start',
    ...(options.page === undefined ? {} : { page: { size: options.page } }),
  });
  const rows = new Map<string, ListRow>([
    ['b-1', { id: 'b-1', record: { start: '2026-12-01', seats: 2 } }],
    ['b-2', { id: 'b-2', record: { start: '2026-12-31', seats: 8 } }],
    ['b-3', { id: 'b-3', record: { start: '2027-01-05', seats: 4 } }],
    ['b-4', { id: 'b-4', record: { start: '2026-11-30', seats: 12 } }],
  ]);
  let handle: ListKindHandle | undefined;
  handle = plugin.registerKind({
    channel: 'x-ahpd-bookings',
    name: 'booking',
    title: 'Booking',
    schema: { type: 'object', properties: { start: { type: 'string' }, seats: { type: 'number' } } },
    rows: { list: () => [...rows.values()], read: (id) => rows.get(id) },
    invoke: () => undefined,
  });
  // A kind with neither field takes no part in a query that asks a range, as it takes no part in any filter.
  const { host: notePlugin, contribution: noteContribution } = pluginHost('notes', context());
  notePlugin.registerKind({
    channel: 'x-ahpd-bookings',
    name: 'note',
    title: 'Note',
    schema: { type: 'object', properties: { title: { type: 'string' } } },
    rows: { list: () => [{ id: 'n-1', record: { title: 'No date here' } }], read: () => undefined },
    invoke: () => undefined,
  });
  const folded = foldHostOptions({ path: root, agents: [] }, [contribution, noteContribution]);
  expect(folded.problems).toEqual([]);
  const channel = folded.options.channels!['x-ahpd-bookings'] as ServedChannel;
  const sent: { uri: string; action: Record<string, unknown> }[] = [];
  const watching = new Set<string>();
  channel.publish = (uri, action) => { sent.push({ uri, action }); };
  channel.subscribers = (uri) => (watching.has(uri) ? [{ client: 'c1', reader: undefined }] : []);
  const subscribe = async (uri: string): Promise<Record<string, unknown>> => {
    const state = await channel.channel.snapshot(uri, undefined, 'c1') as Record<string, unknown>;
    watching.add(uri);
    return state;
  };
  const ids = async (uri: string): Promise<string[]> =>
    ((await subscribe(uri))['records'] as { id: string }[]).map((one) => one.id);
  const settle = async (): Promise<void> => { for (let n = 0; n < 5; n += 1) await Promise.resolve(); };
  return {
    ids,
    subscribe,
    sent,
    settle,
    add: (row: ListRow) => { rows.set(row.id, row); handle!.changed(undefined, row.id); },
  };
}

it('falls in a date range inclusive at both ends, and leaves out a kind with no such field', async () => {
  const { ids } = ranged();
  // The first row starts exactly at the lower bound and the second exactly at the upper one; both are in.
  expect(await ids('x-ahpd-bookings://?start=2026-12-01..2026-12-31')).toEqual(['b-1', 'b-2']);
  expect(await ids('x-ahpd-bookings://?start=..2026-12-01')).toEqual(['b-4', 'b-1']);
  expect(await ids('x-ahpd-bookings://?start=2027-01-01..')).toEqual(['b-3']);
  expect(await ids('x-ahpd-bookings://')).toContain('n-1');
  expect(await ids('x-ahpd-bookings://?seats=0..')).not.toContain('n-1');
});

it('falls in a number range by size rather than as text, with an open end', async () => {
  const { ids } = ranged();
  // As text every seat count would sit between "10" and "20"; by size only the 12 does.
  expect(await ids('x-ahpd-bookings://?seats=10..20')).toEqual(['b-4']);
  // "12" reads below "5" as text, so only a numeric rule keeps both of these.
  expect(await ids('x-ahpd-bookings://?seats=5..')).toEqual(['b-4', 'b-2']);
});

it('refuses a range whose bounds cannot be compared, and one written without both ends', async () => {
  const { ids } = ranged();
  await expect(ids('x-ahpd-bookings://?seats=5..abc')).rejects.toThrow(/both bounds as numbers or both as text, not 5\.\.abc/);
  await expect(ids('x-ahpd-bookings://?start=..')).rejects.toThrow(/at least one end/);
  await expect(ids('x-ahpd-bookings://?start=2026-12-01')).rejects.toThrow(/takes a range as from\.\.to/);
});

it('sends no change for a row that lands outside the range, and one inside it, from the same comparison', async () => {
  const { subscribe, sent, settle, add } = ranged();
  const uri = 'x-ahpd-bookings://?seats=10..20';
  await subscribe(uri);
  add({ id: 'b-5', record: { start: '2026-12-20', seats: 9 } });
  await settle();
  expect(sent.filter((one) => one.uri === uri)).toEqual([]);
  add({ id: 'b-6', record: { start: '2026-12-21', seats: 11 } });
  await settle();
  expect(sent.filter((one) => one.uri === uri).map((one) => one.action['id'])).toEqual(['b-6']);
});

it('binds a cursor to the range it was minted for', async () => {
  const { subscribe } = ranged({ page: 2 });
  const first = await subscribe('x-ahpd-bookings://?seats=2..12');
  expect((first['records'] as { id: string }[]).map((one) => one.id)).toEqual(['b-4', 'b-1']);
  const cursor = encodeURIComponent(String(first['nextCursor']));
  await expect(subscribe(`x-ahpd-bookings://?seats=4..12&cursor=${cursor}`)).rejects.toThrow(/not one a page/);
  const same = await subscribe(`x-ahpd-bookings://?seats=2..12&cursor=${cursor}`);
  expect((same['records'] as { id: string }[]).map((one) => one.id)).toEqual(['b-2', 'b-3']);
});

/*
 * Two shapes the review of step 4 named, which answered wrongly without a word: a field that may be empty, declared
 * with `null` among its types, and a bound written as text against a field that only holds numbers.
 */
/** One kind over one field, so a range can be asked of a schema only that case has. */
function edged(schema: Record<string, unknown>, rows: ListRow[], type: 'range' | 'value' = 'range') {
  const { host: plugin, contribution } = pluginHost('edge', context());
  plugin.registerList({ name: 'thing', channel: 'x-ahpd-things', title: 'Things', filters: [{ field: 'v', type }], sorts: ['v'], defaultSort: 'v' });
  plugin.registerKind({
    channel: 'x-ahpd-things',
    name: 'thing',
    title: 'Thing',
    schema: { type: 'object', properties: { v: schema } },
    rows: { list: () => rows, read: (id) => rows.find((one) => one.id === id) },
    invoke: () => undefined,
  });
  const folded = foldHostOptions({ path: root, agents: [] }, [contribution]);
  const channel = folded.options.channels!['x-ahpd-things'] as ServedChannel;
  channel.publish = () => {};
  channel.subscribers = () => [];
  const ids = async (query: string): Promise<string[]> =>
    ((await channel.channel.snapshot(`x-ahpd-things://?${query}`, undefined, 'c1') as { records: { id: string }[] }).records).map((one) => one.id);
  return { problems: folded.problems, ids };
}

it('takes part for a field that may be empty, and leaves its missing values out of the range', async () => {
  // `['string', 'null']` is how a date that may be empty is declared, so the type is read without the `null`.
  const { ids, problems } = edged({ type: ['string', 'null'] }, [
    { id: 'dated', record: { v: '2026-12-05' } },
    { id: 'null', record: { v: null } },
    { id: 'absent', record: {} },
  ]);
  expect(problems).toEqual([]);
  expect(await ids('v=2026-12-01..2026-12-31')).toEqual(['dated']);
});

it('takes part under a value filter for the same field that may be empty, which had the gap from before step 4', async () => {
  const { ids } = edged({ type: ['string', 'null'] }, [
    { id: 'dated', record: { v: '2026-12-05' } },
    { id: 'none', record: { v: null } },
  ], 'value');
  expect(await ids('v=2026-12-05')).toEqual(['dated']);
});

it('leaves out a kind whose field holds only numbers when a bound is text, rather than answering every row', async () => {
  const { ids } = edged({ type: 'number' }, [{ id: 'two', record: { v: 2 } }, { id: 'twelve', record: { v: 12 } }]);
  // "2" and "12" both read below "2026" as text, so comparing the bounds as text would answer both rows.
  expect(await ids('v=..2026-12-31')).toEqual([]);
  // A number bound takes part as before: by size both rows are at or above 1.
  expect([...(await ids('v=1..'))].sort()).toEqual(['twelve', 'two']);
});

it('reads an empty or blank text as no number, so it neither falls in a number range nor is the bound 0', async () => {
  const { ids } = edged({ type: 'string' }, [
    { id: 'empty', record: { v: '' } },
    { id: 'blank', record: { v: ' ' } },
    { id: 'three', record: { v: '3' } },
  ]);
  expect(await ids('v=0..5')).toEqual(['three']);
  // A bound of an encoded space is not the number 0 either, so the two bounds no longer compare and it is refused.
  const numbers = edged({ type: 'number' }, [{ id: 'two', record: { v: 2 } }]);
  await expect(numbers.ids('v=%20..5')).rejects.toThrow(/both bounds as numbers or both as text/);
});
