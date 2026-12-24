import { DEFAULT_TERMINAL_AUTO_APPROVE_RULES } from '../access/commandautoapprover.js';
import { APPROVAL_KEYS } from '../access/personrules.js';
import { computerSource } from '../machines/computers.js';
import type { Connection } from '../types/host.js';
import { idOf } from '../sessions/catalog.js';
import type { Grant, Principal } from '../types/users.js';
import type { Owner } from '../types/usage.js';
import { covers, teamsOf } from '../usage/scopes.js';
import { ownerOfPrincipal } from '../utils/values.js';
import { ROOT, AUTOMATIONS, SHARED_SCHEME, annotatedResourceOf, isRootChannel, schemeOf, spaceOf } from './channels.js';
import type { HostContext } from './context.js';
import type { ChannelKind } from './channels.js';

export const GREETINGS = new Set(['initialize', 'reconnect', 'ping']);

/**
 * Whether a connection is held to the grants its principal holds.
 *
 * The host's root connection never is. A host with a users directory holds
 * every other connection to them. A host with none trusts whoever reaches it,
 * as `docs/sdk/USERS.md` says, except a plugin's own connection: its entry's
 * `grants` are what it may do, and a one-person host is no reason to let it do
 * more. Every grant check that a host with no directory skips asks this, so
 * the exception is written once.
 *
 * It takes a connection, or a sessionless tool's caller, which has the same
 * two fields.
 */
export const heldToGrants = (connection: { root?: boolean; principal?: Principal | undefined } | undefined, directory: boolean): boolean =>
  connection?.root !== true && (directory || connection?.principal?.plugin !== undefined);

/** One entry of a table by method name, reading only the table's own keys, so `constructor` names no method. */
export const ownIn = <T>(table: Readonly<Record<string, T>>, name: string): T | undefined =>
  (Object.hasOwn(table, name) ? table[name] : undefined);

/**
 * What each command needs, by subject and operation.
 *
 * One entry per gated method, and one operation rather than the half of a
 * subject it is a part of: the file's ten methods are ten operations, and
 * `session:rename` is what a title is. With the
 * built-in roles the answer is the same as it was under the verb, because a
 * built-in holds the whole group; what changes is that a role of one's own may
 * now hold one act instead of half a subject.
 *
 * `subscribe` is not here because its subject is the channel rather than the
 * method, and `capabilityFor` is what reads it through `channelRead`. A method
 * with no entry anywhere is one nobody classified, and `capabilityFor` refuses
 * it rather than reading the absent row as "needs nothing": the methods that
 * need nothing are `UNGATED`'s, said out loud, so that an entry nobody wrote
 * fails closed instead of being served to anybody who is connected.
 */
