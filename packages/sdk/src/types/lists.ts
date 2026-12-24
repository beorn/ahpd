/**
 * A list a plugin declares and the kinds any plugin adds to it.
 *
 * A list is what every row in it shares, whatever its kind: the scheme of one
 * row, the channel a client subscribes to, the words a client shows, and the
 * filters and sorts a query may name. A kind is one type of record in a list,
 * with its own schema and verbs, and it keeps its own rows: the host keeps the
 * list's structure and asks the kinds for every row, and keeps none.
 *
 * This is step 1 of `.project/briefs/a-list-and-its-kinds.md`: a list with no
 * instances and no paging, and kinds of class `data`.
 */

import type { Catalogs } from '../i18n.js';
import type { KindOperation } from './kinds.js';
import type { Principal } from './users.js';

/**
 * How a filter matches a kind's field.
 *
 * `enum` matches a field with `enum`, `value` matches a scalar field
 * (`string`, `number`, or `integer`) through the same equality matcher as
 * `enum` (differing only in schema validation; hh #44322), and `boolean`
 * matches a `boolean` field. `any` matches a field that holds several values
 * (an `array`): a row matches when any one of its values is among those asked,
 * so a row listed in two places answers a query for either (hh #42498). Each
 * values filter (`enum`, `value`, `any`) accepts at most 100 values per query.
 * `range` and `uri` are named so a declaration reads as the brief writes it;
 * they are refused until the step that builds them.
 */
export type ListFilterType = 'enum' | 'value' | 'any' | 'range' | 'uri' | 'boolean';

/** The largest page a list may declare. */
export const LIST_PAGE_MOST = 1000;

/** One filter of a list: the field a query names, and how a kind's field matches it. */
export interface ListFilter {
  /** The field's name in a query and in each kind's schema. */
  field: string;
  type: ListFilterType;
  /** For a `uri` filter, the channel its picker lists. */
  channel?: string;
}

/**
 * Where a client's navigation places a list's shortcut by default when it has no
 * dedicated built-in slot:
 * - `'primary'`: top/main activity bar alongside everyday workspaces (e.g. Contacts, Inbox).
 * - `'secondary'`: bottom/secondary activity bar alongside builders & resources (default, e.g. Flows).
 * - `'manage'`: inside the settings / Manage menu alongside host admin lists (Tunnels, Clients, Users, Teams).
 */
export type ListPlacement = 'primary' | 'secondary' | 'manage';

/** How a client maps row fields into list-item slots when drawing a list generically. */
export interface ListDisplay {
  /** Optional layout hint, such as `'list'` (default) or `'inbox'`. */
  layout?: string;
  /** Optional default navigation placement hint (`'primary'`, `'secondary'`, or `'manage'`). */
  placement?: ListPlacement;
  /** Field name for the row's primary title. */
  title?: string;
  /** Field name for the row's secondary preview / subtitle. */
  subtitle?: string;
  /** Field name for the row's ISO timestamp. */
  timestamp?: string;
  /** Field name for a pill/badge (such as status or mode). */
  badge?: string;
  /** Field name for a numeric counter badge (such as unreadCount). */
  counter?: string;
  /** Field name for a small icon / platform hint. */
  icon?: string;
  /** Additional field names surfaced as row metadata. */
  meta?: string[];
}

/** What clicking a row in a list opens in a client. */
export interface ListOpen {
  /** `'detail'` (default schema detail page) or `'session'` (open a host session URI as a chat). */
  kind: 'detail' | 'session';
  /** For `'session'`, the field on the row record that holds the session URI (defaults to `'sessionUri'`). */
  field?: string;
}

