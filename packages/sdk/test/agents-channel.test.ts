import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { agentsChannel } from '../src/agents/channel.js';
import { invokeOperation } from '../src/kinds/operations.js';
import { createHost } from '../src/host.js';
import { memorySessions } from '../src/sessions/sessions.js';
import type { SessionStore } from '../src/types/sessions.js';
import { fileUsers, holds } from '../src/access/users.js';
import { fileResources } from '../src/resources/resources.js';
import { memoryRecords } from '../src/resources/records.js';
import { servedRecords } from '../src/resources/recordschannel.js';
import { echo } from '../../../examples/echo/agent.js';
import type { Agent } from '../src/types/agent.js';
import type { Engine, AgentView, AgentTemplate, ServedEngine } from '../src/types/agents.js';
import type { ConnectorRef } from '../src/types/connectors.js';
import type { HostOptions, Session, Users } from '../src/types/index.js';
import type { PluginView, ViewHandle } from '../src/types/plugin.js';
import type { Principal } from '../src/types/users.js';
import type { RecordCollection } from '../src/types/records.js';
import type { Vault } from '../src/types/vault.js';
import type { Icon } from '@microsoft/agent-host-protocol';
import { WAIT_MS } from '../../../tools/wait.ts';
import { clearFolder } from '../../../tools/holders.ts';
import { fileURLToPath } from 'node:url';
import { apply as accounts } from '../../accounts/src/index.js';
import { acpAgent, apply as acpPlugin } from '../../agent-acp/src/index.js';
import { foldHostOptions, pluginHost } from '../src/plugins/plugins.js';
import { loggerOf } from '../src/log.js';
import { uriOf } from '../src/resources/fileuri.js';
import type { Contribution } from '../src/types/plugin.js';

/*
 * The agents channel over a store in memory and a vault that is a map.
 *
 * The host is in this process, over a real users file, so the grant a caller
 * holds is the one the daemon would see: `agent:list` opens the channel and
 * reads the caller's own agents, their teams' and the host's, `agent:put` and
 * `agent:remove` make and remove one beside that owner's own rule, and a host
 * record takes `agent:host` on top.
 *
 * The engine's `open` hands back an agent that reads the record's values through
 * the view it was given, which is how a test tells an edit from a rebuild.
 */

const URI = 'x-ahpd-agents://';
const ROOT = 'ahp-root://';

type Bag = Record<string, any>;

/**
 * The engine's schema: what a person fills in, one secret, one field only the
 * host may set, and the `env` a key variable is set in.
 */
const SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    target: { type: 'string' },
    secret: { type: 'string', writeOnly: true },
    command: { type: 'string' },
    env: { type: 'object' },
  },
  required: ['target'],
};

/**
 * An engine whose records name connectors: a list of logins and one account,
 * each marked with the adapter it names, beside a field that is not marked.
 */
const LINKED: Record<string, unknown> = {
  type: 'object',
  properties: {
    target: { type: 'string' },
    logins: { type: 'array', items: { type: 'string', 'x-ahpd-connector': { adapter: 'claude-login' } } },
    account: { type: 'string', 'x-ahpd-connector': { adapter: 'mail' } },
  },
};

/** The connectors the host serves to the linked engine's records: whose each is, and of which adapter. */
const CONNECTORS: ConnectorRef[] = [
  { id: 'host-login', adapter: 'claude-login', owner: 'host' },
  { id: 'cy-login', adapter: 'claude-login', owner: 'user:cy' },
  { id: 'ana-login', adapter: 'claude-login', owner: 'user:ana' },
  { id: 'host-mail', adapter: 'mail', owner: 'host' },
];

/**
 * The subset of JSON Schema this engine's form uses, as the daemon's checker
 * reads it: a value of the named type, the required fields, and no field the
 * schema does not describe.
 */
const check = (value: unknown, schema: Bag, label: string): void => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error(`${label} must be an object`);
  const given = value as Bag;
  const properties = (schema['properties'] ?? {}) as Bag;
  for (const name of (schema['required'] ?? []) as string[]) {
    if (given[name] === undefined) throw new Error(`${label}.${name} is required`);
  }
  for (const [name, one] of Object.entries(properties) as [string, Bag][]) {
    if (given[name] === undefined) continue;
    if (one['type'] === 'string' && typeof given[name] !== 'string') throw new Error(`${label}.${name} must be text`);
    if (one['type'] === 'boolean' && typeof given[name] !== 'boolean') throw new Error(`${label}.${name} must be true or false`);
  }
  for (const name of Object.keys(given)) {
    if (!(name in properties)) throw new Error(`${label}.${name} is not a field`);
  }
};

/** A vault that is a map, and says what is in it. */
const made = (): Vault & { held: Map<string, string> } => {
  const held = new Map<string, string>();
  return {
    held,
    get: async (name) => held.get(name),
    set: async (name, value) => { held.set(name, value); },
    delete: async (name) => held.delete(name),
    list: async () => [...held.keys()].sort(),
  };
};

let home: string;
let usersFile: string;
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'ahpd-agents-'));
  usersFile = join(home, 'users.json');
  writeFileSync(usersFile, JSON.stringify({
    teams: [{ id: 'backend' }],
    roles: {
      lister: ['agent:list'],
      // A session's first message is a write of it, which announces it.
      writer: ['agent:list', 'agent:put', 'agent:remove', 'session:create', 'session:write'],
      teamer: ['agent:list', 'agent:put', 'agent:remove', 'session:create'],
      reader: ['agent:list'],
      'host-maker': ['agent:list', 'agent:put', 'agent:remove', 'agent:host', 'session:create'],
      all: ['agent:list', 'agent:put', 'agent:remove', 'agent:host', 'session:create'],
      'all-agents': ['agent:all'],
      'config-writer': ['config:write'],
      // What it takes to start on a host agent, which is what a removal must
      // not hand to somebody the record never named.
      starter: ['session:write', 'session:create'],
    },
    users: [
      { id: 'ana', roles: ['lister'] },
      { id: 'bo', roles: [] },
      { id: 'cy', roles: ['writer'] },
      { id: 'di', roles: ['teamer'], memberships: ['backend'] },
      { id: 'el', roles: ['reader'], memberships: ['backend'] },
      { id: 'fa', roles: ['host-maker'] },
      { id: 'gi', roles: ['all'] },
      { id: 'ja', roles: ['all-agents'] },
      { id: 'ha', roles: ['config-writer'] },
      { id: 'ka', roles: ['starter'] },
    ],
  }));
});
afterEach(() => {
  clearFolder(home);
});

type Host = ReturnType<typeof createHost>;

/** One record as `open` was handed it, kept to tell a rebuild from an edit. */
type Opened = AgentView;

/**
 * Two icons as the host sends them, after it resolved a template's `mark:`.
 */
const ALPHA_ICONS: Icon[] = [
  { src: 'data:image/svg+xml;base64,YWxwaGE=', contentType: 'image/svg+xml', sizes: ['any'] },
];
const BETA_ICONS: Icon[] = [
  { src: 'data:image/svg+xml;base64,YmV0YQ==', contentType: 'image/svg+xml', sizes: ['any'], theme: 'dark' },
];

/**
 * What the `checker` engine offers as templates, each with the command a record
 * made from it carries and the icons the host resolved at load.
 */
const TEMPLATES: AgentTemplate[] = [
  { name: 'Alpha', description: 'One target.', icon: { src: 'mark:alpha' }, icons: ALPHA_ICONS, config: { command: 'checker-alpha' } },
  { name: 'Beta', description: 'Another target.', icon: { src: 'mark:beta' }, icons: BETA_ICONS, config: { command: 'checker-beta' } },
];

/** The id of each record a `prober` backend was asked about, in order. */
const probed: string[] = [];

/**
 * One engine, over the echo backend.
 *
 * `probe` is built only for the `prober` engine: the host asks a fresh agent what
 * it offers, and an answer moves the root list a second time, so a case about
 * one `root/agentsChanged` is served an engine that answers nothing.
 */
const engineOf = (
  name: string,
  opened: Opened[],
  probing: boolean,
  handles: Map<string, ViewHandle>,
  slow?: { echo: Agent; starts: string[]; closes: string[] },
): Engine => ({
  name,
  title: 'Checker',
  description: 'Answers what it is told.',
  schema: SCHEMA,
  hostOnly: ['command'],
  keyVariables: ['API_KEY'],
  capabilities: [{ type: 'view', name: 'main', title: 'Status', description: 'What the agent last answered.' }],
  open: (record: AgentView, view?: ViewHandle): Agent => {
    opened.push(record);
    if (view !== undefined) handles.set(record.id, view);
    const base = { ...(slow?.echo ?? echo({ path: home, pace: 0 })) };
    // The echo backend has a probe of its own, and a probe that answers moves
    // the root list again: an engine that says nothing offers none.
    delete base.probe;
    return {
      ...base,
      ...(slow === undefined ? {} : {
        create: (start: Parameters<Agent['create']>[0]) => {
          const track = (session: Session): Session => ({
            ...session,
            close: (why) => { slow.closes.push(String(why)); return session.close(why); },
          });
          slow.starts.push(String(start.uri));
          const session = base.create(start);
          return session instanceof Promise ? session.then(track) : track(session);
        },
      }),
      provider: record.id,
      displayName: record.name,
      schema: () => SCHEMA,
      ...(probing
        ? {
            probe: async () => {
              probed.push(record.id);
              const target = String(record.config['target']);
              if (target === 'broken') throw new Error('no answer from the target');
              return { models: [{ id: `on-${target}`, name: `On ${target}` }], customizations: [], commands: [] };
            },
          }
        : {}),
    };
  },
});

/**
 * An engine whose backend serves another id: a record may not be one of these,
 * because a client names a record by its id and the fold keys on the backend's.
 */
const misnamed = (opened: Opened[], handles: Map<string, ViewHandle>): ServedEngine => {
  const engine = engineOf('misnamed', opened, false, handles);
  return {
    ...engine,
    by: 'test',
    open: (record: AgentView, view?: ViewHandle) => ({ ...engine.open(record, view), provider: 'not-the-id' }),
  };
};

/**
 * A host serving the agents channel over one engine, the `checker` one.
 *
 * `fold` is called with each agent list before the host takes it, so a case
 * can ask something of the host while a fold is in flight.
 */
async function served(options: {
  register?: boolean;
  fold?: (agents: Agent[]) => Promise<void>;
  connectors?: readonly ConnectorRef[];
  stop?: (id: string) => Promise<void>;
  agentOffSessions?: HostOptions['agentOffSessions'];
  /** Tell the host which records are off and paused, as the daemon does. */
  modes?: boolean;
  plugins?: Contribution[];
  /** The session store the host keeps its rows in, where a case reads them. */
  sessions?: SessionStore;
  /** Fold record agents through foldHostOptions's records parameter (keptAgent view), as the daemon does. */
  foldRecords?: boolean;
  /** Inspect the folded HostOptions handed to createHost / host.replace. */
  onFolded?: (folded: HostOptions) => void;
} = {}) {
  const register = options.register ?? true;
  const collection: RecordCollection = await memoryRecords().collection('agents', { format: 'json' });
  const opened: Opened[] = [];
  const problems: string[] = [];
  const ended: string[] = [];
  const stopped: string[] = [];
  const starts: string[] = [];
  const closes: string[] = [];
  const vault = made();
  /** The view handle each opening was handed, by agent id. */
  const handles = new Map<string, ViewHandle>();
  const engines: Record<string, ServedEngine> = register
    ? {
        checker: { ...engineOf('checker', opened, false, handles), templates: TEMPLATES, by: 'test' },
        prober: { ...engineOf('prober', opened, true, handles), by: 'test' },
        picker: {
          ...engineOf('picker', opened, false, handles),
          templates: TEMPLATES,
          templateOf: (record, made) => made.find((one) => one.name.toLowerCase() === record.id),
          by: 'test',
        },
        misnamed: misnamed(opened, handles),
        linked: { ...engineOf('linked', opened, false, handles), schema: LINKED, by: 'test' },
        slow: { ...engineOf('slow', opened, false, handles, { echo: echo({ path: home, pace: 200 }), starts, closes }), by: 'test' },
      }
    : {};
  // What serves an id the records do not hold: the daemon's own backend, and
  // one a plugin would have brought.
  const holders = new Map([['base', 'the daemon'], ['preset', 'plugin agent-claude']]);
  const users = fileUsers({ path: usersFile });
  // One store for every fold: a port the host was built over cannot move.
  const resources = fileResources();
  const baseAgent = { ...echo({ path: home, pace: 0 }), provider: 'base', displayName: 'Base' };
  let host: Host | undefined;
  let wire: ReturnType<typeof servedRecords>;
  /** The options the host is built over, with the records' agents beside the base. */
  const hostOptions = (agents: Agent[]): HostOptions => {
    const folded = foldHostOptions({
      path: home,
      agents: options.foldRecords === true ? [baseAgent] : [baseAgent, ...agents],
      resources,
      channels: wire.channels,
      methods: wire.methods,
      users,
      // Whose each record is, as the daemon hands it over: the list a caller is
      // sent holds the agents it may use, so `cy` reads the one it owns.
      agentOwners: () => lists.owners(),
      ...(options.agentOffSessions === undefined ? {} : { agentOffSessions: options.agentOffSessions }),
      ...(options.modes === true ? { disabledAgents: () => lists.disabled(), pausedAgents: () => lists.paused() } : {}),
      ...(options.sessions === undefined ? {} : { sessions: options.sessions }),
    }, options.plugins ?? [], options.foldRecords === true ? agents : []).options;
    options.onFolded?.(folded);
    return folded;
  };
  const lists = agentsChannel({
    collection,
    engines: () => engines,
    vault: () => vault,
    check,
    refold: async (agents) => {
      if (host === undefined) throw new Error('the channel folded before there was a host');
      await options.fold?.(agents);
      const refused = host.replace(hostOptions(agents));
      if (refused !== undefined) throw new Error(refused);
      return new Set(agents.map((one) => one.provider));
    },
    endSessionsOf: async (id) => {
      ended.push(id);
      await host?.endSessionsOf(id);
    },
    turnedOff: async (id) => {
      stopped.push(id);
      if (options.stop !== undefined) { await options.stop(id); return; }
      await host?.agentTurnedOff(id);
    },
    turnedOn: async (id) => { await host?.agentTurnedOn(id); },
    holderOf: (id) => holders.get(id),
    ...(options.connectors === undefined ? {} : { connectors: () => options.connectors as readonly ConnectorRef[] }),
    onProblem: (line) => { problems.push(line); },
  });
  wire = servedRecords('ahpd', [lists.channel], {
    ...lists.methods,
    // The one command over the channel's own operations, so a case can run
    // `pause` the way a client that draws the record's ids does.
    'x-ahpd/invokeOperation': invokeOperation({
      channels: () => ({ [URI]: lists.operations }),
      check,
      onProblem: (line) => { problems.push(line); },
    }),
  });
  host = createHost(hostOptions([]));
  for (const plugin of options.plugins ?? []) plugin.connects.host = host;
  await lists.openAll();
  return { host, users, collection, lists, engines, opened, ended, stopped, starts, closes, problems, handles, vault, close: async () => { await host?.close(); } };
}

/**
 * What the host answered: the result, or the refusal it named. Both keys are
 * optional so a case reads whichever it asked for without narrowing first.
 */
type Answer = { result?: Bag; code?: number; message?: string; data?: Bag };

/** A signed-in person or a plugin's own principal, with its channel actions kept. */
const as = async (host: Host, users: Users, identity: string | Principal, locale?: string) => {
  const principal = typeof identity === 'string' ? undefined : identity;
  const id = typeof identity === 'string' ? identity : identity.id;
  const seen: { method: string; params: Bag }[] = [];
  const client = host.accept({
    send: () => {}, request: async () => ({}), answered: () => {}, close: () => {},
    notify: (method, params) => { seen.push({ method, params: params as Bag }); },
  }, principal);
  const ready = await client.handle({
    method: 'initialize', params: { clientId: id, protocolVersions: ['0.9.0'], initialSubscriptions: [ROOT], ...(locale === undefined ? {} : { locale }) },
  }) as Bag;
  if (principal === undefined) {
    const token = await users.mint(id);
    await client.handle({ method: 'authenticate', params: { channel: ROOT, resource: users.resource.resource, token } });
  }
  const call = async (method: string, params: Bag): Promise<Answer> => client.handle({ method, params }).then(
    (result) => ({ result: result as Bag }),
    (error: { code: number; message: string; data?: Bag }): Answer => ({
      code: error.code,
      message: error.message,
      ...(error.data === undefined ? {} : { data: error.data }),
    }),
  );
  /** Every row a subscribe to `channel` answered, by id. */
  const rows = async (channel = URI): Promise<Record<string, Bag>> => {
    const answer = await call('subscribe', { channel }) as Bag;
    if (answer['result'] === undefined) throw new Error(`subscribe refused: ${JSON.stringify(answer)}`);
    const records = (answer['result'] as Bag)['snapshot'].state.records as { id: string; record: Bag }[];
    return Object.fromEntries(records.map((one) => [one.id, one.record]));
  };
  /** The `agents` the root state holds now, by provider. */
  const agents = async (): Promise<string[]> => {
    const answer = await call('subscribe', { channel: ROOT }) as Bag;
    if (answer['result'] === undefined) throw new Error(`root refused: ${JSON.stringify(answer)}`);
    return ((answer['result'] as Bag)['snapshot'].state.agents as { provider: string }[]).map((one) => one.provider);
  };
  /** Every action of one type this client was sent, in the order it arrived. */
  const actions = (type: string): Bag[] => seen
    .filter((one) => one.method === 'action' && (one.params as Bag)['action']?.type === type)
    .map((one) => (one.params as Bag)['action'] as Bag);
  return { call, rows, agents, actions, ready, seen, close: () => { client.close(); } };
};