export const NEEDS: Record<string, Grant> = {
  // file, one operation per method, in the order the protocol declares them.
  resourceList: 'file:list',
  resourceRead: 'file:get',
  resourceResolve: 'file:resolve',
  createResourceWatch: 'file:watch',
  completions: 'file:list',
  resourceWrite: 'file:put',
  resourceDelete: 'file:delete',
  resourceMkdir: 'file:mkdir',
  resourceMove: 'file:move',
  resourceCopy: 'file:copy',
  resourceRequest: 'file:request',

  // session
  listSessions: 'session:list',
  resolveSessionConfig: 'session:state',
  sessionConfigCompletions: 'session:state',
  createSession: 'session:create',
  // A conversation staged for a session that is not made yet is part of making
  // it, so it asks what the session itself asks.
  'vscode/stageCreateSessionImportChunk': 'session:create',
  // Importing one adopts it, which makes the session this host's own.
  'vscode/importSession': 'session:create',
  disposeSession: 'session:dispose',
  /*
   * The reference client's own methods, which were served and classified
   * nowhere until the staleness test learned to see a quoted name. They act on
   * a session's worktree, artifacts and state file, so they answer to the
   * session's own operations - and a role that may not write a session may not
   * make it a tree.
   */
  'vscode/getAgentHostSessionStateFile': 'session:state',
  'vscode/createAgentHostDetachedWorktree': 'session:worktree',
  'vscode/claimAgentHostDetachedWorktree': 'session:worktree',
  'vscode/sessionWorktreeCleanup': 'session:worktree',
  'vscode/measureWorktreeDiskUsage': 'file:list',
  'vscode/moveSession': 'chat:move',
  'vscode/cancelWorktreeDiskUsage': 'file:list',
  'vscode/prepareSessionWorktreeCleanup': 'session:worktree',
  'vscode/listManagedWorktrees': 'session:worktree',
  'vscode/cleanupManagedWorktree': 'session:worktree',
  'vscode/setAgentHostDetachedWorktreeArchived': 'session:worktree',
  'vscode/deleteAgentHostDetachedWorktree': 'session:worktree',
  'vscode/reconcileAgentHostDetachedWorktrees': 'session:worktree',
  'vscode/removeSessionArtifact': 'session:artifacts',
  // Reading a session's artifact status is reading the session.
  'vscode/artifactIntegrations': 'session:state',
  // A window's offer of its own integrations is part of what it records on a session's artifacts.
  'vscode/clientArtifactIntegrations/register': 'session:artifacts',
  'vscode/clientArtifactIntegrations/update': 'session:artifacts',
  // Removing a multi-root workspace undoes the folder action that recorded it.
  'vscode/detachSessionsFromWorkspace': 'session:folders',
  /*
   * Stopping a background task is ending work a chat is running, which is the
   * grant `chat/turnCancelled` takes: a role that may not cancel a turn may not
   * kill the shell a turn started either.
   */
  'vscode/stopBackgroundWork': 'chat:cancel',
  /*
   * An answer to a shell's prompt is what `chat/inputCompleted` is, said on
   * the chat and outside its state, so it asks the same grant.
   */
  'vscode/answerShellAuthentication': 'chat:answer',
  /*
   * Moving a call to the background ends nothing: the work goes on and the
   * turn goes on without the call's real answer, which is what a steering
   * message does to a turn, so it asks what `chat/pendingMessageSet` asks.
   * Stopping the row it becomes still asks for `chat:cancel`.
   */
  'x-ahpd/backgroundToolCall': 'chat:send',

  // chat
  createChat: 'chat:create',
  // A chat's workspace is its folder, and the folders are what `chat:folders` grants.
  'vscode/setChatWorkspace': 'chat:folders',
  disposeChat: 'chat:dispose',
  /*
   * `chat:move` rather than the `session:write` the plan named, because
   * host/46 has landed and this is the operation it reserved for exactly this
   * method - task 02's table in that plan, row `moveChat`. A chat lives in a
   * session, so `session:write` still covers it: a role written before there
   * was a move to grant means what it meant.
   */
  moveChat: 'chat:move',
  fetchTurns: 'chat:turns',

  // terminal, because opening one is the act; reading one is the channel.
  createTerminal: 'terminal:create',
  disposeTerminal: 'terminal:dispose',

  /*
   * A destination socket on this host's own network. The grant is its own
   * rather than a file's, because what it reaches is a host and a port and
   * not a folder: a role that may read files has not thereby agreed to let a
   * client open a connection to anything this machine can reach.
   */
  createTcpConnection: 'tcp:connect',

  // automation
  listAutomationTriggerDefinitions: 'automation:list',
  fetchAutomationRuns: 'automation:list',
  runAutomation: 'automation:run',
  // A deletion is the catalogue's remove action, and the acknowledgement only
  // drops the receipt it left.
  'vscode/deleteAutomation': 'automation:remove',
  'vscode/acknowledgeAutomationDeletion': 'automation:remove',

  // container
  //
  // Starting a container and running a host in it is this host's Docker access
  // by proxy, so it is a grant of its own rather than the machine scheme's
  // operations: the params name a workspace folder, not a `computer://` URI.
  'vscode/devContainers/connect': 'container:connect',
  // The listing is what a window offers as a folder to reconnect to, and a
  // reconnect is a connect: reading it takes the same grant.
  'vscode/devContainers/listFolderContainers': 'container:connect',
  'vscode/devContainers/connectEnvironment': 'container:connect',
  'vscode/devContainers/removeEnvironment': 'container:remove',
  'vscode/devContainers/disconnect': 'container:disconnect',
  'vscode/devContainers/relaySend': 'container:relay',
  /*
   * Stopping or removing a folder's dev container is the act, and the machine
   * it acts on is the one the folder is: `computer:write` is asked beside the
   * operation in `capabilityFor`, as it is for a session naming a source.
   */
  'vscode/devContainers/stop': 'container:stop',
  'vscode/devContainers/remove': 'container:remove',

  // diagnostics
  'vscode/collectAgentHostDebugLogs': 'diagnostics:logs',
  'vscode/cancelAgentHostDebugLogs': 'diagnostics:logs',
  'vscode/readAgentHostDebugLogsChunk': 'diagnostics:logs',
  // A window's timing records become the host's diagnostic spans.
  'vscode/reportAgentHostFirstResponse': 'diagnostics:logs',
  'vscode/reportChatUserInteraction': 'diagnostics:logs',
  getNetworkDiagnosticsInfo: 'diagnostics:network',
  // The window asks this beside `getNetworkDiagnosticsInfo`, for the same
  // troubleshooting pane, so it needs the same grant.
  getManagedSettingsDiagnostics: 'diagnostics:network',
  diagnosticsFetch: 'diagnostics:fetch',
  /*
   * Stopping the daemon, which the window's own host answers. It is the one
   * method that ends every session on this machine, so it is a host-wide
   * change and not the window's.
   */
  shutdown: 'config:change',

  /*
   * A changeset is a session's, so running an operation on it writes to the
   * session as well as to its files. `capabilityFor` asks for both, and this is
   * the session half.
   */
  invokeChangesetOperation: 'session:changes',
};

