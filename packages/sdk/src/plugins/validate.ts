/**
 * Checking what a plugin registered before the host is allowed to see it.
 *
 * TypeScript does not survive to runtime and a plugin may be JavaScript, so a
 * type signature is what an author reads and not what the daemon can rely on.
 * A value written by `apply` is the one thing in `HostOptions` the daemon did
 * not write itself, and this is the boundary where it is checked: the required
 * members the contract names have to be there and be the right kind of thing,
 * and a member that is present must be too.
 *
 * The check is hand-written, a `typeof` test per member, because ahpd has no
 * runtime dependency and the contracts are TypeScript interfaces rather than
 * schemas. A failure throws one message naming the plugin, the method and the
 * member, which the loader's `try` around `apply` reports and discards, so a
 * bad registration never reaches `createHost`. Nothing optional is checked
 * away: a port with its write half left off, a read-only `resources` and an
 * `Agent` with no `probe` are all valid.
 */

import type { StartSession } from '../types/automations.js';
import type { ChatRequest, PluginContracts, PortKey, SessionRequest } from '../types/plugin.js';
import type { Owner } from '../types/usage.js';
import type { ChannelOperation } from '../types/kinds.js';
import { LIST_PAGE_MOST } from '../types/lists.js';
import { SUBJECTS, grantProblem, isGrant, isOperationWord } from '../access/users.js';
import { isSecret, secretFields } from '../channels/owners.js';
import { RECORD_SLUG, isRecordSlug } from '../resources/records.js';
import { schemaGaps, type SchemaGap } from './schemagaps.js';
import { VIEW_SURFACES } from './view.js';

/**
 * The one message shape every check reports through.
 *
 * One shape, because a reader of the daemon log has to tell a plugin's mistake
 * from the host's: it names the plugin, the method it called, the member that
 * failed and what was expected there.
 */
export const miss = (by: string, method: string, member: string, expected: string): string =>
  `plugin ${by}: ${method} needs ${member} to be ${expected}`;

/** What a member is expected to be, in the few kinds a contract names. */
type Kind = 'function' | 'object' | 'string' | 'boolean' | 'array';

/**
 * One schema a registration gave, and the gaps the walk found in it.
 *
 * A check answers these beside its own result rather than writing them out:
 * the schema's gaps are a problem line and never a refusal, and only the
 * caller knows where the line goes. `where` names the schema the way the line
 * reads, such as `engine claude` or `adapter slack capability send input`.
 */
export interface CheckedSchema {
  where: string;
  gaps: SchemaGap[];
}

/**
 * The gaps in one schema, or none when asking for it throws.
 *
 * A backend's `schema()` is asked here because the form it answers is one a
 * client draws. A schema that throws while being built is that backend's
 * problem to report when it is used, not a reason to refuse the load.
 */
const gapsOf = (read: () => unknown): SchemaGap[] => {
  try {
    return schemaProblems(read());
  }
  catch {
    return [];
  }
};

/** The reason a vault field marked `writeOnly` gives at load. */
const WRITEOUT_IN_VAULT = 'writeOnly kept in the vault; mark it secret';

/** The reason a nested `writeOnly` field gives, where only a top-level field is kept in the vault. */
const WRITEOUT_NESTED = 'writeOnly below the top stays in the record, masked; only a top-level field is kept in the vault';

/** One path below another, with a dot only when there is a parent. */
const under = (base: string, tail: string): string => (base === '' ? tail : `${base}.${tail}`);

/**
 * Every node of a schema that says `writeOnly` and nothing about `secret`.
 *
 * A vault field says `secret: true`, and the host keeps reading `writeOnly` as
 * one so a plugin written before the keyword keeps its secrets out of the
 * record. The line here is what tells such a plugin to mark the field; it never
 * refuses the load. The walk follows `properties`, `additionalProperties` and
 * `items` as `secretPaths` does, and names a map's key and a list's item by the
 * schema rather than by a value, so one line names every such field a form
 * draws. A node that says `secret: false` is not one: the plugin has said the
 * value stays in the record.
 */
const writeOnlyGaps = (schema: unknown, topLevel = false): SchemaGap[] => {
  const gaps: SchemaGap[] = [];
  // A schema built in code may hold itself, so a node is not walked again inside itself.
  const walking = new Set<object>();
  // `top` is a property of the schema itself: with `topLevel`, the only place a
  // vault field is kept.
  const walk = (node: unknown, path: string, top: boolean): void => {
    if (typeof node !== 'object' || node === null || Array.isArray(node)) return;
    if (walking.has(node)) return;
    walking.add(node);
    const held = node as Record<string, unknown>;
    if (held['writeOnly'] === true && held['secret'] === undefined) {
      gaps.push({ path, reason: topLevel && !top ? WRITEOUT_NESTED : WRITEOUT_IN_VAULT });
    }
    const properties = held['properties'];
    if (typeof properties === 'object' && properties !== null && !Array.isArray(properties)) {
      for (const [key, one] of Object.entries(properties)) walk(one, under(path, key), path === '');
    }
    walk(held['additionalProperties'], under(path, '*'), false);
    walk(held['items'], under(path, 'items'), false);
    walking.delete(node);
  };
  walk(schema, '', false);
  return gaps;
};

/**
 * The gaps one schema gives: the values it leaves unnamed, and the vault fields it marks `writeOnly`.
 *
 * `topLevel` is for a schema whose vault fields are its own properties only,
 * as an adapter's and a tunnel kind's are.
 */
const schemaProblems = (schema: unknown, topLevel = false): SchemaGap[] =>
  [...schemaGaps(schema), ...writeOnlyGaps(schema, topLevel)];

/** Whether a value is that kind. Arrays are not objects and `null` is neither. */
const right = (value: unknown, expected: Kind): boolean => {
  if (expected === 'array') return Array.isArray(value);
  if (expected === 'object') return typeof value === 'object' && value !== null && !Array.isArray(value);
  return typeof value === expected;
};

/** Say the member is a non-empty string, or where it was not. */
const stringy = (object: Record<string, unknown>, member: string, by: string, method: string): void => {
  if (typeof object[member] !== 'string' || (object[member] as string).trim() === '') {
    throw new Error(miss(by, method, member, 'a non-empty string'));
  }
};

/** The value as a keyed object, or where it was not one. */
const asObject = (value: unknown, by: string, method: string, member: string): Record<string, unknown> => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(miss(by, method, member, 'an object'));
  }
  return value as Record<string, unknown>;
};

/*
 * The optional members of `Agent`, by the kind each one is declared with.
 *
 * Every optional member present is checked, because "optional" says a plugin
 * may leave it out and not that it may put anything there. `description` is a
 * string and `chats` an object, so "each optional member is a function" was
 * never the rule; the interface is.
 */
const AGENT_OPTIONAL: Record<string, Kind> = {
  description: 'string',
  chats: 'object',
  multipleDirectories: 'boolean',
  runsNested: 'boolean',
  variant: 'boolean',
  protectedResources: 'array',
  probe: 'function',
  machine: 'function',
  directories: 'function',
  list: 'function',
  find: 'function',
  delete: 'function',
  stateFile: 'function',
  endpoints: 'function',
  transcript: 'function',
};

/** Check one `registerAgent` value against `Agent`, and answer its schema's gaps. */
export const checkAgent = (value: unknown, by: string): CheckedSchema[] => {
  const object = asObject(value, by, 'registerAgent', 'agent');
  stringy(object, 'provider', by, 'registerAgent');
  stringy(object, 'displayName', by, 'registerAgent');
  for (const member of ['schema', 'defaults', 'create']) {
    if (typeof object[member] !== 'function') throw new Error(miss(by, 'registerAgent', member, 'a function'));
  }
  for (const [member, expected] of Object.entries(AGENT_OPTIONAL)) {
    if (object[member] === undefined) continue;
    if (!right(object[member], expected)) throw new Error(miss(by, 'registerAgent', member, expected));
  }
  return [{ where: `agent ${object.provider as string}`, gaps: gapsOf(object.schema as () => unknown) }];
};

