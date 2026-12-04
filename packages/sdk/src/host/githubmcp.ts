/**
 * GitHub's remote MCP server, which the host offers every session's agent.
 *
 * VS Code's agent host adds this server to a Claude or a Codex session while
 * its root key `githubMcpServerEnabled` is not `false`. This host adds it to
 * its own servers instead, once, so every backend that takes `Start.mcpServers`
 * is handed it the same way. It carries no token: the server answers 401 to
 * a request without one, and the sign-in a backend already draws for any
 * server that refuses is how the person's own token reaches it.
 * https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/claude/claudeAgentSession.ts#L888-L907
 */

import { fetchable } from '../tools/mcpserver.js';
import { onPath } from '../utils/onpath.js';
import type { ConfiguredMcpServer, McpServer } from '../types/agent.js';

/**
 * The server's name, which is the name VS Code's agent host gives it.
 * https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/shared/githubMcpServer.ts#L11
 */
export const GITHUB_MCP_SERVER_NAME = 'github-mcp-server';

/** The root key that turns the server off, VS Code's own. */
export const GITHUB_MCP_SERVER_ENABLED = 'githubMcpServerEnabled';

/** The root key that moves the server, for GitHub Enterprise or a data residency host. This host's own. */
export const GITHUB_MCP_SERVER_URL_KEY = 'githubMcpServerUrl';

/**
 * Where the server is when nothing moves it.
 *
 * VS Code asks the Copilot API for the endpoint with a person's Copilot token;
 * this host has no such token of its own, so the address is fixed and a root
 * key changes it.
 * https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/shared/githubMcpServer.ts#L70-L74
 */
export const GITHUB_MCP_SERVER_URL = 'https://api.githubcopilot.com/mcp/';

/*
 * The two headers VS Code sends, with its values.
 * https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/shared/githubMcpServer.ts#L12-L14
 */
const FEATURES_HEADER = 'X-MCP-Features';
const FEATURES = 'remote_mcp_ui_apps,mcp_apps_disable_form_deferral';
const TOOLS_HEADER = 'X-MCP-Tools';

/*
 * The tools the server offers, in VS Code's three lists: the ones `gh` has no
 * command for, the ones it has, and the workflow tools the server deprecated.
 * "The following tool logic mirrors that of the Copilot SDK for the built-in
 * GH MCP as exposed for other harnesses."
 * https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/shared/githubMcpServer.ts#L16-L51
 */
const TOOLS_WITHOUT_GH_EQUIVALENTS = [
  'get_file_contents',
  'search_code',
  'get_copilot_space',
  'list_copilot_spaces',
  'web_search',
  'search_users',
] as const;

const TOOLS_WITH_GH_EQUIVALENTS = [
  'search_repositories',
  'list_branches',
  'list_commits',
  'get_commit',
  'issue_read',
  'list_issues',
  'search_issues',
  'pull_request_read',
  'list_pull_requests',
  'search_pull_requests',
  'actions_list',
  'actions_get',
  'get_job_logs',
] as const;

const DEPRECATED_WORKFLOW_TOOLS = [
  'list_workflow_runs',
  'get_workflow_run',
  'list_workflows',
  'get_workflow_run_logs',
  'get_workflow',
] as const;

/**
 * The tools the server is asked to offer: the six `gh` cannot stand in for
 * when `gh` is there, and every one when it is not.
 * https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/shared/githubMcpServer.ts#L60-L68
 */
export const githubMcpTools = (hasGh: boolean): readonly string[] => (hasGh
  ? TOOLS_WITHOUT_GH_EQUIVALENTS
  : [...TOOLS_WITHOUT_GH_EQUIVALENTS, ...TOOLS_WITH_GH_EQUIVALENTS, ...DEPRECATED_WORKFLOW_TOOLS]);

let ghFound: boolean | undefined;

/**
 * Whether `gh` is on the host's `PATH`, looked for once in a process, as VS
 * Code looks for it once, with its `findExecutable` rules.
 * https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/shared/githubMcpServer.ts#L53-L58
 */
export const ghOnPath = (): boolean => {
  ghFound ??= onPath('gh', process.env.PATH ?? '', process.platform, process.env, 'findExecutable') !== undefined;
  return ghFound;
};