/**
 * What each client action needs, by the operation it performs.
 *
 * One row per action type the protocol lets a client originate, which is what
 * makes the set checkable: `IS_CLIENT_DISPATCHABLE` is exhaustive over the
 * protocol's actions, so an action nobody classified is an action a client may
 * send that this host has not decided about, and the staleness test fails
 * rather than the dispatch being served to anybody.
 *
 * An operation rather than the channel's kind, because the channel already
 * says where the action goes and the operation says what it does: typing in a
 * terminal is `terminal:input` and titling it is `terminal:rename`, and a role
 * may hold one without the other.
 */
export const ACTION_NEEDS: Record<string, Grant> = {
  // root
  'root/configChanged': 'config:change',

  // session
  'session/titleChanged': 'session:rename',
  'session/activeClientSet': 'session:attach',
  'session/activeClientRemoved': 'session:attach',
  'session/workingDirectorySet': 'session:folders',
  'session/workingDirectoryRemoved': 'session:folders',
  'session/workingDirectoryReplaced': 'session:folders',
  'session/customizationToggled': 'session:configure',
  'session/mcpServerStartRequested': 'session:configure',
  'session/mcpServerStopRequested': 'session:configure',
  'session/mcpServerBackgroundRequested': 'session:configure',
  'session/isReadChanged': 'session:mark',
  'session/isArchivedChanged': 'session:mark',
  'session/configChanged': 'session:configure',

  // chat
  'chat/turnStarted': 'chat:send',
  'chat/turnResume': 'chat:send',
  'chat/pendingMessageSet': 'chat:send',
  'chat/pendingMessageRemoved': 'chat:send',
  'chat/queuedMessagesReordered': 'chat:send',
  'chat/turnCancelled': 'chat:cancel',
  'chat/toolCallConfirmed': 'chat:answer',
  'chat/toolCallResultConfirmed': 'chat:answer',
  'chat/inputAnswerChanged': 'chat:answer',
  'chat/inputCompleted': 'chat:answer',
  'chat/toolCallComplete': 'chat:tool',
  'chat/toolCallContentChanged': 'chat:tool',
  'chat/draftChanged': 'chat:draft',
  'chat/workingDirectorySet': 'chat:folders',
  'chat/workingDirectoryRemoved': 'chat:folders',
  'chat/isReadChanged': 'chat:mark',
  'chat/isArchivedChanged': 'chat:mark',
  'chat/truncated': 'chat:truncate',
  // A chat's own config is its session's config, set for one chat.
  'chat/configChanged': 'session:configure',

  // a changeset and a session's annotations are the session's own review.
  'changeset/filesReviewChanged': 'session:review',
  'annotations/set': 'session:review',
  'annotations/updated': 'session:review',
  'annotations/removed': 'session:review',
  'annotations/entrySet': 'session:review',
  'annotations/entryRemoved': 'session:review',

  // a shared resource: carets are a read of the file, a change a write to it.
  'x-ahpd-shared/selected': 'file:get',
  'x-ahpd-shared/changed': 'file:put',
  // Saying one edits is said only by one who may write.
  'x-ahpd-shared/editing': 'file:put',

  // terminal
  'terminal/input': 'terminal:input',
  'terminal/resized': 'terminal:resize',
  'terminal/claimed': 'terminal:claim',
  'terminal/titleChanged': 'terminal:rename',
  'terminal/cleared': 'terminal:clear',

  // automation
  'automation/createRequested': 'automation:create',
  'automation/updateRequested': 'automation:update',
  'automation/removed': 'automation:remove',
  'automationRun/cancelRequested': 'automation:cancel',
};