/*
 * The optional members of `HostTool`. `definition` is checked for the one
 * thing the host reads off it, its `name`; the rest of the tool definition is
 * the protocol's shape and is checked where a session is offered it.
 */
const TOOL_OPTIONAL: Record<string, Kind> = {
  instruction: 'string',
  isEnabledForSession: 'function',
  forSession: 'function',
  deferLoading: 'boolean',
  resourceInputs: 'array',
};

/** Check one `registerTool` value against `HostTool`. */
export const checkTool = (value: unknown, by: string): void => {
  const object = asObject(value, by, 'registerTool', 'tool');
  const definition = asObject(object.definition, by, 'registerTool', 'definition');
  stringy(definition, 'name', by, 'registerTool');
  if (typeof object.run !== 'function') throw new Error(miss(by, 'registerTool', 'run', 'a function'));
  for (const [member, expected] of Object.entries(TOOL_OPTIONAL)) {
    if (object[member] === undefined) continue;
    if (!right(object[member], expected)) throw new Error(miss(by, 'registerTool', member, expected));
  }
};

/**
 * The required members of each port, by kind.
 *
 * Keyed by `PortKey`, so a port added to the union and not to this table is a
 * compile error rather than a registration that goes unchecked. Only the
 * members the interface declares without a `?` are here; everything else is
 * optional and an implementation is free to leave it off.
 */
const PORT_MEMBERS: Record<PortKey, Record<string, Kind>> = {
  resources: { list: 'function', read: 'function', resolve: 'function', complete: 'function' },
  terminals: { create: 'function' },
  changes: { scopes: 'function', state: 'function', summary: 'function' },
  directories: { meta: 'function' },
  worktrees: { repository: 'function', branches: 'function', create: 'function', dirty: 'function', remove: 'function' },
  // `resource` is a value rather than a call, which is why the check is by
  // kind and not "every required member is a function".
  github: { resource: 'object', forBranch: 'function', create: 'function' },
  automations: {
    list: 'function', get: 'function', triggers: 'function', create: 'function', update: 'function',
    remove: 'function', run: 'function', runOf: 'function', runs: 'function',
  },
  sessions: {
    flags: 'function', setFlags: 'function', config: 'function', setConfig: 'function',
    scope: 'function', setScope: 'function', owner: 'function', setOwner: 'function',
    sender: 'function', setSender: 'function', provider: 'function', setProvider: 'function',
    changes: 'function', setChanges: 'function',
    artifacts: 'function', setArtifacts: 'function', pullRequests: 'function', setPullRequests: 'function',
    chatTitle: 'function', setChatTitle: 'function', chatFlags: 'function', setChatFlags: 'function',
    chats: 'function', setChats: 'function', moveChat: 'function',
    sessions: 'function', forget: 'function',
  },
  // Every member of `Diagnostics` is optional, so any object is a diagnostics
  // and there is nothing to demand of one.
  diagnostics: {},
  computers: { how: 'function' },
  containers: { docker: 'function', available: 'function', connect: 'function', send: 'function', disconnect: 'function' },
  usage: { record: 'function', total: 'function', pools: 'function', records: 'function', groups: 'function' },
  policies: { list: 'function', get: 'function', put: 'function', remove: 'function' },
  vault: { get: 'function', set: 'function', delete: 'function', list: 'function' },
  records: { collection: 'function' },
  conversations: { list: 'function', read: 'function', create: 'function', setParticipants: 'function', append: 'function', turns: 'function' },
  // The value is the parser itself rather than an object with members, so the
  // kind is said in `PORT_ITSELF` below and there is nothing to list here.
  commandParser: {},
  queuedMessageWithdrawal: {},
};

/**
 * The ports whose value is itself the thing, rather than an object with
 * members.
 *
 * A function has no members to read, so a port holding one is tested whole.
 */
const PORT_ITSELF: Partial<Record<PortKey, Kind>> = {
  commandParser: 'function',
  queuedMessageWithdrawal: 'function',
};

/** The method each port is reached through, for a message that names what was called. */
export const PORT_METHOD: Record<PortKey, string> = {
  resources: 'registerResources',
  terminals: 'registerTerminals',
  changes: 'registerChanges',
  directories: 'registerDirectories',
  worktrees: 'registerWorktrees',
  github: 'registerGithub',
  automations: 'registerAutomations',
  sessions: 'registerSessions',
  diagnostics: 'registerDiagnostics',
  computers: 'registerComputers',
  containers: 'registerContainers',
  usage: 'registerUsage',
  policies: 'registerPolicies',
  vault: 'registerVault',
  records: 'registerRecords',
  conversations: 'registerConversations',
  commandParser: 'registerCommandParser',
  queuedMessageWithdrawal: 'registerQueuedMessageWithdrawal',
};

/** Check one port registration against the contract its key names. */
export const checkPort = (key: PortKey, value: unknown, by: string): void => {
  const method = PORT_METHOD[key];
  const itself = PORT_ITSELF[key];
  if (itself !== undefined) {
    if (!right(value, itself)) throw new Error(miss(by, method, key, itself));
    return;
  }
  const object = asObject(value, by, method, key);
  for (const [member, expected] of Object.entries(PORT_MEMBERS[key])) {
    if (!right(object[member], expected)) throw new Error(miss(by, method, member, expected));
  }
};

/*
 * The optional members of `ResourceProvider`, by kind. `read` is the one
 * required member and is checked on its own.
 */
const PROVIDER_OPTIONAL: Record<string, Kind> = {
  list: 'function',
  resolve: 'function',
  watch: 'function',
  write: 'function',
  delete: 'function',
  mkdir: 'function',
  move: 'function',
  copy: 'function',
  describe: 'function',
};

/**
 * A scheme, as a URI names one.
 *
 * The shape is the one `why` matches when it reads a scheme out of a URI, and
 * it is checked because the scheme is the key a URI is routed by: a registered
 * scheme no URI can name is a provider nothing can reach.
 */
export const checkScheme = (scheme: unknown, by: string, method = 'registerResourceProvider'): string => {
  if (typeof scheme !== 'string' || !/^[a-zA-Z][\w+.-]*$/.test(scheme)) {
    throw new Error(miss(by, method, 'scheme', 'a URI scheme like computer'));
  }
  return scheme;
};

/**
 * Refuse a registration the plugin's contracts do not list.
 *
 * `contracts` is what the manifest declares under the plural of each kind, and
 * a plugin that declares none is not checked at all, so a plugin written
 * before contracts existed keeps loading. One that declares a list may
 * register only what is in it, and the refusal names the plugin, the kind and
 * the name so the author sees which registration was not written down.
 *
 * The kinds with no name of their own - a plan, a chat preamble, a route, a
 * closer - are held to their key and one entry, because what they register is
 * the entry rather than a name another registration could collide with.
 *
 * An entry may end in `*`, such as `claude-*`, or be `*` alone, for a plugin
 * that takes a name from its options: the first matches any name with that
 * prefix, and the second any name at all.
 */
export const declared = (by: string, contracts: PluginContracts | undefined, kind: string, name?: string): void => {
  if (contracts === undefined) return;
  const listed = contracts[kind];
  if (listed === undefined) {
    throw new Error(miss(by, kind, 'the registration', `a key its contracts declare, contracts.${kind}`));
  }
  if (name === undefined) {
    if (listed.length === 0) throw new Error(miss(by, kind, 'the registration', `one entry in contracts.${kind}`));
    return;
  }
  if (!listed.some((entry) => names(entry, name))) {
    throw new Error(miss(by, kind, name, `a name in contracts.${kind}`));
  }
};

/** Whether one contract entry names `name`, exactly, by a prefix or by `*`. */
const names = (entry: string, name: string): boolean => {
  if (entry === '*') return true;
  if (!entry.endsWith('*')) return entry === name;
  return name.startsWith(entry.slice(0, -1));
};

/** Prefixes no plugin scheme or harness may start with, and why. */
const RESERVED_PREFIXES: readonly (readonly [string, string])[] = [
  ['ahp-', 'ahp- names the protocol\'s own channels'],
  ['ahpd-', 'ahpd- names this host\'s own channels'],
  ['x-', 'x- names a protocol extension'],
];