/** What `registerList` is given. */
export interface ListDeclaration {
  /** The scheme of one row, `<name>://<id>`, and the subject of the list's grants. */
  name: string;
  /** The list's channel scheme, such as `x-ahpd-todos`, so the list is `x-ahpd-todos://`. */
  channel: string;
  /** What a client shows for the list. */
  title: string;
  description?: string;
  icon?: string;
  /**
   * Whether a row comes from one of several instances of its kind, such as
   * one Desk connector each. A row is then `<name>://<instance>/<id>`, and a
   * reader sees the rows of the instances whose owner lets them in.
   */
  instances?: boolean;
  /** The filters a query may set, in the order a client draws them. */
  filters?: ListFilter[];
  /** The fields a free-text search reads, as `?search=`. */
  search?: string[];
  /** The fields a client may sort by. */
  sorts?: string[];
  /** The order with none asked: a field of `sorts`, with `-` for descending. */
  defaultSort?: string;
  /** Optional display hints so any client can render rows meaningfully without list-specific code. */
  display?: ListDisplay;
  /** Optional click target for rows (default: schema detail page). */
  open?: ListOpen;
  /**
   * The default and maximum page size. A snapshot answers one page and a
   * `nextCursor` while rows remain. A client can request a smaller `limit`
   * and sends back the cursor with the same limit. A cursor is opaque and
   * expires when this list is reopened on another host or after a restart.
   * A list without a page declaration answers every matching row.
   */
  page?: { size: number };
  /** One kind serves an exact projected page from its own row store. */
  readonly projectedSearch?: true;
}

/**
 * What a query of a list asks of each kind: the filters set, by field, each
 * with the values any of which a row may have; the free text; and the sort,
 * with `-` for descending.
 */
export interface ListQuery {
  filters: Record<string, string[]>;
  /** In an instance list, the instances asked for; the host asks each kind once per instance, so a kind may leave this unread. */
  instances?: string[];
  search?: string;
  sort?: string;
  /** An admitted projection asks for distinct owners or matches its visible owner keys. */
  readonly projectedSearch?:
    | { readonly mode: 'owners'; readonly scope: string }
    | {
      readonly mode: 'match';
      readonly text: string;
      readonly filter: Readonly<Record<string, readonly string[]>>;
      readonly matchingOwners: readonly string[];
      readonly scope: string;
    };
  /**
   * The page asked for when the list declares one: at most `size` rows after
   * `after` in the query's order. A kind that keeps its rows elsewhere pages
   * at its source with it. Apply the query's filters before limiting rows.
   * Order numbers numerically and text by code unit, with missing values
   * last in ascending order. Break ties by id in code-unit order regardless
   * of sort direction, and return rows strictly after `after`. An in-memory
   * kind can return all its rows and let the host filter, order and page them.
   */
  page?: { size: number; after?: { value?: unknown; id: string }; readonly cursor?: string };
}

/** One row as a kind answers it: its id, who made it, and the fields of the kind's schema. */
export interface ListRow {
  /** The row's slug, so its URI is `<name>://<id>`. */
  id: string;
  /** Who made it: `user:<id>`, a team or the host. */
  owner?: string;
  /** The fields of the kind's schema, and only those. */
  record: Record<string, unknown>;
  /** In an instance list, the instance it comes from. The host sets it on the row it hands `invoke`, `start` and `stop`. */
  instance?: string;
}

/** One instance of a kind: a connector, a machine, an account. */
export interface ListInstance {
  /** Its id, with no slash: the part of a row's URI before the row's own id. */
  id: string;
  /** What a client shows for it. */
  title: string;
  /** Whose it is: `host`, `team:<team>` or `user:<id>`. Absent, a reader of the list reads it. */
  owner?: string;
}

/**
 * Where a kind's rows are.
 *
 * `list` answers the rows a query asks for, filtered and sorted by the kind,
 * and `read` answers one row, or nothing for an id the kind does not hold.
 * `instance` is undefined until instances are built. `reader` is the person
 * asking, so a kind may answer only what they may read.
 */
type ListAnswer = ListRow[] | {
  readonly rows: readonly ListRow[];
  /** Exact count for a projected query, including its other pages. */
  readonly total?: number;
  /** The source's continuation, bound to the query, position, scope and generation. A smaller page can continue there. */
  readonly nextCursor?: string;
};

export interface ListRows {
  list(query: ListQuery, instance: string | undefined, reader: Principal | undefined): ListAnswer | Promise<ListAnswer>;
  read(id: string, instance: string | undefined, reader: Principal | undefined): ListRow | undefined | Promise<ListRow | undefined>;
}

/** Which field of a row holds the URI of a row of another list, and the field there that points back. */
export interface ListRelation {
  /** The channel of the other list. */
  channel: string;
  /** The field on the other list that holds this row's URI, where this row points at one. */
  one?: string;
  /** The field on the other list that holds this row's URI, where this row points at many. */
  many?: string;
}