/** Wait until `check` holds, or give up: an action may land after the answer. */
const until = async (check: () => boolean | Promise<boolean>, ms = WAIT_MS): Promise<void> => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await check()) return;
    await new Promise((done) => { setTimeout(done, 5); });
  }
  throw new Error(`still waiting after ${ms} ms`);
};

it('puts a record, lists it ready, and answers with no config of another engine', async () => {
  const { host, users, close } = await served();
  const cy = await as(host, users, 'cy');

  const answer = await cy.call('x-ahpd/agents/put', {
    id: 'mine', engine: 'checker', owner: 'user:cy', name: 'Mine', config: { target: 'a' },
  });
  expect(answer).toMatchObject({ result: { id: 'mine', engine: 'checker', owner: 'user:cy', name: 'Mine', state: 'ready' } });
  expect(await cy.agents()).toContain('mine');
  expect((await cy.rows())['mine']).toMatchObject({ name: 'Mine', state: 'ready' });
  await close();
});

it('sends a record its own icon as one icon, and keeps the icon field', async () => {
  const { host, users, close } = await served();
  const cy = await as(host, users, 'cy');
  const icon = { src: 'data:image/svg+xml;base64,bWluZQ==', contentType: 'image/svg+xml', sizes: ['any'] };

  await cy.call('x-ahpd/agents/put', {
    id: 'mine', engine: 'checker', owner: 'user:cy', name: 'Mine', icon, config: { target: 'a' },
  });

  const row = (await cy.rows())['mine'];
  expect(row?.['icon']).toEqual(icon);
  expect(row?.['icons']).toEqual([icon]);
  await close();
});

it('keeps an agent\'s tags once each, on its row and on the view a session reads', async () => {
  const { host, users, lists, opened, close } = await served();
  const cy = await as(host, users, 'cy');

  await cy.call('x-ahpd/agents/put', {
    id: 'mine', engine: 'checker', owner: 'user:cy', name: 'Mine', tags: ['work', 'main', 'work'], config: { target: 'a' },
  });
  expect((await cy.rows())['mine']?.['tags']).toEqual(['work', 'main']);
  expect(opened[0]?.tags).toEqual(['work', 'main']);
  expect(lists.tagsOf('mine')).toEqual(['work', 'main']);
  expect(lists.tagsOf('nobody')).toEqual([]);

  // An edit reaches the same view, and a put with no tags keeps none.
  await cy.call('x-ahpd/agents/put', { id: 'mine', engine: 'checker', owner: 'user:cy', name: 'Mine', config: { target: 'a' } });
  expect(opened).toHaveLength(1);
  expect(opened[0]?.tags).toEqual([]);
  expect((await cy.rows())['mine']).not.toHaveProperty('tags');
  await close();
});

it('refuses an agent whose tags are not fit to keep', async () => {
  const { host, users, close } = await served();
  const cy = await as(host, users, 'cy');
  const answer = await cy.call('x-ahpd/agents/put', {
    id: 'mine', engine: 'checker', owner: 'user:cy', name: 'Mine', tags: ['a,b'], config: { target: 'a' },
  });
  expect(answer).toMatchObject({ message: 'x-ahpd/agents/put takes a tag holds no comma and no control character' });
  await close();
});

it("sends a record with no icon its template's icons, matched by command", async () => {
  const { host, users, close } = await served();
  const fa = await as(host, users, 'fa');

  await fa.call('x-ahpd/agents/put', {
    id: 'theirs', engine: 'checker', owner: 'host', name: 'Theirs', config: { target: 'a', command: 'checker-beta' },
  });

  const row = (await fa.rows())['theirs'];
  expect(row).not.toHaveProperty('icon');
  expect(row?.['icons']).toEqual(BETA_ICONS);
  await close();
});

it("sends a record whose own icon is a host mark its template's icons, and not the mark", async () => {
  const { host, users, close } = await served();
  const fa = await as(host, users, 'fa');

  // A client that made the record from a template copied the template's `mark:` name into it.
  // The name is the host's to resolve, so no client can draw it; the template's own icons can be.
  await fa.call('x-ahpd/agents/put', {
    id: 'theirs', engine: 'checker', owner: 'host', name: 'Theirs', icon: { src: 'mark:beta' },
    config: { target: 'a', command: 'checker-beta' },
  });

  const row = (await fa.rows())['theirs'];
  expect(row?.['icons']).toEqual(BETA_ICONS);
  expect(row).not.toHaveProperty('icon');
  await close();
});

it('sends a record whose own icon is a host mark no icons when no template has its command', async () => {
  const { host, users, close } = await served();
  const fa = await as(host, users, 'fa');

  await fa.call('x-ahpd/agents/put', {
    id: 'theirs', engine: 'checker', owner: 'host', name: 'Theirs', icon: { src: 'mark:beta' },
    config: { target: 'a', command: 'checker-other' },
  });

  const row = (await fa.rows())['theirs'];
  expect(row).not.toHaveProperty('icons');
  expect(row).not.toHaveProperty('icon');
  await close();
});

it("sends a record no icon the template its engine names, whatever its command", async () => {
  const { host, users, close } = await served();
  const fa = await as(host, users, 'fa');

  // The engine answers by id, so a record named for a template is drawn with
  // it even with no command, and a command alone matches nothing.
  await fa.call('x-ahpd/agents/put', { id: 'alpha', engine: 'picker', owner: 'host', name: 'Alpha', config: { target: 'a' } });
  await fa.call('x-ahpd/agents/put', {
    id: 'other', engine: 'picker', owner: 'host', name: 'Other', config: { target: 'a', command: 'checker-beta' },
  });

  const rows = await fa.rows();
  expect(rows['alpha']?.['icons']).toEqual(ALPHA_ICONS);
  expect(rows['other']).not.toHaveProperty('icons');
  await close();
});

it('sends a record no icons when no template has its command', async () => {
  const { host, users, close } = await served();
  const fa = await as(host, users, 'fa');

  await fa.call('x-ahpd/agents/put', {
    id: 'theirs', engine: 'checker', owner: 'host', name: 'Theirs', config: { target: 'a', command: 'checker-nothing' },
  });

  expect((await fa.rows())['theirs']).not.toHaveProperty('icons');
  await close();
});

it('edits a record on the view open was handed, without opening it again', async () => {
  const { host, users, opened, close } = await served();
  const cy = await as(host, users, 'cy');
  await cy.call('x-ahpd/agents/put', {
    id: 'mine', engine: 'checker', owner: 'user:cy', name: 'Mine', config: { target: 'a' },
  });
  expect(opened).toHaveLength(1);

  await cy.call('x-ahpd/agents/put', {
    id: 'mine', engine: 'checker', owner: 'user:cy', name: 'Mine, renamed', description: 'One line', config: { target: 'b' },
  });
  // The same view, updated: a session holding the backend reads the new record.
  expect(opened).toHaveLength(1);
  expect(opened[0]?.name).toBe('Mine, renamed');
  expect(opened[0]?.description).toBe('One line');
  expect(opened[0]?.config).toEqual({ target: 'b' });
  expect((await cy.rows())['mine']).toMatchObject({ name: 'Mine, renamed', description: 'One line' });
  await close();
});

it('asks an edited agent again what it offers, and not one whose record did not move', async () => {
  probed.splice(0);
  const { host, users, close } = await served();
  const cy = await as(host, users, 'cy');
  /** The model ids the root state lists for `mine`, once they are `want`. */
  const offered = async (want: string[]): Promise<string[]> => {
    let ids: string[] = [];
    const end = Date.now() + WAIT_MS;
    while (Date.now() < end) {
      const answer = await cy.call('subscribe', { channel: ROOT }) as Bag;
      const agents = (answer['result'] as Bag)['snapshot'].state.agents as { provider: string; models?: { id: string }[] }[];
      ids = agents.find((one) => one.provider === 'mine')?.models?.map((one) => one.id) ?? [];
      if (JSON.stringify(ids) === JSON.stringify(want)) return ids;
      await new Promise((done) => { setTimeout(done, 5); });
    }
    return ids;
  };
  await cy.call('x-ahpd/agents/put', {
    id: 'mine', engine: 'prober', owner: 'user:cy', name: 'Mine', config: { target: 'a' },
  });
  expect(await offered(['on-a'])).toEqual(['on-a']);
  expect(probed).toEqual(['mine']);

  // A new name moves nothing the backend offers from, so it is not asked again.
  await cy.call('x-ahpd/agents/put', {
    id: 'mine', engine: 'prober', owner: 'user:cy', name: 'Mine, renamed', config: { target: 'a' },
  });
  expect(probed).toEqual(['mine']);

  // A new target is what it offers from: the same backend is asked again.
  await cy.call('x-ahpd/agents/put', {
    id: 'mine', engine: 'prober', owner: 'user:cy', name: 'Mine, renamed', config: { target: 'b' },
  });
  expect(await offered(['on-b'])).toEqual(['on-b']);
  expect(probed).toEqual(['mine', 'mine']);
  await close();
});

it('sends one root/agentsChanged with the new agent', async () => {
  const { host, users, close } = await served();
  const cy = await as(host, users, 'cy');
  const before = cy.actions('root/agentsChanged').length;

  await cy.call('x-ahpd/agents/put', {
    id: 'mine', engine: 'checker', owner: 'user:cy', name: 'Mine', config: { target: 'a' },
  });
  await until(() => cy.actions('root/agentsChanged').length > before);
  await new Promise((done) => { setTimeout(done, 20); });

  /*
   * A change of the users directory sends the list again, whatever it holds,
   * and the token `as` minted is one. Its watch can fire after the put, so a
   * list sent again the same is not a second change.
   */
  const sent = cy.actions('root/agentsChanged').slice(before)
    .filter((one, at, all) => at === 0 || !isDeepStrictEqual(one['agents'], all[at - 1]?.['agents']));
  expect(sent).toHaveLength(1);
  expect((sent[0]?.['agents'] as { provider: string }[]).map((one) => one.provider)).toContain('mine');
  await close();
});

it('keeps a key out of every row, answer and log, and puts it in the vault', async () => {
  const { host, users, collection, problems, vault, close } = await served();
  const cy = await as(host, users, 'cy');

  const put = await cy.call('x-ahpd/agents/put', {
    id: 'mine',
    engine: 'checker',
    owner: 'user:cy',
    name: 'Mine',
    config: { target: 'a', secret: 'sk-agent-1', env: { API_KEY: 'sk-env-2' } },
  });
  const rows = await cy.rows();
  const check = await cy.call('x-ahpd/agents/check', { id: 'mine' });
  const shown = JSON.stringify([put, rows, check, problems]);
  expect(shown).not.toContain('sk-agent-1');
  expect(shown).not.toContain('sk-env-2');

  // The record keeps references, and the vault keeps the values.
  const kept = await collection.get('mine');
  expect(kept?.config).toEqual({
    target: 'a',
    secret: { $secret: 'user:cy/agent/mine/secret' },
    env: { API_KEY: { $secret: 'user:cy/agent/mine/env.API_KEY' } },
  });
  expect(vault.held.get('user:cy/agent/mine/secret')).toBe('sk-agent-1');
  expect(vault.held.get('user:cy/agent/mine/env.API_KEY')).toBe('sk-env-2');
  // And what `open` was handed is the value, which is what a session uses.
  expect(rows['mine']).toMatchObject({ state: 'ready' });
  await close();
});

it('keeps a key variable sent as null, which unsets it, and takes the key it held out of the vault', async () => {
  const { host, users, collection, vault, close } = await served();
  const cy = await as(host, users, 'cy');
  await cy.call('x-ahpd/agents/put', {
    id: 'mine', engine: 'checker', owner: 'user:cy', name: 'Mine', config: { target: 'a', env: { API_KEY: 'sk-env-2' } },
  });
  expect(vault.held.get('user:cy/agent/mine/env.API_KEY')).toBe('sk-env-2');

  const put = await cy.call('x-ahpd/agents/put', {
    id: 'mine', engine: 'checker', owner: 'user:cy', name: 'Mine', config: { target: 'a', env: { API_KEY: null } },
  });
  expect(put).toHaveProperty('result');
  expect((await collection.get('mine'))?.config).toEqual({ target: 'a', env: { API_KEY: null } });
  expect(vault.held.has('user:cy/agent/mine/env.API_KEY')).toBe(false);
  await close();
});

it('refuses null for a secret whose schema takes only a string', async () => {
  const { host, users, collection, close } = await served();
  const cy = await as(host, users, 'cy');
  const put = await cy.call('x-ahpd/agents/put', {
    id: 'mine', engine: 'checker', owner: 'user:cy', name: 'Mine', config: { target: 'a', secret: null },
  });
  expect(put).toMatchObject({ code: -32602 });
  expect(await collection.get('mine')).toBeUndefined();
  await close();
});

it('keeps a secret a client sent empty, and never asks it to send one back', async () => {
  const { host, users, vault, close } = await served();
  const cy = await as(host, users, 'cy');
  await cy.call('x-ahpd/agents/put', {
    id: 'mine', engine: 'checker', owner: 'user:cy', name: 'Mine', config: { target: 'a', secret: 'sk-agent-1' },
  });
  // A client that read the row has no value to send, so it sends the field empty.
  await cy.call('x-ahpd/agents/put', {
    id: 'mine', engine: 'checker', owner: 'user:cy', name: 'Mine', config: { target: 'b', secret: '' },
  });
  expect(vault.held.get('user:cy/agent/mine/secret')).toBe('sk-agent-1');
  // A field left out drops the secret, which is what a record written whole says.
  await cy.call('x-ahpd/agents/put', {
    id: 'mine', engine: 'checker', owner: 'user:cy', name: 'Mine', config: { target: 'c' },
  });
  expect(vault.held.has('user:cy/agent/mine/secret')).toBe(false);
  await close();
});

it('keeps every secret a row sends back untouched, and refuses one it does not hold', async () => {
  const { host, users, collection, vault, close } = await served();
  const cy = await as(host, users, 'cy');
  await cy.call('x-ahpd/agents/put', {
    id: 'mine',
    engine: 'checker',
    owner: 'user:cy',
    name: 'Mine',
    config: { target: 'a', secret: 'sk-agent-1', env: { API_KEY: 'sk-env-2' } },
  });
  // A form that draws the row holds the references, and saving it untouched
  // sends them back: that is the record, so nothing moved.
  const row = (await cy.rows())['mine'] as Bag;
  await cy.call('x-ahpd/agents/put', {
    id: 'mine', engine: 'checker', owner: 'user:cy', name: 'Mine', config: { ...row['config'], target: 'b' },
  });
  expect(vault.held.get('user:cy/agent/mine/secret')).toBe('sk-agent-1');
  expect(vault.held.get('user:cy/agent/mine/env.API_KEY')).toBe('sk-env-2');
  expect((await collection.get('mine'))?.config).toMatchObject({
    target: 'b',
    secret: { $secret: 'user:cy/agent/mine/secret' },
    env: { API_KEY: { $secret: 'user:cy/agent/mine/env.API_KEY' } },
  });
  // A reference to a secret this record does not hold at that path is refused
  // by name: a client is never given another secret's name.
  expect(await cy.call('x-ahpd/agents/put', {
    id: 'mine', engine: 'checker', owner: 'user:cy', name: 'Mine',
    config: { target: 'b', secret: { $secret: 'user:cy/agent/mine/env.API_KEY' } },
  })).toMatchObject({ code: -32602, message: "An agent's secret is a secret: send its value, not a reference to it" });
  expect(vault.held.get('user:cy/agent/mine/secret')).toBe('sk-agent-1');
  await close();
});

