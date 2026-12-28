import { actorOf } from '../access/actor.js';
import { asksFor } from '../access/resourcerules.js';
import { reachOfCaller } from '../access/users.js';
import { existsSync, lstatSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { chatReducer } from '@microsoft/agent-host-protocol';
import type { ChatAction, ChatState } from '@microsoft/agent-host-protocol';
import { CommandAutoApprover, DEFAULT_TERMINAL_AUTO_APPROVE_RULES, splitCommand } from '../access/commandautoapprover.js';
import type { CommandSplit, CommandSplitter, SensitiveEditLocation, TerminalAutoApprovePatterns, TerminalAutoApproveRules } from '../access/commandautoapprover.js';
import { RpcError, INTERNAL_ERROR } from '../rpc.js';
import { bag, isRecord, reason } from '../utils/values.js';
import { childEnvironment } from '../machines/childenv.js';
import { computerId, computersFor } from '../machines/computers.js';
import { localPath, uriOf } from '../resources/fileuri.js';
import { pathsOfCall } from './toolpaths.js';
import { deepFreeze, frozenCopy } from '../utils/frozen.js';
import { joinTags } from '../utils/tags.js';
import { nestedAgent } from '../sessions/nested.js';
import type { NestedAsked, NestedGatewayOptions } from '../sessions/nested.js';
import { idOf, uriFor, Status } from '../sessions/catalog.js';
import { accessLine, actorOfConnection } from './accesslines.js';
import { meter } from '../usage/meter.js';
import { rootServersFor } from './rootservers.js';
import { GITHUB_MCP_SERVER_NAME, githubMcpServerOf, withGitHubMcpServer, withoutSecondGitHubMcpServer } from './githubmcp.js';
import { linkIn } from '../automations/calllinks.js';
import { DEFAULT_CLIENT_TOOL_TIMEOUT_MS } from '../tools/clientcalls.js';
import { asSentAttachment } from './chatattachment.js';
import { chatUriFor, toolCallOfSubagentChat } from './channels.js';
import { buildSubagentChatUri, chatUriFormatOf, subagentChatUri } from '../vscode/chatminting.js';
import { findMcpChildId, getMcpServerCustomizations } from '../vscode/mcpcustomizations.js';
import { CLOSING, withSenderOn } from './common.js';
import { commandTurnKey, sessionFlag, startsRead } from './chatactions.js';
import {
  alwaysAsks, asksForTool, confirmationOptions, getAutoApproval as autoApprovalOf, isDeniedByPermissions, isForbiddenSnapshotWrite, managedDecision,
  involvedPaths, permissionRulesOf,
} from './permissions.js';
import { permissionRuleProblem } from '../access/permissionrules.js';
import { mcpServerOf } from './permissions.js';
import { refusesWriteIn } from './folderlimit.js';
import type { PermissionRules, ToolApproval } from './permissions.js';
import { vscodeRootProperties } from '../vscoderootconfig.js';
import { PENDING_CONFIRMATION_FIELDS } from '../types/agent.js';
import type { PendingConfirmation } from '../types/agent.js';
import { overlaps, sameFolder, sameSettled, settled, trusted } from './trust.js';
import { isWorktreeUnderRepository } from '../repo/worktrees.js';
import { approvalSetting, filePersonRules, personOf } from '../access/personrules.js';
import { BASELINE_TURN } from '../types/changes.js';
import type { Bag } from '../types/common.js';
import type { Agent, BoundTool, SchemaPolicy, Start } from '../types/agent.js';
import type { TurnEndEvent, TurnEndReason } from '../types/events.js';
import type { RunEnding } from '../types/automations.js';
import type { Owner } from '../types/usage.js';
import type { Connection } from '../types/host.js';
import type { Session, SubagentChat, SubagentRequest } from '../types/session.js';
import type { MessageAttachment } from '@microsoft/agent-host-protocol';
import type { ResourceStore } from '../types/resources.js';
import type { MayRunTool, McpTrafficLine, ProxyEndpoint, ProxyUpstream, RunClientTool, ToolsChanged, ToolsEndpoint } from '../tools/server.js';
import { isWorkspaceless, workspacelessScratchDir } from './lifecycle.js';
import { AGENT_HOST_WORKSPACELESS_INSTRUCTIONS } from '../vscode/workspacelessinstructions.js';
import type { Move } from './lifecycle.js';
import type { HostContext } from './context.js';
import type { Origin } from './state.js';

/**
 * What starting a backend's session is made of.
 *
 * The one place a backend session comes to life, together with the worker chats
 * it asks for: the call stamps a worker chat is linked by, the row a worker is
 * announced as, and the titles and harness a session is recorded under.
 */
export interface Spawn {
  /** Whether a tool call, or a tool call action, spawns a worker whose chat URI it does not carry yet. */
  unstamped(meta: unknown): meta is Bag;
  /** A tool call action with the worker chat's URI in its `_meta`. */
  withWorkerUri(chat: string, action: Bag): Bag;
  /** Every turn's tool calls stamped with this session's name where a client reduced the stamp. */
  stampedCalls(session: string, chat: string, turns: Bag[]): Bag[];
  /** Every turn marked with which client sent it, where the daemon's `turnSenders` says senders. */
  withSender(session: string, turns: Bag[]): Bag[];
  /** A turn's start carrying who sent it, where the daemon's `turnSenders` says senders. */
  withSenderSaid(action: Bag, sender: Owner): Bag;
  /** A chat's state with the attachments its clients sent back on its messages. */
  asSentChat(state: Bag): Bag;
  /** Write one action on a worker's chat. */
  sendSubagent(uri: string, given: Bag): void;
  /** Workers whose turn has been ended, so a second ending is not a second turn. */
  endedWorkers: Set<string>;
  /**
   * Raise `turn_end` for a turn of a session's chat, with who sent it where
   * `end` does not say, as VS Code's host offers its chat contributions each
   * turn's end at the place that ends it: its agent's end, a send that failed,
   * a start its admission refused, a local command run.
   */
  raiseTurnEnd(end: Omit<TurnEndEvent, 'type'>): void;
  /** The worker chat for one tool call of a backend's, made on first ask. */
  openSubagent(session: string, lead: string, toolCallId: string, request: SubagentRequest): SubagentChat;
  /**
   * The chat a call of `issuingChat` spawns a worker in, as VS Code's host
   * mints one: in the session's format, from the root of the conversation.
   */
  mintSubagentChatUri(session: string, issuingChat: string, toolCallId: string): string;
  /**
   * The session and the call a worker chat runs for, from the records: a
   * worker open here, or one a session's read record holds under the name
   * minted for it. Nothing for a chat no record names, as VS Code's host finds
   * a spawned chat's owner from the spawning call's records alone.
   */
  workerOf(chat: string): { session: string; toolCallId: string } | undefined;
  /**
   * The backend that runs a worker chat: the backend of the session's chat
   * whose call started it, through any workers between, or the session's lead
   * where that chat is not held. A worker of a chat that is not the default
   * chat, such as a bot's Back, runs in that chat's backend and not in the lead.
   */
  workerLead(chat: string): Session | undefined;
  /** A chat of a session held as `<provider>:/<id>`, in the `ahp-session:/<id>` spelling it was built for, when it has one. */
  legacyChatUri(uri: string, chatUri: string): string | undefined;
  /** A chat's stored title. */
  titleOf(uri: string, chatUri: string): string | undefined;
  /** Persist a chat's title under its name. */
  persistChatTitle(uri: string, chatUri: string, title: string): void;
  /** Persist the title a session was given, beside its chats' own. */
  persistSessionTitle(uri: string, title: string): void;
  /** Record which harness a session runs on, under every id it answers to. */
  recordSessionProvider(uri: string, agent: Agent, session: Session): void;
  /**
   * Start one backend's session, and the worker chats it goes on to ask for.
   *
   * `sender` is the connection that sent the turn this start is for, when a
   * client sent it, whose principal is the start's `reader`.
   *
   * `askedInstructions` is what the request that asked for this session says,
   * added to `Start.instructions` after what the host's tools say. It is not
   * kept, so a session started again after a restart is not told it: what has
   * to hold for the whole life of a session belongs on a tool's instruction.
   *
   * `own` is the session's own backend and config, for a start that creates
   * the session with a chat whose config is not the session's: a chat another
   * backend serves, which a resume whose recorded default chat is one of those
   * starts and which lands on `Held.backends`, or a default chat that set
   * values of its own, which a resume and a restart start on them. The
   * session stays the one `own` names. Every other road starts the session's
   * own chat on the session's config, which says whose the session is by
   * itself.
   */
  spawn(
    agent: Agent,
    uri: string,
    chatUri: string,
    chatId: string | undefined,
    config: Record<string, unknown>,
    resuming?: { resume?: string; seed?: Bag[]; forkAt?: string; rewindAt?: string; context?: string },
    workingDirectory?: string,
    credentials?: Record<string, string>,
    additional?: string[],
    sender?: Connection,
    askedInstructions?: string[],
    own?: { agent: Agent; config: Record<string, unknown>; workingDirectory?: string; additional?: string[] },
    freshConversation?: boolean,
  ): Promise<Session>;
  /**
   * Set every plugin plan's `changed` on the entry it closes over.
   *
   * Run at start and again from `replace`, because a plugin a live fold brings
   * holds an entry nothing has set this on yet.
   */
  wirePlan(): void;
  /** Complete the Plan call the host drew in a chat's turn, before that turn's end is said. */
  completePlan(chat: string, turn: string): void;
}

/** The operator's policy with the auto-approval restriction a session holds, which is its owner's own on a host with users. */
const restrictedAt = (policy: SchemaPolicy, restricted: boolean): SchemaPolicy => {
  const { autoApprovePolicyRestricted: _host, ...rest } = policy;
  return restricted ? { ...rest, autoApprovePolicyRestricted: true } : rest;
};

/**
 * The managed `Read` and `Write` rules one ask entry names, in VS Code's
 * managed grammar: a `folder:` entry the path and everything under it, a
 * `file:` entry the path alone. The path is already absolute, so it is
 * anchored at the root with `//`.
 */
const managedAskRulesOf = (rules: readonly string[] | undefined): string[] => {
  if (rules === undefined) return [];
  const made: string[] = [];
  for (const rule of rules) {
    const at = rule.indexOf(':');
    if (at <= 0) continue;
    const kind = rule.slice(0, at);
    const path = rule.slice(at + 1);
    const anchored = path.startsWith('/') ? `//${path.slice(1)}` : path;
    if (kind === 'folder') made.push(`Read(${anchored}/**)`, `Write(${anchored}/**)`);
    else if (kind === 'file') made.push(`Read(${anchored})`, `Write(${anchored})`);
  }
  return made;
};

/**
 * Whether an action is one the protocol's chat reducer clears a chat's read
 * bit on: a turn that starts or is resumed, and a question put to a person.
 */
const clearsRead = (type: unknown): boolean =>
  type === 'chat/turnStarted' || type === 'chat/turnResume' || type === 'chat/inputRequested';

/** A server's name as the Claude SDK writes it on a tool: each character outside `[a-zA-Z0-9_-]` written `_`. */
const writtenMcpServerName = (name: string): string => name.replace(/[^a-zA-Z0-9_-]/g, '_');

/**
 * A tool's own name on its MCP server, from the name a backend calls it and
 * the session's servers: the name less `mcp__<server>__`, where the server is
 * written as the Claude SDK writes it, when exactly one server of the session
 * matches; else the name less what follows its last `__`, or the name itself,
 * as a backend whose tools carry no such prefix reads it.
 * https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/claude/claudeAgentSession.ts#L1361-L1373
 */
export const mcpToolNameOf = (toolName: string, customizations: unknown): string => {
  const servers = getMcpServerCustomizations(Array.isArray(customizations) ? customizations as Bag[] : []);
  const matches = servers
    .map((one) => (typeof one.name === 'string' ? writtenMcpServerName(one.name) : ''))
    .filter((written) => written !== '' && toolName.startsWith(`mcp__${written}__`));
  if (matches.length === 1) return toolName.slice(`mcp__${matches[0]}__`.length);
  return toolName.includes('__') ? toolName.slice(toolName.lastIndexOf('__') + 2) : toolName;
};

/**
 * The host's store, as one session's backend is handed it.
 *
 * A new object per session, frozen, whose every method calls the host's own -
 * so a backend that replaces `read` on what it was given changes its own view
 * and nothing else, while the bytes it reads are still the host's. The live
 * store is one object shared by every session and by the resource commands,
 * and a backend that reached into it would be changing what the next client
 * reads.
 *
 * The write half is the store's to offer or leave out, and this view offers
 * exactly what it holds: a store that cannot be written stays a read-only
 * store here rather than one that throws on every call.
 */
function heldResources(store: ResourceStore): ResourceStore {
  const taken: ResourceStore = {
    list: (uri) => store.list(uri),
    read: (uri, wanted) => store.read(uri, wanted),
    resolve: (uri, followSymlinks) => store.resolve(uri, followSymlinks),
    complete: (typed, base, limit) => store.complete(typed, base, limit),
  };
  const write = store.write;
  const erase = store.delete;
  const mkdir = store.mkdir;
  const move = store.move;
  const copy = store.copy;
  const watch = store.watch;
  if (write !== undefined) taken.write = (uri, content, owner, client, reader) => write(uri, content, owner, client, reader);
  if (erase !== undefined) taken.delete = (uri, recursive, owner, reader) => erase(uri, recursive, owner, reader);
  if (mkdir !== undefined) taken.mkdir = (uri) => mkdir(uri);
  if (move !== undefined) taken.move = (source, destination, failIfExists) => move(source, destination, failIfExists);
  if (copy !== undefined) taken.copy = (source, destination, failIfExists) => copy(source, destination, failIfExists);
  if (watch !== undefined) taken.watch = (uri, asked, onChange) => watch(uri, asked, onChange);
  return Object.freeze(taken);
}

export function createSpawn(ctx: HostContext): Spawn {
  const {
    options, sessions, byChat, subagents, owners, kept, names, births, moves, about,
    dispatch, log, described, links, restoredSessions, pendingCheck,
    sessionHolding, dirOf, operationsMoved, refreshWatched, refreshFacts,
    fire, charged, senders, senderOf, sentBy, forgetSender, keysOf, forgetKeys, enteredIn, inMachine, bringBackOf,
    contributedDefaults, runningSchema, chatSummary, subagentSummary, markSummaryDirty, refreshSessionChangesSummary, setAgentModels,
    publishAccountInfo, updateChatMovability,
  } = ctx;
  ctx.turnSenders = options.turnSenders ?? 'said';
  /** The rules each person keeps for their own sessions, on a host with users. */
  const personRules = options.users === undefined || options.personPermissionsDir === undefined ? undefined : filePersonRules(options.personPermissionsDir);
  ctx.steerReadBack = options.steerReadBack ?? 'inTurn';
  ctx.backendBackgroundWork = options.backendBackgroundWork ?? 'drop';

  /*
   * A turn's end, raised where it ends, on every chat a worker's among them,
   * with its sender read from the turn while the host holds it and from the
   * store once it has let it go, as VS Code's host offers its chat
   * contributions each turn's end on the channel the turn ran on.
   * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/common/agentHostChatContributionsService.ts#L39-L49
   * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/agentHostTurnStarter.ts#L95-L137
   * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/localCommands/localChatCommand.ts#L201-L221
   * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/agentSideEffects.ts#L1127-L1152
   */
  const raiseTurnEnd = (end: Omit<TurnEndEvent, 'type'>): void => {
    const sender = end.sender ?? senderOf(end.turnId) ?? kept.sender(idOf(end.session), end.turnId);
    void fire({ ...end, type: 'turn_end', ...(sender === undefined ? {} : { sender }) });
    if (end.channel === sessions.get(end.session)?.defaultChat) ctx.settleRun(end.session, runEndingOf(end.reason));
  };
  /*
   * How the run a session was started for ends when its default chat's turn
   * ends, as VS Code's host settles a run on its sessions' default chats:
   * completed, cancelled, or failed with the turn's own `ErrorInfo`. Read from
   * every turn end, the ones this host says itself as well as its backends',
   * so a turn refused before any backend ran it ends its run too.
   * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/agentHostAutomationService.ts#L1249-L1297
   */
  const runEndingOf = (reason: TurnEndReason): RunEnding => {
    if (reason.kind === 'cancelled') return { status: 'cancelled' };
    if (reason.kind === 'error' || reason.kind === 'rejected') return { status: 'failed', error: reason.error };
    return { status: 'completed' };
  };
  /*
   * Why an action that ends a turn on `chat` ended it, as VS Code's host reads
   * its agent's ending actions: an error with the part's own error and its
   * `resumable`.
   * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/agentSideEffects.ts#L1127-L1152
   */
  const endingOf = (chat: string, action: Bag): TurnEndReason => {
    if (action.type === 'chat/turnCancelled') return { kind: 'cancelled' };
    if (action.type === 'chat/turnComplete') {
      return ctx.commandTurns.has(commandTurnKey(chat, String(action.turnId ?? ''))) ? { kind: 'localCommand' } : { kind: 'success' };
    }
    const part = (action.part ?? {}) as Bag;
    const failure = (part.error ?? {}) as Bag;
    return {
      kind: 'error',
      error: {
        errorType: typeof failure.errorType === 'string' ? failure.errorType : 'turnFailed',
        message: typeof failure.message === 'string' ? failure.message : 'The turn failed',
        ...(isRecord(failure._meta) ? { _meta: failure._meta } : {}),
      },
      resumable: part.resumable === true,
    };
  };

  /** Whether a tool call, or a tool call action, spawns a worker whose chat URI it does not carry yet. */
  const unstamped = (meta: unknown): meta is Bag =>
    typeof meta === 'object' && meta !== null && (meta as Bag).toolKind === 'subagent'
    && (meta as Bag).subagentChatUri === undefined;
  /**
   * A tool call action with the chat it links in its `_meta`.
   *
   * The reference's `subagentChatUri`, stamped on a call's start, delta and
   * ready whose `_meta` says `toolKind` `subagent`, so a client can open the
   * worker's chat from the call before the chat is announced; the backend
   * never spells a worker chat URI, and this host does. A later action goes
   * out as the backend made it, as the reference sends it, and every other
   * action is returned as it is.
   * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/agentSideEffects.ts#L1038-L1043
   *
   * A call that carries a `subagent` content already says which chat it works
   * with, and that link is kept: a worker chat of this session is the URI
   * derived below, so nothing an ordinary worker does changes, while a chat of
   * another session - a bot's back session - is not one this session could
   * ever derive, and a worker chat named here would be a chat that does not
   * exist. The content on this action is read first, then what the index holds
   * from an earlier one, because a completion may carry no content at all.
   */
  const withWorkerUri = (chat: string, action: Bag): Bag => {
    if (action.type !== 'chat/toolCallStart' && action.type !== 'chat/toolCallDelta' && action.type !== 'chat/toolCallReady') return action;
    if (!unstamped(action._meta) || typeof action.toolCallId !== 'string') return action;
    const session = sessionHolding(chat);
    if (session === undefined) return action;
    const result = action.result as Bag | undefined;
    const linked = linkIn(action.content) ?? linkIn(result?.content) ?? links.linkOf(chat, action.toolCallId);
    const uri = linked ?? mintSubagentChatUri(session, chat, action.toolCallId);
    return { ...action, _meta: { ...action._meta, subagentChatUri: uri } };
  };
  /**
   * A backend's start of an MCP server's call, the server's customization
   * stamped on it where the backend named no contributor: a server a client's
   * plugin contributes is a customization of the list this host lays over the
   * session, which no backend is handed, so it is stamped here, where that list
   * lives, as VS Code's Claude session stamps a call from the list it holds.
   * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/claude/claudeAgentSession.ts#L420-L441
   */
  const withMcpContributor = (session: string, action: Bag): Bag => {
    if (action.type !== 'chat/toolCallStart' || action.contributor !== undefined) return action;
    const toolName = typeof action.toolName === 'string' ? action.toolName : '';
    if (!toolName.startsWith('mcp__')) return action;
    const serverName = toolName.split('__')[1];
    const laid = ctx.stateOf(session)?.customizations;
    const customizationId = serverName ? findMcpChildId(Array.isArray(laid) ? laid as Bag[] : [], serverName) : undefined;
    return customizationId === undefined ? action : { ...action, contributor: { kind: 'mcp', customizationId } };
  };
  /**
   * The chat a call spawns a worker in, as VS Code's host mints one: in the
   * session's format, from the call and the root of the conversation the
   * issuing chat is in, which a worker's chat names as its parent.
   * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/agentHostChatOwnershipService.ts#L103-L109
   */
  const mintSubagentChatUri = (session: string, issuingChat: string, toolCallId: string): string => {
    let root = issuingChat;
    for (let up = subagents.get(root); up !== undefined && up.parentChat !== root; up = subagents.get(root)) root = up.parentChat;
    return subagentChatUri(chatUriFormatOf(ctx.defaultChatFor(session)), session, root, toolCallId);
  };
  /*
   * A worker chat's session and call, as VS Code's host resolves a spawned
   * chat's owner from the live registry and then the spawning calls recorded in
   * loaded chats.
   * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/agentHostChatOwnershipService.ts#L302-L343
   */
  const workerOf = (chat: string): { session: string; toolCallId: string } | undefined => {
    const live = subagents.get(chat);
    if (live !== undefined) return { session: live.session, toolCallId: live.toolCallId };
    for (const [id, workers] of ctx.subHistory) {
      const session = ctx.nameOf(id);
      const one = workers.find((held) => mintSubagentChatUri(session, ctx.defaultChatFor(session), String(held.toolCallId ?? '')) === chat);
      if (one !== undefined) return { session, toolCallId: String(one.toolCallId ?? '') };
    }
    return undefined;
  };
  const workerLead = (chat: string): Session | undefined => {
    const live = subagents.get(chat);
    const session = live?.session ?? workerOf(chat)?.session;
    const held = session === undefined ? undefined : sessions.get(session);
    if (held === undefined) return undefined;
    let at = live?.parentChat;
    if (at !== undefined) {
      for (let up = subagents.get(at); up !== undefined && up.parentChat !== at; up = subagents.get(at)) at = up.parentChat;
    }
    return (at === undefined ? undefined : held.chats.get(at)) ?? ctx.leadOf(held);
  };
  /**
   * A message with the attachments the client sent back on it.
   *
   * A `chat` attachment is resolved into a pointer before the backend is handed
   * it - `messageAttachments` - and a backend hands back what it was given: the
   * turn it started, and the message it is holding for the turn behind it. What
   * a client would then read is the pointer, with the tail of another chat's
   * transcript in its `modelRepresentation`, where what the person attached was
   * a reference to a chat. `asSentAttachment` is what says which attachments
   * this host made, so the message a client is served is the message that was
   * sent and the pointer stays in what the model read.
   *
   * The two actions a client's message travels on, and only those: every other
   * action a backend sends is passed through as its own object.
   */
  const asSent = (given: Bag): Bag => {
    if (given.type !== 'chat/turnStarted' && given.type !== 'chat/pendingMessageSet') return given;
    const message = given.message as Bag | undefined;
    if (typeof message !== 'object' || message === null) return given;
    const attachments = sentAttachments(message);
    return attachments === undefined ? given : { ...given, message: { ...message, attachments } };
  };

  /** A message's attachments as the client sent them, or nothing where none moved. */
  const sentAttachments = (message: Bag): MessageAttachment[] | undefined => {
    const held = message.attachments as MessageAttachment[] | undefined;
    if (!Array.isArray(held)) return undefined;
    const attachments = held.map(asSentAttachment);
    return attachments.some((one, at) => one !== held[at]) ? attachments : undefined;
  };

  /** A turn, or a held message, with the attachments the client sent on it. */
  const sentMessage = (given: unknown): unknown => {
    const one = given as Bag | undefined;
    if (typeof one !== 'object' || one === null) return given;
    const message = one.message as Bag | undefined;
    if (typeof message !== 'object' || message === null) return given;
    const attachments = sentAttachments(message);
    return attachments === undefined ? given : { ...one, message: { ...message, attachments } };
  };

  /**
   * A chat's state with the attachments its clients sent back on its messages.
   *
   * The other road out of the host for the same fact the emitter keeps: the
   * turn, the message waiting behind one and the steering message are all held
   * by the backend as it was handed them, so a subscriber would read the
   * pointer `messageAttachments` made in place of the chat attachment that was
   * sent. `withSender` is here for the same reason and in the same place - a
   * backend's state is the agent's answer and not a place this host writes
   * into, so what moves is copied and what did not is the backend's own object.
   */
  const asSentChat = (state: Bag): Bag => {
    const list = (given: unknown): unknown => {
      if (!Array.isArray(given)) return given;
      const held = given as Bag[];
      const next = held.map(sentMessage) as Bag[];
      return next.some((one, at) => one !== held[at]) ? next : given;
    };
    // Copied once, and only the keys that moved, so a state a client reads says
    // what the backend's said and no more.
    let next = state;
    const moved = (key: string, value: unknown): void => {
      if (value === state[key]) return;
      if (next === state) next = { ...state };
      next[key] = value;
    };
    moved('turns', list(state.turns));
    moved('activeTurn', sentMessage(state.activeTurn));
    moved('queuedMessages', list(state.queuedMessages));
    moved('steeringMessage', sentMessage(state.steeringMessage));
    return next;
  };
  /**
   * A chat's state with the stamp on each spawning call whose bag, as a
   * client reduced it, carries one, so a client that subscribes late reads
   * what the wire said: a call whose last `_meta` came on its start, delta or
   * ready. A call that links a chat carries that link, and every other one
   * gets this session's worker chat; a worker's own content names exactly that
   * URI, so a worker of this session is left as it was. A copy where anything
   * moved; the state passed in is the backend's own.
   */
  const stampedCalls = (session: string, chat: string, turns: Bag[]): Bag[] => turns.map((turn) => {
    const parts = Array.isArray(turn.responseParts) ? turn.responseParts as Bag[] : undefined;
    if (parts === undefined) return turn;
    let touched = false;
    const next = parts.map((part) => {
      const call = part.toolCall as Bag | undefined;
      if (call === undefined || !unstamped(call._meta) || typeof call.toolCallId !== 'string'
        || !links.stampedOn(chat, call.toolCallId)) return part;
      touched = true;
      const linked = linkIn(call.content);
      return { ...part, toolCall: { ...call, _meta: { ...call._meta, subagentChatUri: linked ?? mintSubagentChatUri(session, chat, call.toolCallId) } } };
    });
    return touched ? { ...turn, responseParts: next } : turn;
  });
  /**
   * A turn with the sender who asked it, and every turn without one left as it
   * is.
   *
   * `_meta` is the protocol's own place for a message's context and only the
   * message declares one - `Turn` and `ActiveTurn` do not - so a turn read out
   * of a session says who sent it the way the live action does, on the thing
   * the client was handed. A copy where a sender was found and the backend's
   * own object everywhere else, because `chatState()` is the agent's answer
   * and not a place this host writes into.
   */
  const withSender = (session: string, turns: Bag[]): Bag[] => turns.map((turn) => {
    if (ctx.turnSenders === 'kept') return turn;
    const sender = kept.sender(idOf(session), String(turn.id ?? ''));
    const message = turn.message as Bag | undefined;
    if (sender === undefined || typeof message !== 'object' || message === null) return turn;
    return { ...turn, message: { ...message, _meta: { ...(message._meta as Bag | undefined), 'ahpd.sender': sender } } };
  });
  /*
   * A turn's start as this host says it: with its sender where the daemon's
   * `turnSenders` is `said`, and as it is where it is `kept`, VS Code's, whose
   * host keeps a turn's sender and says it in no action.
   * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/common/agentHostChatContributionsService.ts#L183-L199
   */
  const withSenderSaid = (action: Bag, sender: Owner): Bag => (ctx.turnSenders === 'kept' ? action : withSenderOn(action, sender));

  /** Workers whose turn has been ended, so a second ending is not a second turn. */
  const endedWorkers = new Set<string>();
  /**
   * Write one action on a worker's chat.
   *
   * The emitter the backend holds is the only thing that writes to this chat,
   * and the chat's state takes each action as every chat's does; the row and
   * the session's activity follow that state from there.
   */
  /**
   * Whether a backend's `chat/toolCallConfirmed` names a call a client's
   * decision already moved, which the host said in its place (`Session.confirm`):
   * VS Code's host says a client's confirmation once, and no provider says one
   * of its own. A backend's word on a call still waiting is its own decision,
   * and is said.
   * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/agentSideEffects.ts#L1878-L1904
   */
  const decidedAlready = (chat: string, action: Bag): boolean => {
    if (action.type !== 'chat/toolCallConfirmed') return false;
    const turn = ctx.stateOf(chat)?.activeTurn as Bag | undefined;
    const call = (Array.isArray(turn?.responseParts) ? turn.responseParts as Bag[] : [])
      .map((part) => part.toolCall as Bag | undefined)
      .find((one) => one !== undefined && one.toolCallId === action.toolCallId);
    return call?.status !== 'pending-confirmation';
  };

  /**
   * A backend's question about a call, as this host puts it to a person, as
   * VS Code's host handles its agent's pending confirmation.
   *
   * A question is a `chat/toolCallReady` with a `confirmationTitle` and no
   * `confirmed`. The options are VS Code's where the backend put none of its
   * own, and Allow Once and Skip, whatever the backend offered, for a tool the
   * operator's rule names. A tool the session's `permissions` deny is refused
   * before its question reaches any client: nothing is said, and the backend
   * is handed the refusal, as VS Code's host answers a call its permissions
   * deny. A tool they allow is answered here, unless the operator's rule
   * names it: the call is said running with `confirmed: not-needed`, and the
   * backend is handed the approval with no option. A client's tool keeps its
   * question, marked `autoApproveBySetting`, which the client that runs it
   * answers, as VS Code's host leaves that answer to the client. The backend
   * is handed an answer once its own question is in place. Undefined is a
   * question said to nobody.
   * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/agentSideEffects.ts#L1684-L1766
   * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/sessionPermissions.ts#L566-L610
   */
  /**
   * Whether a question in a turn of `session` gets the session's approvals:
   * its permission allow rules, the terminal rules and the edit patterns, the
   * reads in its working folders and its attachments, and the global and the
   * session's auto-approve.
   *
   * A host with no users file is one person's, and every turn gets them. On a
   * host with users, a person's turn - its message from `user` - gets them only
   * when its sender, held while the turn runs or kept with the session, owns
   * the session, as `getAutoApproval` answered at e388d12f5. Any other turn,
   * an automation's, a resumed one, one an agent or a tool started, is nobody's
   * at the keyboard: it gets them as `unattendedAutoApprove` says, on unless the
   * operator turned it off, and never when a sender other than the owner is
   * known for it. A turn with no approvals still meets every deny and the
   * operator's rules, which are read before this.
   */
  /**
   * Whether a session's owner may keep a grant in the host's rules, which apply
   * to every session: anybody on a host with no users, the host's own owner,
   * and a person this process knows to hold `config:permissions`.
   */
  const writesHostRules = (session: string): boolean => {
    if (options.users === undefined) return true;
    const owner = ctx.actingOwner(session);
    if (owner?.startsWith('root:') === true) return true;
    return ctx.principalFor(owner)?.can('config:permissions') === true;
  };

  /**
   * The rules a question is judged by, each one that can match nothing said
   * once by name: a rule that does not parse, or a bare name with a wildcard,
   * would otherwise answer every question with a plain no and leave its
   * writer to find out why nothing was allowed.
   */
  const saidRules = new Set<string>();
  const rulesSaid = (rules: PermissionRules): PermissionRules => {
    for (const rule of [...rules.allow, ...rules.deny, ...rules.ask]) {
      if (saidRules.has(rule)) continue;
      const problem = permissionRuleProblem(rule);
      if (problem === undefined) continue;
      saidRules.add(rule);
      ctx.log.warn(problem);
    }
    return rules;
  };

  /** The rules the owner of a session keeps for their own sessions, or nothing. */
  const personRulesOf = (session: string): Bag | undefined => {
    const person = personOf(ctx.actingOwner(session));
    return person === undefined ? undefined : personRules?.read(person);
  };

  /** The ask rules of a session's owner, from their roles, teams, projects and record. */
  const ownerAskRules = (session: string): readonly string[] | undefined => {
    const owner = ctx.actingOwner(session);
    return owner === undefined ? undefined : ctx.principalFor(owner)?.askRules;
  };

  /** The approval settings the session's owner keeps, which come before the host's; none for a session no person owns. */
  const personSettingsOf = (session: string): Bag => {
    const person = personOf(ctx.actingOwner(session));
    return person === undefined ? {} : personRules?.settings(person) ?? {};
  };

  const approvesFor = (session: string, turn: Bag | undefined, turnId: string): boolean => {
    if (options.users === undefined) return true;
    const owner = kept.owner(idOf(session));
    // A plugin's session that acts for a person is that person's as well.
    const acting = ctx.actingOwner(session);
    const owns = (sender: Owner): boolean => sender === owner || sender === acting;
    const sender = senderOf(turnId) ?? kept.sender(idOf(session), turnId);
    const origin = ((turn?.message as Bag | undefined)?.origin as Bag | undefined)?.kind;
    if (origin === 'user') return sender !== undefined && owns(sender);
    if (sender !== undefined && !owns(sender)) return false;
    return options.unattendedAutoApprove !== false;
  };

  /** A kept approval re-read against the rules and Allow All as they stand now. */
  const refreshApproval = (asked: ToolApproval, session: string): ToolApproval => {
    const owning = sessions.get(session);
    const ownSettings = personSettingsOf(session);
    const setting = (key: string): unknown => (Object.hasOwn(ownSettings, key) ? ownSettings[key] : ctx.rootConfig[key]);
    return {
      ...asked,
      rules: permissionRulesOf(owning?.config.permissions, personRulesOf(session), ctx.rootConfig.permissions),
      globalAutoApprove: ctx.rootConfig.globalAutoApproveEnabled === true,
      sessionAutoApprove: setting('autoApprovePolicyRestricted') !== true && owning?.config.autoApprove === 'autoApprove',
    };
  };

  const toolReady = (session: string, chat: string, given: Bag, backend: () => Session | undefined): Bag | undefined => {
    if (given.type !== 'chat/toolCallReady') return given;
    // The question's host-only fields, read here and sent to no client.
    const signal = Object.fromEntries(PENDING_CONFIRMATION_FIELDS.flatMap((key) => (given[key] === undefined ? [] : [[key, given[key]]]))) as PendingConfirmation;
    const action = Object.fromEntries(Object.entries(given).filter(([key]) => !(PENDING_CONFIRMATION_FIELDS as readonly string[]).includes(key)));
    if (typeof action.confirmationTitle !== 'string' || action.confirmed !== undefined) return action;
    const toolCallId = String(action.toolCallId ?? '');
    const turn = ctx.stateOf(chat)?.activeTurn as Bag | undefined;
    const call = (Array.isArray(turn?.responseParts) ? turn.responseParts as Bag[] : [])
      .map((part) => part.toolCall as Bag | undefined)
      .find((one) => one !== undefined && one.toolCallId === toolCallId);
    const toolName = typeof call?.toolName === 'string' ? call.toolName : undefined;
    const owning = sessions.get(session);
    const serving = owning?.backends.get(chat)?.agent ?? owning?.agent;
    const contributor = (action.contributor ?? call?.contributor) as Bag | undefined;
    const folders = (owning === undefined ? [] : ctx.leadOf(owning)?.workingDirectories() ?? []).map(localPath).filter((one) => one !== '');
    const shell = signal.permissionKind === 'shell';
    const commandLine = shell ? signal.shellCommand ?? (typeof action.toolInput === 'string' ? action.toolInput : undefined) : undefined;
    const subCommands = commandLine === undefined ? [] : splitForRules(commandLine, signal.shellLanguage ?? 'bash')?.subCommands ?? [];
    /*
     * The terminal rules, the edit patterns and whether the table is on, read
     * for every question, as VS Code's host reads them from its root config.
     * On a host with users the session's owner may keep their own, which come
     * before the host's: a person's window decides for their own sessions and
     * for nobody else's.
     * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/sessionPermissions.ts#L380
     * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/sessionPermissions.ts#L875
     */
    const ownSettings = personSettingsOf(session);
    const setting = (key: string): unknown => (Object.hasOwn(ownSettings, key) ? ownSettings[key] : ctx.rootConfig[key]);
    const pushed = setting('terminalAutoApproveRules');
    const terminalRules = pushed !== null && typeof pushed === 'object'
      ? pushed as TerminalAutoApproveRules
      : options.terminalAutoApproveDefaults === 'none' ? {} : DEFAULT_TERMINAL_AUTO_APPROVE_RULES;
    const patterns = setting('editAutoApprovePatterns');
    const editPatterns = (patterns !== null && typeof patterns === 'object' ? patterns : vscodeRootProperties.editAutoApprovePatterns?.default ?? {}) as TerminalAutoApprovePatterns;
    const held: unknown = owning?.config['sensitiveEditLocations'];
    const sensitive = Array.isArray(held) && held.every((one: unknown) => typeof one === 'object' && one !== null && !Array.isArray(one)
      && typeof (one as Bag).path === 'string' && typeof (one as Bag).isDirectory === 'boolean')
      ? held as SensitiveEditLocation[]
      : [];
    const managedSettings = options.managedSettingsPermissions;
    const attachments = kept.attachmentsDir?.(idOf(session));
    const messages = [...(Array.isArray(ctx.stateOf(chat)?.turns) ? ctx.stateOf(chat)?.turns as Bag[] : []), ...(turn === undefined ? [] : [turn])]
      .map((one) => one.message as Bag | undefined);
    /*
     * The MCP server the call's tool belongs to and the tool's own name on
     * it, which an `Mcp(<server>/<tool>)` rule reads. An MCP client names a
     * server's tool `mcp__<server>__<tool>`, so the tool is the name less that
     * prefix, its own `__` kept. Lazy-MCP ACP harnesses (such as Antigravity
     * CLI) invoke MCP tools through `call_mcp_tool` carrying `ServerName` and
     * `ToolName` in the JSON input, so those are unwrapped here too.
     */
    const parsedToolInput = ((): Record<string, unknown> => {
      try {
        const given = typeof action.toolInput === 'string' ? JSON.parse(action.toolInput) as unknown : action.toolInput;
        return typeof given === 'object' && given !== null && !Array.isArray(given) ? given as Record<string, unknown> : {};
      }
      catch {
        return {};
      }
    })();
    const wrappedMcpServer = toolName === 'call_mcp_tool' && typeof parsedToolInput['ServerName'] === 'string'
      ? parsedToolInput['ServerName'] : undefined;
    const wrappedMcpTool = toolName === 'call_mcp_tool' && typeof parsedToolInput['ToolName'] === 'string'
      ? parsedToolInput['ToolName'] : undefined;
    const mcpServerName = mcpServerOf(contributor, ctx.stateOf(session)?.customizations) ?? wrappedMcpServer;
    const mcpToolName = mcpServerName === undefined || toolName === undefined ? undefined
      : (wrappedMcpTool ?? mcpToolNameOf(toolName, ctx.stateOf(session)?.customizations));
    const approval: ToolApproval = {
      request: {
        kind: wrappedMcpServer !== undefined ? 'mcp' : signal.permissionKind,
        toolName: toolName ?? '',
        ...(mcpServerName === undefined ? {} : { mcpServerName }),
        ...(mcpToolName === undefined ? {} : { mcpToolName }),
        ...(signal.shellLanguage === undefined ? {} : { shellLanguage: signal.shellLanguage }),
        ...(signal.permissionUrl === undefined ? {} : { url: signal.permissionUrl }),
        ...(signal.permissionPath === undefined ? {} : { path: signal.permissionPath }),
      },
      ...(commandLine === undefined ? {} : { commandLine }),
      ...(signal.requestSandboxBypass === true ? { requestSandboxBypass: true } : {}),
      // The session's rules, then its owner's own, then the host's.
      rules: rulesSaid(permissionRulesOf(owning?.config.permissions, personRulesOf(session), ctx.rootConfig.permissions)),
      context: { ...(folders[0] === undefined ? {} : { workingDirectory: folders[0] }), homeDirectory: homedir(), ignorePathCase: process.platform === 'win32' || process.platform === 'darwin' },
      workingDirectories: folders,
      ...(attachments === undefined ? {} : { attachmentsDirectory: attachments }),
      attached: messages.flatMap((message) => (Array.isArray(message?.attachments) ? message.attachments as Bag[] : []))
        .flatMap((one) => (typeof one.uri === 'string' && one.uri.startsWith('file:') && localPath(one.uri) !== '' ? [localPath(one.uri)] : [])),
      globalAutoApprove: ctx.rootConfig.globalAutoApproveEnabled === true,
      sessionAutoApprove: setting('autoApprovePolicyRestricted') !== true && owning?.config.autoApprove === 'autoApprove',
      bypassLocked: managedSettings?.disableBypassPermissionsMode === 'disable',
      terminalAutoApprove: setting('terminalAutoApproveEnabled') !== false,
      editPatterns,
      sensitive,
      ...(commandLine === undefined ? {} : {
        evaluateShell: (classifiers) => approver.evaluation(commandLine, {
          rules: terminalRules, editPatterns, shell: signal.shellLanguage ?? 'bash', sensitive, ...classifiers,
          ...(folders[0] === undefined ? {} : { workingDirectory: folders[0] }),
        }),
      }),
      exists: existsSync,
      levels: {
        people: options.users !== undefined,
        host: writesHostRules(session),
        allowAll: setting('autoApprovePolicyRestricted') !== true && managedSettings?.disableBypassPermissionsMode !== 'disable',
      },
    };
    /*
     * The operator's managed rules, read on every question beside the
     * session's permissions where the daemon's `managedRules` is `checked`;
     * under `handed` the backends are handed them and the host checks none, as
     * VS Code's host. A question a managed rule asks, its backend's mark or
     * this host's, answers to nobody but a person, as one the operator's
     * `eligibleForAutoApproval` names.
     */
    const checked = options.managedRules !== 'handed';
    const boundHostTools = ctx.boundTools(session, chat, serving?.provider).filter((one) => one.owner === undefined);
    const boundHostTool = contributor?.kind === 'client' || (mcpServerName !== undefined && mcpServerName !== 'host')
      ? undefined
      : boundHostTools.find((one) =>
        (wrappedMcpServer === 'host' && wrappedMcpTool === one.definition.name)
        || (toolName !== undefined && (toolName === one.definition.name || toolName.endsWith(`__${one.definition.name}`))));
    // The operator's rule read by the call's contributor: the tools this host offered the chat and runs itself, which
    // the rule names `host/<name>`, and an MCP server's tool against the server its contributor names among the
    // session's customizations.
    const eligibleName = boundHostTool?.definition.name ?? toolName;
    const eligible = !checked || eligibleName === undefined || !alwaysAsks(options.eligibleForAutoApproval, eligibleName,
      boundHostTools.map((one) => one.definition.name),
      contributor, ctx.stateOf(session)?.customizations);
    const managedSays = checked ? managedDecision(managedSettings, approval, subCommands) : undefined;
    /*
     * An access rule that says ask outranks every Allow All (#39713, @cto
     * 3437ad3c): a path the session owner's rules mark `ask:` is a question for
     * a person, so it is answered here as a managed ask - Allow Once and Skip,
     * with no grant kept - rather than left to `autoApprovalOf`, which a
     * global or session Allow All would otherwise answer. Asks a person wrote
     * themselves in their own `permissions` keep today's behaviour.
     */
    const ownerOfTurn = kept.owner(idOf(session));
    const ownerPrincipal = ownerOfTurn === undefined ? undefined : ctx.principalFor(ownerOfTurn);
    const policyAsks = ownerPrincipal?.asksAbout !== undefined
      && involvedPaths(approval.request).some((one) => ownerPrincipal.asksAbout?.(one) === true);
    const ownerAsks = ownerPrincipal?.askRules;
    /*
     * A host tool's declared path inputs are paths the call names too: one
     * under an ask rule makes the call a managed ask, as a read of it would.
     * The tool is one this host offered, found by name as the operator's
     * `host/<name>` rule finds it, and its input is the call's own.
     */
    const hostedTool = ownerAsks === undefined || boundHostTool?.paths === undefined ? undefined : boundHostTool;
    const calledWith = hostedTool === undefined ? {}
      : (wrappedMcpTool !== undefined && typeof parsedToolInput['Arguments'] === 'object' && parsedToolInput['Arguments'] !== null && !Array.isArray(parsedToolInput['Arguments'])
        ? parsedToolInput['Arguments'] as Record<string, unknown>
        : parsedToolInput);
    const pathAsks = checked && (
      (approval.request.path !== undefined && asksFor(ownerAsks, approval.request.path))
      || pathsOfCall(hostedTool?.paths, calledWith).some((one) => asksFor(ownerAsks, one.path)));
    const managed = policyAsks || signal.managedApprovalRequired === true || managedSays === 'ask' || pathAsks || !eligible;
    const forbidden = isForbiddenSnapshotWrite(approval);
    /*
     * A write outside the folder the session is held to, by the request's own
     * path or a host tool's declared one. Refused in every mode, as a deny rule
     * is, whatever `managedRules` says: the limit is the agent's placing of the
     * session, not the operator's policy.
     */
    const limit = kept.writesOnlyIn?.(idOf(session));
    const outside = limit !== undefined && approval.request.kind === 'write' && approval.request.path !== undefined
      && refusesWriteIn(limit, approval.request.path) !== undefined;
    if (managedSays === 'deny' || forbidden || outside || isDeniedByPermissions(approval, subCommands)) {
      // The host answers this call itself, and no person is asked: one refusal, as the session's owner, who the call acts for.
      const owner = ctx.actingOwner(session);
      const person = ctx.principalFor(owner);
      accessLine(ctx.log, 'deny', person === undefined ? actorOf(owner ?? 'nobody') : actorOf(person.id, { principal: person }), {
        action: 'tool', resource: approval.request.path, tool: toolName, kind: approval.request.kind, session, chat,
        rule: managedSays === 'deny' ? 'managed' : forbidden ? 'snapshot' : outside ? 'folder' : 'permissions', reason: 'host_policy',
      });
      queueMicrotask(() => { backend()?.confirm(toolCallId, false, undefined, 'host_policy'); });
      return undefined;
    }
    const asked = { ...approval, ...(managed ? { managedApprovalRequired: true } : {}) };
    const personApproves = approvesFor(session, turn, String(action.turnId ?? turn?.id ?? ''));
    /*
     * A host tool declaring `confirm: false` (such as a bot's `post_message` or
     * messaging reply tools) needs no confirmation from a person across every
     * backend unless a deny rule, managed ask rule, or `eligibleForAutoApproval: false`
     * held or refused it above.
     */
    const hostNoConfirm = boundHostTool?.confirm === false && !managed;
    const approved = managed ? undefined : (hostNoConfirm ? 'host-tool' : (personApproves ? autoApprovalOf(asked) : undefined));
    // A client's tool keeps its question, which the client that runs it answers, marked approved by the setting.
    const marked = approved !== undefined && contributor?.kind === 'client'
      ? { ...(call?._meta as Bag | undefined), ...(action._meta as Bag | undefined), autoApproveBySetting: true }
      : action._meta as Bag | undefined;
    if (approved === undefined || contributor?.kind === 'client') {
      const { options: offered, meta } = confirmationOptions(asked, Array.isArray(action.options) ? action.options as Bag[] : undefined, marked);
      const { _meta: _given, ...rest } = action;
      // Keep the question, so a grant, Allow All or a config change that now
      // allows it answers it without a person; it leaves once it is answered.
      pendingCheck.keep({
        toolCallId,
        session,
        chat,
        asked,
        ready: action,
        answerable: !managed && personApproves && contributor?.kind !== 'client',
        confirm: (id, ok, optionId, source) => backend()?.confirm(id, ok, optionId, source) ?? false,
        refresh: () => refreshApproval(asked, session),
      });
      return { ...rest, options: offered, ...(meta === undefined ? {} : { _meta: meta }) };
    }
    queueMicrotask(() => { backend()?.confirm(toolCallId, true, undefined, 'host_policy'); });
    return {
      type: 'chat/toolCallReady',
      turnId: action.turnId,
      toolCallId,
      ...(action.contributor === undefined ? {} : { contributor: action.contributor }),
      ...(action.intention === undefined ? {} : { intention: action.intention }),
      invocationMessage: action.invocationMessage,
      ...(action.toolInput === undefined ? {} : { toolInput: action.toolInput }),
      confirmed: 'not-needed',
      ...(action._meta === undefined ? {} : { _meta: action._meta }),
    };
  };

  const sendSubagent = (uri: string, given: Bag): void => {
    const ref = subagents.get(uri);
    if (ref === undefined) return;
    // A question a worker's call puts is answered by the backend that runs the worker, as a client's answer on the worker's chat is.
    const action = toolReady(ref.session, uri, withMcpContributor(ref.session, withWorkerUri(uri, ctx.background.withMeta(uri, given))), () => workerLead(uri));
    if (action === undefined || decidedAlready(uri, action)) return;
    const was = ctx.stateOf(uri)?.status;
    // Whether this ends the turn the worker's chat runs, whose end is then raised as every chat's is.
    const turn = String(action.turnId ?? '');
    const ends = (action.type === 'chat/turnComplete' || action.type === 'chat/turnCancelled' || action.type === 'chat/error')
      && String((ctx.stateOf(uri)?.activeTurn as Bag | undefined)?.id ?? '') === turn;
    dispatch(uri, action);
    if (ends) raiseTurnEnd({ session: ref.session, channel: uri, turnId: turn, reason: endingOf(uri, action) });
    // Unread where the protocol's chat reducer makes it so, from the action a
    // client reduces, with nothing said of this host's own.
    if (clearsRead(String(action.type)) && sessions.has(ref.session)) {
      kept.setChatFlags(idOf(ref.session), uri, kept.chatFlags(idOf(ref.session), uri) & ~Status.IsRead);
    }
    /*
     * And whether the chat that carries it may still be moved.
     *
     * A move takes a chat's workers with it, so one running a turn holds its
     * chat where it is. Walked up to the chat a client sees, because a worker's
     * own call can be inside another worker and only the top one is a chat of
     * the session.
     */
    if (ctx.stateOf(uri)?.status !== was) {
      let at = ref.parentChat;
      for (let up = subagents.get(at); up !== undefined && up.parentChat !== at; up = subagents.get(at)) at = up.parentChat;
      updateChatMovability(at);
    }
  };

  /**
   * The worker chat for one tool call of a backend's, made on first ask.
   *
   * The row is announced on the session, the turn is opened with the prompt,
   * and the spawning call is linked to it - which is the whole of what makes a
   * worker's conversation a conversation rather than a pile of parts inside
   * somebody else's turn.
   */
  const openSubagent = (session: string, lead: string, toolCallId: string, request: SubagentRequest): SubagentChat => {
    /*
     * The chat the call is in. A nested worker's call is in the worker chat
     * that spawned it, which is why the parent names a call and not a chat.
     */
    const parentChat = request.parentToolCallId !== undefined && request.parentToolCallId !== ''
      ? mintSubagentChatUri(session, lead, request.parentToolCallId)
      : lead;
    const uri = mintSubagentChatUri(session, parentChat, toolCallId);
    let ref = subagents.get(uri);
    if (ref === undefined) {
      const now = new Date().toISOString();
      ref = {
        session,
        parentChat,
        toolCallId,
        title: request.title,
        ...(request.agentName !== undefined ? { agentName: request.agentName } : {}),
        ...(request.description !== undefined ? { description: request.description } : {}),
        turnId: `turn-${crypto.randomUUID()}`,
        openedAt: Date.now(),
      };
      subagents.set(uri, ref);
      /*
       * The worker's chat opens here, as nothing: what it says from here on is
       * every action the backend emits on it, read before it is announced.
       * Kept read until something is said in it, as a new chat starts.
       */
      startsRead(ctx, session, uri);
      ctx.openState(uri, 'chat', {
        resource: uri,
        title: request.title,
        status: Status.Idle | kept.chatFlags(idOf(session), uri),
        modifiedAt: now,
        origin: { kind: 'tool', chat: parentChat, toolCallId },
        interactivity: 'read-only',
        turns: [],
      });
      /*
       * The default chat takes its own title from here, before the worker is
       * said, as the reference host adds a spawned chat to its session.
       * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/agentService.ts#L15539-L15548
       */
      ctx.snapshotDefaultChatTitle(session);
      dispatch(session, { type: 'session/chatAdded', summary: subagentSummary(uri, ref) });
      // The session's row is where a client listing sessions reads its chats,
      // so a chat that has just appeared is said there too.
      markSummaryDirty(session);
      sendSubagent(uri, {
        type: 'chat/turnStarted',
        turnId: ref.turnId,
        startedAt: now,
        // The parent agent's instruction, which is the worker's own message.
        message: { text: request.prompt ?? '', origin: { kind: 'tool' } },
      });
      /*
       * The link, on the call itself.
       *
       * The protocol keeps the two ends consistent: the chat's origin names
       * the call, and the call's result content names the chat. Written with
       * whatever the call already had, which is why the content is remembered
       * beside the action that carried it. Written only while the call's chat
       * has a turn open: an action naming a turn that has ended lands on no
       * turn a client holds, and the backend's own completion of the call
       * carries the link instead. A nested worker's call is in its parent
       * worker's chat, whose state this host reduces, so the link goes through
       * `sendSubagent` and lands in that state too.
       */
      const parentTurn = links.turnOf(parentChat);
      if (parentTurn !== undefined) {
        const content = { type: 'subagent', resource: uri, title: request.title,
          ...(request.agentName !== undefined ? { agentName: request.agentName } : {}),
          ...(request.description !== undefined ? { description: request.description } : {}) };
        const held = (links.contentOf(parentChat, toolCallId) ?? []).filter((one) => !(one.type === 'subagent' && one.resource === uri));
        const next = [...held, content];
        links.hold(parentChat, toolCallId, next);
        const link = { type: 'chat/toolCallContentChanged', turnId: parentTurn, toolCallId, content: next };
        if (subagents.has(parentChat)) sendSubagent(parentChat, link);
        else dispatch(parentChat, link);
      }
    }
    return workerTurn(uri, ref.turnId);
  };

  /**
   * The chat a backend writes one turn of a worker through.
   *
   * Each turn has its own: `end` closes the turn it was handed for and no
   * other, so a backend still holding a turn that ended cannot end the turn
   * that runs now.
   */
  const workerTurn = (uri: string, turnId: string): SubagentChat => ({
    uri,
    turnId,
    emit: (action: Bag) => sendSubagent(uri, action),
    /*
     * The worker's next run, as a turn of the same chat.
     *
     * The record takes the new turn, so the row, its duration and `end` follow
     * it, and the chat is no longer one whose turn has ended.
     */
    next: (prompt: string): SubagentChat => {
      const held = subagents.get(uri);
      if (held === undefined) return workerTurn(uri, turnId);
      if (!endedWorkers.has(uri)) return workerTurn(uri, held.turnId);
      endedWorkers.delete(uri);
      held.turnId = `turn-${crypto.randomUUID()}`;
      held.openedAt = Date.now();
      sendSubagent(uri, {
        type: 'chat/turnStarted',
        turnId: held.turnId,
        startedAt: new Date().toISOString(),
        message: { text: prompt, origin: { kind: 'tool' } },
      });
      return workerTurn(uri, held.turnId);
    },
    end: (state: 'complete' | 'error' | 'cancelled', why?: string) => {
      const held = subagents.get(uri);
      if (held === undefined || endedWorkers.has(uri) || held.turnId !== turnId) return;
      endedWorkers.add(uri);
      const duration = Math.max(0, Date.now() - held.openedAt);
      if (state === 'complete') sendSubagent(uri, { type: 'chat/turnComplete', turnId, duration });
      else if (state === 'cancelled') sendSubagent(uri, { type: 'chat/turnCancelled', turnId, duration });
      else {
        // VS Code's error type for a failed subagent, with the failure's own
        // words, or VS Code's where it has none.
        // https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/copilot/copilotAgentSession.ts#L2983-L2998
        sendSubagent(uri, {
          type: 'chat/error',
          turnId,
          duration,
          part: { kind: 'error', error: { errorType: 'subagentFailed', message: why ?? 'Subagent failed.' } },
        });
      }
      // Something new to read in the worker's chat, which a turn's end says
      // unread, whatever its bit, as the reference host's markUnread says
      // every chat's. A worker's chat is a tool's, so its end leaves the
      // session's bit as it is.
      // https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/chatContributions/markUnread/markUnreadContribution.ts#L27-L49
      // https://github.com/microsoft/vscode/blob/1306698e328e5e531f5e632301d30020aa994eff/src/vs/platform/agentHost/common/state/sessionState.ts#L2063-L2070
      if (sessions.has(held.session)) {
        kept.setChatFlags(idOf(held.session), uri, kept.chatFlags(idOf(held.session), uri) & ~Status.IsRead);
        dispatch(uri, { type: 'chat/isReadChanged', isRead: false });
      }
    },
  });

  /**
   * A default or worker chat of a session held as `<provider>:/<id>`, built
   * for `ahp-session:/<id>`, or nothing for any other chat: the chat's legacy
   * URI, as VS Code derives a legacy default chat from a session's identity.
   * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/common/agentHostLegacyDefaultChat.ts#L25
   *
   * A default or worker chat's URI embeds its session's, and a session store
   * may hold a chat's title under that URI of it, so a title is looked for
   * there too.
   */
  const legacyChatUri = (uri: string, chatUri: string): string | undefined => {
    const former = uriFor(idOf(uri));
    if (former === uri) return undefined;
    if (chatUri === chatUriFor(uri)) return chatUriFor(former);
    const callId = toolCallOfSubagentChat(chatUri);
    return callId !== undefined && chatUri === buildSubagentChatUri(uri, callId) ? buildSubagentChatUri(former, callId) : undefined;
  };
  /** A chat's stored title: under its URI, or else under `legacyChatUri`. */
  const titleOf = (uri: string, chatUri: string): string | undefined => {
    const former = legacyChatUri(uri, chatUri);
    return kept.chatTitle(idOf(uri), chatUri) ?? (former === undefined ? undefined : kept.chatTitle(idOf(uri), former));
  };
  /** A nested session's record with a new title or a new time, where it has one. */
  const moveNested = (id: string, change: { title?: string }): void => {
    const was = kept.nested?.(id);
    if (was === undefined) return;
    kept.setNested?.(id, { ...was, ...change, modifiedAt: new Date().toISOString() });
  };
  /**
   * Persist a chat's title under its URI, and clear one kept under
   * `legacyChatUri`, as VS Code persists a chat's custom title under its chat.
   * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/shared/persistSessionMetadata.ts#L36
   */
  const persistChatTitle = (uri: string, chatUri: string, title: string): void => {
    kept.setChatTitle(idOf(uri), chatUri, title);
    const former = legacyChatUri(uri, chatUri);
    if (former !== undefined && kept.chatTitle(idOf(uri), former) !== undefined) kept.setChatTitle(idOf(uri), former, '');
    // And on the session's own list of chats, so a session served read-only
    // after a restart lists this one under the name it was given.
    ctx.keepChat(uri, chatUri, undefined, false);
  };
  /**
   * Persist the title a session was given, beside its chats' own: the name
   * its backend is handed as its default chat starts, and the title a nested
   * session's record lists it by. An empty one is kept as the session having
   * none, and its backend's own title stands.
   */
  const persistSessionTitle = (uri: string, title: string): void => {
    kept.setCustomTitle?.(idOf(uri), title);
    moveNested(idOf(uri), { title });
  };

  /**
   * A session's working folder, written into its record as a path where the
   * record says another or none.
   */
  const keepFolder = (id: string, folder: string | undefined): void => {
    const path = folder === undefined ? '' : localPath(folder);
    if (path === '' || kept.workingDirectory?.(id) === path) return;
    kept.setWorkingDirectory?.(id, path);
  };

  /**
   * Which harness a session runs on, recorded under every id it answers to,
   * as VS Code records a chat's agent provider and persists its default chat's
   * backing.
   * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/agentService.ts#L10038
   * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/agentService.ts#L15573
   *
   * The host's own and the agent's, which are one name unless the backend chose
   * a different id for the transcript it writes. Recorded when a session
   * starts: two agents can read the same transcripts, a listing is a read and
   * writes nothing, and a session that was never recorded still has to open
   * somewhere. A backend that names its own id once a turn has run is recorded
   * at the end of that turn, in the chat's own emit.
   *
   * The working folder goes under the agent's id as well, so a backend that
   * finds the session by that id is told where it ran.
   *
   * The name the host holds the session under is written under the host's id
   * only, and only when the row has none: a name belongs to the session this
   * host made, and the backend's own id is a second key for the same row. The
   * id it is written under is the host's, because that is what `names` is
   * keyed by and what a listed session is found again by.
   */
  const recordSessionProvider = (uri: string, agent: Agent, session: Session): void => {
    if (kept.provider(idOf(uri)) !== agent.provider) kept.setProvider(idOf(uri), agent.provider);
    if (kept.uri?.(idOf(uri)) === undefined) kept.setUri?.(idOf(uri), uri);
    const own = session.agentId();
    if (own !== undefined && own !== '') {
      if (kept.provider(own) !== agent.provider) kept.setProvider(own, agent.provider);
      keepFolder(own, sessions.get(uri)?.workingDirectory);
      /*
       * A conversation that was unlisted has come back on purpose: this is a
       * session made again on the id the unlist answered with, and the mark
       * that kept its row off every listing goes with it (`SessionStore.marked`).
       */
      if (kept.marked?.(own) === true) kept.unmark?.(own);
    }
    /*
     * And the host's own id for it, which a backend that names its conversation
     * only after the first prompt leaves as the row's: a session made on the id
     * an unlist answered with is that conversation back on purpose, whichever
     * of the two the mark was written under.
     */
    if (kept.marked?.(idOf(uri)) === true) kept.unmark?.(idOf(uri));
  };

  /**
   * The session's tree, written down as a checkpoint of its own.
   *
   * A source with no checkpoints is a source that answers the session's
   * changes from what it saw the tools write, which is what every host did
   * before there were any - so nothing here is required of one, and a source
   * that fails at it is the same case: the counts come from somewhere else and
   * the session is untouched.
   */
  const checkpointOf = async (dir: string, uri: string, turn: string): Promise<void> => {
    try {
      await options.changes?.checkpoint?.(dir, idOf(uri), turn);
    }
    catch { /* a checkpoint that is not there is a count from somewhere else */ }
  };

  /*
   * Whether a value is a reading the rules can be applied to.
   *
   * All three members are required. A parser that leaves one off is not one
   * this file knows how to read, and treating a missing `unanalyzable` as
   * `false` would approve a line on a guess.
   */
  const isCommandSplit = (value: unknown): value is CommandSplit => {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
    const held = value as Record<string, unknown>;
    return Array.isArray(held['subCommands'])
      && held['subCommands'].every((one) => typeof one === 'string')
      && Array.isArray(held['writeDests'])
      && held['writeDests'].every((one) => typeof one === 'string')
      && typeof held['unanalyzable'] === 'boolean';
  };

  /*
   * The reading the rules are applied to: the port's, or the sdk's own when
   * nobody named another.
   *
   * The port is code this host did not write, so a throw or a value that is
   * not a `CommandSplit` is read as a line nobody could read. That is the same
   * answer `splitCommand` gives for a line it cannot parse, and it asks rather
   * than approving on a reading the port did not actually give.
   */
  const splitForRules: CommandSplitter = (line, shell) => {
    const parser = options.commandParser;
    if (parser === undefined) return splitCommand(line, shell);
    try {
      const read: unknown = parser(line, shell);
      return isCommandSplit(read) ? read : undefined;
    }
    catch {
      return undefined;
    }
  };

  /*
   * The rules that answer a shell command, one for every session this host
   * starts: it keeps no state, so one is the same as one a session.
   */
  const approver = new CommandAutoApprover(splitForRules);

  /*
   * The task list call the host draws, one per turn.
   *
   * A plugin registers the lines and the host draws them: a call is opened in
   * every turn open when the plugin says the lines moved, rewritten on each
   * later change, and completed as the turn ends. It is named as VS Code
   * shows an agent's task list, its todo call `TodoWrite`, "Update todo list".
   * The line is kept from the change it was drawn for, because the completion
   * carries what the call last showed, and a turn that ended while a read was
   * running draws nothing at all: the turn's end is said as its backend says
   * it, as the reference host says an agent's end of a turn.
   * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/claude/claudeToolDisplay.ts#L160
   * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/claude/claudeToolDisplay.ts#L393-L394
   * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/agentSideEffects.ts#L901-L917
   */
  const planCallId = (turn: string): string => `${turn}:plan`;
  /** What each chat's open turn last showed, by chat. */
  const drawnPlans = new Map<string, { turn: string; content: Bag[] }>();
  /** The last change asked for, by session, so a slow read cannot draw over a faster one. */
  const drawing = new Map<string, number>();

  const drawnContent = (lines: string[]): Bag[] => lines.map((text) => ({ type: 'text', text }));

  const completePlan = (chat: string, turn: string): void => {
    const held = drawnPlans.get(chat);
    if (held === undefined || held.turn !== turn) return;
    drawnPlans.delete(chat);
    dispatch(chat, {
      type: 'chat/toolCallComplete',
      turnId: turn,
      toolCallId: planCallId(turn),
      result: {
        success: true,
        pastTenseMessage: 'Update todo list',
        ...(held.content.length === 0 ? {} : { content: held.content }),
      },
    });
  };

  const drawPlan = async (session: string): Promise<void> => {
    const plan = options.plan;
    if (plan === undefined) return;
    const held = sessions.get(session);
    if (held === undefined) return;
    const open: { chat: string; turn: string }[] = [];
    for (const chat of held.chats.keys()) {
      const turn = links.turnOf(chat);
      if (turn !== undefined) open.push({ chat, turn });
    }
    // Nothing is drawn while no turn of the session is running: the change is
    // the list's, and the next turn reads the list as it stands.
    if (open.length === 0) return;
    const asked = (drawing.get(session) ?? 0) + 1;
    drawing.set(session, asked);
    let lines: string[];
    try {
      lines = await plan.read(session);
    }
    catch (error: unknown) {
      log.error(`plugin ${plan.by}: the plan of ${session} was not read: ${reason(error)}`);
      return;
    }
    // A later change asked while this read ran, and its lines are the ones to show.
    if (drawing.get(session) !== asked) return;
    for (const { chat, turn } of open) {
      // The turn may have ended while the read ran; there is nothing left to draw it in.
      if (links.turnOf(chat) !== turn) continue;
      const content = drawnContent(lines);
      const previous = drawnPlans.get(chat);
      if (previous === undefined || previous.turn !== turn) {
        drawnPlans.set(chat, { turn, content });
        dispatch(chat, { type: 'chat/toolCallStart', turnId: turn, toolCallId: planCallId(turn), toolName: 'TodoWrite', displayName: 'Update todo list' });
        dispatch(chat, { type: 'chat/toolCallReady', turnId: turn, toolCallId: planCallId(turn), invocationMessage: 'Update todo list', confirmed: 'not-needed' });
      }
      else {
        previous.content = content;
      }
      dispatch(chat, { type: 'chat/toolCallContentChanged', turnId: turn, toolCallId: planCallId(turn), content });
    }
  };

  /*
   * A plugin's plan is drawn by this host, which is built after the plugin
   * applied, so the entry is given the way to ask for the draw.
   *
   * Run again by `replace`, because a plugin a live fold brings holds an entry
   * nothing has set this on yet, and its plan would never be drawn.
   */
  const wirePlan = (): void => {
    if (options.plan === undefined) return;
    options.plan.changed = (uri) => drawPlan(uri);
  };
  wirePlan();

  /**
   * How one chat of a session off this host is handed the model gateway.
   *
   * Asked at each start of its host inside, because the profile is the
   * machine's and the machine may have been remade since: a machine whose port
   * does not say `modelGateway` gets nothing, and an agent whose needs mark no
   * variable `gateway` gets nothing either, since a token nothing reads is only
   * a credential more. A machine that does, on a host that serves no model API,
   * is refused in a sentence, because its agent would have no key and nowhere to
   * call. Otherwise the chat is minted a token, which replaces any it held, and
   * the token's holder is read at each call so the owner and the scope are the
   * session's as they are then.
   */
  const gatewayFor = (agent: Agent, uri: string, chatUri: string): NestedGatewayOptions => ({
    open: async (id) => {
      const port = options.computers;
      if (port?.modelGateway === undefined || !await port.modelGateway(id)) return undefined;
      const needs = Object.values(agent.machine?.() ?? {});
      const named = (role: 'key' | 'url'): string[] => [...new Set(needs.flatMap((need) =>
        'name' in need && need.gateway === role ? [need.name] : []))];
      const keys = named('key');
      const urls = named('url');
      if (keys.length === 0 && urls.length === 0) return undefined;
      const local = options.modelGatewayAt?.();
      if (local === undefined) {
        throw new Error(`computer://${id} reaches its models through this host's model gateway, and this host serves no model API; turn on modelApi, or set modelGateway to false in the machine's profile`);
      }
      /*
       * The person the token's calls are held to, resolved now rather than
       * left to whoever connects: a session that resumes after a restart runs
       * before its owner has connected, and a holder with no person would have
       * its calls checked against no policy at all. The users file answers for
       * a person this process never met; an owner it does not name gets no
       * token. The host's own session, a plugin's and one nobody owns keep the
       * holder they always had.
       */
      const minted = ctx.actingOwner(uri);
      const acting = await ctx.actingFor(minted);
      if (acting === undefined && options.users !== undefined) {
        accessLine(log, 'deny', actorOfConnection(undefined), {
          action: 'gateway', machine: `computer://${id}`, owner: minted ?? 'nobody', rule: 'users', reason: 'owner-not-in-users-file',
        });
        throw new Error(`computer://${id} reaches its models through this host's model gateway, and the session's owner ${minted ?? 'nobody'} is not in this host's users file, so the session gets no model gateway token`);
      }
      const resolved = acting !== undefined && 'principal' in acting ? acting.principal : undefined;
      const token = ctx.sessionTokens.mint(chatUri, () => {
        const owner = ctx.actingOwner(uri);
        const principal = (owner === undefined ? undefined : ctx.principalFor(owner)) ?? (owner === minted ? resolved : undefined);
        const scope = charged.get(uri)?.scope;
        return {
          session: uri,
          ...(owner === undefined ? {} : { owner }),
          ...(principal === undefined ? {} : { principal }),
          ...(scope === undefined ? {} : { scope }),
        };
      });
      return { token, keys, urls, local };
    },
    close: (token) => { ctx.sessionTokens.drop(chatUri, token); },
  });

  const spawn = async (
    agent: Agent,
    uri: string,
    chatUri: string,
    chatId: string | undefined,
    config: Record<string, unknown>,
    resuming?: { resume?: string; seed?: Bag[]; forkAt?: string; rewindAt?: string; context?: string },
    workingDirectory?: string,
    credentials?: Record<string, string>,
    additional?: string[],
    sender?: Connection,
    askedInstructions?: string[],
    own?: { agent: Agent; config: Record<string, unknown>; workingDirectory?: string; additional?: string[] },
    freshConversation?: boolean,
  ): Promise<Session> => {
    /*
     * The backend that actually runs this session.
     *
     * A backend that cannot move its own process into a machine declares
     * `runsNested`, and a session of it that names a computer runs through the
     * SDK's proxy instead: a whole host with that backend loaded is started
     * inside the machine and its frames are carried out as this session's. A
     * session with no machine, or a backend without the flag, is started here
     * exactly as it was.
     *
     * The host inside loads the plugin that registered the agent here, as its
     * spec was recorded. An agent made from a record has no such plugin: the
     * host inside loads the plugin of the record's engine and is handed the
     * record. An agent with neither ends its session saying so.
     *
     * A machine off this host is nested whatever the backend declared, because
     * one that moves its own process into a machine on this host still cannot
     * reach a box on another. The
     * port is asked once, here, because whether a machine is off this host is
     * the port's to know and every road to a running backend goes through this
     * one place.
     */
    // The person a plugin's session acts for, read now, so its first turn
    // after a restart is checked as them before they connect again.
    await ctx.warmActing(uri);
    const plugin = options.agentPlugins?.[agent.provider];
    const handedAgent = plugin === undefined ? options.handedAgent?.bind(options) : undefined;
    const machine = computerId(config.computer);
    const offHost = machine !== undefined && options.computers?.remote?.(machine) === true;
    /*
     * The shell authentication and client forwarding variables this chat's
     * agent process is given.
     *
     * Only a chat on this host: the helper and the forwarded sockets are this
     * host's, and a process in a machine cannot reach them. A host inside a
     * machine gives its own when its own settings are on.
     */
    // The base an agent program is spawned from, built once for this session.
    const childBase = childEnvironment(process.env, options.childEnvPass);
    const helperEnv = machine === undefined
      ? { ...ctx.shellAuth.envFor(chatUri, childBase.env), ...ctx.forwarding.envFor(chatUri, childBase.env) }
      : {};
    /*
     * A machine whose port can hand over a socket, which is a node that dialled
     * this host: the host inside it is reached over that socket instead of a
     * command. The port is asked for every machine, so the answer for one it
     * does not serve is nothing, and the proxy starts the host the old way.
     */
    const connect = options.computers?.connect?.bind(options.computers);
    const gateway = offHost ? gatewayFor(agent, uri, chatUri) : undefined;
    const used = machine !== undefined && (agent.runsNested === true || offHost)
      ? nestedAgent(agent, {
        plugins: plugin === undefined ? [] : [plugin],
        ...(handedAgent === undefined ? {} : { handed: () => handedAgent(agent.provider) }),
        log,
        ...(gateway === undefined ? {} : { gateway }),
        ...(connect === undefined ? {} : {
          restart: options.nodeRestart ?? 'end',
          start: (asked: NestedAsked) => connect(asked.id, {
            plugins: asked.plugins,
            innerId: asked.innerId,
            ...(asked.cwd === undefined ? {} : { cwd: asked.cwd }),
            ...(asked.record === undefined ? {} : { record: asked.record }),
          }),
        }),
      })
      : agent;
    /*
     * Whether this session runs with nothing to call.
     *
     * A session opened for its words alone - a commit message, a pull request
     * title - is one question answered by one model, and a tool call in the
     * middle of it would be that model reading and writing the very tree the
     * operation is about to commit. The host's own tools are left out by
     * `boundTools`, which answers none for a URI in here, and the four fields
     * below are the other ways a backend is handed something callable. It is
     * asked before any of them, and it decides nothing else about the session.
     */
    const bare = ctx.bareSessions.has(uri);
    /*
     * The host's own MCP servers as this session takes them, read before
     * anything of the session is kept, so a record that names a server the host
     * does not hold, or a header whose secret cannot be read, fails the start
     * and leaves nothing behind.
     *
     * The record narrows the host's map before any backend sees it, so every
     * backend gets the same narrowing. Its client plugins' servers are not
     * narrowed: a client chose those. A header's secret is read for this
     * session's work, its owner and the team it is charged to.
     */
    const whose = ctx.actingOwner(uri);
    const team = charged.get(uri)?.scope?.team;
    /*
     * GitHub's MCP server, one of the host's own while root config's
     * `githubMcpServerEnabled` is not `false` and no configured server is
     * GitHub's (`githubmcp.ts`). It joins before the record narrows the map,
     * so a record that lists its servers names it to have it; a record that
     * names it while the host holds none of that name is not refused for it,
     * because a person who turned the key off has not broken their records.
     */
    const github = bare ? undefined : githubMcpServerOf(ctx.rootConfig);
    const hostServers = withGitHubMcpServer(options.mcpServers, github);
    const addedGitHub = hostServers === options.mcpServers ? undefined : github;
    const named = options.agentMcpServers?.(agent.provider);
    const rootServers = bare ? {} : await rootServersFor({
      servers: hostServers,
      agent: agent.provider,
      named: named?.filter((name) => name !== GITHUB_MCP_SERVER_NAME || hostServers?.[GITHUB_MCP_SERVER_NAME] !== undefined),
      vault: options.vault,
      work: {
        ...(whose === undefined ? {} : { owner: whose }),
        ...(team === undefined ? {} : { team }),
      },
    });
    if (ctx.closed) throw new RpcError(INTERNAL_ERROR, CLOSING);
    if (resuming?.resume !== undefined) restoredSessions.add(uri);
    /*
     * A session's own scratch folder, made again when a start finds it gone,
     * as VS Code's agent makes a recorded scratch folder again before a chat
     * runs in it.
     * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/claude/claudeAgent.ts#L1785-L1791
     */
    const workspaceless = isWorkspaceless(uri, workingDirectory);
    /*
     * The scratch folder this session names, and whether this start found it
     * gone. A folder the host made where nothing was is the session's own and
     * the host's to vouch for, as `trustedBy` answers below; one that was
     * already there is not.
     */
    const scratch = workspacelessScratchDir(uri);
    const scratchGone = scratch !== undefined && !existsSync(scratch);
    if (workspaceless && workingDirectory !== undefined) {
      mkdirSync(workingDirectory, { recursive: true });
      /* Made again here, the folder is this start's to vouch for. */
      if (scratchGone && scratch !== undefined) {
        const real = settled(scratch);
        if (real !== undefined) kept.setOwnScratchFolder?.(idOf(uri), real);
      }
    }
    // Kept before its tools are bound, which is what `set_workspace` is offered by.
    if (workspaceless) ctx.startedWorkspaceless.add(uri);
    /*
     * What this session's turns cost, kept against each turn until it ends.
     *
     * Only where the host was given somewhere to keep usage: a host with no
     * `usage` port records nothing, and a meter that had one would only hold a
     * running sum nobody reads. The owner and the scope are asked of the turn
     * and the session when the record is written rather than held here, because
     * both can move while the turn runs.
     */
    const metering = options.usage === undefined ? undefined : meter({
      usage: options.usage,
      ...(options.usagePer === undefined ? {} : { per: options.usagePer }),
      onProblem: log,
      session: uri,
      chat: chatUri,
      agent: agent.provider,
      computer: () => computerId(config.computer),
      senderOf,
      // What the turn's check chose, read when each record is written and let
      // go of when the turn ends.
      keysOf,
      // The agent's tags, then each connector's, read as each record is written.
      ...(options.usageTags === undefined ? {} : {
        tagsOf: (connectors: readonly string[]) => joinTags(
          options.usageTags?.agent(agent.provider),
          ...connectors.map((id) => options.usageTags?.connector(id)),
        ),
      }),
      owner: () => ctx.actingOwner(uri),
      scope: () => charged.get(uri)?.scope,
    });
    /*
     * The MCP servers this session's agent is offered, read when the session
     * starts rather than held, so a daemon that edits the key while it runs
     * changes what the next session is given.
     *
     * The session's client plugins are part of them: a plugin's own servers
     * reach every backend through here, including the ones that cannot load a
     * plugin at all.
     */
    const servers = bare ? {} : withoutSecondGitHubMcpServer(ctx.mcpFor(uri, rootServers), addedGitHub);
    /*
     * The client plugin copies this chat's agent is handed, and a note of
     * which they were.
     *
     * A backend that loads plugins opens these directories and one that cannot
     * ignores the field; either way the set is written down here, because a
     * send is the only thing that can compare it with the session's set now.
     */
    const plugins = bare ? [] : ctx.pluginsFor(uri, chatUri);
    /*
     * The servers of those plugins a client switched off, by name.
     *
     * Left out of `mcpFor` above, and named here: a backend that opens a
     * plugin directory can find a server there on its own, and this is how it
     * is told not to run one.
     */
    const denied = bare ? [] : ctx.deniedMcpServers(uri);
    /*
     * The same tools as an MCP server, for a backend that cannot call them in
     * this process - an ACP agent, which asks its client for them.
     *
     * One endpoint per session, opened when the backend asks and closed when
     * the session goes, so a token reaches the tools of the session it was
     * handed to and nothing else.
     *
     * The operator's rule holds there as at the /mcp door, where the daemon's
     * `managedRules` is `checked` and the backend asks nothing of its own
     * before a call runs: a call through this server reaches no question, so a
     * host tool the rule names is refused, and so it is in every list the
     * backend hands the endpoint after.
     */
    const toolsServer = (ask?: {
      runClient?: RunClientTool;
      toolsChanged?: ToolsChanged;
      mayRun?: MayRunTool;
      name?: string;
    }): ToolsEndpoint | undefined => {
      if (bare) return undefined;
      const ruled = options.managedRules !== 'handed' && ask?.mayRun === undefined;
      const held = (tools: BoundTool[]): BoundTool[] => tools.map((one) => {
        const name = one.definition.name;
        if (!ruled || one.run === undefined || !asksForTool(options.eligibleForAutoApproval, `host/${name}`)) return one;
        return {
          ...one,
          run: () => { throw new Error(`${name} asks every time: eligibleForAutoApproval names host/${name}, and this session's tools server puts no question`); },
        };
      });
      /*
       * The server's own log, under the name its customization carries: what
       * the agent asked and what this host answered. A backend that names no
       * server has no channel a client could subscribe to, so nothing is kept.
       */
      const named = ask?.name;
      const traffic = named === undefined ? undefined : (line: McpTrafficLine): void => {
        ctx.mcpLogs.write(uri, named, line.level, line.message);
      };
      const opened = options.toolsServers?.open(
        held(ctx.boundTools(uri, chatUri, agent.provider)),
        ask?.runClient,
        ask?.toolsChanged,
        ask?.mayRun,
        // The caller's own file rules, read afresh at each call: a tool that
        // declares a path is held to them exactly as a `file:get` request is
        // (#39713 slice 2), and the lines that hold them name whose call it was.
        // Whom the call acts for comes from the owner through actingFor, the
        // one home of that mapping: the host's own session, a plugin's and an
        // unowned one act as the host (#41798).
        async () => {
          const acting = await ctx.actingFor(kept.owner(idOf(uri)));
          const who = acting !== undefined && 'principal' in acting ? acting.principal : undefined;
          const id = acting !== undefined && 'root' in acting ? 'root' : who?.id ?? 'unknown';
          return {
            who: id,
            actor: actorOf(id, who === undefined ? {} : { principal: who }),
            reach: reachOfCaller(acting, ctx.options.users !== undefined),
          };
        },
        traffic,
      );
      if (opened === undefined) return undefined;
      const open = ctx.served.get(uri) ?? [];
      open.push(opened);
      ctx.served.set(uri, open);
      return { ...opened, setTools: (now) => opened.setTools(held(now)) };
    };
    /** A pass-through to one upstream MCP server, closed with the session as a tools endpoint is. */
    const proxyServer = (upstream: ProxyUpstream): ProxyEndpoint | undefined => {
      if (bare) return undefined;
      // The configured server's name is the one its customization carries, so
      // the log a client subscribes to is the log this traffic is written to.
      const named = upstream.name;
      const traffic = named === undefined ? undefined : (line: McpTrafficLine): void => {
        ctx.mcpLogs.write(uri, named, line.level, line.message);
      };
      const opened = options.toolsServers?.openProxy(upstream, traffic);
      if (opened === undefined) return undefined;
      const open = ctx.served.get(uri) ?? [];
      open.push(opened);
      ctx.served.set(uri, open);
      return opened;
    };
    /** One MCP server's log, under the name its customization carries, for a backend that writes it. */
    const mcpServerLog = (server: string, line: McpTrafficLine): void => {
      ctx.mcpLogs.write(uri, server, line.level, line.message);
    };
    /*
     * What this backend is told about the folders it is handed.
     *
     * Read from the host's one `workspaceTrust`, which the last push from any
     * window set, as VS Code's host reads its one trust value for every session
     * it starts and every hook it runs. On a host with users, `startTrusts`
     * says whether this start reads it: the session's owner's start does,
     * another person's does not, and one no window sent reads it as
     * `unattendedAutoApprove` says, as `trustedBy` answered at e388d12f5.
     * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/agentHostSessionPrewarmer.ts#L166-L169
     * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/codex/codexAgent.ts#L8621
     *
     * A folder is trusted by its own trust, and a worktree this host made in
     * its repository's `<repo>.worktrees` by its repository's as well, as VS
     * Code's host grants a session's working directory its trust. A worktree
     * under a configured root is read by its own alone.
     * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/copilot/copilotSessionLauncher.ts#L512-L520
     *
     * One folder is trusted without a connection: the one a plugin asked for
     * with `session:trust`, kept with the session. Nobody at the keyboard
     * vouched for it - that is the point of the grant - and a restart that
     * starts the session again has no connection to ask. It is that folder
     * alone, compared as the folder it names, and no folder under it: what the
     * grant bought is one folder, not a tree.
     */
    const startTrusts = (): boolean => {
      if (options.users === undefined) return true;
      if (sender === undefined) return options.unattendedAutoApprove !== false;
      const who = ctx.ownerFor(sender);
      return who !== undefined && who === kept.owner(idOf(uri));
    };
    /*
     * The folders the person who runs this computer allowed, in its own config:
     * each one as itself and never a folder under it, which is why this is
     * `sameFolder` and not `trusted`'s parent walk. That setting is the
     * machine's, so it answers for every start, whoever's it is; only the
     * pushed `workspaceTrust` below is a window's, and gated by `startTrusts`.
     */
    /*
     * The places whatever started this host refuses, read as the folders they
     * name: a folder that is one, lies inside one, or holds one is never the
     * owner's to allow, whatever a hand-written list says. It gates the owner's
     * own route and the terminal's write of it. A plugin's kept `session:trust`
     * grant and a window's push are not the owner's setting, and they are how a
     * chat's own scratch folder - under this host's home, inside wherever that
     * home is - is trusted at all.
     */
    const refusedHere = (folder: string): boolean => {
      const places = ctx.rootConfig.refusedPlaces;
      return Array.isArray(places) && places.some((one) => typeof one === 'string' && overlaps(one, folder));
    };
    const ownerTrusts = (folder: string): boolean => {
      if (refusedHere(folder)) return false;
      const folders = ctx.rootConfig.trustedFolders;
      // The entry counts only as the real path it was written as: a folder later swapped for a link is a folder the
      // person never allowed, and settling a hand-written line at each start would follow it.
      return Array.isArray(folders) && folders.some((one) => typeof one === 'string' && settled(one) === one && sameFolder(one, folder));
    };
    /*
     * The scratch folder the host made for this one session: the folder a
     * chat with no project works in, which did not exist before the session
     * did and so nobody could have allowed it. It counts as allowed only as
     * exactly this session's own scratch path, after following links; only
     * when the host knows it made the folder itself - recorded when it found
     * the path gone and made it, here or in the backend it started, and
     * compared with the real path the folder has now; and never where the
     * owner refused this place or one above it. A folder already there when a
     * new session starts, a store that kept no record, and a folder later
     * swapped for a link all stay refused as before.
     */
    const scratchTrusts = (folder: string): boolean => {
      const own = workspacelessScratchDir(uri);
      if (own === undefined || !sameFolder(own, folder)) return false;
      if (refusedHere(folder)) return false;
      let real: string | undefined;
      try {
        if (!lstatSync(own).isDirectory()) return false;
        real = settled(own);
      }
      catch { return false; }
      if (real === undefined) return false;
      const made = kept.ownScratchFolder?.(idOf(uri));
      if (made !== undefined) return sameSettled(made, real);
      if (!scratchGone) return false;
      kept.setOwnScratchFolder?.(idOf(uri), real);
      return true;
    };
    const trustedBy = (folder: string): boolean => {
      const asked = kept.trustedFolder?.(idOf(uri));
      if (asked !== undefined && sameFolder(asked, folder)) return true;
      if (ownerTrusts(folder)) return true;
      if (scratchTrusts(folder)) return true;
      if (!startTrusts()) return false;
      const trust = ctx.rootConfig.workspaceTrust;
      const made = ctx.worktreeOf(uri);
      return trusted(folder, trust)
        || (made !== undefined && sameFolder(made.path, folder) && isWorktreeUnderRepository(made.path, made.repository) && trusted(made.repository, trust));
    };
    /*
     * What the model is told before it starts, in the order it is told.
     *
     * The host's tools' own instructions come first, because they are about
     * tools every session is offered; what the session was asked for joins
     * them after, which is where a request's own words belong - it may name a
     * tool that only its session has, so nothing in front of it could account
     * for that. A workspace-less session is told last that it works in a
     * scratch folder, as VS Code's agents append that to what they are told.
     * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/copilot/prompts/promptRegistry.ts#L220-L229
     * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/codex/codexAgent.ts#L2159-L2162
     */
    const told = [...ctx.instructions(uri, chatUri, agent.provider), ...(askedInstructions ?? []), ...(workspaceless ? [AGENT_HOST_WORKSPACELESS_INSTRUCTIONS] : [])];
    /*
     * Whether the backend loads the person's own settings, read off the store
     * rather than off a request: a restart has no request, and what the session
     * asked for is kept for exactly this moment. Absent is the default every
     * session has always had, and only the `false` a request asked for is there.
     */
    const userSettings = kept.userSettings?.(idOf(uri));
    /*
     * The session as the backend built it, once it has been built.
     *
     * The start handed to `create` carries a callback that reads the session's
     * title, and the title lives on the object that callback is part of
     * creating - so the object is held here, where the callback can reach it
     * once the backend answers.
     */
    let titled: Session | undefined;
    const terminalOutputs = ctx.outputsFor(uri, chatUri);
    /**
     * Whether this host is saying an action on the chat's road itself, which is
     * how a turn it handed the backend, or ran as a local command, is booked:
     * once, when the host says its start there.
     */
    let booking = false;
    /** The client whose relayed action the action on this road answers, while it is said. */
    let answering: Origin | undefined;
    /**
     * Whether the backend has reported what it can do, which a backend that
     * opens its server before it answers does inside `create`, before this
     * host holds the session: its models are then learned once it is held.
     */
    let reported = false;
    // Whose work the session is, as the store keeps it, or whom it acts for.
    const ownerOfSession = ctx.actingOwner(uri);
    const conversation = freshConversation ?? ctx.heldChats(idOf(uri)).find((one) => one.uri === chatUri)?.sessionConversation;
    /*
     * The operator's policy as it stands at the start: managed settings, and
     * the auto-approval restriction a window forwarded, the owner's own where
     * they keep one. The owner's ask rules join the managed `ask` rules after
     * the operator's, so a runtime that enforces them asks for a read or a
     * write there that it would otherwise allow by itself.
     */
    const startPolicy = (() => {
      const policy = restrictedAt(ctx.schemaPolicy(), approvalSetting(options, ctx.rootConfig, ownerOfSession, 'autoApprovePolicyRestricted') === true);
      const own = managedAskRulesOf(ctx.principalFor(ownerOfSession)?.askRules);
      if (own.length === 0) return policy;
      const managed = policy.managedSettings ?? {};
      const permissions = managed.permissions ?? {};
      return { ...policy, managedSettings: { ...managed, permissions: { ...permissions, ask: [...(permissions.ask ?? []), ...own] } } };
    })();
    const writesOnlyIn = kept.writesOnlyIn?.(idOf(uri));
    // Only this unpublished builder may fill the read-only observation after its birth barrier.
    const wired: Omit<Start, 'neverSpoken'> & { neverSpoken?: boolean } = {
      uri,
      chatUri,
      ...(conversation === undefined ? {} : { sessionConversation: conversation }),
      trusted: trustedBy,
      ...(writesOnlyIn === undefined ? {} : { writesOnlyIn, refusesWrite: (path: string) => refusesWriteIn(writesOnlyIn, path) }),
      // The operator's `eligibleForAutoApproval`, read for the backend at each call by the same reading as a question's.
      ...(options.managedRules === 'handed' ? {} : {
        alwaysAsks: (toolName: string, contributor?: unknown) => alwaysAsks(options.eligibleForAutoApproval, toolName,
          ctx.boundTools(uri, chatUri, agent.provider).filter((one) => one.owner === undefined).map((one) => one.definition.name),
          contributor, ctx.stateOf(uri)?.customizations),
      }),
      ...startPolicy,
      ...(userSettings === undefined ? {} : { userSettings }),
      ...(sender?.principal === undefined ? {} : { reader: sender.principal }),
      // The session's own owner, never whom it acts for: an agent tells a
      // plugin's own session from a person's by it.
      ...(kept.owner(idOf(uri)) === undefined ? {} : { owner: kept.owner(idOf(uri))! }),
      /*
       * The tools bound to this session: this host's own, and whatever the
       * clients already in it provide.
       *
       * Asked of `boundTools` rather than of `contributing`, because a host
       * that contributes none of its own still has a client's to pass on -
       * and a session created by a client that announced its tools in the same
       * breath would otherwise have been offered nothing until the next
       * announcement moved the list.
       */
      ...(ctx.boundTools(uri, chatUri, agent.provider).length > 0 ? { tools: deepFreeze(ctx.boundTools(uri, chatUri, agent.provider)) } : {}),
      ...(told.length > 0 ? { instructions: told } : {}),
      /*
       * The stores a backend may need for itself, handed down only when the
       * host holds them. Files are this host's own store, so a backend reads
       * what a client reads. `terminals` is not that store but the factory
       * over it: the host owns the URI, the root registration and the emit,
       * and a backend given the raw port would get none of the three.
       */
      ...(options.resources !== undefined ? { resources: heldResources(options.resources) } : {}),
      ...(options.terminals !== undefined ? {
        terminals: ctx.heldTerminals(options.terminals, uri, chatUri),
        /*
         * The directory the session's shell is in at the moment a backend
         * asks, which a command's question carries: the shell's own once its
         * integration has said where it moved, and where a shell would start
         * before there is one.
         */
        shellDirectory: () => ctx.shells.directoryOf(uri, chatUri),
      } : {}),
      /*
       * The machine's name, where the session was told to run in one: what a
       * command's question says as `vscode.terminalEnvironment`.
       */
      ...(machine === undefined ? {} : { computerName: machine }),
      /*
       * Output terminals, offered whether or not the host holds a store: there
       * is no process here to spawn, only a channel to write text into.
       */
      outputTerminals: ctx.heldOutputs(uri),
      // The outputs this chat keeps after their terminals are gone, where the
      // store keeps the session a folder to hold them in.
      ...(terminalOutputs === undefined ? {} : { terminalOutputs }),
      ...(options.computers !== undefined ? {
        computers: computersFor(options.computers, agent.provider, uri, ctx.actingOwner(uri), (chat) => ctx.sandbox.config(uri, chat ?? chatUri)),
      } : {}),
      /*
       * The MCP servers, when there are any.
       *
       * Absent rather than an empty map, because a backend that reads it has no
       * way to tell a host that configured none from a host that never heard of
       * them, and the answer to either is the same.
       */
      ...(Object.keys(servers).length === 0 ? {} : { mcpServers: servers }),
      /*
       * The client plugins, when the session's clients brought any - which is
       * a directory each, here, because a path on the client's machine is not
       * one a backend running here could open.
       */
      ...(plugins.length === 0 ? {} : { plugins }),
      ...(denied.length === 0 ? {} : { deniedMcpServers: denied }),
      ...(options.toolsServers === undefined ? {} : { toolsServer, proxyServer }),
      mcpServerLog,
      // Resolved here rather than left for the backend to default, so what a
      // call waits is one number the host decided and a deployment set once.
      clientToolTimeoutMs: options.clientToolTimeoutMs ?? DEFAULT_CLIENT_TOOL_TIMEOUT_MS,
      /*
       * The operator's environment for the shells this session runs.
       *
       * Handed on unchanged, because only a backend knows what it does with a
       * shell - the Claude backend puts an `export` line in front of every Bash
       * command. Absent rather than an empty map, because a backend that reads
       * it has no way to tell a host that configured none from a host that
       * never heard of the key, and the answer to either is the same.
       */
      ...(options.shellEnv === undefined ? {} : { shellEnv: frozenCopy(options.shellEnv) }),
      /*
       * The base an agent program is spawned from: the allowlist and the
       * operator's pass entries. A backend lays its record's `env` over it and
       * never reads `process.env`.
       */
      childEnv: frozenCopy(childBase.env),
      /*
       * The helper's variables, on this host only, and only while the setting
       * is on: `envFor` answers nothing otherwise.
       */
      ...(Object.keys(helperEnv).length === 0 ? {} : { env: frozenCopy(helperEnv) }),
      ...(credentials && Object.keys(credentials).length > 0 ? { credentials } : {}),
      ...(workingDirectory !== undefined ? { workingDirectory } : {}),
      ...(additional !== undefined && additional.length > 0 ? { additional: frozenCopy(additional) } : {}),
      /*
       * The chat's own name for its conversation, where it has one.
       *
       * Handed on every start of that chat - the first, a resume and a restart -
       * because it is the name the backend keeps it under, and a second start
       * that named nothing would open the session's transcript instead of this
       * chat's. A fork is the one place a backend may mint its own: it was asked
       * for a copy under a name of its own, and the id it answers with is the
       * one this host records for the chat.
       */
      ...(chatId === undefined ? {} : { chatId }),
      ...(resuming?.resume !== undefined ? { resume: resuming.resume } : {}),
      ...(resuming?.seed !== undefined ? { seed: resuming.seed } : {}),
      ...(resuming?.forkAt !== undefined ? { forkAt: resuming.forkAt } : {}),
      ...(resuming?.rewindAt !== undefined ? { rewindAt: resuming.rewindAt } : {}),
      ...(resuming?.context !== undefined ? { context: resuming.context } : {}),
      /*
       * The values in force, as a frozen copy rather than the host's own map.
       *
       * A backend reads these to know what it was started with; one that set
       * `model` on them would be setting what the host records against this
       * session and what the next turn is started with.
       */
      settings: frozenCopy({ ...agent.defaults(), ...contributedDefaults(), ...config }),
      schema: () => runningSchema(agent),
      // What the boot probe already learned: the commands behind a slash, the
      // skills, the subagents and the MCP servers. A session that answered
      // `[]` until its own agent replied was empty for the first several
      // seconds - and a client that asks once and caches never found out
      // otherwise.
      seedCustomizations: about(agent.provider).customizations,
      /*
       * What the boot probe learned the models are, for the same reason and
       * read from the same place: a session opened with a stored model needs to
       * know this variant offers it before it will reopen on it, and a session
       * that has not been asked is not going to find out from anybody.
       */
      seedModels: about(agent.provider).models,
      /*
       * The worker chat a backend asks for, named and opened here.
       *
       * The host is the only thing that knows what a chat URI looks like, what
       * a catalogue row says and which turn a part belongs to - so the backend
       * brings the call id and the words, and everything else is this.
       */
      subagent: (toolCallId: string, request: SubagentRequest) => openSubagent(uri, chatUri, toolCallId, request),
      subagentChatOf: (toolCallId: string) => mintSubagentChatUri(uri, chatUri, toolCallId),
      /*
       * The background tasks this backend reports.
       *
       * Always offered, because a task is a record and needs no store: the
       * host builds the row from what the backend says, and a backend that
       * emits `chat/backgroundWorkSet` itself has it dropped, by `emit`.
       */
      backgroundTasks: ctx.background.heldTasks(),
      movableCalls: ctx.background.heldMovable(),
      /*
       * A harness's own task list, raised for whoever is listening.
       *
       * The backend brings the list because it is the only thing that sees the
       * harness's calls; the sender is read here because it is the host's to
       * know, and the turn the list names is what the host recorded it under.
       */
      planUpdate: (update) => {
        const sender = senderOf(update.turn);
        const title = titled?.title().trim() ?? '';
        void fire({
          type: 'plan_update',
          session: uri,
          chat: chatUri,
          harness: agent.provider,
          ...(title === '' ? {} : { title }),
          ...update,
          ...(sender === undefined ? {} : { sender }),
        });
      },
      /*
       * Whether the host draws the turn's Plan call. A backend told so keeps
       * its harness's own list out of the turn rather than drawing a second
       * call, and what that list still knows comes up through `planUpdate`.
       */
      ...(options.plan === undefined ? {} : { plan: true }),
      /* An action on a channel this session's backend serves, said under this host's name for it. */
      emitOn: (channel, action) => {
        dispatch(channel, action);
      },
      /*
       * The answer of the host that runs this session to a client's action
       * this backend relayed: its echo, said on this road under the client's
       * origin, a start's booked here as the start of a turn this host hands a
       * backend is, or the client's action refused in that host's words.
       */
      answer: (channel, action, origin, rejectionReason) => {
        if (rejectionReason !== undefined) {
          // A start refused there is no turn, so nothing held against it here stays.
          if (action.type === 'chat/turnStarted') {
            ctx.forgetSender(String(action.turnId ?? ''));
            ctx.forgetKeys(String(action.turnId ?? ''));
          }
          const by = [...ctx.connections].find((one) => one.clientId === origin.clientId);
          if (by === undefined) log.warn(`${uri}: the host running it refused ${String(action.type)}, and its client has gone: ${rejectionReason}`);
          else ctx.refuse(by.peer, channel === 'chat' ? chatUri : uri, action, origin, rejectionReason);
          return;
        }
        answering = origin;
        booking = channel === 'chat' && action.type === 'chat/turnStarted';
        try { wired.emit(channel, action); }
        finally {
          answering = undefined;
          booking = false;
        }
      },
      /*
       * What a backend says is this host's own action, said as the reference
       * host says its agent's: its background work and its session's activity
       * as much as its turns.
       * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/agentSideEffects.ts#L901-L912
       */
      emit: (channel, action) => {
        /*
         * The session's `inputNeeded` entries are this host's to say: it
         * raises and takes down each from the chats' state, whoever asked, as
         * VS Code's host mirrors every chat's blockers and no agent raises an
         * entry.
         * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/chatContributions/sessionInputNeeded/sessionInputNeededContribution.ts#L19-L25
         */
        if (channel === 'session' && (action.type === 'session/inputNeededSet' || action.type === 'session/inputNeededRemoved')) return;
        /*
         * Background work is the host's to draw, where the daemon's
         * `backendBackgroundWork` is `drop`.
         *
         * A row is the protocol's shape with a `_meta` flag and a snapshot
         * beside it, all of which the host builds from `backgroundTasks`, so an
         * action a backend emitted itself would be a second builder, and the one
         * a late subscriber never sees: one shape for every backend's rows, a
         * third party's among them, as upstream decided (plan host/115). Dropped
         * rather than refused, because a backend mid-migration should not fail
         * a turn over it, and logged because silence is how it goes unnoticed.
         * `say` is VS Code's: a provider's own action goes out as the host's.
         * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/agentSideEffects.ts#L901-L912
         */
        if ((action.type === 'chat/backgroundWorkSet' || action.type === 'chat/backgroundWorkRemoved') && ctx.backendBackgroundWork === 'drop') {
          log.debug(`dropped ${action.type} from ${agent.provider}: the host draws background work`);
          return;
        }
        /*
         * A chat's read and archived bits are the ones this host keeps, laid
         * over the status a backend says on the chat's row, as they are on the
         * chat's state.
         */
        if (channel === 'session' && (action.type === 'session/chatUpdated' || action.type === 'session/chatAdded')) {
          const row = (action.type === 'session/chatAdded' ? action.summary : action.changes) as Bag | undefined;
          const named = String((action.type === 'session/chatAdded' ? row?.resource : action.chat) ?? '');
          if (row !== undefined && typeof row.status === 'number') {
            const status = (row.status & (Status.IsRead - 1)) | kept.chatFlags(idOf(uri), named);
            action = action.type === 'session/chatAdded'
              ? { ...action, summary: { ...row, status } }
              : { ...action, changes: { ...row, status } };
          }
        }
        const where = channel === 'chat' ? chatUri : uri;
        const turn = String(action.turnId ?? '');
        /*
         * A backend's start of a turn the chat holds is neither said nor
         * booked again: the host said the turn's start, and booked it on this
         * road when it handed the turn over. A turn the backend opens itself
         * is the chat's from its start, said and booked here.
         */
        if (channel === 'chat' && action.type === 'chat/turnStarted' && !booking) {
          const held = ctx.stateOf(chatUri);
          const turns = Array.isArray(held?.turns) ? held.turns as Bag[] : [];
          if (String((held?.activeTurn as Bag | undefined)?.id ?? '') === turn || turns.some((one) => String(one.id ?? '') === turn)) return;
          // The backend's own, which a client's start ends first.
          ctx.ownTurns.set(chatUri, turn);
        }
        // A client's decision on a call is said once, as the client's.
        if (channel === 'chat' && decidedAlready(chatUri, action)) return;
        if (channel === 'chat') {
          const put = toolReady(uri, chatUri, withMcpContributor(uri, ctx.background.withMeta(chatUri, action)), () => sessions.get(uri)?.chats.get(chatUri));
          if (put === undefined) return;
          action = put;
        }
        // A turn the chat began, under its own id: the id a read after a
        // restart holds it by, unless the backend says it wrote it otherwise.
        // The record keeps the origin and attachments a transcript would lose.
        if (channel === 'chat' && action.type === 'chat/turnStarted') {
          const message = bag(action.message);
          const attachments = Array.isArray(message.attachments) ? (message.attachments as unknown[]).filter(isRecord) : [];
          ctx.turnRecordedAs(uri, chatUri, turn, turn, {
            origin: bag(message.origin),
            ...(attachments.length > 0 ? { attachments } : {}),
          });
        }
        const sender = senderOf(turn);
        /*
         * Who asked, on the wire and on disk.
         *
         * The action carries it because `chat/turnStarted` is one of the few
         * that declares a `_meta`; the store keeps it because the in-memory
         * entry is let go of when the turn ends and a session read out of its
         * transcript asks the store, not this map. Nothing is written and
         * nothing is sent where there is nobody to name, so a host with no
         * users directory sends exactly what it sent before.
         */
        if (sender !== undefined && channel === 'chat' && action.type === 'chat/turnStarted') {
          kept.setSender(idOf(uri), turn, sender);
          if (answering === undefined) action = withSenderSaid(action, sender);
        }
        /*
         * The bits of a session and a chat whose backend runs them on another
         * host, as that host says them: kept here, where every row and state
         * of the session and the chat reads them. The session's read bit
         * follows a chat's there, and comes out as the session's action, which
         * is said here only where it moves the bit: a client's own was said
         * when this host took it.
         */
        const relays = sessions.get(uri)?.chats.get(chatUri)?.flag !== undefined;
        const bit = relays && channel === 'chat'
          ? (action.type === 'chat/isReadChanged' ? Status.IsRead : action.type === 'chat/isArchivedChanged' ? Status.IsArchived : undefined)
          : undefined;
        if (bit !== undefined) {
          const flags = kept.chatFlags(idOf(uri), chatUri);
          const on = bit === Status.IsRead ? action.isRead === true : action.isArchived === true;
          kept.setChatFlags(idOf(uri), chatUri, on ? flags | bit : flags & ~bit);
        }
        if (relays && channel === 'session' && (action.type === 'session/isReadChanged' || action.type === 'session/isArchivedChanged')) {
          const read = action.type === 'session/isReadChanged';
          sessionFlag(ctx, uri, read ? Status.IsRead : Status.IsArchived, read ? action.isRead === true : action.isArchived === true, asSent(action));
          return;
        }
        dispatch(where, asSent(action), answering);
        // A tool call whose result names file edits wrote to this session's
        // tree, so the changeset is re-read then rather than waiting for the
        // turn's end, as the reference recomputes on a completed call's edits.
        // The row's counts move with it: the turn has no checkpoint yet, so
        // the session kind is counted from its baseline to the working tree.
        // https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/agentSideEffects.ts#L1118-L1124
        const result = action.result as Bag | undefined;
        if (action.type === 'chat/toolCallComplete' && Array.isArray(result?.content)
          && (result.content as Bag[]).some((one) => one?.type === 'fileEdit')) {
          const dir = dirOf(uri);
          if (dir !== undefined) {
            void refreshWatched(dir);
            void refreshSessionChangesSummary(uri, true);
          }
        }
        /*
         * What this turn used, kept against it until it ends.
         *
         * Read here rather than where a turn is run because this is the one
         * place every action a backend sends goes through, and before the
         * sender is let go of below, because the record says who sent the work.
         * The three endings are the ones `settleRun` reads: a turn that failed
         * is ended by its `chat/error`, not by a completion after it.
         */
        if (metering !== undefined) {
          if (action.type === 'chat/turnStarted') {
            const asked = ((action.message ?? {}) as Bag).model;
            metering.started(turn,
              typeof action.startedAt === 'string' ? action.startedAt : new Date().toISOString(),
              typeof (asked as Bag | undefined)?.id === 'string' ? ((asked as Bag).id as string) : undefined);
          }
          else if (action.type === 'chat/usage') metering.reported(turn, (action.usage ?? {}) as Bag);
          else if (action.type === 'chat/turnComplete' || action.type === 'chat/turnCancelled'
            || action.type === 'chat/error') metering.ended(turn);
        }
        // A turn that has ended is let go of, once what a usage record will want
        // has been read off it and what a history needs is the store's. A turn
        // that failed is ended by its `chat/error`, as the protocol's reducer
        // ends it.
        if (action.type === 'chat/turnComplete' || action.type === 'chat/turnCancelled'
          || action.type === 'chat/error') {
          // The meter has written the turn's record by now, so the keys it
          // read are let go of beside the sender.
          forgetSender(turn);
          forgetKeys(turn);
          // An edit that never said it ended ends with its turn.
          for (const path of options.changes?.editsEnded?.(idOf(uri), turn) ?? []) ctx.editingMoved(path);
        }
        // A nested session's record follows the title and the last turn.
        if (action.type === 'session/titleChanged' && typeof action.title === 'string') moveNested(idOf(uri), { title: action.title });
        else if (channel === 'chat' && action.type === 'chat/turnComplete') moveNested(idOf(uri), {});
        // A turn's two ends as its road says them: begun, and finished,
        // stopped or failed, a `!` command's turn finished as this host's
        // local command. A per-token delta is not an event, because a plugin
        // that wants the stream is a client.
        if (action.type === 'chat/turnStarted') {
          // The queued message the turn took up, which the queue drain admitted it for.
          const queued = channel === 'chat' ? ctx.takenUp(chatUri, turn) : undefined;
          void fire({
            type: 'turn_start',
            session: uri,
            chat: chatUri,
            turn,
            ...(sender === undefined ? {} : { sender }),
            ...(queued === undefined ? {} : { queuedMessageId: queued }),
          });
        }
        else if (action.type === 'chat/turnComplete' || action.type === 'chat/turnCancelled' || action.type === 'chat/error') {
          raiseTurnEnd({ session: uri, channel: chatUri, turnId: turn, reason: endingOf(chatUri, action), ...(sender === undefined ? {} : { sender }) });
        }
        /*
         * The name the backend keeps the conversation under, kept wherever the
         * backend says it: at the handshake and at every turn's end.
         */
        if (action.type === 'chat/turnComplete' || action.type === 'chat/turnCancelled' || action.type === 'chat/error') {
          keepBackendId();
        }
        /*
         * The title the backend derived, when it moved on the session's default
         * chat: it is the subject a commit would use, so the question the
         * changeset's commit asks has changed with it.
         */
        const owner = sessions.get(uri);
        const moved = owner?.chats.get(chatUri);
        if (moved !== undefined && owner !== undefined && chatUri === owner.defaultChat && (described.get(chatUri) ?? '') !== moved.title()) {
          described.set(chatUri, moved.title());
          operationsMoved(uri);
        }
        /*
         * The chat's read bit, and the session's at a turn's end.
         *
         * Cleared where the protocol's chat reducer clears it, so the bit kept
         * here is the one a client reduces, from the action the client reduces
         * it from: the reference host says nothing more at a turn's start.
         * https://github.com/microsoft/agent-host-protocol/blob/5f16d81bb7045b66d7bc768d244feab75002d943/types/channels-chat/reducer.ts#L358-L372
         *
         * At a turn's end the chat is said unread, whatever its bit, and then a
         * read session is marked unread with this host's own
         * `session/isReadChanged`, as the reference host's markUnread does at
         * every turn's end. A chat a tool opened, or a hidden one, keeps its
         * own bit and leaves the session's as it is, which is the reference's
         * `isChatInSessionReadAggregate`. After the action and the chat's row,
         * so a client applies those first. The bits move while the session
         * holds the chat, whose row they mark.
         * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/chatContributions/markUnread/markUnreadContribution.ts#L27-L49
         * https://github.com/microsoft/vscode/blob/1306698e328e5e531f5e632301d30020aa994eff/src/vs/platform/agentHost/common/state/sessionState.ts#L2063-L2070
         *
         * A `!` command turn's end says nothing of either bit, as the
         * reference's leaves a local command's: the chat stays as its start
         * left it.
         *
         * A chat whose backend runs it on another host has its read bit, and
         * its session's, moved there, and said as the chat's and the session's
         * actions.
         */
        const commandKey = commandTurnKey(chatUri, turn);
        const ownBit = moved !== undefined && moved.flag === undefined;
        if (ownBit && clearsRead(action.type)) {
          kept.setChatFlags(idOf(uri), chatUri, kept.chatFlags(idOf(uri), chatUri) & ~Status.IsRead);
        }
        if (action.type === 'chat/turnComplete' || action.type === 'chat/turnCancelled' || action.type === 'chat/error') {
          const command = ctx.commandTurns.has(commandKey);
          /*
           * A `!` command's turn is the host's, so no transcript holds it: the
           * host keeps it for its chat once it has ended, as the chat's state
           * holds it, which is the turn its clients reduced. The reference
           * records a local turn from its state the same way.
           * https://github.com/microsoft/vscode/blob/1306698e328e5e531f5e632301d30020aa994eff/src/vs/platform/agentHost/node/localCommands/localChatCommand.ts#L229-L247
           */
          if (moved !== undefined && command) {
            ctx.recordLocalTurn(uri, chatUri, (ctx.stateOf(chatUri)?.turns ?? []) as Bag[], turn);
          }
          ctx.commandTurns.delete(commandKey);
          if (moved !== undefined && !command && ownBit) {
            kept.setChatFlags(idOf(uri), chatUri, kept.chatFlags(idOf(uri), chatUri) & ~Status.IsRead);
            dispatch(chatUri, { type: 'chat/isReadChanged', isRead: false });
            const row = chatSummary(uri, chatUri, moved);
            if ((row.origin as Bag | undefined)?.['kind'] !== 'tool' && row.interactivity !== 'hidden') {
              sessionFlag(ctx, uri, Status.IsRead, false, { type: 'session/isReadChanged', isRead: false });
            }
          }
        }
        // A turn starting or finishing moves the catalogue too, and a client
        // watching only the list is the one that most needs telling.
        markSummaryDirty(uri);
        /*
         * And a turn that ended is when the branch is worth asking about
         * again: the agent may have changed it, or somebody may have in a
         * terminal. A turn that failed for good is one of those, and the files
         * it wrote before it died are as much the session's work as a finished
         * turn's. A turn that broke with an error the client may resume is
         * left as it is until it ends again, as VS Code's host leaves one.
         * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/chatContributions/checkpointAndChangeset/checkpointAndChangesetContribution.ts#L30-L54
         *
         * The machine's own commits first, where the session is in one: a
         * machine that commits in a git directory of its own leaves the host's
         * branch where it was until ahpd fetches, so the facts read after this
         * are the facts of a folder whose branch holds the turn's work -
         * decision `a-machine-commits-in-its-own-repository-and-the-host-fetches-it`.
         * A session in no machine has nothing to fetch, and its facts are read
         * without waiting for an answer nobody was asked for.
         */
        const resumable = action.type === 'chat/error' && ((action.part ?? {}) as Bag).resumable === true;
        if ((action.type === 'chat/turnComplete' || action.type === 'chat/turnCancelled' || action.type === 'chat/error') && !resumable) {
          const dir = dirOf(uri);
          if (dir !== undefined) {
            /*
             * The tree first, since what a session changed is a difference
             * between two of them: the counts read next are read against the
             * turn just written down, and the facts after those are read
             * against the same tree, so a row that moved because of the turn
             * says so once. A cancelled turn's
             * edits stay in the session's changes with no checkpoint of their
             * own, as VS Code's host keeps them, so the counts are read at once.
             */
            void (action.type === 'chat/turnCancelled' ? Promise.resolve() : checkpointOf(dir, uri, turn))
              .then(() => refreshSessionChangesSummary(uri))
              .then(() => {
                if (enteredIn.get(uri) === undefined) refreshFacts(dir, uri, 'turn');
                else void bringBackOf(uri).then(() => { refreshFacts(dir, uri, 'turn'); });
              });
          }
        }
        // A turn starting or ending, however it ended, is the whole of what
        // disables and re-enables a changeset's operations, and it moves
        // nothing inside the changeset itself - so it has to be asked here or
        // it is never said.
        if (action.type === 'chat/turnStarted' || action.type === 'chat/turnComplete'
          || action.type === 'chat/turnCancelled' || action.type === 'chat/error') operationsMoved(uri);
        /*
         * And a move the agent asked for is made now, once its turn completed:
         * the one moment the backend can be started again without losing
         * anything. A turn that was cancelled or failed drops the move it
         * asked for, as VS Code's host carries out a workspace change only for
         * a turn that succeeded.
         * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/chatContributions/sessionWorkspaceConversion/sessionWorkspaceConversionContribution.ts#L28-L37
         */
        if ((action.type === 'chat/turnComplete' || action.type === 'chat/turnCancelled' || action.type === 'chat/error')
          && ctx.moving.get(uri)?.chat === chatUri) {
          const move = ctx.moving.get(uri) as Move;
          ctx.moving.delete(uri);
          // Whether its chats may move, which the move asked for kept from them.
          for (const one of sessions.get(uri)?.chats.keys() ?? []) updateChatMovability(one);
          if (action.type === 'chat/turnComplete') {
            /*
             * The chat alone where its agent keeps a folder per chat, as
             * VS Code's host moves the current chat and leaves its session's
             * other chats where they are; the session where it has one folder.
             * https://github.com/microsoft/vscode/blob/171e90619c723a84a3e1c7bcd58d226698f55c72/src/vs/platform/agentHost/node/chatContributions/sessionWorkspaceConversion/sessionWorkspaceConversionService.ts#L457-L461
             */
            const chatOnly = sessions.get(uri)?.agent.multipleDirectories === true;
            void (chatOnly ? ctx.moveChatWorkspace(uri, move) : ctx.moveSession(uri, move)).catch((error: unknown) => {
              log.error(`${uri} could not move to ${move.directory}: ${error instanceof Error ? error.message : String(error)}`);
            });
          }
          else log.warn(`${uri} dropped its move to ${move.directory}: its turn did not complete`);
        }
      },
      /*
       * A file the agent is about to change, on its way to the changeset.
       *
       * The session says which file and when, because it is the thing that
       * can see its own tools; the source reads it, because it is the thing
       * with a filesystem. Neither has to know about the other. What the
       * session already holds of a side is passed on, and what the source
       * answers for is returned, so a `before` is read before the write that
       * would truncate the file out from under it.
       */
      onFileEdit: (turnId, path, phase, text) => {
        const dir = dirOf(uri);
        if (dir === undefined) return;
        // A chat other than the session's default keeps its own edits, which
        // is what its own Session Changes answers with.
        const chat = sessions.get(uri)?.defaultChat === chatUri ? undefined : idOf(chatUri);
        const read = Promise.resolve(options.changes?.observe?.(dir, idOf(uri), turnId, path, phase, text, chat));
        // Marked as it begins; as it ends, once the folder has been read again.
        if (phase === 'before') ctx.editingMoved(path);
        else void read.then(() => refreshWatched(dir)).then(() => { ctx.editingMoved(path); }, () => {});
        return read;
      },
      /*
       * A file a person is being asked about, on its way to the same source.
       *
       * The other direction of the seam above: this is a call the agent has
       * not run, so the source reads the file and keeps the text the tool
       * would leave rather than recording a side of a change already made.
       * The session names the call; the source mints the URI the client reads
       * it from, because the URI is the source's own scheme.
       *
       * Nothing where this session has no folder, which is the folder the
       * previews would be of. A session running in a computer is the same
       * case the changeset is: this source reads the daemon's own disk.
       */
      onEditProposed: (toolCallId, path, apply) => {
        const dir = dirOf(uri);
        if (dir === undefined) return undefined;
        return options.changes?.propose?.(dir, idOf(uri), toolCallId, path, apply);
      },
      onEditSettled: (toolCallId) => {
        options.changes?.settle?.(idOf(uri), toolCallId);
      },
      /*
       * An edit a call made, both sides of which the agent said: held by the
       * same source, which mints the URIs a client reads them from.
       */
      onEditCompleted: (toolCallId, path, before, after) => options.changes?.complete?.(idOf(uri), toolCallId, path, before, after),
      /*
       * Content a tool result or a part of the agent's message carries inline,
       * kept in the session's folder and answered by the reference a part
       * names it by.
       */
      storeToolResultResource: (resource) => ctx.toolResults.store(uri, resource),
      /*
       * A turn the backend has written under an id of its own.
       *
       * What the host keeps against a turn is kept against the id the client
       * chose it by, and a backend whose transcript names turns its own way -
       * Claude writes a turn whose id is not a UUID under a uuid of its own - is
       * read back by that other id after a restart, finding nothing. So the
       * record of the turns the chat began keeps it, the sender is kept under
       * it as well, and a `!` turn after it is anchored to it by that id, with
       * no host learning one backend's transcript format.
       *
       * The sender's in-memory entry first, because a turn still running is
       * only in that map, and the store after it for the turn a backend names
       * once the turn is over. Nothing where the two ids agree, which is every
       * backend that keeps the ids it was given and which the turn's start
       * recorded already, and no sender where nobody sent the turn.
       */
      onTurnRecorded: (turnId, transcriptId) => {
        if (transcriptId === turnId) return;
        // What the record keeps of the turn's message goes to the record
        // under the id it will be read back by.
        ctx.turnRecordedAs(uri, chatUri, turnId, transcriptId, ctx.turnSaidOf(chatUri, turnId));
        const sender = senderOf(turnId) ?? kept.sender(idOf(uri), turnId);
        if (sender !== undefined) kept.setSender(idOf(uri), transcriptId, sender);
      },
      onHandshake: () => {
        keepBackendId();
        reported = true;
        setAgentModels(uri);
      },
      /*
       * The account the running CLI is signed in as, which is the only way this
       * host learns one for a backend that spawns nothing at boot. It is kept
       * and published the same way the probe's is, so a client sees one key
       * rather than two paths that could disagree about who is signed in.
       */
      onAccount: (account) => { publishAccountInfo(agent.provider, account); },
    };
    /*
     * Whether this chat is one the session's own backend does not serve.
     *
     * Read before the backend is created, because a backend may emit inside
     * `create`, and the emit below reads it: a chat of another backend is one
     * chat of the session and nothing else about the session is its.
     *
     * A first start takes its answer from `own` where the caller gave one: a
     * resume whose recorded default chat is one of another backend starts that
     * chat before the session exists, and the chat is not what the session is.
     * Without it, this start is the session's own chat, as every other road
     * here is.
     */
    const existing = sessions.get(uri);
    const foreign = existing !== undefined ? agent !== existing.agent : own !== undefined && agent !== own.agent;
    /** Keep the backend's id when first known, before a lazy backend sends its first prompt. */
    const keepBackendId = (): void => {
      const named = byChat.get(chatUri)?.chat.agentId();
      // A foreign chat keeps its backend on its own row, not the session's provider/folder.
      if (!foreign && named !== undefined && named !== '') {
        if (kept.provider(named) !== agent.provider) kept.setProvider(named, agent.provider);
        keepFolder(named, sessions.get(uri)?.workingDirectory);
      }
      if (named !== undefined && named !== '' && ctx.recordedChat(idOf(uri), chatUri)?.backendId !== named) {
        ctx.keepChat(uri, chatUri, named, false);
      }
    };
    /*
     * A backend answers its session at once, and the rest of this start runs in
     * the same tick it was asked in; or it answers a promise, for a step to
     * make first, and the session is held once that step is made, the start's
     * failure being the failure of whatever asked for it.
     */
    const flush = kept.flush?.bind(kept);
    const reportsPrompt = used === agent && used.promptStart === 'reported' && flush !== undefined
      && kept.nested?.(idOf(uri)) === undefined && kept.external?.(idOf(uri)) !== true
      && resuming?.forkAt === undefined;
    // Only initial host creation establishes original ownership, before any backend handshake can run.
    if (freshConversation === true) {
      /*
       * Its harness and folder first. A changed chat binding is saved before
       * its setter returns, and that save writes the whole record, so a folder
       * kept after it would be missing from the record a host killed in this
       * tick leaves behind, which a restore-on-open then reopens with no
       * folder. The harness goes with it because a row that holds only a
       * folder is an empty row, and an empty row is not kept. A start that
       * fails forgets the whole row, as it does the title kept before it.
       */
      kept.setProvider(idOf(uri), agent.provider);
      keepFolder(idOf(uri), workingDirectory);
      ctx.keepChat(uri, chatUri, chatId ?? idOf(uri), true, undefined, undefined, true, reportsPrompt ? true : undefined);
    }
    if (reportsPrompt && flush !== undefined) {
      flush();
      wired.beforePrompt = (backendId) => {
        if (backendId === '') throw new Error('A provider prompt needs its actual native conversation id');
        // Retry both the mutation and the barrier even when a failed prior flush changed memory.
        ctx.keepChat(uri, chatUri, backendId, false, undefined, undefined, undefined, false);
        flush();
      };
      const recorded = ctx.recordedChat(idOf(uri), chatUri);
      if (recorded?.sessionConversation === true && recorded.neverSpoken === true
        && recorded.backendId === (resuming?.resume ?? chatId ?? idOf(uri))) wired.neverSpoken = true;
    }
    const made = used.create(wired);
    const session = made instanceof Promise ? await made : made;
    /*
     * #38506: `close` is required of a Session, and every close of a chat
     * calls it, but a plugin's agent is plain JavaScript and only the agent is
     * checked at `registerAgent`, never what its `create` answers. A session
     * without it holds nothing it can be asked to end, so it is let go of as
     * closed, and said here once by chat and provider, rather than throwing
     * half way through a removal and in every host stop.
     */
    if (typeof (session as Partial<Session>).close !== 'function') {
      log.error(`${chatUri}: agent ${used.provider} made a session without close(); every Session needs one, so it is let go of as already closed`);
      (session as { close: Session['close'] }).close = () => {};
    }
    titled = session;
    const now = new Date().toISOString();
    const held = existing ?? {
      agent: own?.agent ?? agent,
      chats: new Map<string, Session>(),
      defaultChat: chatUri,
      config: own?.config ?? config,
      backends: new Map<string, { agent: Agent; config: Record<string, unknown> }>(),
      // The session's folders, where the chat this start opens works in a
      // subset of them: `own` is the session, and what the backend is told is
      // the chat's.
      workingDirectory: own?.workingDirectory ?? workingDirectory,
      additional: own?.additional ?? additional,
      // The catalogue's values for a session being resumed or woken; now, for
      // one being started, as VS Code's host dates a session it makes. A
      // second chat in a session that already exists takes the session's own,
      // because `sessions.get` answered above.
      // https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/agentService.ts#L10712-L10713
      createdAt: births.get(uri) ?? now,
      modifiedAt: moves.get(uri) ?? now,
      quietSince: 0,
    };
    // Loaded now, which is activity: a session resumed a moment ago is not one
    // that has been quiet since before it slept.
    held.quietSince = (options.now?.() ?? new Date()).getTime();
    // Said back to the catalogue, so a row listed after this agrees with the
    // session channel about when it began.
    births.set(uri, held.createdAt);
    held.chats.set(chatUri, session);
    sessions.set(uri, held);
    ctx.sessionBorn(uri, session);
    /*
     * Started, or brought back, which is recent in the residency; one more
     * resident may put another past the limit, which is read once the start is
     * done.
     * https://github.com/microsoft/vscode/blob/a4e689ae13ef7a1fe9b515656b51c9be7c274294/src/vs/platform/agentHost/node/agentService.ts#L6489-L6490
     * https://github.com/microsoft/vscode/blob/a4e689ae13ef7a1fe9b515656b51c9be7c274294/src/vs/platform/agentHost/node/agentService.ts#L13950-L13951
     */
    ctx.touch(uri);
    queueMicrotask(() => { ctx.reconcile(); });
    // The sandbox floor published on the session once it is held, and a
    // selection it no longer allows moved, as VS Code's host publishes a
    // session's floor once its runtime resolved it; then the chat's sandbox
    // applied where the session runs, as its runtime applies it at launch.
    queueMicrotask(() => {
      ctx.sandbox.publish(uri);
      void ctx.sandbox.check(uri, chatUri).catch((error: unknown) => {
        log.error(`${chatUri}: the sandbox was not applied: ${error instanceof Error ? error.message : String(error)}`);
      });
    });
    /*
     * A chat on a backend of its own, which the session's own agent does not
     * serve.
     *
     * The session keeps its own agent and config - what it is, what a resume
     * records and what its own chats run on - and a chat opened on another
     * backend keeps that one here, by its own URI. Every road that starts the
     * chat again reads it from here; a chat that is not in this map is served
     * by the session's backend.
     */
    if (foreign) held.backends.set(chatUri, { agent, config });
    /*
     * What this session's backends were told is let go of, because the one
     * starting now has been told nothing: it is a backend that found its own
     * customizations and is running them. This is every road to a running
     * backend, so it is the one place a chat starting again is noticed.
     */
    ctx.forgetTold(uri);
    /*
     * Written down, in the one place every road to a running backend goes
     * through.
     *
     * The store is what knows a session's chats: which session a chat's own
     * URI belongs to, which of them a client gets when it names none, and what
     * a restart starts again. A row that is already there keeps the id it
     * holds, which is the backend's own once the backend has named it; a row
     * that is new starts with the id this start was handed, and the session's
     * own id for the chat that is the session. The store answers both from
     * what it holds, so only an id a caller actually named is passed here.
     */
    ctx.keepChat(
      uri, chatUri, chatId, held.defaultChat === chatUri,
      foreign ? agent.provider : undefined, foreign ? config : undefined,
      conversation,
    );
    // And the folder it works in, which is where a backend is told to look for
    // it after a restart. Only on a change, so a chat started again in the
    // same folder writes nothing.
    keepFolder(idOf(uri), held.workingDirectory);
    /*
     * And the tree it found there, before its first turn can change it.
     *
     * The baseline is what a session's own changes are measured from, so it is
     * written as the session starts and left alone from then on - a session
     * started again in this host keeps the tree it was given. This is the one
     * road to a running backend, so it is the one place every session is given
     * one.
     *
     * Only a session that starts here: one brought back from its backend's
     * record began on a tree this host never saw, and the tree there now is
     * not it, so a baseline written now would count its earlier work as none.
     * It keeps the one this host holds, or has none, and its counts are then
     * unknown. A fork is a new session, and starts from the tree it finds.
     *
     * The session's counts are read behind it, so that a row says what this
     * session did rather than what its folder holds: until a turn has ended
     * the two ends of that are the baseline and itself, which is a difference
     * of nothing and the right answer for a session that has done nothing yet.
     */
    if (held.workingDirectory !== undefined) {
      const broughtBack = resuming?.resume !== undefined && resuming.forkAt === undefined;
      // Held until written, which a turn waits on before its backend is handed it.
      const written = (broughtBack ? Promise.resolve() : checkpointOf(held.workingDirectory, uri, BASELINE_TURN))
        .finally(() => { if (ctx.baselineCheckpoints.get(uri) === written) ctx.baselineCheckpoints.delete(uri); });
      ctx.baselineCheckpoints.set(uri, written);
      void written.then(() => refreshSessionChangesSummary(uri));
      /*
       * And the folder itself, read once the baseline is down, as a turn's end
       * reads it after its checkpoint. A worktree the host made after the
       * daemon started, or any folder no session had worked in, is otherwise
       * read first when a turn ends: a session that only runs commands in a
       * long turn would offer no Uncommitted Changes until then. Nothing is
       * brought back from a machine first: the session has not worked yet.
       */
      const folder = held.workingDirectory;
      void written.then(() => { refreshFacts(folder, uri, 'start'); });
    }
    /*
     * The name it had before, when it is being created again.
     *
     * A chat's title is its own and the catalogue's is derived, so the store
     * is what remembers it across a restart. Applied here, before the chat is
     * announced or handed to a backend, so a client never sees the derived
     * name first and then a correction. The default chat's backend holds the
     * session's title, so it is handed the one the session was given, an
     * empty one being none; a record that keeps no title of the session's
     * kept the session's name as its default chat's, and that is handed.
     */
    const given = held.defaultChat === chatUri ? kept.customTitle?.(idOf(uri)) : undefined;
    const named_ = given === undefined ? titleOf(uri, chatUri) : given === '' ? undefined : given;
    if (named_ !== undefined) session.setTitle?.(named_);
    // The name it is held under, which is the session's own and not its
    // provider's. Recorded so every other answer about it uses that same string.
    names.set(idOf(uri), uri);
    byChat.set(chatUri, {
      uri,
      chat: session,
      say: (action) => {
        booking = true;
        try { wired.emit('chat', action); }
        finally { booking = false; }
      },
    });
    // An eager backend can finish its handshake before create returns its Session.
    keepBackendId();
    /*
     * Whether this chat may move, said where what its state or its session's
     * row holds differs. Both are built from `movable` as they are read, so a
     * chat whose state or row was built before this start is told what it is
     * now, and one built now is told nothing more. This is the one road every
     * start of a backend goes through.
     */
    updateChatMovability(chatUri);
    /*
     * The draft the session's record keeps for this chat, handed to the chat
     * as it opens, as VS Code's host restores a chat's draft when it opens
     * the chat: it was typed into this conversation, before this start or
     * before the last process stopped.
     * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/chatContributions/chatDraft/chatDraftContribution.ts#L54-L67
     */
    const typed = kept.chatDraft?.(idOf(uri), chatUri);
    if (typed !== undefined) session.setDraft(typed);
    /*
     * The session's own backend, which claims the session where it was built
     * from a record rather than started: a chat of another backend is one chat
     * of the session and does not change whose the session is, which is what
     * the catalogue, a resume and a charge read.
     */
    if (!foreign) owners.set(uri, agent);
    /*
     * The models of a backend that reported them before it was held, learned
     * now that the session they are read from is, as VS Code's host seeds a
     * session's offers before its first state is served.
     * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/agentHostStateManager.ts#L2476-L2493
     */
    if (reported) setAgentModels(uri);
    /*
     * The machine this session is now running in, told to the plugin that owns
     * it.
     *
     * Here rather than in each caller, because `spawn` is the one place every
     * road to a running backend goes through: a session created, one resumed
     * from the list after a daemon restart, a restart, a chat started again, a
     * fork and a truncate all call it, and a disposable machine whose last
     * session has left is waiting out its delay. A road that reached a backend
     * without saying so would have its machine removed under it.
     */
    const inside = computerId(config.computer);
    if (inside !== undefined) {
      inMachine(inside, uri, true);
      enteredIn.set(uri, inside);
    }
    /*
     * A nested session's record, which is what lists it after a restart: its
     * transcript is in the machine and no backend here can list it.
     */
    if (used !== agent && inside !== undefined) {
      const id = idOf(uri);
      const was = kept.nested?.(id);
      const now = new Date().toISOString();
      kept.setNested?.(id, {
        provider: agent.provider,
        machine: inside,
        inner: resuming?.resume ?? id,
        title: named_ ?? was?.title ?? session.title(),
        createdAt: was?.createdAt ?? now,
        modifiedAt: now,
        workingDirectories: workingDirectory !== undefined ? [uriOf(workingDirectory)] : was?.workingDirectories ?? [],
      });
    }
    /*
     * The chat's state opens here, once, from what its backend holds now and
     * what this host keeps beside it: every road to a running backend comes
     * through this one, and a chat already open - a backend started again
     * under it - keeps the state it holds. The delta window is emptied first,
     * so a word the backend already holds is not reduced into it again. The
     * session's row is brought into step with what the chat opened with.
     */
    ctx.flushDeltas();
    const open = ctx.stateOf(chatUri);
    if (open === undefined) ctx.openState(chatUri, 'chat', ctx.resolveChatState(uri, chatUri));
    else if (open.activeTurn === undefined && (!Array.isArray(open.turns) || open.turns.length === 0)) {
      /*
       * A chat that opened with no conversation - its record read nothing, as
       * one inside a machine reads before its host there answers - takes the
       * one its backend holds once it starts, as `chat/truncated` and then
       * `chat/turnsLoaded`: the two actions the reference host refreshes a
       * chat's persisted history with.
       * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/agentHostStateManager.ts#L759-L767
       */
      const turns = ctx.resolveChatState(uri, chatUri).turns;
      if (Array.isArray(turns) && turns.length > 0) {
        dispatch(chatUri, { type: 'chat/truncated' });
        dispatch(chatUri, { type: 'chat/turnsLoaded', turns });
      }
    }
    ctx.onChatSummaryChanged(chatUri);
    /*
     * A session whose state this host holds already - read from its record, or
     * kept across a sleep - is told the customizations of the backend that now
     * leads it, where they are not what the state says. The reference host
     * says an agent's list on a held state whenever it differs from the one
     * the state holds, and says a new session's first list to the clients that
     * subscribed while it was read.
     * https://github.com/microsoft/vscode/blob/a4e689ae13ef7a1fe9b515656b51c9be7c274294/src/vs/platform/agentHost/node/agentSideEffects.ts#L609-L647
     * https://github.com/microsoft/vscode/blob/a4e689ae13ef7a1fe9b515656b51c9be7c274294/src/vs/platform/agentHost/node/agentService.ts#L6419-L6422
     */
    const state = ctx.stateOf(uri);
    if (state !== undefined && held.defaultChat === chatUri) {
      const reported = session.customizations();
      const laid = ctx.laidCustomizations(uri, reported) ?? [];
      if (JSON.stringify(laid) !== JSON.stringify(state.customizations ?? [])) {
        dispatch(uri, { type: 'session/customizationsChanged', customizations: reported });
      }
    }
    return session;
  };

  return {
    unstamped, withWorkerUri, stampedCalls, withSender, withSenderSaid, asSentChat,
    sendSubagent, endedWorkers, raiseTurnEnd,
    openSubagent, mintSubagentChatUri, workerOf, workerLead, legacyChatUri, titleOf, persistChatTitle, persistSessionTitle, recordSessionProvider,
    spawn, wirePlan, completePlan,
  };
}
