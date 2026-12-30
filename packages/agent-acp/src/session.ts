/**
 * One ACP session, seen through the AHP `Session` contract.
 *
 * The host owns the channels and the sequence numbers; this owns the state
 * they carry, one spawned ACP server behind a turn, and the translation of
 * that server's notifications into the `chat/*` actions a client already
 * knows. The update-to-action decisions themselves live in `mapping.ts`; this
 * file is the lifecycle around them, and the connection in `connection.ts`.
 *
 * Rules the protocol requires of anything emitting chat actions, kept here the
 * way the other backends keep them:
 *
 * - A turn's start is the host's, said before the turn is sent here; a
 *   response part is opened before a delta streams into it.
 * - The running turn is `active` and is not in `turns`; it moves there when it
 *   completes.
 * - A turn carries both sides: `message.text` is what was said and
 *   `responseParts` is what the agent answered.
 *
 * A member this task cannot honestly support - a rewind, a live config swap, a
 * permission question - is left out or answered with the empty answer the
 * interface documents. Nothing throws over a capability this bridge does not
 * have yet.
 */

import { isAbsolute, join, resolve, sep } from 'node:path';
import { createHash } from 'node:crypto';
import { childEnvironment, ensureWorkspacelessScratchDir, highteaTools, idOf, isUUID, machineAsked, managedTurnOf, statusOf, uriOf } from '@ahpd/sdk';
import type { Bag, Chosen, Session, Start } from '@ahpd/sdk';
import { NO_ANTIGRAVITY } from './antigravity.js';
import {
  accountKeyOf,
  moveWatchedPlanSession,
  noteLoginMeasured,
  noteUsage,
  planAccountOf,
  planSnapshotsOf,
  readPlan,
  setWatchedPlanSession,
  type WatchedPlanSession,
} from './facts.js';
import { presets as shipped } from './presets.js';
import { rowProgramOf, verifyEnvOf } from './verification.js';
import { invalidateListing } from './catalog.js';
import { childProcessOf } from './connection.js';
import { bag, UNTITLED } from './session/common.js';
import { createClientCalls } from './session/clientcalls.js';
import { createConfig } from './session/config.js';
import type { Choice } from './session/config.js';
import type { SessionContext } from './session/context.js';
import { createHandlers } from './session/handlers.js';
import { createLogins } from './session/logins.js';
import { createOpening, publishServers, serverNames, signInNeeded } from './session/opening.js';
import { createTurn } from './session/turn.js';
import type { AcpOptions, AcpTurn, ConfirmationOption, PermissionAnswer, WatchedSession, WatchedTurn } from './types.js';

/**
 * How long a server is given to answer `session/close` before the connection
 * goes anyway, unless the record's `closeGraceMs` says otherwise.
 *
 * The answer is what says the server let go of the session, so a close that did
 * not wait would kill a process half way through releasing it.
 */
const CLOSE_GRACE_MS = 1000;

/**
 * How long a stopped turn is given to be ended by the server's own answer
 * before this bridge ends it here (#38889).
 *
 * A stop reaches an ACP server as a notification and the server's answer to the
 * prompt is what ends the turn. One that goes on holding the prompt - alive,
 * never answering - would otherwise leave the turn open for ever, with the next
 * send queued behind it. There is no setting for this: the value at which a
 * stop stops being a stop is not a record's business, and an off switch would
 * be the bug itself.
 */
export const STOP_END_BOUND_MS = 30_000;

/**
 * One conversation over one ACP server.
 *
 * `options` is the backend's identity and wiring; `start` is what this
 * particular session was told. The session is answered once its server has
 * opened, so what the server offers is in the first state a client is served.
 *
 * `heardModes` is how this session tells its agent the modes its server named,
 * which the agent's schema lists until a later session hears others, and
 * `levels` is the agent's record of the thinking levels each model offers,
 * which this session adds to and lists its models with.
 */