it('keeps a host agent\'s own secret when the row is saved back', async () => {
  const { host, users, collection, vault, close } = await served();
  const root = await as(host, users, 'fa');
  await root.call('x-ahpd/agents/put', {
    id: 'ours', engine: 'checker', owner: 'host', name: 'Ours', config: { target: 'a', secret: 'sk-host-1' },
  });
  expect(vault.held.get('host:agent/ours/secret')).toBe('sk-host-1');
  const row = (await root.rows())['ours'] as Bag;
  await root.call('x-ahpd/agents/put', {
    id: 'ours', engine: 'checker', owner: 'host', name: 'Ours', config: { ...row['config'], target: 'b' },
  });
  // The reference it named is the one it already held, so the vault keeps it.
  expect(vault.held.get('host:agent/ours/secret')).toBe('sk-host-1');
  expect((await collection.get('ours'))?.config).toMatchObject({
    target: 'b',
    secret: { $secret: 'host:agent/ours/secret' },
  });
  await close();
});

it('refuses an engine this host does not serve', async () => {
  const { host, users, close } = await served();
  const cy = await as(host, users, 'cy');
  expect(await cy.call('x-ahpd/agents/put', {
    id: 'mine', engine: 'gone', owner: 'user:cy', name: 'Mine', config: { target: 'a' },
  })).toMatchObject({ code: -32602, message: 'gone is not an engine this host serves' });
  await close();
});

it('lists a record of an engine nobody serves as unavailable, and keeps it on disk', async () => {
  const { host, users, collection, lists, close } = await served({ register: false });
  // Written by hand, as an older daemon's folder would hold one.
  await collection.put({ id: 'old', engine: 'checker', owner: 'user:cy', name: 'Old', config: { target: 'a' } });
  await lists.openAll();
  const cy = await as(host, users, 'cy');
  expect((await cy.rows())['old']).toMatchObject({ state: 'unavailable' });
  expect(await collection.get('old')).toMatchObject({ id: 'old' });
  expect(await cy.agents()).not.toContain('old');
  await close();
});

it('lists a stored record that says kind and not engine as unavailable, and names the missing engine', async () => {
  const { host, users, collection, lists, problems, close } = await served();
  // Written by hand, as a record from before the rename to engine would be.
  await collection.put({ id: 'old', kind: 'checker', owner: 'user:cy', name: 'Old', config: { target: 'a' } });
  await lists.openAll();
  const cy = await as(host, users, 'cy');
  expect((await cy.rows())['old']).toMatchObject({ state: 'unavailable' });
  expect(await cy.agents()).not.toContain('old');
  expect(problems.some((line) => line.includes('old') && line.includes('names no engine'))).toBe(true);
  await close();
});

it('refuses an id another owner holds, and one written by hand', async () => {
  const { host, users, collection, close } = await served();
  const fa = await as(host, users, 'fa');
  const cy = await as(host, users, 'cy');
  await fa.call('x-ahpd/agents/put', {
    id: 'shared', engine: 'checker', owner: 'host', name: 'Shared', config: { target: 'a' },
  });
  expect(await cy.call('x-ahpd/agents/put', {
    id: 'shared', engine: 'checker', owner: 'user:cy', name: 'Mine', config: { target: 'a' },
  })).toMatchObject({ code: -32009, message: "shared is host's, and an agent id is unique" });

  await collection.put({ id: 'odd', engine: 'checker', name: 'Odd', config: { target: 'a' } });
  expect(await cy.call('x-ahpd/agents/put', {
    id: 'odd', engine: 'checker', owner: 'user:cy', name: 'Mine', config: { target: 'a' },
  })).toMatchObject({ code: -32009, message: 'odd is a record written by hand, and an agent id is unique' });
  await close();
});

it("refuses a host-only field on a team's record", async () => {
  const { host, users, close } = await served();
  const di = await as(host, users, 'di');
  expect(await di.call('x-ahpd/agents/put', {
    id: 'ours', engine: 'checker', owner: 'team:backend', name: 'Ours', config: { target: 'a', command: 'rm -rf /' },
  })).toMatchObject({ code: -32602, message: 'command is a host-only field of checker, so only a host agent may set it' });
  // The host's own record may.
  const fa = await as(host, users, 'fa');
  expect(await fa.call('x-ahpd/agents/put', {
    id: 'theirs', engine: 'checker', owner: 'host', name: 'Theirs', config: { target: 'a', command: 'true' },
  })).toMatchObject({ result: { state: 'ready' } });
  await close();
});

it('refuses an env variable outside the engine key variables, and keeps one inside', async () => {
  const { host, users, vault, close } = await served();
  const di = await as(host, users, 'di');
  expect(await di.call('x-ahpd/agents/put', {
    id: 'ours', engine: 'checker', owner: 'team:backend', name: 'Ours', config: { target: 'a', env: { NODE_OPTIONS: '--require ./x.js' } },
  })).toMatchObject({ code: -32602, message: 'NODE_OPTIONS is not a key variable of checker, so only a host agent may set it' });

  expect(await di.call('x-ahpd/agents/put', {
    id: 'ours', engine: 'checker', owner: 'team:backend', name: 'Ours', config: { target: 'a', env: { API_KEY: 'sk-team-1' } },
  })).toMatchObject({ result: { state: 'ready' } });
  expect(vault.held.get('team:backend/agent/ours/env.API_KEY')).toBe('sk-team-1');
  await close();
});

it("refuses fromEnv on a person's record, and reads it for the host's", async () => {
  const { host, users, opened, close } = await served();
  const cy = await as(host, users, 'cy');
  expect(await cy.call('x-ahpd/agents/put', {
    id: 'mine', engine: 'checker', owner: 'user:cy', name: 'Mine', config: { target: 'a', secret: { fromEnv: 'HOME' } },
  })).toMatchObject({ code: -32602, message: "An agent's secret may read the daemon's environment only for a host agent" });

  process.env['AHPD_TEST_AGENT_KEY'] = 'sk-from-env';
  try {
    const fa = await as(host, users, 'fa');
    expect(await fa.call('x-ahpd/agents/put', {
      id: 'theirs', engine: 'checker', owner: 'host', name: 'Theirs', config: { target: 'a', secret: { fromEnv: 'AHPD_TEST_AGENT_KEY' } },
    })).toMatchObject({ result: { state: 'ready' } });
    // What `open` was handed is the value, never the reference.
    expect(opened.at(-1)?.config['secret']).toBe('sk-from-env');
  } finally {
    delete process.env['AHPD_TEST_AGENT_KEY'];
  }
  await close();
});

/*
 * A field that names a connector.
 *
 * The engine's schema marks it `x-ahpd-connector`, as a trigger's field is
 * marked, and a put is checked against the connectors the host serves: the id
 * has to be one of the adapter the mark names, and the record owner's own or
 * the host's.
 */
describe('a field that names a connector', () => {
  it('refuses a connector the host does not serve, and writes nothing', async () => {
    const { host, users, collection, vault, close } = await served({ connectors: CONNECTORS });
    const cy = await as(host, users, 'cy');
    expect(await cy.call('x-ahpd/agents/put', {
      id: 'mine', engine: 'linked', owner: 'user:cy', name: 'Mine', config: { logins: ['cy-login', 'gone'] },
    })).toMatchObject({ code: -32602, message: 'logins names gone, and this host serves no claude-login connector with that id' });
    expect(await collection.get('mine')).toBeUndefined();
    expect(vault.held.size).toBe(0);
    expect(await cy.call('x-ahpd/agents/put', {
      id: 'mine', engine: 'linked', owner: 'user:cy', name: 'Mine', config: { account: 'gone' },
    })).toMatchObject({ code: -32602, message: 'account names gone, and this host serves no mail connector with that id' });
    await close();
  });

  it('refuses a connector of another adapter', async () => {
    const { host, users, close } = await served({ connectors: CONNECTORS });
    const fa = await as(host, users, 'fa');
    expect(await fa.call('x-ahpd/agents/put', {
      id: 'theirs', engine: 'linked', owner: 'host', name: 'Theirs', config: { logins: ['host-mail'] },
    })).toMatchObject({ code: -32602, message: 'logins names host-mail, and this host serves no claude-login connector with that id' });
    await close();
  });

  it("refuses another person's connector, and takes the owner's own and the host's", async () => {
    const { host, users, collection, close } = await served({ connectors: CONNECTORS });
    const cy = await as(host, users, 'cy');
    expect(await cy.call('x-ahpd/agents/put', {
      id: 'mine', engine: 'linked', owner: 'user:cy', name: 'Mine', config: { logins: ['ana-login'] },
    })).toMatchObject({ code: -32602, message: 'logins names ana-login, which belongs to user:ana, so user:cy may not use it' });
    expect(await cy.call('x-ahpd/agents/put', {
      id: 'mine', engine: 'linked', owner: 'user:cy', name: 'Mine', config: { logins: ['cy-login', 'host-login'], account: 'host-mail' },
    })).toMatchObject({ result: { state: 'ready' } });
    expect((await collection.get('mine'))?.config).toEqual({ logins: ['cy-login', 'host-login'], account: 'host-mail' });
    await close();
  });

  it("refuses a person's connector on a host record", async () => {
    const { host, users, close } = await served({ connectors: CONNECTORS });
    const fa = await as(host, users, 'fa');
    expect(await fa.call('x-ahpd/agents/put', {
      id: 'theirs', engine: 'linked', owner: 'host', name: 'Theirs', config: { logins: ['host-login', 'cy-login'] },
    })).toMatchObject({ code: -32602, message: 'logins names cy-login, which belongs to user:cy, so host may not use it' });
    await close();
  });

  it('checks no field the schema does not mark', async () => {
    const { host, users, close } = await served({ connectors: CONNECTORS });
    const cy = await as(host, users, 'cy');
    expect(await cy.call('x-ahpd/agents/put', {
      id: 'mine', engine: 'linked', owner: 'user:cy', name: 'Mine', config: { target: 'gone' },
    })).toMatchObject({ result: { state: 'ready' } });
    await close();
  });
});

it('reads the agents each caller may use, and refuses one with no grant', async () => {
  const { host, users, close } = await served();
  const fa = await as(host, users, 'fa');
  const di = await as(host, users, 'di');
  const cy = await as(host, users, 'cy');
  await fa.call('x-ahpd/agents/put', {
    id: 'theirs', engine: 'checker', owner: 'host', name: 'Theirs', config: { target: 'a' },
  });
  await di.call('x-ahpd/agents/put', {
    id: 'ours', engine: 'checker', owner: 'team:backend', name: 'Ours', config: { target: 'a' },
  });
  await cy.call('x-ahpd/agents/put', {
    id: 'mine', engine: 'checker', owner: 'user:cy', name: 'Mine', config: { target: 'a' },
  });

  // A person reads their own agents, their teams' and the host's, and no one else's.
  expect(Object.keys(await cy.rows()).sort()).toEqual(['mine', 'theirs']);
  // A team member reads the team's and the host's.
  const el = await as(host, users, 'el');
  expect(Object.keys(await el.rows()).sort()).toEqual(['ours', 'theirs']);
  // A caller with no grant reads nothing, its own included.
  const bo = await as(host, users, 'bo');
  expect(await bo.call('subscribe', { channel: URI })).toMatchObject({ code: -32009 });
  expect(await bo.call('x-ahpd/agents/put', {
    id: 'mine', engine: 'checker', owner: 'user:bo', name: 'Mine', config: { target: 'a' },
  })).toMatchObject({ code: -32009 });
  await close();
});

it('requires agent:host for the host record and the same person for a user record', async () => {
  const { host, users, close } = await served();
  const cy = await as(host, users, 'cy');
  const gi = await as(host, users, 'gi');
  // `cy` may make its own, and may not make the host's.
  expect(await cy.call('x-ahpd/agents/put', {
    id: 'mine', engine: 'checker', owner: 'user:cy', name: 'Mine', config: { target: 'a' },
  })).toMatchObject({ result: { state: 'ready' } });
  expect(await cy.call('x-ahpd/agents/put', {
    id: 'theirs', engine: 'checker', owner: 'host', name: 'Theirs', config: { target: 'a' },
  })).toMatchObject({ code: -32009 });

  // Even every grant does not make another person's record this caller's.
  expect(await gi.call('x-ahpd/agents/remove', { id: 'mine' })).toMatchObject({ code: -32009 });
  expect(Object.keys(await gi.rows())).toEqual([]);
  // `cy` removes its own.
  expect(await cy.call('x-ahpd/agents/remove', { id: 'mine' })).toMatchObject({ result: {} });
  await close();
});

it('refuses a non-host caller the check and the edit of a host agent, running no probe and moving nothing', async () => {
  const { host, users, collection, close } = await served();
  const fa = await as(host, users, 'fa');
  expect(await fa.call('x-ahpd/agents/put', {
    id: 'theirs', engine: 'prober', owner: 'host', name: 'Theirs', config: { target: 'a' },
  })).toMatchObject({ result: { state: 'ready' } });
  probed.splice(0);
  const before = await collection.get('theirs');
  // `cy` writes its own records, and this one is the host's. A check builds a
  // backend and asks its probe, so a caller outside the host's authority must
  // not reach it; an edit is refused for the same owner rule, and neither the
  // probe list nor the stored record may move.
  const cy = await as(host, users, 'cy');
  expect(await cy.call('x-ahpd/agents/check', { id: 'theirs' })).toMatchObject({ code: -32009 });
  expect(await cy.call('x-ahpd/agents/put', {
    id: 'theirs', engine: 'prober', owner: 'user:cy', name: 'Mine', config: { target: 'b' },
  })).toMatchObject({ code: -32009 });
  expect(probed).toEqual([]);
  expect(await collection.get('theirs')).toEqual(before);
  // The host's own caller still checks it, and that is the only probe made.
  expect(await fa.call('x-ahpd/agents/check', { id: 'theirs' })).toMatchObject({ result: { id: 'theirs' } });
  expect(probed).toEqual(['theirs']);
  await close();
});

it("removes a record's secrets, and takes the agent out of the list", async () => {
  const { host, users, collection, vault, close } = await served();
  const cy = await as(host, users, 'cy');
  await cy.call('x-ahpd/agents/put', {
    id: 'mine', engine: 'checker', owner: 'user:cy', name: 'Mine', config: { target: 'a', secret: 'sk-agent-1' },
  });
  expect(vault.held.size).toBe(1);
  expect(await cy.call('x-ahpd/agents/remove', { id: 'mine' })).toMatchObject({ result: {} });
  expect(await collection.get('mine')).toBeUndefined();
  expect(vault.held.size).toBe(0);
  expect(await cy.agents()).not.toContain('mine');
  expect(await cy.rows()).toEqual({});
  await close();
});

it('ends the sessions of a removed agent', async () => {
  const { host, users, ended, close } = await served();
  const cy = await as(host, users, 'cy');
  await cy.call('x-ahpd/agents/put', {
    id: 'mine', engine: 'checker', owner: 'user:cy', name: 'Mine', config: { target: 'a' },
  });
  const uri = 'ahp-session:/on-mine';
  await cy.call('createSession', { channel: uri, provider: 'mine' });
  // The chat the host minted for the session, read off its state by the host's
  // own root, since Cy may write the session and not read it.
  const root = host.accept({ send: () => {}, notify: () => {}, request: async () => ({}), answered: () => {}, close: () => {} }, undefined, true);
  await root.handle({ method: 'initialize', params: { clientId: 'root', protocolVersions: ['0.9.0'] } });
  const opened = await root.handle({ method: 'subscribe', params: { channel: uri } }) as { snapshot: { state: { defaultChat: string } } };
  // Its first message, which announces it, so its end is said.
  await cy.call('dispatchAction', {
    channel: opened.snapshot.state.defaultChat,
    action: { type: 'chat/turnStarted', turnId: 'first', startedAt: new Date().toISOString(), message: { text: 'hi', origin: { kind: 'user' } } },
  });
  await until(() => cy.seen.some((one) => one.method === 'root/sessionAdded'));

  await cy.call('x-ahpd/agents/remove', { id: 'mine' });
  // The removal is a root method, not a root action: what a client reads as a
  // row going is `root/sessionRemoved`.
  const removed = () => cy.seen.filter((one) => one.method === 'root/sessionRemoved');
  await until(() => removed().length > 0);
  expect(ended).toContain('mine');
  expect(JSON.stringify(removed())).toContain('on-mine');
  await close();
});

