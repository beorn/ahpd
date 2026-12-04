import { describe, expect, it } from 'vitest';
import { createHost, ROOT } from '../src/host.js';
import { agentsChannel } from '../src/agents/channel.js';
import { memoryRecords } from '../src/resources/records.js';
import { memorySessions } from '../src/sessions/sessions.js';
import { echo } from '../../../examples/echo/agent.js';
import type { Agent, ConfiguredMcpServer, McpServer, Start } from '../src/types/agent.js';
import type { AgentView, ServedEngine } from '../src/types/agents.js';
import type { HostOptions } from '../src/types/host.js';
import type { Peer } from '../src/types/rpc.js';
import type { SessionStore } from '../src/types/sessions.js';
import type { Vault } from '../src/types/vault.js';

/*
 * An agent record names the host's MCP servers its sessions are offered.
 *
 * The host narrows its own `mcpServers` by the record's list before any
 * backend sees them, on every road a backend starts by: a session created, and
 * one a host started again reads back and resumes. A header of a host server
 * may name a vault secret, read when the session opens, for that session's work.
 */

const DIR = '/tmp/ahpd-record-mcp';
const SESSION = 'ahp-session:/narrowed';

const files: McpServer = { type: 'stdio', command: 'mcp-files' };
const issues: McpServer = { type: 'http', url: 'https://example.com/issues' };
const wiki: McpServer = { type: 'http', url: 'https://example.com/wiki' };
const SERVERS: Record<string, ConfiguredMcpServer> = { files, issues, wiki };

const peer = (): Peer => ({
  send: () => {}, notify: () => {}, request: async () => ({}), answered: () => {}, close: () => {},
});

const settle = async (times = 40): Promise<void> => {
  for (let i = 0; i < times; i++) await new Promise((r) => { setTimeout(r, 0); });
};

/** A vault that is a map. */
const vaultOf = (held: Record<string, string>): Vault => ({
  get: async (name) => held[name],
  set: async (name, value) => { held[name] = value; },
  delete: async (name) => delete held[name],
  list: async () => Object.keys(held).sort(),
});

/** The echo backend under the id `rec`, keeping every start it was handed. */
const recording = (): { agent: Agent; starts: Start[] } => {
  const starts: Start[] = [];
  const base = echo({ path: DIR, pace: 0 });
  return {
    starts,
    agent: {
      ...base,
      provider: 'rec',
      create: (start: Start) => {
        starts.push(start);
        return base.create(start);
      },
    },
  };
};

/**
 * A host over one store, a client on it, and the lines it logged.
 *
 * GitHub's MCP server is off, as a start reads it back from root config, so a
 * case reads the configured servers alone; `github-mcp-server.test.ts` holds
 * the cases about the narrowing of that server.
 */
const serving = (store: SessionStore, agent: Agent, over: Partial<HostOptions>) => {
  const lines: string[] = [];
  const host = createHost({
    path: DIR, agents: [agent], sessions: store, onEvent: (line) => { lines.push(line); },
    rootConfigStore: { read: () => ({ githubMcpServerEnabled: false }), write: () => {} },
    ...over,
  });
  const client = host.accept(peer());
  const ready = client.handle({ method: 'initialize', params: { clientId: 'probe', protocolVersions: ['0.9.0'], initialSubscriptions: [ROOT] } });
  return { host, client, ready, lines };
};

/** The chat the host minted for the session. */
const chatOf = async (client: ReturnType<typeof serving>['client']): Promise<string> =>
  ((await client.handle({ method: 'subscribe', params: { channel: SESSION } })) as { snapshot: { state: { defaultChat: string } } }).snapshot.state.defaultChat;

/** Send one turn to the session's chat, and wait for it. */
const talk = async (client: ReturnType<typeof serving>['client'], turnId: string): Promise<void> => {
  void client.handle({
    method: 'dispatchAction',
    params: { channel: await chatOf(client), action: { type: 'chat/turnStarted', turnId, startedAt: new Date().toISOString(), message: { origin: { kind: 'user' }, text: 'hi' } } },
  });
  await settle();
};

