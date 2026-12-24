/** An agent backend, and everything the host asks one for. */

import type { ActionOrigin, ModelSelection, Turn } from '@microsoft/agent-host-protocol';
import type { Bag } from './common.js';
import type { ContentRef, FileEdit } from './changes.js';
import type { WireTurn } from './wire.js';
import type { Emit, PlanUpdate, Session, SubagentChat, SubagentRequest } from './session.js';
import type { ToolDefinition } from '@microsoft/agent-host-protocol';
import type { Account, Offered } from './probe.js';
import type { ResourceStore } from './resources.js';
import type { Principal } from './users.js';
import type { Owner } from './usage.js';
import type { CommandTerminal, StartTerminals, OutputTerminals, TerminalOutputs } from './terminals.js';
import type { BackgroundTasks, MovableCalls } from './background.js';
import type { MayRunTool, McpTrafficLine, ProxyEndpoint, ProxyUpstream, RunClientTool, ToolsChanged, ToolsEndpoint } from '../tools/server.js';
import type { ComputerPort, MachineKeeper } from './computers.js';
import type { MachineNeed } from './machine.js';
import type { ShellEnv } from '../machines/shellenv.js';
import type { SessionConfigAnswerer } from './completions.js';
import type { ManagedSettingsPermissions, PermissionKind } from './permissions.js';
import type { SecretRef } from './vault.js';

/**
 * An MCP server the host offers its agents, reached over stdio.
 *
 * `command` is what the agent starts and `args` what it is given; `cwd` and
 * `env` are its own directory and its own environment.
 */
export interface StdioMcpServer {
  type: 'stdio';
  command: string;
  args?: string[];
  /**
   * Its own environment, a variable at a time.
   *
   * A value may be a name the host's vault holds, `{ "$secret": "host:x" }`
   * (#39059): a configured file keeps the reference and the backend reads the
   * value at the session's open, because ACP can carry only a string.
   */
  env?: Record<string, string | SecretRef>;
  cwd?: string;
}

/**
 * An MCP server the host offers its agents, reached over HTTP.
 *
 * `url` is where it answers.
 *
 * `requiresClientToken` is a record saying the server needs a person's token,
 * which the host cannot hold: the session starts waiting for one, publishes its
 * customization `authRequired` with the server's own URL as the resource, and a
 * client's authenticate becomes the header the next call carries (#39198). It
 * is a fact of the declaration rather than something to discover, because a
 * server that answers `initialize` without a token is one no probe can tell
 * apart from a server that needs none.
 */
export interface HttpMcpServer {
  type: 'http';
  url: string;
  /**
   * What goes with every call, which is how an endpoint that wants a bearer is
   * reached.
   *
   * A value may be a name the host's vault holds, `{ "$secret": "host:x" }`
   * (#39059), for the same reason a stdio server's `env` may: the file keeps
   * the reference, and the backend reads the value when the session opens.
   */
  headers?: Record<string, string | SecretRef>;
  requiresClientToken?: boolean;
  /**
   * How long one request that carries a body may wait for the answer, and
   * between two events of a stream, in milliseconds.
   *
   * Unset is the host's `clientToolTimeoutMs`; zero is no bound.
   */
  timeoutMs?: number;
  /** The most one event-stream answer may run in total, in milliseconds: zero is no maximum. */
  streamMaxMs?: number;
}

/**
 * One MCP server, in one of the two shapes there are.
 *
 * A `stdio` and an `http` server are reached in ways with nothing in common
 * past the name a person gave one, and the two are kept apart rather than a
 * single object with the fields of both on it.
 */
export type McpServer = StdioMcpServer | HttpMcpServer;

/**
 * An `http` MCP server as the host is configured with it.
 *
 * A header may be the name of a vault secret rather than its value, which the
 * host reads when a session opens: the server a session is handed carries the
 * value, and the configuration that names it never does.
 */
export interface ConfiguredHttpMcpServer {
  type: 'http';
  url: string;
  headers?: Record<string, string | SecretRef>;
  /**
   * How long one request that carries a body may wait for the answer, and
   * between two events of a stream, in milliseconds.
   *
   * Unset is the host's `clientToolTimeoutMs`; zero is no bound.
   */
  timeoutMs?: number;
  /** The most one event-stream answer may run in total, in milliseconds: zero is no maximum. */
  streamMaxMs?: number;
}

/**
 * A `stdio` MCP server as the host is configured with it.
 *
 * An `env` value may be the name of a vault secret rather than its value, which
 * the host reads when a session opens: the server a session is handed carries
 * the value, and the configuration that names it never does.
 */
export interface ConfiguredStdioMcpServer {
  type: 'stdio';
  command: string;
  args?: string[];
  env?: Record<string, string | SecretRef>;
  cwd?: string;
}

/** One of the host's own MCP servers, as it is configured rather than as a session is handed it. */
export type ConfiguredMcpServer = ConfiguredStdioMcpServer | ConfiguredHttpMcpServer;

/**
 * What running a tool does to the world.
 *
 * The contribution's own claim rather than a guarantee, and every flag is
 * optional because a tool that says nothing is a tool as it always was. What
 * reads it is a policy: a backend that runs the tool decides what to ask a
 * person about, and `destructive` is the flag the default asks on.
 */
export interface ToolEffects {
  /** It reads something. */
  reads?: boolean;
  /** It changes something. */
  writes?: boolean;
  /** It reaches the network. */
  network?: boolean;
  /** It can destroy something, so a person is asked before it runs by default. */
  destructive?: boolean;
}

/**
 * What a backend knows about the call it is running a host tool for.
 *
 * The harness names a call when it starts one, and a host tool that ties
 * something to the call - a shell's claim, a terminal a client watches - reads
 * it from here. Both are absent where the harness named no call.
 */
export interface ToolCallFacts {
  /** The call's id, as its `chat/toolCallStart` carried it. */
  toolCallId?: string;
  /**
   * Told the terminal as soon as the tool opens one for this call.
   *
   * The backend puts it on the call and says so, as it does for a `!` command,
   * so a client watches the output arrive rather than waiting for the end.
   */
  opened?: (terminal: CommandTerminal) => void;
  /**
   * Aborted when the caller is no longer waiting for this call - an HTTP MCP
   * client that timed out or disconnected, or the host's own tool timeout.
   */
  signal?: AbortSignal;
}

/**
 * The wording of the question a person is asked before a host tool runs.
 *
 * VS Code's `IServerToolDisplay`, which a host tool answers from the call's
 * input. Every backend that asks about the tool reads it: `confirmationTitle`
 * is the card's title, `confirmationMessage` its sentence, and
 * `hideConfirmationInput` drops the raw input from the card. The other three
 * are the fields VS Code carries for its own activity, kept here so a tool's
 * display is one shape whichever backend reads it.
 */
export interface ToolDisplay {
  /** The name a person reads for the tool, when the question's title is not enough. */
  displayName?: string;
  /** What the tool is about to do, as a sentence. */
  invocationMessage?: string;
  /** What the tool did, once it is done. */
  pastTenseMessage?: string;
  /** The title of the question card. */
  confirmationTitle?: string;
  /** The sentence the question reads. */
  confirmationMessage?: string;
  /** Whether the raw input stays off the question, when the sentence already names it. */
  hideConfirmationInput?: boolean;
}

/**
 * A tool the host contributes, with the session it was contributed to
 * already bound.
 *
 * The host's `HostTool` takes a `ToolCall` saying where it was called from;
 * by the time a backend sees one that is answered, so what is left is a
 * definition to offer the model and a function to call.
 */