/** Names a URI or a grant already means on this host. */
const RESERVED_NAMES = new Map<string, string>([
  ...SUBJECTS.map((subject): [string, string] => [subject, `${subject} is a subject the host grants`]),
  ...['http', 'https', 'ws', 'wss', 'data', 'mailto'].map((scheme): [string, string] => [scheme, `${scheme} is a scheme a client opens itself`]),
  ['file', 'file is the host\'s own store'],
  ['automations', 'automations is the host\'s own channel'],
]);

/**
 * Why a resource scheme or an agent harness may not take this name, or
 * `undefined` when it may.
 *
 * A harness names its session channels, `<provider>:/<id>`, and a scheme names
 * its URIs, so both share one space with the host's own channels and grants.
 * A plugin given one of these would be answered by something else, or would
 * answer for it. Compared in lowercase, because a URI scheme is.
 */
export const reservedName = (name: string): string | undefined => {
  const lower = name.toLowerCase();
  for (const [prefix, why] of RESERVED_PREFIXES) if (lower.startsWith(prefix)) return why;
  return RESERVED_NAMES.get(lower);
};

/**
 * Check one `registerGrants` subject and entry.
 *
 * A registration names operations and never a group: `read`, `write` and `*`
 * are refused, because they are the two groups and the wildcard and not acts a
 * subject has. The groups are the host's answer at the gate, so a registration
 * that named one would be saying what a grant means rather than what the
 * subject does.
 *
 * The subject is checked the way `grantProblem` reads one, so a subject with a
 * space, a colon or nothing in it is refused. An operation word is checked for
 * its spelling only: an operation a table subject lacks is not refused here,
 * because the table keeps itself strict and the fold reports the word as a
 * problem beside the plugin that registered it.
 */
export const checkGrants = (subject: unknown, value: unknown, by: string): string => {
  if (typeof subject !== 'string' || grantProblem(`${subject}:*`) !== undefined) {
    throw new Error(miss(by, 'registerGrants', 'the subject', 'a subject a grant may name, like notes'));
  }
  const object = asObject(value, by, 'registerGrants', subject);
  for (const member of ['title', 'description']) {
    if (object[member] === undefined) continue;
    if (typeof object[member] !== 'string' || (object[member] as string).trim() === '') {
      throw new Error(miss(by, 'registerGrants', member, 'a non-empty string, or nothing'));
    }
  }
  if (!Array.isArray(object.operations) || object.operations.length === 0) {
    throw new Error(miss(by, 'registerGrants', 'operations', 'a list of operation words'));
  }
  for (const one of object.operations) {
    if (one === 'read' || one === 'write' || one === '*') {
      throw new Error(miss(by, 'registerGrants', `operation ${one}`, 'an operation, not a group or the wildcard'));
    }
    if (!isOperationWord(one)) {
      throw new Error(miss(by, 'registerGrants', `operation ${String(one)}`, 'an operation word, spelled like a grant\'s operation'));
    }
  }
  return subject;
};

/** Check one `registerResourceProvider` value against `ResourceProvider`. */
export const checkResourceProvider = (scheme: string, value: unknown, by: string): void => {
  const object = asObject(value, by, 'registerResourceProvider', scheme);
  if (typeof object.read !== 'function') {
    throw new Error(miss(by, 'registerResourceProvider', 'read', 'a function'));
  }
  for (const [member, expected] of Object.entries(PROVIDER_OPTIONAL)) {
    if (object[member] === undefined) continue;
    if (!right(object[member], expected)) throw new Error(miss(by, 'registerResourceProvider', member, expected));
  }
};

/*
 * The optional members of `PluginChannel`, by kind. `grant` and `snapshot` are
 * the required ones and are checked on their own.
 */
const CHANNEL_OPTIONAL: Record<string, Kind> = {
  authorize: 'function',
  left: 'function',
  describe: 'function',
};

/** Check one `registerChannel` value against `PluginChannel`. */
export const checkChannel = (scheme: string, value: unknown, by: string): void => {
  const object = asObject(value, by, 'registerChannel', scheme);
  if (typeof object.grant !== 'string' || !isGrant(object.grant)) {
    throw new Error(miss(by, 'registerChannel', 'grant', 'a grant like bot:read'));
  }
  if (typeof object.snapshot !== 'function') {
    throw new Error(miss(by, 'registerChannel', 'snapshot', 'a function'));
  }
  for (const [member, expected] of Object.entries(CHANNEL_OPTIONAL)) {
    if (object[member] === undefined) continue;
    if (!right(object[member], expected)) throw new Error(miss(by, 'registerChannel', member, expected));
  }
  if (object.operations === undefined) return;
  if (!right(object.operations, 'object')) throw new Error(miss(by, 'registerChannel', 'operations', 'an object'));
  const side = object.operations as Record<string, unknown>;
  for (const member of ['operations', 'run']) {
    if (typeof side[member] !== 'function') throw new Error(miss(by, 'registerChannel', `operations.${member}`, 'a function'));
  }
  for (const member of ['begin', 'settle', 'offers']) {
    if (side[member] !== undefined && typeof side[member] !== 'function') {
      throw new Error(miss(by, 'registerChannel', `operations.${member}`, 'a function'));
    }
  }
};

/**
 * What a plugin channel's operations side lists now, with each entry that
 * cannot be served said rather than served.
 *
 * Asked at the fold, so a wrong entry or an undeclared grant is a problem the
 * load reports, and again at each call, because the list is the plugin's to
 * change. An entry is served when it has an id no earlier entry has, a list of
 * scopes, and a grant like `svc:restart`: those are what `invokeOperation`
 * reads before it runs anything. A list that throws, or is not a list, serves
 * nothing: `failed` is what a caller is told, and what it threw is in
 * `problems` alone.
 */
export const listedOperations = (
  by: string,
  uri: string,
  list: () => unknown,
): { operations: ChannelOperation[]; problems: string[]; failed?: string } => {
  let listed: unknown;
  try {
    listed = list();
  }
  catch (error) {
    const failed = `plugin ${by} could not list its operations at ${uri}`;
    return { operations: [], problems: [`${failed}: ${error instanceof Error ? error.message : String(error)}`], failed };
  }
  if (!Array.isArray(listed)) {
    // An `async` list is not one, and its rejection is nobody's to catch later.
    if (listed instanceof Promise) listed.catch(() => {});
    const failed = `plugin ${by} lists its operations at ${uri} as ${typeof listed}, not a list`;
    return { operations: [], problems: [failed], failed };
  }
  const operations: ChannelOperation[] = [];
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const one of listed as unknown[]) {
    const entry = (typeof one === 'object' && one !== null ? one : {}) as Record<string, unknown>;
    const id = typeof entry.id === 'string' && entry.id !== '' ? entry.id : undefined;
    const why = id === undefined ? 'it has no id'
      : seen.has(id) ? 'an earlier entry has its id'
        : !Array.isArray(entry.scopes) || entry.scopes.length === 0 || !entry.scopes.every((scope) => typeof scope === 'string' && scope !== '') ? 'its scopes are not a list of names'
          : typeof entry.grant !== 'string' || !isGrant(entry.grant) ? 'its grant is not one like svc:restart'
            : undefined;
    if (why !== undefined) {
      problems.push(`plugin ${by} lists operation ${id ?? '(no id)'} at ${uri}, which is not served: ${why}`);
      continue;
    }
    seen.add(id!);
    operations.push(one as ChannelOperation);
  }
  return { operations, problems };
};

/*
 * The optional members of `PluginMethod`, by kind. `grant` and `handle` are
 * the required ones and are checked on their own.
 */
const METHOD_OPTIONAL: Record<string, Kind> = {
  authorize: 'function',
  describe: 'function',
};

/** Check one `registerMethod` name and value against `PluginMethod`. */
export const checkMethod = (name: unknown, value: unknown, by: string): string => {
  if (typeof name !== 'string' || !/^x-\S+$/.test(name)) {
    throw new Error(miss(by, 'registerMethod', 'the name', 'a command name that starts with x-, the protocol\'s extension prefix'));
  }
  const object = asObject(value, by, 'registerMethod', name);
  if (typeof object.grant !== 'string' || !isGrant(object.grant)) {
    throw new Error(miss(by, 'registerMethod', 'grant', 'a grant like bot:read'));
  }
  if (typeof object.handle !== 'function') {
    throw new Error(miss(by, 'registerMethod', 'handle', 'a function'));
  }
  for (const [member, expected] of Object.entries(METHOD_OPTIONAL)) {
    if (object[member] === undefined) continue;
    if (!right(object[member], expected)) throw new Error(miss(by, 'registerMethod', member, expected));
  }
  return name;
};