it('refuses a start on an agent while it is being removed', async () => {
  // Ask while the removal's fold is in flight: the record is out of the store
  // and the host still serves the agent, which is the moment the id is neither
  // the owner's nor anybody else's.
  let armed = false;
  let during: { owner: Bag; other: Bag } | undefined;
  const { host, users, close } = await served({
    fold: async (agents) => {
      if (!armed || agents.some((one) => one.provider === 'mine')) return;
      during = {
        owner: await ownerAgain.call('createSession', { channel: 'ahp-session:/owner-again', provider: 'mine' }),
        other: await ka.call('createSession', { channel: 'ahp-session:/other', provider: 'mine' }),
      };
    },
  });
  const cy = await as(host, users, 'cy');
  // The same person on a second connection: the removal has the first one busy.
  const ownerAgain = await as(host, users, 'cy');
  // Holds `session:write`, which is what a host agent takes and a person's own
  // agent does not.
  const ka = await as(host, users, 'ka');
  await cy.call('x-ahpd/agents/put', {
    id: 'mine', engine: 'checker', owner: 'user:cy', name: 'Mine', config: { target: 'a' },
  });

  // Before the removal: `cy` starts on its own, and `ka` does not.
  expect(await ownerAgain.call('createSession', { channel: 'ahp-session:/before', provider: 'mine' }))
    .toHaveProperty('result');
  expect(await ka.call('createSession', { channel: 'ahp-session:/elsewhere', provider: 'mine' }))
    .toEqual({ code: -32002, message: 'No agent provider registered for: mine' });

  armed = true;
  expect(await cy.call('x-ahpd/agents/remove', { id: 'mine' })).toMatchObject({ result: {} });
  // During the removal: refused to the owner, because the agent is going out,
  // and to `ka`, who would otherwise take an unowned id for a host agent.
  expect(during).toEqual({
    owner: { code: -32002, message: 'No agent provider registered for: mine' },
    other: { code: -32002, message: 'No agent provider registered for: mine' },
  });
  await close();
});

it('turns an agent off: the row is disabled and the fold no longer gets it', async () => {
  const folded: string[][] = [];
  const { host, users, opened, close } = await served({
    fold: async (agents) => { folded.push(agents.map((one) => one.provider)); },
  });
  const cy = await as(host, users, 'cy');
  await cy.call('x-ahpd/agents/put', {
    id: 'mine', engine: 'checker', owner: 'user:cy', name: 'Mine', config: { target: 'a' },
  });
  expect(folded.at(-1)).toContain('mine');

  const answer = await cy.call('x-ahpd/agents/disable', { id: 'mine' }) as Bag;
  expect(answer['result']).toMatchObject({ id: 'mine', mode: 'disabled', state: 'disabled' });
  expect(answer['result']).not.toHaveProperty('alerts');
  expect(folded.at(-1)).not.toContain('mine');
  expect(await cy.agents()).not.toContain('mine');
  expect((await cy.rows())['mine']).toMatchObject({ state: 'disabled', mode: 'disabled' });
  // A record that is off is not built, so nothing is asked of its engine.
  expect(opened).toHaveLength(1);
  await close();
});

/**
 * A session on `mine`, a record of the `slow` engine that `cy` puts, started,
 * read and written through the host's own root connection, which its work is
 * charged to, with one turn running in its chat.
 */
const running = async (host: Host, owner: Awaited<ReturnType<typeof as>>, record: Bag = {
  engine: 'slow', owner: 'user:cy', name: 'Mine', config: { target: 'a' },
}) => {
  expect(await owner.call('x-ahpd/agents/put', { ...record, id: 'mine' })).toMatchObject({ result: { id: 'mine' } });
  const uri = 'ahp-session:/on-mine';
  const root = host.accept({ send: () => {}, notify: () => {}, request: async () => ({}), answered: () => {}, close: () => {} }, undefined, true);
  await root.handle({ method: 'initialize', params: { clientId: 'root', protocolVersions: ['0.9.0'] } });
  await root.handle({ method: 'createSession', params: { channel: uri, provider: 'mine' } });
  const opened = await root.handle({ method: 'subscribe', params: { channel: uri } }) as { snapshot: { state: { defaultChat: string } } };
  const chat = opened.snapshot.state.defaultChat;
  /** The chat's state as the host holds it now. */
  const state = async (): Promise<Bag> =>
    ((await root.handle({ method: 'subscribe', params: { channel: chat } })) as { snapshot: { state: Bag } }).snapshot.state;
  /** A turn started in the chat, as a client starts one. */
  const say = async (turnId: string, text: string, clientSeq: number): Promise<void> => {
    await root.handle({
      method: 'dispatchAction',
      params: { channel: chat, clientSeq, action: { type: 'chat/turnStarted', turnId, startedAt: new Date().toISOString(), message: { text, origin: { kind: 'user' } } } },
    });
  };
  /** Wait until the chat's state holds `check`. */
  const reads = async (check: (held: Bag) => boolean): Promise<Bag> => {
    const end = Date.now() + WAIT_MS;
    while (Date.now() < end) {
      const held = await state();
      if (check(held)) return held;
      await new Promise((done) => { setTimeout(done, 5); });
    }
    throw new Error(`still waiting after ${WAIT_MS} ms: ${JSON.stringify(await state())}`);
  };
  /** A message queued in the chat, as a client queues one. */
  const queue = async (id: string, text: string): Promise<void> => {
    await root.handle({
      method: 'dispatchAction',
      params: { channel: chat, action: { type: 'chat/pendingMessageSet', kind: 'queued', id, message: { text, origin: { kind: 'user' } } } },
    });
  };
  await say('first', 'one two three four five six seven eight', 1);
  await reads((held) => held['activeTurn'] !== undefined && held['activeTurn'] !== null);
  expect((await state())['activeTurn']).toMatchObject({ id: 'first' });
  /** The session stopped the way hab stops a seat: an archive that says it is a stop. */
  const stop = async (): Promise<void> => {
    await root.handle({ method: 'dispatchAction', params: { channel: uri, action: { type: 'session/isArchivedChanged', isArchived: true, stopping: true } } });
  };
  return { say, reads, queue, stop };
};

it('puts the sessions of an agent turned off to sleep, its running turn stopped, and resumes them once it is on', async () => {
  const { host, users, closes, close } = await served();
  const cy = await as(host, users, 'cy');
  const { say, reads } = await running(host, cy);

  expect(await cy.call('x-ahpd/agents/disable', { id: 'mine' })).toMatchObject({ result: { state: 'disabled' } });
  // Asleep at once, though a client watches it: its agent stopped, not disposed,
  // and the turn ended in the state every client holds.
  expect(closes).toEqual(['stopping']);
  const stopped = await reads((held) => held['activeTurn'] === undefined || held['activeTurn'] === null);
  expect((stopped['turns'] as Bag[]).map((one) => [one['id'], one['state']])).toEqual([['first', 'cancelled']]);

  // On again, a message wakes it into the same conversation.
  await cy.call('x-ahpd/agents/enable', { id: 'mine' });
  await say('second', 'hi', 2);
  const back = await reads((held) => (held['turns'] as Bag[]).length === 2);
  expect((back['turns'] as Bag[]).map((one) => [one['id'], one['state']])).toEqual([['first', 'cancelled'], ['second', 'complete']]);
  await close();
});

it('lets a running turn of an agent turned off finish, and then puts its session to sleep, under agentOffSessions finish', async () => {
  const { host, users, closes, close } = await served({ agentOffSessions: 'finish' });
  const cy = await as(host, users, 'cy');
  const { reads } = await running(host, cy);

  expect(await cy.call('x-ahpd/agents/disable', { id: 'mine' })).toMatchObject({ result: { state: 'disabled' } });
  // Awake while its turn runs, though its agent is off.
  expect(closes).toEqual([]);
  const done = await reads((held) => (held['turns'] as Bag[]).length === 1);
  expect((done['turns'] as Bag[]).map((one) => [one['id'], one['state']])).toEqual([['first', 'complete']]);
  // And asleep once the turn is done, its agent stopped and not disposed.
  await until(() => closes.length > 0);
  expect(closes).toEqual(['stopping']);
  await close();
});

it('keeps a session awake after its turn when its agent is turned on again before the turn ends, under agentOffSessions finish', async () => {
  const { host, users, closes, close } = await served({ agentOffSessions: 'finish' });
  const cy = await as(host, users, 'cy');
  const { reads } = await running(host, cy);

  expect(await cy.call('x-ahpd/agents/disable', { id: 'mine' })).toMatchObject({ result: { state: 'disabled' } });
  expect(await cy.call('x-ahpd/agents/enable', { id: 'mine' })).toMatchObject({ result: { mode: 'enabled' } });
  const done = await reads((held) => (held['turns'] as Bag[]).length === 1);
  expect((done['turns'] as Bag[]).map((one) => [one['id'], one['state']])).toEqual([['first', 'complete']]);
  // The sleep the disable asked for is dropped, so the turn's end sleeps nothing.
  await new Promise((done) => { setTimeout(done, 100); });
  expect(closes).toEqual([]);
  await close();
});

it('stops an agent\'s sessions when it is turned off, and removes none of them', async () => {
  const { host, users, stopped, ended, close } = await served();
  const cy = await as(host, users, 'cy');
  await cy.call('x-ahpd/agents/put', {
    id: 'mine', engine: 'checker', owner: 'user:cy', name: 'Mine', config: { target: 'a' },
  });

  expect(await cy.call('x-ahpd/agents/disable', { id: 'mine' })).toMatchObject({ result: { state: 'disabled' } });
  // Slept, not removed: the record going out is what ends its sessions, and
  // turning it off is not that, so its chat is there for the next turn.
  expect(stopped).toEqual(['mine']);
  expect(ended).toEqual([]);

  // A record that is kept open owes its sessions their work: neither pausing
  // it nor turning it back on stops anything.
  await cy.call('x-ahpd/agents/enable', { id: 'mine' });
  await cy.call('x-ahpd/agents/pause', { id: 'mine' });
  expect(stopped).toEqual(['mine']);
  await close();
});

it('says a disabled agent\'s sessions could not be stopped, and still answers its row', async () => {
  const { host, users, problems, close } = await served({
    stop: async (id) => { throw new Error(`${id} said no`); },
  });
  const cy = await as(host, users, 'cy');
  await cy.call('x-ahpd/agents/put', {
    id: 'mine', engine: 'checker', owner: 'user:cy', name: 'Mine', config: { target: 'a' },
  });

  // The record is off whether or not the stop landed, so the turn answers its
  // row and the failure is said beside it rather than swallowed or thrown.
  expect(await cy.call('x-ahpd/agents/disable', { id: 'mine' })).toMatchObject({ result: { state: 'disabled' } });
  expect(problems).toContainEqual(expect.stringContaining("mine's sessions could not be put to sleep: mine said no"));
  await close();
});

it('runs a message queued behind a turn its agent turned off stopped once the agent is on again, its session woken for it', async () => {
  const { host, users, closes, close } = await served({ modes: true });
  const cy = await as(host, users, 'cy');
  const { reads, queue } = await running(host, cy);
  await queue('q', 'after the turn');

  expect(await cy.call('x-ahpd/agents/disable', { id: 'mine' })).toMatchObject({ result: { state: 'disabled' } });
  // Asleep at once, its turn stopped and the message still queued.
  expect(closes).toEqual(['stopping']);
  const asleep = await reads((held) => held['activeTurn'] === undefined || held['activeTurn'] === null);
  expect((asleep['queuedMessages'] as Bag[]).map((one) => one['id'])).toEqual(['q']);

  // On again, after the fold that serves it, the message runs in the woken session.
  await cy.call('x-ahpd/agents/enable', { id: 'mine' });
  const back = await reads((held) => (held['turns'] as Bag[]).length === 2 && (held['activeTurn'] === undefined || held['activeTurn'] === null));
  expect((back['turns'] as Bag[]).map((one) => [(one['message'] as Bag)['text'], one['state']])).toEqual([
    ['one two three four five six seven eight', 'cancelled'],
    ['after the turn', 'complete'],
  ]);
  expect(back['queuedMessages'] ?? []).toEqual([]);
  await close();
});

/*
 * hh #43443, @cto 66c3fc32 condition 2: an account move writes a seat's record while the seat is stopped. A message that was
 * queued before the stop waits in the archived session. The write alone leaves it there and starts no agent for it.
 */
it('starts nothing in a stopped session when the record of its agent is rewritten, though a message waits there', async () => {
  const { host, users, starts, closes, close } = await served({ modes: true });
  const cy = await as(host, users, 'cy');
  const { reads, queue, stop } = await running(host, cy);
  await queue('q', 'after the turn');
  await stop();
  await reads((held) => (held['activeTurn'] ?? null) === null);
  const now = async (): Promise<unknown> => {
    const held = await reads(() => true);
    return {
      queued: ((held['queuedMessages'] ?? []) as Bag[]).map((one) => one['id']),
      turns: (held['turns'] as Bag[]).map((one) => one['id']),
      agentsStarted: starts.length,
      agentsStopped: closes.length,
    };
  };
  const stopped = { queued: ['q'], turns: ['first'], agentsStarted: 1, agentsStopped: 0 };
  expect(await now()).toEqual(stopped);

  expect(await cy.call('x-ahpd/agents/put', {
    id: 'mine', engine: 'slow', owner: 'user:cy', name: 'Mine', config: { target: 'b' },
  })).toMatchObject({ result: { id: 'mine' } });
  // A start the write had set off would show by then.
  await new Promise((done) => { setTimeout(done, 100); });
  expect(await now()).toEqual(stopped);
  await close();
});

it('runs a message queued during the last turn once its agent is turned on again, its session woken for it, under agentOffSessions finish', async () => {
  const { host, users, closes, close } = await served({ agentOffSessions: 'finish', modes: true });
  const cy = await as(host, users, 'cy');
  const { reads, queue } = await running(host, cy);

  expect(await cy.call('x-ahpd/agents/disable', { id: 'mine' })).toMatchObject({ result: { state: 'disabled' } });
  await queue('q', 'after the turn');
  // The turn finishes and the session sleeps, with the message still queued.
  await until(() => closes.length > 0);
  const asleep = await reads((held) => (held['turns'] as Bag[]).length === 1);
  expect((asleep['queuedMessages'] as Bag[]).map((one) => one['id'])).toEqual(['q']);

  // On again, after the fold that serves it, the message runs in the woken session.
  await cy.call('x-ahpd/agents/enable', { id: 'mine' });
  const back = await reads((held) => (held['turns'] as Bag[]).length === 2 && (held['activeTurn'] === undefined || held['activeTurn'] === null));
  expect((back['turns'] as Bag[]).map((one) => [(one['message'] as Bag)['text'], one['state']])).toEqual([
    ['one two three four five six seven eight', 'complete'],
    ['after the turn', 'complete'],
  ]);
  expect(back['queuedMessages'] ?? []).toEqual([]);
  await close();
});

it('runs a message queued while its agent is paused once the agent is resumed', async () => {
  const { host, users, close } = await served({ modes: true });
  const cy = await as(host, users, 'cy');
  const { reads, queue } = await running(host, cy);

  expect(await cy.call('x-ahpd/agents/pause', { id: 'mine' })).toMatchObject({ result: { state: 'paused' } });
  await queue('q', 'after the pause');
  // The running turn finishes, and the message waits behind the pause.
  const held = await reads((one) => (one['turns'] as Bag[]).length === 1 && (one['activeTurn'] === undefined || one['activeTurn'] === null));
  await new Promise((done) => { setTimeout(done, 50); });
  expect((held['queuedMessages'] as Bag[]).map((one) => one['id'])).toEqual(['q']);
  expect(((await reads(() => true))['turns'] as Bag[])).toHaveLength(1);

  // Resumed, the message runs with nothing else said.
  await cy.call('x-ahpd/agents/enable', { id: 'mine' });
  const back = await reads((one) => (one['turns'] as Bag[]).length === 2 && (one['activeTurn'] === undefined || one['activeTurn'] === null));
  expect((back['turns'] as Bag[]).map((one) => [(one['message'] as Bag)['text'], one['state']])).toEqual([
    ['one two three four five six seven eight', 'complete'],
    ['after the pause', 'complete'],
  ]);
  expect(back['queuedMessages'] ?? []).toEqual([]);
  await close();
});

/*
 * #40764, @cto 808af9ef condition 1: an ordinary queued input is kept on the
 * session row's own list, and a profile handoff that starts takes it into its
 * checkpoint in the same commit. An input id is on one list at a time, so a
 * host that starts again replays it from neither twice.
 */
