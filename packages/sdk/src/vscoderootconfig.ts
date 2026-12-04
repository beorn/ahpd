import type { ConfigPropertySchema } from '@microsoft/agent-host-protocol';

/*
 * The root config keys VS Code pushes, as VS Code's agent host declares them.
 *
 * A client draws a control for every key in root `config.schema.properties`
 * and draws nothing for a key that is not there, so a setting the window
 * pushes and this host keeps has to be declared or it is a value nobody can
 * see. These are the keys the checkpoint's client pushes and the checkpoint's
 * own root schemas declare, each copied with the property it carries there.
 *
 * Every line number below is VS Code `7516b04bc94`, except where an entry
 * names its own revision. A `localize(...)` call
 * contributes its English string and its id is dropped, and a constant
 * contributes the literal it resolves to. The two keys whose default comes
 * from `src/vs/platform/chat/common/chatSettings.ts` name that file as a URL.
 *
 * This host acts on fourteen of them, each one setting for every connection:
 * `globalAutoApproveEnabled`, `autoApprovePolicyRestricted` and
 * `permissions`, which a tool question is decided by,
 * `terminalAutoApproveEnabled`, `terminalAutoApproveRules` and
 * `editAutoApprovePatterns`, which a session's commands are answered by,
 * `canvasesEnabled`, which the
 * plugin host's `openCanvas`, `updateCanvas` and `closeCanvas` ask before they
 * reach the store, `chatMoves.enabled`, which a chat's move is offered and
 * made by, `enableCustomTerminalTool`, which decides whether a session is
 * offered the host's own shell tools, and `artifactTools`, which decides
 * whether it is offered the artifact tools, `shellAuthentication`, which
 * decides whether a process is given the helper a prompt comes through,
 * `clientForwarding`, which decides whether a process is given the sockets a
 * client's Git credentials and agents are reached through, and
 * `diagnosticTiming`, which decides whether a window's timing records are
 * taken and exported as spans, and `githubMcpServerEnabled`, which decides
 * whether a session is offered GitHub's MCP server. The
 * rest are declared so that a client
 * can draw them and so that a push of one is kept and read back rather than
 * refused; what is acted on is in `docs/sdk/AHP.md`.
 */

/** VS Code's root key for chats of one session on different agents. */
export const MULTIPLE_CHAT_PROVIDERS = 'multipleChatProviders.enabled';

/**
 * The properties VS Code's own agent host declares for the keys it pushes.
 *
 * Keyed by the config key, so `ROOT_CONFIG_SCHEMA` spreads the whole map into
 * its own `properties`. The keys here this host reads: `globalAutoApproveEnabled`
 * and `autoApprovePolicyRestricted`, which `trust.ts` and the approval chain in
 * `host/spawn.ts` ask before a tool call runs; `permissions`, which that
 * chain asks too and which keeps an "Always Allow" grant;
 * `terminalAutoApproveEnabled`, `terminalAutoApproveRules` and
 * `editAutoApprovePatterns`, which `host/spawn.ts` answers a session's
 * commands and writes from; `canvasesEnabled`, which `host/canvases.ts` asks
 * before it opens, updates or closes a canvas; `chatMoves.enabled`, which
 * `host/catalogue.ts` asks before it offers a move and
 * `host/sessionmethods.ts` before it makes one; and `enableCustomTerminalTool`
 * and `artifactTools`, which `host/tooling.ts` asks when it lists a session's
 * tools; `shellAuthentication`, which `host/shellauth.ts` follows: on, a
 * process gets the helper's variables and the chat's token, and off, nothing
 * is listening; `clientForwarding`, which `host/forwarding.ts` follows the
 * same way for the client's Git credentials and agents; and
 * `diagnosticTiming`, which `host/vscodemethods.ts` asks before it takes a
 * window's timing record; and `githubMcpServerEnabled`, which `host/spawn.ts`
 * asks through `host/githubmcp.ts` before it adds GitHub's MCP server to a
 * session's servers.
 *
 * `workspaceTrust` is not here: it is declared beside `defaultShell` in
 * `host/root.ts`.
 */