/**
 * An owner, as the five kinds the usage rules spell.
 *
 * Written here rather than imported: the shape is what a *grant* is checked
 * against at this boundary, and a plugin's string is the one thing in the host
 * that has not been through a type. `plugin:<name>` is one of the five because
 * a plugin is not a person and its own work is nobody's but its own - a chat it
 * keeps with a bot is started for it and not for anybody at a keyboard - which
 * is what the sessions store has read back since plugin/20 named the kind.
 */
const OWNER = /^(?:user|team|project|root|plugin):.+$/;

/*
 * The fields a `SessionRequest` has, as `types/plugin.ts` declares it.
 *
 * A request is a plain object at this boundary, where a key the interface does
 * not name is a plugin's mistake rather than something to drop. Keyed by the
 * interface, so a field added to it or removed from it fails the typecheck
 * until this list says the same.
 */
const SESSION_REQUEST_FIELDS = Object.keys({
  owner: true, provider: true, workingDirectory: true, trusted: true, userSettings: true,
  config: true, model: true, title: true, instructions: true, tools: true, prompt: true, resume: true,
} satisfies Record<keyof SessionRequest, true>);

/** The fields a `ChatRequest` has, keyed by the interface as the session list is. */
const CHAT_REQUEST_FIELDS = Object.keys({
  provider: true, model: true, config: true, title: true, prompt: true, origin: true, interactivity: true, tools: true,
} satisfies Record<keyof ChatRequest, true>);

/** The first key the object has that the request's fields do not, or nothing. */
const foreignKey = (object: Record<string, unknown>, fields: readonly string[]): string | undefined =>
  Object.keys(object).find((key) => !fields.includes(key));

/**
 * Check one `startSession` request, and answer it in the host's own shape.
 *
 * Checked here rather than where the session is started, because this is the
 * boundary a plugin's value crosses: a JavaScript plugin's request reaches
 * `createHost` as an object nothing has looked at, and the refusal has to name
 * the plugin and the member the way every other one here does. What comes back
 * is a `StartSession`, so nothing downstream has to know there are two shapes.
 * A key the request does not have is refused rather than dropped, named with
 * the fields a session request has.
 *
 * A request may carry no `prompt`, which asks for a session that opens with
 * nobody speaking: a bot with no instructions is talked to rather than told
 * anything, and that is an ask a plugin is allowed to make. A `prompt` that is
 * there and is whitespace is the other thing - nothing said, written out - and
 * is refused, the same way a name made of spaces is not a name.
 */
export const checkSessionRequest = (value: unknown, by: string): StartSession => {
  const object = asObject(value, by, 'startSession', 'a session request');
  const foreign = foreignKey(object, SESSION_REQUEST_FIELDS);
  if (foreign !== undefined) {
    throw new Error(miss(by, 'startSession', foreign, `a field of a session request: ${SESSION_REQUEST_FIELDS.join(', ')}`));
  }
  const said = object.prompt;
  if (said !== undefined && (typeof said !== 'string' || said.trim() === '')) {
    throw new Error(miss(by, 'startSession', 'prompt', 'the first message, as a line of text, or nothing for a session that opens silent'));
  }
  const prompt = typeof said === 'string' ? said.trim() : '';
  const owner = object.owner;
  if (typeof owner !== 'string' || !OWNER.test(owner)) {
    throw new Error(miss(by, 'startSession', String(owner), 'an owner: user:, team:, project:, root: or plugin:'));
  }
  // A resume names a session already reserved, and nothing else: whatever else
  // the request said would be a second answer to what the reservation holds.
  if (object.resume !== undefined) {
    if (typeof object.resume !== 'string' || object.resume.trim() === '') {
      throw new Error(miss(by, 'startSession', 'resume', 'the exact URI of a session this plugin started, as a string'));
    }
    if (Object.keys(object).some((key) => key !== 'owner' && key !== 'resume')) {
      throw new Error(miss(by, 'startSession', 'resume', 'owner and resume only, without the fields of a new session'));
    }
    return { owner: owner as Owner, resume: object.resume, text: '' };
  }
  const provider = object.provider;
  if (provider !== undefined && !right(provider, 'string')) {
    throw new Error(miss(by, 'startSession', 'provider', 'a string, or nothing for the host default'));
  }
  const workingDirectory = object.workingDirectory;
  if (workingDirectory !== undefined && !right(workingDirectory, 'string')) {
    throw new Error(miss(by, 'startSession', 'workingDirectory', 'a string, or nothing'));
  }
  // Whether the folder is trusted is a yes or a no, and nothing else: a plugin
  // that writes it as a string asks for something the host would have to guess
  // at, and a grant is not a thing to guess at.
  const trusted = object.trusted;
  if (trusted !== undefined && !right(trusted, 'boolean')) {
    throw new Error(miss(by, 'startSession', 'trusted', 'true or false, or nothing'));
  }
  // The same yes or no, and for the same reason: whether a session loads the
  // person's own settings is a thing a plugin decides, not a string the host
  // would have to read a meaning into.
  const userSettings = object.userSettings;
  if (userSettings !== undefined && !right(userSettings, 'boolean')) {
    throw new Error(miss(by, 'startSession', 'userSettings', 'true or false, or nothing'));
  }
  const config = object.config;
  if (config !== undefined && !right(config, 'object')) {
    throw new Error(miss(by, 'startSession', 'config', 'an object of session config, or nothing'));
  }
  // The protocol's own `ModelSelection`, reached by the same road a client's
  // `createSession` sends one: checked for being an object and read no further
  // here, since what a model id must be is the backend's to say.
  const model = object.model;
  if (model !== undefined && !right(model, 'object')) {
    throw new Error(miss(by, 'startSession', 'model', "the protocol's ModelSelection, or nothing for the backend's own"));
  }
  const title = object.title;
  if (title !== undefined && !right(title, 'string')) {
    throw new Error(miss(by, 'startSession', 'title', 'a string, or nothing'));
  }
  /*
   * The two lists a request carries: what the model is told beside the host's
   * own prompt, and the opt-in tools the session asks for. Both are read as
   * lists of strings and nothing else - a single string where a list belongs is
   * the mistake a plugin makes, and one this check is the only place to catch.
   */
  const listOf = (member: string): string[] | undefined => {
    const value = object[member];
    if (value === undefined) return undefined;
    if (!Array.isArray(value) || value.some((one) => typeof one !== 'string')) {
      throw new Error(miss(by, 'startSession', member, 'an array of strings, or nothing'));
    }
    return [...value] as string[];
  };
  const instructions = listOf('instructions');
  const tools = listOf('tools');
  return {
    text: prompt,
    owner: owner as Owner,
    ...(provider === undefined ? {} : { provider: provider as string }),
    ...(workingDirectory === undefined ? {} : { workingDirectory: workingDirectory as string }),
    ...(trusted === undefined ? {} : { trusted: trusted as boolean }),
    ...(userSettings === undefined ? {} : { userSettings: userSettings as boolean }),
    ...(config === undefined ? {} : { config: config as Record<string, unknown> }),
    ...(model === undefined ? {} : { model }),
    ...(title === undefined ? {} : { title: title as string }),
    ...(instructions === undefined ? {} : { instructions }),
    ...(tools === undefined ? {} : { tools }),
  };
};

/**
 * Check one `startChat` request, and answer it in the host's own shape.
 *
 * Checked here rather than where the chat is started, for the same reason
 * `checkSessionRequest` is: this is the boundary a plugin's value crosses, and
 * the refusal has to name the plugin and the member the way every other one
 * here does. The session is checked at the call site, which is where it is
 * read; what this checks is the request. A key the request does not have is
 * refused rather than dropped, named with the fields a chat request has.
 *
 * A request may carry no `prompt`, which asks for a chat that opens with
 * nobody speaking. Present and blank is a mistake rather than a quiet chat,
 * the same answer an empty session prompt gets.
 */
