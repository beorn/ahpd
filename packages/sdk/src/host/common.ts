import { AhpErrorCodes } from '@microsoft/agent-host-protocol';
import { RpcError, METHOD_NOT_FOUND } from '../rpc.js';
import type { Bag } from '../types/common.js';
import type { Owner } from '../types/usage.js';
import type { HostContext } from './context.js';

export { reason } from '../utils/values.js';

/**
 * A path as compared with another: folded where the file system ignores
 * case, and as it stands elsewhere.
 */
export const pathKey = (one: string): string =>
  process.platform === 'win32' || process.platform === 'darwin' ? one.toLowerCase() : one;

/**
 * `work` over `items`, at most `limit` at once, the answers in order.
 *
 * Read-only lookups of several folders run side by side this way, as VS
 * Code's host limits them: a repository lookup is a git process, and one per
 * folder with no limit is a process per folder at once.
 */
export const mapAtMost = async <T, R>(items: readonly T[], limit: number, work: (item: T) => Promise<R>): Promise<R[]> => {
  const answers = new Array<R>(items.length);
  let next = 0;
  const run = async (): Promise<void> => {
    while (next < items.length) {
      const index = next++;
      answers[index] = await work(items[index] as T);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, run));
  return answers;
};

/**
 * A turn's start carrying who sent it, under `ahpd.sender` on the action and
 * on its message: `chat/turnStarted` is one of the few actions that declares a
 * `_meta`, and the message is what a chat's state keeps, so a turn read back
 * says its sender there too. AHP's message origin carries a kind and no
 * person, and a namespaced `_meta` key is the protocol's place for a fact it
 * does not define.
 * https://github.com/microsoft/agent-host-protocol/blob/v1.0.0/types/channels-chat/state.ts#L779-L789
 */
export const withSenderOn = (action: Bag, sender: Owner): Bag => {
  const message = (typeof action.message === 'object' && action.message !== null ? action.message : {}) as Bag;
  // A message settled once is known by its own object, so one that already says its sender is handed back as it is.
  if ([action, message].every((one) => (one._meta as Bag | undefined)?.['ahpd.sender'] === sender)) return action;
  return {
    ...action,
    _meta: { ...(action._meta as Bag | undefined), 'ahpd.sender': sender },
    message: { ...message, _meta: { ...(message._meta as Bag | undefined), 'ahpd.sender': sender } },
  };
};

/**
 * A port this host was not given.
 *
 * Refused as a method the host does not have, in the reference host's words
 * for one: a host without a filesystem has no `resourceRead`, and saying so is
 * what lets a client draw the screen it can.
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/protocolServerHandler.ts#L2763
 */
export const need = <T>(port: T | undefined, method: string): T => {
  if (port === undefined)
    throw new RpcError(METHOD_NOT_FOUND, `Method not found: ${method}`);
  return port;
};

/**
 * A store's operation, or the refusal of a store that has none: NotFound in
 * the reference host's words for a provider without the operation.
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/agentHostResourceProviders.ts#L88-L95
 */
export const served = <T>(operation: T | undefined, name: string, uri: string): T => {
  if (operation === undefined)
    throw new RpcError(AhpErrorCodes.NotFound, `Resource operation '${name}' is not supported for: ${uri}`);
  return operation;
};

/** What a request that would start something is refused with once the host is closing. */
export const CLOSING = 'This host is closing, so nothing new starts on it';

/**
 * The queued principal no longer has standing when its turn would start.
 *
 * The drain answers a refusal in these words, so it can tell this one from
 * every other and end the turn `principal-removed`.
 */
export const REMOVED_TURN = 'principal-removed: Sign in again before starting a turn.';

/**
 * What a session start hears for a provider this host does not hold, in the
 * reference host's words, the provider named or `(none)`.
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/agentService.ts#L6180
 */
export const noProvider = (provider: string | undefined): string => `No agent provider registered for: ${provider ?? '(none)'}`;

/** What a start, a chat or a turn hears for an agent its record turned off. */
export const turnedOff = (provider: string): string => `${provider} is turned off.`;

/** What a start, a chat, a move or a turn hears for an agent its record paused. */
export const pausedAgent = (provider: string): string => `${provider} is paused.`;

/**
 * What a provider is refused for now in the sentence its caller hears: its
 * record is off, or paused.
 *
 * `undefined` when the record lets it be used. The two states keep their own
 * sentence, because they mean different things to the person who set them:
 * one is waiting to be turned on again, and the other is not served at all.
 */
export const agentRefusal = (
  disabled: ReadonlySet<string> | undefined,
  paused: ReadonlySet<string> | undefined,
  provider: string,
): string | undefined => {
  if (disabled?.has(provider) === true) return turnedOff(provider);
  if (paused?.has(provider) === true) return pausedAgent(provider);
  return undefined;
};