export const vscodeRootProperties: Record<string, ConfigPropertySchema> = {
  // `agentHostProxyConfigDefinition.Proxy`, `agentHostSchema.ts:537`.
  'http.proxy': {
    type: 'string',
    title: 'HTTP Proxy',
    description: 'The proxy URL used by network requests from the Agent Host.',
  },
  // `agentHostProxyConfigDefinition.ProxyKerberosServicePrincipal`, `agentHostSchema.ts:542`.
  'http.proxyKerberosServicePrincipal': {
    type: 'string',
    title: 'HTTP Proxy Kerberos Service Principal',
    description: 'The Kerberos service principal used to authenticate with the HTTP proxy.',
  },
  // `agentHostProxyConfigDefinition.NoProxy`, `agentHostSchema.ts:547`.
  'http.noProxy': {
    type: 'array',
    title: 'HTTP No Proxy',
    description: 'Domain names that bypass the configured HTTP proxy.',
    items: { type: 'string', title: 'Domain' },
    default: [],
  },
  // `platformRootSchema`, `agentHostSchema.ts:809`.
  disableRepoInfoTelemetry: {
    type: 'boolean',
    title: 'Disable Repository Information Telemetry',
    description: 'Whether repository information telemetry is disabled for Agent Host sessions.',
    default: false,
  },
  /*
   * `platformRootSchema`, `agentHostSchema.ts:815`.
   *
   * The enum is `TelemetryConfiguration`'s four values, in the order upstream
   * writes them, and `ON` is what a client draws before anybody pushes one.
   */
  telemetryLevel: {
    type: 'string',
    title: 'Telemetry Level',
    description: 'Most restrictive telemetry level requested by connected clients.',
    enum: ['all', 'error', 'crash', 'off'],
    default: 'all',
  },
  // `platformRootSchema`, `agentHostSchema.ts:822`.
  editTelemetryEnabled: {
    type: 'boolean',
    title: 'Edit Telemetry',
    description: 'Whether edit attribution telemetry is enabled for Agent Host sessions.',
    default: true,
  },
  // `platformRootSchema`, `agentHostSchema.ts:840`.
  codexAgentEnabled: {
    type: 'boolean',
    title: 'Codex Agent',
    description: 'Whether the Codex provider is enabled.',
    default: false,
  },
  // `platformRootSchema`, `agentHostSchema.ts:846`.
  terminalAutoApproveEnabled: {
    type: 'boolean',
    title: 'Terminal Auto Approve',
    description: 'Whether terminal auto-approve rules forwarded by the connected client are allowed to apply to agent-host shell permission requests.',
    default: true,
  },
  /*
   * `platformRootSchema`, `agentHostSchema.ts:852`.
   *
   * The host's: a push of it is one setting for everybody, as a push of every
   * key a client sends is. It was
   * read and declared nowhere before this, so a host that approved every tool
   * call was one no client could see or turn off.
   *
   * The default is what a client draws before anybody pushes one, and it is
   * the answer the reading of a missing key already gives.
   */
  globalAutoApproveEnabled: {
    type: 'boolean',
    title: 'Global Auto Approve',
    description: "Whether VS Code's global auto-approve setting is enabled. When `true`, every tool call is auto-approved, equivalent to a session using Allow all.",
    default: false,
  },
  /*
   * `platformRootSchema`'s `permissions`, the host's own rules: an "Always
   * Allow" grant picked from a question is kept here, and the session's own
   * value adds to them.
   * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/common/agentHostSchema.ts#L277-L310
   * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/common/agentHostSchema.ts#L817
   */
  permissions: {
    type: 'object',
    title: 'Permissions',
    description: 'Permission rules: a tool name or Tool(specifier), e.g. Shell(npm run *), WebFetch(example.com), WebFetch(example.com/docs/*), Read(./src/**), Edit(./docs/**), Mcp(server), or Mcp(server/tool). Shell specifiers support wildcards, /regex/flags, and commandLine:<specifier> for the full command line. Deny rules reject matching calls; ask rules require confirmation before allow rules or implicit defaults. Updated automatically when approving "in this Session" or "Always Allow".',
    properties: {
      allow: { type: 'array', title: 'Allowed permission rules', items: { type: 'string', title: 'Permission rule' } },
      deny: { type: 'array', title: 'Denied permission rules', items: { type: 'string', title: 'Permission rule' } },
      ask: { type: 'array', title: 'Permission Rules Requiring Confirmation', items: { type: 'string', title: 'Permission rule' } },
    },
    default: { allow: [], deny: [] },
  },
  // `platformRootSchema`, `agentHostSchema.ts:858`. Upstream gives no description.
  autoApprovePolicyRestricted: {
    type: 'boolean',
    title: 'Auto Approve Policy Restricted',
    default: false,
    readOnly: true,
  },
  // `platformRootSchema`, `agentHostSchema.ts:878`.
  autoReplyEnabled: {
    type: 'boolean',
    title: 'Auto Reply',
    description: "Whether VS Code's auto-reply setting is enabled. When `true`, `ask_user` questions are auto-answered instead of blocking on the user, mirroring autopilot mode.",
    default: false,
  },
  // `platformRootSchema`, `agentHostSchema.ts:884`.
  systemProxyEnabled: {
    type: 'boolean',
    title: 'System Proxy Discovery',
    description: "Whether Copilot sessions automatically discover and use the operating system's proxy configuration.",
    default: true,
  },
  // `platformRootSchema`, `agentHostSchema.ts:890`.
  githubMcpServerEnabled: {
    type: 'boolean',
    title: 'GitHub MCP Server',
    description: 'Whether agent sessions include a GitHub MCP server by default.',
    default: true,
  },
  // `platformRootSchema`, `agentHostSchema.ts:896`.
  mcpToolRoutingEnabled: {
    type: 'boolean',
    title: 'MCP Tool Routing',
    description: 'Whether Copilot agent sessions use cached MCP tool metadata for routing.',
    default: false,
  },
  // `platformRootSchema`, `agentHostSchema.ts:902`.
  mcpConnectorsEnabled: {
    type: 'boolean',
    title: 'Copilot Connectors',
    description: 'Whether Copilot agent sessions expose MCP servers provided by connected Copilot Connectors.',
    default: false,
  },
  // `platformRootSchema`, `agentHostSchema.ts:908`.
  markdownPlanRichLinksEnabled: {
    type: 'boolean',
    title: 'Markdown Plan Rich Links',
    description: 'Whether agents receive guidance for using rich links and running task markers in Markdown plan documents.',
    default: false,
  },
  // `platformRootSchema`, `agentHostSchema.ts:914`.
  workspaceSnapshotEnabled: {
    type: 'boolean',
    title: 'Initial Workspace Snapshot',
    description: 'Whether the first turn of a new Copilot chat includes a bounded file-name snapshot of its working directories.',
    default: false,
  },
  // `platformRootSchema`, `agentHostSchema.ts:920`.
  agentOrchestrationLimits: {
    type: 'string',
    title: 'Agent Orchestration Limits',
    description: 'Controls creation, messaging, and recursion safety limits for Agent Host session tools.',
    enum: ['on', 'off'],
    enumDescriptions: [
      'Enforce agent orchestration safety limits.',
      'Do not enforce agent orchestration safety limits.',
    ],
    default: 'on',
  },
  /*
   * `platformRootSchema`, `agentHostSchema.ts:931`.
   *
   * The dashes are upstream's, kept so that a client reading this description
   * reads what VS Code's own host sends for the same key.
   */
  artifactTools: {
    type: 'boolean',
    title: 'Artifact Tools',
    description: 'Whether agents can record artifacts — pull requests, issues, commits, websites, files and other resources — with the artifact tools.',
    default: false,
  },
  /*
   * `platformRootSchema`, `agentHostSchema.ts:1058` at VS Code
   * `1564f100807a`. Declared so a window's push of it is drawn and read back.
   * While it is on, the host serves a recorded pull request's status
   * (`host/artifactintegrations.ts`), Agent Merge is paused
   * (`host/agentmerge.ts`) and Create PR does not offer it
   * (`host/changesets.ts`). Every reader asks `artifactIntegrationsOn`.
   */
  artifactIntegrations: {
    type: 'boolean',
    title: 'Artifact Integrations',
    description: 'Enables live artifact state, actions, and opt-in automation instead of Agent Merge. Saved automation choices are preserved when switching.',
    default: false,
  },
  // `platformRootSchema`, `agentHostSchema.ts:937`.
  canvasesEnabled: {
    type: 'boolean',
    title: 'Canvases',
    description: 'Whether Copilot sessions can use Canvas extensions to present interactive content.',
    default: false,
  },
  /*
   * `copilotCliConfigSchema`, `common/copilotCliConfig.ts:234` at VS Code
   * `171e90619c723a84a3e1c7bcd58d226698f55c72`, where it switches Copilot SDK
   * sessions to the agent host's terminal tool. This host reads it in
   * `host/tooling.ts` for every session, whatever its backend, because the
   * tool here is the host's own.
   */
  enableCustomTerminalTool: {
    type: 'boolean',
    title: 'Use Agent Host Terminal Tool',
    description: 'When enabled, Copilot SDK sessions use Agent Host\'s terminal tool override instead of the SDK\'s default terminal behavior. Not supported on Windows, where sessions use the SDK\'s terminal and sandbox runtime.',
    default: false,
  },
  /*
   * `platformRootSchema`, `agentHostSchema.ts` at `ddbdd50a9ed1`, where a
   * window mirrors `chat.agentHost.copilot.shellAuthentication.enabled`. The
   * helper a command asks through exists only while this is on, and the
   * socket it reaches is closed when it goes off.
   */
  shellAuthentication: {
    type: 'boolean',
    title: 'Shell Authentication',
    description: 'Whether commands an agent runs may ask the window for a password or a passphrase.',
    default: false,
  },
  /*
   * This host's own key: while it is on, `initialize` answers
   * `vscode.clientForwarding` to a client that said it, and `host/forwarding.ts`
   * gives the processes of that client's sessions the sockets its Git
   * credentials and SSH and GPG agents are reached through. Off, nothing is
   * listening.
   */
  clientForwarding: {
    type: 'boolean',
    title: 'Client Forwarding',
    description: 'Whether a process an agent runs may use the window\'s Git credentials and SSH and GPG agents. While it is on, a process in the container can read a password the window forwards.',
    default: false,
  },
  /*
   * The host's own key: while it is on, the two timing methods take a window's
   * records and export them as diagnostic spans, and `initialize` advertises
   * the `_meta` capabilities that offer those methods.
   */
  diagnosticTiming: {
    type: 'boolean',
    title: 'Diagnostic Timing',
    description: 'Whether the host accepts timing records from a connected window and exports each as a diagnostic span.',
    default: false,
  },
  // `platformRootSchema`, `agentHostSchema.ts:943`.
  autoAttachPullRequests: {
    type: 'boolean',
    title: 'Automatic Pull Request Association',
    description: 'Whether the Agent Host automatically discovers and associates a pull request for the currently checked-out branch. When disabled, only pull requests recorded as artifacts or explicitly associated by session actions are considered.',
    default: true,
  },
  // `platformRootSchema`, `agentHostSchema.ts:1162` at `9f04a0193e28`.
  githubArtifactMarkReadyIgnoredChecks: {
    type: 'array',
    title: 'Checks Excluded from Automatic Mark Ready',
    description: 'Check-name patterns that do not need to pass before a pull request artifact is automatically marked ready.',
    items: { type: 'string', title: 'Check Name Pattern' },
    default: [],
  },
  // `platformRootSchema`, `agentHostSchema.ts:1181` at `9f04a0193e28`.
  gitCoalesceReads: {
    type: 'boolean',
    title: 'Share Git Reads',
    description: 'Whether the Agent Host shares one process between identical read-only git commands that run at the same time, and limits how many read-only git commands run at once.',
    default: false,
  },
  // `platformRootSchema`, `agentHostSchema.ts:1187` at `9f04a0193e28`.
  'modelRouter.enabled': {
    type: 'boolean',
    title: 'Model Routers',
    description: 'Whether model routers from ~/.agents/model-routers are offered as Copilot models.',
    default: false,
  },
  // `platformRootSchema`, `agentHostSchema.ts:1193` at `9f04a0193e28`.
  'modelRouter.decisionModel': {
    type: 'string',
    title: 'Model Router Decision Model',
    description: 'The id of the decision model that picks a model router\'s route for each turn. Empty uses the default decision model.',
    default: 'gpt-6-luna-decisions',
  },
  // `platformRootSchema`, `agentHostSchema.ts:1205` at `9f04a0193e28`.
  prewarmSessions: {
    type: 'boolean',
    title: 'Prewarm Sessions',
    description: 'Whether new Copilot chats start their runtime and MCP servers before the first message.',
    default: true,
  },
  // `platformRootSchema`, `agentHostSchema.ts:949`.
  overlapProviderPreparation: {
    type: 'boolean',
    title: 'Overlap Provider Preparation',
    description: 'Whether agents prepare their session for a turn while the turn-start checkpoint is captured, instead of after it.',
    default: false,
  },
  // `platformRootSchema`, `agentHostSchema.ts:1193` at `ddbdd50a9ed1`.
  keepAwakeWhileWorking: {
    type: 'string',
    title: 'Keep Awake While Working',
    description: 'Controls when this Agent Host prevents idle sleep while a chat is working. The display can turn off and explicit sleep is not inhibited.',
    enum: ['never', 'always', 'whenPluggedIn'],
    enumDescriptions: ['Allow idle sleep while a chat is working.', 'Prevent idle sleep while a chat is working, even on battery power.', 'Prevent idle sleep only while the host is plugged in. On Linux desktop, the power source is unavailable, so this option allows idle sleep.'],
    default: 'whenPluggedIn',
  },
  // `platformRootSchema`, `agentHostSchema.ts:1126` at `ddbdd50a9ed1`.
  sessionModelOptions: {
    type: 'string',
    title: 'Session Model Options',
    description: 'Controls whether agents can choose a model\'s reasoning effort and context size in `create_session`, and how they find the models and options.',
    enum: ['off', 'inline', 'tool'],
    enumDescriptions: ['Agents choose only a model in `create_session`.', 'Agents can also choose a reasoning effort and context size, and `create_session` lists the models and their options when the agent loads it through tool search.', 'Agents can also choose a reasoning effort and context size, and list the models and their options with `list_models`.'],
    default: 'off',
  },
  // `platformRootSchema`, `agentHostSchema.ts:1144` at `ddbdd50a9ed1`.
  chatResources: {
    type: 'boolean',
    title: 'Chat Resources',
    description: 'Whether agents can choose how the chat shows the files they record, such as above the chat input.',
    default: false,
  },
  // `platformRootSchema`, `agentHostSchema.ts:998` at `ddbdd50a9ed1`.
  hooksEnabled: {
    type: 'boolean',
    title: 'Hooks',
    description: 'Whether VS Code\'s `chat.useHooks` setting allows hooks. When `false`, Copilot sessions run no repository hooks, custom agent hooks, or plugin hooks that VS Code runs itself.',
    default: true,
  },
  // `platformRootSchema`, `agentHostSchema.ts:1097` at `ddbdd50a9ed1`.
  mcpSkillsEnabled: {
    type: 'boolean',
    title: 'MCP Skills',
    description: 'Whether Copilot agent sessions discover and use skills served by MCP servers. Changes apply to new sessions.',
    default: true,
  },
  // `platformRootSchema`, `agentHostSchema.ts:1052` at `9f04a0193e28`.
  mcpSamplingAllowedServers: {
    type: 'array',
    title: 'MCP Sampling Allowed Servers',
    description: 'MCP server identities whose sampling requests are automatically approved in all sessions on this agent host. Approvals include known configuration and source identity, or the exact server name when no other identity is available. Remove an entry to require confirmation again. This does not approve its tool calls.',
    items: { type: 'string', title: 'MCP Server Identity' },
    default: [],
  },
  // `platformRootSchema`, `agentHostSchema.ts:1053` at `ddbdd50a9ed1`.
  mcpSkillsServerApprovals: {
    type: 'object',
    title: 'MCP Skills Server Approvals',
    description: 'Per-server-identity decisions for loading and using MCP-served skills in all sessions on this agent host. Identities include known server configuration and source, or the exact server name when no other identity is available. Remove an entry to ask again. This does not approve ordinary tool permission requests.',
    additionalProperties: { type: 'string', title: 'MCP Server Skills Decision', enum: ['allow', 'deny'] },
    default: {},
  },
  // `platformRootSchema`, `agentHostSchema.ts:1060` at `ddbdd50a9ed1`.
  extensionPermissionApprovals: {
    type: 'object',
    title: 'Extension Permission Approvals',
    description: 'Per-extension-identity decisions for letting Copilot extensions load with privileged capabilities, such as registering hooks, or read sensitive environment variables, in all sessions on this agent host. Identities include the extension name and the requested capabilities or variable names. Decisions about a project\'s extensions to read sensitive environment variables are never stored. Remove an entry to ask again.',
    additionalProperties: { type: 'string', title: 'Extension Permission Decision', enum: ['allow', 'deny'] },
    default: {},
  },
  // `platformRootSchema`, `agentHostSchema.ts:1040` at `ddbdd50a9ed1`.
  mcpGalleryServiceUrl: {
    type: 'string',
    title: 'MCP Gallery Service URL',
    description: 'The MCP Gallery service URL configured in VS Code. The agent host downloads MCP server details for installation from this gallery itself, including when it is on a private network. Empty when no gallery is configured.',
    default: '',
  },
  // `platformRootSchema`, `agentHostSchema.ts:1028` at `9f04a0193e28`.
  computerUseEnabled: {
    type: 'boolean',
    title: 'Computer Use',
    description: 'Whether Copilot agent sessions on macOS and Windows offer GitHub\'s Computer Use plugin to operate desktop applications on the machine running the agent host.',
    default: false,
  },
  // `platformRootSchema`, `agentHostSchema.ts:1028` at `ddbdd50a9ed1`.
  browserUseEnabled: {
    type: 'boolean',
    title: 'Browser Use',
    description: 'Whether local Copilot agent sessions offer GitHub\'s Browser Use plugin.',
    default: false,
  },
  // `platformRootSchema`, `agentHostSchema.ts:978` at `ddbdd50a9ed1`.
  assistedApprovalInstructions: {
    type: 'string',
    title: 'Assisted Permissions Instructions',
    description: 'User-authored instructions for the reviewer that decides which tool calls run without confirmation under Assisted permissions. Empty uses the default guidance.',
    default: '',
  },
  /*
   * `platformRootSchema`, `agentHostSchema.ts:967`.
   *
   * The five values are `ChatExternalSessionsMode`'s, in upstream's order,
   * from https://github.com/microsoft/vscode/blob/7516b04bc94/src/vs/platform/chat/common/chatSettings.ts
   */
  showExternalSessions: {
    type: 'string',
    title: 'Show External Agent Sessions',
    description: 'Controls whether sessions created outside the Agent Host are included in the session catalog.',
    enum: ['none', 'recent', 'last24Hours', 'last7Days', 'last30Days'],
    enumDescriptions: [
      'Do not show external sessions.',
      'Show up to the 2 most recent external sessions updated in the last 7 days. At startup, external sessions older than the second-most-recently updated local session are hidden.',
      'Show external sessions updated in the last 24 hours.',
      'Show external sessions updated in the last 7 days.',
      'Show external sessions updated in the last 30 days.',
    ],
    default: 'none',
  },
  // `platformRootSchema`, `agentHostSchema.ts:981`.
  autoArchiveMergedSessionsAfterDays: {
    type: 'number',
    title: 'Auto-Archive Merged Sessions',
    description: 'Number of inactive days after which a session with a merged pull request is automatically archived. Zero disables automatic archival.',
    default: 0,
  },
  // `platformRootSchema`, `agentHostSchema.ts:987`.
  autoDeleteArchivedMergedSessionsAfterDays: {
    type: 'number',
    title: 'Auto-Delete Archived Merged Sessions',
    description: 'Number of days after automatic archival before a session with a merged pull request is permanently deleted. Zero disables permanent deletion.',
    default: 0,
  },
  /*
   * `platformRootSchema`, `agentHostSchema.ts:1011`.
   *
   * The default is `DEFAULT_EDIT_AUTO_APPROVE_PATTERNS`, resolved to the
   * object itself in the order that file builds it: the nine patterns it
   * writes, then the eleven of `ALWAYS_CHECKED_EDIT_PATTERNS` spread after
   * them, so the `.npmrc` pattern is the last key.
   *
   * https://github.com/microsoft/vscode/blob/7516b04bc94/src/vs/platform/chat/common/chatSettings.ts
   */
  editAutoApprovePatterns: {
    type: 'object',
    title: 'Edit Auto Approve Patterns',
    description: 'Effective edit auto-approve patterns forwarded by the connected client for agent-host write permission checks.',
    default: {
      '**/*': true,
      '**/.git/**': false,
      '**/{package.json,server.xml,build.rs,web.config,.gitattributes,.env,Cargo.toml}': false,
      '**/{.npmrc,.yarnrc,.yarnrc.yml,.pnpmfile.js,.pnpmfile.cjs,.pnpmfile.mjs,pnpm-workspace.yaml}': false,
      '**/*.{code-workspace,csproj,fsproj,vbproj,vcxproj,proj,targets,props,gradle,gradle.kts}': false,
      '**/gradle.properties': false,
      '**/ruby_lsp/*/addon': false,
      '**/*.lock': false,
      '**/*-lock.{yaml,json}': false,
      '**/.mcp.json': false,
      '**/.npmrc': false,
      '**/.vscode/*.json': false,
      '**/.github/agents/**': false,
      '**/.github/hooks/**': false,
      '**/.claude/agents/**': false,
      '**/.claude/settings.json': false,
      '**/.claude/settings.local.json': false,
      '**/.codex/agents/**': false,
      '**/.codex/config.toml': false,
      '**/.codex/hooks.json': false,
    },
  },
  /*
   * VS Code no longer declares this key: at 1.148 (`661626d0e72f`) no window
   * pushes `terminalAutoApproveRules` to any host. ahpd keeps it declared and
   * read because host/100, ahpw's form and the person rules read it, and a
   * window older than 1.148 still pushes it.
   */
  terminalAutoApproveRules: {
    type: 'object',
    title: 'Terminal Auto Approve Rules',
    description: 'Terminal auto-approve rules forwarded by the connected client for agent-host shell permission checks.',
    default: {},
  },
  /*
   * The seven below are `agentMergeRootConfigSchema`, `agentMerge.ts:160-197`,
   * a schema of its own that `platformRootSchema` does not spread. The keys
   * keep their `agentMerge.` prefix, as upstream's other flat namespaces do,
   * and none of them carries a description.
   *
   * Read by `host/agentmerge.ts` each time a folder's pull request is looked
   * at, so a key a client moves takes effect at the next read. The three
   * action keys and the merge choice may be overridden for one folder by
   * `setAgentMergeEnabled`; `agentMerge.enabled` is the client's own switch
   * and gates nothing here, because the tool that turns Agent Merge on for a
   * folder is what starts it.
   */
  // `agentMergeRootConfigSchema.Enabled`, `agentMerge.ts:160`.
  'agentMerge.enabled': {
    type: 'boolean',
    title: 'Agent Merge',
    default: false,
  },
  // `agentMergeRootConfigSchema.AddressReviews`, `agentMerge.ts:165`.
  'agentMerge.addressReviews': {
    type: 'boolean',
    title: 'Address Reviews',
    default: true,
  },
  // `agentMergeRootConfigSchema.FixCI`, `agentMerge.ts:170`.
  'agentMerge.fixCI': {
    type: 'boolean',
    title: 'Fix CI Failures',
    default: true,
  },
  // `agentMergeRootConfigSchema.ResolveConflicts`, `agentMerge.ts:175`.
  'agentMerge.resolveConflicts': {
    type: 'boolean',
    title: 'Resolve Conflicts',
    default: true,
  },
  // `agentMergeRootConfigSchema.MergePullRequest`, `agentMerge.ts:180`.
  'agentMerge.mergePullRequest': {
    type: 'string',
    title: 'Merge Pull Request',
    enum: ['always', 'ifUnchanged', 'never'],
    default: 'never',
  },
  // `agentMergeRootConfigSchema.MergeMethod`, `agentMerge.ts:186`.
  'agentMerge.mergeMethod': {
    type: 'string',
    title: 'Merge Method',
    enum: ['auto', 'squash', 'merge', 'rebase'],
    default: 'auto',
  },
  // `agentMergeRootConfigSchema.ReplyAttribution`, `agentMerge.ts:192`.
  'agentMerge.replyAttribution': {
    type: 'boolean',
    title: 'Reply Attribution',
    default: true,
  },
  /*
   * `automationRootConfigSchema`, `automationConfig.ts:15` and `#L21`, also a
   * schema of its own. Its timeout default is
   * `DEFAULT_AGENT_HOST_AUTOMATION_RUN_TIMEOUT_MINUTES`, which is 30.
   */
  // `automationRootConfigSchema.AUTOMATIONS_ENABLED`, `automationConfig.ts:15`.
  automationsEnabled: {
    type: 'boolean',
    title: 'Automations',
    description: 'Whether this Agent Host may run automations.',
    default: false,
  },
  // `automationRootConfigSchema.AUTOMATION_RUN_TIMEOUT_MINUTES`, `automationConfig.ts:21`.
  automationRunTimeoutMinutes: {
    type: 'number',
    title: 'Automation Run Timeout',
    description: 'Maximum duration of an automation run, in minutes.',
    default: 30,
  },
  /*
   * `chatMoveRootConfigSchema`, a schema of its own, read at VS Code
   * `6b68d3fe7dd`: a window mirrors its move setting into it.
   * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/common/agentHostChatMove.ts#L21-L27
   */
  'chatMoves.enabled': {
    type: 'boolean',
    title: 'Move Chats',
    default: false,
  },
  /*
   * `chatProvidersRootConfigSchema`, a schema of its own, whose key a window
   * mirrors its setting into. VS Code's default is off; this host's is on, so
   * a window that pushes its own value still turns it off.
   * https://github.com/microsoft/vscode/blob/7e993177c9d9/src/vs/platform/agentHost/common/agentHostChatProviders.ts#L9-L23
   */
  [MULTIPLE_CHAT_PROVIDERS]: {
    type: 'boolean',
    title: 'Multiple Chat Providers',
    description: 'Whether one session may hold chats on different agents.',
    default: true,
  },
};