export const checkChatRequest = (value: unknown, by: string): ChatRequest => {
  const object = asObject(value, by, 'startChat', 'a chat request');
  const foreign = foreignKey(object, CHAT_REQUEST_FIELDS);
  if (foreign !== undefined) {
    throw new Error(miss(by, 'startChat', foreign, `a field of a chat request: ${CHAT_REQUEST_FIELDS.join(', ')}`));
  }
  const said = object.prompt;
  if (said !== undefined && (typeof said !== 'string' || said.trim() === '')) {
    throw new Error(miss(by, 'startChat', 'prompt', 'the first message, as a line of text, or nothing for a chat that opens silent'));
  }
  const provider = object.provider;
  if (provider !== undefined && !right(provider, 'string')) {
    throw new Error(miss(by, 'startChat', 'provider', 'a string, or nothing for the session\'s own backend'));
  }
  const model = object.model;
  if (model !== undefined && !right(model, 'string')) {
    throw new Error(miss(by, 'startChat', 'model', 'a model id, as a line of text, or nothing for the backend\'s own'));
  }
  const config = object.config;
  if (config !== undefined && !right(config, 'object')) {
    throw new Error(miss(by, 'startChat', 'config', 'an object of session config, or nothing'));
  }
  const title = object.title;
  if (title !== undefined && !right(title, 'string')) {
    throw new Error(miss(by, 'startChat', 'title', 'a string, or nothing'));
  }
  // A plugin makes a chat a person opened or one a call made; a fork and a
  // side chat are a client's to make, from a turn it holds.
  const origin = object.origin;
  const from = typeof origin === 'object' && origin !== null ? origin as Record<string, unknown> : undefined;
  const isUser = from?.kind === 'user';
  const isTool = from?.kind === 'tool' && typeof from.chat === 'string' && from.chat !== ''
    && typeof from.toolCallId === 'string' && from.toolCallId !== '';
  if (origin !== undefined && !isUser && !isTool) {
    throw new Error(miss(by, 'startChat', 'origin', "{ kind: 'user' }, or { kind: 'tool', chat, toolCallId } naming a chat of the session and its call"));
  }
  const interactivity = object.interactivity;
  if (interactivity !== undefined && interactivity !== 'full' && interactivity !== 'read-only' && interactivity !== 'hidden') {
    throw new Error(miss(by, 'startChat', 'interactivity', "'full', 'read-only' or 'hidden', or nothing for 'full'"));
  }
  const tools = object.tools;
  if (tools !== undefined && (!Array.isArray(tools) || tools.some((one) => typeof one !== 'string'))) {
    throw new Error(miss(by, 'startChat', 'tools', 'an array of tool names, or nothing'));
  }
  return {
    ...(provider === undefined ? {} : { provider: provider as string }),
    ...(model === undefined ? {} : { model: model as string }),
    ...(config === undefined ? {} : { config: config as Record<string, unknown> }),
    ...(title === undefined ? {} : { title: title as string }),
    ...(said === undefined ? {} : { prompt: (said as string).trim() }),
    ...(isUser ? { origin: { kind: 'user' } } : {}),
    ...(isTool ? { origin: { kind: 'tool', chat: from.chat as string, toolCallId: from.toolCallId as string } } : {}),
    ...(interactivity === undefined ? {} : { interactivity }),
    ...(tools === undefined ? {} : { tools: [...tools] as string[] }),
  } as ChatRequest;
};

/**
 * Check one `registerRoute` value against `Route`.
 *
 * The whole contract is one function taking a `Request` and answering a
 * `Response`, and what it answers cannot be checked here - the daemon hands it
 * to the listener rather than calling it. So the check is the one thing that
 * can be: it is callable. A JavaScript plugin that registered an object is
 * refused at the call site rather than when somebody's webhook arrives.
 */
export const checkRoute = (value: unknown, by: string): void => {
  if (typeof value !== 'function') {
    throw new Error(miss(by, 'registerRoute', 'handler', 'a function taking a Request and answering a Response'));
  }
};

/**
 * Check one `registerTriggerType` value against `TriggerTypeDefinition`.
 *
 * The type and the events are what an automation is looked up by, so they are
 * checked and the rest is left to the listing: a `title` the host shows, an
 * optional `description` and an optional `configSchema` are a client's to draw
 * and cost nothing when they are wrong, while a type with no events - or an
 * event with no id - is a trigger an automation could name and nothing could
 * fire.
 */
export const checkTriggerType = (value: unknown, by: string): CheckedSchema[] => {
  const object = asObject(value, by, 'registerTriggerType', 'definition');
  stringy(object, 'type', by, 'registerTriggerType');
  stringy(object, 'title', by, 'registerTriggerType');
  if (!Array.isArray(object.events) || object.events.length === 0) {
    throw new Error(miss(by, 'registerTriggerType', 'events', 'a list of the events this type offers'));
  }
  const ids = new Set<string>();
  for (const held of object.events) {
    const event = asObject(held, by, 'registerTriggerType', 'events');
    stringy(event, 'id', by, 'registerTriggerType');
    stringy(event, 'title', by, 'registerTriggerType');
    const id = event.id as string;
    if (ids.has(id)) throw new Error(miss(by, 'registerTriggerType', id, 'an event id no other event of this type uses'));
    ids.add(id);
  }
  if (object.configSchema !== undefined && !right(object.configSchema, 'object')) {
    throw new Error(miss(by, 'registerTriggerType', 'configSchema', 'an object'));
  }
  if (object.configSchema === undefined) return [];
  return [{ where: `trigger ${object.type as string}`, gaps: schemaGaps(object.configSchema) }];
};

/**
 * Check a list of icons against `Icon`, the type AHP exports.
 *
 * An icon is decoration, so a list that is absent is valid and every check
 * here is about the shape a client draws: a `src` it can read, and the three
 * optional members of the one type that says what an icon is. Whether the
 * `src` can be read at all is the host's question, because only the host knows
 * the package a path is relative to.
 */
export const checkIcons = (value: unknown, by: string, method = 'registerAdapter'): void => {
  if (value === undefined) return;
  if (!Array.isArray(value)) {
    throw new Error(miss(by, method, 'icons', 'a list of icons, each with a src'));
  }
  for (const held of value) {
    const icon = asObject(held, by, method, 'an icon');
    stringy(icon, 'src', by, method);
    if (icon.contentType !== undefined && typeof icon.contentType !== 'string') {
      throw new Error(miss(by, method, 'contentType', 'a string, the MIME type of the icon, or nothing'));
    }
    if (icon.sizes !== undefined && (!Array.isArray(icon.sizes) || icon.sizes.some((one) => typeof one !== 'string'))) {
      throw new Error(miss(by, method, 'sizes', 'a list of strings, such as 48x48 or any, or nothing'));
    }
    if (icon.theme !== undefined && icon.theme !== 'light' && icon.theme !== 'dark') {
      throw new Error(miss(by, method, 'theme', 'light or dark, or nothing'));
    }
  }
};

/**
 * Check a `signIn` against `SignIn`, and that its fields are ones the schema keeps.
 *
 * A sign-in is served as commands of its own, so every member the host calls
 * has to be there and be the right kind. The field is checked against the
 * schema here: only a field the vault keeps is moved there, and a sign-in
 * filling any other would leave the key in the record a client reads. A
 * device-code sign-in fills several fields, so its `account` field is checked
 * too: it is a field the schema describes, and one it does not mark `secret`.
 */
