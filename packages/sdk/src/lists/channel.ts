/**
 * One list a plugin declared, served as a channel, and its rows as a scheme.
 *
 * The host keeps the list's structure - the joined declaration and its kinds -
 * and no row: a snapshot asks every kind that takes part for its rows, merges
 * them in the order asked, and adds each row's `kind` and `operations`. A row
 * reads alone at `<name>://<id>`, from the kind that answers it.
 *
 * A subscriber may watch the plain channel or a query of it, such as
 * `x-ahpd-todos://?done=false`. The channel keeps the ids it last sent to each
 * URI it served, so when a kind says a row changed the host reads that row
 * once, tests it against each watched query, and sends each URI `added`,
 * `changed` or `removed` as the row entered, stayed in or left it.
 *
 * Its operations are each kind's create, update and remove and the kind's own,
 * built by `kindOperations`. `x-ahpd/invokeOperation` checks the grant, the
 * target and the input against the schema; the channel hands the call to the
 * kind's `invoke` with the row it read.
 */

import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { kindOffers, kindOperations } from '../kinds/operations.js';
import { HOST_CATALOGS, translated, type Catalogs } from '../i18n.js';
import type { ProcessesServing } from './processes.js';
import { absentResource, asFile } from '../resources/records.js';
import { INVALID_PARAMS, RpcError } from '../rpc.js';
import { refusalOf } from './refusal.js';
import { numberOf, withinListRange } from './range.js';
import { reason } from '../utils/values.js';
import type { ChannelOperation, Operation, OperationStatus } from '../types/kinds.js';
import type { ListInstance, ListQuery, ListRange, ListRow, ProcessLifecycle, ServedList, ServedListKind, ServedListOperation } from '../types/lists.js';
import { onTeam } from '../channels/owners.js';
import type { PluginChannel, ServedChannel } from '../types/plugin.js';
import type { Read, ResourceProvider } from '../types/resources.js';
import type { Grant, Principal } from '../types/users.js';

/** One row as a client reads it: the kind's row, with its kind, its operations and the call running on it. */
export interface ServedRow extends ListRow {
  kind: string;
  operations: string[];
  operation?: { id: string; status: OperationStatus; error?: string };
  /** For a row of a runtime kind, its current process and how it is going. */
  process?: { uri: string; lifecycle?: ProcessLifecycle };
}

/** What `listChannel` builds: the channel the fold serves, the scheme of one row, and how a later fold hands it the list again. */
export interface ListServing {
  served: ServedChannel;
  provider: ResourceProvider;
  /**
   * Serve the list as a later fold joined it, keeping the channel, the
   * provider and what each watched URI was sent: a host refuses a live fold
   * that moves a resource scheme, and a subscriber keeps its view.
   */
  update(list: ServedList): void;
  /** Stop each running row of a runtime kind, as the host closes. */
  close(): Promise<void>;
}

/** Maximum number of values accepted for one values filter (`enum`, `value`, `any`; hh #44322). */
const MAX_FILTER_VALUES = 100;

/** Where one row sits in a list's merged order: the value it was sorted by, and the key that breaks a tie. */
interface PagePosition {
  readonly value?: unknown;
  readonly key: string;
}

/** One row of the merged list, with the kind that answered it. */
interface PlacedRow {
  readonly kind: ServedListKind;
  readonly row: ListRow;
}

/** The rows one paged URI holds: after the previous page's last position, through this page's last when another follows. */
interface PageWindow {
  readonly after?: PagePosition;
  readonly through?: PagePosition;
}

type ListChange = (uri: string, query: ListQuery, ids: Set<string>, window: PageWindow, client?: string) => void;

interface OpeningList {
  readonly uri: string;
  readonly changes: Map<string, ListChange>;
  /** The instances that came or went while these rows were read, by kind and id. */
  readonly moves: Map<string, { kind: ServedListKind; id: string; present: boolean }>;
  deliver?: (change: ListChange) => void;
  deliverMove?: (move: { kind: ServedListKind; id: string; present: boolean }) => void;
}

/** A query a list URI asks, and the page it asks for: none when the list sends every row. */
interface Asked {
  readonly query: ListQuery;
  readonly size: number | undefined;
  readonly after: PagePosition | undefined;
  readonly positions: readonly AskedPosition[];
}

/** Where one kind and instance stopped in the last page sent: the sort value and the id of its last row there. */
interface AskedPosition {
  readonly kind: string;
  readonly instance?: string;
  readonly value?: unknown;
  readonly id: string;
}

const MAX_PROJECTED_PAGE = 500;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const strings = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((item) => typeof item === 'string');

function projectedSearchOf(value: string, list: ServedList): NonNullable<ListQuery['projectedSearch']> {
  const invalid = new RpcError(INVALID_PARAMS, `${list.channel}:// takes projectedSearch in owners or match mode.`);
  let body: unknown;
  try { body = JSON.parse(value); }
  catch { throw invalid; }
  if (!isRecord(body)) throw invalid;
  const { mode, text, filter, matchingOwners, scope } = body;
  if (typeof scope !== 'string' || scope.trim() === '') throw invalid;
  if (mode === 'owners' && Object.keys(body).length === 2) return { mode, scope };
  if (mode !== 'match' || Object.keys(body).length !== 5 || typeof text !== 'string' || !isRecord(filter) || !strings(matchingOwners)) throw invalid;
  const entries = Object.entries(filter).map(([field, values]) => {
    if (!strings(values)) throw invalid;
    return [field, values] as const;
  });
  return { mode, text, filter: Object.fromEntries(entries), matchingOwners, scope };
}

const refusedBy = (kind: ServedListKind, error: unknown): RpcError | undefined => {
  const refusal = refusalOf(error);
  return refusal === undefined ? undefined : new RpcError(INVALID_PARAMS, reason(error), {
    refused: refusal.code, kind: kind.name, ...(refusal.facts === undefined ? {} : { facts: refusal.facts }),
  });
};

/** The cursor's own version: one of another shape is refused rather than read as this one. */
const CURSOR_VERSION = 1;

const isPosition = (value: unknown): value is PagePosition =>
  typeof value === 'object' && value !== null && typeof (value as { key?: unknown }).key === 'string';

const isAskedPosition = (value: unknown): value is AskedPosition => {
  if (typeof value !== 'object' || value === null) return false;
  const held = value as Record<string, unknown>;
  return typeof held['kind'] === 'string' && typeof held['id'] === 'string'
    && (held['instance'] === undefined || typeof held['instance'] === 'string');
};