/** What `registerKind` is given. */
export interface ListKind {
  /** The channel of the list it joins, such as `x-ahpd-todos`. */
  channel: string;
  /** Its name, unique in the list, and the part of each operation id before the slash. */
  name: string;
  /** What a client shows for the kind, and the label of its create. */
  title: string;
  description?: string;
  icon?: string;
  /**
   * `data`, a record a person reads and changes, or `runtime`, a record of
   * something that runs, such as a service. A runtime kind gives `start` and
   * `stop`, and a person starts and stops each row; the host never starts one
   * by itself.
   */
  class?: 'data' | 'runtime';
  /** The fields a row has, as JSON Schema with AHP's `enumLabels`. Create and update take it as their form. */
  schema: Record<string, unknown>;
  /** The kind's own verbs, beside the create, update and remove the host lists for every kind. */
  operations?: KindOperation[];
  /** Which fields hold the URI of a row of another list. Kept, and served by a later step. */
  relations?: Record<string, ListRelation>;
  /** Where the kind's rows are. */
  rows: ListRows;
  /**
   * Run one operation on the kind: `create`, `update`, `remove` or one of its
   * own, by the id after the kind's name.
   *
   * `row` is the row it was pointed at, read with `rows.read`, and undefined
   * for an operation on the list as a whole, such as `create`. `input` is what
   * the host checked against the schema. A create answers the id of the row it
   * made, so the host can answer the caller with it: in a list with instances,
   * `<instance>/<id>`. A throw fails the call
   * with its message. A row that changed is said with the handle's `changed`.
   */
  invoke(
    operation: string,
    row: ListRow | undefined,
    input?: Record<string, unknown>,
    process?: ProcessWork,
  ): string | void | Promise<string | void>;
  /**
   * The processes the kind ran or runs: a service it started, a deploy, a CI
   * job. The kind answers them from where the work lives - its own store, the
   * system that runs it, the CI's API - and the host keeps none. Required
   * when an operation is `long`.
   */
  processes?: ListProcesses;
  /**
   * Run one row of a runtime kind, as a process: answer when what runs ends,
   * such as when the service exits, and stop when `process.signal` aborts.
   * The kind keeps the process under `process.id`.
   */
  start?(row: ListRow, process: ProcessWork): void | Promise<void>;
  /** Bring one running row of a runtime kind down, such as `systemctl stop`. Called beside the abort of its process. */
  stop?(row: ListRow): void | Promise<void>;
}

/** How a process is going: `running` is a resting state for a service and a passing one for a job. */
export type ProcessLifecycle = 'pending' | 'running' | 'completed' | 'failed' | 'stopped';

/** One process as a kind answers it. */
export interface ListProcess {
  /** Its id, unique in its kind, so its URI is `x-ahpd-processes://<channel>/<kind>/<id>`. */
  id: string;
  /** What a client shows for it. */
  title?: string;
  /** The row it runs for, and the operation that started it, where it has them. */
  origin?: { row?: string; operation?: string };
  lifecycle: ProcessLifecycle;
  /** When it started and ended, as ISO dates. */
  startedAt?: string;
  endedAt?: string;
  /** How far it is, from 0 to 1, where it knows. */
  progress?: number;
  /** Its log lines so far, or the last of them. */
  log?: string[];
  /** Why it failed. */
  error?: string;
}

/** Where a kind's processes are. */
export interface ListProcesses {
  /** Every process the reader may see, newest first. */
  list(reader: Principal | undefined): ListProcess[] | Promise<ListProcess[]>;
  /** One process, or nothing for an id the kind does not hold. */
  read(id: string, reader: Principal | undefined): ListProcess | undefined | Promise<ListProcess | undefined>;
  /** Stop one process the host did not start, such as a CI job. Absent, only a process the host runs can stop. */
  stop?(id: string): void | Promise<void>;
}

/** What one report of a running process says; each part is relayed to the process's subscribers. */
export interface ProcessReport {
  lifecycle?: ProcessLifecycle;
  progress?: number;
  /** One log line. */
  line?: string;
  error?: string;
}