const checkSignIn = (value: unknown, schema: Record<string, unknown>, by: string): void => {
  if (value === undefined) return;
  const signIn = asObject(value, by, 'registerAdapter', 'a signIn');
  if (typeof signIn.title !== 'string' || signIn.title === '') {
    throw new Error(miss(by, 'registerAdapter', 'signIn.title', 'a non-empty string, what a client prints on the button'));
  }
  if (typeof signIn.field !== 'string' || signIn.field === '') {
    throw new Error(miss(by, 'registerAdapter', 'signIn.field', 'a non-empty string, naming a field the schema marks secret'));
  }
  if (signIn.flow !== undefined && signIn.flow !== 'code' && signIn.flow !== 'device') {
    throw new Error(miss(by, 'registerAdapter', 'signIn.flow', 'code or device, or nothing for the pasted code'));
  }
  if (signIn.flow === 'device') {
    for (const member of ['start', 'poll']) {
      if (typeof signIn[member] !== 'function') {
        throw new Error(miss(by, 'registerAdapter', `signIn.${member}`, 'a function, the half of a device sign-in the host calls'));
      }
    }
    if (signIn.switchAccount !== undefined && typeof signIn.switchAccount !== 'boolean') {
      throw new Error(miss(by, 'registerAdapter', 'signIn.switchAccount', 'true or false, or nothing'));
    }
    checkSignInAccount(signIn.account, schema, by);
  } else {
    for (const member of ['url', 'exchange']) {
      if (typeof signIn[member] !== 'function') {
        throw new Error(miss(by, 'registerAdapter', `signIn.${member}`, 'a function, the half of a sign-in the host calls'));
      }
    }
  }
  const field = signIn.field;
  if (!secretFields(schema).includes(field)) {
    throw new Error(miss(by, 'registerAdapter', field, `a field the schema marks secret, so the exchanged value is kept in the vault`));
  }
};

/** Check the plain field a device sign-in keeps its account in, when it names one. */
const checkSignInAccount = (value: unknown, schema: Record<string, unknown>, by: string): void => {
  if (value === undefined) return;
  if (typeof value !== 'string' || value === '') {
    throw new Error(miss(by, 'registerAdapter', 'signIn.account', 'a non-empty string, naming a field the schema describes'));
  }
  const properties = schema['properties'];
  if (!right(properties, 'object') || !(value in (properties as Record<string, unknown>))) {
    throw new Error(miss(by, 'registerAdapter', value, 'a field the schema describes, so the account is kept in the record'));
  }
  if (isSecret((properties as Record<string, unknown>)[value])) {
    throw new Error(miss(by, 'registerAdapter', value, 'a field the schema does not mark secret, so the account is kept in the record'));
  }
};

/**
 * Check the capabilities an adapter or an engine declares.
 *
 * A capability is read for its shape, its `input` and its `path`: a client
 * lists them, and an `action` runs through the adapter's `run`, which an
 * adapter may leave out when it has none. Each capability's `input` is a form
 * of its own, so it is walked under a name that says which capability it is.
 *
 * A `view` capability's name is the surface a record shows a view on, so it is
 * one the host knows: a view on a name no client draws would be lost.
 *
 * `place` names the adapter or engine, as `adapter webhook`, and `owner` names
 * what the capabilities are of, as `a connector of this adapter`.
 */
const checkCapabilities = (
  capabilities: unknown,
  by: string,
  method: 'registerAdapter' | 'registerEngine',
  owner: string,
  place: string,
  checked: CheckedSchema[],
): void => {
  if (!Array.isArray(capabilities)) {
    throw new Error(miss(by, method, 'capabilities', `a list of the capabilities ${owner} has`));
  }
  for (const held of capabilities) {
    const capability = asObject(held, by, method, 'a capability');
    for (const member of ['type', 'name', 'title', 'description']) stringy(capability, member, by, method);
    if (capability.input !== undefined && !right(capability.input, 'object')) {
      throw new Error(miss(by, method, 'input', 'an object, the JSON Schema a client draws the form from, or nothing'));
    }
    if (capability.input !== undefined) {
      checked.push({ where: `${place} capability ${capability.name as string} input`, gaps: schemaGaps(capability.input) });
    }
    /*
     * A path is where a client sends a call, so only a `receive` capability
     * may carry one, and it is an absolute path on the daemon's HTTP root.
     * Any other type with a path is a client pointed at a URL nothing answers.
     */
    if (capability.path !== undefined) {
      if (capability.type !== 'receive') {
        throw new Error(miss(by, method, 'path', `a path only on a receive capability, and ${String(capability.name)} is a ${String(capability.type)}`));
      }
      if (typeof capability.path !== 'string' || !capability.path.startsWith('/')) {
        throw new Error(miss(by, method, 'path', 'a path that starts with /, such as /plugins/webhook/{id}'));
      }
    }
    if (capability.type === 'view' && !(VIEW_SURFACES as readonly string[]).includes(capability.name as string)) {
      throw new Error(miss(by, method, 'name', `a view capability named for a surface, one of ${VIEW_SURFACES.join(', ')}, and ${String(capability.name)} is not one`));
    }
  }
};

/**
 * Check one `registerAdapter` value against `Adapter`, and answer its name and
 * its schemas' gaps.
 *
 * The name is a slug and the schema an object, because those are the two the
 * host acts on: the name is what every stored connector carries, and the
 * schema is what a client draws and what a connector's own config is checked
 * against. The capabilities are read for their shape and for their path: a
 * client lists them, and an `action` runs through `run`, which an adapter may
 * leave out when it has none. Each capability's `input` is a form of its own,
 * so it is walked under a name that says which capability it is.
 */
export const checkAdapter = (value: unknown, by: string): { name: string; checked: CheckedSchema[] } => {
  const object = asObject(value, by, 'registerAdapter', 'adapter');
  for (const member of ['name', 'title', 'description']) stringy(object, member, by, 'registerAdapter');
  const name = object.name as string;
  if (!isRecordSlug(name)) {
    throw new Error(miss(by, 'registerAdapter', name, `a slug, ${RECORD_SLUG}`));
  }
  if (!right(object.schema, 'object')) {
    throw new Error(miss(by, 'registerAdapter', 'schema', 'an object, the JSON Schema a client draws the form from'));
  }
  checkSignIn(object.signIn, object.schema as Record<string, unknown>, by);
  const checked: CheckedSchema[] = [{ where: `adapter ${name}`, gaps: schemaProblems(object.schema, true) }];
  checkCapabilities(object.capabilities, by, 'registerAdapter', 'a connector of this adapter', `adapter ${name}`, checked);
  if (typeof object.open !== 'function') {
    throw new Error(miss(by, 'registerAdapter', 'open', 'a function answering how to close the connector, or nothing'));
  }
  checkIcons(object.icons, by);
  // An adapter that runs an action says how; one that cannot says nothing, and
  // then no action of it is ever offered as a tool.
  if (object.run !== undefined && typeof object.run !== 'function') {
    throw new Error(miss(by, 'registerAdapter', 'run', 'a function running one action of a connector, or nothing'));
  }
  return { name, checked };
};

/**
 * Check one `registerEngine` value against `Engine`, and answer its name and
 * its schema's gaps.
 *
 * The name is a slug and the schema an object, because those are the two the
 * host acts on: the name is what every stored record carries, and the schema is
 * what a client draws and what a record's own config is checked against. The
 * two field lists are read because a put acts on them: `hostOnly` keeps a
 * setting to the host's record, and `keyVariables` is what lets a person's
 * record set an environment variable at all.
 */