/**
 * Where the server is: the root key's URL, or the default.
 *
 * Only a URL a token may go to: `https:`, or `http:` on this machine's
 * loopback. Anything else leaves the default in force, so a mistyped key never
 * sends a person's token in clear across a network.
 */
export const githubMcpServerUrlOf = (rootConfig: Readonly<Record<string, unknown>>): string => {
  const said = rootConfig[GITHUB_MCP_SERVER_URL_KEY];
  return typeof said === 'string' && fetchable(said) ? said : GITHUB_MCP_SERVER_URL;
};

/**
 * The server's entry as the host offers it, or nothing while the key is `false`.
 *
 * Any value but `false` is on, as VS Code reads the key.
 * https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/claude/claudeAgentSession.ts#L888-L890
 * https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/shared/githubMcpServer.ts#L75-L83
 */
export const githubMcpServerOf = (
  rootConfig: Readonly<Record<string, unknown>>,
  hasGh: () => boolean = ghOnPath,
): McpServer | undefined => {
  if (rootConfig[GITHUB_MCP_SERVER_ENABLED] === false) return undefined;
  return {
    type: 'http',
    url: githubMcpServerUrlOf(rootConfig),
    headers: {
      [FEATURES_HEADER]: FEATURES,
      [TOOLS_HEADER]: githubMcpTools(hasGh()).join(','),
    },
  };
};

/**
 * A server URL as two of them compare: no fragment and no trailing slash, as
 * VS Code's Codex agent compares them. Nothing for a value that is not a URL.
 * https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/codex/codexMcpServers.ts#L370-L378
 */
const comparable = (value: unknown): string | undefined => {
  if (typeof value !== 'string' || !URL.canParse(value)) return undefined;
  const url = new URL(value);
  url.hash = '';
  url.pathname = url.pathname.replace(/\/+$/u, '');
  return url.href;
};

/**
 * Whether a configured server is GitHub's: it has the built-in server's name,
 * or an `http` server at its URL.
 * https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/codex/codexAgent.ts#L2923-L2933
 */
const isGitHubMcpServer = (name: string, server: ConfiguredMcpServer | McpServer, builtIn: McpServer): boolean => {
  if (name === GITHUB_MCP_SERVER_NAME) return true;
  if (server.type !== 'http' || builtIn.type !== 'http') return false;
  const url = comparable(server.url);
  return url !== undefined && url === comparable(builtIn.url);
};

/**
 * The host's servers with the built-in one among them, which is what an agent's
 * record then narrows.
 *
 * Left as they are when the built-in is off, or a configured server is
 * GitHub's: the person's own entry is the one that stays, as VS Code keeps a
 * configured GitHub server and adds none.
 * https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/codex/codexAgent.ts#L2911-L2921
 */
export const withGitHubMcpServer = (
  servers: Readonly<Record<string, ConfiguredMcpServer>> | undefined,
  builtIn: McpServer | undefined,
): Record<string, ConfiguredMcpServer> | undefined => {
  if (builtIn === undefined) return servers;
  if (Object.entries(servers ?? {}).some(([name, one]) => isGitHubMcpServer(name, one, builtIn))) return servers;
  return { ...servers, [GITHUB_MCP_SERVER_NAME]: builtIn };
};

/**
 * A session's servers less the built-in one, when a client plugin's server is
 * GitHub's under a name of its own.
 *
 * `added` is the built-in entry when `withGitHubMcpServer` added it, and
 * nothing when it did not. A plugin's server of the same name has already
 * taken the name's place, so only the entry the host added goes, never a
 * server somebody configured.
 * https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/claude/claudeAgentSession.ts#L944-L948
 */
export const withoutSecondGitHubMcpServer = (
  servers: Readonly<Record<string, McpServer>>,
  added: McpServer | undefined,
): Readonly<Record<string, McpServer>> => {
  const held = servers[GITHUB_MCP_SERVER_NAME];
  if (added === undefined || held === undefined || JSON.stringify(held) !== JSON.stringify(added)) return servers;
  const builtIn = added;
  const other = Object.entries(servers).some(([name, one]) => name !== GITHUB_MCP_SERVER_NAME && isGitHubMcpServer(name, one, builtIn));
  if (!other) return servers;
  const { [GITHUB_MCP_SERVER_NAME]: _builtIn, ...rest } = servers;
  // Frozen as `mcpFor` hands the map it read.
  return Object.freeze(rest);
};