/** The query as a cursor compares it: filter and instance order do not matter, and an empty filter asks nothing. */
const queryKey = (list: ServedList, query: ListQuery): string => JSON.stringify({
  filters: Object.keys(query.filters).sort()
    .filter((field) => (query.filters[field] ?? []).length > 0)
    .map((field) => [field, [...(query.filters[field] ?? [])].sort()]),
  sort: query.sort ?? list.defaultSort ?? null,
  search: query.search === undefined || query.search === '' ? null : query.search,
  instances: [...(query.instances ?? [])].sort(),
  ranges: Object.entries(query.ranges ?? {}).sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
    .map(([field, range]) => [field, range.from ?? null, range.to ?? null]),
});

/** The refusal a cursor gets when it is not one this list minted for this query: read again from the start. */
const cursorRefusal = (list: ServedList): RpcError =>
  new RpcError(INVALID_PARAMS, `This cursor is not one a page of ${list.channel}:// answered for this query: read again from the start.`);

const cursorProof = (key: Buffer, payload: string): Buffer => createHmac('sha256', key).update(payload).digest();

/** The opaque cursor a page answers for the next, signed by this serving list. */
const mintCursor = (key: Buffer, list: ServedList, query: ListQuery, size: number, after: PagePosition | undefined, positions: readonly AskedPosition[]): string => {
  const payload = Buffer.from(JSON.stringify({
    v: CURSOR_VERSION,
    list: list.name,
    channel: list.channel,
    query: queryKey(list, query),
    size,
    ...(after === undefined ? {} : { after }),
    positions,
  }), 'utf8').toString('base64url');
  return `${payload}.${cursorProof(key, payload).toString('base64url')}`;
};