export const checkEngine = (value: unknown, by: string): { name: string; checked: CheckedSchema[] } => {
  const object = asObject(value, by, 'registerEngine', 'engine');
  for (const member of ['name', 'title', 'description']) stringy(object, member, by, 'registerEngine');
  const name = object.name as string;
  if (!isRecordSlug(name)) {
    throw new Error(miss(by, 'registerEngine', name, `a slug, ${RECORD_SLUG}`));
  }
  if (!right(object.schema, 'object')) {
    throw new Error(miss(by, 'registerEngine', 'schema', 'an object, the JSON Schema a client draws the form from'));
  }
  const checked: CheckedSchema[] = [{ where: `engine ${name}`, gaps: schemaProblems(object.schema) }];
  /*
   * The capabilities are optional, because most engines have none of their own
   * yet. A list that is there is checked as an adapter's is, and only its
   * `view` is read today.
   */
  if (object.capabilities !== undefined) {
    checkCapabilities(object.capabilities, by, 'registerEngine', 'an agent of this engine', `engine ${name}`, checked);
  }
  const names = (member: 'hostOnly' | 'keyVariables'): void => {
    const held = object[member];
    if (held === undefined) return;
    if (!Array.isArray(held) || held.some((one) => typeof one !== 'string' || one === '')) {
      throw new Error(miss(by, 'registerEngine', member, 'a list of field or variable names, or nothing'));
    }
  };
  names('hostOnly');
  names('keyVariables');
  if (object.templates !== undefined) {
    if (!Array.isArray(object.templates)) {
      throw new Error(miss(by, 'registerEngine', 'templates', 'a list of templates, or nothing'));
    }
    for (const held of object.templates) {
      const template = asObject(held, by, 'registerEngine', 'a template');
      stringy(template, 'name', by, 'registerEngine');
      for (const member of ['description', 'model']) {
        if (template[member] !== undefined && typeof template[member] !== 'string') {
          throw new Error(miss(by, 'registerEngine', member, 'a string, or nothing'));
        }
      }
      if (template.config !== undefined && !right(template.config, 'object')) {
        throw new Error(miss(by, 'registerEngine', 'config', 'an object, or nothing'));
      }
      if (template.icon !== undefined) checkIcons([template.icon], by, 'registerEngine');
    }
  }
  checkIcons(object.icons, by, 'registerEngine');
  if (typeof object.open !== 'function') {
    throw new Error(miss(by, 'registerEngine', 'open', 'a function building the backend for one record'));
  }
  return { name, checked };
};

/**
 * The operation ids the host serves for every kind of tunnel.
 *
 * They are the four verbs of the list and the two of a record's switch, and a
 * kind may not take one of their names for its own: two operations with one id
 * is a client asking for one and the host running the other.
 */
const TUNNEL_OPERATIONS: readonly string[] = ['create', 'update', 'remove', 'enable', 'disable'];

/**
 * Check one `registerTunnelKind` value against `TunnelKind`, and answer its
 * name and its schemas' gaps.
 *
 * The name is a slug and the schema an object, because those are the two the
 * host acts on: the name is what every stored tunnel carries, and the schema is
 * what a client draws and what a tunnel's own settings are checked against.
 * The handlers are required because the host calls them rather than reading
 * what they return, and `update` and `system` are checked only when given.
 *
 * An operation's id is checked against the host's own before the duplicates
 * are, so the message says the host serves that verb rather than that the kind
 * wrote it twice. Its `input` is walked as a form of its own, under a name that
 * says which operation it is.
 */
export const checkTunnelKind = (value: unknown, by: string): { name: string; checked: CheckedSchema[] } => {
  const object = asObject(value, by, 'registerTunnelKind', 'tunnel kind');
  for (const member of ['name', 'title', 'description']) stringy(object, member, by, 'registerTunnelKind');
  const name = object.name as string;
  if (!isRecordSlug(name)) {
    throw new Error(miss(by, 'registerTunnelKind', name, `a slug, ${RECORD_SLUG}`));
  }
  if (!right(object.schema, 'object')) {
    throw new Error(miss(by, 'registerTunnelKind', 'schema', 'an object, the JSON Schema a client draws the form from'));
  }
  checkIcons(object.icons, by, 'registerTunnelKind');
  for (const member of ['create', 'remove', 'invoke']) {
    if (typeof object[member] !== 'function') {
      throw new Error(miss(by, 'registerTunnelKind', member, 'a function the host calls'));
    }
  }
  for (const member of ['update', 'system']) {
    if (object[member] !== undefined && typeof object[member] !== 'function') {
      throw new Error(miss(by, 'registerTunnelKind', member, 'a function, or nothing'));
    }
  }
  const checked: CheckedSchema[] = [{ where: `tunnel kind ${name}`, gaps: schemaProblems(object.schema, true) }];
  checkKindOperations(object.operations, TUNNEL_OPERATIONS, `tunnel kind ${name}`, by, 'registerTunnelKind', checked);
  return { name, checked };
};

/**
 * Check the operations a kind lists: each an object with an id that is not
 * one of `reserved`, which the host serves for every kind, and that no other
 * operation of the kind uses; its words strings; its input a schema, whose
 * gaps go in `checked`; and its grant a grant.
 */
const checkKindOperations = (
  value: unknown,
  reserved: readonly string[],
  where: string,
  by: string,
  method: string,
  checked: CheckedSchema[],
): void => {
  if (value === undefined) return;
  if (!Array.isArray(value)) {
    throw new Error(miss(by, method, 'operations', 'a list of operations, or nothing'));
  }
  const ids = new Set<string>();
  for (const held of value) {
    const operation = asObject(held, by, method, 'an operation');
    stringy(operation, 'id', by, method);
    const id = operation.id as string;
    if (reserved.includes(id)) {
      throw new Error(miss(by, method, `operation ${id}`, `an id other than ${reserved.join(', ')}, which the host serves for every kind`));
    }
    if (ids.has(id)) {
      throw new Error(miss(by, method, `operation ${id}`, 'an id no other operation of this kind uses'));
    }
    ids.add(id);
    for (const member of ['label', 'description', 'icon', 'confirmation']) {
      if (operation[member] === undefined) continue;
      if (typeof operation[member] !== 'string') {
        throw new Error(miss(by, method, `operation ${id} ${member}`, 'a string, or nothing'));
      }
    }
    if (operation.input !== undefined) {
      if (!right(operation.input, 'object')) {
        throw new Error(miss(by, method, `operation ${id} input`, 'an object, the JSON Schema a client draws the form from, or nothing'));
      }
      checked.push({ where: `${where} operation ${id} input`, gaps: schemaProblems(operation.input) });
    }
    if (operation.grant !== undefined) {
      if (typeof operation.grant !== 'string' || !isGrant(operation.grant)) {
        throw new Error(miss(by, method, `operation ${id} grant`, `a grant, <subject>:<operation>, and ${String(operation.grant)} is not one`));
      }
    }
    if (operation.offered !== undefined && typeof operation.offered !== 'function') {
      throw new Error(miss(by, method, `operation ${id} offered`, 'a function, or nothing'));
    }
    if (operation.long !== undefined && typeof operation.long !== 'boolean') {
      throw new Error(miss(by, method, `operation ${id} long`, 'true, false or nothing'));
    }
  }
};

/** The filter types step 1 builds, and the step that builds each other one. */
const LIST_FILTER_STEPS: Readonly<Record<string, string | undefined>> = {
  enum: undefined,
  value: undefined,
  any: undefined,
  boolean: undefined,
  range: 'a later step of lists, which builds range filters',
  uri: 'a later step of lists, which builds uri filters and relations',
};

/**
 * Check one `registerList` value against `ListDeclaration`, and answer its name.
 *
 * The name is a slug a plugin may name a scheme with, because it is the
 * scheme of one row and the subject of the list's grants. The channel is an
 * extension scheme, `x-` and more. A `range` or `uri` filter is refused with
 * the step that builds it, so a declaration written for later says so at load
 * rather than being served half.
 */