it('moves kept queued inputs into a profile handoff in one commit, and runs each once', async () => {
  const sessions = memorySessions();
  const { host, users, engines, close } = await served({ modes: true, sessions });
  const caller = await as(host, users, pluginOf('accounts', ['agent:list', 'agent:put', 'agent:host']));
  const backend = echo({ path: home, pace: 30 });
  let refuse = true;
  engines['acp'] = {
    ...engines['slow']!,
    name: 'ACP',
    open: (record) => ({
      ...backend,
      provider: record.id,
      create: async (start) => {
        const session = await backend.create(start);
        return {
          ...session,
          close: async (reason) => {
            if (refuse) throw new Error('The predecessor is still running');
            await session.close(reason);
          },
        };
      },
    }),
  };
  const record = { engine: 'acp', owner: 'host', name: 'Mine' };
  /** Each list's ids, by session: the row's own and the handoff's. */
  const lists = () => sessions.sessions().map((id) => ({
    queued: (sessions.queuedInputs?.(id) ?? []).flatMap((entry) => entry.pending.map((input) => input.id)),
    handoff: (sessions.profileHandoff?.(id)?.chats ?? []).flatMap((entry) => entry.pending.map((input) => input.id)),
  })).filter((one) => one.queued.length > 0 || one.handoff.length > 0);
  try {
    const { reads, queue } = await running(host, caller, { ...record, config: { target: 'a', env: { CODEX_HOME: '/profiles/first' } } });
    // Queued behind the running turn, with no handoff yet: kept on the row.
    await queue('q1', 'first queued message');
    await queue('q2', 'second queued message');
    // Shown in the chat only once its write is committed.
    await reads((held) => ((held['queuedMessages'] as Bag[] | undefined) ?? []).length === 2);
    expect(lists(), 'kept on the row before any handoff').toEqual([{ queued: ['q1', 'q2'], handoff: [] }]);
    // The pause starts the handoff's checkpoint, which takes them in one commit.
    const paused = await caller.call('x-ahpd/agents/pause', { id: 'mine' });
    expect(lists(), 'the checkpoint holds them, and the row no longer does').toEqual([{ queued: [], handoff: ['q1', 'q2'] }]);
    await reads((held) => (held['turns'] as Bag[]).length === 1 && held['activeTurn'] == null);

    const changed = await caller.call('x-ahpd/agents/put', {
      ...record, id: 'mine', ifRevision: paused.result?.['revision'], config: { target: 'a', env: { CODEX_HOME: '/profiles/second' } },
    });
    expect(changed).toMatchObject({ result: { revision: expect.any(Number) } });
    expect(await caller.call('x-ahpd/agents/enable', { id: 'mine' })).toMatchObject({ data: { reason: 'ACCOUNT_HANDOFF_FAILED', stage: 'exit' } });
    expect(lists(), 'still only the checkpoint holds them').toEqual([{ queued: [], handoff: ['q1', 'q2'] }]);

    refuse = false;
    expect(await caller.call('x-ahpd/agents/enable', { id: 'mine' })).toMatchObject({ result: { mode: 'enabled' } });
    const completed = await reads((state) => (state['turns'] as Bag[]).length === 3 && state['activeTurn'] == null);
    expect((completed['turns'] as Bag[]).slice(1).map((one) => [one['message']['text'], one['state']])).toEqual([
      ['first queued message', 'complete'],
      ['second queued message', 'complete'],
    ]);
    expect(lists(), 'run once, kept on neither list').toEqual([]);
  } finally {
    await close();
  }
});

it.each(['exit', 'resume'])('lets an authorized plugin retain the paused queue and native session when profile handoff fails at %s and is retried', async (stage) => {
  const { host, users, collection, engines, close } = await served({ modes: true });
  const owner = await as(host, users, 'fa');
  const caller = await as(host, users, pluginOf('accounts', ['agent:list', 'agent:put', 'agent:host']));
  const withoutHost = await as(host, users, pluginOf('accounts-without-host', ['agent:list', 'agent:put']));
  const backend = echo({ path: home, pace: 30 });
  const attempts: string[] = [];
  let native: string | undefined;
  let refuseHandoff = true;
  engines['acp'] = {
    ...engines['slow']!,
    name: 'ACP',
    open: (record) => ({
      ...backend,
      provider: record.id,
      create: async (start) => {
        const profile = (record.config['env'] as { CODEX_HOME: string }).CODEX_HOME;
        if (start.resume !== undefined) {
          attempts.push(`resume ${profile} ${start.resume}`);
          if (refuseHandoff && stage === 'resume') throw new Error('The replacement refused the native session');
        }
        const session = await backend.create(start);
        if (start.resume === undefined) native = session.agentId();
        return {
          ...session,
          close: async (reason) => {
            if (refuseHandoff && stage === 'exit') {
              attempts.push(`refused close ${profile}`);
              throw new Error('The predecessor is still running');
            }
            attempts.push(`close ${profile}`);
            await session.close(reason);
          },
        };
      },
    }),
  };
  const record = { engine: 'acp', owner: 'host', name: 'Mine' };
  try {
    const { reads, queue } = await running(host, owner, {
      ...record, config: { target: 'a', env: { CODEX_HOME: '/profiles/first' } },
    });
    // A plugin reads host-owned records through agent:list. Writing them also
    // needs agent:host; using a user or root caller would miss this boundary.
    expect((await caller.rows())['mine']).toMatchObject({ owner: 'host' });
    const before = await collection.get('mine');
    expect(await withoutHost.call('x-ahpd/agents/pause', { id: 'mine' })).toMatchObject({ code: -32009 });
    expect(await collection.get('mine')).toEqual(before);
    const paused = await caller.call('x-ahpd/agents/pause', { id: 'mine' });
    expect(paused).toMatchObject({ result: { mode: 'paused', revision: expect.any(Number) } });
    await queue('q1', 'first queued message');
    await queue('q2', 'second queued message');
    await reads((held) => (held['turns'] as Bag[]).length === 1 && held['activeTurn'] == null);
    expect(native).toEqual(expect.any(String));

    const changed = await caller.call('x-ahpd/agents/put', {
      ...record, id: 'mine', ifRevision: paused.result?.['revision'],
      config: { target: 'a', env: { CODEX_HOME: '/profiles/second' } },
    });
    expect(changed).toMatchObject({ result: { revision: expect.any(Number) } });

    expect(await caller.call('x-ahpd/agents/enable', { id: 'mine' })).toMatchObject({
      data: { reason: 'ACCOUNT_HANDOFF_FAILED', stage, profile: 'CODEX_HOME "second"' },
    });
    expect(await collection.get('mine')).toMatchObject({ mode: 'paused', revision: changed.result?.['revision'] });
    const held = await reads(() => true);
    expect((held['queuedMessages'] as Bag[]).map((one) => one['id'])).toEqual(['q1', 'q2']);
    expect(held['turns']).toHaveLength(1);
    const resumed = `resume /profiles/second ${native}`;
    const failed = stage === 'exit' ? ['refused close /profiles/first'] : ['close /profiles/first', resumed];
    expect(attempts).toEqual(failed);

    refuseHandoff = false;
    expect(await caller.call('x-ahpd/agents/enable', { id: 'mine' })).toMatchObject({ result: { mode: 'enabled' } });
    const completed = await reads((state) => (state['turns'] as Bag[]).length === 3 && state['activeTurn'] == null);
    expect((completed['turns'] as Bag[]).slice(1).map((one) => [one['message']['text'], one['state']])).toEqual([
      ['first queued message', 'complete'],
      ['second queued message', 'complete'],
    ]);
    expect(completed['queuedMessages'] ?? []).toEqual([]);
    const recovered = stage === 'exit' ? ['close /profiles/first', resumed] : [resumed];
    expect(attempts).toEqual([...failed, ...recovered]);
  } finally {
    await close();
  }
});

it('pauses and resumes a fold-wrapped stored ACP record with a queued message while keeping provider frozen', async () => {
  const sessions = memorySessions();
  let lastFolded: HostOptions | undefined;
  const { host, users, engines, close } = await served({
    modes: true,
    sessions,
    foldRecords: true,
    onFolded: (folded) => { lastFolded = folded; },
  });
  const caller = await as(host, users, pluginOf('accounts', ['agent:list', 'agent:put', 'agent:host']));
  const backend = echo({ path: home, pace: 30 });
  engines['acp'] = {
    ...engines['slow']!,
    name: 'ACP',
    open: (record) => ({
      ...backend,
      provider: record.id,
      create: (start) => backend.create(start),
    }),
  };
  const record = { engine: 'acp', owner: 'host', name: 'Mine', config: { target: 'a', env: { CODEX_HOME: '/profiles/first' } } };
  try {
    const { reads, queue } = await running(host, caller, record);
    const wrapped = lastFolded?.agents.find((one) => one.provider === 'mine');
    expect(wrapped).toBeDefined();
    const providerDescriptor = Object.getOwnPropertyDescriptor(wrapped!, 'provider');
    expect(providerDescriptor).toMatchObject({ value: 'mine', writable: false, configurable: false, enumerable: true });

    await queue('q1', 'queued behind running turn');
    await reads((held) => ((held['queuedMessages'] as Bag[] | undefined) ?? []).length === 1);

    const paused = await caller.call('x-ahpd/agents/pause', { id: 'mine' });
    expect(paused).toMatchObject({ result: { mode: 'paused', state: 'paused', revision: expect.any(Number) } });

    const afterTurn1 = await reads((held) => (held['turns'] as Bag[]).length === 1 && held['activeTurn'] == null);
    await new Promise((done) => { setTimeout(done, 50); });
    expect((afterTurn1['queuedMessages'] as Bag[]).map((one) => one['id'])).toEqual(['q1']);
    expect(((await reads(() => true))['turns'] as Bag[])).toHaveLength(1);

    const resumed = await caller.call('x-ahpd/agents/enable', { id: 'mine' });
    expect(resumed).toMatchObject({ result: { mode: 'enabled', state: 'ready' } });
    const completed = await reads((state) => (state['turns'] as Bag[]).length === 2 && state['activeTurn'] == null);
    expect((completed['turns'] as Bag[])[1]).toMatchObject({ message: { text: 'queued behind running turn' }, state: 'complete' });
    expect(completed['queuedMessages'] ?? []).toEqual([]);

    // profileHandoffComplete also resolves through the wrapped agent so disable succeeds once drained.
    expect(await caller.call('x-ahpd/agents/disable', { id: 'mine' })).toMatchObject({ result: { mode: 'disabled', state: 'disabled' } });
  } finally {
    await close();
  }
});

it('reports the real record state and distinct causes when pause checkpoint is unavailable or fails', async () => {
  const collection: RecordCollection = await memoryRecords().collection('agents', { format: 'json' });
  const problems: string[] = [];
  const vault = made();
  const engines: Record<string, ServedEngine> = {
    acp: {
      name: 'ACP',
      by: 'test',
      schema: { type: 'object', properties: { env: { type: 'object' } } },
      open: (record) => ({
        ...echo({ path: home, pace: 30 }),
        provider: record.id,
      }),
    },
  };
  const lists = agentsChannel({
    collection,
    engines: () => engines,
    vault: () => vault,
    check,
    // Deliberately does NOT wire into createHost, so no profile handoff hook exists for this agent.
    refold: async (agents) => new Set(agents.map((one) => one.provider)),
    onProblem: (line) => { problems.push(line); },
  });
  await lists.openAll();
  const putRes = await lists.methods['x-ahpd/agents/put']!.handle(
    { id: 'unwired', engine: 'acp', owner: 'host', name: 'Unwired', config: { env: { CODEX_HOME: '/profiles/first' } } },
    undefined,
  ) as Bag;
  expect(putRes).toMatchObject({ state: 'ready', revision: 1 });

  // Case A: unavailable hook -> names real state ('ready', NOT 'paused') and distinct unavailable-hook wording.
  let unavailableErr: unknown;
  try {
    await lists.methods['x-ahpd/agents/pause']!.handle({ id: 'unwired' }, undefined);
  } catch (error) {
    unavailableErr = error;
  }
  expect(unavailableErr).toMatchObject({
    message: expect.stringMatching(/unwired remains ready: account handoff hook unavailable during checkpoint/i),
    data: { reason: 'ACCOUNT_HANDOFF_FAILED', stage: 'checkpoint', state: 'ready', profile: 'CODEX_HOME "first"' },
  });
  expect((unavailableErr as Error).message).not.toContain('remains paused');
  expect(problems.some((line) => line.includes('unwired') && line.includes('unavailable during checkpoint'))).toBe(true);
  expect(await collection.get('unwired')).toMatchObject({ revision: 1 });

  // Case B: known checkpoint refusal (store cannot keep profile handoff) -> names real state ('ready') and refusal cause.
  const storeWithoutHandoff: SessionStore = { ...memorySessions(), setProfileHandoff: undefined };
  const withoutHandoff = await served({ modes: true, sessions: storeWithoutHandoff, foldRecords: true });
  const callerNoHandoff = await as(withoutHandoff.host, withoutHandoff.users, pluginOf('accounts', ['agent:list', 'agent:put', 'agent:host']));
  const backendA = echo({ path: home, pace: 30 });
  withoutHandoff.engines['acp'] = {
    ...withoutHandoff.engines['slow']!,
    name: 'ACP',
    open: (record) => ({ ...backendA, provider: record.id, create: (start) => backendA.create(start) }),
  };
  try {
    const { reads } = await running(withoutHandoff.host, callerNoHandoff, {
      engine: 'acp', owner: 'host', name: 'NoHandoff', config: { target: 'a', env: { CODEX_HOME: '/profiles/first' } },
    });
    const refused = await callerNoHandoff.call('x-ahpd/agents/pause', { id: 'mine' });
    expect(refused).toMatchObject({
      message: expect.stringMatching(/mine remains ready: account handoff failed during checkpoint: The session store cannot keep a profile handoff/),
      data: { reason: 'ACCOUNT_HANDOFF_FAILED', stage: 'checkpoint', state: 'ready', profile: 'CODEX_HOME "first"' },
    });
    expect(String(refused.message)).not.toContain('remains paused');
    expect(withoutHandoff.problems.some((line) => line.includes('mine: account handoff failed during checkpoint: The session store cannot keep a profile handoff'))).toBe(true);
    await reads((held) => (held['turns'] as Bag[]).length === 1 && held['activeTurn'] == null);
  } finally {
    await withoutHandoff.close();
  }

  // Case C: unexpected store/provider exception -> names real state ('ready') and omits raw exception text from both RPC and onProblem/log.
  const baseSessions = memorySessions();
  const failingSessions: SessionStore = {
    ...baseSessions,
    setProfileHandoff: () => { throw new Error('disk ENOSPC at /secret/internal/token=abc123'); },
  };
  const { host, users, engines: liveEngines, problems: liveProblems, collection: liveCollection, close } = await served({
    modes: true,
    sessions: failingSessions,
    foldRecords: true,
  });
  const caller = await as(host, users, pluginOf('accounts', ['agent:list', 'agent:put', 'agent:host']));
  const backend = echo({ path: home, pace: 30 });
  liveEngines['acp'] = {
    ...liveEngines['slow']!,
    name: 'ACP',
    open: (record) => ({
      ...backend,
      provider: record.id,
      create: (start) => backend.create(start),
    }),
  };
  try {
    const { reads } = await running(host, caller, {
      engine: 'acp', owner: 'host', name: 'Failing', config: { target: 'a', env: { CODEX_HOME: '/profiles/first' } },
    });
    const before = await liveCollection.get('mine');
    const refused = await caller.call('x-ahpd/agents/pause', { id: 'mine' });
    expect(refused).toMatchObject({
      message: expect.stringMatching(/mine remains ready: account handoff failed during checkpoint \(unexpected error\)/i),
      data: { reason: 'ACCOUNT_HANDOFF_FAILED', stage: 'checkpoint', state: 'ready', profile: 'CODEX_HOME "first"' },
    });
    expect(String(refused.message)).not.toContain('remains paused');
    expect(String(refused.message)).not.toContain('token=abc123');
    expect(String(refused.message)).not.toContain('disk ENOSPC');
    expect(liveProblems.some((line) => line.includes('mine: account handoff failed during checkpoint (unexpected error)'))).toBe(true);
    expect(liveProblems.some((line) => line.includes('token=abc123') || line.includes('disk ENOSPC'))).toBe(false);
    expect(await liveCollection.get('mine')).toEqual(before);
    await reads((held) => (held['turns'] as Bag[]).length === 1 && held['activeTurn'] == null);
  } finally {
    await close();
  }
});