/** The actions that end a chat's active turn. */
export const ENDINGS = new Set(['chat/turnComplete', 'chat/turnCancelled', 'chat/error']);

/**
 * The character that turns a message into a command.
 *
 * The protocol standardises the convention rather than the behaviour: a host
 * advertises what it recognises, and `"!"` is what every implementation uses.
 * A lone `!`, or one followed only by spaces, is not a command - it is
 * somebody typing an exclamation mark, and it goes to the agent.
 */
export const BANG = '!';

/**
 * The command a message's text runs, trimmed, or nothing for text that is
 * not a `!` command, as the reference host parses one.
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/agentHostBangCommand.ts#L11-L26
 */
export const bangCommand = (text: string): string | undefined => {
  if (!text.startsWith(BANG)) return undefined;
  const command = text.slice(BANG.length).trim();
  return command === '' ? undefined : command;
};

/**
 * The config properties this host owns, rather than the backend.
 *
 * The protocol's schema is deliberately generic - a backend advertises
 * whatever names it likes - and these eight are the conventional ones the
 * *host* answers, named in the reference client's `sessionConfigKeys.ts` as
 * host-owned and "not passed to agents". So they are merged over what the
 * backend said and stripped back out before it is handed anything.
 *
 * `scope` is a ninth of the same kind, and is offered whenever there is a
 * person rather than only under a `worktrees` port. `connectors` is a tenth:
 * the aliases this session's connectors go by, which this host resolves and
 * never hands to a backend.
 */
export const HOSTS_OWN = [
  'isolation', 'branch', 'worktreeIncludeFiles', 'worktreeSymlinkFolders',
  'worktreeBranchPrefix', 'worktreeFolders', 'worktreeCreateNewBranch', 'worktreeBranchTrack',
  'scope', 'connectors',
];

/**
 * The session config keys Agent Merge keeps, which this host takes itself.
 *
 * `agentMerge.folders` is a window's own choice per working directory,
 * `agentMerge` is the same for the session folder as earlier builds wrote it,
 * and the two `controller` keys are the host's lifecycle state. A backend has
 * never heard of any of them, so none is handed on, and none decides a
 * restart: they are not in `HOSTS_OWN`, whose keys start a session again.
 * https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/AGENTS.md#L685
 */
export const AGENT_MERGE_SESSION_KEYS = [
  'agentMerge', 'agentMerge.folders', 'agentMerge.controller', 'agentMerge.controller.folders',
];

/**
 * The config properties this host takes on a running session and reads
 * itself, each with the property every session's schema declares.
 *
 * Such a key moves on a running session without any backend being asked about
 * it, and every backend is handed it, at its start and as it moves, as the
 * reference host hands its agents every key but its own.
 * `sensitiveEditLocations` is the workspace-relative paths whose writes
 * always ask: VS Code sends it before each turn, and its host declares the
 * property on its sessions and reads it when it judges a write.
 * https://github.com/microsoft/vscode/blob/a4e689ae13ef7a1fe9b515656b51c9be7c274294/src/vs/platform/agentHost/common/agentHostSchema.ts#L347-L366
 * https://github.com/microsoft/vscode/blob/a4e689ae13ef7a1fe9b515656b51c9be7c274294/src/vs/platform/agentHost/node/agentService.ts#L520-L528
 * https://github.com/microsoft/vscode/blob/a4e689ae13ef7a1fe9b515656b51c9be7c274294/src/vs/workbench/contrib/chat/browser/agentSessions/agentHost/agentHostSessionHandler.ts#L2273-L2286
 * https://github.com/microsoft/vscode/blob/a4e689ae13ef7a1fe9b515656b51c9be7c274294/src/vs/platform/agentHost/node/sessionPermissions.ts#L774-L815
 *
 * `permissions` is the session's rules for its tool calls, VS Code's
 * platform property with its lists and their titles, and a description of
 * what this host reads of it: a question about a tool `deny` names is turned
 * away, and one about a tool `allow` names, and `ask` does not, is answered
 * without a person. An "Allow in this Session" answer is kept here.
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/common/agentHostSchema.ts#L277-L310
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/common/agentHostSchema.ts#L378-L406
 */
export const HOSTS_TAKEN: Record<string, Record<string, unknown>> = {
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
    sessionMutable: true,
  },
  sensitiveEditLocations: {
    type: 'array',
    title: 'Sensitive Edit Locations',
    description: 'Workspace-relative customization locations whose edits always require confirmation.',
    items: {
      type: 'object',
      title: 'Sensitive Edit Location',
      properties: {
        path: { type: 'string', title: 'Path' },
        isDirectory: { type: 'boolean', title: 'Directory' },
      },
      required: ['path', 'isDirectory'],
    },
    readOnly: true,
    sessionMutable: true,
  },
};

