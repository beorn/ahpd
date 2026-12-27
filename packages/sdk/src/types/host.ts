/** The protocol server: channels, subscriptions and requests. */

import type { ConversationStore } from './conversations.js';
import type { ServedList } from './lists.js';
import type { AnnotationsAction, AnnotationsState, ProjectInfo, ToolDefinition, ToolResultContent } from '@microsoft/agent-host-protocol';
import type { LogLevel } from '../log.js';
import type { OnWire } from './wire.js';
import type { Agent, BoundTool, ConfiguredMcpServer, ToolDisplay, ToolEffects } from './agent.js';
import type { ToolsServers } from '../tools/server.js';
import type { HostHandlers } from './events.js';
import type { ResourceProvider, ResourceStore } from './resources.js';
import type { Grant, Principal, Users } from './users.js';
import type { HabInstance } from '../access/actor.js';
import type { CommandTerminal, TerminalStore } from './terminals.js';
import type { Shells } from './shells.js';
import type { RemovalTimings, WorktreeRemovalStore } from '../host/worktreeremovals.js';
import type { CreatedModelOptions } from '../tools/modeloptions.js';
import type { AcquireKeepAwake } from '../host/keepawake.js';
import type { CallMovable, ChatBackgroundTasks } from './background.js';
import type { ChangesetOperationContribution, ChangesetSource } from './changes.js';
import type { Worktrees } from './worktrees.js';
import type { PullRequests } from './github.js';
import type { AutomationStore } from './automations.js';
import type { EnablementStore } from '../plugins/enablement.js';
import type { ChatPreamble, GrantEntry, PluginConnects, PluginStarts, PluginTriggers, ProviderConfiguration, ServedBindings, ServedCanvases, ServedChannel, ServedMethod, ServedPlan, ServedSessionMeta } from './plugin.js';
import type { ConnectorRef, ServedAdapter } from './connectors.js';
import type { AgentOwner, ServedEngine } from './agents.js';
import type { ServedTunnelKind } from './tunnels.js';
import type { ConnectorsChannel } from '../connectors/channel.js';
import type { SessionStore } from './sessions.js';
import type { SessionTokenHolder } from '../session-tokens.js';
import type { ComputerPort, HandedAgent, NestedStart, NestedStarted } from './computers.js';
import type { ContainerPort } from './containers.js';
import type { ClientPlugins } from './clientplugins.js';
import type { Owner, Usage } from './usage.js';
import type { MinuteMeter } from '../usage/minute.js';
import type { Policies } from './policies.js';
import type { PayOrder } from '../usage/charge.js';
import type { RecordStore } from './records.js';
import type { Vault } from './vault.js';
import type { ChatWorkspace } from '../host/chatworkspace.js';
import type { Peer, Request, Defer } from './rpc.js';
import type { ManagedSettingsPermissions } from './permissions.js';
import type { SessionSandboxPolicy } from './sandbox.js';
import type { Opened, Silent } from './listen.js';
import type { Summary } from './catalog.js';
import type { Bag } from './common.js';
import type { SessionConfigAnswerer } from './completions.js';
import type { ShellEnv } from '../machines/shellenv.js';
import type { ArtifactIntegrationStorage } from './artifactintegrations.js';
import type { ArtifactModel } from '../host/artifactintegrations.js';
import type { CommandSplitter } from '../access/commandautoapprover.js';
import type { Catalogs } from '../i18n.js';

/**
 * What a host can say about a directory beyond its path.
 *
 * Injected rather than built in. The answers come from outside the protocol -
 * a project and a branch are `git` subprocesses, and `git` is a binary that
 * may not be installed - and a host embedded in something that already knows
 * them should not have them read a second time. A host given none says
 * nothing past the path: no project, as VS Code's agents report none where
 * git cannot place a folder.
 */
export interface DirectoryFacts {
  /**
   * What is known about a directory now, as the session's `_meta`.
   *
   * Synchronous and cheap, because it is asked for every description of every
   * session - a catalogue of a hundred rows asks a hundred times. Anything
   * that has to be fetched is fetched by `refresh` and cached here.
   *
   * The keys are the protocol's: `git` is the well-known one, and anything of
   * an implementation's own belongs under a namespace.
   */
  meta(dir: string): Record<string, unknown> | undefined;
  /**
   * The project a directory's sessions are in, as a session's `project`: the
   * repository it is in, named as VS Code's agents name it, or nothing where
   * there is none.
   *
   * Synchronous for the reason `meta` is, and read from what `refresh` or
   * `refreshProject` found.
   * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/copilot/copilotGitProject.ts#L18-L30
   */
  project?(dir: string): ProjectInfo | undefined;
  /**
   * Read the project alone of a directory not read yet, answering whether it
   * moved; one read already keeps its project until `refresh`.
   *
   * Asked when a session is made in a directory, so it is announced with its
   * project, as VS Code's host resolves a new session's project and nothing
   * else of its folder before announcing it.
   */
  refreshProject?(dir: string): Promise<boolean>;
  /**
   * Look again, answering whether anything actually moved.
   *
   * Asked once per served directory at startup and again whenever a turn
   * ends. Only a true answer reaches a client, so a directory that has not
   * changed costs nothing but the look. A `baseRef` is the full ref a
   * session's Branch Changes compares against, handed over so commits ahead
   * are counted against it rather than the branch's upstream.
   */
  refresh?(dir: string, baseRef?: string): Promise<boolean>;
  /**
   * The repository roots of the immediate subfolders of `dir`, at most
   * `limit`, or none where `dir` is itself in a repository.
   *
   * One level only: a folder that is not a repository is looked into as VS
   * Code's host looks into it, and nothing deeper.
   * https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentHostGitStateService.ts#L876-L890
   */
  nestedRepositories?(dir: string, limit: number): Promise<string[]>;
  /**
   * The root of the repository `dir` is in - `dir` itself where it is the
   * root, or the folder above it where `dir` is inside one - or nothing where
   * it is in no repository.
   *
   * Asked once for each folder of a session, so a window can name the folder's
   * repository, and so a folder whose root is above it is known for one.
   * https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentHostGitStateService.ts#L1093-L1133
   */
  repositoryRoot?(dir: string): Promise<string | undefined>;
}

/** The files under a working directory, as a listing answers them. */
export interface WorkspaceFilesResult {
  /** Every file listed, as an absolute path. */
  files: string[];
  /** Whether the listing stopped short of every file there is. */
  isTruncated: boolean;
}

/**
 * The files under a session's working directories, which `@` and a `#` on its
 * way to a file complete against.
 *
 * Injected rather than built in, for the reason `DirectoryFacts` is: VS Code's
 * agent host lists them with ripgrep, a binary that may not be installed. A
 * host given none offers no file in its completions.
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/agentHostWorkspaceFiles.ts
 */
export interface WorkspaceFiles {
  /** The files under `dir`; concurrent calls for one directory share one listing. */
  getFiles(dir: string): Promise<WorkspaceFilesResult>;
  /** Stop every listing still running, as the host closes. */
  close?(): void;
}

/*
 * `ResourceStore` and `TerminalStore` are declared in the concept files that
 * describe what they are - `resources.ts` and `terminals.ts` - rather than
 * here, because a backend is handed both through `Start` and a type that lives
 * beside `HostOptions` made `types/agent.ts` import from this file and back.
 * They are re-exported because `HostOptions` names them and callers have
 * always reached them here.
 */
export type { ResourceProvider, ResourceStore } from './resources.js';
export type { TerminalStore } from './terminals.js';

/** A host that joined this one, as the registry of joins holds it. */
export interface JoinedNode {
  /** The node's name, as `ahpd node add` minted its token. */
  id: string;
  /**
   * The folder the node said its sessions start in.
   *
   * A path on the node, which is not a path here: it is handed over as the
   * folder the host inside works in, so this host's own folder never reaches it.
   */
  workdir: string;
}

/** A node that dialled this host, or one that stopped being connected. */
export type NodeChange =
  | { id: string; joined: true; workdir: string }
  | { id: string; joined: false };

/**
 * The hosts that joined this one, and how a session reaches one.
 *
 * Read-only for a plugin: adding, verifying and removing a node is the node
 * commands' work, since a token is shown once and a node's name is not a
 * plugin's to choose. What a plugin does here is list the nodes as machines
 * and start a session in one.
 */
export interface NodeRegistry {
  /** The nodes connected now, in the order they dialled. */
  joined(): JoinedNode[];
  /**
   * The socket a session in a named node runs on, or `undefined` for an id
   * this registry does not serve.
   *
   * An id it does serve that has not dialled is a session that cannot start,
   * so the answer is a refusal rather than `undefined`.
   */
  connect(id: string, asked: NestedStart): Promise<NestedStarted | undefined>;
  /** Called on each join and each departure, until the handle is closed. */
  watch(onChange: (change: NodeChange) => void): { close(): void };
}

/**
 * One open connection, as an operator reads it.
 *
 * The socket number is the listener's, so two sockets of one client id during
 * a reconnect are two of these rather than one. Everything but `socket` and
 * the two claims is what the connection itself said at `initialize`.
 */
export interface ConnectedClient {
  /** The number the listener gave its socket, the one `Tap` reports its frames under. */
  socket?: number;
  /** The identifier the client gave at `initialize`. */
  clientId: string;
  /** The name the client last said for itself, when it said one. */
  name?: string;
  /** The version the client said for itself in `clientInfo`, when it said one. */
  clientVersion?: string;
  /** The title the client said for itself in `clientInfo`, when it said one. */
  clientTitle?: string;
  /** The names of the capabilities the client declared at `initialize`. */
  capabilities?: string[];
  /** The remote address the listener reported for the socket. */
  address?: string;
  /** The `X-Forwarded-For` claim the request carried, kept as sent and never trusted. */
  forwardedFor?: string;
  /** The `User-Agent` claim the request carried, kept as sent and never trusted. */
  userAgent?: string;
  /** The `Origin` claim the request carried, kept as sent and never trusted. */
  origin?: string;
  /** The path the socket's URL opened on, with no query. */
  path?: string;
  /** The node whose own token admitted it, on the join path. */
  node?: string;
  /** The protocol version this connection agreed on at `initialize`. */
  protocolVersion?: string;
  /** The BCP 47 tag the client sent, when it sent one. */
  locale?: string;
  /** The person this connection signed in as, when it did. */
  principal?: Principal;
  /** Whether this socket arrived on the deployment's own connection token. */
  root?: boolean;
  /** When the sign-in runs out, when the client said. */
  principalUntil?: number;
  /** The protected resources this connection pushed a token for, each once. */
  authenticated?: string[];
  /** The sessions this client is present in, by URI. */
  sessions?: string[];
  /** The bytes the wire still holds for this client, when its peer can say. */
  queuedBytes?: number;
  /** The most the wire may hold for this client, in bytes. */
  queueLimit?: number;
  /** The channels this client subscribed to, each by the host's own channel. */
  subscriptions: string[];
  /** When the connection was accepted, as a wall-clock millisecond. */
  connectedAt: number;
  /** When the client last sent `ping`, as a wall-clock millisecond. */
  lastPing?: number;
  /** How the client last introduced itself on this socket: `initialize`, or `reconnect` to resume. */
  arrival?: 'initialize' | 'reconnect';
  /** How many of its requests the host refused, counted from one. */
  refused?: number;
}

/** A connection that opened, or one that closed. */
export type ClientChange =
  | { socket: number; joined: true }
  | { socket: number; joined: false };

/**
 * The clients this host serves, as a live list.
 *
 * The rows exist while their sockets do, so a reader is sent an arrival and a
 * departure rather than a stored list that could fall behind. Reading is one
 * grant and dropping is another: a socket is the door's to admit and the
 * host's to end, and nothing else about a connection is a caller's to change.
 */
export interface ClientRegistry {
  /** One entry for each open connection, in the order they were accepted. */
  connected(): ConnectedClient[];
  /** Called on each arrival and each departure, until the handle is closed. */
  watch(onChange: (change: ClientChange) => void): { close(): void };
  /**
   * Close the connection on this socket, and answer whether the registry held one.
   *
   * A drop is not a ban: the client may connect again at once, and is a new
   * row, because a row's id is the socket's number and not its client id.
   */
  drop(socket: number): boolean;
}

/**
 * How a node asks its hub whether the sender of relayed work still stands.
 *
 * A node cannot read the person behind a queued or steering message the hub
 * relayed, because the sender it sees is the hub itself. It asks the hub
 * before the message starts, and holds the message while no answer comes.
 */
export interface StandingCheck {
  /** Delays before each ask. An empty list checks once immediately. Default [0, 250, 1000]. */
  askAfterMs?: readonly number[] | undefined;
  /** How long one ask may take before the hub is taken as silent. Default 2000. */
  askLimitMs?: number | undefined;
  /** When a held message is drained again. Default [30000, 120000]. */
  drainAfterMs?: readonly number[] | undefined;
}

/** How to construct a host. */
/** Where a resource's comments are kept: the protocol's annotations state, one per resource URI. */
export interface ResourceAnnotationsStore {
  read(resource: string): AnnotationsState | undefined;
  write(resource: string, state: AnnotationsState): void;
  /** Every resource with comments kept, so a session can list the ones under its folders. */
  list?(): string[];
}