export interface BoundTool {
  /** What the model is offered. `name` is the id it calls. */
  definition: ToolDefinition;
  /**
   * What running it does. Absent for a tool a client runs - see `owner`.
   *
   * `call` is what the backend knows about this call: its `toolCallId`, the
   * id its `chat/toolCallStart` carried, when the backend's harness names the
   * call to the handler, and `opened`, which a host tool that starts a terminal
   * tells as soon as it is showing so the backend can put it on the call.
   */
  run?(input: Record<string, unknown>, call?: ToolCallFacts): Promise<string> | string;
  /**
   * What running it does to the world, carried from the `HostTool` that
   * contributed it. A backend reads this to decide whether to ask a person.
   */
  effects?: ToolEffects;
  /**
   * Whether a person is asked before this tool runs, carried from the
   * `HostTool` that contributed it.
   *
   * `false` is a tool a backend runs without a confirmation; absent leaves the
   * backend's own policy in force. A deny list still wins over it.
   */
  confirm?: boolean;
  /**
   * The inputs that hold a path, carried from the `HostTool` that contributed
   * it. The host holds a call to its session owner's folders by these, and a
   * path under one of the owner's ask rules makes the call a managed ask.
   */
  paths?: readonly string[];
  /**
   * The wording of the question asked before this tool runs, carried from the
   * `HostTool` that contributed it and wrapped so that a throw answers nothing.
   *
   * A backend reads it to word its question, instead of its own generic words.
   * Absent leaves the backend's words as they are.
   */
  display?(input: Record<string, unknown>): ToolDisplay | undefined;
  /**
   * The client that runs this one, when it is a client's rather than the host's.
   *
   * A client announces what it provides on `SessionActiveClient.tools`, and
   * the protocol makes that client responsible for executing the call and
   * dispatching its result. So there is nothing to run here: the backend
   * offers the tool to the model, reports the call against that client, and
   * waits for it to say what happened.
   */
  owner?: string;
  /**
   * Whether the harness may defer this tool behind tool search.
   *
   * The host's `HostTool.deferLoading`, carried here so a backend does not have
   * to read it off the published definition - which never holds it. Undefined
   * means the harness's own default applies.
   */
  deferLoading?: boolean;
  /**
   * Whether this tool takes the place of the agent's own tool of that name.
   *
   * The host's `HostTool.overridesBuiltInTool`, carried here for the same
   * reason as `deferLoading`. Undefined leaves the harness's tools as they are.
   */
  overridesBuiltInTool?: boolean;
  /**
   * The tool's own input properties that hold a file path, carried from
   * `HostTool.resourceInputs` (#39713).
   *
   * The tools server reads these at call time and refuses a call whose path is
   * outside the caller's rules; a bounded caller's call to a tool that names
   * none is refused. Absent means the tool declares nothing, which is the same
   * refusal for a bounded caller and no change for anybody else.
   */
  resourceInputs?: readonly string[];
}

/**
 * One session a backend already has, before the host has named it.
 *
 * Deliberately not a `Summary`: the resource URI, the provider and the status
 * bits are the host's to decide - `IsRead` and `IsArchived` in particular are
 * kept per client and a backend has never heard of them.
 */
export interface Listed {
  /** The backend's own id for it. The host serves it as `<provider>:/<id>`. */
  id: string;
  /** Display title. */
  title: string;
  /** ISO 8601 timestamp of creation. */
  createdAt: string;
  /** ISO 8601 timestamp of the last change. */
  modifiedAt: string;
  /** Directories the agent has tool access to, as `file://` URIs. */
  workingDirectories: string[];
  /**
   * What this backend says about the session while nothing runs it.
   *
   * The host sends it on the session's summary and on its state, so a client
   * that opens a row without starting it draws it from what the backend knows.
   * Replaced whole by the running agent's own `_meta` once the session starts.
   */
  _meta?: Record<string, unknown>;
}

/** Where the host recorded a past session as working, handed to a backend that finds or reads it. */
export interface SessionAt {
  /** The session's working folder, as a path. Absent where none was recorded. */
  workingDirectory?: string;
  /**
   * The host is filling in its catalogue. A backend may answer a miss from
   * the folder listing it still holds. ACP discovers an external chat on
   * the next pass after findFreshMs (30 seconds by default). A direct open
   * leaves this unset so a missing id gets an immediate lookup.
   */
  readonly fromListing?: true;
  /** Checked positive original-chat provenance after the host store's write barrier; absent means unknown. */
  readonly neverSpoken?: boolean;
}

/** An automation's run, as an agent's `runsIn` is told it. */
export interface RunAsked {
  /** The automation, by its URI. */
  automation: string;
  /** The message the run sends, already filled with what woke it. */
  text: string;
  /** The plain title of the event that woke it, where an event did. */
  event?: string;
}

/** The chat an agent's `runsIn` answers for a run, in a session it already has. */
export interface RunsIn {
  /** The session the chat is in. */
  session: string;
  /** The chat the run's message goes to. */
  chat: string;
  /** The message to send in place of the run's own, where the agent words it. */
  text?: string;
}

/** Where an agent's `placeSession` puts a session a client creates on it. Each field left out is the client's. */
export interface SessionPlace {
  /** The session's folder, as a path or a `file://` URI, in place of the one the client sent. */
  workingDirectory?: string;
  /** Whether that folder is trusted, kept with the session so a restart trusts it again. Needs the plugin's `session:trust`. */
  trusted?: boolean;
  /** Whether the backend loads the person's own settings. Absent is `true`. */
  userSettings?: boolean;
  /** The session's `computer` setting, in place of the client's. */
  computer?: string;
  /**
   * The record the session's machine is kept for, where `computer` names a
   * source: every session of that record runs in the one machine the port
   * keeps for it, and its owner pays for it. Absent is a machine of the
   * session's own.
   */
  machine?: MachineKeeper;
  /**
   * The one folder, as a path or a `file://` URI, that every chat of the
   * session may write in. Kept with the session, so a restart and each new
   * chat keep it. A write whose real path is outside it is refused in every
   * permission mode, a link or a `..` out of it included, and each chat starts
   * with the sandbox on, with this folder as its one read-write path. A read
   * goes anywhere. Absent is a session that writes where its mode lets it.
   */
  writesOnlyIn?: string;
}

/**
 * The machine a session ran in, handed to a backend that deletes it there.
 *
 * A backend that spawns its server through `Start.computers` keeps the
 * conversation inside the machine, so a delete sent to a server on this host
 * reaches a store that never held it.
 */
export interface SessionMachine {
  /** The machine's id: the `<id>` of the session's `computer://<id>`. */
  id: string;
  /** The host's port, gated to this session's provider and owner as the session's own was. */
  computers: ComputerPort;
}

/**
 * What a backend's question about a call carries for the host's decision,
 * beside the `chat/toolCallReady` it emits, as VS Code's agents raise a
 * pending confirmation: fields the host reads and takes off the action before
 * any client is sent it.
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/common/agent.ts#L1499-L1541
 */
export interface PendingConfirmation {
  /** What the call asks to do. */
  permissionKind?: PermissionKind;
  /** The absolute path a read or a write is of. */
  permissionPath?: string;
  /** The URL a fetch is of. */
  permissionUrl?: string;
  /** The command line a shell call runs, where its input carries more than the line. */
  shellCommand?: string;
  /** The shell that runs it; a shell call with none asks. */
  shellLanguage?: 'bash' | 'powershell';
  /** The call asks to leave its sandbox: answered by a person alone, for this call alone. */
  requestSandboxBypass?: boolean;
  /** A managed rule asks about the call: answered by a person alone, Allow Once or Skip. */
  managedApprovalRequired?: boolean;
}

/** The host-only fields of a backend's question, which no client is sent. */
export const PENDING_CONFIRMATION_FIELDS = [
  'permissionKind', 'permissionPath', 'permissionUrl', 'shellCommand', 'shellLanguage', 'requestSandboxBypass', 'managedApprovalRequired',
] as const;


/** What the operator's policy says as the host asks a backend for its schema, under the names a start carries them. */
export type SchemaPolicy = Pick<Start, 'managedSettings' | 'autoApprovePolicyRestricted'>;

/**
 * One content a backend hands the host to keep, which a part then names by
 * reference: identified as VS Code identifies a tool result's embedded
 * resource, by its call and its place among the result's contents.
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/common/mcpResourceUri.ts#L12-L17
 */
export interface ToolResultResource {
  /** The turn the content belongs to. */
  turnId: string;
  /** The tool call whose result carries the content, or, for a part of the agent's message, the part's own id. */
  toolCallId: string;
  /** The content's place among the result's contents, or among the part's. */
  ordinal: number;
  /** A name a person reads it by, which the reference's path carries. */
  name: string;
  /** Its MIME type. */
  contentType: string;
  /** The bytes. */
  bytes: Uint8Array;
}