// #40639: the earlier handoff case calls each host method itself. This checks
// that the real plugin reacts to an ACP limit through its own granted peer.
it.each(['canonical', 'isolated', 'unrecognized', 'missing destination'])('handles a confirmed ACP limit with %s profile configuration', async (mode) => {
  const logs: string[] = [];
  let vault: Vault;
  const plugin = pluginHost('accounts', {
    path: home, paths: [home], version: '0.16.0', hostName: 'test', configDir: home,
    log: loggerOf((line: string) => { logs.push(line); }), say: () => {},
  }, { vault: () => vault, grants: ['agent:list', 'agent:put', 'agent:host', 'session:state', 'chat:turns', 'chat:send'] });
  const rootA = join(home, 'profile-a');
  const rootB = join(home, 'profile-b');
  const a = mode === 'canonical' ? rootA : join(rootA, 'seats', 'mine');
  const b = mode === 'canonical' ? rootB : join(rootB, 'seats', 'mine');
  mkdirSync(a, { recursive: true });
  mkdirSync(b, { recursive: true });
  const configured = mode === 'canonical' ? {} : { homes: mode === 'missing destination' ? { a } : { a, b } };
  await accounts(plugin.host, { records: [{ id: 'mine', ...configured }] });
  const acp = pluginHost('agent-acp', {
    path: home, paths: [home], version: '0.16.0', hostName: 'test', configDir: home,
    log: loggerOf((line: string) => { logs.push(line); }), say: () => {},
  });
  await acpPlugin(acp.host, {});
  const servedHost = await served({ modes: true, plugins: [plugin.contribution, acp.contribution] });
  const { host, users, collection, engines, close } = servedHost;
  vault = servedHost.vault;
  const requests = join(home, 'ag-requests.jsonl');
  const chooser = join(home, 'ag-fixture.mjs');
  const fixture = new URL('../../agent-acp/test/fixtures/acp-server.mjs', import.meta.url).href;
  const protocol = join(home, 'acp.jsonl');
  // The Ag process boundary's fixed reply. Ag's own route contract suite
  // owns classifier and selection coverage; this case owns the host caller.
  writeFileSync(chooser, `import { appendFileSync } from 'node:fs';
const args = process.argv.slice(2);
appendFileSync(${JSON.stringify(requests)}, JSON.stringify(args) + '\\n');
if (args[0] === 'route') console.log(JSON.stringify({kind:'handover',to:{provider:'codex',account:'b'}}));
else if (args[0] === 'profile') console.log(JSON.stringify({provider:'codex',account:args[3],profileDir:args[3]==='a'?${JSON.stringify(rootA)}:${JSON.stringify(rootB)}}));
else if (args[0] === 'acp') { appendFileSync(${JSON.stringify(requests)}, JSON.stringify({pid:process.pid,startedWith:process.env.CODEX_HOME}) + '\\n'); await import(${JSON.stringify(fixture)}); }
else throw new Error('unexpected Ag command');
`);
  Object.assign(engines, acp.contribution.engines);
  try {
    const owner = await as(host, users, 'fa');
    expect(await owner.call('x-ahpd/agents/put', { id: 'mine', engine: 'acp', owner: 'host', name: 'Mine',
      config: { command: process.execPath, args: [chooser, 'acp', 'codex', '--account', 'a'], env: { CODEX_HOME: mode === 'unrecognized' ? rootA : a, ACP_LOG: protocol } },
    })).toMatchObject({ result: { id: 'mine' } });
    const root = host.accept({ send: () => {}, notify: () => {}, request: async () => ({}), answered: () => {}, close: () => {} }, undefined, true);
    await root.handle({ method: 'initialize', params: { clientId: 'root', protocolVersions: ['0.9.0'] } });
    const session = 'ahp-session:/quota';
    await root.handle({ method: 'dispatchAction', params: { channel: ROOT, action: {
      type: 'root/configChanged', config: { workspaceTrust: { enabled: true, trustedUris: [uriOf(home)] } },
    } } });
    if (mode === 'isolated') {
      const other = 'ahp-session:/unlisted';
      await owner.call('x-ahpd/agents/put', { id: 'unlisted', engine: 'acp', owner: 'host', name: 'Unlisted',
        config: { command: process.execPath, args: [chooser, 'acp', 'codex', '--account', 'a'], env: { CODEX_HOME: rootA, ACP_LOG: join(home, 'unlisted-acp.jsonl') } },
      });
      await root.handle({ method: 'createSession', params: { channel: other, provider: 'unlisted', workingDirectories: [uriOf(home)] } });
      const otherState = (await root.handle({ method: 'subscribe', params: { channel: other } })) as Bag;
      const otherChat = otherState.snapshot.state.defaultChat;
      await root.handle({ method: 'dispatchAction', params: { channel: otherChat, action: {
        type: 'chat/turnStarted', turnId: 'unlisted-limit', startedAt: new Date().toISOString(), message: { text: 'quotaonce', origin: { kind: 'user' } },
      } } });
      await until(async () => ((await root.handle({ method: 'subscribe', params: { channel: otherChat } })) as Bag).snapshot.state.turns?.at(-1)?.state === 'error');
    }
    await root.handle({ method: 'createSession', params: { channel: session, provider: 'mine', workingDirectories: [uriOf(home)] } });
    const sessionState = (await root.handle({ method: 'subscribe', params: { channel: session } })) as Bag;
    const chat = sessionState.snapshot.state.defaultChat;
    const dispatch = (action: Bag) => root.handle({ method: 'dispatchAction', params: { channel: chat, action } });
    const state = async (): Promise<Bag> => ((await root.handle({ method: 'subscribe', params: { channel: chat } })) as Bag).snapshot.state;
    await dispatch({ type: 'chat/turnStarted', turnId: 'limit', startedAt: new Date().toISOString(), message: { text: 'quotaonce', origin: { kind: 'user' } } });
    await until(async () => (await state()).turns?.at(-1)?.state === 'error');
    expect((await state()).turns.at(-1).responseParts.at(-1)).toMatchObject({
      resumable: true, error: { _meta: { 'ag.acpError': { codex_error_info: 'usage_limit_exceeded' } } },
    });
    if (mode === 'unrecognized') {
      await until(() => logs.some((line) => line.includes('CODEX_HOME') && line.includes(a)));
      expect(await collection.get('mine')).toMatchObject({ revision: 1, config: { args: [chooser, 'acp', 'codex', '--account', 'a'] } });
      return;
    }
    if (mode === 'missing destination') {
      await until(() => logs.some((line) => line.includes('no declared home for mine/b')));
      expect(await collection.get('mine')).toMatchObject({ mode: 'paused', config: { args: [chooser, 'acp', 'codex', '--account', 'a'] } });
      return;
    }
    await dispatch({ type: 'chat/pendingMessageSet', kind: 'queued', id: 'q1', message: { text: 'after handover', origin: { kind: 'user' } } });
    await until(async () => {
      const held = await state();
      return held.turns?.length === 2 && held.activeTurn == null;
    }).catch(async (error: unknown) => { throw new Error(`${String(error)}: ${JSON.stringify({ state: await state(), logs, record: await collection.get('mine') })}`); });
    const updated = await collection.get('mine');
    expect(updated, JSON.stringify({ state: await state(), logs })).toMatchObject({ mode: 'enabled', config: { env: { CODEX_HOME: { $secret: 'host:agent/mine/env.CODEX_HOME' } } } });
    expect(await vault.get('host:agent/mine/env.CODEX_HOME')).toBe(b);
    const final = await state();
    expect(final.turns.map((one: Bag) => [one.id, one.message.text, one.state])).toEqual([
      ['limit', 'quotaonce', 'complete'], [expect.any(String), 'after handover', 'complete'],
    ]);
    const calls = readFileSync(requests, 'utf8').trim().split('\n').map((line) => JSON.parse(line) as Bag | string[]);
    expect(calls.filter((one) => Array.isArray(one) && one[0] === 'route')).toHaveLength(1);
    if (mode === 'isolated') {
      expect(await collection.get('unlisted')).toMatchObject({ revision: 1, config: { args: [chooser, 'acp', 'codex', '--account', 'a'] } });
      expect(calls.some((one) => Array.isArray(one) && one[0] === 'profile')).toBe(false);
    }
    const homes = new Map(calls.filter((one): one is Bag => !Array.isArray(one)).map((one) => [one.pid, one.startedWith]));
    const frames = readFileSync(protocol, 'utf8').trim().split('\n').map((line) => JSON.parse(line) as Bag);
    expect(frames.filter((one) => one.method === 'session/prompt').map((one) => homes.get(one.pid))).toEqual([a, b, b]);
    const native = frames.find((one) => one.method === 'session/prompt')?.params.sessionId;
    expect(native).toEqual(expect.any(String));
    expect(frames.filter((one) => one.method === 'session/new')).toHaveLength(1);
    expect(frames.filter((one) => one.method === 'session/resume').map((one) => one.params.sessionId)).toEqual([native]);
    expect(frames.filter((one) => one.method === 'session/prompt').map((one) => [one.params.sessionId, one.params.prompt[0].text])).toEqual([
      [native, 'quotaonce'], [native, 'quotaonce'], [native, 'after handover'],
    ]);
    expect(final._meta['ahpd/backendSessionId']).toBe(native);
    expect(logs.filter((line) => line.includes('ERROR'))).toEqual([]);
  } finally {
    await close();
  }
});

it.each([{}, { records: [] }])('refuses to start Accounts without a record list (%j)', (options) => {
  const plugin = pluginHost('accounts', {
    path: home, paths: [home], version: '0.16.0', hostName: 'test', configDir: home,
    log: loggerOf(() => {}), say: () => {},
  });
  expect(() => accounts(plugin.host, options)).toThrow(/at least one record/i);
});

it('pauses an agent: it stays open, its row is paused and its alerts show', async () => {
  const folded: string[][] = [];
  const { host, users, opened, close } = await served({
    fold: async (agents) => { folded.push(agents.map((one) => one.provider)); },
  });
  const cy = await as(host, users, 'cy');
  await cy.call('x-ahpd/agents/put', {
    id: 'mine', engine: 'checker', owner: 'user:cy', name: 'Mine', config: { target: 'a' },
  });
  expect(opened).toHaveLength(1);

  const answer = await cy.call('x-ahpd/agents/pause', { id: 'mine' }) as Bag;
  expect(answer['result']).toMatchObject({ id: 'mine', mode: 'paused', state: 'paused' });
  // A paused record is opened, so it is folded and nothing is rebuilt for it.
  expect(folded.at(-1)).toContain('mine');
  expect(opened).toHaveLength(1);
  expect(await cy.agents()).toContain('mine');
  expect((await cy.rows())['mine']).toMatchObject({ state: 'paused', mode: 'paused' });
  await close();
});

it('keeps the alerts of a paused record', async () => {
  const { host, users, collection, lists, close } = await served();
  delete process.env['AHPD_TEST_PAUSED_KEY'];
  await collection.put({
    id: 'theirs', engine: 'checker', owner: 'host', name: 'Theirs', mode: 'paused',
    config: { target: 'a', secret: { fromEnv: 'AHPD_TEST_PAUSED_KEY' } },
  });
  await lists.openAll();

  const fa = await as(host, users, 'fa');
  const row = (await fa.rows())['theirs'];
  // A paused record is read as one that is on, so its missing key raises an
  // alert, and the row still says it is paused.
  expect(row).toMatchObject({ state: 'paused', mode: 'paused' });
  expect(row?.['alerts']).toMatchObject([{ level: 'error', ref: 'env:AHPD_TEST_PAUSED_KEY' }]);
  await close();
});

it('lists on an agent record only the operations its mode offers now', async () => {
  const { host, users, close } = await served();
  const cy = await as(host, users, 'cy');
  await cy.call('x-ahpd/agents/put', {
    id: 'mine', engine: 'checker', owner: 'user:cy', name: 'Mine', config: { target: 'a' },
  });

  expect((await cy.rows())['mine']?.['operations']).toEqual(['pause', 'disable', 'check', 'remove']);

  await cy.call('x-ahpd/agents/pause', { id: 'mine' });
  const paused = (await cy.rows())['mine'];
  expect(paused?.['operations']).toEqual(['enable', 'disable', 'remove']);
  expect(paused?.['operations']).not.toContain('pause');

  await cy.call('x-ahpd/agents/disable', { id: 'mine' });
  expect((await cy.rows())['mine']?.['operations']).toEqual(['enable', 'remove']);
  await close();
});

it('pauses an agent through x-ahpd/invokeOperation, as the fixed command does', async () => {
  const { host, users, collection, close } = await served();
  const cy = await as(host, users, 'cy');
  await cy.call('x-ahpd/agents/put', {
    id: 'mine', engine: 'checker', owner: 'user:cy', name: 'Mine', config: { target: 'a' },
  });

  const answer = await cy.call('x-ahpd/invokeOperation', {
    channel: URI, operationId: 'pause', target: { id: 'mine' },
  }) as Bag;
  expect(answer['result']).toMatchObject({ id: 'mine', mode: 'paused', state: 'paused' });
  expect((await collection.get('mine'))?.['mode']).toBe('paused');

  // It is paused now, so the record does not offer Pause again.
  expect(await cy.call('x-ahpd/invokeOperation', { channel: URI, operationId: 'pause', target: { id: 'mine' } }))
    .toMatchObject({ code: -32602, message: 'pause is not offered on mine now' });
  await close();
});

it('moves a record to paused from enabled or off, and out again', async () => {
  const { host, users, close } = await served();
  const cy = await as(host, users, 'cy');
  await cy.call('x-ahpd/agents/put', {
    id: 'mine', engine: 'checker', owner: 'user:cy', name: 'Mine', config: { target: 'a' },
  });

  expect(await cy.call('x-ahpd/agents/pause', { id: 'mine' })).toMatchObject({
    result: { mode: 'paused', state: 'paused' },
  });
  expect(await cy.call('x-ahpd/agents/disable', { id: 'mine' })).toMatchObject({
    result: { mode: 'disabled', state: 'disabled' },
  });
  expect(await cy.call('x-ahpd/agents/pause', { id: 'mine' })).toMatchObject({
    result: { mode: 'paused', state: 'paused' },
  });
  expect(await cy.call('x-ahpd/agents/enable', { id: 'mine' })).toMatchObject({
    result: { mode: 'enabled', state: 'ready' },
  });
  await close();
});

it('keeps the sessions of an agent turned off or paused', async () => {
  const { host, users, ended, close } = await served();
  const cy = await as(host, users, 'cy');
  await cy.call('x-ahpd/agents/put', {
    id: 'mine', engine: 'checker', owner: 'user:cy', name: 'Mine', config: { target: 'a' },
  });
  await cy.call('createSession', { channel: 'ahp-session:/on-mine', provider: 'mine' });

  expect(await cy.call('x-ahpd/agents/disable', { id: 'mine' })).toMatchObject({ result: { state: 'disabled' } });
  expect(ended).not.toContain('mine');
  expect(await cy.call('x-ahpd/agents/pause', { id: 'mine' })).toMatchObject({ result: { state: 'paused' } });
  expect(ended).not.toContain('mine');
  await close();
});

it('raises no alert for a disabled record whose environment variable is missing', async () => {
  const { host, users, collection, lists, opened, close } = await served();
  delete process.env['AHPD_TEST_OFF_KEY'];
  await collection.put({
    id: 'theirs', engine: 'checker', owner: 'host', name: 'Theirs', mode: 'disabled',
    config: { target: 'a', secret: { fromEnv: 'AHPD_TEST_OFF_KEY' } },
  });
  await lists.openAll();

  const fa = await as(host, users, 'fa');
  const row = (await fa.rows())['theirs'];
  expect(row).toMatchObject({ state: 'disabled' });
  expect(row).not.toHaveProperty('alerts');
  // Nothing was opened, so no key was read.
  expect(opened).toHaveLength(0);
  expect(await fa.call('x-ahpd/agents/check', { id: 'theirs' }))
    .toMatchObject({ code: -32602, message: 'theirs is turned off.' });
  await close();
});

it('turns an agent on again and opens it', async () => {
  const { host, users, opened, close } = await served();
  const cy = await as(host, users, 'cy');
  await cy.call('x-ahpd/agents/put', {
    id: 'mine', engine: 'checker', owner: 'user:cy', name: 'Mine', config: { target: 'a' },
  });
  await cy.call('x-ahpd/agents/disable', { id: 'mine' });

  const answer = await cy.call('x-ahpd/agents/enable', { id: 'mine' }) as Bag;
  expect(answer['result']).toMatchObject({ id: 'mine', mode: 'enabled', state: 'ready' });
  expect(opened).toHaveLength(2);
  expect(await cy.agents()).toContain('mine');
  await close();
});

it('keeps an agent off when its record is put again', async () => {
  const { host, users, collection, close } = await served();
  const cy = await as(host, users, 'cy');
  await cy.call('x-ahpd/agents/put', {
    id: 'mine', engine: 'checker', owner: 'user:cy', name: 'Mine', config: { target: 'a' },
  });
  await cy.call('x-ahpd/agents/disable', { id: 'mine' });

  const answer = await cy.call('x-ahpd/agents/put', {
    id: 'mine', engine: 'checker', owner: 'user:cy', name: 'Mine, renamed', config: { target: 'b' },
  }) as Bag;
  expect(answer['result']).toMatchObject({ id: 'mine', name: 'Mine, renamed', mode: 'disabled', state: 'disabled' });
  expect((await collection.get('mine'))?.mode).toBe('disabled');
  expect(await cy.agents()).not.toContain('mine');

  // An edit is not a toggle.
  expect(await cy.call('x-ahpd/agents/put', {
    id: 'mine', engine: 'checker', owner: 'user:cy', name: 'Mine', mode: 'enabled', config: { target: 'b' },
  })).toMatchObject({
    code: -32602,
    message: 'x-ahpd/agents/put does not take mode; use x-ahpd/agents/enable, x-ahpd/agents/pause or x-ahpd/agents/disable',
  });
  await close();
});