export interface HostOptions {
  /**
   * The directory whose sessions this host serves, on the machine it runs on.
   *
   * Also the catalogue's scope: sessions outside it are neither listed nor
   * openable.
   */
  path: string;
  /**
   * What this host is called, for the work nobody started as themselves.
   *
   * A root connection is the host rather than a person, and the owner such a
   * session records is `root:<hostName>` - which is only a name a reader can
   * act on if the host part is one somebody knows this box by. The daemon
   * passes the machine's hostname; left out, the owner reads `root:host`.
   */
  hostName?: string;
  /**
   * The backends this host serves.
   *
   * At least one, and each with a `provider` no other has. The first is what
   * a client gets when it names none - which is the ordinary case, since a
   * client that has read the root channel names one and one that has not
   * cannot.
   *
   * Nothing in the host knows what any of them are. `claude()` is one that
   * ships with it; anything satisfying `Agent` is another.
   */
  agents: Agent[];
  /**
   * The spec of the plugin that registered each agent, by provider.
   *
   * What a host inside a machine is asked to load for a session of that agent
   * that runs nested. `foldHostOptions`
   * writes it; an agent handed over directly, not through a plugin, has no
   * entry, and a session of it cannot run nested.
   */
  agentPlugins?: Record<string, string>;
  /**
   * The start entry of the plugin that registered each agent, by provider.
   *
   * Read for the grants a placed session needs: an agent whose `placeSession`
   * answers a trusted folder needs `session:trust` on this entry. An agent
   * handed over directly has no entry, so it may not trust a folder.
   */
  agentStarts?: Record<string, PluginStarts>;
  /**
   * The plugin and the record of an agent made from a record, by provider.
   *
   * What a host inside a machine is started with for a session of that agent
   * that runs nested, since no plugin registered the agent itself. Read at each
   * start, so the record is the one the host serves then. Answers nothing for
   * an id no record holds.
   */
  handedAgent?(provider: string): Promise<HandedAgent | undefined>;
  /**
   * The files a client may read, and complete an `@` into.
   *
   * Left out, no `resource*` command is served. `fileResources()` is the one
   * that ships with this package. The daemon passes the declared roots.
   */
  resources?: ResourceStore;
  /**
   * Other URI schemes this host serves itself, by scheme.
   *
   * `file:` is `resources` above and everything else is here: a `computer:`
   * whose bytes come from somewhere that is not a filesystem, or any scheme a
   * plugin owns. A resource command is routed by the scheme in the URI, so a
   * provider is reached only for URIs that name it.
   *
   * The order of authority, for a URI that several things could claim: a URI a
   * connected client published is relayed to that client before any of this is
   * consulted, then a registered scheme goes to its provider, then `file:` goes
   * to `resources`, and a scheme nobody serves answers with what
   * `fileResources()` says about a foreign scheme.
   */
  resourceProviders?: Record<string, ResourceProvider>;
  /**
   * The grants plugins and the daemon registered, by subject.
   *
   * The fold fills this from `registerGrants`. It is the list a client draws a
   * role editor from, `ahpd.grants`, and it gives nothing to anybody: a
   * registration says an operation exists, and an operator still writes the
   * role that holds it. The groups are kept out of it deliberately - they come
   * from the subject's own entry, so a registration cannot change what the
   * access check answers.
   */
  grants?: Record<string, GrantEntry>;
  /**
   * The channels plugins serve, by `x-` scheme in lowercase.
   *
   * The fold fills this from `registerChannel`. A subscribe to a URI on one of
   * these schemes is answered by its channel, and the host sets each entry's
   * `publish` and `subscribers` when it is created.
   */
  channels?: Record<string, ServedChannel>;
  /**
   * The adapters the plugins offer, by name.
   *
   * The fold fills this from `registerAdapter`, and one name is one adapter: a
   * second plugin registering it is reported and loses that adapter alone. A
   * client draws a form from each adapter's `schema`, and a connector whose
   * adapter is not here cannot be opened.
   */
  adapters?: Record<string, ServedAdapter>;
  /**
   * The engines the plugins offer, by name.
   *
   * The fold fills this from `registerEngine`, and one name is one engine: a
   * second plugin registering it is reported and loses that engine alone. A
   * stored record whose `engine` is not here is served as `unavailable`.
   */
  engines?: Record<string, ServedEngine>;
  /**
   * The kinds of tunnel the plugins offer, by name.
   *
   * The fold fills this from `registerTunnelKind`, and one name is one kind: a
   * second plugin registering it is reported and loses that kind alone. The
   * host asks each kind for its system tunnel and calls its handlers for a
   * stored record; a record whose kind is not here cannot be started.
   */
  tunnelKinds?: Record<string, ServedTunnelKind>;
  /**
   * The lists the plugins declare, by name, each with its kinds.
   *
   * The fold fills this from `registerList` and `registerKind`: every
   * declaration of one name joins, and a kind joins the list its `channel`
   * names. The host serves each as a channel and keeps none of its rows.
   */
  lists?: Record<string, ServedList>;
  /**
   * Whose each agent is, by its id, as the last read of its record found it.
   *
   * An id with no entry is not a record: the daemon's own agent, or one a
   * plugin registered, and so a host agent. Read through a function because
   * the records are listed while the host runs, and through the daemon's
   * channel because it is the one that reads them.
   *
   * A caller is told only the agents it may use, decided from this - a host
   * agent takes `session:write`, a team's agent a membership of that team, and
   * a person's agent that person. Left out, every agent is the daemon's own.
   */
  agentOwners?: () => ReadonlyMap<string, AgentOwner | undefined>;
  /**
   * The ids of the agents whose record says they are off, as of the last read.
   *
   * A disabled agent is not in the root's agent list, and the host refuses it a
   * new session, a new chat, a chat move and a new turn, as VS Code's host does
   * with `_isAgentDisabledOnHost`. Its sessions keep their history and take a
   * message again once the record is on. Left out, every agent is on.
   */
  disabledAgents?: () => ReadonlySet<string>;
  /**
   * The ids of the agents whose record says they are paused, as of the last
   * read.
   *
   * A paused agent is opened and served, so its sessions keep their history
   * and its alerts show. It is left out of the root's agent list, and the host
   * refuses it a new session, a new chat, a chat move and a new turn with
   * `<id> is paused.`, which is what a caller is told rather than the sentence
   * a disabled agent hears. Left out, no agent is paused.
   */
  pausedAgents?: () => ReadonlySet<string>;
  /**
   * The connectors this host serves, as a session's bindings are checked.
   *
   * `refs` answers every stored connector's id, adapter and owner as of the
   * last read of the store - the same listing an automation's save is checked
   * against. A start whose `connectors` key names one that is not there, or
   * one its owner may not read, is refused.
   *
   * `run` is what an action tool calls, under the live checks the channel
   * makes: the connector is open, the action is one its adapter declares, and
   * the session's owner may read it.
   *
   * Left out, this host serves no connector: a start is checked against none
   * and no action tool is built, which is the answer for an embedder with no
   * connectors store.
   */
  connectors?: {
    /** Every stored connector, as a binding is checked against it. */
    refs: () => readonly ConnectorRef[];
    /** Run one action on one open connector for one reader. */
    run: ConnectorsChannel['run'];
  };
  /**
   * The plugin that draws a session's Plan call, if one does.
   *
   * The fold fills this from `registerPlan`, and one plugin holds it: a turn
   * shows one Plan call. The host sets `changed` on it when it is created, and
   * without one each backend draws the call from its own list.
   */
  plan?: ServedPlan;
  /**
   * The keys plugins add to a session's `_meta`, one entry per plugin.
   *
   * The fold fills this from `registerSessionMeta`, and `metaOf` composes every
   * key into the map a snapshot and `session/metaChanged` carry. The host sets
   * each entry's `changed` when it is created.
   */
  sessionMeta?: ServedSessionMeta[];
  /**
   * The bindings plugins answer for a session, one entry per plugin.
   *
   * The fold fills this from `registerBindings`, and the host asks each reader
   * when it builds a session's tool list and when it runs a call. The session's
   * own `connectors` key goes over them, so a key the session was started with
   * wins a shared alias.
   */
  bindings?: ServedBindings[];
  /**
   * The `x-` commands the daemon and plugins serve, by name.
   *
   * The daemon passes its own here, and the fold adds each plugin's from
   * `registerMethod`. A request no protocol handler holds is answered by the
   * one its name keys, after the gate asks for its grant.
   */
  methods?: Record<string, ServedMethod>;
  /**
   * How to open a shell.
   *
   * Left out, no terminal can be created. `shellTerminals()` is the one that
   * ships with this package, and the daemon uses it.
   */
  terminals?: TerminalStore;
  /**
   * Where the file changes a session made come from.
   *
   * Left out, no session advertises a changeset and the changes screen is
   * honestly empty rather than emptily wrong. `gitChanges()` is the one that
   * ships with this package, and the daemon uses it.
   */
  changes?: ChangesetSource;
  /**
   * Changeset operations beside the source's own, one feature area each, as
   * VS Code registers a changeset operation contribution: every changeset a
   * session holds advertises the operations each offers after the source's,
   * and an invocation of one runs its handler. The fold fills this from
   * `registerChangesetOperations`.
   * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/agentHostChangesetOperationService.ts#L88-L118
   */
  changesetOperations?: ChangesetOperationContribution[];
  /**
   * What this host can say about the directories it serves.
   *
   * Left out, sessions carry no project and no git facts. `gitBranches()` is
   * the one that ships with this package, and the daemon uses it.
   */
  directories?: DirectoryFacts;
  /**
   * The files a session's working directories hold, which `@` completes.
   *
   * Left out, no completion offers a file. `ripgrepFiles()` is the one that
   * ships with this package, and the daemon uses it.
   */
  workspaceFiles?: WorkspaceFiles;
  /**
   * Whether a session can be given a working tree of its own.
   *
   * Left out, every session runs in the folder it was pointed at and this host
   * advertises no `isolation` - so a client draws no control for it, which is
   * the honest form of "not offered". `gitWorktrees()` is the one that ships
   * with this package, and the daemon uses it.
   *
   * The reason to wire it in: two agents in one repository is the ordinary
   * case for a sessions server, and without this they share a working tree.
   * The second turn's changeset then contains the first turn's edits, and
   * discarding a file discards somebody else's work.
   */
  worktrees?: Worktrees;
  /**
   * Where the worktree removals still to make are kept, so they outlive a
   * restart. Absent, they live as long as the host.
   */
  worktreeRemovals?: WorktreeRemovalStore;
  /** The queue's waits, which a test shortens. */
  worktreeRemovalTimings?: RemovalTimings;
  /**
   * An absolute folder every session tree goes under.
   *
   * With one, a session's worktree is `<root>/<repo>/<name>` rather than
   * `<repo>.worktrees/<name>` beside its repository. It is what a machine with many
   * repositories under one folder wants, and it is this host's own departure
   * from the reference, which fixes the location and offers no setting.
   *
   * Meaningless without `worktrees`: with no port there is no tree at all.
   */
  worktreesRoot?: string;
  /**
   * What GitHub knows about the branch a session is on.
   *
   * Left out, no session carries `_meta.github` and no backend advertises a
   * GitHub resource, so a client draws no pull request beside a branch and
   * asks nobody to sign in for one. `githubPullRequests()` is the one that
   * ships with this package, and the daemon uses it.
   */
  github?: PullRequests;
  /**
   * The people who may use this host, when there are any.
   *
   * Left out, there are none: the host advertises no sign-in resource, every
   * gate it has is inert, and the connection token is the whole of who may be
   * here - which is what every install that has not configured a directory
   * gets. `fileUsers()` is the one that ships, and the daemon uses it when the
   * configuration names a file.
   */
  users?: Users;
  /**
   * How much of the disk an admitted connection reaches.
   *
   * `full` is the whole disk for every connection. `controlled`, the default,
   * bounds a person to the folders their records name; root, a plugin and a
   * host with no `users` keep the whole disk.
   */
  fileAccess?: 'full' | 'controlled';
  /**
   * The automations this host offers.
   *
   * Left out, no `ahp-automations://` channel is advertised and all three
   * automation commands answer `-32601` - which is the right answer for a
   * daemon that runs the sessions somebody asks for and schedules nothing.
   * `memoryAutomations()` is the one that ships with this package: it holds
   * definitions, runs them when asked, and holds no clock.
   */
  automations?: AutomationStore;
  /**
   * Whether a customization is on, for every session or for one folder.
   *
   * Left out, only the session's own decision is kept, so a plugin a client
   * switches off for all sessions or in one folder comes back on at the next
   * session there - which is what every host had before this option and is
   * still the right answer for one embedded in a single session.
   * `memoryEnablement()` is the one that ships with this package: it holds the
   * decisions for the life of the process, and the daemon keeps the same
   * store over a file.
   */
  enablement?: EnablementStore;
  /**
   * What an automation that names no owner sees, `every` by default.
   *
   * An automation nobody made is nobody's work, so nothing there is a person's
   * to keep from it - which is every automation on a host with no people
   * directory, and the case this host was asked to be useful in. A deployment
   * that would rather they woke on nothing at all says `none`.
   */
  unownedAutomations?: 'every' | 'none';
  /**
   * Where the flags and configuration this host adds on top of a backend go.
   *
   * `memorySessions()` is the default and forgets them when the process ends,
   * which is right for a host embedded in something that outlives no restart
   * of its own. A daemon wants `fileSessions()`, or a restart silently
   * un-archives every session and marks every read one unread for everybody.
   */
  sessions?: SessionStore;
  /**
   * How a backend runs its process inside a named machine.
   *
   * Contributed by the plugin that owns the `computer:` scheme and handed to
   * every backend through `Start`, so a backend reaches a machine without
   * depending on the package that made it.
   */
  computers?: ComputerPort;
  /**
   * Where this host's model gateway answers on this host, as
   * `http://127.0.0.1:<port>`, or nothing while it serves no model API.
   *
   * Read at each nested start on a machine whose port says `modelGateway`: a
   * forward to such a machine reaches this address, and a start with nothing
   * here is refused in a sentence. Read per start because the address is known
   * once the listener is bound.
   */
  modelGatewayAt?(): string | undefined;
  /**
   * The hosts that joined this one, and the socket a session in one runs on.
   *
   * Taken from the registry the daemon keeps, so a plugin lists the nodes as
   * machines without knowing which hub it is on. Left out, this host is one no
   * node joined, and no plugin can offer one.
   */
  nodes?: NodeRegistry;
  /**
   * What a session does when the node it runs on restarts its `ahpd join`.
   *
   * `end`, the default, ends the session where it ran, with a sentence naming
   * the node, and the next turn resumes it by the inner host's id. `reconnect`
   * keeps the session and opens it again on the socket the node dials when it
   * comes back.
   */
  nodeRestart?: 'end' | 'reconnect';
  /**
   * How a node asks its hub whether the sender of a relayed queued or
   * steering message still stands.
   *
   * Left out, the defaults are the ones the daemon uses: ask at 0, 250 and
   * 1000 ms and take up to 2 s for each, and drain held work again after 30 s
   * and 120 s. A hub and its nodes update together: a node refuses work from
   * a hub that does not answer the check.
   */
  standingCheck?: StandingCheck;
  /**
   * How this host runs another host inside a container, and carries its frames.
   *
   * Contributed by the plugin that can reach Docker and the Dev Container CLI.
   * Present, this host serves `vscode/devContainers/*` and advertises
   * `_meta['vscode.devContainers']`, so a client offers its dev container flow
   * only where one can actually be made.
   */
  containers?: ContainerPort;
  /**
   * Where this host keeps what its work cost, and what a pool has been charged.
   *
   * Left out, nothing is kept and no total can be read. `fileUsage()` ships
   * with this package and the daemon uses it.
   */
  usage?: Usage;
  /**
   * Where the host's conversations are kept: each conversation's head, its
   * participants and its messages.
   *
   * The host serves its `conversation` agent only where this is set.
   * `memoryConversations()` ships with this package; the daemon hands it a
   * file store, and a plugin that keeps conversations in a database takes it
   * over with `registerConversations`.
   */
  conversations?: ConversationStore;
  /**
   * What each key used in this minute, which a `minute` limit reads.
   *
   * The same meter the usage store is given, made by the daemon, so the figures
   * a turn is checked against are the ones its records fill. Absent, a `minute`
   * limit reads zero and no turn is counted. It says nothing without a `usage`
   * port.
   */
  meter?: MinuteMeter;
  /**
   * Whether a turn leaves one record, or each of its reports leaves one.
   *
   * `turn`, the default, holds each running turn's last report and writes it
   * when the turn ends; `report` writes what each report added as it arrives, so
   * a turn that is still running is already billed for what it has spent - the
   * mode chose between.
   * It says nothing without a `usage` port.
   */
  usagePer?: 'turn' | 'report';
  /**
   * The tags of an agent and of a connector, which each usage record of work
   * that passed through it carries.
   *
   * Read as each record is written. Absent, records carry no tags. It says
   * nothing without a `usage` port.
   */
  usageTags?: {
    /** The tags of the agent with this id, empty when it has none. */
    agent(id: string): readonly string[];
    /** The tags of the connector with this id, empty when it has none or there is no such connector. */
    connector(id: string): readonly string[];
  };
  /**
   * The zone a day, a week and a month start in, as `Intl` names one.
   *
   * It is the zone the usage store cuts its days in, so the charge walk reads
   * its periods over the same days the store keeps. Absent is the system's own.
   */
  usageTimezone?: string;
  /**
   * Where this host keeps the policies that say who may use what.
   *
   * Left out, there is nothing to check and nothing a client may write.
   * `filePolicies()` ships with this package and the daemon uses it.
   */
  policies?: Policies;
  /**
   * Where this host keeps the secrets its work needs, by scoped name.
   *
   * Left out, a plugin that reads a secret is told the host has no vault rather
   * than handed nothing, whose own vault is
   * one plain JSON file in the configuration directory.
   */
  vault?: Vault;
  /**
   * Where each plugin keeps its own records, as named collections.
   *
   * Left out, a plugin that opens a collection is told the host has no record
   * store on its first call. `memoryRecords()` ships with this package.
   */
  records?: RecordStore;
  /**
   * Whether what the policies say is enforced.
   *
   * Off whatever the port holds, so a host that is handed a store still behaves
   * as it did before policies existed until somebody says otherwise. It says nothing without
   * a `policies` port, and it is never about a root connection, an automation or
   * a host with no users directory: those have no person to check.
   */
  policiesCheck?: boolean;
  /**
   * Which row of one scope pays first when several can, while the check runs.
   *
   * `ending` uses the row that ends soonest first, `regular` the rows with no
   * `until`, and `extra` the rows with one, the newest `from` first. Defaults
   * to `ending`.
   */
  policiesPayOrder?: PayOrder;
  /**
   * Tools this host contributes to every session it runs.
   *
   * The protocol's `serverTools`: tools that are the *host's* rather than a
   * backend's or a client's, reported on `SessionState.serverTools` and given
   * to the backend to offer the model. What they are is the host's to decide
   * - `hostTools()` is the set that ships with this package - and a host that
   * passes none contributes none, which is what an absent `serverTools` says.
   */
  tools?: HostTool[];
  /**
   * Whether the session tools are offered at all.
   *
   * `true`, the default, offers them; `false` offers none. The session tools
   * are the nine `sessionTools()` contributes - the ones that read and move the
   * sessions running beside this one - and nothing else the host contributes is
   * affected: the artifact tools, `ahp_resource`, `ahp_terminals` and
   * `schedule_wakeup` are offered whatever this says.
   *
   * A tool left out is absent from `SessionState.serverTools` and is not bound
   * for a call, so a model is never offered it rather than being refused at
   * call time. A daemon's `sessionTools`
   * key is this option, and it takes hold while the daemon runs.
   */
  sessionTools?: boolean;
  /**
   * The providers whose sessions are offered the session tools.
   *
   * Empty, the default, is every provider; a list of provider ids is those
   * providers' sessions alone. It narrows `sessionTools` rather than replacing
   * it, so with `sessionTools` false no session is offered them whatever this
   * names - and a session whose provider is not known here, a row this host is
   * only browsing, is one a list does not name.
   *
   * A daemon's `sessionToolsProviders` key is this option, and it takes hold
   * while the daemon runs.
   */
  sessionToolsProviders?: string[];
  /**
   * The MCP servers every session is offered, by the name a person gave them.
   *
   * The host's own, from whatever configures it: a daemon reads the
   * `mcpServers` key of its `config.json`, which is VS Code's shape and its
   * setting. Each session is handed these merged with the servers its own
   * enabled client plugins contribute, a client plugin winning a name clash.
   *
   * A header of an `http` server may be `{ "$secret": "<name>" }`, read from
   * `vault` when each session opens, for that session's work: a name of a
   * scope the session may not read, or one the vault does not hold, fails the
   * session, naming the server, the header and the secret.
   *
   * Left out, no session is offered one, and a backend that speaks ACP opens
   * with an empty list rather than a list nobody configured.
   */
  mcpServers?: Record<string, ConfiguredMcpServer>;
  /**
   * The names of `mcpServers` the sessions of the agent with this id are
   * offered, read as each session starts.
   *
   * `undefined` offers every one, which is what an agent whose record lists
   * none and an agent that is not a record get; an empty list offers none. A
   * name `mcpServers` does not hold fails the session, naming the agent and
   * the server. The servers of a session's client plugins are not narrowed.
   */
  agentMcpServers?(id: string): readonly string[] | undefined;
  /**
   * Where a client's plugins are copied to, so a backend here can open them.
   *
   * A client announces the plugins it contributes to a session as URIs it
   * serves - `virtual://…`, an editor's unsaved buffers, a filesystem provider
   * - and the backend that has to run them is a process on this machine, which
   * can open a directory here and no URI there. `clientPluginsIn(dir, clients)`
   * is the port that copies them and answers where each landed.
   *
   * Left out, no plugin a client announces is copied, and each is reported to
   * its session as the error that it could not be: a host with nowhere to put
   * one says so rather than quietly offering the session nothing.
   */
  clientPlugins?: ClientPlugins;
  /**
   * Where the host serves its own tools as an MCP server, when something is
   * there to serve them on.
   *
   * A `ToolsServers`, which is the registry a session's endpoint is opened in
   * and the request handler a listener mounts to answer it - the same object
   * on both sides, so what a backend is handed is what the listener serves.
   *
   * Left out, no session is offered a tools server: a host embedded somewhere
   * with a listener of its own builds one and mounts it, and a host with no
   * listener cannot.
   */
  toolsServers?: ToolsServers;
  /**
   * Session settings a plugin contributed, merged into every session's schema.
   *
   * The fold fills this from `registerSessionConfig`, so a client draws the
   * key and a backend receives its value in `Start.settings`. A host that
   * sets this itself is contributing settings without a plugin, which is what
   * an embedder with its own control wants.
   */
  sessionConfig?: Record<string, Record<string, unknown>>;
  /**
   * Providers' settings at the top of the root config, as VS Code registers a
   * provider's configuration: each registration's `properties` join the root
   * config's schema, a default held where nothing is set, and the rest is an
   * entry of the root's `_meta['vscode.agentCustomizationSettings']`.
   *
   * The fold fills this from `registerProviderConfiguration`; a host that sets
   * it itself declares the settings without a plugin.
   * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/agentConfigurationService.ts#L1319-L1340
   */
  providerConfigurations?: ProviderConfiguration[];
  /**
   * Who answers `sessionConfigCompletions` for a contributed key.
   *
   * A key with no answerer is a fact a client fills in by hand, which is how
   * a property with no `enum` reads. A key with one is a question: the host
   * marks its property `enumDynamic` on the way out and routes the command to
   * whoever registered it, so a picker appears in every client rather than in
   * the one that wrote code for that key by name.
   *
   * The fold fills this from `registerSessionConfig`'s third argument, and a
   * host may set it directly for a control of its own.
   */
  sessionConfigCompletions?: Record<string, SessionConfigAnswerer>;
  /**
   * The catalogs a plugin ships, by what it put on the form.
   *
   * The fold fills this from each plugin's `ahpd.i18n`, so a key's text is
   * looked up in the catalogs of the plugin that declared it before the
   * host's own.
   */
  catalogs?: {
    /** By session setting, the catalogs of the plugin that registered the key. */
    sessionConfig?: Record<string, Catalogs>;
    /** By provider, the catalogs of the plugin that registered the agent. */
    agents?: Record<string, Catalogs>;
  };
  /**
   * What closing one chat of a session does to that chat's conversation.
   *
   * `hidden`, which is the default, leaves the conversation where the backend
   * keeps it and keeps the host's claim on its id, so it is never listed as a
   * session of its own - by this process or by the next, since the store's
   * record carries the claim. `delete` asks the backend to remove the
   * conversation instead, through the same `Agent.delete` a disposed session
   * goes through, and only a backend that has one can.
   */
  closedChats?: 'hidden' | 'delete';
  /**
   * What a turn naming a model its chat's agent does not offer does.
   *
   * `fail`, the default, ends the turn in a `modelSelectionFailed` error
   * saying so. `keep` is VS Code's: a chat whose agent is not its session's
   * keeps the model it has, the choice logged, and any other chat's agent is
   * handed the model as it is. An agent that has said nothing of its models is
   * handed it either way.
   */
  unofferedModel?: 'fail' | 'keep';
  /**
   * Where a session that names no folder works.
   *
   * `first`, the default, names it none, so it works in the first folder this
   * host serves. `scratch` is VS Code's: a folder of its own,
   * `<home>/.copilot/chats/<session id>`, made when the session is, made again
   * when a start finds it gone, and removed with the session, as VS Code's
   * host works a workspace-less session in its scratch folder.
   * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/common/workspacelessScratchDir.ts#L14-L20
   */
  workspacelessFolder?: 'first' | 'scratch';
  /**
   * Whose work a session a root connection starts is, under a users directory.
   *
   * `host`, the default, is the host itself, `root:<hostName>`, the owner the
   * usage rules charge it to. `none` is VS Code's: no owner, as VS Code's host
   * records no principal for a session made without a validated identity.
   * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/agentService.ts#L10144-L10146
   * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/agentHostAuthenticationService.ts#L316-L317
   */
  rootOwner?: 'host' | 'none';
  /**
   * The hab instance this host runs as, as its custody token names it.
   *
   * `sid`, `act.sub` and `gen` from the ADR-0020 identity token the habitat
   * launched this process with, read without verification: ahpd holds the token
   * and never checks its signature, so the turn line it writes says **claimed**
   * and never proven (#39713, ADR-0037 §3). Absent when this host was not
   * launched by hab, and the line then says so rather than guessing.
   */
  habIdentity?: HabInstance;
  /**
   * Whether a turn's sender is said on what clients read.
   *
   * `said`, the default, puts who sent each turn under `_meta['ahpd.sender']`
   * on its start and its message, live and in every turn read back. `kept` is
   * VS Code's: the host keeps each turn's sender, for its store, its events
   * and its usage, and says it in no action and no turn a client reads.
   */
  turnSenders?: 'said' | 'kept';
  /**
   * What a backend's own `chat/backgroundWorkSet` and
   * `chat/backgroundWorkRemoved` come to.
   *
   * `drop`, the default, drops them with a line in the log, the host drawing
   * every background row from `backgroundTasks`. `say` is VS Code's: the
   * backend's action is said as the host's own.
   */
  backendBackgroundWork?: 'drop' | 'say';
  /**
   * What the session tools' counts of sessions and chats made and messages
   * sent are kept per, over their sliding hour.
   *
   * `sessionTree`, the default, keeps one count for a session somebody started
   * and every session the tools grew from it. `session` is VS Code's: each
   * session's own count.
   */
  agentOrchestrationLimitsScope?: 'sessionTree' | 'session';
  /**
   * How many sessions and chats the session tools may make, and how many
   * messages they may send, per budget over the sliding hour. Each count left
   * out is VS Code's: 50 sessions, 50 chats and 100 messages. A count that is
   * not a positive integer refuses the host. `ahpd` does not read it from its
   * configuration, so the daemon keeps VS Code's.
   */
  orchestrationLimits?: { sessions?: number; chats?: number; messages?: number };
  /**
   * What archiving a session does with a working tree that has changes
   * nobody committed.
   *
   * `keep`, which is the default, leaves the tree where it is. `commit`
   * commits every change on the session's branch, then removes the tree as
   * it would a clean one, keeping the branch so an unarchive can put the tree
   * back. A commit that fails keeps the tree.
   */
  archiveDirtyWorktree?: 'keep' | 'commit';
  /**
   * How a file a command writes during a turn shows before the turn ends.
   *
   * `poll`, which is the default, reads every folder of the session again
   * every 2 s while its turn runs, skipping a tick while a read is still
   * running. `watch` opens a recursive watch on each working tree instead, and
   * a failed watch falls back to the turn-end read. Under either, a path under
   * `.git/refs/agents` causes no read.
   */
  turnWrites?: 'poll' | 'watch';
  /**
   * Which base Branch Changes diffs against when nobody set one.
   *
   * `ref`, the default, diffs against the full ref recorded when the session's
   * tree was cut, as VS Code does. `cut` diffs against the commit the tree was
   * cut from, which is what this host did before a base could be picked. A
   * base a person set wins over both.
   */
  branchChangesBase?: 'ref' | 'cut';
  /**
   * How the pass that archives and deletes merged sessions learns the state
   * of a pull request.
   *
   * `url`, which is the default, asks `PullRequests.byUrl` for each pull
   * request related to the session, and asks by branch when the port has no
   * `byUrl`. `branch` asks `PullRequests.forBranch` for the session's branch.
   */
  pullRequestLookup?: 'url' | 'branch';
  /**
   * What a backend's own cancel does to the chat's queue.
   *
   * `wait` keeps the queue pending. `start` starts its head once the chat is
   * idle and its agent is on. When unset, only a backend cancel stamped as
   * `cancelled` advances the queue. A person or host stop keeps it pending.
   *
   * Read at each turn's end, so a change applies to a running host.
   */
  queueAfterOwnCancel?: 'wait' | 'start';
  /**
   * What becomes of a client that stays silent after a ping.
   *
   * `close`, which is the default, closes it, as VS Code's host does. `keep`
   * keeps it: the host goes on pinging it and says once per connection that
   * it was kept. A socket that closes on its own is closed under either.
   */
  silentClients?: 'close' | 'keep';
  /**
   * What turning an agent off does to the sessions running on it.
   *
   * `sleep`, which is the default, puts each one to sleep at once: a running
   * turn is stopped, and the session stays, as a session asleep stays. `finish`
   * lets a running turn finish, and then puts the session to sleep. A session
   * with no running turn sleeps at once under either. Either way a message
   * queued on a session waits, and runs when the agent is on again, which
   * wakes the session into its conversation.
   */
  agentOffSessions?: 'sleep' | 'finish';
  /**
   * Whether a side chat's first prompt carries the text of the selection it
   * was made with.
   *
   * `send`, which is the default, adds the selection under a "Selected text:"
   * line, as VS Code's `injectSideChatContext` does, and a chat asked to
   * leave the source turn's text out still carries it. `omit` adds nothing
   * for the selection.
   */
  sideChatSelection?: 'send' | 'omit';
  /**
   * What disposing a session whose recorded agent this host is not serving
   * does.
   *
   * `dispose`, the fork default, removes the row and its host resources.
   * The conversation stays in the agent's own store. Set `refuse` for
   * VS Code's `No agent for session` behavior.
   *
   * Read at each dispose, so a change applies to a running daemon.
   */
  orphanSessions?: 'refuse' | 'dispose';
  /**
   * How long a call a client runs may wait before the host calls it failed.
   *
   * A client's tool call blocks the turn that made it; a deployment that wants
   * a limit sets it here in milliseconds. Unset is zero (no limit at all).
   * Handed to each backend on `Start`, because the backend is what holds the
   * call.
   */
  clientToolTimeoutMs?: number;
  /**
   * How long a client whose connections have all closed keeps its place in a
   * session, and the tool calls it owes there, in milliseconds, as VS Code's
   * `CLIENT_TOOL_CALL_DISCONNECT_TIMEOUT`.
   *
   * A client that connects again inside it has never left. Once it runs out,
   * each call the client still owes fails in VS Code's words, the client's
   * entry leaves the session, and its tools with it. Unset is thirty seconds;
   * zero releases a client as soon as it goes.
   */
  clientToolCallDisconnectTimeoutMs?: number;
  /**
   * The environment the operator names for the shells this host starts.
   *
   * A daemon that runs with an environment of its own - a service unit with a
   * private `XDG_CONFIG_HOME` - has no other way to say which of it an agent's
   * shells should have, and the operator is the one who knows. Each name is
   * set to its value, and a name set to `null` is removed from what the daemon
   * itself runs with.
   *
   * Handed to each backend on `Start`, because only a backend knows what it
   * does with a shell, and given to the terminal store, so every terminal this
   * host opens starts from it. A client that needs a variable in one session
   * uses `shellInitScripts` instead, which is that session's own.
   */
  shellEnv?: ShellEnv;
  /**
   * What the operator adds to, and removes from, the names an agent program
   * inherits from this host's environment.
   *
   * An entry is `NAME`, `NAME*` or `!NAME`: the first two pass a name or a
   * family of names, and `!NAME` removes a name of the default list. A name a
   * prefix selects is skipped when it looks like a credential. The host builds
   * the base once with `childEnvironment` and hands it to each backend as
   * `Start.childEnv`.
   */
  childEnvPass?: readonly string[];
  /**
   * The rules a session's shell commands are matched against when its owner's
   * window pushed none.
   *
   * `vscode`, the default, is VS Code's terminal auto-approve table, so a
   * session whose window has not pushed a table runs the commands the
   * reference client approves. `none` approves no command, for a deployment
   * that would rather ask about each one. A window that pushed an empty table
   * is not folded into this: it said what it approves, and it approves
   * nothing.
   */
  terminalAutoApproveDefaults?: 'vscode' | 'none';
  /**
   * The managed permissions the operator sets for every session on the host,
   * in VS Code's shape: managed `ask` and `deny` rules, the Allow All lock,
   * and the domains a fetch stays within.
   *
   * Under `managedRules: 'checked'` the host checks the rules of `deny` and
   * `ask`, and `limitTo`, on every tool question of their kind, beside the
   * session's permissions. The lock takes the host's Allow All away from every
   * session under either value. Handed to every backend on
   * `Start.managedSettings` as well, as VS Code hands its runtime
   * `managedSettings: { permissions }`, for a runtime that enforces them on
   * the calls it never asks the host about.
   */
  managedSettingsPermissions?: ManagedSettingsPermissions;
  /**
   * The floor the operator sets under every session's sandbox, in VS Code's
   * floor shape: whether the sandbox must be on, whether a command may leave
   * it, the hosts allowed and blocked, the paths read-write, read-only and
   * denied, and whether it fails closed. No chat's selection lowers it, and a
   * floor that fails closed keeps the sandbox on with no way out. Published on
   * each session's `_meta` as `vscode.resolvedSandboxPolicy`, as VS Code
   * publishes the floor its runtime resolved from its managed settings.
   * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/common/meta/vscode/agentSandboxPolicyMeta.ts#L10-L28
   */
  managedSettingsSandbox?: SessionSandboxPolicy;
  /**
   * The operator's per-tool approval eligibility, VS Code's
   * `chat.tools.eligibleForAutoApproval` map of tool name to boolean, which
   * VS Code's host takes from that setting's policy value alone: a tool set
   * to `false` asks every time, the managed layer's per-tool ask.
   * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/common/agentHostManagedSettings.ts#L22-L42
   *
   * Under `managedRules: 'checked'` the host reads it on every tool question,
   * beside the managed rules, and it hands it to every backend on
   * `Start.managedSettings` with them under either value.
   */
  eligibleForAutoApproval?: Record<string, boolean>;
  /**
   * Whether a turn nobody at a keyboard sent gets the session owner's
   * approvals, on a host with users: an automation's run, a resumed turn, one
   * an agent or a tool started. The approvals are the permission allow rules,
   * the terminal rules, the edit patterns, the reads in the working folders,
   * the global and the session's auto-approve, and `workspaceTrust` for the
   * start. On unless set `false`; off, such a turn asks about every call its
   * backend asks about. A person's turn gets them only in a session that
   * person owns, whatever this says, and a host with no users file reads it
   * not at all.
   */
  unattendedAutoApprove?: boolean;
  /**
   * The folder each person's own permission rules are kept in, a file per
   * person, on a host with users: an "Always Allow ... for Me" answer writes
   * the rules of the person who answered there, and a question reads the
   * session owner's between the session's rules and the host's. Absent keeps
   * no person's rules, and a host with no users file reads none.
   */
  personPermissionsDir?: string;
  /**
   * Who checks the managed rules, `managedSettingsPermissions` and
   * `eligibleForAutoApproval`, on a tool question.
   *
   * `checked`, the default, is this host's own check: each managed family on
   * every question of its kind from every backend, a `deny` refusing the call
   * and an `ask`, or a tool its eligibility sets `false`, putting the question
   * with Allow Once and Skip alone, and `/mcp` refusing a host tool its
   * eligibility sets `false`. `handed` is VS Code's: the host checks no
   * managed rule and marks nothing, hands the rules to the backends on
   * `Start.managedSettings` for the runtimes that take them, and puts a
   * question a backend marked `managedApprovalRequired` with Allow Once and
   * Skip, as VS Code's host keeps the merged permissions for its runtimes and
   * checks none; `/mcp`, with no runtime to hand a rule to, runs the tool. The
   * start's check of the managed document and the Allow All lock hold under
   * both.
   * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/agentHostManagedSettingsService.ts
   * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/common/agentHostManagedSettings.ts#L43-L47
   */
  managedRules?: 'checked' | 'handed';
  /**
   * How a session's shell commands are read before their rules are matched.
   *
   * The port the sdk's own splitter fills by default: the host's approval
   * chain reads every command line with it, and a plugin takes it over with
   * `registerCommandParser`. A parser that throws, or answers something that is
   * not a `CommandSplit`, is read as a line that nobody could read, so the call
   * asks rather than being approved on a reading it did not give.
   */
  commandParser?: CommandSplitter;
  /**
   * How long a turn asked for a commit message or a pull request's words is
   * waited for, in milliseconds.
   *
   * With `changeWords` in `model` or `agent` mode, a commit and a pull request
   * ask for words the person gave none of, and a turn that never ends would
   * leave the operation waiting with it. Past this the turn is cancelled and
   * the words fall back to the session title, which is what a failure does.
   * Unset is two minutes; zero is no limit at all, for a deployment that would
   * rather wait than cut a model off.
   */
  changeWordsTimeoutMs?: number;
  /**
   * How long a streamed delta waits for the next one before it is sent, in
   * milliseconds.
   *
   * A turn sends one delta per token and every one of them is an envelope: a
   * sequence number, a broadcast and a copy kept for a client that comes
   * back. Within this window the deltas naming one part are merged into one
   * action, which is the same text in fewer envelopes. Unset is 75; zero
   * sends every delta as it arrives.
   */
  deltaWindowMs?: number;
  /**
   * How long a live session stays quiet before its agent is let go, in
   * minutes.
   *
   * A sleeping session keeps its row, its chats, its terminals, its rule state
   * and its automations, and wakes when something needs it. A session with work
   * in hand, or one a client is subscribed to, does not sleep. Unset is 30;
   * zero never sleeps a session for being quiet.
   */
  sleepAfterMinutes?: number;
  /**
   * How many sessions are resident at most: running, or with their state
   * held.
   *
   * Over this, the least recently used one that nothing holds is let go
   * first, its agent and its state, checked as sessions start, as clients
   * subscribe and leave, as turns start and end, and each minute. Unset is
   * 10; zero is no limit.
   */
  sessionResidencyLimit?: number;
  /**
   * The largest file this host asks a client for, in bytes: an attachment
   * this host has no copy of is read through the client that sent it, and one
   * whose `sizeHint` is over this is left as it was sent. The answer arrives as
   * one message, so this stays below what one may carry. Unset is 33554432
   * (32 MiB); zero fetches any size, as VS Code's host does.
   */
  attachmentFetchLimitBytes?: number;
  /**
   * The most bytes this host keeps of one content a tool result or an agent's
   * message carries inline, which a backend hands it through
   * `Start.storeToolResultResource`: larger content is kept nowhere and left
   * out, as VS Code keeps nothing over its bound. Unset is 8388608 (8 MiB),
   * VS Code's `MAX_TOOL_RESULT_RESOURCE_BYTES`; zero sets no limit.
   * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/common/sessionDataService.ts#L21
   */
  toolResultResourceLimitBytes?: number;
  /**
   * How a chat read back from its transcript shows a turn the chat never
   * began, such as a steering message the backend ran as a prompt of its own.
   * `inTurn`, the default, reads it back inside the turn it steered, as the
   * live turn showed it. `ownTurn` reads it back as a turn of its own, as VS
   * Code's replay starts a turn at every prompt a transcript holds, and drops
   * the `systemNotification` part of a steer the agent took in at a tool call,
   * which VS Code's replay does not show.
   * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/claude/claudeReplayMapper.ts#L282-L292
   */
  steerReadBack?: 'inTurn' | 'ownTurn';
  /** The clock sleep and wakes read. A test supplies its own so a timeout can be reached without waiting for it. */
  now?(): Date;
  /**
   * The state a root, session or chat channel opens with, where the caller
   * holds one. A channel this answers nothing for opens with the host's own
   * seed. A test supplies it to start a channel from a protocol case's
   * `initial`, which is where the protocol's reducer cases start.
   */
  opening?(channel: string, kind: 'root' | 'session' | 'chat'): Record<string, unknown> | undefined;
  /** How a timer is armed for sleep and wakes. Handed in for the same reason the clock is. */
  timer?(fire: () => void, ms: number): { cancel(): void };
  /**
   * The daemon's own settings, as the keys root config carries beside the host's.
   *
   * The host has no business in a daemon's `config.json`: it does not read it,
   * does not know where it is and does not know which of its keys can apply
   * while the process runs. So a daemon that wants a client to edit them hands
   * one over here instead, and the host only shows it and hands writes back.
   *
   * Left out, root config is the host's own three keys and nothing else.
   */
  rootConfig?: RootConfigPort;
  /**
   * Takes a hold on the machine's idle sleep, for the host to keep while a
   * chat works as `keepAwakeWhileWorking` says. `allowOnBattery` is false for
   * `whenPluggedIn`. Absent, the host never holds: a host in a test or an
   * embedder that brings no helper changes nothing on the machine.
   */
  keepAwake?: AcquireKeepAwake;
  /**
   * Where the root config a client pushed is kept between starts.
   *
   * Written whole after each change a client or this host makes to it, and
   * read once, when the host is built, as VS Code's host keeps its root config
   * in a file it writes after each change and reads at its start. What is
   * written is every key this host keeps for its clients, a backend's account
   * aside, which its harness says. A start brings back the keys the root
   * config's schema declares, each with a value its property accepts, and
   * leaves the client-owned approval and policy keys to each window's next
   * push.
   * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/agentConfigurationService.ts#L1284-L1313
   * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/agentConfigurationService.ts#L1371-L1416
   *
   * Left out, the root config lasts as long as the process, which is what a
   * host embedded in something short-lived wants. The daemon keeps it in
   * `root-config.json` beside its configuration.
   */
  rootConfigStore?: RootConfigStore;
  /**
   * Where the artifact integration ledger is kept between starts: every
   * binding and run, as one text written whole, read when the first change
   * or request needs it.
   *
   * VS Code's host keeps it in `artifact-integrations.json` beside its root
   * config file, and in memory without one. The daemon does the same.
   * https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentServiceComposition.ts#L353-L354
   *
   * A text this host cannot read is never written over, and changes are
   * refused until the host restarts.
   */
  artifactIntegrationStorage?: ArtifactIntegrationStorage;
  /**
   * Where the comments on a resource outside any session are kept, one state
   * per resource URI. With none, they live in memory.
   */
  resourceAnnotations?: ResourceAnnotationsStore;
  /**
   * What this host says about itself when a window asks.
   *
   * The reference window has requests of its own for the host's version, its
   * logs and its network, and this is what a host answers them from. All
   * optional: a host embedded in something else has its own answers to most
   * of these, and the daemon fills in its own.
   */
  diagnostics?: Diagnostics;
  /**
   * May withdraw a local root client's queued message before it becomes a turn.
   * Called for messages with metadata. Return a diagnostic reason to withdraw
   * the current entry, or undefined to deliver it. A failed or slow check
   * leaves normal delivery in effect.
   */
  queuedMessageWithdrawal?(entry: {
    session: string;
    chat: string;
    id: string;
    meta: Readonly<Bag>;
    signal: AbortSignal;
  }): string | undefined | Promise<string | undefined>;
  /** Called with one line per notable event and the line's level, for a log. */
  onEvent?(message: string, level?: LogLevel): void;
  /**
   * What plugins subscribed to, by event, in registration order.
   *
   * Each handler is called with the event and the read-only context its plugin
   * was handed, awaited in turn, and a handler that throws is reported against
   * its plugin and does not stop the next one or the action being observed.
   * `onEvent` above stays the embedder's one-line writer; `log` is also an
   * event, and the two are raised from the same place.
   */
  events?: HostHandlers;
  /**
   * What plugins asked to run when this host closes, in load order.
   *
   * The fold fills this from `registerClose`, one entry per registration, and
   * `close` runs them after the sessions have closed and before the stores do.
   * Each entry carries its plugin's name, so one that fails is logged against
   * the plugin that owns the work.
   */
  closers?: { by: string; close: () => void | Promise<void> }[];
  /**
   * The trigger types the plugins offer, one entry per plugin that offered one.
   *
   * The fold fills this from `registerTriggerType`, and the host does two
   * things with it: it lists the types beside its own `session` and `watch`, so
   * a client draws them in the automation form, and it sets each entry's
   * `deliver` so that plugin's `fireTrigger` reaches an automation. Kept by
   * plugin, so dropping one plugin's types is one entry to remove.
   */
  pluginTriggers?: PluginTriggers[];
  /**
   * Every plugin that may start a session for somebody, one entry each.
   *
   * The fold fills this from every contribution, and the host sets each entry's
   * `start` and `opens`, so a plugin's `startSession` reaches the live host
   * from wherever it is called and `sessionOwner` can tell a session the host
   * still has from a row a restart left behind. Kept by plugin, so a plugin's
   * own entry is the whole of what removing it would take.
   */
  pluginStarts?: PluginStarts[];
  /**
   * Every plugin that may connect to this host, one entry each.
   *
   * The fold fills this from every contribution, and the daemon does two things
   * with it: it sets each entry's `host` once `createHost` has answered, so a
   * plugin's `connect` reaches the live host from wherever it is called, and it
   * closes every one of them when it raises `stopping`. Kept by plugin, so a
   * plugin's own entry is the whole of what removing it would take.
   */
  pluginConnects?: PluginConnects[];
  /**
   * Every plugin that may open a canvas, one entry each.
   *
   * The fold fills this from every contribution, and the host sets each entry's
   * `open`, `update` and `close`, so a plugin's call reaches the live store
   * from wherever it is made. Kept by plugin, so a plugin's own entry is the
   * whole of what removing it would take.
   */
  pluginCanvases?: ServedCanvases[];
  /**
   * What the plugins give a chat a person or a tool opens, in plugin order.
   *
   * The fold fills this from every `registerChatPreamble`, and leaves it unset
   * when no plugin registered one.
   */
  chatPreambles?: ChatPreamble[];
}