/** How the host asks a backend to start a session. */
export interface Start {
  /** The session channel URI the client chose. */
  uri: string;
  /** The chat channel URI beneath it. */
  chatUri: string;
  /** Checked positive first-prompt provenance; never inferred from an empty seed. */
  readonly neverSpoken?: boolean;
  /** Commit the actual native binding and consume first-prompt provenance before dispatch. A throw prevents send. */
  beforePrompt?(backendId: string): void;
  /** Host-recorded original conversation: true original, false peer, absent legacy unknown. Independent of aliases and current default. */
  sessionConversation?: boolean;
  /**
   * The name this chat's own conversation is kept under, where it has one.
   *
   * A chat is a conversation of its own, so a backend that can hold more than
   * one keeps each under a name of its own rather than writing them all over
   * the session's transcript. The id in the chat's URI is that name, and a
   * backend asked to resume or fork from it can be asked again by the same one.
   *
   * Absent means the session's own id, which is the default chat: the first
   * conversation of a session is the session, and its name is the one the
   * backend derives from the session URI.
   */
  chatId?: string;
  /** Config values in force, by key: this agent's defaults with the client's on top. */
  settings: Record<string, unknown>;
  /**
   * The directory the client asked the agent to work in, if it named one.
   *
   * A path, not a `file://` URI. Absent means the client named none and the
   * backend picks. A backend that will not work there should throw saying so:
   * a directory accepted and then ignored is a session running somewhere
   * nobody asked for, and nothing on screen says which.
   */
  workingDirectory?: string;
  /** Directories beside it the agent may also work in. */
  additional?: string[];
  /**
   * Variables for the agent's own process, over the environment it would
   * otherwise be started with.
   *
   * The host puts the shell authentication helper's variables and the chat's
   * token here while that setting is on, so a command the agent runs may ask
   * the person for a password. Absent when the setting is off, and for a
   * session in a machine: the helper reaches this host's socket, which a
   * process in a machine cannot.
   */
  env?: Record<string, string>;
  /**
   * Whether one folder is trusted, by the host's one trust value.
   *
   * The host answers it for any folder, the session's own included, because
   * that is the question a backend asks before it loads something a project
   * carries: a `CLAUDE.md`, a settings file, a `.mcp.json`, a plugin - the
   * things a folder can make an agent do without anybody having read them. The
   * host is the only thing that knows the answer, because trust arrives from a
   * window's push and never from the folder.
   *
   * Absent is "the host said nothing", and a backend must read that as
   * untrusted: a folder whose trust nobody stated is a folder nobody vouched
   * for.
   */
  trusted?: (folder: string) => boolean;
  /**
   * The managed settings the operator set for every session on the host, as
   * VS Code hands its runtime `managedSettings: { permissions }`, for a
   * backend whose runtime enforces managed settings itself: it refuses what a
   * managed rule denies, and marks a question a managed rule asks with
   * `managedApprovalRequired`. Absent where the operator set none.
   * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/copilot/copilotSessionLauncher.ts#L1107
   *
   * `eligibleForAutoApproval` beside the rules is the operator's per-tool
   * eligibility, VS Code's map of tool name to boolean: a tool set to
   * `false` asks every time, with no "always" option.
   */
  managedSettings?: { permissions?: ManagedSettingsPermissions; eligibleForAutoApproval?: Record<string, boolean> };
  /**
   * Whether the operator's `eligibleForAutoApproval` sets this call's tool to
   * `false`, under the daemon's `managedRules: checked`: the host's own reading
   * of the rule, by the tool's name as the backend calls it and the
   * contributor the call names, against the tools bound to the session at the
   * time of the call.
   *
   * A backend asks it before its own mode, or any approval it remembers,
   * settles a call. True means the call goes to the host as a question in every
   * mode, and a mode that never asks refuses it. Absent under `handed`, where
   * the runtimes read the rule from `managedSettings`, and the backend checks
   * nothing here.
   */
  alwaysAsks?(toolName: string, contributor?: unknown): boolean;
  /**
   * Why a write to this path is refused, or nothing where it may go: the
   * folder limit of a session an agent placed with `writesOnlyIn`.
   *
   * A backend asks it for each write or edit tool's path before its own mode,
   * any approval it remembers, or `alwaysAsks` settles the call, and refuses
   * the call with the sentence in every mode, `bypassPermissions` included. A
   * relative path is read from the session's folder, and links and `..` are
   * resolved first. Absent for a session that is not held to a folder.
   */
  refusesWrite?(path: string): string | undefined;
  /**
   * The folder a session placed with `writesOnlyIn` writes in, beside
   * `refusesWrite`, for a backend whose runtime sandboxes its commands itself
   * and names that folder as its one writable path. Absent for a session that
   * is not held to a folder.
   */
  writesOnlyIn?: string;
  /**
   * Whether managed policy forbids elevated auto-approval, the root config's
   * `autoApprovePolicyRestricted` a VS Code window forwards from its policy,
   * read as the session starts, as VS Code's agents read it when they launch a
   * session: a backend withholds the modes that approve a call without asking.
   * Absent where no window has said so.
   * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/common/agentHostPolicySupport.ts#L46
   * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/copilot/copilotSessionLauncher.ts#L1579
   */
  autoApprovePolicyRestricted?: boolean;
  /**
   * Whether this session loads the settings of the person who runs the daemon.
   *
   * A backend that loads a person's settings - their global file, their
   * memory, whatever their own tool keeps in a home directory - reads this to
   * decide. Absent is `true`, which is what every session did before this was
   * said: a session somebody started for themselves is theirs in every way.
   *
   * `false` is for work done as somebody else: a bot's back session is owned by
   * the person who chatted with it, but it is not that person at the keyboard,
   * and what they put in their own settings must not shape it. What the folder
   * carries is a different question, answered by `trusted`.
   */
  userSettings?: boolean;
  /**
   * Who asked for this start: the principal of the connection that sent it.
   *
   * Absent for a start no person asked for: an automation, a host tool, a
   * daemon restarting what it held, and any start on a host with no users. A
   * backend that starts from a record with an owner checks this reader against
   * it, and checks nothing when it is absent, as `trusted` reads no window.
   */
  reader?: Principal;
  /**
   * Whose work the session is, as the host records it: `user:<id>` for a
   * person, `root:<host>` for a root connection, `plugin:<name>` for a
   * plugin's. Handed on every start, a restart's too.
   *
   * Absent where the host records no owner: a host with no users, and a root
   * connection under `rootOwner` `none`.
   */
  owner?: Owner;
  /**
   * Tools the host contributes to this session, for the backend to offer.
   *
   * The host's own, not this backend's: a backend that cannot take tools from
   * anywhere ignores them, and the host still reports them on the session so
   * a client knows they exist.
   */
  tools?: BoundTool[];
  /**
   * The MCP servers this session's agent is offered, by the name a person gave
   * them.
   *
   * The host's own servers, over the ones this session's client plugins
   * contribute - a plugin's server of the same name wins, because the client
   * that asked for it is closer to the work than the host is. Left out when the
   * host is configured with none and no client plugin adds one, which is a
   * backend that is asked for nothing rather than one asked for an empty list.
   *
   * The Claude backend declares them to its CLI, and an agent that speaks ACP
   * is handed the list on its `session/new`. The pi and cofold backends connect
   * each server themselves and offer its tools to their model. A backend that
   * cannot take MCP servers ignores them.
   */
  mcpServers?: Record<string, McpServer>;
  /**
   * Write one record to an MCP server's log, by the name a person gave it.
   *
   * The record reaches the connections subscribed to that server's channel,
   * and nothing else. A backend that learns something about a server it runs
   * writes it here; absent on a host that keeps no server logs, and then a
   * backend writes none.
   */
  mcpServerLog?(server: string, line: McpTrafficLine): void;
  /**
   * The client plugins this session runs with, by the directory each was copied to.
   *
   * A plugin a client announced lives on the client's machine, and a backend
   * running here can only open a path that is here - so this is the copy this
   * host made, and it is what a backend that loads plugins is given. A backend
   * that cannot load one ignores the field and is still handed its MCP servers
   * through `mcpServers`, which this host read out of the same copy.
   *
   * Left out when the session's clients contribute none and when none of them
   * has been copied yet, which is the same "asked for nothing" an absent
   * `mcpServers` is.
   */
  plugins?: { path: string }[];
  /**
   * MCP servers of those plugins that a client switched off, by name.
   *
   * A backend loads a plugin directory itself, so a server left out of
   * `mcpServers` can still be found there. Naming it here is how the host
   * says, to a backend that can be told at all, that this one is not to run
   * however it is found. Left out when nothing was switched off, which is the
   * same "asked for nothing" an absent `mcpServers` is.
   */
  deniedMcpServers?: string[];
  /**
   * What the host wants the model told, beside the backend's own prompt.
   *
   * The host's tools' own instructions first, one entry per tool that carries
   * one, then one per client rule of the session that always applies, and then
   * what the session's request adds: a request may name a tool only its session
   * has, so what it says belongs after the tools every session is told about. A
   * backend gives these by its runtime's own channel: beside each prompt where
   * the runtime has one, as VS Code's Claude agent does, in its system prompt
   * where it can add to one, and in the first message otherwise.
   */
  instructions?: string[];
  /**
   * The host's files, for a backend that reads or writes one itself.
   *
   * The same store the resource commands are served from, handed down rather
   * than reached for, so a backend reads the bytes a client would rather than
   * opening the filesystem a second time. This host serves any `file:` URI a
   * client asks for, so the store is no more reach than a client already has.
   * Left out when the host holds no store, and a backend that is not offered
   * one must expect to do without.
   */
  resources?: ResourceStore;
  /**
   * The host's shells, for a backend that runs a command itself.
   *
   * A factory, not the raw port, because a terminal is a channel and the host
   * owns it: the URI, the registration on the root list and the emit that
   * routes an action to that channel are all the host's, and a backend that
   * reached for the port got none of them. The same machinery serves the
   * composer's `!` command, so a shell a backend opens is one a client can
   * watch and one the session catalogues. Left out when the host holds no
   * terminal store, and a backend that is not offered one must expect to do
   * without.
   */
  terminals?: StartTerminals;
  /**
   * The directory the session's shell is in now, as its shell integration last
   * reported it, in the path syntax of the machine the shell runs in.
   *
   * A function because a shell moves while a session runs: a question about a
   * command reads the directory at the moment it asks, so the command is shown
   * in the folder it would actually run in. Absent where the host holds no
   * shells, and for a shell in a machine, which has no integration and whose
   * host path names nothing there.
   */
  shellDirectory?(): string | undefined;
  /**
   * The name of the machine this session runs in, when it is not the host's
   * own: the `<id>` of the session's `computer://<id>`.
   *
   * A backend says it on a command's question as
   * `vscode.terminalEnvironment`, so a person reads where the command runs.
   * Absent for a session on the host, which is what that key's absence says.
   */
  computerName?: string;
  /**
   * The host's output terminals, for a backend that has text to show.
   *
   * A terminal a backend writes into rather than a process it starts: the
   * output already exists - a background shell's poll, a program's tail - and
   * the host owns the channel a client subscribes to. Offered whether or not
   * the host holds a terminal store, because there is no process here to open.
   * Left out never, unlike `terminals`: an output is text and needs nothing
   * from the machine.
   */
  outputTerminals?: OutputTerminals;
  /**
   * The terminal outputs the host keeps for this chat, for a backend with an
   * output no process of the host's wrote.
   *
   * Kept in the session's own folder, so an output outlives a sleep and a
   * restart, and goes with its turn, its chat or its session. Left out when the
   * session store keeps no folder for the session, and then nothing is kept.
   */
  terminalOutputs?: TerminalOutputs;
  /**
   * The host's tools, as an MCP server this session's backend may point its
   * own client at.
   *
   * A factory and not a server object, because the endpoint is per session: a
   * path and a bearer token of this session's own, opened on the host's own
   * listener and closed when the session ends. A backend that already calls
   * `tools` in process does not ask for this, and a host with nothing to serve
   * on - a daemon over stdio - leaves it off entirely.
   *
   * Answers `undefined` when no endpoint can be opened, which is what a host
   * that holds no listener to serve one on says.
   *
   * `runClient` is this backend's way of running a client's tool, for a backend
   * whose client reaches the host's tools through this server rather than in
   * process: a `tools/call` for a tool with an `owner` goes there instead of
   * being refused. `toolsChanged` is what it wants done when the session's tools
   * move - `notify` for a `list_changed` on an open stream, `list` to leave it
   * to the next `tools/list` - and leaving it out is `list`. `mayRun` is asked
   * before a call is run, which is how a backend that is not in the path of a
   * call still puts a question to a person.
   *
   * `name` is what this server is called as one of the session's MCP servers:
   * it is the name the server's log channel carries, and traffic is recorded
   * only where a name is given.
   */
  toolsServer?(options?: {
    runClient?: RunClientTool;
    toolsChanged?: ToolsChanged;
    mayRun?: MayRunTool;
    name?: string;
  }): ToolsEndpoint | undefined;
  /**
   * Open a pass-through on the host's listener to one upstream MCP server,
   * for a backend that is handed a server's URL and headers only once, when
   * its session opens. The agent gets the endpoint's URL and token; the
   * upstream's token stays with the host and is read per request. Closed with
   * the session. Undefined where the host serves nothing, as `toolsServer`.
   */
  proxyServer?(upstream: ProxyUpstream): ProxyEndpoint | undefined;
  /**
   * How long this host lets one of a session's client calls wait.
   *
   * A backend holding a call a client runs needs a limit, because the turn is
   * blocked on it and a client that has gone quiet without going away would
   * hang it for ever. Handed rather than assumed so a deployment can say, and
   * already resolved: the host's own ten minutes when it was given nothing,
   * and zero for no limit at all, which is what a deployment that would rather
   * wait than cut a slow client off asks for.
   */
  clientToolTimeoutMs: number;
  /**
   * The environment the operator names for the shells this session runs.
   *
   * A host setting rather than a session one, handed on because only a backend
   * knows what it does with a shell: the Claude backend puts the lines in
   * front of every Bash command, so a deployment with a private
   * `XDG_CONFIG_HOME` reaches an agent's own shell. Each name is set to its
   * value, and a name set to `null` is removed.
   *
   * Absent when the operator named none, which is a session whose shells run
   * with the environment of the process that started them. A client that needs
   * a variable in one session sets `shellInitScripts`, the session's own.
   */
  shellEnv?: ShellEnv;
  /**
   * The environment a backend spawns its agent program from.
   *
   * The host builds it once from its own environment: an allowlist of names
   * a program needs to run, with the operator's `childEnvPass` over it. A
   * backend spawns with `{ ...childEnv, ...the record's env }` and never from
   * `process.env`, so a key the daemon holds does not reach a program whose
   * tool calls can print it. Absent where a caller built no base, which a
   * backend treats as an empty one.
   */
  childEnv?: Readonly<Record<string, string>>;
  /**
   * How to run a process in a machine, when the host holds a computer plugin.
   *
   * Absent on a host with no `computer:` provider. A backend that was asked to
   * run in a machine and is handed nothing must refuse rather than run on the
   * host.
   */
  computers?: ComputerPort;
  /** The config schema to report on the session channel. This agent's own. */
  schema(): Bag;
  /** What to report as customizations until the backend reports its own. */
  seedCustomizations?: Bag[];
  /**
   * What this backend's variant offers, so a session opened with a stored
   * model can say whether it is one this variant serves.
   *
   * Seeded beside the customizations because it answers the same question: a
   * session that is running will say its own models, and one that is not has
   * nothing to say them from except this.
   */
  seedModels?: { id: string; name: string }[];
  /** Where state actions go. The host routes them to the right channel. */
  emit: Emit;
  /**
   * Where the actions of a channel `Session.channel` serves go, under the name
   * the host asked for it by. Each is the host's own action, as for `emit`.
   */
  emitOn?: (channel: string, action: Bag) => void;
  /**
   * The answer to a client's action `Session.relay` carried: the echo of the
   * host that runs the session, said under `origin` on the road `emit` takes,
   * or, with `rejectionReason`, the client's action refused in that host's
   * words.
   */
  answer?: (channel: 'session' | 'chat', action: Bag, origin: ActionOrigin, rejectionReason?: string) => void;
  /**
   * Ask the host for a read-only chat for one of this backend's tool calls.
   *
   * A worker the harness runs inside a tool call is a conversation of its own,
   * and the host is the only thing that knows what a chat URI looks like and
   * what a chat's row says. The backend names the call and the words; the host
   * mints the URI, announces the row, opens the turn with the prompt, links
   * the call to it and hands back an emitter for that chat. The first call for
   * a tool call id is the one that opens it, and a second returns the same
   * chat without announcing it again.
   *
   * Optional. Without it, a backend draws a worker's output inline in the
   * turn that spawned it.
   */
  subagent?(toolCallId: string, request: SubagentRequest): SubagentChat;
  /**
   * The chat a worker of one of this chat's tool calls runs in, as the host
   * mints it, whether or not it is open yet: in the session's format, from
   * this chat's conversation and the call, as VS Code's host hands its
   * provider the format and owner a spawned chat is minted from.
   * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/common/agent.ts#L1228
   *
   * Present with `subagent`.
   */
  subagentChatOf?(toolCallId: string): string;
  /**
   * The tasks this backend is running in the background, as it learns them.
   *
   * A harness knows what it left running and the host knows what a client
   * reads, so the backend reports and the host draws: the row's shape, the
   * `_meta` flag a client stops work through and the snapshot a late
   * subscriber opens are all the host's. A backend that emits
   * `chat/backgroundWorkSet` itself has the action dropped and logged, because
   * two places building one row is how a client ends up with two.
   *
   * Always offered, unlike `terminals`: a task is a record and needs no store.
   */
  backgroundTasks?: BackgroundTasks;
  /**
   * The running calls this backend can move to the background, as it learns
   * them, and the calls whose work it already runs there.
   *
   * The backend runs the call, so it knows how to answer it early and keep
   * its work going; the host writes what a client reads of it, the `_meta`
   * keys `ahpd.backgroundToolCall` and `ahpd.backgroundWork`. A backend that
   * can move nothing never calls it. Always offered, as `backgroundTasks` is.
   */
  movableCalls?: MovableCalls;
  /** A session of this backend's to continue, rather than starting a new one. */
  resume?: string;
  /** The prompt to resume *at*, so a fork leaves the turns after it behind. */
  forkAt?: string;
  /**
   * The chain entry to resume *at*, keeping the id the session already had.
   *
   * A truncation rather than a fork: the turns after that point are dropped
   * and the conversation carries on as itself, which is what `chat/truncated`
   * asks for.
   */
  rewindAt?: string;
  /** Context the first turn carries to the backend without showing it. */
  context?: string;
  /** Turns already known, so a resumed session does not open empty. */
  seed?: Bag[];
  /**
   * A file a tool is about to change, and the same file once it has.
   *
   * Optional both ways: a backend that cannot see its own tools does not call
   * it, and a host with no changeset source does not pass one.
   *
   * A promise is returned where the host has a filesystem to read, so a
   * `before` is waited for: the write that follows it truncates the file the
   * read is of.
   */
  onFileEdit?(turnId: string, path: string, phase: 'before' | 'after', text?: string): Promise<void> | void;
  /**
   * A file a write tool is about to change, while a person decides about it.
   *
   * Where `onFileEdit` says what a turn *did*, this is what a call *would* do,
   * asked as the confirmation goes out. The tool has not run, so the file as
   * it would be is on no disk: the host reads what is there, hands it to
   * `apply`, and holds the text that answers for the client to read.
   *
   * Optional both ways, like `onFileEdit`: a backend that cannot see its own
   * tools never calls it, and a host with no changeset source passes none.
   * Nothing back is a call with no preview, and its confirmation is sent as it
   * would have been without one - a question is never held back for want of a
   * preview.
   */
  onEditProposed?(toolCallId: string, path: string, apply: (current: string | undefined) => string | undefined): Promise<FileEdit | undefined> | FileEdit | undefined;
  /**
   * The preview for a call is done with.
   *
   * Said once the person has answered the confirmation, and for every call a
   * session was holding as it is closed, so the text the host kept goes with
   * the question it was kept for.
   */
  onEditSettled?(toolCallId: string): void;
  /**
   * An edit a call made, with the text on either side of it as the agent said
   * them, answered as the file edit a client draws the call's diff from.
   *
   * For a backend whose agent reports an edit with both texts, as an ACP diff
   * does: the host holds them under URIs of the call's own and counts the
   * lines each has that the other lacks. `before` absent is a file the call
   * created. Optional both ways: nothing back is a host that holds no sides,
   * and the caller draws the edit as the file it left.
   */
  onEditCompleted?(toolCallId: string, path: string, before: string | undefined, after: string): FileEdit | undefined;
  /**
   * Keep content a tool result, or a part of the agent's message, carries
   * inline, and answer the `ContentRef` a part names it by: a URI of the
   * `session-db-resource` scheme, whose query names the session, the call and
   * the content's place and whose path is a display name, with the content's
   * type and size. As VS Code's host keeps a tool result's embedded resources
   * in its session's database and answers each with such a reference, which a
   * client reads back through `resourceRead`.
   * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/copilot/mapSessionEvents.ts#L148-L183
   *
   * Nothing back is content the host keeps none of, which the backend leaves
   * out: over the host's `toolResultResourceLimitBytes`, in a session whose
   * store keeps no folder, or a write that failed. Optional both ways: a host
   * that keeps none passes nothing.
   */
  storeToolResultResource?(resource: ToolResultResource): Promise<ContentRef | undefined>;
  /**
   * A turn this backend has written under an id of its own.
   *
   * The host names a turn when a client sends one, and what this host keeps
   * against that turn, such as its sender, is what a later read asks for. A backend whose own record names turns its own way, as Claude's
   * transcript names a turn whose id is not a UUID by a uuid of its own, says
   * what it wrote them down as, so the host keeps the same record under that id
   * too rather than having to learn the backend's format. A `!` turn after it is
   * anchored to it by that id, which is the id a read after a restart holds.
   *
   * Optional both ways, like `onFileEdit`: a backend whose transcript keeps the
   * ids it was given never calls it, and a backend that never called it has a
   * turn that is only findable by the id the client sent.
   */
  onTurnRecorded?(turnId: string, transcriptId: string): void;
  /**
   * A harness's own task list, or one change to it, out of this backend.
   *
   * The backend is the only thing that sees its harness's task calls, so it
   * brings them here rather than making every plugin learn a harness's format.
   * A tool that rewrites its list whole sends `entries`; one that names a
   * single task sends `change`. The host raises `plan_update` with it, and what
   * becomes of it is a plugin's business.
   *
   * Optional both ways, like `onFileEdit`: a backend whose harness keeps no
   * task list never calls it, and a host with no plugin listening does nothing
   * with the call.
   */
  planUpdate?(update: PlanUpdate): void;
  /**
   * The account this backend's harness is signed in as, once it is known.
   *
   * A backend whose harness is signed in before it starts never calls it: the
   * probe answered already and the host published what it read. One that learns
   * it while running - an ACP server that reports its sign-in when a session
   * starts - says so here, and what it says takes the place of what the host
   * had.
   *
   * Optional both ways, like `onTurnRecorded`: a backend whose account does not
   * move never calls it, and a host that keeps no account for this backend
   * passes none.
   */
  onAccount?(account: Account): void;
  /**
   * Called once the backend has reported what it can do, during `create` or
   * after it: the host learns the session's models from it once it holds the
   * session `create` answered.
   */
  onHandshake?(): void;
  /**
   * Tokens for this backend's protected resources, by resource identifier.
   *
   * Only resources this agent advertised, and only what the connection
   * asking for the session pushed - authentication is per connection, so a
   * token one client offered is never spent on another's session. Absent for
   * a session nobody asked for: an automation firing at nine in the morning
   * has no connection behind it and runs on the daemon's own credentials.
   *
   * What to *do* with one is the backend's business. The host knows a token
   * belongs to a resource and nothing else about it.
   */
  credentials?: Record<string, string>;
  /**
   * Whether the host draws this session's Plan call itself.
   *
   * A plugin may draw the call from the host's own task list, and a turn shows
   * one call: a backend that reads this must keep its harness's own list out of
   * the turn rather than draw a second. What the harness still knows is brought
   * to the host through `planUpdate`, which is how the list the host draws
   * changes.
   *
   * Absent is a host that draws no call, and a backend draws its own as it
   * always did.
   */
  plan?: boolean;
}