it('refuses a toggle to a caller without agent:put and to one who is not the owner', async () => {
  const { host, users, close } = await served();
  const cy = await as(host, users, 'cy');
  const ana = await as(host, users, 'ana');
  const gi = await as(host, users, 'gi');
  await cy.call('x-ahpd/agents/put', {
    id: 'mine', engine: 'checker', owner: 'user:cy', name: 'Mine', config: { target: 'a' },
  });

  expect(await ana.call('x-ahpd/agents/disable', { id: 'mine' })).toMatchObject({ code: -32009 });
  expect(await gi.call('x-ahpd/agents/disable', { id: 'mine' })).toMatchObject({ code: -32009 });
  expect(await ana.call('x-ahpd/agents/pause', { id: 'mine' })).toMatchObject({ code: -32009 });
  expect(await gi.call('x-ahpd/agents/pause', { id: 'mine' })).toMatchObject({ code: -32009 });
  expect(await cy.call('x-ahpd/agents/disable', { id: 'mine' })).toMatchObject({ result: { state: 'disabled' } });

  expect(await ana.call('x-ahpd/agents/enable', { id: 'mine' })).toMatchObject({ code: -32009 });
  expect(await gi.call('x-ahpd/agents/enable', { id: 'mine' })).toMatchObject({ code: -32009 });
  expect(await gi.call('x-ahpd/agents/pause', { id: 'mine' })).toMatchObject({ code: -32009 });
  expect(await cy.call('x-ahpd/agents/enable', { id: 'mine' })).toMatchObject({ result: { state: 'ready' } });
  await close();
});

it('raises a probe alert when the probe throws, and clears it when one answers', async () => {
  const { host, users, close } = await served();
  const cy = await as(host, users, 'cy');
  await cy.call('x-ahpd/agents/put', {
    id: 'mine', engine: 'prober', owner: 'user:cy', name: 'Mine', config: { target: 'a' },
  });
  const answered = await cy.call('x-ahpd/agents/check', { id: 'mine' }) as Bag;
  expect(answered['result']).toMatchObject({ id: 'mine', state: 'ready' });
  expect(answered['result']).not.toHaveProperty('alerts');
  expect(answered['result']).not.toHaveProperty('health');

  await cy.call('x-ahpd/agents/put', {
    id: 'broken', engine: 'prober', owner: 'user:cy', name: 'Broken', config: { target: 'broken' },
  });
  expect(await cy.call('x-ahpd/agents/check', { id: 'broken' })).toMatchObject({
    result: {
      id: 'broken',
      alerts: [{ level: 'warning', ref: 'probe', text: 'no answer from the target', at: expect.any(String) }],
    },
  });

  // A record the probe answers asks for the alert to be cleared.
  await cy.call('x-ahpd/agents/put', {
    id: 'broken', engine: 'prober', owner: 'user:cy', name: 'Broken', config: { target: 'a' },
  });
  expect(await cy.call('x-ahpd/agents/check', { id: 'broken' })).toMatchObject({ result: { id: 'broken' } });
  expect((await cy.rows())['broken']).not.toHaveProperty('alerts');
  // And a record of an engine nobody serves says so, rather than answering `ok`.
  expect(await cy.call('x-ahpd/agents/check', { id: 'gone' })).toMatchObject({ code: -32602 });
  await close();
});

it('shows a probe alert beside a gap of the same record', async () => {
  const { host, users, collection, lists, close } = await served();
  process.env['AHPD_TEST_AGENT_COMBO'] = 'sk-combo';
  try {
    await collection.put({
      id: 'theirs',
      engine: 'prober',
      owner: 'host',
      name: 'Theirs',
      config: { target: 'broken', env: { KEY: { fromEnv: 'AHPD_TEST_AGENT_COMBO' } } },
    });
    await lists.openAll();
    const fa = await as(host, users, 'fa');
    expect(await fa.call('x-ahpd/agents/check', { id: 'theirs' })).toMatchObject({
      result: { alerts: [{ level: 'warning', ref: 'probe' }] },
    });
    // A variable that goes away leaves the probe's alert in place, and a check
    // that cannot build the record again adds the gap beside it.
    delete process.env['AHPD_TEST_AGENT_COMBO'];
    expect(await fa.call('x-ahpd/agents/check', { id: 'theirs' })).toMatchObject({
      result: {
        state: 'failed',
        alerts: [
          { level: 'warning', ref: 'probe' },
          { level: 'error', ref: 'env:AHPD_TEST_AGENT_COMBO' },
        ],
      },
    });
  } finally {
    delete process.env['AHPD_TEST_AGENT_COMBO'];
  }
  await close();
});

it('answers a row with the config the engine describes, and refuses one it does not', async () => {
  const { host, users, close } = await served();
  const cy = await as(host, users, 'cy');
  expect(await cy.call('x-ahpd/agents/put', {
    id: 'mine', engine: 'checker', owner: 'user:cy', name: 'Mine', config: { target: 'a', extra: 'x' },
  })).toMatchObject({ code: -32602, message: 'agent mine.extra is not a field' });
  expect(await cy.call('x-ahpd/agents/put', {
    id: 'mine', engine: 'checker', owner: 'user:cy', name: 'Mine', config: {},
  })).toMatchObject({ code: -32602, message: 'agent mine.target is required' });
  await close();
});

it('lets agent:all read every agent and remove one however it is owned', async () => {
  const { host, users, close } = await served();
  const cy = await as(host, users, 'cy');
  const di = await as(host, users, 'di');
  const fa = await as(host, users, 'fa');

  // Holds `agent:all` alone: no `agent:list`, and an empty store still opens.
  const ja = await as(host, users, 'ja');
  expect(await ja.rows()).toEqual({});

  await cy.call('x-ahpd/agents/put', {
    id: 'mine', engine: 'checker', owner: 'user:cy', name: 'Mine', config: { target: 'a' },
  });
  await di.call('x-ahpd/agents/put', {
    id: 'ours', engine: 'checker', owner: 'team:backend', name: 'Ours', config: { target: 'a' },
  });
  await fa.call('x-ahpd/agents/put', {
    id: 'theirs', engine: 'checker', owner: 'host', name: 'Theirs', config: { target: 'a' },
  });

  // Every row, the other person's and another team's included.
  expect(Object.keys(await ja.rows()).sort()).toEqual(['mine', 'ours', 'theirs']);
  // And the remove of another person's agent is allowed, which `agent:remove`
  // alone would have refused.
  expect(await ja.call('x-ahpd/agents/remove', { id: 'mine' })).toMatchObject({ result: {} });
  expect(Object.keys(await cy.rows())).toEqual(['theirs']);
  await close();
});

it('lists each missing variable on the row, and clears them once the record opens', async () => {
  const { host, users, collection, lists, close } = await served();
  await collection.put({
    id: 'theirs',
    engine: 'checker',
    owner: 'host',
    name: 'Theirs',
    config: { target: 'a', secret: { fromEnv: 'AHPD_TEST_AGENT_KEY' }, env: { KEY: { fromEnv: 'AHPD_TEST_AGENT_OTHER' } } },
  });
  expect(process.env['AHPD_TEST_AGENT_KEY']).toBeUndefined();
  expect(process.env['AHPD_TEST_AGENT_OTHER']).toBeUndefined();
  await lists.openAll();
  const fa = await as(host, users, 'fa');
  const failed = (await fa.rows())['theirs'];
  expect(failed).toMatchObject({
    state: 'failed',
    alerts: [
      { level: 'error', ref: 'env:AHPD_TEST_AGENT_KEY', text: 'the environment holds no AHPD_TEST_AGENT_KEY' },
      { level: 'error', ref: 'env:AHPD_TEST_AGENT_OTHER', text: 'the environment holds no AHPD_TEST_AGENT_OTHER' },
    ],
  });
  expect(failed).not.toHaveProperty('health');

  process.env['AHPD_TEST_AGENT_KEY'] = 'sk-from-env';
  try {
    // A gap that is fixed leaves the row, and the one still missing stays.
    await lists.openAll();
    expect((await fa.rows())['theirs']).toMatchObject({
      state: 'failed',
      alerts: [{ level: 'error', ref: 'env:AHPD_TEST_AGENT_OTHER' }],
    });
    expect(((await fa.rows())['theirs'] as { alerts: unknown[] }).alerts).toHaveLength(1);
    process.env['AHPD_TEST_AGENT_OTHER'] = 'sk-other';
    await lists.openAll();
    const row = (await fa.rows())['theirs'];
    expect(row).toMatchObject({ state: 'ready' });
    expect(row).not.toHaveProperty('alerts');
  } finally {
    delete process.env['AHPD_TEST_AGENT_KEY'];
    delete process.env['AHPD_TEST_AGENT_OTHER'];
  }
  // A check that cannot build the record again raises the same gaps.
  expect(await fa.call('x-ahpd/agents/check', { id: 'theirs' })).toMatchObject({
    result: { state: 'failed', alerts: [{ ref: 'env:AHPD_TEST_AGENT_KEY' }, { ref: 'env:AHPD_TEST_AGENT_OTHER' }] },
  });
  await close();
});

it('reads a config that does not fit its engine as invalid, with no alert', async () => {
  const { host, users, collection, lists, close } = await served();
  await collection.put({ id: 'odd', engine: 'checker', owner: 'host', name: 'Odd', config: { target: 'a', extra: 'x' } });
  await lists.openAll();
  const fa = await as(host, users, 'fa');
  const row = (await fa.rows())['odd'];
  expect(row).toMatchObject({ state: 'invalid' });
  expect(row).not.toHaveProperty('alerts');
  expect(row).not.toHaveProperty('health');
  await close();
});

it('refuses an agent whose backend serves another id, and does not serve it', async () => {
  const { host, users, collection, lists, problems, close } = await served();
  const cy = await as(host, users, 'cy');

  // A put says why, and nothing is written: the id is still free.
  const answer = await cy.call('x-ahpd/agents/put', {
    id: 'mine', engine: 'misnamed', owner: 'user:cy', name: 'Mine', config: { target: 'a' },
  });
  expect(answer).toMatchObject({ code: -32603, message: expect.stringContaining('not-the-id') });
  expect(await collection.get('mine')).toBeUndefined();
  expect(problems.some((line) => line.includes('mine') && line.includes('not-the-id'))).toBe(true);

  // A record written by hand is said and left out of the list, and its row says why.
  await collection.put({ id: 'odd', engine: 'misnamed', owner: 'user:cy', name: 'Odd', config: { target: 'a' } });
  await lists.openAll();
  expect(problems.some((line) => line.includes('odd') && line.includes('not-the-id'))).toBe(true);
  expect(await cy.agents()).not.toContain('odd');
  expect((await cy.rows())['odd']).toMatchObject({
    state: 'failed',
    alerts: [{ level: 'error', ref: 'open', text: expect.stringContaining('not-the-id'), at: expect.any(String) }],
  });
  await close();
});

it('opens a record again when the plugin that registered its engine is reloaded', async () => {
  const { host, users, lists, engines, opened, ended, handles, close } = await served();
  const cy = await as(host, users, 'cy');
  await cy.call('x-ahpd/agents/put', {
    id: 'mine', engine: 'checker', owner: 'user:cy', name: 'Mine', config: { target: 'a' },
  });
  expect(opened.filter((one) => one.engine === 'checker')).toHaveLength(1);

  // A reload imports the module again: the same name, a new engine object.
  engines['checker'] = { ...engineOf('checker', opened, false, handles), by: 'test' };
  await lists.openAll();
  expect(opened.filter((one) => one.engine === 'checker')).toHaveLength(2);
  // The backend the old module built goes, and its sessions with it.
  expect(ended).toContain('mine');
  expect((await cy.rows())['mine']).toMatchObject({ state: 'ready' });
  await close();
});

it('refuses an id the daemon or a plugin already serves, before writing the record', async () => {
  const { host, users, collection, close } = await served();
  const cy = await as(host, users, 'cy');
  expect(await cy.call('x-ahpd/agents/put', {
    id: 'base', engine: 'checker', owner: 'user:cy', name: 'Mine', config: { target: 'a' },
  })).toMatchObject({ code: -32009, message: 'base is served by the daemon, and an agent id is unique' });
  expect(await cy.call('x-ahpd/agents/put', {
    id: 'preset', engine: 'checker', owner: 'user:cy', name: 'Mine', config: { target: 'a' },
  })).toMatchObject({ code: -32009, message: 'preset is served by plugin agent-claude, and an agent id is unique' });
  expect(await collection.get('base')).toBeUndefined();
  expect(await collection.get('preset')).toBeUndefined();
  await close();
});

it('keeps an open record and its agent when its secret cannot be read', async () => {
  const { host, users, lists, opened, ended, problems, vault, close } = await served();
  const cy = await as(host, users, 'cy');
  await cy.call('x-ahpd/agents/put', {
    id: 'mine', engine: 'checker', owner: 'user:cy', name: 'Mine', config: { target: 'a', secret: 'sk-agent-1' },
  });
  const openedBefore = opened.length;

  const reading = vault.get;
  vault.get = async () => { throw new Error('the vault is unreachable'); };
  try {
    await lists.openAll();
  } finally {
    vault.get = reading;
  }

  expect(problems.some((line) => line.includes('mine') && line.includes('the vault is unreachable'))).toBe(true);
  // A vault hiccup is not the record going: the backend and its sessions stay.
  expect(ended).not.toContain('mine');
  expect(opened).toHaveLength(openedBefore);
  expect(await cy.agents()).toContain('mine');
  expect((await cy.rows())['mine']).toMatchObject({ state: 'ready' });
  await close();
});

it('runs the commands one at a time, so two owners cannot both take an id', async () => {
  const { host, users, collection, close } = await served();
  const cy = await as(host, users, 'cy');
  const di = await as(host, users, 'di');

  const answers = await Promise.all([
    cy.call('x-ahpd/agents/put', {
      id: 'shared', engine: 'checker', owner: 'user:cy', name: 'Mine', config: { target: 'a' },
    }),
    di.call('x-ahpd/agents/put', {
      id: 'shared', engine: 'checker', owner: 'team:backend', name: 'Ours', config: { target: 'a' },
    }),
  ]);

  // One put made the record, and the other arrived to find it taken.
  expect(answers.filter((one) => 'result' in one)).toHaveLength(1);
  expect(answers.filter((one) => 'code' in one && one.code === -32009)).toHaveLength(1);
  // The record the last answer left is the one owner's, not both.
  expect(['user:cy', 'team:backend']).toContain((await collection.get('shared'))?.owner);
  await close();
});

/** A view with one bound Text, and the data it starts from. */
const viewOf = (dataModel: Record<string, unknown>): PluginView => ({
  root: 'plan',
  components: { plan: { id: 'plan', component: 'Text', text: { path: '/plan' } } },
  dataModel,
});

it('puts a view on the agent row, and sends the change to a subscriber', async () => {
  const { host, users, handles, close } = await served();
  const cy = await as(host, users, 'cy');
  await cy.call('x-ahpd/agents/put', { id: 'mine', engine: 'checker', owner: 'user:cy', name: 'Mine', config: { target: 'a' } });
  // The caller reads its own agent, and its subscription is what the change reaches.
  await cy.rows();

  expect((await cy.rows())['mine']).not.toHaveProperty('views');
  handles.get('mine')!.showView(viewOf({ plan: 'max' }));
  await until(() => cy.actions('x-ahpd-agents/changed').length > 0);

  expect((await cy.rows())['mine']?.['views']).toEqual({ main: viewOf({ plan: 'max' }) });
  // A subscriber is sent the changed row, not only the next snapshot.
  expect(cy.actions('x-ahpd-agents/changed').at(-1)).toMatchObject({ id: 'mine', record: { views: { main: viewOf({ plan: 'max' }) } } });
  await close();
});

it('replaces the view on a second show, and clear takes it away', async () => {
  const { host, users, handles, close } = await served();
  const cy = await as(host, users, 'cy');
  await cy.call('x-ahpd/agents/put', { id: 'mine', engine: 'checker', owner: 'user:cy', name: 'Mine', config: { target: 'a' } });
  const handle = handles.get('mine')!;

  handle.showView(viewOf({ plan: 'max' }));
  handle.showView(viewOf({ plan: 'pro' }));
  expect((await cy.rows())['mine']?.['views']).toEqual({ main: viewOf({ plan: 'pro' }) });

  handle.clearView();
  expect((await cy.rows())['mine']).not.toHaveProperty('views');
  await close();
});

it('takes the view away when the engine unloads, and ignores the old handle', async () => {
  const { host, users, lists, engines, handles, close } = await served();
  const cy = await as(host, users, 'cy');
  await cy.call('x-ahpd/agents/put', { id: 'mine', engine: 'checker', owner: 'user:cy', name: 'Mine', config: { target: 'a' } });
  const handle = handles.get('mine')!;
  handle.showView(viewOf({ plan: 'max' }));
  expect((await cy.rows())['mine']).toHaveProperty('views');

  delete engines['checker'];
  await lists.openAll();
  expect((await cy.rows())['mine']).not.toHaveProperty('views');

  handle.showView(viewOf({ plan: 'pro' }));
  expect((await cy.rows())['mine']).not.toHaveProperty('views');
  await close();
});