/**
 * The daemon's settings, as the host shows them and hands changes back.
 *
 * The schema is `state.config.schema` in all but name: its `properties` are the
 * keys a client draws a form from, and one key may say `writeOnly`, or `secret`
 * as a plugin's form does, on a property for a value that must never be
 * answered. What `values` holds is the file as it is now, not the host's copy
 * of what was last pushed.
 */
export interface RootConfigPort {
  /** The keys this daemon carries, as a `ConfigSchema`'s `properties`. */
  schema(): Record<string, unknown>;
  /** What each key holds now. */
  values(): Record<string, unknown> | Promise<Record<string, unknown>>;
  /**
   * Change the keys named, and say whether the daemon must restart for them.
   *
   * Only ever called with keys the schema above names. A value that is `null`
   * is a key taken back, which is how JSON says it. Throws to refuse, and the
   * message reaches the client that pushed the change as `rejectionReason`, so
   * it names the key that was refused.
   */
  write(values: Record<string, unknown>): RootConfigAnswer | Promise<RootConfigAnswer>;
}

/** What a write to the daemon's own keys came to. */
export interface RootConfigAnswer {
  /**
   * Whether the change cannot apply while this process runs.
   *
   * True marks the host until the daemon restarts, which is what a client
   * reads to know a setting it just wrote is not in force yet: see
   * `markRestartNeeded`.
   */
  restartNeeded?: boolean;
}