export function acpSession(
  options: AcpOptions,
  start: Start,
  heardModes?: (modes: { id: string; name: string }[]) => void,
  levels: Map<string, Choice[]> = new Map(),
  liveLevels: Set<string> = new Set(),
): Promise<Session> {
  const shared = options;
  const live = shared.presetOf;
  const identityEnv = shared.sessionIdEnv;
  const spawnGuard = shared.spawnGuard;
  const scope = shared.hostScope === undefined ? undefined : { ...shared.hostScope };
  const project = (current: AcpOptions): AcpOptions => {
    if (current.sessionIdEnv !== identityEnv || current.spawnGuard !== spawnGuard) {
      throw new Error('ACP identity capabilities changed during this Start; retain its identity and create a new configured Start');
    }
    const env = { ...current.env };
    if (identityEnv === undefined) return { ...current, env };
    if (['HAB_ACP_PID_PREFIX', 'HAB_ACP_SESSION_URI', 'HAB_ACP_CHAT_URI', 'HAB_ACP_SPAWN_GUARD'].includes(identityEnv)) {
      throw new Error('ACP sessionIdEnv names a reserved custody environment variable');
    }
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(identityEnv) || scope === undefined || !isAbsolute(scope.configDir) || scope.hostId.trim() === '') {
      throw new Error('ACP forced identity requires an environment name and the absolute configDir/persistent hostId scope');
    }
    if (process.platform !== 'linux' || machineAsked(start) !== undefined) {
      throw new Error('ACP conversation custody is qualified only for a local Linux process; no server was opened');
    }
    if (start.sessionConversation === undefined) throw new Error('ACP retained identity needs positive original/peer provenance; legacy identity is unknown');
    const original = idOf(start.uri);
    const native = start.sessionConversation ? original : start.chatId;
    if (native === undefined || !isUUID(native) || (!start.sessionConversation && native === original)) {
      throw new Error('ACP retained identity requires the original UUID or a distinct peer UUID; no replacement was invented');
    }
    if (start.resume !== undefined && start.resume !== native) {
      throw new Error('ACP saved backend identity conflicts with the requested conversation; retained identity was not replaced');
    }
    const key = createHash('sha256').update(JSON.stringify([scope.hostId, start.uri, start.chatUri])).digest('hex');
    const protectedEnv: Record<string, string> = {
      [identityEnv]: native,
      HAB_ACP_PID_PREFIX: join(scope.configDir, 'acp-custody', key),
      HAB_ACP_SESSION_URI: start.uri,
      HAB_ACP_CHAT_URI: start.chatUri,
    };
    for (const [name, value] of Object.entries(protectedEnv)) {
      if (env[name] !== undefined && env[name] !== value) throw new Error(`ACP identity environment ${name} conflicts with this conversation`);
      env[name] = value;
    }
    return { ...current, env, hostScope: scope };
  };
  options = project(shared);
  if (live !== undefined) options.presetOf = () => project(live());
  const provider = options.provider ?? 'acp';
  const emit = start.emit;
  /*
   * The directory the server works in.
   *
   * The client's choice wins, then the package's: a session resumed or
   * continued in another directory is where the client said it is, and a
   * server that was pointed somewhere says so on `session/new`. A session
   * given neither works in a scratch folder of its own, as VS Code's agents
   * run a session with no workspace.
   * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/claude/claudeAgent.ts#L1564-L1570
   */
  const cwd = start.workingDirectory ?? options.cwd ?? ensureWorkspacelessScratchDir(start.uri);

  /**
   * Whether a path is one this session was given to work in.
   *
   * Both sides are resolved first, so a path that climbs out of a directory
   * with `..` is judged by where it lands rather than by how it was written.
   */
  const directories = [cwd, ...(start.additional ?? [])].map((one) => resolve(one));
  const inside = (path: string): boolean => {
    const full = resolve(path);
    // The system's separator: `resolve` answers `C:\work` on Windows, never `C:/work`.
    return directories.some((dir) => full === dir || full.startsWith(dir.endsWith(sep) ? dir : `${dir}${sep}`));
  };

  let modified = new Date().toISOString();
  /** What somebody is part-way through typing. */
  let draft: Bag | undefined;

  /*
   * The chat's `modifiedAt`, held as the protocol's reducer moves it, so a
   * client that subscribes reads what one that followed the actions holds.
   * https://github.com/microsoft/agent-host-protocol/blob/v1.0.0/types/channels-chat/reducer.ts#L172-L211
   */
  const setModifiedAt = (at: string): void => {
    modified = at;
    if (ctx.record !== undefined) ctx.record.modifiedAt = at;
  };

  /*
   * The shared state, and then each area's own members assigned onto it.
   *
   * Cast through `unknown` because the literal is built in two steps and the
   * cast is checked before the second one runs: every area's members arrive
   * from the `Object.assign` below, none of them before.
   */
  const ctx = {
    options,
    start,
    neverSpoken: start.neverSpoken === true && start.beforePrompt !== undefined,
    heardModes,
    levels,
    liveLevels,
    provider,
    emit,
    cwd,
    inside,
    setModifiedAt,
    /*
     * A permission the server is blocked on is the session waiting for
     * somebody, which is what a client draws the input request from, and a
     * question it asked is the same wait by another name.
     */
    status: (): number => statusOf({
      waiting: ctx.permissions.size > 0 || ctx.elicitations.size > 0 || ctx.holdWaiters.size > 0,
      active: ctx.active !== undefined,
      failed: ctx.error !== undefined,
    }),
    offering: [...(start.tools ?? [])],
    values: { ...start.settings },
    turns: [...(start.seed ?? [])],
    seeds: [...(start.seedCustomizations ?? [])],
    commands: [],
    servers: [],
    published: (): Bag[] => [...ctx.seeds, ...ctx.servers, ...ctx.commands],
    proxies: new Map(),
    serverTokens: new Map(),
    managedServerTokens: new Map(),
    holdWaiters: new Map(),
    resources: new Map(),
    modes: undefined,
    active: undefined,
    promptBegun: false,
    pendingTurns: [],
    replaced: new Set<string>(),
    mapping: undefined,
    agentTurnId: undefined,
    outsideTurn: 0,
    outsideTurnShown: 0,
    outsideTurnWarnedAt: undefined,
    heldAgentTurns: [],
    endedAgentTurns: new Set(),
    keeping: Promise.resolve(),
    waiting: 0,
    keptCount: 0,
    cumulative: undefined,
    context: undefined,
    reportedModel: undefined,
    live: undefined,
    successfulOpening: undefined,
    acpSessionId: undefined,
    openedMeta: undefined,
    hostTools: undefined,
    droppedUpdates: 0,
    closes: false,
    loads: false,
    resumes: false,
    forks: false,
    steers: undefined,
    promptCapabilities: undefined,
    antigravity: { ...NO_ANTIGRAVITY },
    heldExecutorChunks: [],
    replay: [],
    loading: false,
    switchingLogin: false,
    opening: undefined,
    failedOpen: undefined,
    startedWith: '',
    cancelRequested: false,
    stopBound: undefined,
    disposed: false,
    error: undefined,
    title: UNTITLED,
    renamed: false,
    provisional: false,
    record: undefined,
    watchedTurn: undefined,
    permissions: new Map(),
    terminals: new Map(),
    elicitations: new Map(),
  } as unknown as SessionContext;

  const { values, turns, replay, permissions, terminals } = ctx;

  Object.assign(ctx, createConfig(ctx));
  Object.assign(ctx, createHandlers(ctx));
  Object.assign(ctx, createLogins(ctx));
  Object.assign(ctx, createOpening(ctx, shared));
  Object.assign(ctx, createTurn(ctx));
  Object.assign(ctx, createClientCalls(ctx));

  /** Current options from a live record, or the ones this session opened with. */
  const liveOptions = (): AcpOptions => {
    try { return ctx.options.presetOf?.() ?? ctx.options; }
    catch { return ctx.options; }
  };

  /**
   * Account key for this session's shared plan: its active login, or its
   * resolved program on the host. A non-login session inside a container has
   * no host program key so it never polls the host's own sign-in.
   */
  const currentPlanKey = (): string | undefined => {
    if (ctx.login === undefined && machineAsked(start) !== undefined) return undefined;
    return accountKeyOf(liveOptions(), ctx.login);
  };

  /** The last plan/account `_meta` text sent by this session, so unchanged plans say nothing. */
  let usageSaid: string | undefined;
  /** Whether `create()` has finished its initial open and returned the session to callers. */
  let ready = false;
  /** The account key this session last registered as watched under. */
  let heldPlanKey: string | undefined;

  const activeModel = (): string | undefined =>
    (typeof values.model === 'string' && values.model !== '' ? values.model : ctx.reportedModel);

  const usageMeta = (): Bag => {
    const key = currentPlanKey();
    const plans = planSnapshotsOf(key);
    const account = planAccountOf(key);
    const model = activeModel();
    return {
      ...(model === undefined ? {} : { 'ahpd.model': model }),
      ...(ctx.context === undefined ? {} : { 'ahpd.context': ctx.context }),
      ...(plans === undefined ? {} : { quotaSnapshots: plans }),
      ...(account === undefined ? {} : { 'ahpd.account': account }),
    };
  };

  const sayMeta = (): void => {
    if (ctx.disposed) return;
    const text = JSON.stringify(usageMeta());
    if (!ready) {
      usageSaid = text;
      return;
    }
    if (text === (usageSaid ?? '{}')) return;
    usageSaid = text;
    const meta = bag(session.sessionState())._meta;
    emit('session', { type: 'session/metaChanged', ...(meta === undefined ? {} : { _meta: meta }) });
  };

  const planWatcher: WatchedPlanSession = {
    sayMeta,
    isDisposed: () => ctx.disposed,
    readMinutes: () => {
      const value = liveOptions().usageReadMinutes;
      return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : 0;
    },
    readSpec: () => {
      const now = liveOptions();
      const login = ctx.login;
      if (login !== undefined) {
        const preset = login.preset === undefined ? undefined : shipped[login.preset];
        const shape = now.usage ?? preset?.usage;
        if (shape === undefined) return undefined;
        const program = rowProgramOf(now) ?? (preset === undefined ? undefined : rowProgramOf({ command: preset.command, ...(now.env === undefined ? {} : { env: now.env }) }));
        if (program === undefined) return undefined;
        const baseEnv = now.childEnv?.() ?? childEnvironment(process.env).env;
        const env: Record<string, string> = { ...baseEnv, ...(preset?.env ?? {}), ...(now.env ?? {}), ...login.env };
        return {
          program,
          shape,
          env,
          ...(now.readUsage === undefined ? {} : { readUsage: now.readUsage }),
          onSnapshots: (snapshots) => {
            if (now.agentLogins !== undefined) now.agentLogins.open.measured(login.id, login.fingerprint, snapshots);
            else noteLoginMeasured(login.id, login.fingerprint, snapshots);
          },
        };
      }
      if (machineAsked(start) !== undefined) return undefined;
      if (now.usage === undefined) return undefined;
      const program = rowProgramOf(now);
      if (program === undefined) return undefined;
      return {
        program,
        shape: now.usage,
        env: verifyEnvOf(now),
        ...(now.readUsage === undefined ? {} : { readUsage: now.readUsage }),
        onSnapshots: (snapshots) => { noteUsage(program, snapshots, Date.now()); },
      };
    },
  };

  ctx.noteContext = (context) => {
    ctx.context = context;
    sayMeta();
  };
  ctx.activeModel = activeModel;
  ctx.planSnapshots = () => planSnapshotsOf(currentPlanKey());
  ctx.planAccount = () => planAccountOf(currentPlanKey());
  ctx.sayMeta = sayMeta;
  ctx.syncPlanKey = () => {
    const next = currentPlanKey();
    const prev = heldPlanKey;
    heldPlanKey = next;
    moveWatchedPlanSession(prev, next, planWatcher);
  };
  ctx.readAccountPlan = () => readPlan(currentPlanKey(), planWatcher);

  /** The model a client picked, taken by the next send: the server keeps a model it took. */
  let chosen: Chosen | undefined;

  const session: Session = {
    uri: start.uri,
    chatUri: start.chatUri,

    models: ctx.models,
    agentId: () => ctx.acpSessionId,
    /*
     * Read from the handshake rather than from whether the id is set: this
     * bridge can name the conversation it is running, and a server that
     * advertised neither a load nor a resume is one that would start a new
     * conversation rather than reopen that. Either one counts, because both
     * hand the conversation back - a resume is simply the one that hands it
     * back without replaying it, which is what `open` chooses it for. False
     * until the server has spoken, which is also the honest answer - before
     * that, nothing here has a conversation to be moved.
     */
    resumable: () => ctx.loads || ctx.resumes,
    // A terminal the server opened whose process still runs is work the host cannot see.
    busy: () => [...terminals.values()].some((one) => one.exited !== true),
    customizations: () => ctx.published(),
    allTurns: () => turns,
    /*
     * What a fork copies through, which is the turn's own end.
     *
     * `session/fork` copies the whole conversation the server holds and takes
     * no cut, so there is no entry inside it for this bridge to name. The name
     * it answers with is the id the host gave the turn, which is what the fork
     * `open` is handed back and what it checks the conversation against.
     *
     * Only the last completed turn answers. A fork of an earlier one would
     * have to leave the turns after it behind, and this server cannot be asked
     * for that - so no control is offered for one, rather than one that fails
     * when somebody uses it.
     */
    forkPoint: (turnId) => {
      if (!ctx.forks) return undefined;
      const last = turns.at(-1);
      return last !== undefined && String(last.id ?? '') === turnId ? turnId : undefined;
    },
    status: () => ctx.status(),
    /*
     * Nothing: a chat's activity is a wait before its turn can run, as VS Code's
     * host says one, and a turn here runs once the host hands it over, its
     * thinking, its tools and its questions shown in its own parts.
     * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/copilot/copilotAgentSession.ts#L11709-L11724
     */
    activity: () => undefined,
    title: () => ctx.title,
    /*
     * A person's rename, which the host announces and this only keeps. The
     * flag is the whole of what a title needs here: the protocol has no rename
     * of its own, so there is nothing to say to the server.
     */
    setTitle: (said) => {
      if (said === '') return;
      ctx.title = said;
      ctx.renamed = true;
      ctx.provisional = false;
      if (ctx.record !== undefined) ctx.record.title = said;
    },
    /*
     * A title a local command suggests, taken while the session has none of its
     * own or holds an earlier one of these, and said, as VS Code's host seeds
     * one; the first real message's title replaces it.
     */
    seedTitle: (said) => {
      if (said === '' || ctx.renamed || (ctx.title !== UNTITLED && !ctx.provisional) || said === ctx.title) return;
      ctx.title = said;
      ctx.provisional = true;
      if (ctx.record !== undefined) ctx.record.title = said;
      emit('session', { type: 'session/titleChanged', title: said });
    },
    modifiedAt: () => modified,
    workingDirectories: () => [uriOf(cwd)],

    sessionState: () => {
      /*
       * What this session waits on: the permissions and questions the server
       * is blocked on and the calls it has out with its clients, which is what
       * a client connecting now draws each request from. The entries were
       * raised as actions while nobody was watching, and a session whose state
       * did not carry them would be one whose request only a client that was
       * there already could answer, as the pi and cofold sessions list theirs.
       *
       * Set only while there are any, so a key that is always present and
       * sometimes empty is not a thing a client has to guess about.
       */
      const needed = [...ctx.permissions.values(), ...ctx.elicitations.values()]
        .flatMap((one) => (one.entry === undefined ? [] : [one.entry]))
        .concat(ctx.calls.entries());
      /*
       * What the conversation was given: the `_meta` of the ACP answer that
       * opened it, then what this bridge knows itself. A key of its own wins
       * over the same key from the server, because the server cannot know
       * what the host offered or which updates the bridge dropped.
       */
      const meta: Record<string, unknown> = {
        ...ctx.openedMeta,
        ...(ctx.hostTools === undefined ? {} : { 'ahpd.hostTools': { ...ctx.hostTools }, 'ahpd/hostTools': { ...ctx.hostTools } }),
        ...(ctx.droppedUpdates > 0 ? { 'ahpd.droppedUpdates': ctx.droppedUpdates } : {}),
        'ahpd/unshownUpdateCount': ctx.outsideTurn,
        ...usageMeta(),
      };
      return {
        // No `resource`: it is declared on `SessionSummary` and not on
        // `SessionState`, and a client subscribed to this channel named it.
        provider,
        title: ctx.title,
        status: ctx.status(),
        lifecycle: 'ready',
        defaultChat: start.chatUri,
        chats: [{ resource: start.chatUri, title: ctx.title }],
        workingDirectories: [uriOf(cwd)],
        customizations: ctx.published(),
        ...(needed.length > 0 ? { inputNeeded: needed } : {}),
        // The schema *and* what is in force: a client reads
        // `config.schema.properties` for the controls and `config.values` for
        // where each one sits. The schema carries the server's modes once they
        // are known, so `permissionMode` has an enum exactly when it can have one.
        config: { schema: ctx.schemaOf(), values: { ...values } },
        _meta: meta,
      };
    },

    chatState: () => ({
      resource: start.chatUri,
      title: ctx.title,
      status: ctx.status(),
      modifiedAt: modified,
      turns,
      ...(ctx.successfulOpening !== undefined && !ctx.disposed
        && ctx.successfulOpening.connection === ctx.live && ctx.successfulOpening.opening === ctx.opening
        && ctx.acpSessionId !== undefined && ctx.acpSessionId.trim() !== ''
        ? { _meta: { 'ahpd/backendSessionId': ctx.acpSessionId } } : {}),
      // #38705: a turn is the chat's running one once its prompt began, not when the host said it.
      ...(ctx.active !== undefined && ctx.promptBegun ? { activeTurn: ctx.active } : {}),
      ...(draft !== undefined ? { draft } : {}),
    }),

    // Its send resolves once the server holds the session, and rejects when it could not start one.
    sendBringsUp: true,

    // The model is the one picked for this send.
    sendMessage: (turnId, text, from, attachments, turnOptions) => {
      const model = chosen;
      chosen = undefined;
      return ctx.sendMessage(turnId, text, model, from, attachments, turnOptions);
    },
    resumeTurn: ctx.resumeTurn,

    changeModel: (model) => { chosen = model; },
    // An ACP server is asked as the agent it is, so an agent picked is kept by
    // nothing.
    changeAgent: () => {},

    sendSteeringMessage: ctx.sendSteeringMessage,

    /**
     * Stop the running turn, and drop the turns handed behind it, as the
     * reference stop aborts the agent's work in flight and drops what waits
     * behind it.
     * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/agentSideEffects.ts#L1946-L1954
     *
     * The ACP cancel notification is what a server stops on, and the `cancelled`
     * stop reason it answers the prompt with is what reports the turn's end,
     * once. A turn still preparing ends before its prompt is sent.
     *
     * A server that never answers the prompt it stopped ends nothing, so the
     * stop arms a bound of its own: past it the turn is ended here `cancelled`,
     * with a line saying the server never answered, and the server is let go
     * (#38889): one that ignored the stop still runs the prompt, and what it
     * says next would be read as the next turn's.
     *
     * The permissions and the questions are answered before it goes, because a
     * server told to stop while it is blocked on one of this client's is a
     * server that never gets past it. A question is answered `cancel` rather
     * than declined: nobody said no, the asking simply stopped.
     *
     * And so are the calls out with clients, for the same reason: a client is
     * asked for one, the agent is blocked on the request it made for that call,
     * and neither is any longer anything this turn will finish.
     *
     * A pass-through request held on a server's sign-in is that same wait. No
     * one will sign in for a turn that has stopped, so the hold ends and the
     * request is answered the 401 it was refused with.
     */
    abort: () => {
      // A queued message is answered, not cleared in silence: the turn was
      // said, and the person who sent it is told it never ran (#41279).
      ctx.unsentPending('Not sent: the turn was cancelled.');
      if (ctx.active === undefined || ctx.cancelRequested) return;
      const turnId = String(ctx.active.id);
      ctx.cancelRequested = true;
      ctx.settlePermissions();
      ctx.settleElicitations();
      ctx.settleHolds();
      ctx.calls.release('The turn was stopped');
      const connection = ctx.live;
      if (connection !== undefined && ctx.acpSessionId !== undefined) {
        // Fire and forget: the prompt's own resolution is what ends the turn,
        // and the bound below is what ends it when that resolution never comes.
        void connection.cancel(ctx.acpSessionId).catch(() => {});
      }
      const timer = setTimeout(() => {
        // A later stop, or a turn that ended and a new one that stopped, keeps
        // its own clock: only the record this timer was armed under is cleared.
        if (ctx.stopBound?.timer !== timer) return;
        ctx.stopBound = undefined;
        if (!ctx.cancelRequested || ctx.active === undefined || String(ctx.active.id) !== turnId) return;
        const held = ctx.live;
        const pid = held === undefined ? undefined : childProcessOf(held)?.pid;
        ctx.options.log?.(
          `${ctx.provider}: session ${String(ctx.acpSessionId)} turn ${turnId} was still open ${STOP_END_BOUND_MS} ms after the ` +
            `stop - server pid ${String(pid)} never answered its prompt; the turn is ended here and that server is ended`,
          'warn',
        );
        /*
         * A server that ignored the stop this long is not one the next turn
         * may share the session with: its prompt still runs, and everything it
         * says from here would be read as the next turn's. It is let go as a
         * send that failed lets it go, and the next turn opens its own.
         *
         * The bridge's record of that server goes before the turn ends: a
         * message that waited behind the stop starts on the end, and it must
         * open a server of its own rather than take the one being ended.
         */
        ctx.opening = undefined;
        ctx.live = undefined;
        ctx.endTurn(turnId, 'cancelled');
        if (held !== undefined) void held.close();
      }, STOP_END_BOUND_MS);
      timer.unref();
      ctx.stopBound = { turnId, timer };
    },

    /*
     * The tools this session may offer, which the host replaces whole whenever
     * a client announces what it runs or stops being active.
     *
     * Kept because what a client provides is what a call the agent reports is
     * recognised by: the offering is the lookup a reported call's owner comes
     * from, and it has to be current before the next turn.
     */
    setTools: ctx.setTools,

    /*
     * The three the holder answers, spread on unchanged.
     *
     * Which client owns a call, which client may settle it, and what happens to
     * the calls of a client that goes: all of it is the holder's, and none of it
     * is about this bridge. These are what the host's own dispatch reads - a
     * client answering with `chat/toolCallComplete` is talking to the holder
     * through them - and the answer reaches the agent as the tool result of the
     * `tools/call` it is blocked on.
     */
    ...ctx.calls.methods,

    // The draft the host said, held for the chat's state.
    setDraft: (next) => { draft = next; },

    confirm: ctx.confirm,

    /*
     * The server's own question, answered from a client of the chat.
     *
     * `session/request_permission` is the confirmation above and is answered
     * through the call's own controls; `elicitation/create` is a form, which is
     * a question, so it is answered by the request id it was raised under.
     * False for an id nothing here is waiting on, which is what a host reads as
     * an answer to a question this session never asked.
     */
    answer: ctx.answerElicitation,

    setConfig: ctx.setConfig,

    // Nothing here has a runtime switch and there are no MCP servers, so all
    // three refuse. False is a real answer: a control that reported success
    // and changed nothing would be worse than one that says no.
    setCustomizationEnabled: async () => false,
    /*
     * A client's token for one configured server, which that server's
     * pass-through sends upstream from its next request on. Only a server this
     * session reaches through one can take it: a token handed to a server
     * that was given its headers at open would never reach it.
     */
    authenticated: async (resource, token, server) => {
      const named = ctx.servers.find((one) => one.id === server)?.name;
      /*
       * A false here is the client's answer, and a client that is told nothing about why learns nothing it can
       * fix (#38864, @cto 2026-11-28): the two reasons a token cannot be taken are different faults, and each
       * names the server it was aimed at.
       */
      if (typeof named !== 'string') {
        ctx.options.log?.(`authenticate for MCP server ${server}: this session holds no server of that id, so no pass-through can take a token for it`, 'warn');
        return false;
      }
      if (!ctx.proxies.has(named)) {
        ctx.options.log?.(`authenticate for ${named}: this session reaches it without a pass-through, so a token handed over would never be sent`, 'warn');
        return false;
      }
      const configured = start.mcpServers?.[named];
      if (highteaTools(configured)) {
        const managed = managedTurnOf(token, start.chatUri);
        if (resource !== configured.url || managed === undefined || ctx.turns.some((turn) => turn.id === managed.turnId)) {
          ctx.options.log?.(`authenticate for ${named}: no credential for a current or upcoming delivery in this chat`, 'warn');
          return false;
        }
        const pending = ctx.managedServerTokens.get(named) ?? new Map();
        const held = pending.get(managed.turnId);
        if (held !== undefined && held.deliveryId !== managed.deliveryId) {
          ctx.options.log?.(`authenticate for ${named}: the turn already has a different delivery`, 'warn');
          return false;
        }
        for (const [id, previous] of pending) if (previous.expiresAt <= Date.now()) pending.delete(id);
        pending.set(managed.turnId, { token, deliveryId: managed.deliveryId, expiresAt: managed.expiresAt });
        ctx.managedServerTokens.set(named, pending);
        // Keep the declared address in the customization across turns. The
        // gateway uses it to find this same target for the next delivery.
        return true;
      }
      ctx.serverTokens.set(named, token);
      publishServers(ctx, serverNames(ctx), (one, was) => one === named && was.kind === 'authRequired' ? { kind: 'ready' } : was);
      // A call held on this server's sign-in goes again with the token it just got.
      for (const wake of [...(ctx.holdWaiters.get(named) ?? [])]) wake(token);
      return true;
    },
    /*
     * A client's token for one server ran out: it is not sent again, and the
     * server says it needs signing in, reason `expired`.
     */
    expired: async (_resource, server) => {
      const named = ctx.servers.find((one) => one.id === server)?.name;
      const configured = typeof named === 'string' ? start.mcpServers?.[named] : undefined;
      if (typeof named !== 'string' || configured?.type !== 'http') return false;
      if (highteaTools(configured)) {
        // The turn clears its own bearer. A revoke for a previous turn can
        // arrive after the next bearer was staged on the same MCP target.
        const id = ctx.active?.id;
        const pending = ctx.managedServerTokens.get(named);
        const held = typeof id === 'string' ? pending?.get(id) : undefined;
        if (held === undefined) return true;
        if (held.expiresAt > Date.now()) {
          ctx.options.log?.(`The running turn's bearer for ${named} stays until the turn ends or the bearer expires`, 'warn');
          return true;
        }
        pending?.delete(String(id));
      }
      else if (!ctx.serverTokens.delete(named)) return false;
      await signInNeeded(ctx, named, configured.url, 'expired');
      return true;
    },
    startMcpServer: async () => false,
    stopMcpServer: async () => false,

    settings: () => ({ ...values }),

    watched: (on) => {
      if (ctx.disposed) return;
      const key = currentPlanKey();
      heldPlanKey = key;
      setWatchedPlanSession(key, planWatcher, on);
    },

    close: async (): Promise<void> => {
      // The server's own turn ends with the session, said while it still can be.
      if (ctx.agentTurnId !== undefined) ctx.agentTurn({ turnId: ctx.agentTurnId, phase: 'end', reason: 'abandoned' });
      // A turn still held never opens now: what it said is counted with the rest.
      for (const held of ctx.heldAgentTurns.splice(0)) ctx.outsideTurn += held.updates.length;
      ctx.managedServerTokens.clear();
      // What was not shown, said once for the whole session.
      if (ctx.outsideTurn > 0) {
        ctx.options.log?.(`${ctx.provider}: ${String(ctx.outsideTurn)} updates outside every turn were not shown in this session`, 'warn');
      }
      ctx.disposed = true;
      setWatchedPlanSession(heldPlanKey, planWatcher, false);
      heldPlanKey = undefined;
      /*
       * Everything anybody is still waiting on is let go first.
       *
       * A permission is a subprocess blocked on a promise, and a shell the
       * server asked for is a process this host opened: closing the connection
       * without answering either leaves the first hanging and the second
       * running under nobody. A question the server asked is the same promise
       * by another name, and is answered `cancel` for the same reason a stopped
       * turn's is.
       *
       * A client's call is the third of those. The agent is blocked on the
       * request it made for one, the client is holding an entry that is about to
       * be on no channel at all, and neither ends by being left alone. A
       * pass-through request held on a sign-in is the same wait, ended the same
       * way.
       */
      for (const held of permissions.values()) held.settle('cancelled');
      permissions.clear();
      ctx.settleElicitations();
      ctx.settleHolds();
      ctx.calls.release('The session was closed');
      for (const held of terminals.values()) held.handle.release();
      terminals.clear();
      const connection = ctx.live;
      ctx.live = undefined;
      /*
       * The server is told first, where it advertised it can be told.
       *
       * A server that frees its own resources on `session/close` never gets to
       * do so if the pipe is closed under it mid-release, so the request goes
       * first and is given a bounded moment to be answered. Bounded rather than
       * awaited outright: a server that advertises the capability and never
       * answers it must not hold a close open.
       */
      const saying = connection !== undefined && ctx.closes && ctx.acpSessionId !== undefined
        ? Promise.race([
            connection.closeSession(ctx.acpSessionId).catch(() => {}),
            new Promise((resolve) => { setTimeout(resolve, ctx.options.closeGraceMs ?? CLOSE_GRACE_MS).unref(); }),
          ])
        : undefined;
      // The catalogue's record is deliberately kept: the server still holds the
      // conversation and the transcript a row opens onto is this process's own
      // record of it. Only the live connection goes.
      // A turn still open has nobody left to answer it.
      if (ctx.active !== undefined) ctx.endTurn(String(ctx.active.id), 'cancelled');
      // The connection goes last, and settles on the server's processes being
      // gone rather than on the request having been sent.
      await saying;
      await connection?.close();
      invalidateListing(shared);
    },
  };
  /*
   * The server is opened before the session is answered, so the state a
   * client is first served carries what the server offers, its modes, its
   * options and its models, as VS Code seeds a session's config and schema
   * before its first snapshot. It is built from what the record says now. An
   * open that fails, or a record that can no longer be used, is the first
   * turn's to say: that turn opens the server again, and ends with the
   * failure it meets.
   * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/agentHostStateManager.ts#L2476-L2493
   */
  const finish = (): Session => {
    ready = true;
    usageSaid = JSON.stringify(usageMeta());
    return session;
  };
  const refusal = ctx.refreshOptions();
  if (refusal !== undefined) return Promise.reject(new Error(refusal));
  if (ctx.usesLogins()) {
    const initial = ctx.loginFor();
    if (initial === undefined) return Promise.resolve(finish());
    ctx.login = initial;
  }
  return ctx.open().then(finish).catch(async (error: unknown) => {
    ctx.refusedOpening(error);
    const authentication = ctx.authenticationFailure(error);
    // Keep the protocol error's identity, code and data while using the same
    // corrective method names that a later prompt failure already reports.
    if (authentication !== undefined && error instanceof Error) error.message = authentication.message;
    /*
     * Upstream says what a server that never opened ran, and what it wrote on
     * stderr, on the first turn's error (turn.ts). Here the open is the
     * creation's, so the creation's refusal carries it instead (#463 sync),
     * and a record whose `stderrTail` is `log` still leaves it to the log.
     */
    const opened = ctx.failedOpen;
    ctx.failedOpen = undefined;
    if (opened !== undefined && error instanceof Error && ctx.options.stderrTail !== 'log') {
      const tail = await opened.connection.stderrTail();
      const ran = opened.path === undefined ? '' : `\n${opened.command} was started with PATH ${opened.path}`;
      error.message = `${error.message}${ran}${tail === '' ? '' : `\n${tail}`}`;
    }
    throw error;
  });
}