/**
 * A conversation a client imported into a session this host is creating.
 *
 * The turns are the client's own, in the protocol's shape, and every one has
 * an id minted for this session. The backend writes them in its own record
 * under `uri`, so the session that starts is the one that continues them.
 */
export interface ImportedConversation {
  /** The session channel URI the conversation is imported into. */
  uri: string;
  /** The directory the session works in, as a path, where it has one. */
  workingDirectory?: string;
  /** The values in force: this agent's defaults with the client's on top. */
  settings: Record<string, unknown>;
  /** The conversation's turns, each with an id minted for this session. */
  turns: Turn[];
  /** The model the conversation was held under, where the client named one. */
  model?: ModelSelection;
  /** The title the client gave the session, where it named a nonblank one. */
  title?: string;
}

/**
 * A worker chat a backend read back out of its own record.
 *
 * The counterpart of `Start.subagent` for a session that already happened:
 * the harness wrote the worker's conversation down beside the session's own,
 * and this is what is left to rebuild its chat from. The tool call it was
 * spawned by is the link; the host mints the chat URI from the two because
 * only the host knows what one looks like.
 */
export interface RestoredSubagent {
  /** The spawning call, in the chat below or in another worker's chat. */
  toolCallId: string;
  /** The chat the call is in, when it is not the session's own. */
  parentToolCallId?: string;
  /** What the chat is called in a list. */
  title: string;
  /** The harness's own name for the kind of worker, when it said one. */
  agentName?: string;
  /** One line about the work. */
  description?: string;
  /** The worker's own conversation, in the protocol's shape. */
  turns: Bag[];
  /**
   * The other calls of the same chat that ran this worker again, such as
   * Claude's `SendMessage` to it, each linked to the worker's chat as the
   * spawning call is.
   */
  resumedBy?: string[];
}