/**
 * Where the root config a client pushed is kept between starts.
 *
 * One bag of values, written whole and read whole: the host decides what goes
 * in and what comes back, and the store keeps what it is given.
 */
export interface RootConfigStore {
  /** What was kept last, read once when the host is built; empty where nothing was. */
  read(): Record<string, unknown>;
  /** Keep these values in place of what was kept. */
  write(values: Record<string, unknown>): void;
  /**
   * The folders the host's owner allows now, read again at every call, so
   * their yes and their No both count at the next start of a session. Empty
   * when what is kept cannot be read. A store without it is read once.
   */
  trustedFolders?(): string[] | undefined;
}

/** What a host knows about itself, for the window's diagnostics. */
export interface Diagnostics {
  /** The version `serverInfo` and the network diagnostics report. */
  version?: string;
  /**
   * The host's own log files, for a "collect logs" request to pack up.
   *
   * Paths, read when asked rather than once: a log that rotates is a
   * different file tomorrow. A path that is not there is skipped, not an
   * error.
   */
  logs?(): string[];
  /**
   * What the window's `shutdown` request runs once every backend has been shut
   * down and the request answered: the embedder's own end, which in the
   * daemon is the way `ahpd stop` takes it down. A host given none stays up.
   */
  shutdown?(): void | Promise<void>;
}