/** Where the page a cursor asks for starts, after checking it is one this list minted for this query. */
const readCursor = (key: Buffer, list: ServedList, query: ListQuery, size: number, value: string): { after: PagePosition | undefined; positions: AskedPosition[] } => {
  const [payload, signature, extra] = value.split('.', 3);
  if (!payload || !signature || extra !== undefined) throw cursorRefusal(list);
  const claimed = Buffer.from(signature, 'base64url');
  const expected = cursorProof(key, payload);
  if (claimed.length !== expected.length || !timingSafeEqual(claimed, expected)
    || claimed.toString('base64url') !== signature) throw cursorRefusal(list);
  let held: unknown;
  try { held = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')); }
  catch { throw cursorRefusal(list); }
  if (typeof held !== 'object' || held === null) throw cursorRefusal(list);
  const cursor = held as Record<string, unknown>;
  if (cursor['v'] !== CURSOR_VERSION
    || cursor['list'] !== list.name
    || cursor['channel'] !== list.channel
    || cursor['query'] !== queryKey(list, query)
    || cursor['size'] !== size) throw cursorRefusal(list);
  const after = cursor['after'];
  if (after !== undefined && !isPosition(after)) throw cursorRefusal(list);
  const positions = cursor['positions'];
  if (positions !== undefined && (!Array.isArray(positions) || positions.some((one) => !isAskedPosition(one)))) throw cursorRefusal(list);
  return { after, positions: (positions ?? []) as AskedPosition[] };
};

/**
 * The bounds a `range` filter asks, as `from..to`, inclusive at both ends. A bound left out is open on that side. Two
 * bounds that cannot be compared with each other — one a number, one not — are refused by name rather than guessed at
 * (hh #42497 step 4).
 */
const boundsOf = (list: ServedList, field: string, value: string): ListRange => {
  const at = value.indexOf('..');
  if (at < 0) throw new RpcError(INVALID_PARAMS, `${list.channel}:// filter ${field} takes a range as from..to, not ${value}`);
  const from = value.slice(0, at);
  const to = value.slice(at + 2);
  if (from === '' && to === '') throw new RpcError(INVALID_PARAMS, `${list.channel}:// filter ${field} takes a range with at least one end`);
  const fromNumber = numberOf(from) !== undefined;
  const toNumber = numberOf(to) !== undefined;
  if (from !== '' && to !== '' && fromNumber !== toNumber) {
    throw new RpcError(INVALID_PARAMS, `${list.channel}:// filter ${field} takes both bounds as numbers or both as text, not ${from}..${to}`);
  }
  return { ...(from === '' ? {} : { from }), ...(to === '' ? {} : { to }) };
};

/** The query a list URI asks, checked against what the list declares, and the page its cursor names. */
const queryOf = (key: Buffer, list: ServedList, uri: string): Asked => {
  const at = uri.indexOf('?');
  const params = new URLSearchParams(at < 0 ? '' : uri.slice(at + 1));
  const query: ListQuery = { filters: {} };
  let projectedSearch: ListQuery['projectedSearch'];
  let cursor: string | undefined;
  let size = list.page?.size;
  for (const [key, value] of params) {
    if (key === 'projectedSearch') {
      if (list.projectedSearch !== true) throw new RpcError(INVALID_PARAMS, `${list.channel}:// does not support projectedSearch.`);
      if (projectedSearch !== undefined) throw new RpcError(INVALID_PARAMS, `${list.channel}:// takes projectedSearch once.`);
      projectedSearch = projectedSearchOf(value, list);
      continue;
    }
    if (key === 'cursor') {
      if (list.page === undefined) throw new RpcError(INVALID_PARAMS, `${list.channel}:// answers every row and takes no cursor`);
      cursor = value;
      continue;
    }
    if (key === 'limit' && list.page !== undefined) {
      const limit = Number(value);
      if (!/^[1-9][0-9]*$/.test(value) || limit > list.page.size) {
        throw new RpcError(INVALID_PARAMS, `${list.channel}:// takes a page limit from 1 to ${list.page.size}`);
      }
      size = limit;
      continue;
    }
    if (key === 'sort') {
      const field = value.startsWith('-') ? value.slice(1) : value;
      if (!(list.sorts ?? []).includes(field)) throw new RpcError(INVALID_PARAMS, `${list.channel}:// sorts by ${(list.sorts ?? []).join(', ') || 'nothing'}, not ${field}`);
      query.sort = value;
      continue;
    }
    if (key === 'instance') {
      if (list.instances !== true) throw new RpcError(INVALID_PARAMS, `${list.channel}:// has no instances`);
      query.instances = value.split(',').filter((one) => one !== '');
      continue;
    }
    if (key === 'search') {
      if ((list.search ?? []).length === 0) throw new RpcError(INVALID_PARAMS, `${list.channel}:// takes no search`);
      query.search = value;
      continue;
    }
    const declared = (list.filters ?? []).find((one) => one.field === key);
    if (declared === undefined) {
      throw new RpcError(INVALID_PARAMS, `${list.channel}:// has no filter ${key}; it filters by ${(list.filters ?? []).map((one) => one.field).join(', ') || 'nothing'}`);
    }
    if (declared.type === 'range') {
      query.ranges = { ...(query.ranges ?? {}), [key]: boundsOf(list, key, value) };
      continue;
    }
    const values = value.split(',').filter((one) => one !== '');
    if (values.length > MAX_FILTER_VALUES) {
      throw new RpcError(INVALID_PARAMS, `${list.channel}:// filter ${key} takes at most ${MAX_FILTER_VALUES} values, got ${values.length}`);
    }
    query.filters[key] = values;
  }
  if (projectedSearch !== undefined) {
    if (size === undefined || size > MAX_PROJECTED_PAGE || query.search !== undefined) {
      throw new RpcError(INVALID_PARAMS, `${list.channel}:// takes projectedSearch with a page of at most ${MAX_PROJECTED_PAGE} rows and no separate search.`);
    }
    const page = { size, ...(cursor === undefined ? {} : { cursor }) };
    return { query: { ...query, page, projectedSearch }, size, after: undefined, positions: [] };
  }
  if (size === undefined || cursor === undefined) return { query, size, after: undefined, positions: [] };
  const opened = readCursor(key, list, query, size, cursor);
  return { query, size, after: opened.after, positions: opened.positions };
};

/** The fields a kind's schema marks `x-ahpd-live`, which what runs sets and no form writes. */
const liveFields = (kind: ServedListKind): string[] => {
  const properties = kind.schema['properties'];
  if (typeof properties !== 'object' || properties === null) return [];
  return Object.entries(properties as Record<string, unknown>)
    .filter(([, field]) => typeof field === 'object' && field !== null && (field as Record<string, unknown>)['x-ahpd-live'] === true)
    .map(([name]) => name);
};

/** The schema of one field of a kind, or nothing when the kind has no such field. */
const fieldOf = (kind: ServedListKind, field: string): Record<string, unknown> | undefined => {
  const properties = kind.schema['properties'];
  if (typeof properties !== 'object' || properties === null) return undefined;
  const held = (properties as Record<string, unknown>)[field];
  return typeof held === 'object' && held !== null ? held as Record<string, unknown> : undefined;
};

/** The types a field's schema names, one or a list of them, without `null`: a nullable field still has its type. */
const typesOf = (schema: Record<string, unknown>): unknown[] => [schema['type']].flat().filter((one) => one !== 'null');
const SCALARS: readonly unknown[] = ['string', 'number', 'integer'];
const scalar = (schema: Record<string, unknown>): boolean => typesOf(schema).length > 0 && typesOf(schema).every((one) => SCALARS.includes(one));

/** Whether a kind takes part in a query: it has each filter's field with the filter's type, a search field, and the field asked to sort by. */
const takesPart = (list: ServedList, kind: ServedListKind, query: ListQuery): boolean => {
  for (const field of Object.keys(query.filters)) {
    const schema = fieldOf(kind, field);
    const type = list.filters?.find((one) => one.field === field)?.type;
    if (schema === undefined) return false;
    if (type === 'enum' && !Array.isArray(schema['enum'])) return false;
    if (type === 'value' && !scalar(schema)) return false;
    if (type === 'boolean' && schema['type'] !== 'boolean') return false;
    if (type === 'any' && schema['type'] !== 'array') return false;
  }
  for (const [field, range] of Object.entries(query.ranges ?? {})) {
    const schema = fieldOf(kind, field);
    const type = list.filters?.find((one) => one.field === field)?.type;
    if (schema === undefined) return false;
    if (type === 'range' && !scalar(schema)) return false;
    // A bound that is text cannot be compared with a field that only holds numbers.
    if (!typesOf(schema).includes('string') && [range.from, range.to].some((one) => one !== undefined && numberOf(one) === undefined)) return false;
  }
  if (query.search !== undefined && !(list.search ?? []).some((field) => fieldOf(kind, field) !== undefined)) return false;
  if (query.sort !== undefined && fieldOf(kind, query.sort.replace(/^-/, '')) === undefined) return false;
  return true;
};

/**
 * Whether one row of a kind that takes part matches a query: each filter's values, and the search as text.
 *
 * The one matcher: a snapshot keeps only the rows it passes and a change is sent by what it says, so the two never
 * disagree (hh #42498). An `any` filter matches a field holding several values when one of them is asked.
 */
const matches = (list: ServedList, row: ListRow, query: ListQuery): boolean => {
  if (query.instances !== undefined && query.instances.length > 0 && !query.instances.includes(row.instance ?? '')) return false;
  for (const [field, values] of Object.entries(query.filters)) {
    if (values.length === 0) continue;
    const held = row.record[field];
    if (list.filters?.find((one) => one.field === field)?.type === 'any') {
      if (!Array.isArray(held) || !held.some((one) => values.includes(String(one)))) return false;
      continue;
    }
    if (!values.includes(String(held))) return false;
  }
  for (const [field, range] of Object.entries(query.ranges ?? {})) {
    if (!withinListRange(row.record[field], range)) return false;
  }
  if (query.search !== undefined && query.search !== '') {
    const text = query.search.toLowerCase();
    const found = (list.search ?? []).some((field) => {
      const value = row.record[field];
      return value !== undefined && value !== null && String(value).toLowerCase().includes(text);
    });
    if (!found) return false;
  }
  return true;
};

/** Source pages use code-unit order for text, so the store and host agree at the cursor. */
const byCodeUnit = (left: string, right: string): number => (left < right ? -1 : left > right ? 1 : 0);

/** Whether a value is absent: a missing value sorts last, and the sort's direction must not turn that around (hh #45584). */
const missing = (value: unknown): boolean => value === undefined || value === null;

/** Order two values of one field: numbers by size, anything else as text; a missing value goes last. */
const compare = (left: unknown, right: unknown, textOrder: typeof byCodeUnit): number => {
  if (left === undefined || left === null) return right === undefined || right === null ? 0 : 1;
  if (right === undefined || right === null) return -1;
  if (typeof left === 'number' && typeof right === 'number') return left - right;
  return textOrder(String(left), String(right));
};

/**
 * Serve one folded list: its channel, with the snapshot, the operations and
 * the live actions, and the scheme of one row.
 *
 * `onProblem` is told of a kind that throws while it answers rows, with the
 * plugin that registered it; its rows are left out and the others answered.
 */
export function listChannel(initial: ServedList, onProblem: (message: string) => void = () => {}, processes?: ProcessesServing): ListServing {
  let list = initial;
  const scheme = list.channel;
  const root = `${scheme}://`;
  const cursorKey = randomBytes(32);
  const askedAt = (uri: string): Asked => queryOf(cursorKey, list, uri);
  const kinds = (): ServedListKind[] => Object.values(list.kinds);

  /** Say what a kind failed at, on its plugin's row and in the host's own report. */
  const warn = (kind: ServedListKind, line: string): void => {
    kind.problem?.(line);
    onProblem(`plugin ${kind.by}: ${line}`);
  };

  /** How a row is named in this list: `<instance>/<id>` in a list with instances, else its id. */
  const keyOf = (row: ListRow): string => (row.instance === undefined ? row.id : `${row.instance}/${row.id}`);
  /** The instance and the id a key names. */
  const partsOf = (key: string): { instance: string | undefined; id: string } => {
    if (list.instances !== true) return { instance: undefined, id: key };
    const at = key.indexOf('/');
    return at < 0 ? { instance: '', id: key } : { instance: key.slice(0, at), id: key.slice(at + 1) };
  };
  /**
   * Whether a reader may read an instance, by the rule connectors are read by:
   * their own, their teams', and the host's to anyone who reads the list. An
   * instance with no owner is read by whoever reads the list.
   */
  const mayRead = (instance: ListInstance | undefined, reader: Principal | undefined): boolean => {
    if (reader === undefined || instance?.owner === undefined || instance.owner === 'host') return true;
    if (instance.owner.startsWith('user:')) return reader.plugin === undefined && reader.id === instance.owner.slice('user:'.length);
    return onTeam(reader, instance.owner.slice('team:'.length));
  };
  /** The instances of a kind a reader may read, among those a query asks for; one entry with no instance in a list without them. */
  const instancesOf = (kind: ServedListKind, reader: Principal | undefined, asked?: string[]): (ListInstance | undefined)[] => {
    if (list.instances !== true) return [undefined];
    return [...(kind.instances?.values() ?? [])]
      .filter((one) => mayRead(one, reader))
      .filter((one) => asked === undefined || asked.length === 0 || asked.includes(one.id));
  };

  /** How the last call of an operation on the list as a whole went, by its id. */
  const listed = new Map<string, { status: OperationStatus; error?: string }>();
  /** The call running on a row, or the last one that ran, by the row's id. */
  const running = new Map<string, { id: string; status: OperationStatus; error?: string }>();
  /** The ids last sent to each URI a subscriber was answered at. */
  const shown = new Map<string, Set<string>>();
  /** The window each paged URI was answered with, so a change reaches only the page that holds it. */
  const pageWindow = new Map<string, PageWindow>();
  /** Snapshots in flight have no subscriber yet. Their changes go through normal host replay. */
  const opening = new Set<OpeningList>();

  /** The operations other plugins added onto a kind. */
  const addedOnto = (kind: ServedListKind): ServedListOperation[] => (list.operations ?? []).filter((one) => one.onto?.includes(kind.name) === true);
  /** The operations other plugins added onto the list as a whole. */
  const addedOnList = (): ServedListOperation[] => (list.operations ?? []).filter((one) => one.kinds === undefined);
  /** The current process of each running row of a runtime kind, by `<kind> <row>`. */
  const runs = new Map<string, string>();
  const runKey = (kind: ServedListKind, id: string): string => `${kind.name} ${id}`;
  /** Whether a row of a runtime kind runs now: it has a process that has not ended. */
  const runsNow = (kind: ServedListKind, id: string): boolean => {
    const uri = runs.get(runKey(kind, id));
    const lifecycle = uri === undefined ? undefined : processes?.lifecycleOf(uri);
    return lifecycle === 'pending' || lifecycle === 'running';
  };
  /** The start and stop a runtime kind offers, beside its own operations. */
  const RUNTIME_OPERATIONS = [
    { id: 'start', label: 'Start', icon: 'play' },
    { id: 'stop', label: 'Stop', icon: 'debug-stop' },
  ];
  /** A kind with the operations added onto it beside its own. */
  const withAdded = (kind: ServedListKind): ServedListKind => {
    const added = addedOnto(kind);
    const runtime = kind.class === 'runtime' ? RUNTIME_OPERATIONS : [];
    return added.length === 0 && runtime.length === 0 ? kind : { ...kind, operations: [...runtime, ...(kind.operations ?? []), ...added.map((one) => one.operation)] };
  };
  /** The operations one row offers now: a runtime row offers start when it does not run, and stop when it does. */
  const offersOf = (kind: ServedListKind, row: ListRow): string[] => {
    const ids = kindOffers(withAdded(kind), row.record, true);
    if (kind.class !== 'runtime') return ids;
    const drop = `${kind.name}/${runsNow(kind, keyOf(row)) ? 'start' : 'stop'}`;
    return ids.filter((one) => one !== drop);
  };

  const status = (id: string): { status: OperationStatus; error?: string } => listed.get(id) ?? { status: 'idle' };

  /** One operation added onto the list, as the list lists it. */
  const listOperation = (added: ServedListOperation): Operation => {
    const { operation } = added;
    const id = `${added.owner}/${operation.id}`;
    return {
      id,
      kind: added.owner,
      label: operation.label ?? operation.id,
      ...(operation.description === undefined ? {} : { description: operation.description }),
      ...(operation.icon === undefined ? {} : { icon: operation.icon }),
      ...(operation.input === undefined ? {} : { input: operation.input }),
      ...(operation.confirmation === undefined ? {} : { confirmation: operation.confirmation }),
      ...(operation.long === true ? { long: true } : {}),
      scopes: ['list'],
      grant: operation.grant ?? `${list.name}:put`,
      ...status(id),
    };
  };

  const operations = (): Operation[] => [
    ...kinds().flatMap((kind) => kindOperations(withAdded(kind), {
      subject: list.name,
      scope: list.name,
      status,
      update: true,
      words: { confirmation: `Remove this ${kind.title.toLowerCase()}?` },
    })),
    ...addedOnList().map(listOperation),
  ];

  const operationStatuses = () => operations().filter((one) => one.scopes.includes('list'))
    .map(({ id, status, error }) => ({ id, status, ...(error === undefined ? {} : { error }) }));

  /** One row as a client reads it. */
  const served = (kind: ServedListKind, row: ListRow): ServedRow => {
    const key = keyOf(row);
    const operation = running.get(key);
    const run = runs.get(runKey(kind, key));
    const lifecycle = run === undefined ? undefined : processes?.lifecycleOf(run);
    return {
      id: row.id,
      ...(row.instance === undefined ? {} : { instance: row.instance }),
      kind: kind.name,
      ...(row.owner === undefined ? {} : { owner: row.owner }),
      record: row.record,
      operations: offersOf(kind, row),
      ...(operation === undefined ? {} : { operation }),
      ...(kind.class === 'runtime' && run !== undefined ? { process: { uri: run, ...(lifecycle === undefined ? {} : { lifecycle }) } } : {}),
    };
  };

  /** The source owns both the order and the cursor. A projected page has no row-by-row subscription. */
  const projectedPage = async (query: ListQuery, size: number, reader: Principal | undefined) => {
    const sources = kinds();
    const kind = sources[0];
    if (sources.length !== 1 || kind === undefined || list.instances === true) {
      throw new RpcError(INVALID_PARAMS, `${list.channel}:// needs one kind without instances for projectedSearch.`);
    }
    const answer = await Promise.resolve().then(() => kind.rows.list(query, undefined, reader))
      .catch((error: unknown) => { throw refusedBy(kind, error) ?? error; });
    if (Array.isArray(answer)) {
      throw new Error(`${list.channel}:// kind ${kind.name} must answer projectedSearch with rows and an exact total.`);
    }
    const { rows, total, nextCursor } = answer;
    if (!Array.isArray(rows) || rows.length > size || typeof total !== 'number' || !Number.isSafeInteger(total) || total < rows.length
      || (nextCursor !== undefined && (typeof nextCursor !== 'string' || nextCursor === '' || rows.length === 0))) {
      throw new Error(`${list.channel}:// kind ${kind.name} returned an invalid projectedSearch page.`);
    }
    const page = { total, ...(nextCursor === undefined ? {} : { nextCursor }) };
    if (query.projectedSearch?.mode === 'owners') {
      const records = rows.map(({ id, record }) => {
        const { owner } = record;
        if (typeof id !== 'string' || id === '' || (owner !== null && (typeof owner !== 'string' || owner === ''))) {
          throw new Error(`${list.channel}:// kind ${kind.name} returned an invalid projected owner.`);
        }
        return { id, record: { owner } };
      });
      return { records, ...page };
    }
    return { records: rows.map((row) => served(kind, row)), ...page, operations: operationStatuses() };
  };

  /** Where one row sits in the merged order: the sort value it is placed by, and the key that breaks a tie. */
  const positionOf = (placed: PlacedRow, sort: string | undefined): PagePosition => ({
    ...(sort === undefined ? {} : { value: placed.row.record[sort.replace(/^-/, '')] }),
    key: keyOf(placed.row),
  });

  /** Order two positions as the query's sort does; the key breaks a tie, and is the whole order when nothing is sorted. */
  const positionCompare = (left: PagePosition, right: PagePosition, sort: string | undefined): number => {
    if (sort !== undefined) {
      const direction = sort.startsWith('-') ? -1 : 1;
      // The "missing goes last" answer is already the order asked; applying the direction to it would put it first.
      const byValue = compare(left.value, right.value, byCodeUnit) * (missing(left.value) || missing(right.value) ? 1 : direction);
      if (byValue !== 0) return byValue;
    }
    return byCodeUnit(left.key, right.key);
  };

  /** Whether a row comes after where one kind and instance stopped, in the query's order. */
  const afterSource = (placed: PlacedRow, held: AskedPosition, sort: string | undefined): boolean => {
    if (sort !== undefined) {
      const direction = sort.startsWith('-') ? -1 : 1;
      const value = placed.row.record[sort.replace(/^-/, '')];
      const byValue = compare(value, held.value, byCodeUnit) * (missing(value) || missing(held.value) ? 1 : direction);
      if (byValue !== 0) return byValue > 0;
    }
    return byCodeUnit(placed.row.id, held.id) > 0;
  };

  /** Every row a query asks for, from each kind that takes part, merged in the order asked. */
  const rowsOf = async (
    query: ListQuery,
    reader: Principal | undefined,
    page: { size: number; positions: readonly AskedPosition[] } | undefined,
  ): Promise<{ rows: PlacedRow[]; sources: { kind: ServedListKind; instance: string | undefined }[] }> => {
    const asked = kinds().filter((kind) => takesPart(list, kind, query))
      .flatMap((kind) => instancesOf(kind, reader, query.instances).map((instance) => ({ kind, instance })));
    if (page?.positions.some((position) => !asked.some(({ kind, instance }) => kind.name === position.kind && instance?.id === position.instance))) {
      throw cursorRefusal(list);
    }
    const sort = query.sort ?? list.defaultSort;
    const answers = await Promise.all(asked.map(async ({ kind, instance }) => {
      const held = page?.positions.find((one) => one.kind === kind.name && one.instance === instance?.id);
      try {
        // A kind that keeps its rows elsewhere pages at its source; one that answers more is cut below.
        const askedFor = page === undefined ? query : {
          ...query,
          ...(sort === undefined ? {} : { sort }),
          page: {
            size: page.size + 1,
            ...(held === undefined ? {} : { after: { ...(held.value === undefined ? {} : { value: held.value }), id: held.id } }),
          },
        };
        // A kind may answer more than the query asks; the snapshot keeps what matches() passes, as a change does.
        const answer = await kind.rows.list(askedFor, instance?.id, reader);
        const placed = (Array.isArray(answer) ? answer : answer.rows)
          .map((row) => (instance === undefined ? row : { ...row, instance: instance.id }))
          .filter((row) => matches(list, row, query))
          .map((row) => ({ kind, row }));
        return held === undefined ? placed : placed.filter((one) => afterSource(one, held, sort));
      }
      catch (error) {
        // A refusal is the reader's answer, by the kind's own code and words: never an empty or partial list (hh #42497).
        const refused = refusedBy(kind, error);
        if (refused !== undefined) throw refused;
        warn(kind, `kind ${kind.name} could not list its rows of ${list.name}${instance === undefined ? '' : ` in ${instance.id}`}: ${reason(error)}`);
        return [];
      }
    }));
    const rows = answers.flat();
    const sources = asked.map(({ kind, instance }) => ({ kind, instance: instance?.id }));
    if (page === undefined) {
      if (sort !== undefined) {
        const field = sort.replace(/^-/, '');
        const way = sort.startsWith('-') ? -1 : 1;
        rows.sort((left, right) => {
          const leftValue = left.row.record[field];
          const rightValue = right.row.record[field];
          return compare(leftValue, rightValue, (a, b) => a.localeCompare(b)) * (missing(leftValue) || missing(rightValue) ? 1 : way);
        });
      }
      return { rows, sources };
    }
    return { rows: [...rows].sort((left, right) => positionCompare(positionOf(left, sort), positionOf(right, sort), sort)), sources };
  };

  /** Where each kind and instance stopped in the page just sent: its last row there, or where it stopped before. */
  const nextPositions = (
    sources: readonly { kind: ServedListKind; instance: string | undefined }[],
    page: readonly PlacedRow[],
    before: readonly AskedPosition[],
    sort: string | undefined,
  ): AskedPosition[] => {
    const last = new Map<string, PlacedRow>();
    for (const one of page) last.set(`${one.kind.name}\u0000${one.row.instance ?? ''}`, one);
    const positions: AskedPosition[] = [];
    for (const source of sources) {
      const placed = last.get(`${source.kind.name}\u0000${source.instance ?? ''}`);
      if (placed !== undefined) {
        const value = sort === undefined ? undefined : placed.row.record[sort.replace(/^-/, '')];
        positions.push({
          kind: source.kind.name,
          ...(source.instance === undefined ? {} : { instance: source.instance }),
          ...(value === undefined ? {} : { value }),
          id: placed.row.id,
        });
        continue;
      }
      const held = before.find((one) => one.kind === source.kind.name && one.instance === source.instance);
      if (held !== undefined) positions.push(held);
    }
    return positions;
  };

  /**
   * The kind that holds a row, and the row with its instance, by the row's
   * key, asked of each kind in turn; nothing when none does, or when the
   * reader may not read its instance.
   */
  const find = async (key: string, reader: Principal | undefined): Promise<{ kind: ServedListKind; row: ListRow } | undefined> => {
    const { instance, id } = partsOf(key);
    for (const kind of kinds()) {
      const held = instance === undefined ? undefined : kind.instances?.get(instance);
      if (instance !== undefined && (held === undefined || !mayRead(held, reader))) continue;
      let row: ListRow | undefined;
      try { row = await kind.rows.read(id, instance, reader); }
      catch (error) {
        warn(kind, `kind ${kind.name} could not read ${list.name} ${key}: ${reason(error)}`);
        continue;
      }
      if (row !== undefined) return { kind, row: instance === undefined ? row : { ...row, instance } };
    }
    return undefined;
  };

  const servedChannel: ServedChannel = {
    by: list.by,
    scheme,
    channel: undefined as unknown as PluginChannel,
  };

  /** Send one action to every subscriber of one URI, or to those who may read its instance. */
  const send = (uri: string, action: { type: string } & Record<string, unknown>, instance?: ListInstance, client?: string): void => {
    servedChannel.publish?.(uri, action, {
      ...(instance === undefined ? {} : { visible: (reader) => mayRead(instance, reader) }),
      ...(client === undefined ? {} : { to: client }),
    });
  };

  /** The URIs a subscriber is on now; one nobody watches any more is forgotten. */
  const watched = (): string[] => {
    for (const uri of [...shown.keys()]) {
      if ((servedChannel.subscribers?.(uri) ?? []).length === 0) {
        shown.delete(uri);
        pageWindow.delete(uri);
      }
    }
    return [...shown.keys()];
  };

  /**
   * Read one row again and tell each watched URI what it means there: `added`
   * where it now belongs and was not sent, `changed` where it was, `removed`
   * where it was sent and no longer belongs or is gone.
   */
  const changed = async (key: string): Promise<void> => {
    const active = new Set(watched());
    const reading = [...opening].filter(({ uri }) => !active.has(uri));
    const found = await find(key, undefined);
    const { instance, id } = partsOf(key);
    const held = instance === undefined ? undefined : found?.kind.instances?.get(instance);
    const row = found === undefined ? undefined : served(found.kind, found.row);
    const change: ListChange = (uri, query, ids, window, client) => {
      const sort = query.sort ?? list.defaultSort;
      const position = found === undefined || row === undefined ? undefined : positionOf({ kind: found.kind, row }, sort);
      const inPage = position !== undefined
        && (window.after === undefined || positionCompare(position, window.after, sort) > 0)
        && (window.through === undefined || positionCompare(position, window.through, sort) <= 0);
      const belongs = found !== undefined && row !== undefined && inPage
        && takesPart(list, found.kind, query) && matches(list, found.row, query);
      if (belongs) {
        const type = ids.has(key) ? 'changed' : 'added';
        ids.add(key);
        send(uri, { type: `${scheme}/${type}`, ...row }, held, client);
      }
      else if (ids.has(key)) {
        ids.delete(key);
        send(uri, { type: `${scheme}/removed`, id, ...(instance === undefined ? {} : { instance }) }, held, client);
      }
    };
    for (const uri of active) {
      const ids = shown.get(uri);
      if (ids === undefined) continue;
      let asked: Asked;
      try { asked = askedAt(uri); }
      catch { continue; }
      change(uri, asked.query, ids, pageWindow.get(uri) ?? {});
    }
    for (const read of reading) {
      if (read.deliver === undefined) read.changes.set(key, change);
      else read.deliver(change);
    }
  };

  /** The instances a reader may read, of every kind, as a snapshot lists them. */
  const instancesFor = (reader: Principal | undefined): { id: string; title: string; kind: string; owner?: string }[] =>
    list.instances !== true ? [] : kinds().flatMap((kind) => instancesOf(kind, reader).map((one) => ({ ...one!, kind: kind.name })));

  /**
   * Tell one URI what an instance that came or went means there, inside that
   * URI's page window: `added` for each of its rows that belongs there,
   * `removed` for each row it was sent of an instance that went.
   */
  const tellInstanceMove = async (kind: ServedListKind, id: string, present: boolean, uri: string, ids: Set<string>, query: ListQuery, window: PageWindow, client?: string): Promise<void> => {
    const instance = kind.instances?.get(id);
    if (!present) {
      for (const key of [...ids]) {
        if (!key.startsWith(`${id}/`)) continue;
        ids.delete(key);
        send(uri, { type: `${scheme}/removed`, id: key.slice(id.length + 1), instance: id }, undefined, client);
      }
      return;
    }
    if (instance === undefined || !takesPart(list, kind, query)) return;
    if (query.instances !== undefined && query.instances.length > 0 && !query.instances.includes(id)) return;
    let rows: readonly ListRow[];
    try {
      const answer = await kind.rows.list(query, id, undefined);
      rows = Array.isArray(answer) ? answer : answer.rows;
    }
    catch (error) {
      warn(kind, `kind ${kind.name} could not list its rows of ${list.name} in ${id}: ${reason(error)}`);
      return;
    }
    const sort = query.sort ?? list.defaultSort;
    for (const row of rows) {
      const held = { ...row, instance: id };
      const placed = { kind, row: served(kind, held) };
      const position = positionOf(placed, sort);
      const inPage = (window.after === undefined || positionCompare(position, window.after, sort) > 0)
        && (window.through === undefined || positionCompare(position, window.through, sort) <= 0);
      if (!inPage || !matches(list, held, query)) continue;
      ids.add(`${id}/${row.id}`);
      send(uri, { type: `${scheme}/added`, ...placed.row }, instance, client);
    }
  };

  /**
   * An instance came or went: each watched URI is told the instances and the
   * rows that means there, and a URI whose rows are still being read keeps the
   * move for its own answer, told against that page.
   */
  const instanceMoved = async (kind: ServedListKind, id: string, present: boolean): Promise<void> => {
    const active = new Set(watched());
    // Reads still to answer, taken before the first await: one that ends during
    // the tells below must still keep this move for its own answer.
    const reading = [...opening].filter(({ uri }) => !active.has(uri));
    for (const uri of active) {
      const ids = shown.get(uri)!;
      // Each subscriber is told the instances they may read.
      for (const one of servedChannel.subscribers?.(uri) ?? []) {
        servedChannel.publish?.(uri, { type: `${scheme}/instances`, instances: instancesFor(one.reader) }, { to: one.client, visible: (reader) => reader?.id === one.reader?.id });
      }
      let asked: Asked;
      try { asked = askedAt(uri); }
      catch { continue; }
      await tellInstanceMove(kind, id, present, uri, ids, asked.query, pageWindow.get(uri) ?? {});
    }
    const move = { kind, id, present };
    for (const read of reading) {
      if (read.deliverMove === undefined) read.moves.set(`${kind.name}/${id}`, move);
      else read.deliverMove(move);
    }
  };

  /** Tell each watched URI what the list's operations are now. */
  const publishOperations = (): void => {
    const action = { type: `${scheme}/operations`, operations: operations() };
    for (const uri of watched()) send(uri, action);
  };

  /** Point each kind's `changed` at this channel. */
  const wire = (): void => {
    for (const kind of kinds()) {
      kind.changed = (instance, id) => {
        const key = list.instances === true && instance !== undefined ? `${instance}/${id}` : id;
        void changed(key).catch((error: unknown) => { onProblem(`list ${list.name} could not send ${key}: ${reason(error)}`); });
      };
      kind.acceptsInstances = list.instances === true;
      kind.instancesChanged = (id, present) => {
        void instanceMoved(kind, id, present).catch((error: unknown) => { onProblem(`list ${list.name} could not send instance ${id}: ${reason(error)}`); });
      };
      kind.processChanged = (id) => { processes?.changed(list.channel, kind.name, id); };
    }
    for (const added of list.operations ?? []) {
      added.processChanged = (id) => { processes?.changed(list.channel, added.owner, id); };
    }
  };
  wire();

  /**
   * One operation in a reader's locale. A kind's create is its title and
   * description from its plugin's catalogs; update and remove are the host's
   * words at `operations.list`, with the kind's title in the question; a
   * kind's own operation and an added one are read at `operations.<id>` in
   * the catalogs of the plugin that wrote it. A word no catalog has stays
   * English.
   */
  const inLocale = (operation: Operation, locale: string | undefined, kind: ServedListKind | undefined, added: ServedListOperation | undefined): Operation => {
    if (locale === undefined) return operation;
    const name = operation.id.slice(operation.id.indexOf('/') + 1);
    const words = (path: readonly string[], catalogs: readonly (Catalogs | undefined)[]): Operation => ({
      ...operation,
      ...(operation.label === undefined ? {} : { label: translated([...path, 'label'], operation.label, locale, ...catalogs) }),
      ...(operation.description === undefined ? {} : { description: translated([...path, 'description'], operation.description, locale, ...catalogs) }),
      ...(operation.confirmation === undefined ? {} : { confirmation: translated([...path, 'confirmation'], operation.confirmation, locale, ...catalogs) }),
    });
    if (added !== undefined) return words(['operations', added.operation.id], [added.catalogs]);
    if (kind === undefined) return operation;
    const title = translated(['kinds', kind.name, 'title'], kind.title, locale, kind.catalogs);
    if (name === 'create') {
      const description = kind.description === undefined ? undefined : translated(['kinds', kind.name, 'description'], kind.description, locale, kind.catalogs);
      return { ...operation, label: title, ...(description === undefined ? {} : { description }) };
    }
    if (name === 'update' || name === 'remove') {
      const said = words(['operations', 'list', name], [HOST_CATALOGS]);
      if (name !== 'remove') return said;
      const question = translated(['operations', 'list', 'remove', 'confirmation'], 'Remove this {kind}?', locale, HOST_CATALOGS);
      return { ...said, confirmation: question.replace('{kind}', title.toLowerCase()) };
    }
    return words(['operations', name], [kind.catalogs]);
  };

  /**
   * What runs an operation id: a kind's own, an operation a plugin added onto
   * that kind, or one added onto the list, by the part before the slash.
   */
  const operationOf = (operation: ChannelOperation): { kind?: ServedListKind; added?: ServedListOperation; name: string } => {
    const at = operation.id.indexOf('/');
    const prefix = operation.id.slice(0, at);
    const name = operation.id.slice(at + 1);
    const kind = list.kinds[prefix];
    if (kind !== undefined) {
      const added = addedOnto(kind).find((one) => one.operation.id === name);
      return added === undefined ? { kind, name } : { kind, added, name };
    }
    const added = addedOnList().find((one) => one.owner === prefix && one.operation.id === name);
    if (added === undefined) throw new RpcError(INVALID_PARAMS, `No kind ${prefix} in list ${list.name}`);
    return { added, name };
  };

  const channel: PluginChannel = {
    grant: `${list.name}:get` as Grant,
    describe: () => ({ title: list.title, ...(list.description === undefined ? {} : { description: list.description }) }),
    listOperations: (locale) => addedOnList().map((added) => inLocale(listOperation(added), locale, undefined, added))
      .map(({ status: _status, error: _error, kind: _kind, offered: _offered, ...rest }) => rest),
    filters: () => (list.filters ?? []).map(({ field, type, channel }) => ({ field, type, ...(type === 'uri' && channel !== undefined ? { channel } : {}) })),
    kinds: (locale) => Object.fromEntries(kinds().map((kind) => {
      const description = kind.description === undefined ? undefined : translated(['kinds', kind.name, 'description'], kind.description, locale, kind.catalogs);
      return [kind.name, {
        title: translated(['kinds', kind.name, 'title'], kind.title, locale, kind.catalogs),
        ...(description === undefined ? {} : { description }),
        ...(kind.icon === undefined ? {} : { icon: kind.icon }),
        schema: kind.schema,
        operations: operations().filter((one) => one.kind === kind.name)
          .map((one) => inLocale(one, locale, kind, addedOnto(kind).find((added) => `${kind.name}/${added.operation.id}` === one.id)))
          .map(({ status: _status, error: _error, kind: _kind, offered: _offered, ...rest }) => rest),
      }];
    })),
    snapshot: async (uri, reader, client) => {
      const asked = askedAt(uri);
      const size = asked.size;
      if (asked.query.projectedSearch !== undefined && size !== undefined) return projectedPage(asked.query, size, reader);
      const read: OpeningList = { uri, changes: new Map(), moves: new Map() };
      opening.add(read);
      try {
        const fetched = await rowsOf(asked.query, reader, size === undefined ? undefined : { size, positions: asked.positions });
        const sort = asked.query.sort ?? list.defaultSort;
        const after = asked.after;
        const placed = fetched.rows;
        const rest = after === undefined
          ? placed
          : placed.filter((one) => positionCompare(positionOf(one, sort), after, sort) > 0);
        const page = size === undefined ? rest : rest.slice(0, size);
        const more = size !== undefined && rest.length > size;
        const through = more ? positionOf(page[page.length - 1]!, sort) : undefined;
        const window: PageWindow = {
          ...(after === undefined ? {} : { after }),
          ...(through === undefined ? {} : { through }),
        };
        if (size === undefined) pageWindow.delete(uri);
        else pageWindow.set(uri, window);
        // The rows are added to what was sent there rather than replacing it: a
        // read that answers late must not take away a row a quicker read put in.
        const ids = shown.get(uri) ?? new Set<string>();
        for (const one of page) ids.add(keyOf(one.row));
        shown.set(uri, ids);
        // Replay to this reader after the snapshot's mark, including reads of a changed row still in flight.
        read.deliver = (change) => change(uri, asked.query, ids, window, client);
        for (const change of read.changes.values()) read.deliver(change);
        read.deliverMove = (move) => void tellInstanceMove(move.kind, move.id, move.present, uri, ids, asked.query, window, client)
          .catch((error: unknown) => { onProblem(`list ${list.name} could not send instance ${move.id}: ${reason(error)}`); });
        for (const move of read.moves.values()) read.deliverMove(move);
        return {
          records: page.map(({ kind, row }) => served(kind, row)),
          ...(more ? { nextCursor: mintCursor(cursorKey, list, asked.query, size, through, nextPositions(fetched.sources, page, asked.positions, sort)) } : {}),
          ...(list.instances === true ? { instances: instancesFor(reader) } : {}),
          operations: operationStatuses(),
        };
      }
      finally {
        opening.delete(read);
        read.changes.clear();
        read.moves.clear();
      }
    },
    operations: {
      operations: () => operations(),
      offers: async (target, operationId, reader) => {
        const found = await find(target, reader);
        return found !== undefined && offersOf(found.kind, found.row).includes(operationId);
      },
      begin: (operationId, target) => {
        if (target === undefined) {
          listed.set(operationId, { status: 'running' });
          publishOperations();
          return;
        }
        running.set(target, { id: operationId, status: 'running' });
        void changed(target);
      },
      settle: (operationId, target, error) => {
        if (target === undefined) {
          listed.set(operationId, error === undefined ? { status: 'idle' } : { status: 'error', error });
          publishOperations();
          return;
        }
        running.set(target, { id: operationId, status: error === undefined ? 'idle' : 'error', ...(error === undefined ? {} : { error }) });
        void changed(target);
      },
      run: async (operation, target, input, reader) => {
        const { kind, added, name } = operationOf(operation);
        const found = target === undefined ? undefined : await find(target, reader);
        if (target !== undefined && found === undefined) throw absentResource(list.name, `${list.name}://${target}`);
        // An added operation runs the adding plugin's invoke, and its processes are that plugin's.
        if (added !== undefined) {
          if (added.operation.long === true && processes !== undefined) {
            return { process: processes.start(list, added.owner, async (work) => { await added.invoke(found?.row, input, work); }) };
          }
          await added.invoke(found?.row, input);
          if (target === undefined) return {};
          const after = await find(target, reader);
          return after === undefined ? {} : served(after.kind, after.row);
        }
        // A runtime row starts as a process, and stops by its abort and the kind's stop.
        if (kind!.class === 'runtime' && (name === 'start' || name === 'stop') && found !== undefined) {
          const rowKey = keyOf(found.row);
          const key = runKey(kind!, rowKey);
          if (name === 'start') {
            if (processes === undefined) throw new RpcError(INVALID_PARAMS, `${list.name} cannot run processes on this host`);
            const row = found.row;
            const uri = processes.start(list, kind!.name, async (work) => { await kind!.start!(row, work); }, () => { void changed(rowKey); });
            runs.set(key, uri);
            void changed(rowKey);
            return { process: uri };
          }
          const uri = runs.get(key);
          if (uri !== undefined) processes?.abort(uri);
          await kind!.stop!(found.row);
          void changed(rowKey);
          return {};
        }
        // A field the kind says is live is the process's to set, never a form's.
        if ((name === 'create' || name === 'update') && input !== undefined) {
          const live = liveFields(kind!).filter((field) => field in input);
          if (live.length > 0) throw new RpcError(INVALID_PARAMS, `${live.join(', ')} ${live.length === 1 ? 'is' : 'are'} live, set by what runs; a ${name} may not write ${live.length === 1 ? 'it' : 'them'}`);
        }
        // A long call answers with its process at once; its work runs in it.
        if (kind!.operations?.find((one) => one.id === name)?.long === true && processes !== undefined) {
          const process = processes.start(list, kind!.name, async (work) => { await kind!.invoke(name, found?.row, input, work); });
          return { process };
        }
        const made = await kind!.invoke(name, found?.row, input);
        // In an instance list a create answers its row as `<instance>/<id>`, as the row is named.
        const id = typeof made === 'string' && made !== '' ? made : target;
        if (id === undefined) return {};
        const after = await find(id, reader);
        return after === undefined ? {} : served(after.kind, after.row);
      },
    },
  };
  servedChannel.channel = channel;

  const provider: ResourceProvider = {
    describe: () => ({ title: list.title, ...(list.description === undefined ? {} : { description: list.description }) }),
    read: async (uri: string, _wanted?: string, reader?: Principal): Promise<Read> => {
      const key = uri.slice(`${list.name}://`.length).replace(/^\/+/, '');
      if (key === '' || (list.instances !== true && key.includes('/'))) throw absentResource(list.name, uri);
      const found = await find(key, reader);
      if (found === undefined) throw absentResource(list.name, uri);
      return asFile(JSON.stringify(served(found.kind, found.row), null, 2));
    },
  };

  const update = (next: ServedList): void => {
    list = next;
    servedChannel.by = next.by;
    wire();
  };

  const close = async (): Promise<void> => {
    for (const kind of kinds()) {
      if (kind.class !== 'runtime') continue;
      for (const [key, uri] of runs) {
        if (!key.startsWith(`${kind.name} `) || !runsNow(kind, key.slice(kind.name.length + 1))) continue;
        processes?.abort(uri);
        const row = await find(key.slice(kind.name.length + 1), undefined);
        if (row !== undefined) await Promise.resolve(kind.stop?.(row.row)).catch((error: unknown) => { warn(kind, `kind ${kind.name} could not stop ${row.row.id}: ${reason(error)}`); });
      }
    }
  };

  return { served: servedChannel, provider, update, close };
}

/** The lists served over one base, by name, kept from one fold to the next. */
const servings = new WeakMap<object, Map<string, ListServing>>();

/**
 * The list served for `list.name` over `base`: the one an earlier fold over
 * the same base built, handed the list again, or a new one. A list that moved
 * to another channel is a new one.
 */
export function servedList(base: object, list: ServedList, onProblem?: (message: string) => void, processes?: ProcessesServing): ListServing {
  let held = servings.get(base);
  if (held === undefined) {
    held = new Map();
    servings.set(base, held);
  }
  const before = held.get(list.name);
  if (before !== undefined && before.served.scheme === list.channel) {
    before.update(list);
    return before;
  }
  const made = listChannel(list, onProblem, processes);
  held.set(list.name, made);
  return made;
}