/** Whether one session may hold chats on different agents: on until the root config turns it off. */
export const multipleChatProvidersOn = (rootConfig: Record<string, unknown>): boolean =>
  rootConfig[MULTIPLE_CHAT_PROVIDERS] !== false;

/**
 * The root config keys a start leaves to each window's next push, VS Code's
 * `clientOwnedApprovalRootConfigKeys`: a window pushes them at every connect,
 * and each gates a question or a policy. VS Code's reason: "Their persisted
 * value is a snapshot of one client's settings, so reviving it would re-grant
 * approvals that a user, workspace, or policy tightened while the host was
 * stopped."
 * https://github.com/microsoft/vscode/blob/ddbdd50a9ed1/src/vs/platform/agentHost/common/agentHostSchema.ts#L1255-L1263
 */
export const clientOwnedApprovalRootConfigKeys: ReadonlySet<string> = new Set([
  'globalAutoApproveEnabled',
  'autoApprovePolicyRestricted',
  'terminalAutoApproveEnabled',
  'editAutoApprovePatterns',
  'autoReplyEnabled',
  'workspaceTrust',
  'assistedApprovalInstructions',
]);

/** Whether the root key `artifactIntegrations` is on: the one question every reader of it asks. */
export function artifactIntegrationsOn(rootConfig: { artifactIntegrations?: unknown } | undefined): boolean {
  return rootConfig?.artifactIntegrations === true;
}