/**
 * What a long operation's `invoke` is handed: the id the host gave its
 * process, a report the host relays to subscribers, and a signal a stop
 * aborts. The kind keeps the process itself, so a read answers it later.
 */
export interface ProcessWork {
  id: string;
  report(report: ProcessReport): void;
  signal: AbortSignal;
}

/** What `registerKind` answers: how the kind tells the host a row changed. */
export interface ListKindHandle {
  /**
   * Say one row changed, was made or was removed. The host reads it again with
   * `rows.read` and tells the list's subscribers. `instance` is undefined until
   * instances are built.
   */
  changed(instance: string | undefined, id: string): void;
  /** Say one process changed, started or ended. The host reads it again with `processes.read` and tells its subscribers. */
  processChanged(id: string): void;
  /** Add an instance of the kind, in a list with `instances`, or change one already added. */
  addInstance(instance: ListInstance): void;
  /** Remove an instance of the kind; its rows leave the list. */
  removeInstance(id: string): void;
}

/**
 * What `registerOperation` is given: an operation a plugin adds onto kinds of
 * a list that other plugins registered, or onto the list as a whole.
 */
export interface ListOperation {
  /** The channel of the list, such as `x-ahpd-services`. */
  channel: string;
  /** The kinds it lands on, each under its own id `<kind>/<operation>`. Absent, it is on the list as a whole, as `<plugin>/<operation>`. */
  kinds?: string[];
  /** The operation, as a kind's own is declared. Its `offered` narrows it to some rows. */
  operation: KindOperation;
  /** Run it on the row it was pointed at, or on the list when it has none. A long one gets its process. */
  invoke(row: ListRow | undefined, input?: Record<string, unknown>, process?: ProcessWork): void | Promise<void>;
  /** The processes it ran, which this plugin keeps. Required when the operation is long. */
  processes?: ListProcesses;
}

/** What `registerOperation` answers: how the plugin tells the host one of its processes changed. */
export interface ListOperationHandle {
  processChanged(id: string): void;
}

/** One added operation as the fold keeps it. */
export interface ServedListOperation extends ListOperation {
  /** The plugin that added it. */
  by: string;
  /** The plugin's name without its scope, which names a list operation and the plugin's processes. */
  owner: string;
  /** The kinds it landed on, after the fold left out a kind whose own id it takes. */
  onto?: string[];
  /** A warning on the plugin's row. */
  problem?: (line: string) => void;
  /** The catalogs of that plugin, where the operation's words are translated. */
  catalogs?: Catalogs;
  /** Set by the host: how a `processChanged` reaches the channel of processes. */
  processChanged?: (id: string) => void;
}

/** One `registerList` as the fold keeps it, with the plugin that declared it. */
export interface ServedListDeclaration extends ListDeclaration {
  by: string;
}

/** One kind as the fold keeps it, with the plugin that registered it and the handle's target. */
export interface ServedListKind extends ListKind {
  by: string;
  /** Set by the list channel once a host serves it: how a `changed` reaches it. */
  changed?: (instance: string | undefined, id: string) => void;
  /** Set by the list channel once a host serves it: how a `processChanged` reaches it. */
  processChanged?: (id: string) => void;
  /** The instances the kind added, by id. */
  instances?: Map<string, ListInstance>;
  /** Set by the list channel: whether its list takes instances. */
  acceptsInstances?: boolean;
  /** Set by the list channel: how an instance that came or went reaches it. */
  instancesChanged?: (id: string, present: boolean) => void;
  /** A warning on the row of the plugin that registered it, for a kind that failed to answer. */
  problem?: (line: string) => void;
  /** The catalogs of that plugin, where the kind's words and its own operations are translated. */
  catalogs?: Catalogs;
}

/** One list as the fold joins it: the first declaration's words, every declaration's filters and sorts, and its kinds by name. */
export interface ServedList extends ListDeclaration {
  /** The plugin whose declaration loaded first. */
  by: string;
  /** The plugins that declared it, in load order. */
  declaredBy: string[];
  /** The kinds in it, by name. */
  kinds: Record<string, ServedListKind>;
  /** The operations other plugins added onto its kinds or onto it. */
  operations?: ServedListOperation[];
}