/**
 * A backend the host can run sessions on.
 *
 * One host serves several. `provider` is what a client names in
 * `createSession` and what every session of this kind reports, so it has to
 * be unique across the agents a host was given.
 *
 * Everything but `provider`, `displayName`, `schema`, `defaults` and `create`
 * is optional, and what is left out is a real answer rather than a gap: a
 * backend with no `list` has no sessions to browse, one with no `probe`
 * offers no models and no commands until a session of its own reports them.
 *
 * `Started` is what `create` answers: a backend that answers its session at
 * once says `Session`, and one with a step to make first says that it may
 * answer a promise of it.
 */
export interface Agent<Started extends Session | Promise<Session> = Session | Promise<Session>> {
  /** The id clients name. Unique among a host's agents. */
  provider: string;
  /** Every actual provider prompt calls Start.beforePrompt before sending; other backends promise nothing. */
  promptStart?: 'reported';
  /** What a person reads instead of the id. */
  displayName: string;
  /** One line about what this backend is. */
  description?: string;

  /**
   * What a second chat in one session can be made from.
   *
   * Multi-chat itself is the host's doing - a second chat is `create` called
   * twice - but these two are the backend's: a fork continues a conversation
   * from one of its turns, and a side chat starts a fresh one that knows what
   * a turn elsewhere said. A backend that declares neither still gets several
   * chats; it just cannot be asked to make one out of another.
   */
  chats?: { fork?: boolean; sideChat?: boolean };