/**
 * Where each gated method names the resource it touches (#39713, ADR-0037).
 *
 * A rule bounds a *path*, and a method that names its target under a key this
 * table does not know is a method no rule can bound. So the table is the whole
 * of where the gate looks, and a file method missing from it is refused for a
 * bounded principal rather than admitted: an unlisted key is a hole in the
 * rule, and a hole is the whole disk. A new file method adds its keys here, or
 * it reaches nobody whose reach is bounded.
 */
export const TARGETS: Record<string, readonly string[]> = {
  resourceList: ['uri'],
  resourceRead: ['uri'],
  resourceResolve: ['uri'],
  createResourceWatch: ['uri'],
  completions: ['uri'],
  resourceWrite: ['uri'],
  resourceDelete: ['uri'],
  resourceMkdir: ['uri'],
  resourceMove: ['source', 'destination'],
  resourceCopy: ['source', 'destination'],
  resourceRequest: ['uri'],
};

/**
 * The methods no capability covers, and why each.
 *
 * `initialize`, `reconnect` and `ping` are the handshake: a client that cannot
 * reach them cannot be told where to sign in, so gating them is a door with the
 * key on the inside. `authenticate` is how a person signs in, and gating it
 * would be a loop with no way out. `subscribe` is classified by its channel in
 * `capabilityFor` rather than by name, and is listed here only so the staleness
 * test sees it accounted for.
 */
