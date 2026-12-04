import { describe, expect, it } from 'vitest';
import { createHost, ROOT } from '../src/host.js';
import { memorySessions } from '../src/sessions/sessions.js';
import {
  GITHUB_MCP_SERVER_NAME, GITHUB_MCP_SERVER_URL, githubMcpServerOf, githubMcpTools, withGitHubMcpServer, withoutSecondGitHubMcpServer,
} from '../src/host/githubmcp.js';
import { echo } from '../../../examples/echo/agent.js';
import type { Agent, ConfiguredMcpServer, McpServer, Start } from '../src/types/agent.js';
import type { HostOptions } from '../src/types/host.js';
import type { Peer } from '../src/types/rpc.js';

/*
 * GitHub's MCP server among the host's own.
 *
 * While root config's `githubMcpServerEnabled` is not `false`, a session's
 * backend is handed `github-mcp-server` beside the host's configured servers,
 * at `githubMcpServerUrl` or GitHub's own address, with VS Code's two headers.
 * A configured server of that name, or at that URL, is GitHub's already, so
 * the host adds none. No case here reaches GitHub: a session is handed the
 * entry, and the echo backend dials nothing.
 */

const DIR = '/tmp/ahpd-github-mcp-server';
const SESSION = 'ahp-session:/github-mcp';

const files: ConfiguredMcpServer = { type: 'stdio', command: 'mcp-files' };

const peer = (): Peer => ({
  send: () => {}, notify: () => {}, request: async () => ({}), answered: () => {}, close: () => {},
});

/** The echo backend under the id `rec`, keeping every start it was handed. */
const recording = (): { agent: Agent; starts: Start[] } => {
  const starts: Start[] = [];
  const base = echo({ path: DIR, pace: 0 });
  return {
    starts,
    agent: { ...base, provider: 'rec', create: (start: Start) => { starts.push(start); return base.create(start); } },
  };
};

/**
 * The servers a new session is handed, on a host given `over`, after a client
 * pushed `config` to root.
 */
const handed = async (config: Record<string, unknown>, over: Partial<HostOptions> = {}): Promise<Record<string, McpServer> | undefined> => {
  const { agent, starts } = recording();
  const host = createHost({ path: DIR, agents: [agent], sessions: memorySessions(), ...over });
  const client = host.accept(peer());
  await client.handle({ method: 'initialize', params: { clientId: 'probe', protocolVersions: ['0.9.0'], initialSubscriptions: [ROOT] } });
  if (Object.keys(config).length > 0) {
    await client.handle({ method: 'dispatchAction', params: { channel: ROOT, action: { type: 'root/configChanged', config } } });
  }
  await client.handle({ method: 'createSession', params: { channel: SESSION, provider: 'rec' } });
  return starts.at(-1)?.mcpServers;
};

/** The entry with no `gh`, which is the one every case below compares. */
const builtIn = (url = GITHUB_MCP_SERVER_URL): McpServer => ({
  type: 'http',
  url,
  headers: { 'X-MCP-Features': 'remote_mcp_ui_apps,mcp_apps_disable_form_deferral', 'X-MCP-Tools': githubMcpTools(false).join(',') },
});