  /**
   * Whether a session of this backend can work in more than one directory.
   *
   * The first is the process root and never moves; the rest are its peers.
   * A backend that leaves this out gets one directory per session, which is
   * what a client is told when the capability is absent.
   */
  multipleDirectories?: boolean;

  /**
   * Whether a session of this backend takes a member list: the `members`
   * config key (`MEMBERS_KEY`), which the host offers on this backend's
   * sessions alone.
   *
   * A person the list names as `user:<id>` sees the session and writes in it
   * as its owner does; deleting it stays the owner's. Only the owner, the
   * person it acts for, or a holder of `*:*` changes the list. The session's
   * `setConfig` is asked about each new list before it is kept, so the
   * backend may refuse an entry of its own kind, and a session with no
   * `setConfig` takes no change of it.
   */
  members?: true;

  /**
   * OAuth protected resources this backend can be given a token for.
   *
   * RFC 9728 metadata, served on `AgentInfo.protectedResources`, and the only
   * thing that makes `authenticate` callable: the protocol says a client's
   * `resource` MUST match one the server has itself advertised, so a host that
   * advertises none can be sent no token at all.
   *
   * `required: false` on an entry is a backend saying it works without one -
   * this daemon runs as whoever started it and inherits their credentials, so
   * a token is an override rather than a precondition.
   */
  protectedResources?: Bag[];

  /**
   * What a session of this kind can be told to do differently.
   *
   * A JSON-Schema-shaped `{ properties }`. Each property may carry `title`,
   * `description`, `enum`, `enumLabels`, `enumDescriptions`, `default`,
   * `sessionMutable` and `chatMutable`.
   *
   * The last two are what the *host* reads, and they are the only two things
   * it needs to know about a key it otherwise knows nothing about.
   * A key whose `sessionMutable` is not `true` is refused on a running session.
   * `chatMutable: true` is VS Code's, for a key each chat may hold its own
   * value of: a client sets it with `chat/configChanged` on the chat, which
   * reaches that chat alone, and a value set on the session reaches the chats
   * that hold none of their own. Every other key the chats of one session
   * share.
   * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/common/state/protocol/channels-session/state.ts#L612-L618
   *
   * Everything else is between the backend and whatever client draws it.
   *
   * One schema, used before a session exists and by every session that does.
   * Two copies drift, and a composer then offers one set of controls on the
   * new-session screen and a different set the moment a session opens.
   *
   * `policy` is what the operator's policy says as the host asks, the values a
   * start is handed under the same names, so a schema drawn before a session
   * exists withholds what that session would, as VS Code's agents read the
   * auto-approval restriction and their managed settings when they resolve a
   * chat's config.
   * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/copilot/copilotAgent.ts#L7407-L7411
   */
  schema(policy?: SchemaPolicy): Bag;
  /** What each schema key sits at when nothing has been chosen. */
  defaults(): Record<string, unknown>;
  /**
   * The settings a chat or session a session tool makes takes from the chat
   * that made it, picked out of that chat's config, or nothing to take: VS
   * Code's `getInheritedChatConfig`, where each agent names its own (Claude's
   * permission mode and permissions).
   * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/common/agent.ts#L2023-L2024
   */
  inheritedChatConfig?(config: Readonly<Record<string, unknown>>): Record<string, unknown> | undefined;
  /**
   * A session's customizations as its clients read them: what this backend
   * reported, and the plugins the session's clients handed it, in this
   * backend's order. VS Code's `getSessionCustomizations`, where each agent
   * projects its own list (Claude's puts the client-pushed tier first).
   * Absent, the backend's come first and the clients' after them.
   * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/claude/claudeAgentSession.ts#L1499-L1562
   */
  sessionCustomizations?(reported: readonly Bag[], clients: readonly Bag[]): Bag[];

  /**
   * Answers for a key of this backend's own schema, by key.
   *
   * The keys are keys of `schema()`. A key answered here is marked
   * `enumDynamic`, so a client draws a picker for it and asks
   * `sessionConfigCompletions` what it holds. Only a key of this backend's own
   * schema may be answered: a key another backend or a plugin declared is not
   * this one's to fill in, and naming one is a line in the log.
   *
   * A contributed key has its own seam - a plugin answers for the key it
   * registered - and a backend had none until this: its schema reached every
   * client unasked, so a key whose values the backend knows arrived as a text
   * box.
   */
  completions?: Record<string, SessionConfigAnswerer>;

  /**
   * What this agent needs from the host for a machine to run it.
   *
   * Read when a machine is made for this agent, never at load, so an agent
   * registered after the plugin that makes machines still declares them. Each entry is
   * named by this backend and delivered as a mount, an environment variable or
   * a copy-in; the machine's runtime turns the resolved needs into its own
   * flags. A backend that needs nothing of the host leaves it out, which is
   * every backend that runs against the host's own filesystem.
   *
   * The paths are the host's, not the machine's: `target` is where one lands
   * inside, and a `~` in a value is expanded when the machine is made.
   */
  machine?(): Record<string, MachineNeed>;

  /**
   * Where a session a client creates on this agent runs, decided by the agent.
   *
   * Asked once, when a client's `createSession` names this agent, with the
   * session's config and the person creating it, before the host picks a
   * folder or checks the config. A field the answer leaves out is the
   * client's, and an absent answer is a session placed as the client asked,
   * so an agent with no opinion leaves this out. Not asked for a session a
   * plugin starts: that request names its own folder and trust.
   *
   * A `trusted` answer needs `session:trust` on the entry of the plugin that
   * registered this agent, and the create is refused naming the grant
   * otherwise. A `computer` answer is checked as a client's `computer` is.
   */
  placeSession?(settings: Readonly<Record<string, unknown>>, reader?: Principal): SessionPlace | undefined | Promise<SessionPlace | undefined>;
  /**
   * Where this agent's commands run in a sandbox, which the host reads to warn
   * a chat held to a folder whose commands nothing holds:
   *
   * - `host`: each command starts through `Start.computers.sandboxed`;
   * - `own`: the agent's runtime sandboxes its commands itself;
   * - `hostTerminals`: only the terminals it asks the host for start through
   *   `Start.computers.sandboxed`, and commands it runs itself are not reached.
   *
   * Absent is an agent that runs no commands, or says nothing of them.
   */
  commandSandbox?: 'host' | 'own' | 'hostTerminals';

  /**
   * The session and chat this agent already has for an automation's run, or
   * nothing for a run that makes a session as any run does.
   *
   * Asked only for a run whose target is a new session and whose session
   * template names this agent, with the template's config and what the run
   * is. Where it answers, the run goes into that chat as a `chat` target's run
   * goes, and makes no session; `text` is the message the run sends there in
   * place of its own. The host still asks what it asks of a `chat` target: the
   * automation's owner owns that session, or is the owner it acts for, and may
   * use this agent. A bot's private session is the one user.
   */
  runsIn?(settings: Readonly<Record<string, unknown>>, run: RunAsked): Promise<RunsIn | undefined>;

  /**
   * Whether a session in a machine runs in a host started inside it.
   *
   * A backend that cannot move its own process - cofold's loop, tools and
   * shell all run in this process - answers `true` here, and the host gives a
   * session that names a computer a session of the SDK's proxy backend
   * instead of this one: a whole `ahpd` with this backend loaded is started
   * inside the machine, and its actions are carried out as the session's.
   *
   * Absent or `false` is a backend that must refuse a computer it cannot
   * enter, which is what every backend did before this existed. A backend
   * that spawns through the `computers` port itself - `@ahpd/agent-acp` is
   * one - leaves this out too, because its own process is already in there.
   */
  runsNested?: boolean;

  /**
   * Whether this agent was registered from a preset: one of several agents a
   * plugin builds out of one backend, each under its own id with its own
   * endpoint, keys or command.
   *
   * A host started inside a machine loads the plugin with its defaults, so it
   * serves the plugin's own agent and none of the presets. The proxy lets that
   * agent stand in for one that is not a variant - a built-in, or a default
   * renamed by an option - and ends a variant's session with a sentence
   * instead, since running it as the plain agent would use the wrong endpoint
   * and keys. Absent is not a variant.
   */
  variant?: boolean;