/**
 * The servers a session's backend was handed when it was created, and when a
 * host started again on the same store resumed it.
 */
const offered = async (named: readonly string[] | undefined): Promise<{ created?: Record<string, McpServer>; resumed?: Record<string, McpServer>; resume?: string }> => {
  const store = memorySessions();
  const { agent, starts } = recording();
  const over: Partial<HostOptions> = { mcpServers: SERVERS, agentMcpServers: (id) => (id === 'rec' ? named : undefined) };
  const first = serving(store, agent, over);
  await first.ready;
  await first.client.handle({ method: 'createSession', params: { channel: SESSION, provider: 'rec' } });
  await talk(first.client, 't1');
  const created = starts.at(-1)?.mcpServers;
  await first.client.handle({ method: 'disposeSession', params: { channel: SESSION } });
  await settle();

  const second = serving(store, agent, over);
  await second.ready;
  await second.client.handle({ method: 'listSessions', params: { channel: ROOT } });
  await talk(second.client, 't2');
  const back = starts.at(-1);
  return {
    ...(created === undefined ? {} : { created }),
    ...(back?.mcpServers === undefined ? {} : { resumed: back.mcpServers }),
    ...(back?.resume === undefined ? {} : { resume: back.resume }),
  };
};

describe('a record that names its MCP servers', () => {
  it('is offered every host server when it names none, created and resumed', async () => {
    const seen = await offered(undefined);
    expect(seen.created).toEqual(SERVERS);
    expect(seen.resumed).toEqual(SERVERS);
    expect(seen.resume).toBeDefined();
  });

  it('is offered only the servers it names, created and resumed', async () => {
    const seen = await offered(['issues', 'files']);
    expect(seen.created).toEqual({ files, issues });
    expect(seen.resumed).toEqual({ files, issues });
    expect(seen.resume).toBeDefined();
  });

  it('is offered none for an empty list, created and resumed', async () => {
    const seen = await offered([]);
    expect(seen.created).toBeUndefined();
    expect(seen.resumed).toBeUndefined();
    expect(seen.resume).toBeDefined();
  });

  it('fails the session when it names a server the host does not hold, naming the record and the server', async () => {
    const { agent, starts } = recording();
    const { client, ready } = serving(memorySessions(), agent, { mcpServers: SERVERS, agentMcpServers: () => ['files', 'gone'] });
    await ready;
    await expect(client.handle({ method: 'createSession', params: { channel: SESSION, provider: 'rec' } }))
      .rejects.toThrow("agent rec names the MCP server gone, and the host's mcpServers holds no gone");
    expect(starts).toEqual([]);
  });

  it('fails a resume after the host stopped holding a server it names', async () => {
    const store = memorySessions();
    const { agent, starts } = recording();
    let servers: Record<string, ConfiguredMcpServer> = SERVERS;
    const over: Partial<HostOptions> = { get mcpServers() { return servers; }, agentMcpServers: () => ['wiki'] };
    const first = serving(store, agent, over);
    await first.ready;
    await first.client.handle({ method: 'createSession', params: { channel: SESSION, provider: 'rec' } });
    await talk(first.client, 't1');
    await first.client.handle({ method: 'disposeSession', params: { channel: SESSION } });
    await settle();
    const before = starts.length;

    servers = { files, issues };
    const second = serving(store, agent, over);
    await second.ready;
    await second.client.handle({ method: 'listSessions', params: { channel: ROOT } });
    await talk(second.client, 't2');
    expect(starts.length).toBe(before);
    expect(second.lines.some((line) => line.includes("agent rec names the MCP server wiki, and the host's mcpServers holds no wiki"))).toBe(true);
  });
});

