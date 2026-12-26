/**
 * The host: the protocol, and the parts to build your own out of.
 *
 * There is no backend in here, and that is the point of it being its own
 * package. `rpc` is JSON-RPC and holds no socket, `listen` is the only file
 * that knows which runtime it is on, and `createHost` is the protocol and
 * imports nothing that runs an agent. A harness is an `Agent` handed to
 * `createHost` from outside - `@ahpd/agent-claude` is one, `examples/` has one
 * written from nothing - and adding another is not a fork of this.
 *
 * Anything that touches the machine is the same shape again: `fileResources`
 * reads files, `shellTerminals` spawns shells and `gitBranches` spawns `git`,
 * and all three are passed to `createHost` rather than reached for by it. So
 * the protocol imports no runtime, and a host without one of them refuses the
 * commands it cannot answer instead of pretending to.
 *
 * Every shape lives in `types/` and nothing there imports a runtime value, so
 * the contract can be read without loading any of this.
 *
 * A plugin contributes this same option object rather than a second kind of
 * thing: `foldHostOptions` composes several plugins' contributions into one
 * `HostOptions`, and `PluginHost` in `types/plugin.ts` is those options named
 * back.
 */

export { createHost, HOST_CLOSE_WAIT_MS, ROOT, refusalReason } from './host.js';
export { memberOf, ownsSession } from './host/gate.js';
// The one reading of a path for trust, so a writer and the host agree on it.
export { overlaps, settled } from './host/trust.js';
export { subagentChatUri } from './host/channels.js';
export { eachPreset, foldHostOptions, grantsRequiredBy, pluginHost, raise, routeOf, routePrefix, AGENT_CLASH, ROUTE_ROOT } from './plugins/plugins.js';
export { frozenCopy, deepFreeze } from './utils/frozen.js';
export { readJson, readJsonObject, writeJsonAtomic } from './utils/jsonfile.js';
export { ArtifactStorageCommitError } from './host/artifactledger.js';
export type { JsonRead, JsonObjectRead, JsonWriteOptions } from './utils/jsonfile.js';
export type { EachPresetOptions, FoldedOptions, HostRecording, ServedRoute } from './plugins/plugins.js';
export { sdkVersion } from './version.js';
export { HOST_CATALOGS, localesOf, translated } from './i18n.js';
export type { Catalog, Catalogs } from './i18n.js';
export { formIn } from './host/formlocale.js';
export { installLine, knownAgents, notInstalled } from './machines/agents.js';
export type { AgentVariable, KnownAgent } from './machines/agents.js';
export { bearerChallenge, doorOf, listen, overStdio, plainAnswer, runtime, serveRequests, tokenAcceptedBy } from './listen.js';
export {
  createPeer, receive, RpcError, RpcTimeout, RpcClosed, ANSWER_TIMEOUT,
  PARSE_ERROR, INVALID_REQUEST, METHOD_NOT_FOUND, INTERNAL_ERROR,
} from './rpc.js';
export { gitBranches } from './repo/git.js';
export { gitArgv, gitEnvironment } from './repo/hardened.js';
export { LOG_LEVELS, LOG_SEVERITY, levelIn, loggerOf } from './log.js';
export type { LogLevel, Logger, LogWrite } from './log.js';
export { gitChanges } from './sessions/changes.js';
export { fileResources } from './resources/resources.js';
export { ripgrepFiles } from './resources/workspacefiles.js';
export { localPath, uriOf } from './resources/fileuri.js';
export { clientPluginsIn } from './plugins/clientplugins.js';
export { ACTS_FOR_META } from './sessions/actsfor.js';
export { MEMBERS_KEY, membersIn } from './sessions/members.js';
export { partsOf as pluginPartsOf } from './plugins/pluginparts.js';
export { highteaTools, managedTurnOf, mcpServerCustomization, offeredServers, protectedResource } from './tools/mcpserver.js';
export type { ManagedTurn } from './tools/mcpserver.js';
export { GITHUB_MCP_SERVER_NAME } from './host/githubmcp.js';
export { MCP_SERVER_LOGS_META_KEY, mcpServerLogsTemplate, parseMcpServerLogsChannel, withMcpServerLogs } from './host/mcplogs.js';
export type { McpServerLogChannel } from './host/mcplogs.js';
export { shellTerminals } from './machines/terminals.js';
export { isShellName, shellEnvOf } from './machines/shellenv.js';
export type { ShellEnv } from './machines/shellenv.js';
export { DEFAULT_CHILD_ENV, childEnvPassProblems, childEnvironment, heldBackLog, machineBase } from './machines/childenv.js';
export type { ChildEnvironment } from './machines/childenv.js';
export { isManagedDomainBoundaryRule } from './vscode/managedrules.js';
export { normalizeDomainPattern } from './vscode/domainmatcher.js';
export {
  getReasoningEffortDescription, getReasoningEffortLabel, isReasoningEffortLevel, ReasoningEffortConfigKey, reasoningEffortLevels,
  resolveDefaultReasoningEffort,
} from './vscode/reasoningeffort.js';
export type { ReasoningEffortLevel } from './vscode/reasoningeffort.js';
export { readSkillArgumentHint, withSkillArgumentHintMeta } from './vscode/skillcustomizationmeta.js';
export { agentMetaOf } from './vscode/agentcustomizationmeta.js';
export type { AgentPermissionDecisionSource } from './vscode/agentpermissionresponsemeta.js';
export { managedRuleOf } from './host/permissions.js';
export { hostTools } from './tools/index.js';
export { answerTools, challengeFrom, MCP_PROTOCOL, MCP_PROTOCOL_HEADER, MCP_SESSION_HEADER, toolServers, TOOLS_PREFIX } from './tools/server.js';
export type {
  MayRunTool, McpTraffic, McpTrafficLine, ProxyEndpoint, ProxyUpstream, RunClientTool, ToolsChanged, ToolsEndpoint, ToolsInfo, ToolsServing, ToolsServerOptions, ToolsServers, UpstreamRefusal,
} from './tools/server.js';
export { createMcpHttpClient } from './tools/client.js';
export type { McpCallResult, McpContentBlock, McpHttpClient, McpHttpClientOptions, McpTool } from './tools/client.js';
export { createClientCalls, DEFAULT_CLIENT_TOOL_TIMEOUT_MS } from './tools/clientcalls.js';
export type { ClientCall, ClientCallAnswer, ClientCalls, ClientCallsOptions } from './tools/clientcalls.js';
export { toMcpContent } from './tools/mcpcontent.js';
export { prepareSandboxShell, sandboxedCommandEnv, SANDBOX_COMMAND_ENV, SANDBOX_CWD_ENV, SANDBOX_NOT_READY } from './machines/sandboxshell.js';
export type { SandboxShell } from './machines/sandboxshell.js';
export { machineAsked, refuseComputer, computersFor, computerId, computerSource, machineRefusal, openComputer, ownMachine, placeOf, readOwnFile, writeOwnFile } from './machines/computers.js';
export { isUUID } from './vscode/chatid.js';
export {
  getSandboxProfileAssignment, normalizeSandboxFileSystemPath, readChatSandboxState, readSessionSandboxPolicy, readSessionSandboxState,
  resolveSandboxEnabled, rootSandboxConfig, sandboxResolution, sessionSandboxConfig, sessionSandboxOverrides, withChatSandboxState,
  withSessionSandboxPolicy, withSessionSandboxState,
} from './sandbox.js';
export type { SandboxOverrides } from './sandbox.js';
export { SANDBOX_ENABLED_KEY, SANDBOX_ENABLED_PROPERTY, SANDBOX_PROFILE_KEY, SANDBOX_ROOT_KEY } from './types/sandbox.js';
export { KEEP_AWAKE_KEY, KEEP_AWAKE_RELEASE_DELAY, keepAwakeModeOf } from './host/keepawake.js';
export { createWorktreeRemovalQueue, memoryWorktreeRemovals } from './host/worktreeremovals.js';
export type { RemovalOutcome, RemovalTimings, WorktreeCleanupStatus, WorktreeRemoval, WorktreeRemovalStore } from './host/worktreeremovals.js';
export type { AcquireKeepAwake, KeepAwakeHold, KeepAwakeMode } from './host/keepawake.js';
export { nestedAgent } from './sessions/nested.js';
export { sessionTokens } from './session-tokens.js';
export type { SessionTokenHolder, SessionTokens } from './session-tokens.js';
export type { NestedAsked, NestedGatewayOptions, NestedHost, NestedOptions, NestedStarted } from './sessions/nested.js';
export { resolveNeeds, expandHome, partTarget, PART_ROOT, machinePathOf, hostPathOf } from './machines/machine.js';
export type { NeedSources } from './machines/machine.js';
export { openLink, sessionTools, wakeupTool } from './tools/session.js';
export { fillWords } from './automations/wakemessage.js';
export { artifactTools, ARTIFACTS_META } from './tools/artifacts.js';
export { gitWorktrees, worktreesOf, worktreeFor } from './repo/worktrees.js';
export { githubPullRequests } from './repo/github.js';
export { partsOf, SENT_BYTES_KEY, sentBytesOf, SNAPSHOT_TAG } from './resources/attachments.js';
export type { Part, PartOptions, PartSource, SentBytes } from './resources/attachments.js';
export { checkReferences, memoryAutomations, pluginTriggerTypes, RUN_HISTORY_LIMIT } from './automations/automations.js';
export { COMPLETIONS_COMMAND, COMPLETIONS_MARK, CONNECTOR_MARK, completionsCommand, connectorRefusal, markedAdapter, sameOwnerOrHost, withConnectorChoices } from './connectors/fields.js';
export type { CompletionsOptions, ConnectorRefusal } from './connectors/fields.js';
export type { AutomationsOptions } from './automations/automations.js';
export type { CallOutcome, CheckResult, CodeSignIn, ConnectorAccount, ConnectorModel, ConnectorModels, ConnectorOwner, ConnectorRef, DeviceSignIn, DeviceSignInPoll, DeviceSignInStart, ModelDialect, ModelPricing, ModelProvider, ProviderConnector, ProviderModel, QuotaSnapshot, QuotaSnapshots, SignIn } from './types/connectors.js';
export { MODEL_DIALECTS } from './types/connectors.js';
export { AGENT_RECORD_VARIABLE, GATEWAY_SOCKET, GATEWAY_URL_VARIABLES, GATEWAY_VARIABLES } from './types/computers.js';
export { disableConditionsOf } from './automations/automations.js';
export { oneTimeProblem, oneTimeRunAt, oneTimeRunOf, oneTimeTriggerOf } from './automations/onetime.js';
export { ONE_TIME_TRIGGER, TARGET_KINDS } from './types/automations-next.js';
export { continues, targetOf, targetProblem } from './automations/targets.js';
export type { AutomationChatTarget, AutomationTarget, AutomationTargetsCapabilities } from './types/automations-next.js';
export type { AutomationOneTimeTrigger } from './types/automations-next.js';
export { enablementKeyOf, memoryEnablement } from './plugins/enablement.js';
export type { EnablementStore, HeldDecisions, HeldEnablementStore } from './plugins/enablement.js';
export { nextOccurrence, parseCron } from './automations/cron.js';
export type { Cron } from './automations/cron.js';
export { fileSessions, memorySessions, migrateSessions } from './sessions/sessions.js';
export { memoryConversations } from './conversations/memory.js';
export { conversationAgent, CONVERSATION_PROVIDER } from './conversations/agent.js';
export { accessMembersOf, checkParticipants, peopleOf, PARTICIPANT_META, PARTICIPANTS_KEY, REPLY_TO_META } from './conversations/participants.js';
export { SPEAKING } from './types/conversations.js';
export type {
  Conversation, ConversationBridge, ConversationBridgeMessage, ConversationBridgeResult,
  ConversationHead, ConversationPostOptions, ConversationStore, Participant, Speaks,
} from './types/conversations.js';
export type { FileSessionOptions } from './sessions/sessions.js';
export { fileUsage, meteredUsage, usageMethods, usageProvider } from './usage/usage.js';
export type { FileUsageOptions, UsageAnswers, UsageNamedGroup, UsagePeriods, UsagePool, UsageProvider, UsageProviderOptions } from './usage/usage.js';
export { accessLine, actorOfConnection } from './host/accesslines.js';
export { createMinuteMeter } from './usage/minute.js';
export type { MinuteMeter } from './usage/minute.js';
export { checkKeyLimits, checkPolicy, filePolicies, memoryPolicies } from './access/policies.js';
export type { FilePoliciesOptions } from './access/policies.js';
export { checkMeta, META_LIMIT, parseMeta } from './access/meta.js';
export { bag, currentOwner, isRecord, ownerFilter, ownerOf, ownerOfPrincipal, reason, str, strings } from './utils/values.js';
export { absentResource, asFile, bodyText, isRecordPath, isRecordSlug, memoryRecords, putRecord, RECORD_PATH, RECORD_SLUG, removeRecord, splitResource } from './resources/records.js';
export { secretRef, fromEnvRef, looksLikeCredentialHeader, looksLikeCredentialName, scopeOf, readSecret, readSecrets } from './access/vault.js';
export type { SecretScope } from './access/vault.js';
export { decide, keyRowOf } from './access/decide.js';
export type { Asked, Decision } from './access/decide.js';
export { chargeFor, countCall, COUNTED, keysOf, limitsOf } from './usage/charge.js';
export type { Charge, ChargeOptions, ChargeRefusal, LimitFigure, LimitMember, PayOrder } from './usage/charge.js';
export { fileUsers, grantProblem, holds, reachOfCaller, resourceReach, signInRecord } from './access/users.js';
export type { FileUserOptions } from './access/users.js';
export { parseResourceSelector, resolveSelector, resolveTarget, selectorCovers, selectorText } from './access/resourcerules.js';
export type { ResourceSelector, ResourceSelectorRead } from './access/resourcerules.js';
export { formatAccessLine, parseAccessLine, spellValue } from './access/auditline.js';
export type { AccessDecision, AccessLineRead, AccessRecord } from './access/auditline.js';
export { MAX_HAB_ACT_DEPTH, MEMBER_ASK_META_KEY, MEMBER_ASK_PLUGIN, absent, actorFields, actorOf, askerOf, claimedBy, formatTurnLine, habFields, habInstanceOf, kindOf, proofText, provenBy, weakest } from './access/actor.js';
export type { ActorKind, ActorRecord, AskerClaim, HabActClaim, HabInstance, ProvenBy, Provenance } from './access/actor.js';
export { fileNodes, JOIN_PATH, liveNodes, nodesFileOf } from './nodes.js';
export type { FileNodeOptions, LiveNodes, LiveOptions, NodeFile, NodeRecord, Nodes } from './nodes.js';
export { tokenMethods } from './access/tokens.js';
export { meMethods } from './access/me.js';
export { peopleChannels, peopleProviders } from './access/people.js';
export type { PeopleChannels, PeopleProvider } from './access/people.js';
export { policyChannels, policyProviders } from './access/policy.js';
export type { PolicyChannels, PolicyLimits, PolicyProvider } from './access/policy.js';
export { recordsChannel, recordsDomain, recordsMethods, servedRecords } from './resources/recordschannel.js';
export { summaryChannel, SUMMARY_DELAY_MS } from './summary/channel.js';
export type { AlertGroup, AlertRow, AreaSummary, Summary, SummaryArea, SummaryChannel, SummaryOptions } from './summary/channel.js';
export type { RecordEntry, RecordsChannel, RecordsChannelOptions, RecordsDomain, RecordsListing, RecordsSource, ServedRecords } from './resources/recordschannel.js';
export { agentsChannel, INSTALL_LIMIT_MS, INSTALL_OUTPUT_CHARS, LOGIN_LIMIT_MS } from './agents/channel.js';
export type { AgentsChannel, AgentsChannelOptions } from './agents/channel.js';
export { linkAt } from './agents/links.js';
export { removeAnsiEscapeCodes } from './host/shellcommand.js';
export { hostAgent, mayUseAgent, mayUseAgentFor, ownershipOf } from './agents/usable.js';
export type { Acting, Ownership } from './agents/usable.js';
export { connectorsChannel } from './connectors/channel.js';
export type { ConnectorsChannel, ConnectorsChannelOptions, ConnectorState } from './connectors/channel.js';
export { tunnelsChannel } from './tunnels/channel.js';
export type { TunnelsChannel, TunnelsChannelOptions } from './tunnels/channel.js';
export { clientsChannel, countFrame } from './clients/channel.js';
export type { ClientCounts, ClientsChannel, ClientsChannelOptions } from './clients/channel.js';
export { invokeOperation, kindOffers, kindOperations, OPERATION_COMMAND, OPERATION_GRANT, pluginOperationChannels } from './kinds/operations.js';
export type { InvokeOperationOptions, KindOperationsOptions, KindShape, OperationCaller, OperationChannel } from './kinds/operations.js';
export { listChannel, servedList } from './lists/channel.js';
export { LIST_REFUSAL, listRefusal, refusalOf } from './lists/refusal.js';
export type { ListRefusalDetail } from './lists/refusal.js';
export { PROCESS_STOP, PROCESSES, PROCESSES_SCHEME, processesChannel, processUri, servedProcesses } from './lists/processes.js';
export type { ProcessesServing, ServedProcess } from './lists/processes.js';
export type { ListServing, ServedRow } from './lists/channel.js';
export { BINDINGS_KEY, BINDINGS_SCHEME, bindingTarget, bindingsOf, checkBindings } from './connectors/bindings.js';
export type { Binding } from './connectors/bindings.js';
export { actionTools, actionToolName } from './connectors/actions.js';
export type { ActionHost } from './connectors/actions.js';
export { adaptersChannel } from './connectors/adapters.js';
export { probe, PROBE_TIMEOUT_MS } from './connectors/probe.js';
export type { AdaptersChannel, AdaptersChannelOptions } from './connectors/adapters.js';
export { enginesChannel } from './agents/engines.js';
export type { EnginesChannel, EnginesChannelOptions } from './agents/engines.js';
export { checkIcons, checkTunnelKind } from './plugins/validate.js';
export { viewDataAt, withViewData } from './plugins/views.js';
export type { CheckedSchema } from './plugins/validate.js';
export { schemaGaps, gapLine } from './plugins/schemagaps.js';
export { alertList } from './plugins/alerts.js';
export type { AlertList } from './plugins/alerts.js';
export { isSecret, secretPaths, RecordGaps } from './channels/owners.js';
export type { RecordGap } from './channels/owners.js';
export type { SchemaGap } from './plugins/schemagaps.js';
export type { Icon } from '@microsoft/agent-host-protocol';
export { covers, mayRead, membership, namesOf, poolsFor, scopeFor } from './usage/scopes.js';
export type { Membership, Scope, ScopeAnswer } from './usage/scopes.js';
export { githubIssuer, isIssuerUrl, issuerFrom, issuerKind, oidcIssuer } from './access/issuers.js';
export type { Fetcher, GitHubIssuerOptions, IssuerKind, OidcIssuerOptions } from './access/issuers.js';
export type { Issuer, IssuerAnswer } from './types/users.js';
export type { AutomationOrigin, CreatedBy, NestedRecord, RemoteOrigin, SessionCreation, SessionStore, StoredChat, StoredWorktree } from './types/sessions.js';
export { uriFor, idFor, idOf, Status, statusOf, activityOf, titleFrom, holdsTheQueue, endedParts, mergeLogicalTurnUsage } from './sessions/catalog.js';
export { ensureWorkspacelessScratchDir } from './sessions/scratch.js';
export type { Activity, StatusBits } from './sessions/catalog.js';
export { tail, older, PAGE } from './sessions/paging.js';
export { onPath } from './utils/onpath.js';
export type { OnPathLookup } from './utils/onpath.js';
export { launch } from './utils/npm.js';
export type { Launch } from './utils/npm.js';
export { toolCallDurationMs, withToolCallDuration } from './utils/timing.js';
export { joinTags, MAX_TAG_LENGTH, MAX_TAGS, tagsOf, tagsProblem } from './utils/tags.js';
export { appendEscapedMarkdownInlineCode, truncate } from './utils/markdown.js';
export { steerOf, steerPart } from './sessions/steer.js';
export { CommandAutoApprover, DEFAULT_TERMINAL_AUTO_APPROVE_RULES, splitCommand } from './access/commandautoapprover.js';
export type {
  CommandApprovalOptions, CommandApprovalResult, CommandShell, CommandSplit, CommandSplitter,
  TerminalAutoApprovePatterns, TerminalAutoApproveRuleValue, TerminalAutoApproveRules,
} from './access/commandautoapprover.js';

export type * from './types/index.js';
export { DEV_CONTAINER_ENVIRONMENT_IMAGES, DEV_CONTAINER_ENVIRONMENT_ID, isDevContainerEnvironmentId } from './types/containers.js';
export type { PluginView, ViewComponent, ViewHandle, ViewSurface } from './types/plugin.js';