  /**
   * What the backend offers, asked once at startup.
   *
   * Before any session exists, because that is when a client asks: the models
   * to pick from and the commands behind a slash are what a composer needs to
   * draw itself, and waiting for the first session means offering them only
   * once the conversation has started.
   */
  probe?(): Promise<Offered>;

  /**
   * The program this backend runs on this host and cannot find, by its name.
   *
   * Asked when a create names no agent, so the host picks one that can start:
   * an agent that answers a program is passed over. Absent, or nothing, is a
   * backend with no program to miss, or one it finds. It answers for this host
   * alone and says nothing about a sign-in.
   *
   * Also asked by the agents channel each time it sends an agent record's row,
   * which reads `unavailable` with a `program` alert while this names one.
   */
  missingProgram?(): string | undefined;

  /**
   * What a person is told installs the program `missingProgram` names: an
   * install line, or the vendor's page.
   *
   * Only shown, never run, so it may come from a record its owner can edit.
   * Absent, or nothing, is a sentence that says to install the program or put
   * its folder on the daemon's PATH.
   */
  installHint?(): string | undefined;

  /**
   * The vendor's own line that installs the missing program on this host, and
   * a way to run it once, while `missingProgram` names one.
   *
   * Only a line the backend ships may be answered here, never one its record
   * holds, because a record's text is its owner's to edit and running it would
   * run any command an owner wrote. The agents channel offers it as the
   * `install` operation, for `config:change` alone, and checks the record again
   * after a run. Absent, or nothing, offers no install.
   */
  installer?(): AgentInstaller | undefined;

  /**
   * The sign-in the program's shipped row names, while the program is found:
   * the program, the row's arguments, and what the sign-in prints and reads.
   *
   * Only a login a backend ships may be answered here, never one its record
   * holds, for the reason `installer` gives. The agents channel offers it as
   * the `login` operation, for `config:change` alone, runs it in a terminal
   * the caller owns, and offers `loginCode` while it reads a code. Absent, or
   * nothing, offers no login.
   */
  loginer?(): AgentLogin | undefined;

  /**
   * The verification the program's account waits on, from the shipped row,
   * while the program is found.
   *
   * The agents channel shows a `verify` alert while `pending` names one, and
   * offers the `verify` operation, for `config:change` alone, which reads the
   * page again and answers it. A backend whose verification moves calls its
   * `probeChanged` listeners, which also send the row again. Absent, or
   * nothing, shows no verification.
   */
  verifier?(): AgentVerifier | undefined;

  /**
   * Whether the account the program's shipped login signs in is signed in,
   * while the row names a login and the program is found.
   *
   * The agents channel writes it on the row as `signIn` and offers `verify`
   * only while it is `verify`. It notes a sign-in's end through `note`. A
   * backend whose state moves calls its `probeChanged` listeners, which also
   * send the row again. Absent, or nothing, carries no `signIn`.
   */
  signIn?(): AgentSignIn | undefined;

  /**
   * A sign-out of the daemon user's own sign-in, while the program's kept
   * `initialize` answer says it takes ACP `logout`.
   *
   * The agents channel offers it as the `logout` operation, for
   * `config:change` alone, only while `signIn` is `ready` or `verify`, and
   * checks the agent again after a run. It signs out the daemon user's own
   * sign-in, never a connector's profile. Absent, or nothing, offers no
   * sign-out.
   */
  signOut?(): AgentSignOut | undefined;

  /**
   * Call `onChange` when what `probe` answers may have changed, such as a file
   * written into a folder the backend reads.
   *
   * Asked once, after the first answer. The host probes again on each call and
   * keeps the last answer. The function it returns stops the calls, and the
   * host calls it when it closes and when a fold removes the backend.
   */
  probeChanged?(onChange: () => void): () => void;

  /**
   * The directories this backend will work in.
   *
   * The host's answer to "may this client read that file": a resource outside
   * every backend's directories is refused, because a host that served the
   * whole filesystem is one that anybody who can reach the port can read
   * `~/.ssh` through.
   *
   * Left out means this backend claims no directories, and contributes
   * nothing to what may be browsed.
   */
  directories?(): string[];

  /**
   * Sessions this backend already has. Ordering is the host's business.
   *
   * `machines` is where this backend has kept sessions, one entry per machine,
   * and absent when it has kept none. A backend whose own program runs inside a
   * machine lists there, through the port it is handed; the host builds each
   * entry from the sessions it recorded, as `delete` is handed a machine.
   *
   * `host` says whether a kept session ran on this host. It is true with no
   * `machines`, where no kept session places this backend and its listing is
   * the host's alone, and when a kept session ran here beside the machines;
   * false when every kept session ran in a machine. A backend that ignores
   * both answers as it always did.
   */
  list?(machines?: SessionMachine[], host?: boolean): Promise<Listed[]>;

  /**
   * This backend's row for one session, read without listing the rest.
   *
   * What a client opening a row the host does not hold costs without it: a
   * session written to disk after the last listing. `list` answers that by
   * reading every transcript on the machine, for one id - and on a machine
   * with a few thousand of them that is the difference between a window
   * opening and a window waiting. The host asks it about a session its record
   * names this backend for, alone; a session no record names is found through
   * a listing.
   *
   * `id` is the one the host holds a session under, which is the id in the row
   * `list` would have answered, and `undefined` is a real answer: this backend
   * has no such session. Left out is a backend whose store cannot be asked
   * about one session, and the host falls back to listing for it.
   *
   * `at` is where the host recorded the session as working, when it recorded
   * a folder: `workingDirectory` is a path, not a `file://` URI. A backend
   * looks there first, and in the paths it serves after, so a session that
   * ran in a subfolder or a worktree is still found. Absent, or without a
   * folder, is a session the host knows no folder for.
   */
  find?(id: string, at?: SessionAt): Promise<Listed | undefined>;

  /**
   * Remove this backend's own copy of a session, and nothing else.
   *
   * What makes a delete a delete: without it the host forgets a session and
   * the next listing offers it again, so a client is told a thing is gone and
   * finds it in the same list a moment later. `id` is this backend's id for
   * the session and `directory` the one it ran in, the pair `list` answered the
   * row with.
   *
   * Called after a running session's backend has stopped, never while one
   * still writes the transcript it keeps, and for a row the daemon only lists
   * as well as one it is holding.
   *
   * `directory` is what `list` answered that row with, and `undefined` is a
   * real answer: cofold's `list` carries no workspace for a session that ran
   * nowhere. A backend that needs the folder answers with every project
   * directory rather than the daemon's own cwd - which is what the Claude SDK
   * does when `dir` is left out, the same scope its `list` reads.
   *
   * Resolving means the copy is gone or was never there: a session deleted
   * twice is deleted, and a store that has nothing for the id is not a
   * failure. Anything else rejects, and the client is told - a delete that
   * silently failed is the bug this exists for.
   *
   * Left out is a backend whose store cannot delete, which the host says once
   * per provider rather than refusing the delete over: refusing would leave a
   * running session nobody can close.
   *
   * Spelled as it may also be `undefined` because a backend whose ability to
   * delete is the server's answer rather than its own spells it as a getter
   * over that answer: ACP's server advertises `session/delete` in its
   * handshake, so ACP's delete reads the handshake at the delete while none has
   * been read, and is absent once one said the server keeps its sessions. The
   * host reads this property once per delete, so what it finds is the answer
   * as of then.
   *
   * `machine` is where a session that asked for a computer ran, and absent for
   * one that ran on this host. A backend that runs its server in the machine
   * deletes through that machine: a port that answers no such machine is a
   * conversation gone with it, and one that throws is a delete that did not
   * happen.
   */
  delete?: ((id: string, directory: string | undefined, machine?: SessionMachine) => Promise<void>) | undefined;

  /**
   * Where this backend keeps its own record of a session, if it keeps one.
   *
   * What the window's "open session state file" opens and what a "collect
   * logs" request copies in beside the host's own. `id` is this backend's id
   * for the session and `directory` the one it ran in; undefined means there
   * is no such file, which is a real answer for a backend that writes none.
   */
  stateFile?(id: string, directory: string): string | undefined;

  /**
   * Endpoints worth probing when the network is in question.
   *
   * Listed on the window's network diagnostics, which fetches each and
   * compares the status with `expectedStatus` (200 when absent) and the body
   * with `expectedContent`. A backend that reaches nothing lists none.
   */
  endpoints?(): Endpoint[];