export const UNGATED = new Set([
  'initialize', 'reconnect', 'ping', 'authenticate', 'subscribe',
  // A boolean about whether this machine has Docker and the CLI, which the
  // reference client asks before it can ask for anything else. It does start
  // something: the launcher runs `docker --version` to answer it. A port is expected to
  // hold that answer rather than spawn per call, because this is reachable by
  // a connection that has not signed in, and the one this repository ships
  // does.
  'vscode/devContainers/isDockerAvailable',
  // Which engines this host runs, and which one holds a source's container: a
  // read-only answer asked before a client offers a form, as the question
  // above is.
  'vscode/devContainers/getEngines',
  /*
   * Notifications, which cannot be refused *here*: the notification path
   * returns before this boundary, because a frame with no id has nowhere to
   * carry an error.
   *
   * `unsubscribe` costs nothing to allow. `dispatchAction` is gated all the
   * same, one layer in, at the top of `applyDispatch` and by the channel it
   * names - see `dispatchNeeds`. It has to be: `terminal/input` writes to a
   * shell, and root state hands every open terminal's URI to anybody who
   * completes a handshake, so an ungated dispatch is arbitrary command
   * execution by a connection that never signed in.
   */
  'dispatchAction', 'unsubscribe',
]);

/**
 * What reading a channel of each kind needs.
 *
 * One operation, because a subscribe is one act: it takes a snapshot and keeps
 * taking it, which is what the read of that channel is - `session:state` for a
 * session, its annotations and its changesets, `chat:turns` for a chat,
 * `terminal:output` for a shell.
 *
 * The space the channel's own scheme puts it in decides, and `kind` is the
 * fallback for a channel no scheme speaks for - a session held as
 * `<provider>:/<id>`, a terminal VS Code names `agenthost-terminal:/<id>`.
 * `channelKind` in `createHost` is what answers that.
 *
 * A plugin channel needs the grant its plugin registered, `served`, which the
 * caller reads off `HostOptions.channels`.
 *
 * What is left - a `file:` URI, a resource watch, an `x-` scheme no plugin
 * serves - is `file:watch`, the operation
 * `createResourceWatch` requires to hand a watch over.
 */
export const channelRead = (channel: string, kind: ChannelKind, served?: Grant): Grant => {
  if (served !== undefined) return served;
  if (channel.startsWith('ahp-automation')) return 'automation:list';
  // A shared resource hands over the file's text, so it is a read of the file.
  if (schemeOf(channel) === SHARED_SCHEME) return 'file:get';
  // A resource's comments are a read of the resource.
  const commented = annotatedResourceOf(channel);
  if (commented !== undefined) return `${schemeOf(commented) || 'file'}:get` as Grant;
  const space = spaceOf(channel);
  if (space === 'chat') return 'chat:turns';
  if (space === 'terminal' || kind === 'terminal') return 'terminal:output';
  if (space === 'session' || kind === 'session') return 'session:state';
  return 'file:watch';
};

/**
 * What dispatching into a channel needs, beyond the action's own operation.
 *
 * Only two things are left, because `ACTION_NEEDS` answers every action type a
 * client may send and the action is a better answer than its channel: which
 * part of the host is being driven says nothing about what is being done to
 * it.
 *
 * `ahp-root://` is the one channel read with the action as well. Every key a
 * `root/configChanged` names is one value for the whole host, which every
 * session and every client reads, so a push changes the host for everybody and
 * needs `config:change`, and so does a `replace`. A push of only the approval
 * keys, `APPROVAL_KEYS`, needs a sign-in, since on a host with users each
 * person's are their own, unless it brings a regular expression VS Code's
 * default table does not have. A push of `workspaceTrust`
 * alone needs `trust:push`, which the `trust:write` group covers: it is the
 * answer about the folders sessions load their projects from. A push of
 * `permissions` alone needs `config:permissions`, the host's permission rules
 * applying to every session, and `pushedPermissionsNeed` asks it of any push
 * that names them. A push that names no key changes nothing, and needs a
 * sign-in and no grant (`undefined`).
 *
 * The other is `file:watch` for a channel that is neither a session's nor a
 * terminal's - a `file:` URI, a resource watch - the grant a watch is handed
 * under. The automations are the one `other` that has actions of its own, and
 * those are `ACTION_NEEDS`' to say.
 *
 * A dispatch is a notification, so what it gets on refusal is `rejectionReason`
 * on the channel rather than an error code.
 */