/**
 * How a session names its chats, resolved once when it opens.
 *
 * `activeAgent` is the agent naming its own chats through `rename_chat`;
 * `utility` is the host naming them and the tool withheld; `deferred` is the
 * host naming them and the tool offered only for an explicit rename.
 */
export type TitleStrategy = 'activeAgent' | 'utility' | 'deferred';

/**
 * What a session brings to a tool asking about it.
 *
 * `config` is the session's config as it was kept, and `bindings` is the
 * aliases it may name a connector by - the plugin readers' maps with the
 * session's own key over them. Both are read live, so a binding that moved
 * reaches the next list the host builds.
 */
export interface ToolSession {
  titleStrategy: TitleStrategy;
  /** The session's config, or nothing where it has none. */
  config?: Record<string, unknown> | undefined;
  /** The connectors this session may use, by alias. */
  bindings?: Record<string, string> | undefined;
  /**
   * Whether the session started workspace-less, as VS Code's accessor
   * answers: marked workspace-less now, or at any time since this host took
   * it, a workspace it took since included.
   */
  startedWorkspaceless?: boolean | undefined;
  /**
   * The agents the caller of this tool may start, with the name a person
   * reads, for a tool that names them.
   *
   * It is the list `mayUseAgent` allows and `list_agents` answers, so what a
   * tool offers and what it refuses are one reading: absent leaves a tool as
   * it is, and an empty list is a caller that may start none.
   */
  agents?: { provider: string; name: string }[] | undefined;
  /**
   * Whether the session's agent works in more than one folder, as its
   * `multipleDirectories` says.
   *
   * A chat of such a session keeps a folder of its own while its session holds
   * the set, which is what a tool that moves one chat alone needs.
   */
  multipleDirectories?: boolean | undefined;
  /** The root config as the host holds it, which a tool shaped by a root key reads. */
  rootConfig?: Readonly<Record<string, unknown>> | undefined;
  /** The models of the agents in `agents`, or of every agent where it is absent, each with its `configSchema`. */
  models?: { id: string; name: string; provider: string; configSchema?: Record<string, unknown> }[] | undefined;
}

/**
 * What every host tool carries, whichever place it runs from.
 */
interface HostToolCommon {
  /** What the model is offered. `name` is the id it calls. */
  definition: ToolDefinition;
  /**
   * What running this tool does to the world.
   *
   * The host's own claim, not a guarantee, and nothing when the tool does not
   * say. A backend that runs it reads this to decide what to ask a person
   * about: `destructive` is what a policy asks on, and the rest is there for a
   * changeset or a network policy that wants it.
   */
  effects?: ToolEffects;
  /**
   * Whether a person is asked before this tool runs.
   *
   * `false` says the tool is the session's own ordinary work and a backend runs
   * it without a confirmation; absent says nothing, and the backend's own policy
   * decides as it always has. It is the tool's claim about itself, and a deny
   * list still wins over it: a tool somebody has forbidden stays refused,
   * whatever the tool says. `post_message` is what it is for - a bot's reply to
   * the message that woke the session, where a question would ask a person to
   * confirm the answer they are waiting on.
   */
  confirm?: boolean;
  /**
   * The inputs of this tool that hold a path or a `file:` URI.
   *
   * What a call is held to: before the tool runs, each one named here must be
   * a place the session's owner reaches, and a path under one of their ask
   * rules makes the call a question for a person. A name with a dot reads
   * into an object input, as `scope.folder` does. An input that is absent or
   * not a string is skipped, and a URI of another scheme than `file:` names
   * no local path and is left alone. A tool that takes a path and does not
   * name it here runs with the host's reach, whatever its caller may reach.
   */
  paths?: string[];
  /**
   * The inputs of `paths` whose relative value is a name the tool resolves to
   * a folder itself, such as `create_session`'s `workspace`, which takes a
   * project name. A relative value of one of these is not refused before the
   * tool runs: the tool holds the folder it resolves with `ToolCall.reach`.
   */
  namesFolders?: string[];
  /**
   * The wording of the question a person is asked before this tool runs,
   * computed from the call's input, as VS Code's `IServerToolDisplay` words one.
   *
   * A backend that asks about the tool reads it in place of its own generic
   * words: `confirmationTitle` is the card's title, `confirmationMessage` its
   * sentence, and `hideConfirmationInput` leaves the raw input off the card
   * when the sentence already names what it holds. Absent leaves the backend's
   * words as they are, and a display that throws is ignored, so a wording bug
   * never costs the question.
   */
  display?(input: Record<string, unknown>): ToolDisplay | undefined;
  /**
   * Whether the tool is offered only to a session that asks for it by name.
   *
   * A question about one session: a tool that sets it is absent from every
   * session whose request does not name it in `tools`, and offered to the ones
   * that do. The names are kept with the session, so a restart offers the same
   * tools without the request being repeated. It is what a tool whose answer
   * only means something in one kind of session asks for - `post_message` is
   * offered to a bot's back session and to nothing else.
   */
  optIn?: boolean;
  /**
   * What to tell the model about when to call it, beyond the description.
   *
   * Added to the agent's instructions while the tool is offered, the way the
   * reference host adds its artifact instruction to a session's first turn:
   * a description says what a tool does, and this says when a tool that
   * nothing asks for is worth calling on the model's own initiative.
   */
  instruction?: string;
  /**
   * Whether one session supports this tool, as VS Code's
   * `isEnabledForSession`: a tool that answers false is neither offered to
   * that session nor bound for it, and one that says nothing is offered to
   * every session. Asked beside the host's own switches - `optIn` and the session tools' keys - each time a session's list is built,
   * so a session that came to support the tool is offered it at its next one.
   * It is how a strategy that does not rename chats withholds the tool rather
   * than offering one it would refuse, and how a tool offered only to a
   * session that binds a connector withholds itself from the rest.
   * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/shared/agentServerToolHost.ts#L90-L95
   */
  isEnabledForSession?: (session: ToolSession) => boolean;
  /**
   * The shape one session asks for, as VS Code's `getDefinitionForSession`
   * tailors a tool's wording to a session: `undefined` leaves the tool as it
   * is, `definition` is merged over the tool's own, and `deferLoading` is the
   * session's answer over the tool's own.
   * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/shared/agentServerToolHost.ts#L90-L93
   */
  forSession?: (session: ToolSession) => { definition?: Partial<ToolDefinition>; deferLoading?: boolean } | undefined;
  /**
   * Whether the tool is offered only to a chat the session holds.
   *
   * A worker chat a call spawned is not one a person sees, and its work is the
   * work of the chat that spawned it: a tool that acts on "this chat" withholds
   * itself there, as VS Code's `topLevelChatOnly` withholds one from a
   * subagent's chat. Undefined offers the tool to every chat.
   * https://github.com/microsoft/vscode/blob/171e90619c723a84a3e1c7bcd58d226698f55c72/src/vs/platform/agentHost/node/shared/sessionIsolationTools.ts#L23
   */
  topLevelChatOnly?: boolean;
  /**
   * A host-side hint that the harness may hide this tool behind tool search.
   *
   * The host sets it and the published `ToolDefinition` never carries it: a
   * backend reads it to decide whether the model must be offered the tool up
   * front, while a client drawing the tool's row has no interest in it.
   * Undefined leaves the harness's own default in force.
   */
  deferLoading?: boolean;
  /**
   * Whether this tool takes the place of the agent's own tool of that name.
   *
   * The reference host's `overridesBuiltInTool`, which its agent terminal tool
   * sets: a backend whose harness has a tool of its own by the name, or by the
   * name a harness spells it with, offers this one instead, in the way that
   * harness documents for replacing one of its own. Undefined leaves the
   * harness's tools as they are.
   */
  overridesBuiltInTool?: boolean;
  /**
   * What this tool touches, when it touches files (#39713, ADR-0037).
   *
   * The names of the tool's own input properties that hold a file path or a
   * `file:` URI - typically `path`, `source` and `destination`. The host reads
   * exactly these at call time and holds each to the caller's file rules the
   * way `file:get` is held, so a bounded caller's tool call reaches only what
   * its folder rule covers. It is a declaration, not a guess: a bounded caller
   * is refused a tool that names none, rather than having an argument guessed
   * at and admitted.
   *
   * The published `ToolDefinition` never carries it, as `deferLoading` is
   * never carried: it is the host's own statement about the tool.
   */
  resourceInputs?: readonly string[];
  /**
   * The grant a person needs to see this tool where no session asks.
   *
   * Only read for a tool that says `sessionless: true`, and only by the list
   * built for a person rather than for a session: a caller who may not do the
   * grant is not offered the tool at all, which is how a window that may read
   * the sessions is offered `list_sessions` and not `delete_session`. Absent
   * says the tool needs no grant, and a tool with no `sessionless` is never in
   * that list whichever grant it names.
   */
  grant?: Grant;
}

/**
 * One tool a session is offered, and what running it does.
 *
 * `definition` is what a client draws and what the model is offered;
 * `run` is called when the model calls it, with the arguments it passed and
 * the chat it called from. Returning a string is the answer; throwing is a
 * tool that failed, and the message reaches the model.
 *
 * Every tool that a session may call is one of these unless it also says
 * `sessionless: true` - a plugin's tool, a client's tool and the host's own
 * alike - so a tool written against `ToolCall` keeps its `at.session` and its
 * `at.chat` as it always had them.
 */
export interface SessionHostTool extends HostToolCommon {
  sessionless?: false;
  /** What running it does. */
  run(input: Record<string, unknown>, at: ToolCall): Promise<string> | string;
}

/**
 * One tool a person may call with no session behind the call.
 *
 * The other place a tool runs from: a window asking the host about its
 * sessions, or opening one, before any chat exists to be the caller. What is
 * about a call in a session - the chat it came from, the turn it runs in - is
 * still on `at`, so one function can serve both, and a tool that has nothing
 * to do without a session throws rather than guessing one.
 */
export interface SessionlessHostTool extends HostToolCommon {
  sessionless: true;
  /** What running it does. */
  run(input: Record<string, unknown>, at: SessionlessToolCall): Promise<string> | string;
}

/**
 * One tool the host contributes, and what running it does.
 *
 * Which of the two a tool is decides where it runs: a tool that says
 * `sessionless: true` is offered to a person with no session and to every
 * session as well, and one that does not is offered to sessions alone.
 */
export type HostTool = SessionHostTool | SessionlessHostTool;

/**
 * One question a host tool asks the person through `ToolCall.ask`.
 *
 * The shape is cofold's `ask_user` input, adopted whole: an id the answer is
 * keyed by, the words of the question, a short header a client draws as a
 * chip, the choices offered, whether more than one may be picked, and whether
 * free text is accepted beside them.
 */