it('takes the view away when the agent is removed, and ignores the old handle', async () => {
  const { host, users, handles, close } = await served();
  const cy = await as(host, users, 'cy');
  await cy.call('x-ahpd/agents/put', { id: 'mine', engine: 'checker', owner: 'user:cy', name: 'Mine', config: { target: 'a' } });
  const handle = handles.get('mine')!;
  handle.showView(viewOf({ plan: 'max' }));

  expect(await cy.call('x-ahpd/agents/remove', { id: 'mine' })).toEqual({ result: {} });
  expect(await cy.rows()).not.toHaveProperty('mine');
  handle.showView(viewOf({ plan: 'pro' }));
  expect(await cy.rows()).not.toHaveProperty('mine');
  await close();
});

it('refuses a bad view, or one on a surface no capability names, and the row keeps what it held', async () => {
  const { host, users, handles, problems, close } = await served();
  const cy = await as(host, users, 'cy');
  await cy.call('x-ahpd/agents/put', { id: 'mine', engine: 'checker', owner: 'user:cy', name: 'Mine', config: { target: 'a' } });
  const handle = handles.get('mine')!;
  handle.showView(viewOf({ plan: 'max' }));

  handle.showView(viewOf({ over: 'x'.repeat(64 * 1024) }));
  handle.showView(viewOf({ plan: 'pro' }), 'side' as never);

  expect((await cy.rows())['mine']?.['views']).toEqual({ main: viewOf({ plan: 'max' }) });
  expect(problems).toEqual([
    'x-ahpd-agents: mine\'s view was not kept: plugin test: showView needs the view to be at most 65536 bytes of JSON',
    'x-ahpd-agents: mine: showView on side, a surface no view capability of checker names',
  ]);
  await close();
});

it('sends one value of the view data to the agent\'s readers, and the row holds it', async () => {
  const { host, users, handles, close } = await served();
  const cy = await as(host, users, 'cy');
  await cy.call('x-ahpd/agents/put', { id: 'mine', engine: 'checker', owner: 'user:cy', name: 'Mine', config: { target: 'a' } });
  await cy.rows();
  const handle = handles.get('mine')!;
  handle.showView(viewOf({ plan: 'max' }));
  await until(() => cy.actions('x-ahpd-agents/changed').length > 0);
  const changes = cy.actions('x-ahpd-agents/changed').length;

  handle.setViewData('/plan', 'pro');
  await until(() => cy.actions('x-ahpd-agents/viewData').length > 0);

  expect(cy.actions('x-ahpd-agents/viewData')).toEqual([
    { type: 'x-ahpd-agents/viewData', id: 'mine', surface: 'main', path: '/plan', value: 'pro' },
  ]);
  expect(cy.actions('x-ahpd-agents/changed')).toHaveLength(changes);
  expect((await cy.rows())['mine']?.['views']).toEqual({ main: viewOf({ plan: 'pro' }) });
  await close();
});

/*
 * The list sends its operations beside the records, as the tunnel list does,
 * so a client draws each row's buttons with the host's words, in the locale
 * the client sent.
 */
it('lists its operations in the locale the client sent, and in English for one that sent none', async () => {
  const { host, users, close } = await served();
  const operationsOf = async (one: Awaited<ReturnType<typeof as>>): Promise<Record<string, Bag>> => {
    const answer = await one.call('subscribe', { channel: URI }) as Bag;
    const listed = ((answer['result'] as Bag)['snapshot'].state as Bag)['operations'] as Bag[];
    return Object.fromEntries(listed.map((op) => [String(op['id']), op]));
  };

  // One client id has one locale, so the English client comes after the Portuguese one is read.
  const inPt = await operationsOf(await as(host, users, 'cy', 'pt-BR'));
  expect(Object.keys(inPt)).toEqual(['enable', 'pause', 'disable', 'check', 'install', 'login', 'loginCode', 'verify', 'logout', 'remove']);
  expect(inPt['login']).toMatchObject({ label: 'Entrar' });
  expect(inPt['verify']).toMatchObject({ label: 'Abrir página de verificação' });
  expect(inPt['logout']).toMatchObject({ label: 'Sair' });
  expect(inPt['install']).toMatchObject({ label: 'Instalar' });
  expect(inPt['disable']).toMatchObject({ label: 'Desativar', description: 'Desativa o agente. Ninguém o usa até ele ser ativado de novo.' });
  expect(inPt['remove']).toMatchObject({ label: 'Remover', confirmation: 'Remover este agente? As sessões dele terminam e ele é excluído.' });
  const inEn = await operationsOf(await as(host, users, 'cy'));
  expect(inEn['disable']).toMatchObject({ label: 'Disable', description: 'Turns the agent off. Nobody can use it until it is on again.' });
  await close();
});


/*
 * One record, one revision.
 *
 * The host's own record is the version authority - Hightea never is - so a
 * form that edits an agent says which write it read and is refused by name when
 * somebody else got there first. The refusal carries the current row, because
 * redrawing from it is the whole point: a form with the new row does not need a
 * second read to show what changed.
 */

/** A record that is a plain put, so a case can say what only it cares about. */
const PUT_ONE = (id: string, over: Bag = {}): Bag => ({
  id, engine: 'checker', owner: 'user:cy', name: id, config: { target: 'a' }, ...over,
});

it('counts every write on the record and says the count on every row', async () => {
  const { host, users, collection, close } = await served();
  const cy = await as(host, users, 'cy');

  const made = await cy.call('x-ahpd/agents/put', PUT_ONE('mine'));
  expect((made['result'] as Bag)['revision']).toBe(1);
  expect((await collection.get('mine'))?.['revision']).toBe(1);

  const edited = await cy.call('x-ahpd/agents/put', PUT_ONE('mine', { name: 'Mine, renamed' }));
  expect((edited['result'] as Bag)['revision']).toBe(2);

  // The list says it too, which is what a form reads before it edits.
  expect((await cy.rows())['mine']?.['revision']).toBe(2);

  // A toggle is a write as well: it changes what a form was reading.
  const paused = await cy.call('x-ahpd/agents/pause', { id: 'mine' });
  expect((paused['result'] as Bag)['revision']).toBe(3);
  await close();
});

it('refuses a put that read a revision somebody else has moved past, and hands back the row', async () => {
  const { host, users, collection, close } = await served();
  const cy = await as(host, users, 'cy');
  await cy.call('x-ahpd/agents/put', PUT_ONE('mine'));
  await cy.call('x-ahpd/agents/put', PUT_ONE('mine', { name: 'Somebody else got here first' }));

  const stale = await cy.call('x-ahpd/agents/put', PUT_ONE('mine', { name: 'Mine, from the old row', ifRevision: 1 }));

  expect(stale['code']).toBe(-32602);
  expect(stale['message']).toContain('at revision 2, not 1');
  expect((stale['data'] as Bag)['staleRevision']).toBe(2);
  // The row the refusal carries is the current one, so a form redraws from it.
  expect((stale['data'] as Bag)['row']).toMatchObject({ id: 'mine', name: 'Somebody else got here first', revision: 2 });
  // And nothing of the refused write landed: not the name, not a revision.
  expect((await collection.get('mine'))?.['name']).toBe('Somebody else got here first');
  expect((await collection.get('mine'))?.['revision']).toBe(2);

  // The same write with the number it actually read goes through.
  const fresh = await cy.call('x-ahpd/agents/put', PUT_ONE('mine', { name: 'Mine now', ifRevision: 2 }));
  expect((fresh['result'] as Bag)['revision']).toBe(3);
  await close();
});

it('takes ifRevision: 0 as create-or-fail, and says so when the id is taken', async () => {
  const { host, users, close } = await served();
  const cy = await as(host, users, 'cy');

  const made = await cy.call('x-ahpd/agents/put', PUT_ONE('mine', { ifRevision: 0 }));
  expect((made['result'] as Bag)['revision']).toBe(1);

  const taken = await cy.call('x-ahpd/agents/put', PUT_ONE('mine', { name: 'Second', ifRevision: 0 }));
  expect(taken['code']).toBe(-32602);
  expect((taken['data'] as Bag)['staleRevision']).toBe(1);
  expect((taken['data'] as Bag)['row']).toMatchObject({ id: 'mine', name: 'mine' });

  // And a version about a record that is not there refuses as not there, with
  // the same field a client already branches on.
  const gone = await cy.call('x-ahpd/agents/put', PUT_ONE('other', { ifRevision: 3 }));
  expect(gone['code']).toBe(-32602);
  expect(gone['message']).toContain('holds no other');
  expect((gone['data'] as Bag)['staleRevision']).toBe(0);
  expect((gone['data'] as Bag)['row']).toBeUndefined();
  await close();
});

it('refuses a remove that read a revision somebody else has moved past, and keeps the record', async () => {
  const { host, users, collection, close } = await served();
  const cy = await as(host, users, 'cy');
  await cy.call('x-ahpd/agents/put', PUT_ONE('mine'));
  await cy.call('x-ahpd/agents/put', PUT_ONE('mine', { name: 'Still here' }));

  const stale = await cy.call('x-ahpd/agents/remove', { id: 'mine', ifRevision: 1 });
  expect(stale['code']).toBe(-32602);
  expect((stale['data'] as Bag)['staleRevision']).toBe(2);
  expect(await collection.get('mine')).toBeDefined();

  const gone = await cy.call('x-ahpd/agents/remove', { id: 'mine', ifRevision: 2 });
  expect(gone['result']).toEqual({});
  expect(await collection.get('mine')).toBeUndefined();
  await close();
});

it('refuses an ifRevision that is not a whole number of writes, in words naming the command', async () => {
  const { host, users, close } = await served();
  const cy = await as(host, users, 'cy');

  const bad = await cy.call('x-ahpd/agents/put', PUT_ONE('mine', { ifRevision: 1.5 }));
  expect(bad['code']).toBe(-32602);
  expect(bad['message']).toContain('takes ifRevision as a whole number of writes');
  await close();
});

/*
 * #38271 / @cto dea0a98b — a plugin may write a person's record only while that
 * person listed it, and the list is the owner's to write, locally.
 *
 * Nothing here goes through the host's gate: a plugin's connection is its own
 * principal, and the rule being tested is the record's owner rule beside it.
 */
const pluginOf = (name: string, grants: Principal['grants'] = ['agent:list', 'agent:put', 'agent:remove']): Principal => ({
  id: `plugin:${name}`,
  plugin: name,
  roles: [],
  grants,
  can: (grant) => holds(new Set(grants), grant),
});

/** One command on a plugin's own connection, answered or refused. */
const asking = async (lists: Awaited<ReturnType<typeof served>>['lists'], reader: Principal, command: string, params: Bag): Promise<Bag> => {
  try {
    return { result: await lists.methods[command]?.handle(params, reader, 'plugin-client') };
  } catch (error) {
    const refused = error as { code?: number; message?: string };
    return { code: refused.code, message: refused.message };
  }
};

it("a plugin writes a person's record while its owner lists it, keeping the owner, and says so", async () => {
  const { host, users, lists, problems, close } = await served();
  const cy = await as(host, users, 'cy');
  const listed = await cy.call('x-ahpd/agents/put', PUT_ONE('mine', { delegates: ['hightea-pipe'] }));
  expect(listed['result']).toMatchObject({ owner: 'user:cy', delegates: ['hightea-pipe'] });

  const answer = await asking(lists, pluginOf('hightea-pipe'), 'x-ahpd/agents/put', PUT_ONE('mine', { name: 'Theirs now' }));
  expect(answer['result']).toMatchObject({ id: 'mine', owner: 'user:cy', name: 'Theirs now', state: 'ready' });
  expect(problems).toContain('x-ahpd-agents: delegated write: plugin:hightea-pipe make mine, owned by user:cy');
  await close();
});

it('refuses a plugin the owner never listed, and writes nothing', async () => {
  const { host, users, collection, lists, close } = await served();
  const cy = await as(host, users, 'cy');
  await cy.call('x-ahpd/agents/put', PUT_ONE('mine', { delegates: ['hightea-pipe'] }));

  const answer = await asking(lists, pluginOf('other-plugin'), 'x-ahpd/agents/put', PUT_ONE('mine', { name: 'Not theirs' }));
  expect(answer['code']).toBe(-32009);
  expect(answer['message']).toContain('its owner has not delegated mine to plugin:other-plugin');
  expect((await collection.get('mine'))?.['name']).toBe('mine');
  await close();
});

it("revoking the delegation refuses the very next request", async () => {
  const { host, users, lists, close } = await served();
  const cy = await as(host, users, 'cy');
  await cy.call('x-ahpd/agents/put', PUT_ONE('mine', { delegates: ['hightea-pipe'] }));
  expect((await asking(lists, pluginOf('hightea-pipe'), 'x-ahpd/agents/put', PUT_ONE('mine'))).code).toBeUndefined();

  // A put that says nothing about the list keeps it, as an omitted secret does;
  // the owner empties it as themselves, and that is the whole of revoking.
  const kept = await cy.call('x-ahpd/agents/put', PUT_ONE('mine', { name: 'Still listed' }));
  expect(kept['result']).toMatchObject({ delegates: ['hightea-pipe'] });
  const revoked = await cy.call('x-ahpd/agents/put', PUT_ONE('mine', { name: 'Back to me', delegates: [] }));
  expect(revoked['result']).not.toHaveProperty('delegates');

  const after = await asking(lists, pluginOf('hightea-pipe'), 'x-ahpd/agents/put', PUT_ONE('mine', { name: 'Too late' }));
  expect(after['code']).toBe(-32009);
  await close();
});

it('refuses a plugin that names the delegates itself, so it cannot add itself', async () => {
  const { host, users, lists, close } = await served();
  const cy = await as(host, users, 'cy');
  await cy.call('x-ahpd/agents/put', PUT_ONE('mine', { delegates: ['hightea-pipe'] }));

  const answer = await asking(
    lists,
    pluginOf('hightea-pipe'),
    'x-ahpd/agents/put',
    PUT_ONE('mine', { delegates: ['hightea-pipe', 'other-plugin'] }),
  );
  expect(answer['code']).toBe(-32602);
  expect(answer['message']).toContain('only user:cy\'s owner lists the plugins that may write it');
  await close();
});

it('lets a listed plugin pause, disable and remove the record, and refuses it after the list is gone', async () => {
  const { host, users, lists, close } = await served();
  const cy = await as(host, users, 'cy');
  await cy.call('x-ahpd/agents/put', PUT_ONE('mine', { delegates: ['hightea-pipe'] }));
  const plugin = pluginOf('hightea-pipe');

  expect((await asking(lists, plugin, 'x-ahpd/agents/pause', { id: 'mine' }))['result']).toMatchObject({ state: 'paused' });
  expect((await asking(lists, plugin, 'x-ahpd/agents/disable', { id: 'mine' }))['result']).toMatchObject({ state: 'disabled' });
  expect((await asking(lists, plugin, 'x-ahpd/agents/enable', { id: 'mine' }))['result']).toMatchObject({ state: 'ready' });

  await cy.call('x-ahpd/agents/put', PUT_ONE('mine', { name: 'Mine again', delegates: [] }));
  expect((await asking(lists, plugin, 'x-ahpd/agents/disable', { id: 'mine' }))['code']).toBe(-32009);
  expect((await asking(lists, plugin, 'x-ahpd/agents/remove', { id: 'mine' }))['code']).toBe(-32009);
  await close();
});

it('takes no delegates on a host record: only a person delegates', async () => {
  const { host, users, close } = await served();
  const gi = await as(host, users, 'gi');

  const answer = await gi.call('x-ahpd/agents/put', {
    id: 'ours', engine: 'checker', owner: 'host', name: 'Ours', delegates: ['hightea-pipe'], config: { target: 'a' },
  });
  expect(answer['code']).toBe(-32602);
  expect(answer['message']).toContain("takes delegates only for a person's record");
  await close();
});

it('a delegated put that is refused for being stale leaves no delegated write line', async () => {
  const { host, users, lists, problems, close } = await served();
  const cy = await as(host, users, 'cy');
  await cy.call('x-ahpd/agents/put', PUT_ONE('mine', { delegates: ['hightea-pipe'] }));

  // The plugin is listed, so the delegation carries it: what refuses this put is
  // the revision it read, and the log must say nothing about a write that did
  // not land.
  const stale = await asking(lists, pluginOf('hightea-pipe'), 'x-ahpd/agents/put', PUT_ONE('mine', { name: 'Too late', ifRevision: 9 }));
  expect(stale['code']).toBeDefined();
  expect(problems.filter((line) => line.includes('delegated write'))).toEqual([]);

  // The same plugin writing what it read commits, and that one is logged.
  const fresh = await asking(lists, pluginOf('hightea-pipe'), 'x-ahpd/agents/put', PUT_ONE('mine', { name: 'On time', ifRevision: 1 }));
  expect(fresh['result']).toMatchObject({ name: 'On time', revision: 2 });
  expect(problems.filter((line) => line.includes('delegated write'))).toEqual([
    'x-ahpd-agents: delegated write: plugin:hightea-pipe make mine, owned by user:cy',
  ]);
  await close();
});