/**
 * `config:permissions` for a push on the root that names `permissions`, beside
 * whatever its other keys need, and nothing for any other action.
 */
export const pushedPermissionsNeed = (channel: string, action?: Record<string, unknown>): Grant | undefined => {
  if (!isRootChannel(channel) || action?.type !== 'root/configChanged') return undefined;
  const config = action.config;
  return typeof config === 'object' && config !== null && Object.hasOwn(config, 'permissions') ? 'config:permissions' : undefined;
};

/**
 * Whether pushed terminal rules hold a `/.../` key VS Code's default table does
 * not. A person's rules are their own, but every expression runs in the
 * daemon's one thread, so a slow one stalls it for every person, and only a
 * person who may change the host may bring a new one.
 */
const newExpressionIn = (rules: unknown): boolean =>
  typeof rules === 'object' && rules !== null
  && Object.keys(rules).some((key) => key.length > 1 && key.startsWith('/') && /\/[a-z]*$/u.test(key) && !Object.hasOwn(DEFAULT_TERMINAL_AUTO_APPROVE_RULES, key));

export const dispatchNeeds = (channel: string, kind: ChannelKind, action?: Record<string, unknown>): Grant | undefined => {
  if (isRootChannel(channel)) {
    if (action?.type !== 'root/configChanged' || action.replace === true) return 'config:change';
    const config = (typeof action.config === 'object' && action.config !== null
      ? action.config
      : {}) as Record<string, unknown>;
    const keys = Object.keys(config);
    if (keys.length === 0) return undefined;
    if (keys.every((key) => key === 'workspaceTrust')) return 'trust:push';
    if (keys.every((key) => APPROVAL_KEYS.includes(key))) return newExpressionIn(config.terminalAutoApproveRules) ? 'config:change' : undefined;
    return keys.every((key) => key === 'permissions') ? 'config:permissions' : 'config:change';
  }
  // A shared resource's actions say what they need in `ACTION_NEEDS`.
  if (schemeOf(channel) === SHARED_SCHEME || annotatedResourceOf(channel) !== undefined) return undefined;
  return kind === 'other' && !channel.startsWith('ahp-automation') ? 'file:watch' : undefined;
};

/**
 * The grant a session's own change needs beyond the write, when the setting it
 * carries names a source.
 *
 * Picking `disposable:<profile>` or `devcontainer://<folder>` makes a machine
 * for the session as surely as `createSession` does, and is held to what
 * `createSession` is held to.
 * A `computer://<id>` that already exists names no source, so a session moving
 * between machines that are already there is no write here.
 *
 * Beside `dispatchNeeds` rather than inside it, because that one is asked of a
 * channel as well as of an action, and only a session's own change carries a
 * `computer`.
 */
export const computerNeeds = (action: Record<string, unknown>): Grant | undefined => {
  if (action.type !== 'session/configChanged') return undefined;
  const config = (typeof action.config === 'object' && action.config !== null
    ? action.config
    : {}) as Record<string, unknown>;
  return computerSource(config.computer) === undefined ? undefined : 'computer:write';
};

/**
 * Whether this connection is somebody who may read the daemon's own settings.
 *
 * The keys `HostOptions.rootConfig` carries are `config:read`'s and not
 * `config:write`'s, because a write names a key and a read names a value - and
 * one of those values may be a credential.
 * The read is the whole group rather than the `settings` operation beside it:
 * what is behind it is every key the daemon holds, not one of them.
 * The host's own root holds every grant, as it does at every other gate. A
 * host with no people directory serves the whole root config to every
 * connection but a plugin's own, as the reference host serves it to every
 * client; a plugin there is held to its grants (`heldToGrants`).
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/protocolServerHandler.ts#L4307-L4317
 */
export const seesConfig = (connection: Connection | undefined, directory: boolean): boolean =>
  !heldToGrants(connection, directory) || connection?.principal?.can('config:settings') === true;