export interface AskedQuestion {
  /** The key of the answer, unique within one call. */
  id: string;
  /** The question itself. */
  question: string;
  /** A short label a client shows as a chip. */
  header?: string;
  /** The choices offered, when the question has any. */
  options?: AskedOption[];
  /** The answer is a list of option labels. Only with `options`. */
  multiSelect?: boolean;
  /** Free text is accepted even when options are given. Default true. */
  allowOther?: boolean;
}

/** One choice a question offers. */
export interface AskedOption {
  /** The words of the choice, which are also what the answer names. */
  label: string;
  /** What choosing it means. */
  description?: string;
  /** Whether a client draws it as the one to pick. */
  recommended?: boolean;
}

/** What `ToolCall.ask` answers: what the person did, and what they said. */
export interface AskedAnswers {
  /** `accept` answered it, `decline` said no, `cancel` ended the request. */
  response: 'accept' | 'decline' | 'cancel';
  /** Each question's answer by its id; empty unless the request was accepted. */
  answers: Record<string, string | string[]>;
}

/** One option the Agent Merge tool may change for a folder, on top of the root keys. */
export interface AgentMergeOverridesInput {
  addressReviews?: boolean;
  fixCI?: boolean;
  resolveConflicts?: boolean;
  mergePullRequest?: 'always' | 'ifUnchanged' | 'never';
}

/** One readAgentMergeCI call, once the fields its mode allows are the only ones left. */
export interface AgentMergeCIRequest {
  mode?: 'summary' | 'tail' | 'range' | 'search';
  evidenceId?: string;
  jobId?: string;
  cursor?: string;
  startLine?: number;
  startColumn?: number;
  endLine?: number;
  lineCount?: number;
  query?: string;
  contextLines?: number;
}

/**
 * The four Agent Merge tools, as the host serves them for one chat.
 *
 * The shape is VS Code's `IAgentMergeToolAccessor`, with the chat already
 * bound: the tool group is given one of these by the chat the call came from,
 * and nothing else can reach a repair turn's authorization. The last three
 * answer only inside a turn Agent Merge started; `setEnabled` is the one the
 * model may call at any time, because it is how a folder starts being watched.
 * https://github.com/microsoft/vscode/blob/171e90619c723a84a3e1c7bcd58d226698f55c72/src/vs/platform/agentHost/node/shared/agentMergeServerTools.ts#L93-L99
 */
export interface AgentMergeToolAccessor {
  /** Whether this host can watch a pull request here at all. */
  isEnabled(): boolean;
  setEnabled(enabled: boolean, overrides?: AgentMergeOverridesInput): Promise<string>;
  readFailedCI(request?: AgentMergeCIRequest): Promise<string>;
  replyToReviewThread(threadId: string, body: string, resolve: boolean): Promise<string>;
  rerunFailedWorkflow(runId: string, failedJobsOnly: boolean): Promise<string>;
}

/**
 * One `send_message` call, in the reference host's terms.
 *
 * `send` creates a message, `replace` rewrites one of this chat's pending queued
 * messages, and `cancel` takes one back. A send is either queued behind what the
 * chat runs or steered into its running turn; a replace and a cancel name the
 * message and the revision the earlier send answered with.
 */
export interface SendMessageRequest {
  operation: 'send' | 'replace' | 'cancel';
  /** The complete text, for `send` and `replace`. */
  message?: string;
  /** For `send`: `queue` starts a turn of its own, `steer` updates the running one. */
  delivery?: 'queue' | 'steer';
  /** For `replace` and `cancel`: the id the message was sent under. */
  messageId?: string;
  /** For `replace` and `cancel`: the revision the message was sent at. */
  expectedRevision?: number;
}

/**
 * What a `send_message` did, as the reference host answers it.
 *
 * The open link is the tool's to add: it knows the provider and the chat the
 * call named. This is the part the host knows, which is what the chat's queue
 * and its running turn hold.
 */
/** What a call says when a person allowed it more room than the budget held. */
export interface AllowedMore {
  /** A sentence saying what the person allowed; absent when they allowed nothing. */
  userAllowedMore?: string;
}

export type SendMessageAnswer =
  | { action: 'started' | 'queued'; messageId: string; revision: number; status: 'pending' | 'processing' }
  | { action: 'steered'; messageId: string; revision: number; status: 'processing' }
  | { action: 'cancelled'; messageId: string; revision: number; previousStatus: 'pending' }
  | { action: 'replaced'; messageId: string; revision: number; status: 'pending'; replacedMessage: string }
  | { action: 'notReplaced' | 'notCancelled'; messageId: string; reason: string; status: string; revision: number }
  | { action: 'rejected'; reason: string; messageId?: string; targetStatus?: 'idle' | 'steeringPending'; actualRevision?: number };

/**
 * Where a host tool was called from, and what the host knows.
 *
 * The reason a tool is the host's rather than the backend's: an agent inside
 * a session cannot see the sessions beside it or the terminals a person is
 * watching, and the host can. A tool that wants none of it ignores it.
 *
 * The session half is what VS Code's host gives its agents under the same
 * names (`serverToolNames.ts`): a catalogue with the same rows a client
 * lists, a chat's turns, a message into another chat, a session or chat made
 * from here, a title, a deletion, a move. Each is the same operation a
 * client's command or dispatch performs, reached from inside a turn.
 */
/**
 * What `get_artifact_status` asks of the host, for one session.
 * https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/shared/artifactIntegrationServerTools.ts#L44-L51
 */
export interface ArtifactStatusAccessor {
  /** One recorded entry, held open until its model is disposed. */
  acquire(artifactId: string): Promise<ArtifactModel>;
  /** The kinds of resource this host reads, for the answer when no entry has one. */
  integrations(): readonly { label: string; description?: string }[];
  /** How a wait is armed: the host's own timer, so a clock that is handed in moves it. */
  timer(fire: () => void, ms: number): { cancel(): void };
}

export interface ToolCall {
  /** The session channel URI the call was made in. */
  session: string;
  /** The chat channel URI it was made from. */
  chat: string;
  /**
   * The worker chat the call was made in, where a subagent of `chat` made it.
   * A subagent runs in the backend of `chat`, so `chat` names that chat and
   * this names the subagent's own. Absent for a call of `chat`'s own.
   */
  from?: string;
  /** The agent the calling session runs, by its provider id, when the host holds the session. */
  provider?: string;
  /** The turn the call is running in, when the chat has one running. */
  turn(): string | undefined;
  /** The call's own id, as its `chat/toolCallStart` carried it, when the backend named it. */
  toolCallId?: string;
  /**
   * Told the terminal as soon as a host tool opens one for this call.
   *
   * The backend's half of showing a call's shell, as `RunCommand` is for a `!`
   * command: the terminal is put on the call and a
   * `chat/toolCallContentChanged` goes out, so a client watches the output
   * arrive. Absent where the backend names no call, or names none to a handler.
   */
  opened?(terminal: CommandTerminal): void;
  /**
   * Who is behind this call: a person's id, a session's owner, or `host`.
   *
   * Read from the sender of the turn the call is running in, which is the only
   * thing that carries a person: a window outlives the turn it sent, and a
   * tool reached after that turn ended has nobody to name. Where no turn is
   * running, or the one that is was sent by nobody this host knows, the
   * session's owner answers, and where the session has no owner the host
   * itself is the name. A stamp written from a call always names something,
   * and never the model that asked for it.
   */
  person(): string | undefined;
  /**
   * Whether this call may do that here.
   *
   * Always true on a host with no users directory, where there is nobody to
   * ask and the tools act as they always did, and for a turn this host's own
   * root connection sent - which `admit` refuses nothing either. Under a users
   * directory it is the answer of the person who sent the turn the call runs
   * in.
   *
   * A call nobody is behind holds the read half and nothing else, so an agent
   * in a turn a host began for itself, one a rule nobody owns started, and one
   * reached with no turn running at all still read the sessions and may not
   * write one. That last is why no turn is not a hole: a window outlives the
   * turn it sent and can reach a tool after that turn ended, and a turn is the
   * only thing that carries a person.
   */
  may(grant: Grant): boolean;
  /**
   * The words a call that may not `grant` is refused with.
   *
   * The host's own refusal - `refusalReason`, the sentence a client is told on
   * the wire - said about the person the turn belongs to, and about the turn
   * itself where nobody is behind the call, since there is no id to name there.
   * Asked only where `may` answered false, which under a users directory is the
   * whole of a tool's refusal: a host with no users directory refuses nothing
   * and so never says this.
   */
  refusal(grant: Grant): string;
  /**
   * Refuse a path the person this call acts for does not reach, under
   * `fileAccess: controlled`, as a declared path input is refused before the
   * tool runs. For a folder the tool resolved itself, from a name that
   * `namesFolders` let through. Absent on a call no host builds.
   */
  reach?(path: string): Promise<void>;
  /**
   * The teams the person behind this call is on.
   *
   * The person is the one `may` answers for, and they are on each team one of
   * their memberships names, so a tool that acts on something charged to a
   * team, such as a machine, keeps it to that team's people. Empty for a call
   * nobody is behind, for a turn this host's own root connection sent, and on
   * a host with no users directory, where nobody is on a team.
   */
  teams(): string[];
  /**
   * Every session this host knows, running or on disk, the calling one included.
   *
   * The catalogue's own rows, as `listSessions` answers them, so a tool says
   * about a session exactly what a client sees of it: status bits, activity,
   * directories, project, changes, and the `git` and `github` facts in `_meta`.
   *
   * Under a users directory only the rows the turn's person may read: the
   * listing a tool answers is the listing its own session's person is shown.
   */
  sessions(): Promise<Summary[]>;
  /**
   * Whether the person behind this call may open this session: their own
   * `user:`, a covered `team:` or `project:`, any `root:` session, or anything
   * `session:others` opens. True for a call nobody is behind - which holds the
   * read half - and for a turn the host's own root connection sent, or on a
   * host with no users directory, where there is nobody to ask.
   */
  mayOpen(session: string): boolean;
  /**
   * Tell the host that `tool` was refused `session`, a session the call named
   * and `mayOpen` shut, so the host writes one `access deny` line for it.
   * Optional, so a host built by hand need not log. A session a listing only
   * leaves out is not told, so a listing writes no line for each row.
   */
  refused?(session: string, tool: string): void;
  /** The chats of a running session, the default first. Empty for one that is not running. */
  chats(session: string): { resource: string; title: string }[];
  /**
   * Whether the calling session's agent works in more than one folder.
   *
   * A chat of such a session may keep a folder of its own while the session
   * holds the set, which is what a tool giving one chat a workspace asks
   * before it offers the choice. False for a call with no session.
   */
  multipleDirectories(): boolean;
  /** Models any session here can run on, each with the provider it belongs to. */
  models(): { id: string; name: string; provider: string; configSchema?: Record<string, unknown> }[];
  /**
   * The provider ids this host offers, in the order it holds them.
   *
   * Every backend the host was built with or was handed by a plugin, whether
   * or not it has told the host a model yet - the list a tool names when it
   * refuses one an input names.
   */
  providers(): string[];
  /**
   * The agents this call may start, in the order the host holds them.
   *
   * Each with the id a session is made on, the name a person reads, and the
   * schema its `config` is checked against - what a tool answering "which
   * agents may I start" says, and nothing a caller may not use: an agent held
   * by a person or a team somebody else belongs to is not named to them, the
   * same rule that decides whether a session may start on it.
   *
   * A call nobody is behind is told about the host's own agents alone, which
   * is what it may start; a root call, like a host with no users directory,
   * keeps every agent.
   */
  agents(): { provider: string; name: string; schema: Bag }[];
  /**
   * A chat's conversation, as its channel snapshot carries it.
   *
   * The newest page of turns, the running one, and whether older ones exist
   * behind the page. Beside them the chat's pending messages - its steering
   * and its queue, each with the id it was sent under and the message - which
   * are the host's and reach no backend. Nothing for a session that is not
   * running: a transcript on disk is opened by resuming, and a tool reading
   * one would start an agent to answer a question about the past.
   */
  context(session: string, chatId?: string): Promise<{
    turns: Bag[];
    activeTurn?: Bag;
    hasMoreHistory: boolean;
    /** The chat's steering and queued messages, in the protocol's `PendingMessage` shape. */
    pendingMessages?: { kind: 'steering' | 'queued'; pending: { id: string; message: Bag } }[];
  } | undefined>;
  /**
   * One `send_message` call, into another chat.
   *
   * `send` starts a turn at once when the chat runs nothing, steers the turn
   * that runs when `delivery` is `steer`, and queues behind what is there
   * otherwise - the queue a client sees and can reorder. `replace` and `cancel`
   * act on a message this calling chat sent, while it is still pending and at
   * the revision asked for. `from` says who sent it (`origin.kind: agent`) and
   * where from (`_meta`), and rides on the message so a client can draw it as
   * delegated rather than typed. Answers in the reference host's own terms.
   */
  send(session: string, chatId: string | undefined, request: SendMessageRequest, from: Bag): Promise<SendMessageAnswer & AllowedMore>;
  /**
   * A new session, started with its first message.
   *
   * `isolation` decides a worktree the way a client's `config.isolation`
   * does; absent, the host's default for the directory. `model` names the
   * provider as well as the model.
   *
   * `config` is the backend's settings for the new session, checked against
   * its schema as `createChat` checks a chat's. What the host owns - the
   * `isolation` and `model` above - wins over a value of the same name, since
   * those are the keys this call was made with.
   *
   * Answers the session's URI and its default chat's.
   */
  create(options: {
    workingDirectory: string;
    provider?: string;
    model?: string;
    /** The model options the call asked for, present while agents can choose them; checked against the model's `configSchema`. */
    modelOptions?: CreatedModelOptions;
    config?: Record<string, unknown>;
    isolation?: 'worktree' | 'folder';
    title: string;
    prompt: string;
    from: Bag;
  }): Promise<{ session: string; chat: string } & AllowedMore>;
  /**
   * The isolation a directory takes: `'worktree'` where this host can cut a
   * tree from it, and `'folder'` where it cannot.
   *
   * The host's own offer for the directory answers it, so a tool asks the
   * question a client's picker is drawn from rather than looking at the
   * filesystem itself. `undefined` where this host has no offer to read, as
   * when it runs no worktrees port.
   */
  isolation(directory: string): Promise<'folder' | 'worktree' | undefined>;
  /**
   * The folders of the calling chat that `isolate_session` can move.
   *
   * Each is a local Git checkout that is not in a worktree of the session
   * yet, as a local path. `primary` is the chat's first folder when it is one
   * of them, so a call that passes it moves the chat; absent otherwise, and a
   * call then moves the other folders alone.
   */
  isolatableFolders(): Promise<{ folders: string[]; primary?: string }>;
  /**
   * A second chat in a running session, started with its first message.
   *
   * `provider` names the backend that serves this chat, where it is not the
   * session's own: a chat of another backend runs on that one, with that
   * backend's config, while the session keeps its own provider and its own
   * chats. The session's keys that no backend owns - its `computer` and what a
   * plugin contributed - reach the chat from the session either way.
   *
   * `config` is that backend's settings for this chat, checked against its
   * schema. Absent, the chat runs on what the session was given, less what its
   * backend does not own.
   *
   * `workspace` gives the new chat a folder of its own, through the same path a
   * client's `createChat` with `vscode.chatWorkspace` takes: the folder joins
   * the session and only this chat works in it. The agent has to keep a folder
   * per chat.
   */
  createChat(session: string, options: {
    title?: string;
    model?: string;
    /** As `create` takes it. */
    modelOptions?: CreatedModelOptions;
    provider?: string;
    config?: Record<string, unknown>;
    /** The folder the new chat works in, and only it. */
    workspace?: ChatWorkspace;
    prompt: string;
    from: Bag;
  }): Promise<{ chat: string } & AllowedMore>;
  /** A chat's title. On the default chat it is the session's title too. */
  rename(session: string, chat: string, title: string): void;
  /** A session gone, with its chats, terminals and a clean worktree. */
  remove(session: string): Promise<void>;
  /**
   * Archive a chat, or the whole session with every chat of it.
   *
   * The host's own archive, the same bit a client's `isArchivedChanged` action
   * sets, so a tool's archive and a person's are one state to every client of
   * the session. `chat` is the chat's channel URI; absent, it is the session
   * that is archived, which is what its default chat and a link without a chat
   * id mean. Answers whether the bit moved, so a tool can say the chat was
   * already archived.
   */
  archive(session: string, chat?: string): Promise<boolean>;
  /**
   * Move the calling session to a directory once the running turn ends.
   *
   * `isolation` asks for a worktree made from the directory rather than the
   * directory itself. `folders` names the chat's other folders to give
   * worktrees of their own once the turn is over, each path being one of
   * `isolatableFolders`; an empty array keeps the chat's folders it did not
   * name, while leaving it out makes `directory` the whole of where the chat
   * works. Held until the turn is over, because the agent is restarted in the
   * new place and a restart mid-turn would lose the turn; the host then
   * continues the conversation there with a notice turn.
   */
  setWorkspace(directory: string, isolation: boolean, folders?: string[]): void;
  /**
   * The folders the calling chat works in, as `file://` URIs.
   *
   * Empty for a chat this host does not hold as one of the session's, which is
   * a worker chat a call spawned: its work is the work of the chat that
   * spawned it, and it has no folders of its own to move.
   */
  workingDirectories(): string[];
  /**
   * Move one chat into another session, or into a session of its own.
   *
   * The host's own `moveChat` with the chat already named, so a tool and a
   * client order sessions the same way: the destination is a session this host
   * runs, and a chat of its own is the `newSession` kind. `after` names a chat
   * of the destination to sit behind, or is `end` for its last chat, which is
   * what a tool that leaves the anchor out means; a client's protocol call
   * leaves it out for the beginning instead. The backend is closed where it
   * ran and started again where it lands, so a chat with a turn running moves
   * nowhere - the host refuses it in the words it refuses a client's own move
   * with.
   */
  move(chat: string, destination:
    | { kind: 'session'; session: string; after?: string }
    | { kind: 'newSession' }): Promise<{ session: string }>;
  /**
   * Wake the calling chat once `delaySeconds` have passed, with a turn that
   * carries `prompt`.
   *
   * One per chat: a new one replaces the one held. Kept on the chat's record,
   * so it survives the session sleeping and the daemon restarting. Answers
   * when it falls due.
   */
  scheduleWake(delaySeconds: number, prompt: string): Date;
  /** Cancel the calling chat's wake. Answers whether it held one. */
  cancelWake(): boolean;
  /**
   * What the calling session recorded as worth coming back to.
   *
   * The reference host's artifacts and references, held on the session and
   * published on its `_meta` under `agentHost/sessionArtifacts`; the store
   * keeps them across a restart. Whole and in the order recorded.
   */
  artifacts(): Bag[];
  /** Replace them, and tell every client watching the session. */
  setArtifacts(list: Bag[]): void;
  /** The root config as the host holds it now, which a tool shaped by a root key reads on each call. */
  rootConfig(): Readonly<Record<string, unknown>>;
  /**
   * The marks on the calling session, as its annotations channel holds them.
   *
   * A mark is what a window draws on a file range: a comment, a suggestion,
   * anything else a client put there. Read here rather than kept by the tool,
   * because the channel may also have been written by a client while the turn
   * runs.
   */
  annotations(): AnnotationsState;
  /**
   * Make one mark on the calling session, and tell every client watching it.
   *
   * The same writer a client's `annotations/*` action goes through, so a
   * comment a tool adds and one the window adds are one state to everybody.
   * The action is checked by the channel, not here: `annotations/*` needs
   * `session:review`, which a writing tool asks for with `may` before it
   * calls this.
   */
  markAnnotation(action: AnnotationsAction): void;
  /**
   * The comments on resources outside any session, which people write on a
   * file they have open. Given by a host that keeps them.
   */
  resourceComments?: {
    stateOf(resource: string): AnnotationsState;
    /** Write one action on the resource's comments, as the calling session. */
    mark(resource: string, action: AnnotationsAction): void;
    /** The resources with comments under these folders. */
    under(folders: readonly string[]): string[];
  };
  /**
   * Replace what this call has produced so far, which every client watching
   * the chat is shown as the running call's partial content, the spec's
   * `chat/toolCallContentChanged`. Given by a host that can say it.
   */
  setContent?(content: OnWire<ToolResultContent>[]): void;
  /** Every terminal this host has open. */
  terminals(): { uri: string; title: string; cwd: string; running: boolean }[];
  /**
   * The calling session's shells, and what may be done with them.
   *
   * Nothing where this host runs no terminal store, which is the one thing a
   * shell needs: a shell is a terminal on the root list, and a call that asks
   * for one where none can be watched is refused rather than given a shell
   * nobody sees.
   */
  shells(): Shells | undefined;
  /**
   * Agent Merge for the chat this call came from, when the host runs it.
   *
   * The chat is already bound, so the last three tools can answer only inside
   * the repair turn that chat is running; a call with no such turn is refused
   * whatever the model asks. Absent on a host with no Agent Merge.
   */
  agentMerge?(): AgentMergeToolAccessor | undefined;
  /**
   * The calling session's recorded artifacts, held open for a read of their status.
   *
   * Absent on a host that serves no artifact integrations; the tool that reads it refuses then.
   */
  artifactStatus?(): ArtifactStatusAccessor | undefined;
  /**
   * The calling chat's background rows, to set one and take it back.
   *
   * The same seam a backend reports through, with the chat already named: a
   * tool draws a row where it runs and nowhere else. A row is set while the
   * work it names is running and removed when that work has ended, so a
   * client goes on holding its stop until there is nothing left to stop.
   */
  background(): ChatBackgroundTasks;
  /**
   * This call's offer to move to the background, and its report that it did.
   *
   * A tool whose work can go on after it answers offers the call while it
   * runs; a person's `x-ahpd/backgroundToolCall` then calls the move, and the
   * tool answers its model at once. A tool that starts its work in the
   * background reports the row with `moved`, so the call names its row too.
   */
  movable(): CallMovable;
  /**
   * Read a resource this host serves, as text.
   *
   * Including one it does not have: a URI a connected client published is
   * fetched from that client, which is the only way an agent reaches a
   * plugin's virtual files or an editor's unsaved buffers. Rejects when
   * nothing serves it, in the words of whatever refused.
   */
  read(uri: string): Promise<string>;
  /**
   * Ask the person one or more questions in the calling chat, and wait.
   *
   * The request goes on the chat as `chat/inputRequested`, under an id this
   * host minted, so a `chat/inputCompleted` for it is settled here and never
   * reaches the backend: the backend did not ask, and its own `answer` is for
   * its own questions. A turn that ends or is stopped settles a request still
   * waiting as cancelled, so a tool does not wait on a person the turn no
   * longer has.
   *
   * The answer says what the person did: `accept` carries an answer for each
   * question by its id, and `decline` and `cancel` carry none. Both are
   * answers rather than errors, because the model has to know the person said
   * no.
   */
  ask(questions: AskedQuestion[]): Promise<AskedAnswers>;
}