describe('the host offers GitHub\'s MCP server', () => {
  it('hands it to a session while the key is absent or true, and nothing while it is false', async () => {
    const absent = await handed({});
    expect(absent?.[GITHUB_MCP_SERVER_NAME]).toMatchObject({ type: 'http', url: GITHUB_MCP_SERVER_URL });
    expect(Object.keys(absent?.[GITHUB_MCP_SERVER_NAME]?.type === 'http' ? absent[GITHUB_MCP_SERVER_NAME].headers ?? {} : {}))
      .toEqual(['X-MCP-Features', 'X-MCP-Tools']);
    expect((await handed({ githubMcpServerEnabled: true }))?.[GITHUB_MCP_SERVER_NAME]).toBeDefined();
    // Off is no server at all, and a session with no other server is handed no map.
    expect(await handed({ githubMcpServerEnabled: false })).toBeUndefined();
    expect(await handed({ githubMcpServerEnabled: false }, { mcpServers: { files } })).toEqual({ files });
  });

  it('carries no Authorization header, whatever the host holds', async () => {
    const servers = await handed({});
    const entry = servers?.[GITHUB_MCP_SERVER_NAME];
    expect(entry?.type === 'http' ? Object.keys(entry.headers ?? {}).map((one) => one.toLowerCase()) : []).not.toContain('authorization');
  });

  it('adds none beside a configured server of the same name, or at the same URL', async () => {
    const own: ConfiguredMcpServer = { type: 'http', url: 'https://ghe.example.com/mcp' };
    expect(await handed({}, { mcpServers: { [GITHUB_MCP_SERVER_NAME]: own } })).toEqual({ [GITHUB_MCP_SERVER_NAME]: own });
    // The same URL under another name, spelled with a fragment and no trailing slash.
    const github: ConfiguredMcpServer = { type: 'http', url: 'https://api.githubcopilot.com/mcp#tools', headers: { 'X-Mine': 'yes' } };
    expect(await handed({}, { mcpServers: { github, files } })).toEqual({ github, files });
  });

  it('moves to the URL githubMcpServerUrl names, and keeps the default for one a token may not go to', async () => {
    const moved = 'https://copilot-api.example.ghe.com/mcp/';
    expect((await handed({ githubMcpServerUrl: moved }))?.[GITHUB_MCP_SERVER_NAME]).toMatchObject({ url: moved });
    expect((await handed({ githubMcpServerUrl: 'http://127.0.0.1:9/mcp/' }))?.[GITHUB_MCP_SERVER_NAME]).toMatchObject({ url: 'http://127.0.0.1:9/mcp/' });
    for (const refused of ['http://ghe.example.com/mcp/', 'not a url', 7]) {
      expect((await handed({ githubMcpServerUrl: refused }))?.[GITHUB_MCP_SERVER_NAME]).toMatchObject({ url: GITHUB_MCP_SERVER_URL });
    }
    // A configured server at the moved URL is GitHub's too.
    const there: ConfiguredMcpServer = { type: 'http', url: moved };
    expect(await handed({ githubMcpServerUrl: moved }, { mcpServers: { there } })).toEqual({ there });
  });

  it('is narrowed by an agent record as the host\'s other servers are', async () => {
    // A record that lists its servers and leaves this one out is not handed it.
    expect(await handed({}, { mcpServers: { files }, agentMcpServers: () => ['files'] })).toEqual({ files });
    // A record that names it has it, and is not refused when the key is off.
    expect(Object.keys(await handed({}, { mcpServers: { files }, agentMcpServers: () => ['files', GITHUB_MCP_SERVER_NAME] }) ?? {}))
      .toEqual(['files', GITHUB_MCP_SERVER_NAME]);
    expect(await handed({ githubMcpServerEnabled: false }, { mcpServers: { files }, agentMcpServers: () => ['files', GITHUB_MCP_SERVER_NAME] }))
      .toEqual({ files });
  });

  it('asks for the six tools gh has no command for when gh is on PATH, and every tool when it is not', () => {
    const tools = (gh: boolean): string[] => {
      const entry = githubMcpServerOf({}, () => gh);
      return entry?.type === 'http' ? String(entry.headers?.['X-MCP-Tools']).split(',') : [];
    };
    expect(tools(true)).toEqual(['get_file_contents', 'search_code', 'get_copilot_space', 'list_copilot_spaces', 'web_search', 'search_users']);
    expect(tools(false)).toHaveLength(24);
    expect(tools(false).slice(0, 6)).toEqual(tools(true));
    expect(tools(false)).toContain('pull_request_read');
  });
});

describe('a client plugin\'s GitHub server', () => {
  const added = builtIn();
  const host = withGitHubMcpServer({ files }, added) as Record<string, McpServer>;

  it('takes the built-in entry\'s place when it is at the same URL under a name of its own', () => {
    const plugin: McpServer = { type: 'http', url: 'https://api.githubcopilot.com/mcp' };
    expect(withoutSecondGitHubMcpServer({ ...host, github: plugin }, added)).toEqual({ files, github: plugin });
  });

  it('leaves the built-in entry beside a server at another URL', () => {
    const other: McpServer = { type: 'http', url: 'https://example.com/mcp' };
    expect(withoutSecondGitHubMcpServer({ ...host, other }, added)).toEqual({ ...host, other });
  });

  it('never removes a configured server of the built-in name', () => {
    const own: McpServer = { type: 'http', url: GITHUB_MCP_SERVER_URL, headers: { 'X-Mine': 'yes' } };
    const plugin: McpServer = { type: 'http', url: GITHUB_MCP_SERVER_URL };
    // The host added nothing, so there is nothing of its own to take back.
    expect(withoutSecondGitHubMcpServer({ [GITHUB_MCP_SERVER_NAME]: own, github: plugin }, undefined))
      .toEqual({ [GITHUB_MCP_SERVER_NAME]: own, github: plugin });
    // A plugin's server of the built-in name has already replaced it.
    expect(withoutSecondGitHubMcpServer({ [GITHUB_MCP_SERVER_NAME]: own, github: plugin }, added))
      .toEqual({ [GITHUB_MCP_SERVER_NAME]: own, github: plugin });
  });
});