/** The request-hidden key and prefix a notice turn's message carries, as VS Code hides its own notice turn. */
const REQUEST_HIDDEN_KEY = 'vscode.chat.requestHiddenFromTranscript';
const REQUEST_HIDDEN_PREFIX = '<!-- vscode-request-hidden-from-transcript -->\n';

/**
 * Write one notice turn into a chat: a hidden host turn carrying the notice as
 * its one `systemNotification` part, under `kind` in its `_meta`, kept in the
 * chat's stored history like any other turn. The host's own turn, so no
 * transcript holds it: it is recorded like a local turn.
 */
export const writeNotice = (
  ctx: Pick<HostContext, 'dispatch' | 'sessionOfChat' | 'recordLocalTurn' | 'stateOf'>,
  chat: string,
  content: string,
  kind: string,
  at: Date = new Date(),
  turnId: string = crypto.randomUUID(),
): string => {
  ctx.dispatch(chat, {
    type: 'chat/turnStarted',
    turnId,
    startedAt: at.toISOString(),
    message: {
      text: `${REQUEST_HIDDEN_PREFIX}${content}`,
      origin: { kind: 'systemNotification' },
      _meta: { [REQUEST_HIDDEN_KEY]: true },
    },
  });
  ctx.dispatch(chat, { type: 'chat/responsePart', turnId, part: { kind: 'systemNotification', content, _meta: { kind } } });
  ctx.dispatch(chat, { type: 'chat/turnComplete', turnId, duration: 0 });
  const session = ctx.sessionOfChat(chat);
  if (session !== undefined) ctx.recordLocalTurn(session, chat, (ctx.stateOf(chat)?.turns ?? []) as Bag[], turnId);
  return turnId;
};

/** Whether a turn is one of the host's own notices, as writeNotice writes it. */
export const isNoticeTurn = (turn: Bag | undefined): boolean => {
  const parts = Array.isArray(turn?.responseParts) ? turn.responseParts as Bag[] : [];
  const message = (typeof turn?.message === 'object' && turn.message !== null ? turn.message : {}) as Bag;
  const origin = (typeof message.origin === 'object' && message.origin !== null ? message.origin : {}) as Bag;
  const meta = (typeof message._meta === 'object' && message._meta !== null ? message._meta : {}) as Bag;
  return parts.length === 1 && parts[0]?.kind === 'systemNotification'
    && origin.kind === 'systemNotification' && meta[REQUEST_HIDDEN_KEY] === true;
};

/**
 * Where the notices one host posts into chats wait (#49373). A notice written
 * while a turn runs would take that turn's place and lose its answer, so it is
 * held until the turn ends and written before anything waiting starts.
 */
export interface NoticeHolder {
  /** Write a notice now when the chat runs no turn, else hold it for the turn's end. */
  post(chat: string, content: string, kind: string, at?: Date): void;
  /** Write the notices held for a chat whose turn has ended, in the order they were raised. */
  flush(chat: string): void;
  /** Whether `turnId` is a notice turn being written now, whose completion starts nothing. */
  isNotice(turnId: string): boolean;
}

const noticeHolders = new WeakMap<object, NoticeHolder>();

/**
 * The one notice holder of a host, shared by every area that posts notices, so
 * the rule lives in one place: a notice raised while the chat runs a turn is
 * held, and written when that turn ends, before the next waiting message starts.
 */
export const noticeHolder = (
  ctx: Pick<HostContext, 'dispatch' | 'sessionOfChat' | 'recordLocalTurn' | 'stateOf'>,
): NoticeHolder => {
  const found = noticeHolders.get(ctx);
  if (found !== undefined) return found;
  const held = new Map<string, { content: string; kind: string; at: Date }[]>();
  const writing = new Set<string>();
  const write = (chat: string, content: string, kind: string, at: Date): void => {
    const turnId = crypto.randomUUID();
    writing.add(turnId);
    try { writeNotice(ctx, chat, content, kind, at, turnId); }
    finally { writing.delete(turnId); }
  };
  const flush = (chat: string): void => {
    const pending = held.get(chat);
    if (pending === undefined || pending.length === 0) return;
    held.delete(chat);
    for (const one of pending) write(chat, one.content, one.kind, one.at);
  };
  const holder: NoticeHolder = {
    post: (chat, content, kind, at = new Date()) => {
      if (ctx.stateOf(chat)?.activeTurn === undefined) {
        flush(chat);
        write(chat, content, kind, at);
        return;
      }
      const pending = held.get(chat);
      if (pending === undefined) held.set(chat, [{ content, kind, at }]);
      else pending.push({ content, kind, at });
    },
    flush,
    isNotice: (turnId) => writing.has(turnId),
  };
  noticeHolders.set(ctx, holder);
  return holder;
};