/**
 * What a tool called with no session behind it is handed.
 *
 * The same host as `ToolCall`, so one function serves both lists, with the two
 * facts about where the call ran made optional: a call with no session behind
 * it has neither, and one made from a session has both. They are absent rather
 * than empty strings so a tool may ask whether there is one, and a tool that
 * needs one throws rather than letting the host guess on the caller's behalf.
 *
 * What is left is the person: `person()` names the caller and `teams()` the
 * teams they are on, `may` and `refusal` answer for them, and the tools that
 * reach a chat or a session take
 * one as an argument instead of reading it from the call. `ask` is left out
 * with the two channel URIs: a call with no chat has nobody in it to ask.
 */
export interface SessionlessToolCall extends Omit<ToolCall, 'session' | 'chat' | 'ask'> {
  /** The session the call was made from, where one was. */
  session?: string;
  /** The chat the call was made from, where one was. */
  chat?: string;
}

/**
 * Who a call made with no session is made by.
 *
 * A window that signed in names its principal, which is who its tools are
 * offered to and who they answer to when they run; the host's own root
 * connection names `root` and is allowed everything. Neither is set when the
 * host has no users directory, where there is nobody to ask and every call is
 * trusted as it always was.
 */
export interface ToolCaller {
  /** The person behind the call, when the host has a users directory. */
  principal?: Principal;
  /** True for this host's own root connection. */
  root?: boolean;
}

/**
 * A token a client pushed, and how long it is good for.
 *
 * `expiresAt` is a wall-clock millisecond, from the `expiresIn` the client
 * sent with it; absent when the client sent none, which the protocol allows
 * when the authorization server named no expiry. A token past it is not spent
 * on a new session, and the client that pushed it is told `auth/required`
 * with `reason: 'expired'` rather than left to find out from a session that
 * failed to start.
 *
 * `resource` and `scopes` are what the client pushed it for: its protected
 * resource, and the scopes it said the token grants, deduplicated and sorted,
 * none where it said none. A token is kept under both, and under the server
 * it was aimed at, as VS Code's host keeps one.
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/agentHostAuthenticationService.ts#L498-L501
 */
export interface Credential {
  token: string;
  expiresAt?: number;
  resource: string;
  scopes: string[];
  /** The one MCP server the client aimed it at: its session and its customization id. */
  target?: { session: string; customizationId: string };
  /** The client's own hint of the account the token is for, kept as it sent it; nothing here reads it yet. */
  accountId?: string;
  /**
   * The account's OpenID Connect ID token, kept as the client sent it.
   *
   * It describes the account the token was issued for, so it is account
   * information rather than a credential: kept with the token for the client
   * that sent it, and read by nothing here.
   * https://github.com/microsoft/agent-host-protocol/blob/c6388ccc/docs/specification/authentication.md#L175-L195
   */
  idToken?: string;
}

/** One connected client and what it is watching. */
export interface Connection {
  /** Where to write messages for this client. */
  peer: Peer;
  /** The identifier the client gave at `initialize`. */
  clientId: string;
  /**
   * The number the listener gave this socket, the one `Tap` reports its frames
   * under. Absent on a connection a caller built without `accept`'s `opened`.
   */
  socket?: number;
  /** The remote address the listener reported for this socket, when it could. */
  address?: string;
  /**
   * The `X-Forwarded-For` text the request carried, as it was sent.
   *
   * The client's claim rather than a measurement: nothing in this host trusts
   * it, and a listener behind a proxy is what makes it worth reading.
   */
  forwardedFor?: string;
  /** The `User-Agent` text the request carried, as sent: a claim, as `forwardedFor` is. */
  userAgent?: string;
  /** The `Origin` text the request carried, as sent: a claim, as `forwardedFor` is. */
  origin?: string;
  /** The path the socket's URL opened on, with no query. */
  path?: string;
  /** The node whose own token admitted it, on the join path. */
  node?: string;
  /**
   * Whether this connection is carried over stdio by an outer host.
   *
   * True on the pipe a nested host serves. A node's socket is relayed too, and
   * says so with `node`. Set from `Opened.relayed`.
   */
  relayed?: boolean;
  /** When the connection was accepted, as a wall-clock millisecond. */
  connectedAt: number;
  /** When the client last sent `ping`, as a wall-clock millisecond. */
  lastPing?: number;
  /** How the client last introduced itself on this socket, which `initialize` and `reconnect` set. */
  arrival?: 'initialize' | 'reconnect';
  /** How many requests on this connection threw, a notification included, which `handle` counts. */
  refused?: number;
  /**
   * The protocol version this connection agreed on at `initialize`.
   *
   * Set from what the negotiation answered, so a later delivery can hold back
   * an action the client's version does not know - the specification says a
   * host MUST NOT behave as a newer version to an older connection. Absent on
   * a connection no handshake has named, such as one a test built by hand, and
   * such a connection is sent everything.
   */
  protocolVersion?: string;
  /**
   * The BCP 47 tag the client sent as `locale` at `initialize` or `reconnect`.
   *
   * What text answered for this client alone is translated into. Absent when
   * the client sent none, and that client reads English.
   */
  locale?: string;
  /**
   * The channels this client is subscribed to, each by the host's own channel
   * whatever spelling the client used: the subscriptions whose actions it is
   * sent, as VS Code's host sends a channel's actions only to a client whose
   * subscription to it is active.
   * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/protocolServerHandler.ts#L4577-L4578
   *
   * Per connection: two clients can subscribe to one channel, and dropping
   * one must not stop the other's stream.
   */
  activeSubscriptions: Set<string>;
  /**
   * The person this connection signed in as, when it did.
   *
   * Per connection for the same reason `tokens` is: the specification says
   * authentication status is per connection, so one person's sign-in is not
   * another's, and it dies with the socket. Absent is not "nobody may do
   * anything" - a host with no user directory has no principal anywhere and
   * refuses nothing.
   */
  principal?: Principal;
  /**
   * Whether this socket arrived on the deployment's own connection token.
   *
   * That token is the host's key, so a socket that presented it is the host:
   * every capability, including a scheme no role names, and it stays the host
   * when somebody signs in or out on it. It is a property of the connection and
   * not a person, so there is no record for it and `authenticate` cannot
   * replace it.
   */
  root?: boolean;
  /**
   * When their credential runs out, if they said.
   *
   * The credential itself is never kept: it is verified once and what is left
   * is who it was, so this is the only thing the expiry path needs beside it.
   */
  principalUntil?: number;
  /**
   * Tokens this client pushed, by protected resource identifier.
   *
   * A token the client aimed at one MCP server, with `authenticate`'s
   * `target`, is kept under its resource and that server together, so a
   * lookup by the resource alone never finds it: the protocol has such a token
   * reach that server and never a backend's own resource.
   *
   * Per connection for the same reason `activeSubscriptions` is, and the specification says
   * so outright: authentication status is per connection, each client
   * authenticating independently. A token one client offered is theirs, spent
   * only on sessions they ask for, and gone when they hang up.
   *
   * Which is also why an automation that fires with nobody connected has
   * none: it is the host's own work rather than any client's, and it runs on
   * the credentials the daemon was started with.
   */
  tokens: Map<string, Credential>;
  /**
   * Whether this client is a VS Code window that cannot address an
   * `ahp-session:` session: it names itself `vscode-editor-window` or
   * `vscode-agents-window` and does not declare `vscode.ahpSessionUris`. Such a
   * window is shown no `ahp-session:` session, as the reference host hides one
   * from it.
   * https://github.com/microsoft/vscode/blob/58a595f76bdc150460d7e0d279d26cc6fc577b0a/src/vs/platform/agentHost/node/protocolServerHandler.ts#L1054-L1055
   */
  legacySessionUris?: boolean;
  /**
   * Whether this client is a VS Code window that cannot address an opaque
   * chat: it names itself as above and does not declare `vscode.ahpChatUris`.
   * Such a window reads a chat's session out of its URI, so it is shown only
   * shaped chats in the session they name.
   * https://github.com/microsoft/vscode/blob/58a595f76bdc150460d7e0d279d26cc6fc577b0a/src/vs/platform/agentHost/node/protocolServerHandler.ts#L4344-L4351
   */
  legacyChatUris?: boolean;
}