/**
 * Whether this connection is somebody who may read the account an agent bills to.
 *
 * The account is the operator's: an email and a plan, out of the CLI this
 * daemon runs. Under a people directory, root state is readable before anybody
 * signs in, so a connection that is not the host and does not hold
 * `account:read` is shown none of it - decision
 * `an-agent-account-is-shown-to-account-readers`, against a remote guest. A
 * host with no directory has no guests, and serves the account to every
 * connection but a plugin's own, as the reference host serves an agent's
 * account in the root config every client reads.
 *
 * `account:status`, the operation, rather than the read group: a role that
 * holds the group covers it, as a role holding `config:read` covers the
 * settings this host asks for by their own operation.
 */
export const seesAccount = (connection: Connection | undefined, directory: boolean): boolean =>
  !heldToGrants(connection, directory) || connection?.principal?.can('account:status') === true;

/** The kinds of channel a family of client action can belong on. */
export type Home = 'session' | 'terminal' | 'automations' | 'root' | 'watch' | 'shared';

/**
 * Each family of client action, by the part of its type before the slash:
 * the kind of channel it belongs on.
 *
 * An action on a channel of another kind is refused before any handler reads
 * it, since a handler acts on the action and not on the channel. What
 * dispatching one needs is `ACTION_NEEDS`, which reads the action rather than
 * the family; a watch's actions are its owner's to say.
 */
export const ACTION_HOMES: Record<string, { home: Home }> = {
  session: { home: 'session' },
  chat: { home: 'session' },
  annotations: { home: 'session' },
  changeset: { home: 'session' },
  terminal: { home: 'terminal' },
  automation: { home: 'automations' },
  automationRun: { home: 'automations' },
  root: { home: 'root' },
  resourceWatch: { home: 'watch' },
  'x-ahpd-shared': { home: 'shared' },
};

/** A kind of channel, as a refusal names it. */
export const HOME_WORDS: Record<Home, string> = {
  session: 'a session', terminal: 'a terminal', automations: 'an automation channel', root: 'the root', watch: 'a resource watch', shared: 'a shared resource',
};

/**
 * The method names this host serves, and what each needs, for the suite.
 *
 * Exported so a test can assert that every handler is classified: a handler
 * added to the literal and to neither set is a method nobody decided about, and
 * the test that names both sets fails on the next run rather than the method
 * being served to anybody.
 */
export const GATE = { NEEDS, UNGATED, ACTION_NEEDS, dispatchNeeds };

/**
 * The sentence a person is refused with when a grant is missing.
 *
 * One wording, because the WebSocket and the HTTP API ask the same question:
 * whoever may not `config:write` is told the same thing whichever door they
 * knocked on. Exported rather than written twice, so the two surfaces cannot
 * drift apart as either one moves.
 */
export const refusalReason = (id: string, missing: Grant): string => `${id} may not ${missing} here`;

/**
 * The commands whose `channel` the protocol declares as one literal.
 *
 * Read off the params declarations, which spell it as a string literal type
 * rather than as `URI`: these are the host's own commands, and the channel
 * on them is a constant a client copies rather than a thing it chooses.
 *
 * `initialize` and `ping` are left out deliberately, though they declare one
 * too. They are how a client finds out it can talk at all, and refusing
 * either turns a wrong constant into a connection that never opens - which
 * is a worse thing to debug than the command that would have been refused.
 */