describe('a host server header that names a vault secret', () => {
  const named: ConfiguredMcpServer = { type: 'http', url: 'https://example.com/issues', headers: { Authorization: { $secret: 'host:issues-token' }, 'X-Plain': 'kept' } };

  it('reaches the backend as the value the vault holds', async () => {
    const { agent, starts } = recording();
    const { client, ready, lines } = serving(memorySessions(), agent, { mcpServers: { issues: named }, vault: vaultOf({ 'host:issues-token': 'Bearer sekrit-value' }) });
    await ready;
    await client.handle({ method: 'createSession', params: { channel: SESSION, provider: 'rec' } });
    expect(starts.at(-1)?.mcpServers).toEqual({
      issues: { type: 'http', url: 'https://example.com/issues', headers: { Authorization: 'Bearer sekrit-value', 'X-Plain': 'kept' } },
    });
    expect(lines.some((line) => line.includes('sekrit-value'))).toBe(false);
  });

  it('fails the session when the vault holds no such secret, naming the server, the header and the secret', async () => {
    const { agent, starts } = recording();
    const { client, ready } = serving(memorySessions(), agent, { mcpServers: { issues: named }, vault: vaultOf({}) });
    await ready;
    await expect(client.handle({ method: 'createSession', params: { channel: SESSION, provider: 'rec' } }))
      .rejects.toThrow('mcpServers.issues header Authorization names host:issues-token: the vault holds no host:issues-token');
    expect(starts).toEqual([]);
  });

  it('fails the session when the secret is another person\'s, before the vault is asked', async () => {
    const { agent, starts } = recording();
    const asked: string[] = [];
    const vault = vaultOf({ 'user:ana/token': 'Bearer of-ana' });
    const { client, ready } = serving(memorySessions(), agent, {
      mcpServers: { issues: { type: 'http', url: 'https://example.com/issues', headers: { Authorization: { $secret: 'user:ana/token' } } } },
      vault: { ...vault, get: async (name) => { asked.push(name); return vault.get(name); } },
    });
    await ready;
    await expect(client.handle({ method: 'createSession', params: { channel: SESSION, provider: 'rec' } }))
      .rejects.toThrow('mcpServers.issues header Authorization names user:ana/token: it is not a secret this session may read');
    expect(asked).toEqual([]);
    expect(starts).toEqual([]);
  });

  it('reads no secret of a server the record left out', async () => {
    const { agent, starts } = recording();
    const { client, ready } = serving(memorySessions(), agent, {
      mcpServers: { files, issues: named },
      agentMcpServers: () => ['files'],
      vault: vaultOf({}),
    });
    await ready;
    await client.handle({ method: 'createSession', params: { channel: SESSION, provider: 'rec' } });
    expect(starts.at(-1)?.mcpServers).toEqual({ files });
  });
});

describe('a host stdio server env that names a vault secret', () => {
  const named: ConfiguredMcpServer = { type: 'stdio', command: 'mcp-files', env: { TOKEN: { $secret: 'host:files-token' }, KEPT: 'plain' } };

  it('reaches the backend as the value the vault holds for the owner', async () => {
    const { agent, starts } = recording();
    const { client, ready, lines } = serving(memorySessions(), agent, { mcpServers: { files: named }, vault: vaultOf({ 'host:files-token': 'sekrit-value' }) });
    await ready;
    await client.handle({ method: 'createSession', params: { channel: SESSION, provider: 'rec' } });
    expect(starts.at(-1)?.mcpServers).toEqual({
      files: { type: 'stdio', command: 'mcp-files', env: { TOKEN: 'sekrit-value', KEPT: 'plain' } },
    });
    expect(lines.some((line) => line.includes('sekrit-value'))).toBe(false);
  });

  it('fails the session when the secret is another person\'s, naming the server and the variable', async () => {
    const { agent, starts } = recording();
    const { client, ready } = serving(memorySessions(), agent, {
      mcpServers: { files: { type: 'stdio', command: 'mcp-files', env: { TOKEN: { $secret: 'user:ana/token' } } } },
      vault: vaultOf({ 'user:ana/token': 'of-ana' }),
    });
    await ready;
    await expect(client.handle({ method: 'createSession', params: { channel: SESSION, provider: 'rec' } }))
      .rejects.toThrow('mcpServers.files env TOKEN names user:ana/token: it is not a secret this session may read');
    expect(starts).toEqual([]);
  });
});