  /**
   * One past session's turns, read without starting anything.
   *
   * What makes a catalogue row openable: the host serves it from here, and
   * starts nothing until somebody sends a turn to it. Undefined means this
   * backend has no such session.
   *
   * A `WireTurn` rather than a `Bag[]`: everything around the parts is checked
   * here, and each part is checked where it is built - a part is assembled by
   * mutation as an agent talks, so the literal is what can be held to a shape
   * and the variable after it cannot. This was a `Bag[]`, and inside it a
   * rebuilt transcript wrote a tool-call `status` that is not one of the
   * seven, left off three fields the completed state requires, and gave its
   * content blocks no `type`.
   *
   * `at` is the session's recorded folder, as `find` is handed it.
   *
   * `outputs` is what the host keeps for the chat this conversation is, where
   * it keeps anything. A transcript holds what the model was sent and not what
   * a client was shown, so a backend that kept an output while the call ran
   * names it on the call read back, and the call shows its terminal again.
   *
   * `kept` reads back the reference the host kept a content under, by the call
   * or part and the content's place that `storeToolResultResource` was handed,
   * and nothing for content kept nowhere: a part read back names the bytes by
   * the reference it named them by live, as VS Code's replay names a call's
   * resources by what its session's database holds.
   * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/copilot/mapSessionEvents.ts#L617-L623
   */
  transcript?(
    id: string,
    at?: SessionAt,
    outputs?: TerminalOutputs,
    kept?: (toolCallId: string, ordinal: number) => Promise<ContentRef | undefined>,
  ): Promise<WireTurn<Turn>[] | undefined>;

  /**
   * Read a recorded transcript identity back as the caller turn that began it.
   *
   * Opt-in: native transcript ids remain unchanged by default. A backend that
   * opts in must accept the caller ids in restored seeds and fork points; the
   * host's existing recorded native ids still anchor local turns. Unmatched
   * entries remain separate rather than being guessed to be steering messages.
   */
  transcriptTurnIds?: 'recorded';

  /**
   * The worker chats one past session holds, read without starting anything.
   *
   * What makes a restored session's worker chats openable again: the host
   * serves each of them read-only from here, and lists them on the session's
   * catalogue with the tool call that spawned each as the origin. Undefined
   * means this backend keeps no such record, which is a real answer.
   *
   * `turns` is the session's own transcript, which the host has already read
   * to serve the chat: handed over so a backend that needs it to resolve a
   * worker's link does not read the same file a second time.
   *
   * `at` is the session's recorded folder, as `find` is handed it.
   */
  subagents?(id: string, turns?: WireTurn<Turn>[], at?: SessionAt): Promise<RestoredSubagent[] | undefined>;

  /**
   * Write a conversation this host did not run, before the session it belongs
   * to starts.
   *
   * A client that already has a conversation imports it into a session this
   * host creates. The backend writes the turns in its own record under
   * `uri`, and the `create` that follows continues them. An agent with no way
   * to write its own history leaves this out, and the host then refuses an
   * import for it.
   */
  importConversation?(imported: ImportedConversation): Promise<void> | void;

  /**
   * Start one.
   *
   * A backend with a step to make before the session can be answered for,
   * a fork's copy or a truncation's cut of the conversation it resumes, the
   * earlier turns of a resumed conversation read from its own record, or the
   * server opened whose offers the session's first state carries, answers a
   * promise of the session, which settles once that step is made:
   * the host answers the request that asked for the session when it settles,
   * and a rejection is that request's failure, as VS Code's agent provisions
   * a fork inside the `createChat` that asked for it.
   * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/agentService.ts#L7132-L7132
   */
  create(start: Start): Started;
}

/** One endpoint a backend suggests probing. */
export interface Endpoint {
  name: string;
  url: string;
  /** The status a probe treats as success; 200 when left off. */
  expectedStatus?: number;
  /** Text the body is expected to carry, when it is read at all. */
  expectedContent?: string;
}

/**
 * How one run of an agent's install ended: whether the line exited with 0, its
 * exit code where it had one, and the end of what it wrote, with every
 * credential value replaced.
 */
export interface AgentInstall {
  ok: boolean;
  exitCode: number | null;
  output: string;
}

/**
 * How one program signs in, as a shipped row names it.
 *
 * Nothing in it is guessed from a program's output: a row names it only after
 * its program's own sign-in was read. `link` says the program prints a sign-in
 * link, and which hosts that link may be at; a URL at any other host is never
 * offered. `code` says the program then reads one line, a code the sign-in
 * page shows. A row with neither is a plain terminal sign-in.
 */
export interface AgentLoginShape {
  /** The arguments that run the program's sign-in and nothing else, such as `['acp', '--login']`. */
  args: string[];
  /** The program prints an `https:` sign-in link at one of these hosts, each a whole host name. */
  link?: { hosts: string[] };
  /** The program reads one line on its input, the code the sign-in page shows. */
  code?: boolean;
}

/** One agent's sign-in, which nothing runs but a person's request. */
export interface AgentLogin extends AgentLoginShape {
  /** The program, absolute, as it was found on the PATH the agent's sessions run with. */
  program: string;
  /** The variables it runs with, over the host's child environment allowlist. Their credential values are replaced wherever its output is shown. */
  env?: Readonly<Record<string, string>>;
  /** Values replaced wherever its output is shown, beside the credentials of `env`, such as a record's keys. */
  secrets?: readonly string[];
}

/**
 * How a program says the account it signs in as waits on a verification, as a
 * shipped row names it: the arguments of a short command that prints the
 * verification page when it is needed and exits 0 when it is not, the hosts
 * that page may be at, and words its output holds when the page is one.
 */
export interface AgentVerificationShape {
  /** The arguments of a command that only reads, such as `['usage', '--json']`. */
  args: string[];
  /** The verification page is an `https:` link at one of these hosts, each a whole host name. */
  link: { hosts: string[] };
  /** Words the output holds, case folded, when the link in it is a verification page and not some other page. */
  says: string;
  /**
   * Words the output holds, case folded, when the program is not signed in,
   * such as agy's "Please sign in to view account usage". Absent, a read never
   * says the program is signed out.
   */
  signedOut?: string;
}

/**
 * Where an agent's sign-in stands: `required` once a check, a turn or a
 * sign-in failed because it is not signed in, `verify` while its account waits
 * on a verification, and `ready` once a sign-in, a check or a turn found
 * neither.
 */
export type AgentSignInState = 'required' | 'verify' | 'ready';

/**
 * An agent's sign-in state, and a way to note what a sign-in found.
 *
 * Asked by the agents channel each time it sends the agent's row. `state` is
 * nothing while nothing is known yet, as before the first check.
 */
export interface AgentSignIn {
  /** The last word on the sign-in, or nothing before the first. */
  state: AgentSignInState | undefined;
  /** Note what a sign-in run by the host found: `ready` when it exited 0, `required` when it failed. */
  note(state: 'required' | 'ready'): void;
}

/** A sign-out of the daemon user's own sign-in, which nothing runs but a person's request. */
export interface AgentSignOut {
  /**
   * Sign the program out once, and answer whether it did.
   *
   * Never rejects, and answers no program text: a failure is `{ ok: false }`
   * with a reason of this host's, `timed out`, `exited with code N`,
   * `could not start` or `refused`.
   */
  run(): Promise<AgentSignOutRead>;
}

/** What one sign-out answered: done, or why it did not, in this host's words. */
export type AgentSignOutRead = { ok: true } | { ok: false; reason: string };

/** What one read of a verification found. */
export interface AgentVerifyRead {
  /** The page to verify the account on, at a host the row names, while the account still waits. */
  link?: string;
  /** Whether the command exited 0, which says the account waits on nothing. */
  verified: boolean;
}

/**
 * The verification an agent's program asked for, and a way to ask it again.
 *
 * Asked by the agents channel each time it sends the agent's row, which shows
 * a `verify` alert while `pending` names a sentence. The link is never kept
 * here and never on the row: `read` asks the program again, and only the
 * `verify` operation answers what it finds.
 */
export interface AgentVerifier {
  /** The sentence the alert says, while the program last said its account waits on a verification. */
  pending: string | undefined;
  /** Run the row's command once more. Never rejects: what could not be read is `{ verified: false }` with no link. */
  read(): Promise<AgentVerifyRead>;
}

/** The line an agent's install runs, and the run itself, which nothing calls but a person's request. */
export interface AgentInstaller {
  /** The vendor's line, as the operation's answer and a client show it. */
  line: string;
  /**
   * The variables the line runs with, over the host's child environment
   * allowlist, when the host runs it in a terminal of its own. Their
   * credential values are replaced wherever the output is shown.
   */
  env?: Readonly<Record<string, string>>;
  /** Values replaced wherever the output is shown, beside the credentials of `env`, such as a record's keys. */
  secrets?: readonly string[];
  /**
   * Run the line once on this host, for a host with no terminal to run it in.
   * Never rejects: a failure is an answer with `ok: false`.
   */
  run(): Promise<AgentInstall>;
}