export const DECLARED: Record<string, string | undefined> = {
  authenticate: ROOT,
  createResourceWatch: ROOT,
  listSessions: ROOT,
  reconnect: ROOT,
  resolveSessionConfig: ROOT,
  resourceCopy: ROOT,
  resourceDelete: ROOT,
  resourceList: ROOT,
  resourceMkdir: ROOT,
  resourceMove: ROOT,
  resourceRead: ROOT,
  resourceRequest: ROOT,
  resourceResolve: ROOT,
  resourceWrite: ROOT,
  sessionConfigCompletions: ROOT,
  listAutomationTriggerDefinitions: ROOT,
  runAutomation: AUTOMATIONS,
  fetchAutomationRuns: AUTOMATIONS,
};
/**
 * Whether a plugin's connection is excused `grant` on the session `channel` is
 * in, because that session is of an agent the plugin registered.
 *
 * A plugin reads and writes the sessions of its own agents, and their chats,
 * as a bot's plugin reads and writes its talks, so its entry needs no grant
 * for them. Only `session:` and `chat:` grants are excused: a machine, a file
 * or a terminal is something else's, and needs its grant as it does for
 * anybody. A session of any other agent needs the plugin's own grant.
 *
 * The agent is read from the live session, then from the session being
 * charged to an owner, then from the session's row, so a session that is
 * asleep is the plugin's as much as one that is running.
 */
export const ownAgentExcused = (
  ctx: Pick<HostContext, 'sessions' | 'owners' | 'kept' | 'sessionFor' | 'options'>,
  who: Principal | undefined,
  channel: string,
  grant: Grant,
): boolean => {
  const plugin = who?.plugin;
  if (plugin === undefined || channel === '') return false;
  if (!grant.startsWith('session:') && !grant.startsWith('chat:')) return false;
  const session = ctx.sessionFor(channel);
  const provider = ctx.sessions.get(session)?.agent.provider ?? ctx.owners.get(session)?.provider ?? ctx.kept.provider(idOf(session));
  return provider !== undefined && ctx.options.agentStarts?.[provider]?.by === plugin;
};

/**
 * Whether a principal owns a session, from the owner its record names.
 *
 * Own is the session's `user:<id>`, a `team:` or `project:` the principal
 * belongs to through `covers`, a plugin's own `plugin:<name>`, and any `root:` session, which is the host's
 * own and has no person whose privacy a read would cross. A session with no
 * owner record, or whose owner is not this principal, is somebody else's:
 * unknown never becomes open.
 */
export const ownsSession = (owner: Owner | undefined, principal: Principal | undefined): boolean => {
  if (owner === undefined || principal === undefined) return false;
  if (owner === ownerOfPrincipal(principal)) return true;
  if (owner.startsWith('root:')) return true;
  if (principal.plugin !== undefined) return false;
  const memberships = principal.memberships ?? [];
  if (owner.startsWith('team:')) return covers(memberships, owner.slice('team:'.length));
  if (owner.startsWith('project:')) return covers(memberships, owner.slice('project:'.length));
  return false;
};

/**
 * Whether a principal is a person a session's member list names.
 *
 * Only a person: a plugin's connection is never a member, and an entry that
 * is not `user:<id>` lets nobody in. The list is asked only of a session whose
 * agent declares members, which the caller checks.
 */
export const memberOf = (members: readonly string[], principal: Principal | undefined): boolean =>
  principal !== undefined
  && principal.plugin === undefined
  && (members.includes(`user:${principal.id}`)
    || teamsOf(principal).some((team) => members.includes(`team:${team}`)));

/** The owner's kind a refusal names: what it is, never who. */
export const sessionOwnerKind = (owner: Owner | undefined): string => {
  if (owner === undefined) return 'nobody this host records';
  if (owner.startsWith('user:')) return 'another person';
  if (owner.startsWith('team:')) return 'a team';
  if (owner.startsWith('project:')) return 'a project';
  if (owner.startsWith('plugin:')) return 'a plugin';
  return 'another owner';
};

/**
 * The refusal for a session the caller does not own, which names the owner's
 * kind and never the owner.
 */
export const sessionOthersRefusal = (owner: Owner | undefined): string =>
  `@gate/session-others This session is owned by ${sessionOwnerKind(owner)}; reading, changing or ending it needs session:others`;