/**
 * The clients connected to this host, as places a resource can come from.
 *
 * The protocol is symmetrical about `resource*`: the ten methods a client
 * calls on a host are the ten a host may call on a client, with the same
 * params and the same results, and the receiver decides whether to allow the
 * operation whichever way round it went. What that is *for* is a client that
 * serves something the host has no way to reach - a plugin's virtual files,
 * an editor's unsaved buffers, a filesystem provider - which the host
 * addresses as `vscode-agent-client://<clientId>/<scheme>/<authority>/<path>`,
 * as the reference host does.
 *
 * So this is not a port handed in: it is built out of the connections a host
 * already has. Each method names the client it asks, and the URI is the one
 * that client knows.
 */
export interface Clients {
  /** Every client currently connected, by the id it gave at `initialize`. */
  ids(): string[];
  /**
   * The connected client a URI under the client scheme names, or nothing for
   * any other URI.
   */
  owner(uri: string): string | undefined;

  /** Read a file the client serves. */
  read(client: string, uri: string, encoding?: string): Promise<unknown>;
  /** List a directory the client serves. */
  list(client: string, uri: string): Promise<unknown>;
  /** Ask the client what a URI actually is. */
  resolve(client: string, uri: string): Promise<unknown>;
  /** Write a file the client serves. */
  write(client: string, uri: string, content: { data: string; encoding?: string; create?: boolean; overwrite?: boolean }): Promise<unknown>;
  /** Delete one: the protocol's `resourceDelete`. */
  delete(client: string, uri: string, recursive?: boolean): Promise<unknown>;
  /** Move one. Both URIs must be the same client's. */
  move(client: string, source: string, destination: string, failIfExists?: boolean): Promise<unknown>;
  /** Copy one. Both URIs must be the same client's. */
  copy(client: string, source: string, destination: string, failIfExists?: boolean): Promise<unknown>;
  /** Make a directory. */
  mkdir(client: string, uri: string): Promise<unknown>;
  /** Ask to watch one, and get back the channel the client will report on. */
  watch(client: string, uri: string, options?: Record<string, unknown>): Promise<unknown>;
  /** Ask the client for access to one of its resources. */
  request(client: string, uri: string, access: { read?: boolean; write?: boolean }): Promise<unknown>;
}

/** A protocol server. One host serves many connections. */
export interface Host {
  /**
   * Take a new client and return what answers it.
   *
   * The result's `handle` answers requests; its `close` must be called when
   * the connection drops, or the client's subscriptions leak.
   *
   * The person is the one the socket resolved to, when it resolved to
   * somebody: a caller that admitted the connection on a personal connection
   * token passes what it found, so the first command is served as them
   * without an `authenticate`. Absent is a connection that is nobody, which is
   * what the deployment's own token has always produced.
   *
   * `opened` is what the listener knew of the socket - its number, the remote
   * address and the `X-Forwarded-For` claim - and is kept on the connection
   * for as long as it lasts. A caller that builds a connection by hand passes
   * none, and the row says nothing about where it came from.
   */
  accept(peer: Peer, principal?: Principal, root?: boolean, opened?: Opened): {
    /** Answer one request from this client, with the hook for work after its response is written. */
    handle(request: Request, defer?: Defer): Promise<unknown>;
    /** Drop this client's subscriptions and state. */
    close(): void;
    /** What becomes of this client when it stays silent after a ping, by `silentClients`. */
    silent: Silent;
    /**
     * The names of the handlers this connection is served from.
     *
     * The table is built per connection, so this is where a caller outside the
     * host can see what it holds. The suite reads it to assert that every one
     * of them is classified in `GATE`: a handler added and classified nowhere
     * is a method nobody decided about, and a test that fails on the next run
     * is how that is caught rather than the method being served to anybody.
     */
    methods: readonly string[];
  };
  /** How many clients are currently connected. */
  connections(): number;
  /** The last locale a client sent, by client id, or `undefined` when it sent none. */
  localeOf(clientId: string): string | undefined;
  /**
   * The sessions with a turn running or waiting on a person, by URI.
   *
   * What an embedder asks before it takes the host down, since every session's
   * process goes with it.
   */
  turning(): string[];
  /**
   * Take no new turn from now on, saying why, or take them again.
   *
   * What an embedder about to go asks for, and it asks before it reads
   * `turning`: a turn that starts between that read and the close which
   * follows is a turn the close ends, and a check a turn can slip past is no
   * check. The words are the embedder's, since only it knows what it is doing,
   * and they are what the client that asked for the turn is told.
   *
   * A turn already running is untouched and still named by `turning`.
   * `undefined` takes turns again, which is what an embedder that decided to
   * stay asks for.
   */
  refuseTurns(why: string | undefined): void;
  /**
   * The connected clients, as places a resource can come from.
   *
   * Used by this host to answer a `resource*` command naming a URI a client
   * published, and exposed so an embedder can read one directly.
   */
  clients: Clients;
  /**
   * The clients connected now, as rows rather than as resource places.
   *
   * `clients` above answers where a client's resources come from; this answers
   * who is connected, where each socket came from and when it arrived. It is
   * the source `x-ahpd-clients://` lists, and an embedder may read it to see
   * what it is serving.
   */
  clientRegistry: ClientRegistry;
  /**
   * Replace the tools this host contributes.
   *
   * Full replacement, which is what `session/serverToolsChanged` means, and
   * every running session is told. Sessions started after this get the new
   * set; the ones already running get it on their next turn, because a
   * backend is offered its tools when its process starts.
   */
  setTools(tools: HostTool[]): void;
  /**
   * The tools a person may call with no session behind the call.
   *
   * The other list, for the other place tools run: the tools that say
   * `sessionless: true`, less those the caller may not do by their `grant`,
   * Built for one
   * caller and meant for one request - the principal decides both what is
   * offered and who a tool answers to - so nothing here is kept between calls.
   */
  sessionlessTools(caller: ToolCaller): BoundTool[];
  /**
   * Who a token this host minted for a session off itself belongs to, or
   * nothing for a token it does not hold.
   *
   * The model gateway's `whose`: a session in a machine whose profile sets
   * `modelGateway` calls with its chat's own token, and the answer is the
   * session, the chat, its owner, the owner's principal and the scope it is
   * charged to. A token is held while the host inside that chat runs, and
   * nothing answers it once the chat closes or the session is removed.
   */
  whose(token: string): SessionTokenHolder | undefined;
  /**
   * Whom work for an owner acts for: the host itself, a person, or nothing.
   *
   * The answer a host tool call and a model gateway token get for a session's
   * owner, handed to the daemon so a plugin can ask it about the owner of one
   * of its records. A `root:` or `plugin:` owner, and no owner at all, is the
   * host. A `user:` owner is the person this process met, else the one the
   * users file names. Anybody else - a person the file does not name, a team,
   * a project - is nothing, which every caller refuses on.
   */
  actingFor(owner: Owner | undefined): Promise<{ root: true } | { principal: Principal } | undefined>;
  /**
   * Take a new fold of the options, keeping every open session.
   *
   * The options a host is built over are what a daemon folds its plugins into,
   * and a plugin that loads, unloads or changes its options while the daemon
   * runs is a new fold of the same base. This is how that fold reaches a
   * running host: the options are changed in place, so every area that read
   * one reads the new value, every open session is retooled, and one
   * `root/agentsChanged` says the agent list moved.
   *
   * A port or a resource scheme is not swapped live. A store is one the host
   * was built over, and a scheme names URIs a client has already been handed,
   * so a fold that differs in either is refused whole and the host keeps the
   * options it has. The answer is why the fold was refused, or `undefined` when
   * it was taken.
   *
   * An agent the fold drops but that still has an open session is kept, so no
   * session is left running on nothing. Ending those sessions first is the
   * caller's to do, with `endSessionsOf`.
   */
  replace(folded: HostOptions): string | undefined;
  /**
   * End every session running on one agent, as a disposal ends one.
   *
   * What an embedder does before it unloads the plugin that brought the agent:
   * a backend gone from the host with sessions still on it is a session that
   * can never turn again. Each one is removed the way `session/disposeSession`
   * removes it - its chats closed, its directory told, every client sent
   * `root/sessionRemoved` - and one that could not be removed is logged rather
   * than stopping the rest.
   */
  endSessionsOf(agent: Agent | string): Promise<void>;
  /**
   * Do with the sessions running on one agent what `agentOffSessions` says,
   * for an agent that was just turned off.
   *
   * Under `sleep` each one is put to sleep, its running turn stopped and its
   * row, its chats and its backend's id kept, and one that could not be is
   * logged with why. Under `finish` one with a running turn is put to sleep
   * once its turns have ended, unless the agent is turned on first, and any
   * other one at once. A message queued meanwhile stays pending, and runs
   * when the agent is turned on.
   */
  agentTurnedOff(agent: Agent | string): Promise<void>;
  /**
   * Keep awake the sessions on one agent that was just turned on again, from
   * off or from paused, where `agentTurnedOff` under `finish` left them to
   * sleep once their turns end, and run the messages queued on its sessions
   * while it was off or paused: a sleeping session that holds one is woken
   * for it, and any other stays asleep.
   */
  agentTurnedOn(agent: Agent | string): Promise<void>;
  /**
   * Ask one served agent what it offers again, now, and publish the answer:
   * its models, its commands, its customizations and its account, as at a
   * start. For an agent whose sign-in or install just ended well, so a
   * client's page shows what it offers without a session opening it first.
   * A provider this host does not serve is nothing to ask.
   */
  probeAgain(provider: string): void;
  /**
   * Say that a restart is what puts the configuration in force.
   *
   * The root's config carries the read-only value `ahpd.restartNeeded: true`
   * from here on, set with the host's own `root/configChanged`. A connection
   * watching the root is also sent `x-ahpd/restartNeeded` with
   * `{ channel: "ahp-root://" }` as it is set. The mark lives only in memory,
   * so a restarted daemon starts without it, and a second call sends nothing:
   * the mark is the same fact said once.
   */
  markRestartNeeded(): void;
  /**
   * Say each daemon config value that changed under the root.
   *
   * For a write to the daemon's file that no client's `root/configChanged`
   * made: a plugin command over the plugins channel or at the terminal, which
   * asks the daemon to apply what it wrote, or a paths command the daemon
   * serves. Each changed value goes to the root as the host's own
   * `root/configChanged`, and a key the file no longer holds as `null`, as
   * VS Code says a host-side root value change.
   */
  daemonValuesChanged(): Promise<void>;
  /**
   * Stop what this host runs, once, while the process stays up.
   *
   * From the first call no automation fires and no session, terminal or
   * automation run starts. Every session's chats end, with their agents and any
   * turn still running, and every terminal; once those have exited or
   * `HOST_CLOSE_WAIT_MS` has passed, the automation store and then the session
   * store close, writing what is waiting and nothing after. A step that throws
   * is logged and the rest still run. What a process does before it hands the
   * stores to another. Every call answers the one close, which settles when
   * the stores are closed.
   */
  close(): Promise<void>;

  /**
   * Open a terminal of the host's own for one person, running one shell line.
   *
   * The terminal is on the root's list and its channel can be subscribed to,
   * typed into and disposed, but only by its owner, the root connection and a
   * holder of `*:*`; on a host with no users directory, by anybody, as every
   * terminal is. It stays once its line exits, so what it wrote can be read,
   * until `dispose`. Nothing on a host with no terminal store, or one that is
   * closing.
   */
  ownedTerminal(asked: OwnedTerminalOptions): OwnedTerminal | undefined;

  /**
   * Send one `root/progress` frame to the connections that may see the
   * terminals `owner` owns: theirs, the root connection's, and those of a
   * holder of `*:*`; on a host with no users directory, every connection.
   */
  progress(owner: Principal | undefined, frame: ProgressFrame): void;
}

/** What `Host.ownedTerminal` opens a terminal with. */
export interface OwnedTerminalOptions {
  /** The terminal's title. */
  name: string;
  /** The shell line it runs, once, and exits. */
  command: string;
  /** The shell the line runs in, absolute. The store's own choice when absent. */
  shell?: string;
  /** Variables over the store's own allowlist. */
  env?: Readonly<Record<string, string>>;
  /** Whose it is. Nobody is the root connection's, or anybody's on a host with no users directory. */
  owner: Principal | undefined;
  /** The client that asked, which holds the terminal's claim. */
  client: string;
}

/** A terminal `Host.ownedTerminal` opened. */
export interface OwnedTerminal {
  /** Its channel, which the root's list names. */
  uri: string;
  /** Hear each piece of what it writes, escape sequences and all. */
  onData(listen: (data: string) => void): void;
  /** Its exit code once its process goes, or `undefined` when it gave none. */
  exited: Promise<number | undefined>;
  /** End its process and every process in its group at once. */
  end(): void;
  /**
   * Type one secret line and Enter into it: `\r` under a pseudoterminal, `\n`
   * on pipes. From then on the terminal writes `<secret>` wherever its output
   * holds the text, in what it keeps and what it sends, before the text is
   * typed. Throws, and types nothing, where the terminal cannot hide a value
   * or has exited. Nothing is said of the text: no log line, no action.
   */
  typeHidden(text: string): void;
  /** Take it off the host: its process, its channel, its place on the list and its owner. */
  dispose(): void;
}

/** One `root/progress` frame, less the channel, which is the root's. */
export interface ProgressFrame {
  progressToken: string;
  progress: number;
  /** Present on the last frame, equal to `progress`. */
  total?: number;
  message?: string;
  _meta?: Record<string, unknown>;
}