describe('the mcpServers field of an agent record', () => {
  /** An agents channel over a store in memory, with one engine over the echo backend. */
  const channel = async (onProblem?: (message: string) => void) => {
    const collection = await memoryRecords().collection('agents', { format: 'json' });
    const engine: ServedEngine = {
      name: 'plain',
      title: 'Plain',
      description: 'Answers what it is told.',
      schema: { type: 'object' },
      by: 'test',
      open: (record: AgentView): Agent => ({ ...echo({ path: DIR, pace: 0 }), provider: record.id }),
    };
    const lists = agentsChannel({
      collection,
      engines: () => ({ plain: engine }),
      vault: () => undefined,
      check: () => {},
      refold: async (agents) => new Set(agents.map((one) => one.provider)),
      endSessionsOf: async () => {},
      ...(onProblem === undefined ? {} : { onProblem }),
    });
    const put = (params: Record<string, unknown>) => lists.methods['x-ahpd/agents/put']?.handle(params, undefined, 'test');
    return { collection, lists, put };
  };

  it('is kept as a list of names and read live by the host', async () => {
    const { collection, lists, put } = await channel();
    await put({ id: 'narrow', engine: 'plain', owner: 'host', name: 'Narrow', mcpServers: ['issues', 'issues', 'files'], config: {} });
    await put({ id: 'wide', engine: 'plain', owner: 'host', name: 'Wide', config: {} });
    expect((await collection.get('narrow'))?.mcpServers).toEqual(['issues', 'files']);
    expect((await collection.get('wide'))?.mcpServers).toBeUndefined();
    expect(lists.mcpServersOf('narrow')).toEqual(['issues', 'files']);
    expect(lists.mcpServersOf('wide')).toBeUndefined();

    await put({ id: 'narrow', engine: 'plain', owner: 'host', name: 'Narrow', mcpServers: [], config: {} });
    expect(lists.mcpServersOf('narrow')).toEqual([]);
  });

  it('is refused when it is not a list of names', async () => {
    const { put } = await channel();
    await expect(put({ id: 'bad', engine: 'plain', owner: 'host', name: 'Bad', mcpServers: 'issues', config: {} }))
      .rejects.toThrow('x-ahpd/agents/put takes mcpServers as a list of server names, or nothing');
    await expect(put({ id: 'bad', engine: 'plain', owner: 'host', name: 'Bad', mcpServers: ['issues', 3], config: {} }))
      .rejects.toThrow('x-ahpd/agents/put takes mcpServers as a list of server names, or nothing');
  });

  it('offers no server for a value written by hand that is not a list', async () => {
    const { collection, lists } = await channel();
    await collection.put({ id: 'hand', engine: 'plain', owner: 'host', name: 'Hand', mcpServers: 'issues', config: {} });
    await lists.agents();
    expect(lists.mcpServersOf('hand')).toEqual([]);
  });

  it('offers no server for a list that holds a value that is not a name', async () => {
    const { collection, lists } = await channel();
    await collection.put({ id: 'mixed', engine: 'plain', owner: 'host', name: 'Mixed', mcpServers: ['github', 3], config: {} });
    await collection.put({ id: 'blank', engine: 'plain', owner: 'host', name: 'Blank', mcpServers: ['github', ''], config: {} });
    await collection.put({ id: 'one', engine: 'plain', owner: 'host', name: 'One', mcpServers: ['github'], config: {} });
    await lists.agents();
    expect(lists.mcpServersOf('mixed')).toEqual([]);
    expect(lists.mcpServersOf('blank')).toEqual([]);
    expect(lists.mcpServersOf('one')).toEqual(['github']);
  });

  it('says once, naming the record, that its value is not a list of names', async () => {
    const lines: string[] = [];
    const { collection, lists } = await channel((message) => { lines.push(message); });
    await collection.put({ id: 'mixed', engine: 'plain', owner: 'host', name: 'Mixed', mcpServers: ['github', 3], config: {} });
    await lists.agents();
    await lists.agents();
    const said = lines.filter((line) => line.includes('mixed') && line.includes('mcpServers'));
    expect(said).toHaveLength(1);
    expect(said[0]).toContain('not a list of names');
  });
});