export const checkList = (value: unknown, by: string): string => {
  const method = 'registerList';
  const object = asObject(value, by, method, 'list');
  for (const member of ['name', 'channel', 'title']) stringy(object, member, by, method);
  const name = object.name as string;
  if (!isRecordSlug(name)) throw new Error(miss(by, method, name, `a slug, ${RECORD_SLUG}`));
  const reserved = reservedName(name);
  if (reserved !== undefined) throw new Error(miss(by, method, name, `a name the host does not use: ${reserved}`));
  const channel = checkScheme(object.channel, by, method).toLowerCase();
  if (!channel.startsWith('x-') || channel === 'x-') {
    throw new Error(miss(by, method, channel, 'a scheme that starts with x-, the protocol\'s extension prefix'));
  }
  for (const member of ['description', 'icon']) {
    if (object[member] !== undefined && typeof object[member] !== 'string') {
      throw new Error(miss(by, method, member, 'a string, or nothing'));
    }
  }
  if (object.instances !== undefined && typeof object.instances !== 'boolean') {
    throw new Error(miss(by, method, 'instances', 'true, false or nothing'));
  }
  if (object.page !== undefined) {
    const page = asObject(object.page, by, method, 'page');
    const size = page.size;
    if (typeof size !== 'number' || !Number.isInteger(size) || size < 1 || size > LIST_PAGE_MOST) {
      throw new Error(miss(by, method, 'page size', `a whole number from 1 to ${String(LIST_PAGE_MOST)}`));
    }
  }
  if (object.filters !== undefined) {
    if (!Array.isArray(object.filters)) throw new Error(miss(by, method, 'filters', 'a list of filters, or nothing'));
    for (const held of object.filters) {
      const filter = asObject(held, by, method, 'a filter');
      stringy(filter, 'field', by, method);
      const type = filter.type;
      if (typeof type !== 'string' || !(type in LIST_FILTER_STEPS)) {
        throw new Error(miss(by, method, `filter ${String(filter.field)} type`, 'enum, value, any, range, uri or boolean'));
      }
      const step = LIST_FILTER_STEPS[type];
      if (step !== undefined) throw new Error(miss(by, method, `filter ${String(filter.field)}`, `an enum, value, any or boolean filter: ${type} waits for ${step}`));
    }
  }
  for (const member of ['search', 'sorts']) {
    const held = object[member];
    if (held === undefined) continue;
    if (!Array.isArray(held) || held.some((one) => typeof one !== 'string' || one.trim() === '')) {
      throw new Error(miss(by, method, member, 'a list of field names, or nothing'));
    }
  }
  if (object.defaultSort !== undefined) {
    const sort = object.defaultSort;
    const sorts = (object.sorts ?? []) as string[];
    if (typeof sort !== 'string' || !sorts.includes(sort.startsWith('-') ? sort.slice(1) : sort)) {
      throw new Error(miss(by, method, 'defaultSort', 'a field of sorts, with - for descending'));
    }
  }
  if (object.display !== undefined) {
    const display = asObject(object.display, by, method, 'display');
    for (const member of ['layout', 'title', 'subtitle', 'timestamp', 'badge', 'counter', 'icon']) {
      if (display[member] !== undefined && typeof display[member] !== 'string') {
        throw new Error(miss(by, method, `display.${member}`, 'a string, or nothing'));
      }
    }
    if (display.placement !== undefined && display.placement !== 'primary' && display.placement !== 'secondary' && display.placement !== 'manage') {
      throw new Error(miss(by, method, 'display.placement', 'primary, secondary or manage'));
    }
    if (display.meta !== undefined && (!Array.isArray(display.meta) || display.meta.some((one) => typeof one !== 'string'))) {
      throw new Error(miss(by, method, 'display.meta', 'a list of field names, or nothing'));
    }
  }
  if (object.open !== undefined) {
    const open = asObject(object.open, by, method, 'open');
    if (open.kind !== 'detail' && open.kind !== 'session') {
      throw new Error(miss(by, method, 'open.kind', 'detail or session'));
    }
    if (open.field !== undefined && typeof open.field !== 'string') {
      throw new Error(miss(by, method, 'open.field', 'a string, or nothing'));
    }
  }
  return name;
};

/**
 * Check one `registerOperation` value, and answer its channel, its id and its
 * schemas' gaps. The operation is checked as a kind's own, and a long one
 * needs `processes`.
 */
export const checkListOperation = (value: unknown, by: string): { channel: string; id: string; checked: CheckedSchema[] } => {
  const method = 'registerOperation';
  const object = asObject(value, by, method, 'operation');
  stringy(object, 'channel', by, method);
  const channel = checkScheme(object.channel, by, method).toLowerCase();
  if (object.kinds !== undefined && (!Array.isArray(object.kinds) || object.kinds.length === 0 || object.kinds.some((one) => typeof one !== 'string' || one === ''))) {
    throw new Error(miss(by, method, 'kinds', 'a list of kind names, or nothing for the list as a whole'));
  }
  if (typeof object.invoke !== 'function') throw new Error(miss(by, method, 'invoke', 'a function the host calls'));
  const checked: CheckedSchema[] = [];
  checkKindOperations([object.operation], LIST_KIND_OPERATIONS, `operation on ${channel}`, by, method, checked);
  const operation = object.operation as Record<string, unknown>;
  if (operation.long === true) {
    const processes = object.processes === undefined ? undefined : asObject(object.processes, by, method, 'processes');
    if (processes === undefined || typeof processes.list !== 'function' || typeof processes.read !== 'function') {
      throw new Error(miss(by, method, 'processes', 'list and read, because a long operation answers with a process'));
    }
  }
  return { channel, id: operation.id as string, checked };
};

/** The operations the host serves for every kind of a list, which a kind may not take for its own. */
const LIST_KIND_OPERATIONS: readonly string[] = ['create', 'update', 'remove', 'start', 'stop'];

/**
 * Check one `registerKind` value against `ListKind`, and answer its channel,
 * its name and its schemas' gaps.
 *
 * Copies `checkTunnelKind`: the name is a slug and the schema an object, and
 * the functions the host calls are required. `class: 'runtime'` is refused
 * until the step that builds its `start` and `stop` hooks.
 */
export const checkListKind = (value: unknown, by: string): { channel: string; name: string; checked: CheckedSchema[] } => {
  const method = 'registerKind';
  const object = asObject(value, by, method, 'kind');
  for (const member of ['channel', 'name', 'title']) stringy(object, member, by, method);
  const channel = checkScheme(object.channel, by, method).toLowerCase();
  const name = object.name as string;
  if (!isRecordSlug(name)) throw new Error(miss(by, method, name, `a slug, ${RECORD_SLUG}`));
  for (const member of ['description', 'icon']) {
    if (object[member] !== undefined && typeof object[member] !== 'string') {
      throw new Error(miss(by, method, member, 'a string, or nothing'));
    }
  }
  if (object.class !== undefined && object.class !== 'data' && object.class !== 'runtime') {
    throw new Error(miss(by, method, 'class', 'data, runtime or nothing'));
  }
  if (object.class === 'runtime') {
    for (const member of ['start', 'stop']) {
      if (typeof object[member] !== 'function') throw new Error(miss(by, method, member, 'a function the host calls, because the kind is runtime'));
    }
    if (object.processes === undefined) throw new Error(miss(by, method, 'processes', 'list and read, because a runtime kind runs each row as a process'));
  }
  if (!right(object.schema, 'object')) {
    throw new Error(miss(by, method, 'schema', 'an object, the JSON Schema a client draws the form from'));
  }
  if (typeof object.invoke !== 'function') throw new Error(miss(by, method, 'invoke', 'a function the host calls'));
  const rows = asObject(object.rows, by, method, 'rows');
  for (const member of ['list', 'read']) {
    if (typeof rows[member] !== 'function') throw new Error(miss(by, method, `rows.${member}`, 'a function the host calls'));
  }
  if (object.relations !== undefined) {
    const relations = asObject(object.relations, by, method, 'relations');
    for (const [field, held] of Object.entries(relations)) {
      const relation = asObject(held, by, method, `relation ${field}`);
      stringy(relation, 'channel', by, method);
      if ((relation.one === undefined) === (relation.many === undefined)) {
        throw new Error(miss(by, method, `relation ${field}`, 'one of one or many, the field on the other list that points back'));
      }
    }
  }
  const checked: CheckedSchema[] = [{ where: `kind ${name}`, gaps: schemaProblems(object.schema, true) }];
  checkKindOperations(object.operations, LIST_KIND_OPERATIONS, `kind ${name}`, by, method, checked);
  if (object.processes !== undefined) {
    const processes = asObject(object.processes, by, method, 'processes');
    for (const member of ['list', 'read']) {
      if (typeof processes[member] !== 'function') throw new Error(miss(by, method, `processes.${member}`, 'a function the host calls'));
    }
    if (processes.stop !== undefined && typeof processes.stop !== 'function') {
      throw new Error(miss(by, method, 'processes.stop', 'a function, or nothing'));
    }
  }
  const long = Array.isArray(object.operations) && (object.operations as Record<string, unknown>[]).some((one) => one?.long === true);
  if (long && object.processes === undefined) {
    throw new Error(miss(by, method, 'processes', 'list and read, because a long operation answers with a process'));
  }
  return { channel, name, checked };
};
