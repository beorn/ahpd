/**
 * Every shape this daemon speaks.
 *
 * Nothing under `types/` imports a runtime value, so the contract can be read
 * without loading the server, a socket or the agent SDK.
 */

export type { Bag } from './common.js';
/*
 * The protocol's own shapes, as this host builds them.
 *
 * On the public surface because the port names them: `Agent.transcript`
 * answers with `WireTurn<Turn>[]`, and a backend written against this library
 * cannot implement that without being able to say it.
 */
export type { OnWire, WireTurn } from './wire.js';
export type { Request, Wire, Peer, Handler } from './rpc.js';
export type { Summary } from './catalog.js';
export type { Emit, SessionOptions, Session, Chosen, ConfigTaken, MessageFrom, MessageAttachment, SteeringMessage, SubagentChat, SubagentRequest, HarnessPlanEntry, HarnessPlanChange, PlanUpdate, TurnOptions } from './session.js';
export type { HostOptions, StandingCheck, Connection, ConnectedClient, ClientChange, ClientRegistry, Credential, Host, Diagnostics, HostTool, ToolSession, SessionlessToolCall, ToolCall, ArtifactStatusAccessor, ToolCaller, AskedQuestion, AskedOption, AskedAnswers, RootConfigPort, RootConfigAnswer, RootConfigStore, ResourceAnnotationsStore, JoinedNode, NodeChange, NodeRegistry, WorkspaceFiles, WorkspaceFilesResult, OwnedTerminal, OwnedTerminalOptions, ProgressFrame } from './host.js';
export type { AnnouncedPlugin, CapturedPlugin, ClientPlugins, HeldCopies, SyncedPlugin, TemplatePlugin } from './clientplugins.js';
export type { Alert, GrantEntry, InstallAnswer, OwnerGrants, ChannelHandle, ChatRequest, ChannelSubscriber, ChatPreamble, OpenedChat, Loaded, LoaderContext, Plugin, PluginChannel, PluginConnects, PluginContext, PluginContracts, PluginHost, PluginLink, PluginManifest, PluginMethod, PluginPeer, PluginSpec, PluginStarts, ProviderConfiguration, Contribution, PortContribution, PortKey, PortOf, PublishOptions, Route, ServedChannel, ServedMethod, SessionRequest, TriggerTypeDefinition } from './plugin.js';
export type {
  AuthenticatedEvent, AutomationFireEvent, ChildFinishedEvent, ClientConnectEvent, ClientDisconnectEvent, EventHandler, EventListener,
  EventName, HostEvent, HostEventOf, HostHandlers, InputNeededRemovedEvent, InputNeededSetEvent, ListeningEvent,
  LogEvent, MessageEvent, ResourceWriteEvent, SessionEndEvent, SessionOpenedEvent, SessionStartEvent,
  StoppingEvent, TerminalOpenEvent, UsersChangedEvent,
  ToolCallEvent, TurnEndEvent, TurnEndReason, TurnStartEvent, PlanUpdateEvent, ConversationMessageEvent, ParticipantsChangedEvent,
} from './events.js';
export type { ConversationCalls } from './conversations.js';
export type { Page } from './paging.js';
export type {
  Admission, Connected, Door, DoorOptions, NodeDoor, OnConnect, Opened, Raw, Runtime, Listener, Silent, ListenOptions, NodeRequestListener, RequestHandler, RequestsListener, RequestsOptions, StdioOptions, Tap,
} from './listen.js';
export type { Account, Offered } from './probe.js';
export type { Agent, AgentInstall, AgentInstaller, AgentLogin, AgentLoginShape, AgentSignIn, AgentSignInState, AgentSignOut, AgentSignOutRead, AgentVerificationShape, AgentVerifier, AgentVerifyRead, ImportedConversation, Listed, Start, BoundTool, ToolCallFacts, ToolDisplay, Endpoint, ToolEffects, RestoredSubagent, SessionAt, SessionMachine, SessionPlace, RunAsked, RunsIn, McpServer, StdioMcpServer, HttpMcpServer, ConfiguredMcpServer, ConfiguredStdioMcpServer, ConfiguredHttpMcpServer, ToolResultResource, PendingConfirmation, SchemaPolicy } from './agent.js';
export type { ManagedSettingsPermissions, PermissionKind } from './permissions.js';
export type {
  SandboxConfigValue, SandboxEnabledValue, SandboxFileSystemSetting, SandboxMaskedCredentials, SandboxProfile, SandboxUserConfiguredPaths,
  SessionSandboxEnabled, SessionSandboxPolicy, SessionSandboxState,
} from './sandbox.js';
export type { DirectoryNeed, FileNeed, EnvNeed, CopyNeed, PartNeed, StateNeed, Seed, ResolvedSeed, StateMode, MachineNeed, NeedKind, ResolvedNeed } from './machine.js';
export type { Entry, Metadata, Read, ResourceChange, ResourceProvider, ResourceStore, SchemeDescription, Watcher, WatchOptions, Write } from './resources.js';
export type { BroughtBack, ComputerPort, HandedAgent, HandedRecord, MachineFileRead, MachineKeeper, MachinePlace, MachinePlaceAsked, MachineSource, NestedEnded, NestedGateway, NestedSpawn, NestedStart, SandboxedSpawn, Spawn, SpawnOptions } from './computers.js';
export type { ContainerConnect, ContainerConnectResult, ContainerConnectStage, ContainerEngineAsk, ContainerEngines, ContainerEnvironmentConnect, ContainerFolderContainer, ContainerPort, ContainerSink, ContainerUserState, ContainerUserStateStage } from './containers.js';
export type { SessionConfigAnswerer, SessionConfigAsk } from './completions.js';
export type { Claim, CommandTerminal, Terminal, TerminalOptions, SpawnPty, TerminalStore, OpenTerminal, OpenedTerminal, StartTerminals, OutputTerminal, OutputTerminals, TerminalOutputs, ShellIntegration, ShellIntegrationAnswer, Screen, ScreenOptions, SpawnScreen } from './terminals.js';
export type { GoingOn, HeldShell, ManagedShell, ShellClaim, ShellCommandResult, ShellCommandStatus, Shells, ShellType } from './shells.js';
export type { BackgroundTask, BackgroundTaskKind, BackgroundTasks, CallMovable, ChatBackgroundTasks, MovableCalls, MoveToBackground } from './background.js';
export type { GitDir, Worktree, Worktrees } from './worktrees.js';
export type {
  NewPullRequest, PullRequest, PullRequestAuthor, PullRequestCheck, PullRequestChecks, PullRequestComment, PullRequestCore, PullRequestDetail,
  PullRequestFeedbackComment, PullRequestJob, PullRequestJobLog, PullRequestJobStep, PullRequestMergeability, PullRequestMergeQueueEntry,
  PullRequestMergeQueueRemoval, PullRequestReview,
  PullRequestReviewThread, PullRequests,
} from './github.js';
export type {
  Automation, AutomationDeletion, AutomationDeletionReceipt, AutomationEntry, AutomationRun, AutomationStore, RunEnding, StartSession,
} from './automations.js';
export type { Grant, IssuerVerify, Me, MintedToken, Named, Principal, Role, TokenRecord, UserFile, UserRecord, Users, Verb } from './users.js';
export type { ComputerTime, Cost, ModelCall, ModelUse, Owner, Usage, UsageBase, UsageEntry, UsageGroup, UsageKey, UsageTotal } from './usage.js';
export type {
  LimitPool, Measure, Period, Policies, Policy, PolicyEffect, PolicyKind, PolicyLimit, PolicyMatch, PolicyScope,
  PolicyValueType,
} from './policies.js';
export type { SecretRef, SecretWork, Vault } from './vault.js';
export type { CollectionOptions, RecordChange, RecordCollection, RecordStore, StoredRecord } from './records.js';
export type { Engine, AgentOwner, AgentRecord, AgentState, AgentTemplate, AgentView, ServedEngine } from './agents.js';
export type {
  ActionCall, Adapter, CallOutcome, Capability, CapabilityType, CheckResult, Connector, ConnectorOwner, ModelDialect,
  ModelPricing, ModelProvider, ProviderConnector, ProviderModel, ServedAdapter,
} from './connectors.js';
export type { ChannelOperation, KindOperation, Operation, OperationScope, OperationStatus } from './kinds.js';
export type {
  ListDeclaration, ListDisplay, ListFilter, ListFilterType, ListInstance, ListKind, ListKindHandle, ListOpen, ListOperation, ListOperationHandle, ListPlacement, ListProcess, ListProcesses, ListQuery, ListRelation, ListRow, ListRows,
  ProcessLifecycle, ProcessReport, ProcessWork,
  ServedList, ServedListDeclaration, ServedListKind, ServedListOperation,
} from './lists.js';
export type {
  ReportTunnel, ServedTunnelKind, Tunnel, TunnelKind, TunnelPurpose, TunnelReport, TunnelStatus, TunnelSystemContext,
} from './tunnels.js';
export type {
  ArtifactActor, ArtifactAuthority, ArtifactAutomationConfiguration, ArtifactAutomationDisablement, ArtifactAutomationOption, ArtifactAvailability,
  ArtifactIntegrationState, ArtifactIntegrationStorage, ArtifactJsonValue, ArtifactOrigin, ArtifactPromptReceipt, ArtifactRecord, ArtifactRun,
  ArtifactRunState, ArtifactStoredBinding,
  ArtifactActionAvailability, ArtifactActionDescriptor, ArtifactActionView, ArtifactAuthenticationRequest, ArtifactContributionSnapshot,
  ArtifactContributionView, ArtifactDetails, ArtifactDetailsItem, ArtifactDetailsLink, ArtifactDetailsList, ArtifactGroupPresentation,
  ArtifactIcon, ArtifactIntegrationDescriptor, ArtifactIntegrationRequest, ArtifactIntegrationResponse, ArtifactIntegrationUpdate, ArtifactItemActionDescriptor,
  ArtifactMainPresentation, ArtifactPartPresentation, ArtifactSectionPresentation, ArtifactSnapshot,
} from './artifactintegrations.js';
