import { randomUUID } from 'node:crypto';
import type { ContentBlock, StopReason, Usage } from '@agentclientprotocol/sdk';
import type { Bag, Chosen, MessageAttachment, MessageFrom, SteeringMessage, TurnOptions } from '@ahpd/sdk';
import { endedParts, partsOf, titleFrom } from '@ahpd/sdk';
import type { AcpConnection, AcpOptions, AcpTurn } from '../types.js';
import type { HeldFailure } from '../antigravity.js';
import { quotaModelOf } from '../mapping.js';
import { noteSignIn, noteVerification, readAndNote, signInProgramOf, verificationSentence, verifyProgramOf } from '../verification.js';
import { bag, messageOf, SignInRefused, UNTITLED } from './common.js';
import type { SessionContext } from './context.js';
import { OPENING_QUIET_MS, OWN_TURN_QUIET_MS, PROMPT_QUIET_MS, seconds, STOP_GRACE_MS, StopGraceEnded, TOOL_QUIET_MS, silence, watched } from './quiet.js';
import type { Bound, Look } from './quiet.js';

/**
 * What each stop reason that is not an answer says, by name: the model ran out
 * of room, the session used up the requests it was allowed, or the agent
 * declined.
 */
const NOT_AN_ANSWER: Partial<Record<StopReason, string>> = {
  max_tokens: 'The agent ran out of tokens before it answered',
  max_turn_requests: 'The agent used every turn request this session allowed',
  refusal: 'The agent declined to answer this prompt',
};

/** One prompted turn, from its opening to its ending, and the turns handed behind it. */
export interface Turn {
  /**
   * Send a turn the host said: prompted now when the server runs nothing, and
   * once the turn in front of it is over when it runs another. VS Code's
   * `sendMessage`.
   */
  sendMessage(
    turnId: string,
    text: string,
    model?: Chosen,
    from?: MessageFrom,
    attachments?: MessageAttachment[],
    options?: TurnOptions,
  ): Promise<void>;
  /** The running turn's end, VS Code's turn end, whoever ended it. */
  endTurn(
    turnId: string,
    ending: 'complete' | 'cancelled' | 'error',
    failure?: { errorType: string; message: string },
  ): void;
  /**
   * Open a turn of the agent's own, for an update that arrived while no turn
   * runs, and answer its mapping.
   */
  openOwnTurn(): AcpTurn;
  /** End the turn of the agent's own that runs, if one does, and say whether one did. */
  endOwnTurn(ending: 'complete' | 'cancelled'): boolean;
  /**
   * Steer the running turn through `_session/steering` when the server
   * advertised steering support, or move the message into the chat's queue
   * when it did not.
   */
  sendSteeringMessage(message: SteeringMessage): boolean | Promise<boolean>;
}

/**
 * A turn's failure as `chat/error` carries it: `_meta` holds what a client may
 * draw beside the message. `verification` marks agy's verification, and
 * `signedOut` a sign-in the server refused; neither is sent.
 */
type Failure = { errorType: string; message: string; _meta?: Record<string, unknown>; verification?: true; signedOut?: true };

/** Words a failure says when its server wants a sign-in, as ACP's own `auth_required` message says it. */
const AUTHENTICATION_REQUIRED = /authentication required/iu;

/**
 * Whether a turn's failure says its program is not signed in: ACP's
 * `auth_required` and agy's credential refusal, which end `authRequired`, a
 * refused `authenticate`, or a failure that says "Authentication required".
 * A verification is a sign-in that worked, and is not one.
 */
const signedOut = (failure: Failure): boolean => failure.verification !== true
  && (failure.signedOut === true || failure.errorType === 'authRequired' || AUTHENTICATION_REQUIRED.test(failure.message));

export function createTurn(ctx: SessionContext): Turn {
  /** The record's options as they are now, or the ones the session was built with. */
  const live = (): AcpOptions => {
    try { return ctx.options.presetOf?.() ?? ctx.options; }
    catch { return ctx.options; }
  };

  /** The failure a held chunk ends the turn with, its verification sentence in place of agy's two words. */
  const plainFailure = (held: HeldFailure): Failure => (held.verification === true
    ? { errorType: held.errorType, message: verificationSentence(ctx.options.displayName ?? 'ACP'), verification: true }
    : { errorType: held.errorType, message: held.message });

  /**
   * The failure a verification ends the turn with: the sentence, and the page
   * the row's command reads now in `_meta["x-ahpd.link"]`, where a client
   * draws it as a link. Never in the message, which the host may log. The
   * read notes that the program's account waits, which the agent's row shows.
   */
  const verificationFailure = async (held: HeldFailure): Promise<Failure> => {
    const failure = plainFailure(held);
    const now = live();
    if (now.verify === undefined) return failure;
    const read = await readAndNote(now);
    return read.link === undefined ? failure : { ...failure, _meta: { 'x-ahpd.link': read.link } };
  };

  /**
   * A turn the server answered says the account waits on nothing now, and,
   * on the daemon user's own sign-in, that it is ready. A turn on an
   * `acp-login` connector runs on the connector's profile, which says nothing
   * of the daemon user's sign-in beyond the verification it always cleared.
   */
  const answered = (): void => {
    if (ctx.login === undefined) {
      const program = signInProgramOf(live());
      if (program !== undefined) noteSignIn(program, 'ready');
      return;
    }
    const program = verifyProgramOf(live());
    if (program !== undefined) noteVerification(program, false);
  };

  /** A turn on the daemon user's own sign-in that failed because it is not signed in says so. */
  const refusedSignIn = (failure: Failure): void => {
    if (ctx.login !== undefined || !signedOut(failure)) return;
    const program = signInProgramOf(live());
    if (program !== undefined) noteSignIn(program, 'required');
  };

  const { emit, start, inside, turns } = ctx;

  /**
   * The tool's bound while one of the running turn's tool calls is open, with
   * the call as what the reason names; nothing while none is.
   */
  const toolBound = (): Bound | undefined => {
    const open = [...(ctx.mapping?.calls.values() ?? [])].find((call) => call.status !== 'completed' && call.status !== 'failed');
    return open === undefined ? undefined : { ms: ctx.options.toolQuietMs ?? TOOL_QUIET_MS, what: `${ctx.provider}: the tool call "${open.displayName}"` };
  };

  /**
   * The silence bound on a prompt sent at `sentAt`, and the turn's own limit.
   *
   * Until the server says anything, a prompt has the opening's bound: no
   * output by then is a turn that never started. After it, the prompt's
   * longer bound. While one of its tool calls is open, the tool's bound, and
   * the call is what the reason names. A person the server waits on, or a
   * request this host is answering for it, holds the silence.
   *
   * The limit is the whole turn's, counted from the prompt rather than from
   * the last word: a server that keeps writing and never ends is stopped by
   * it all the same.
   */
  const promptLook = (connection: AcpConnection, sentAt: number) => {
    const quiet = silence(connection, sentAt, () => {
      const tool = toolBound();
      if (tool !== undefined) return tool;
      return connection.heardAt() > sentAt
        ? { ms: ctx.options.promptQuietMs ?? PROMPT_QUIET_MS, what: `${ctx.provider}: the prompt` }
        : { ms: ctx.options.openingQuietMs ?? OPENING_QUIET_MS, what: `${ctx.provider}: the prompt` };
    }, () => ctx.answering > 0 || ctx.permissions.size > 0 || ctx.elicitations.size > 0);
    return (): Look => {
      const limit = ctx.options.turnLimitMs ?? 0;
      if (limit > 0) {
        const ran = performance.now() - sentAt;
        if (ran >= limit) return { fail: `${ctx.provider}: the turn ran for ${seconds(ran)}, past its limit of ${seconds(limit)}` };
        const said = quiet();
        return 'fail' in said ? said : { again: Math.min(said.again, limit - ran) };
      }
      return quiet();
    };
  };

  /**
   * A prompt's look, with the stop's grace on top.
   *
   * ACP ends a stopped turn with the server's answer to the prompt, and a
   * server that never answers leaves it open. Once a person stops the turn,
   * the server has `stopGraceMs` to answer, and the turn then ends here as
   * cancelled. Looked at at least every second, so a stop is seen soon.
   */
  const stoppable = (inner: () => Look): (() => Look) => {
    let stoppedAt: number | undefined;
    return () => {
      if (ctx.cancelRequested) {
        stoppedAt ??= Date.now();
        const left = stoppedAt + (ctx.options.stopGraceMs ?? STOP_GRACE_MS) - Date.now();
        return left <= 0 ? { fail: new StopGraceEnded(`${ctx.provider}: the server did not answer the stop`) } : { again: Math.min(left, 1_000) };
      }
      const said = inner();
      return 'fail' in said ? said : { again: Math.min(said.again, 1_000) };
    };
  };

  /**
   * The look on what a turn waits for before its prompt, the opening and the
   * model change. A stop is all it watches for: a bound on the server's
   * silence is each call's own.
   */
  const beforePrompt = (): Look => ({ again: 1_000 });

  /**
   * The first message titles a session nobody has named, and replaces a title
   * a local command suggested, as VS Code's title controller seeds one.
   *
   * A message of nothing but blanks names nothing, so the title held stays
   * and nothing is said about it.
   * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/agentHostSessionTitleController.ts#L189-L229
   */
  const titled = (text: string): void => {
    if (ctx.title !== UNTITLED && !ctx.provisional) return;
    const said = titleFrom(text, '');
    if (said === '') return;
    ctx.provisional = false;
    if (said === ctx.title) return;
    ctx.title = said;
    if (ctx.record !== undefined) ctx.record.title = said;
    // Said, because a client that opened the session holds the old one.
    emit('session', { type: 'session/titleChanged', title: said });
  };

  /**
   * Start a turn the host said: hold it as the one running, before the prompt is sent.
   *
   * The attachments stay on the turn's message, live and on the watched record,
   * so a client reopening the chat reads them beside the words they came with,
   * as VS Code reads a message back with its attachments.
   * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/copilot/mapSessionEvents.ts#L858-L859
   */
  const startTurn = (
    turnId: string,
    text: string,
    from: MessageFrom | undefined,
    attachments: MessageAttachment[] | undefined,
    model?: Chosen,
  ): void => {
    const attached = attachments !== undefined && attachments.length > 0 ? { attachments } : {};
    const selected = model === undefined ? {} : { model };
    ctx.active = {
      id: turnId,
      startedAt: new Date().toISOString(),
      message: {
        text,
        ...(from?.origin !== undefined ? { origin: from.origin } : {}),
        ...(from?._meta !== undefined ? { _meta: from._meta } : {}),
        ...attached,
        ...selected,
      },
      responseParts: [],
    };
    ctx.setModifiedAt(String(ctx.active.startedAt));
    ctx.watchedTurn = {
      turnId,
      startedAt: String(ctx.active.startedAt),
      message: {
        text,
        ...(from?.origin !== undefined ? { origin: from.origin } : {}),
        ...attached,
        ...selected,
      },
      state: 'complete',
      updates: [],
    };
  };

  /**
   * The mapping of one turn, which an update reads what it belongs to from.
   *
   * The turn's parts are its own, shared with the session's snapshot. The cost
   * baseline is the session's as of now, so a turn counts from what the
   * session had spent before it and not from zero.
   */
  const mappingFor = (turnId: string, parts: Bag[]): AcpTurn => ({
    turnId,
    parts,
    calls: new Map(),
    reach: {
      within: inside,
      changed: (path, before) => {
        if (before !== undefined) start.onFileEdit?.(turnId, path, 'before', before);
        start.onFileEdit?.(turnId, path, 'after');
      },
      completed: (toolCallId, path, before, after) => {
        const edit = start.onEditCompleted?.(toolCallId, path, before, after);
        return edit === undefined ? undefined : { type: 'fileEdit', ...edit };
      },
      // A server's terminal id is the host's name for it, which the
      // session holds its handle under.
      isPty: (uri) => ctx.terminals.get(uri)?.handle.isPty,
      exited: (uri) => {
        const held = ctx.terminals.get(uri);
        return held?.exited === true ? held.handle.output() : undefined;
      },
    },
    // The clients' tools, read off what the host last said this session may
    // offer: a call the agent reports for one is held for the client that
    // owns it, and asks that client to run it.
    clientToolOf: ctx.clientToolOf,
    ...(ctx.cumulative !== undefined ? { costAtStart: ctx.cumulative } : {}),
  });

  /**
   * The turn of the agent's own that runs, and the timer that ends it once
   * the server has been quiet for `ownTurnQuietMs`.
   */
  let own: { turnId: string; timer?: ReturnType<typeof setTimeout> } | undefined;

  /**
   * Open a turn nobody opened, for work the agent started on its own: a run
   * its schedule started, a notification it answers.
   *
   * The turn is the agent's, as agent-claude opens one a worker's chat ran
   * with no prompt, and it is said started here because no client said it. It
   * is held and recorded as a client's turn is. No prompt ends it, so it ends
   * once the server has said nothing for `ownTurnQuietMs`, or for
   * `toolQuietMs` while one of its tool calls is open, when a person stops it,
   * when a prompt starts, or when its server dies. A person the server waits
   * on, or a request this host is answering for it, holds it.
   */
  const openOwnTurn: Turn['openOwnTurn'] = () => {
    const turnId = `turn-${randomUUID()}`;
    const from: MessageFrom = { origin: { kind: 'agent' } };
    ctx.cancelRequested = false;
    ctx.error = undefined;
    startTurn(turnId, '', from, undefined);
    const turn = ctx.active as Bag;
    emit('chat', { type: 'chat/turnStarted', turnId, startedAt: turn.startedAt, message: turn.message });
    const mapping = mappingFor(turnId, turn.responseParts as Bag[]);
    ctx.mapping = mapping;
    own = { turnId };
    const held = own;
    const connection = ctx.live;
    if (connection !== undefined) {
      const look = silence(connection, performance.now(), () => toolBound() ?? { ms: ctx.options.ownTurnQuietMs ?? OWN_TURN_QUIET_MS, what: `${ctx.provider}: the agent's own turn` }, () => ctx.answering > 0 || ctx.permissions.size > 0 || ctx.elicitations.size > 0);
      const check = (): void => {
        if (own !== held) return;
        const said = look();
        if ('fail' in said) {
          // The parts the host was still keeping are the turn's, said before it ends.
          void ctx.keeping.then(() => { if (own === held) endTurn(turnId, 'complete'); });
          return;
        }
        // Looked at at least every second, so the end of a tool call that
        // holds the long bound is seen soon.
        held.timer = setTimeout(check, Math.min(Math.max(said.again, 25), 1_000));
        held.timer.unref?.();
      };
      check();
    }
    return mapping;
  };

  const endOwnTurn: Turn['endOwnTurn'] = (ending) => {
    if (own === undefined) return false;
    endTurn(own.turnId, ending);
    return true;
  };

  /**
   * The first turn handed while another ran, once nothing runs: a session runs
   * one prompt at a time, as the reference agent runs each send after the one
   * before it.
   * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/agentSideEffects.ts#L1810-L1814
   */
  const sendNext = (): void => {
    if (ctx.disposed || ctx.active !== undefined) return;
    const next = ctx.pendingTurns.shift();
    if (next === undefined) return;
    ctx.cancelRequested = false;
    ctx.error = undefined;
    titled(next.text);
    startTurn(next.turnId, next.text, next.from, next.attachments, next.model);
    // What the host has to say on this turn, asked now that the turn exists.
    const instructions = (next.options?.instructions?.() ?? []).filter((one) => one.trim() !== '');
    void send(next.turnId, next.text, next.model, next.attachments, instructions, next.handed);
  };

  /*
   * A turn handed while the server runs another takes its place in every
   * client's state, so the one it replaced runs on and ends in no history; a
   * turn the server still runs after a stop already ended there.
   */
  const sendMessage: Turn['sendMessage'] = (turnId, text, model, from, attachments, options) => {
    if (ctx.disposed) return Promise.resolve();
    /*
     * A turn of the agent's own ends before the prompt goes, rather than
     * holding it until the server goes quiet. It goes into the history above
     * the prompt's turn, as the host ended it in every client's state before
     * it said the client's start. Content the host is still keeping is the
     * own turn's, so while any is, the turn ends once it is kept, and its end
     * sends the prompt held behind it.
     */
    const ending = own;
    if (ending !== undefined && ctx.waiting === 0) endTurn(ending.turnId, 'complete');
    const shown = ctx.pendingTurns.at(-1)?.turnId ?? (ctx.cancelRequested || ctx.active === undefined || own !== undefined ? undefined : String(ctx.active.id));
    if (shown !== undefined) ctx.replaced.add(shown);
    /*
     * Settled once the server holds the session for this turn, so the host
     * brings a session up only when its server did: a server that cannot be
     * started rejects it, and the session's creation fails with the turn.
     */
    let handed: { resolve: () => void; reject: (error: Error) => void } | undefined;
    const settled = new Promise<void>((resolve, reject) => { handed = { resolve, reject }; });
    // A caller that does not read it is told by the turn's own error, and a
    // rejection nobody heard would end the daemon.
    settled.catch(() => {});
    ctx.pendingTurns.push({ turnId, text, model, from, attachments, options, handed });
    if (own !== undefined && own === ending) {
      void ctx.keeping.then(() => { if (own === ending) endTurn(ending.turnId, 'complete'); });
      return settled;
    }
    sendNext();
    return settled;
  };

  /**
   * End the running turn, whoever ended it.
   *
   * How it ended is the server's to say: `stopReasonFor` reads the stop reason
   * into an ending. A send that failed before a stop reason arrived is an
   * error typed by the stage VS Code's host names for it, `sendFailed`, with
   * the failure's own words.
   * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/agentSideEffects.ts#L2564-L2574
   */
  const endTurn = (
    turnId: string,
    ending: 'complete' | 'cancelled' | 'error',
    failure: Failure = {
      errorType: 'sendFailed',
      message: 'The ACP server did not answer',
    },
  ): void => {
    const turn = ctx.active;
    if (turn === undefined || String(turn.id) !== turnId) return;
    if (own?.turnId === turnId) {
      clearTimeout(own.timer);
      own = undefined;
    }
    const duration = Date.now() - Date.parse(String(turn.startedAt));
    turn.state = ending;
    turn.duration = duration;
    // A turn a later one took the place of is in no history, as the reducer
    // keeps none of it, and its failure is not the chat's.
    const gone = ctx.replaced.delete(turnId);
    if (!gone) turns.push(turn);
    // The watched turn is sealed here, which is what makes a transcript a
    // record of turns rather than of one long stream of updates.
    if (ctx.watchedTurn !== undefined && ctx.watchedTurn.turnId === turnId) {
      ctx.watchedTurn.state = ending;
      ctx.watchedTurn.duration = Number.isFinite(duration) ? duration : 0;
      /*
       * What the turn last said it had spent, which the updates alone cannot
       * say: the token counts arrive with the prompt's answer, and a cost is
       * reported for the whole session, so what this turn spent is its share
       * of a total it opened at a number the replay never knew.
       */
      if (turn.usage !== undefined) ctx.watchedTurn.usage = bag(turn.usage);
      // Every turn after the first is sealed here rather than at the open that
      // precedes it, because the open already happened for it.
      if (ctx.record !== undefined && !ctx.record.turns.includes(ctx.watchedTurn)) ctx.record.turns.push(ctx.watchedTurn);
      ctx.watchedTurn = undefined;
    }
    // A terminal still running when the turn ends is background work, which
    // the turn's end names.
    if (ctx.mapping !== undefined) ctx.settleTerminals();
    // Held as the reducer holds it once the ending is reduced, so a chat first
    // opened after this turn draws what one that watched it end does.
    turn.responseParts = endedParts(Array.isArray(turn.responseParts) ? turn.responseParts as Bag[] : []);
    // Before the ending action, not after: the host reads `status()` as it
    // passes that action on, and a turn still active there reads as running.
    ctx.active = undefined;
    if (ctx.mapping?.cost !== undefined) ctx.cumulative = ctx.mapping.cost.amount;
    ctx.mapping = undefined;
    ctx.heldExecutorChunks.length = 0;
    ctx.cancelRequested = false;
    if (ending === 'complete') {
      answered();
      emit('chat', { type: 'chat/turnComplete', turnId, duration });
    }
    else if (ending === 'cancelled') emit('chat', { type: 'chat/turnCancelled', turnId, duration });
    else {
      refusedSignIn(failure);
      const message = failure.message === '' ? 'The ACP server did not answer' : failure.message;
      if (!gone) ctx.error = message;
      emit('chat', {
        type: 'chat/error',
        turnId,
        duration,
        part: { kind: 'error', error: { errorType: failure.errorType, message, ...(failure._meta === undefined ? {} : { _meta: failure._meta }) } },
      });
    }
    // A turn's end moves the stamp to its start plus its duration, as the
    // reducer's does; a turn a later one took the place of ends in no state.
    if (!gone) ctx.setModifiedAt(new Date(Date.parse(String(turn.startedAt)) + duration).toISOString());
    // Refresh the account plan asynchronously after turn end, at most once a minute per account.
    if (!ctx.disposed) void ctx.readAccountPlan().catch(() => {});
    // The turn handed behind this one runs whatever the ending: each send is its own.
    sendNext();
  };

  /**
   * End the turn the way the server's stop reason says to.
   *
   * `end_turn` completes it and `cancelled` cancels it. The other three are the
   * server saying it stopped early, and a turn that stopped early is not an
   * answer: the model ran out of room, the session used up the requests it was
   * allowed, or the agent declined. AHP has no field saying a completed turn
   * was cut short, so each ends in an error typed by its reason, which lets a
   * client tell a refusal from a ceiling reached without reading prose, with a
   * sentence saying what the agent did. A reason this bridge has not heard of
   * completes the turn, a stop this code cannot describe being better read as
   * an answer than reported as a failure with no reason. A record whose
   * `cutTurns` is `complete` completes the three as well, as VS Code's agents
   * complete a turn the model ended at a limit or by declining.
   * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/claude/claudeMapSessionEvents.ts#L568-L576
   */
  const stopReasonFor = (turnId: string, reason: StopReason): void => {
    if (reason === 'end_turn') {
      const executorFailure = ctx.takeHeldExecutorError();
      if (executorFailure !== undefined) {
        endTurn(turnId, 'error', plainFailure(executorFailure));
        return;
      }
    }
    ctx.flushHeldExecutorError();
    if (reason === 'cancelled') {
      endTurn(turnId, 'cancelled');
      return;
    }
    const said = NOT_AN_ANSWER[reason];
    if (said === undefined || ctx.options.cutTurns === 'complete') endTurn(turnId, 'complete');
    else endTurn(turnId, 'error', { errorType: reason, message: said });
  };

  /**
   * What the prompt response said the turn used, as its last report.
   *
   * ACP counts no tokens per call, so the response is the only place a turn's
   * counts appear, and they arrive with the turn already over - which is why
   * this goes out before the ending action, the way the reports during the
   * turn did: the host reads `status()` as that action passes, and a usage is
   * hung on the turn that is still running.
   *
   * The cost the updates carried is kept rather than replaced, because tokens
   * are one measurement and the price of them another and this response names
   * no price at all. A response with no usage therefore says the cost on its
   * own, and one that reported neither says nothing, because what the updates
   * already sent stands.
   */
  const saidUsage = (usage: Usage | null | undefined, meta?: Record<string, unknown> | null): void => {
    const turn = ctx.active;
    const held = ctx.mapping;
    if (turn === undefined || held === undefined) return;
    const reportedModel = quotaModelOf(meta);
    if (reportedModel !== undefined && reportedModel !== ctx.reportedModel) {
      ctx.reportedModel = reportedModel;
      ctx.sayMeta();
    }
    const num = (value: unknown): number | undefined => (typeof value === 'number' ? value : undefined);
    const wrote = num(usage?.cachedWriteTokens);
    const thought = num(usage?.thoughtTokens);
    const price = held.cost === undefined
      ? undefined
      : { amount: held.cost.amount - (held.costAtStart ?? 0), currency: held.cost.currency };
    const filled = bag(bag(held.usage)._meta)['ahpd.context'];
    const plans = ctx.planSnapshots();
    const login = ctx.login?.id;
    const model = reportedModel ?? ctx.activeModel();
    const hasUsage = num(usage?.inputTokens) !== undefined
      || num(usage?.outputTokens) !== undefined
      || num(usage?.cachedReadTokens) !== undefined
      || wrote !== undefined
      || thought !== undefined
      || price !== undefined
      || filled !== undefined;
    if (!hasUsage) return;
    const metaBag: Bag = {
      ...(wrote !== undefined ? { 'ahpd.cacheWriteTokens': wrote } : {}),
      ...(thought !== undefined ? { 'ahpd.reasoningTokens': thought } : {}),
      ...(price !== undefined ? { 'ahpd.cost': price } : {}),
      ...(filled === undefined ? {} : { 'ahpd.context': filled }),
      ...(plans === undefined ? {} : { quotaSnapshots: structuredClone(plans) }),
      ...(login === undefined ? {} : { 'ahpd.connectors': [login] }),
    };
    const said: Bag = {
      ...(num(usage?.inputTokens) !== undefined ? { inputTokens: num(usage?.inputTokens) } : {}),
      ...(num(usage?.outputTokens) !== undefined ? { outputTokens: num(usage?.outputTokens) } : {}),
      ...(num(usage?.cachedReadTokens) !== undefined ? { cacheReadTokens: num(usage?.cachedReadTokens) } : {}),
      ...(model === undefined ? {} : { model }),
      /*
       * Cache writes, thinking, the context window, the login connector and the
       * account's plan windows ride `_meta`, which is where the protocol carries
       * measurements it names no field for, and where the other backends already
       * put them. The context is the one the updates already reported and this
       * response knows nothing about, so it is kept rather than dropped at the
       * turn's last word.
       */
      ...(Object.keys(metaBag).length > 0 ? { _meta: metaBag } : {}),
    };
    if (Object.keys(said).length === 0) return;
    turn.usage = said;
    emit('chat', { type: 'chat/usage', turnId: String(turn.id), usage: said });
  };

  /**
   * Whether the session's instructions have gone out.
   *
   * ACP gives a prompt rather than a system prompt, so what the host wants the
   * model told rides in front of the first turn's text - the only place a
   * server is told anything before the work starts. Said once, because they are
   * the session's rather than the turn's: repeating them every turn would spend
   * context on what the conversation already holds. A failed prompt has sent
   * nothing, so it leaves the flag down and the next turn opens with them.
   */
  let told = false;
  /** Whether the fallback-to-first-prompt log line has already been written for this session. */
  let loggedInstructions = false;

  /**
   * Instructions as the block that carries them: wrapped in a tag, and ended
   * with a blank line.
   *
   * Each goes as its own text block, but a server decides how blocks reach its
   * model, and one that joins them with no break - opencode does - hands the
   * model the host's last sentence run into the person's first word, as one
   * message the person seems to have typed. The tag says whose the words are
   * whichever way the server joins them, in the shape the reference host gives
   * its own context, `<remote_session_origin>`.
   */
  const wrapped = (said: string[]): string => `<host_instructions>\n${said.join('\n\n')}\n</host_instructions>\n\n`;

  /**
   * The blocks one turn is prompted with: what was said, then the message's
   * attachments as the parts the shared helper made of them.
   *
   * The instructions open the first prompt of the session, before anything the
   * person said, because they are what the agent is to keep in mind while it
   * reads the rest. What the host has to say on this turn comes next, in this
   * turn's prompt, as every reference agent puts the instructions its host
   * contributes for a send.
   * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/agentSideEffects.ts#L2281-L2288
   * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/claude/claudeAgentSession.ts#L668
   *
   * The helper decides which of the three an attachment is, and within which
   * limits, so nothing here reads a file: a part is what the message already
   * holds. What is left to this bridge is what ACP asks a server to opt into -
   * an image block only where `promptCapabilities.image` says so, which the
   * helper is told, and a file named as a resource only where
   * `embeddedContext` does. A file the helper could not inline is named by its
   * path in the text, which the agent opens with its own tools if it has them.
   */
  /** The last turn whose `_session/steering` returned `promptRequired`, so we do not loop while it finishes closing. */
  let unsteerableTurnId: string | undefined;

  /**
   * Convert a message's text and attachments into ACP content blocks, obeying
   * what `initialize` said the server accepts.
   */
  const contentBlocksFor = async (
    text: string,
    attachments: MessageAttachment[] | undefined,
  ): Promise<ContentBlock[]> => {
    const parts = await partsOf(text, attachments, {
      images: ctx.promptCapabilities?.image === true,
      onImageReference: ({ reason, capBytes, attachment }) => {
        const id = attachment._meta?.['ahpd/attachmentId'];
        const identity = typeof id === 'string' && id !== ''
          ? JSON.stringify(id).slice(1, -1)
          : `label ${JSON.stringify(attachment.label)}, no attachment id`;
        const limit = capBytes === undefined ? '' : ` (cap ${capBytes} bytes)`;
        ctx.options.log?.(`image attachment ${identity} sent as reference: ${reason}${limit}`, 'warn');
      },
    });
    const blocks: ContentBlock[] = [];
    for (const part of parts) {
      /*
       * An image goes as its bytes and its type, the two fields ACP requires of
       * an image block: a pasted image has nothing to point at, and the block's
       * URI is an optional reference to where an image came from.
       * https://agentclientprotocol.com/protocol/content#image-content
       */
      if (part.type === 'image') {
        blocks.push({ type: 'image', data: part.data, mimeType: part.mimeType });
        continue;
      }
      /*
       * A text part with a file behind it goes as the resource it is, to a
       * server that takes embedded context: the file's own words under the URI
       * they came from, because a resource block is the file rather than a copy
       * of it with a label on top. A text part read out of no file - an
       * attachment named rather than read, or bytes that never reached a file -
       * names nothing to point at and stays text.
       */
      const source = part.source;
      if (ctx.promptCapabilities?.embeddedContext === true && source?.uri !== undefined && source.text !== undefined) {
        blocks.push({ type: 'resource', resource: { uri: source.uri, text: source.text } });
        continue;
      }
      blocks.push({ type: 'text', text: part.text });
    }
    return blocks;
  };

  const blocksFor = async (
    text: string,
    attachments: MessageAttachment[] | undefined,
    instructions: string[],
  ): Promise<ContentBlock[]> => {
    const blocks: ContentBlock[] = [];
    if (!told && !ctx.antigravity.systemPromptAppend && start.instructions !== undefined && start.instructions.length > 0) {
      if (!loggedInstructions) {
        loggedInstructions = true;
        ctx.options.log?.(`${ctx.provider}: ${String(start.instructions.length)} instruction(s) for the model open the first prompt, because an ACP server keeps its own system prompt`);
      }
      blocks.push({ type: 'text', text: wrapped(start.instructions) });
    }
    if (instructions.length > 0) blocks.push({ type: 'text', text: wrapped(instructions) });
    blocks.push(...await contentBlocksFor(text, attachments));
    return blocks;
  };

  /**
   * Move a pending steering message into the chat's queue when the server does
   * not support `_session/steering` or rejects a steer attempt.
   */
  const queueSteer = (
    id: string,
    text: string,
    from: MessageFrom | undefined,
    attachments: MessageAttachment[] | undefined,
  ): void => {
    const message: Bag = {
      text,
      origin: from?.origin ?? { kind: 'user' },
      ...(from?._meta === undefined ? {} : { _meta: from._meta }),
      ...(from?.agent === undefined ? {} : { agent: from.agent }),
      ...(attachments === undefined || attachments.length === 0 ? {} : { attachments }),
    };
    emit('chat', { type: 'chat/pendingMessageRemoved', kind: 'steering', id });
    emit('chat', { type: 'chat/pendingMessageSet', kind: 'queued', id, message });
  };

  /**
   * Hand a steering message to the running ACP turn through the pre-standard
   * `_session/steering` extension when the server advertised support, or move
   * it to the chat's queue when the server does not support steering.
   */
  const sendSteeringMessage: Turn['sendSteeringMessage'] = ({ id, text, attachments, from }) => {
    if (ctx.disposed) return false;
    // Wait until `initialize` has reported whether this server supports `_session/steering`.
    if (ctx.steers === undefined) return false;
    if (!ctx.steers) {
      if (ctx.active === undefined) return false;
      queueSteer(id, text, from, attachments);
      return true;
    }
    const turn = ctx.active;
    const connection = ctx.live;
    const sessionId = ctx.acpSessionId;
    if (turn === undefined || ctx.cancelRequested || connection === undefined || sessionId === undefined || ctx.mapping?.prompted !== true) {
      return false;
    }
    const turnId = String(turn.id);
    if (unsteerableTurnId === turnId) return false;
    return (async (): Promise<boolean> => {
      const blocks = await contentBlocksFor(text, attachments);
      if (ctx.disposed || turn.state === 'cancelled' || ctx.cancelRequested) return true;
      if (ctx.live !== connection || ctx.acpSessionId !== sessionId || ctx.active !== turn || ctx.mapping?.prompted !== true) {
        return false;
      }
      try {
        const reply = await connection.steer(sessionId, blocks);
        const outcome = bag(reply).outcome;
        if (outcome === 'injected' || outcome === 'startedNewTurn') {
          if (!ctx.disposed && turn.state !== 'cancelled') {
            emit('chat', { type: 'chat/pendingMessageRemoved', kind: 'steering', id });
          }
          return true;
        }
        if (outcome === 'promptRequired') {
          unsteerableTurnId = turnId;
          return false;
        }
        ctx.options.log?.(`${ctx.provider}: _session/steering for ${id} returned ${JSON.stringify(outcome ?? null)}; queuing instead`, 'warn');
        if (!ctx.disposed && turn.state !== 'cancelled' && !ctx.cancelRequested) {
          queueSteer(id, text, from, attachments);
        }
        return true;
      }
      catch (why: unknown) {
        ctx.options.log?.(`${ctx.provider}: _session/steering failed for ${id}: ${messageOf(why)}; queuing instead`, 'warn');
        if (!ctx.disposed && turn.state !== 'cancelled' && !ctx.cancelRequested) {
          queueSteer(id, text, from, attachments);
        }
        return true;
      }
    })();
  };

  /**
   * One turn: the prompt is sent, and what comes back ends it.
   *
   * A stop that arrived while the turn was prepared, the server opened, its
   * model chosen and the attachments read, ends the turn without a prompt at
   * all, as the reference host checks for a stop before it hands a turn to its
   * agent.
   * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/agentSideEffects.ts#L2307-L2316
   */
  const send = async (
    turnId: string,
    text: string,
    chosen: Chosen | undefined,
    attachments: MessageAttachment[] | undefined,
    instructions: string[],
    handed?: { resolve: () => void; reject: (error: Error) => void },
  ): Promise<void> => {
    /** The connection this turn opened, which outlives `live` once it dies. */
    let connection: AcpConnection | undefined;
    /*
     * The turn ended before its server had the session: said as the turn's
     * error first, which fails a session still being created, then as what
     * `sendMessage` returned.
     */
    const failed = (failure: Failure): void => {
      endTurn(turnId, 'error', failure);
      handed?.reject(new Error(failure.message));
    };
    try {
      // Before anything is spawned: a record edited since the last turn is
      // what this turn runs on, and one that can no longer be used refuses it.
      const refused = ctx.refreshOptions();
      if (refused !== undefined) {
        failed({ errorType: 'sendFailed', message: refused });
        return;
      }
      // If the record names logins, verify at least one is ready and switch
      // away from any login that closed, rotated, or began resting.
      const notReady = ctx.unready();
      if (notReady !== undefined) {
        failed({ errorType: 'sendFailed', message: notReady });
        return;
      }
      if (ctx.usesLogins()) {
        const desired = ctx.loginFor();
        if (desired === undefined) {
          failed({ errorType: 'sendFailed', message: ctx.unready() ?? 'No login this agent names is ready' });
          return;
        }
        if (ctx.live !== undefined && (ctx.login?.id !== desired.id || ctx.login?.fingerprint !== desired.fingerprint)) {
          const was = ctx.live;
          ctx.live = undefined;
          ctx.opening = undefined;
          ctx.switchingLogin = true;
          void was.close().catch(() => {});
        }
        ctx.login = desired;
        ctx.syncPlanKey();
      }
      else if (ctx.login !== undefined) {
        const was = ctx.live;
        ctx.live = undefined;
        ctx.opening = undefined;
        ctx.login = undefined;
        ctx.syncPlanKey();
        void was?.close().catch(() => {});
      }

      for (;;) {
        connection = undefined;
        const previousSessionId = ctx.acpSessionId;
        try {
          const held = await watched(ctx.open(), stoppable(beforePrompt));
          connection = held.connection;
          handed?.resolve();
          if (previousSessionId !== undefined && held.sessionId !== previousSessionId) {
            // Switched to a fresh conversation on another login's isolated store.
            told = false;
          }
          const turn = ctx.active;
          if (ctx.disposed || turn === undefined || String(turn.id) !== turnId) return;
          if (ctx.cancelRequested) {
            endTurn(turnId, 'cancelled');
            return;
          }
          /*
           * The turn's mapping, opened only now that the server has answered.
           *
           * Set after the open rather than before it, because everything the
           * server sends while it is opening is the load's replay and belongs to no
           * turn this bridge began. The cost baseline is read here too, so a turn
           * counts from what the session had spent once the replay was counted in
           * and not from what it had spent before.
           */
          ctx.mapping = mappingFor(turnId, turn.responseParts as Bag[]);
          /*
           * A model the server would not take ends the turn as a failed model
           * selection, the stage VS Code's host names for it, and leaves the
           * server running for the next turn.
           * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/agentSideEffects.ts#L2232-L2235
           */
          try { await watched(ctx.changeModel(held, chosen), stoppable(beforePrompt)); }
          catch (why: unknown) {
            if (why instanceof StopGraceEnded) throw why;
            endTurn(turnId, 'error', { errorType: 'modelSelectionFailed', message: messageOf(why) });
            return;
          }
          const blocks = await blocksFor(text, attachments, instructions);
          if (ctx.active !== turn) return;
          if (ctx.cancelRequested) {
            endTurn(turnId, 'cancelled');
            return;
          }
          ctx.mapping.prompted = true;
          const response = await watched(held.connection.prompt(held.sessionId, blocks), stoppable(promptLook(held.connection, performance.now())));
          // The parts the host was still keeping are the turn's, said before it ends.
          await ctx.keeping;
          if (response.stopReason === 'end_turn') {
            const executorFailure = ctx.takeHeldExecutorError();
            if (executorFailure !== undefined) {
              if (ctx.login !== undefined) throw new Error(executorFailure.message);
              endTurn(turnId, 'error', executorFailure.verification === true ? await verificationFailure(executorFailure) : plainFailure(executorFailure));
              return;
            }
          }
          const used = ctx.login;
          told = true;
          saidUsage(response.usage, response._meta);
          stopReasonFor(turnId, response.stopReason);
          if (turn.state === 'complete') ctx.answeredLogin(used);
          return;
        }
        catch (why: unknown) {
          const turn = ctx.active;
          const hasVisibleOutput = (Array.isArray(turn?.responseParts) && (turn.responseParts as Bag[]).length > 0)
            || (ctx.mapping?.calls.size ?? 0) > 0;
          // The opening is cleared so the next turn spawns a server again rather
          // than awaiting a promise that will never resolve, and the connection is
          // closed so the failed attempt does not leave a subprocess behind. An
          // opening a stop gave up on has its server on `live` alone.
          const left = connection ?? ctx.live;
          ctx.opening = undefined;
          ctx.live = undefined;
          void left?.close();
          // A stop the server never answered ends the turn as the stop asked.
          if (why instanceof StopGraceEnded) {
            ctx.options.log?.(`${ctx.provider}: turn ${turnId} ended as cancelled: the server did not answer the stop within ${ctx.options.stopGraceMs ?? STOP_GRACE_MS} ms`, 'warn');
            endTurn(turnId, 'cancelled');
            return;
          }
          // If this turn ran on an `acp-login`, evaluate failover or refusal.
          const decision = ctx.handleLoginFailure(turnId, why, hasVisibleOutput);
          if (decision?.action === 'failover') {
            ctx.mapping = undefined;
            ctx.login = decision.next;
            ctx.syncPlanKey();
            ctx.switchingLogin = true;
            if (ctx.disposed || ctx.cancelRequested) {
              endTurn(turnId, 'cancelled');
              return;
            }
            continue;
          }
          if (decision?.action === 'refused') {
            failed({ errorType: 'authRequired', message: decision.message });
            return;
          }
          if (decision?.action === 'exhausted') {
            failed({ errorType: 'sendFailed', message: decision.message });
            return;
          }
          /*
           * A server that wants to be signed in says so with its own error, and
           * the turn ends as that rather than as a failure nobody can act on: the
           * sentence names the `authMethods` the server's `initialize` answer
           * offered, because a client is not sent back to the server for them and
           * `authenticate` takes an id out of that list.
           */
          const authentication = ctx.authenticationFailure(why);
          if (authentication !== undefined) {
            failed(authentication);
            return;
          }
          /*
           * The failure's own words, typed as the failed send VS Code's host names,
           * and whatever the server said on stderr rides on it, because an exit
           * code is rarely why and the trace under it is, and a person on a client
           * cannot read the daemon's log. Read from the connection this turn
           * prompted: a server that died is already off `live`, which is exactly
           * the case a person most wants the trace for. A record whose
           * `stderrTail` is `log` leaves the trace to the log alone, as VS Code's
           * agents log a runtime's stderr.
           * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/agentSideEffects.ts#L2564-L2574
           */
          const said = messageOf(why);
          /*
           * A server that never answered the open was let go of before this turn
           * heard why, so its trace is read from the server that open spawned.
           */
          const opened = connection === undefined ? ctx.failedOpen : undefined;
          ctx.failedOpen = undefined;
          const traced = connection ?? opened?.connection;
          const tail = traced === undefined || ctx.options.stderrTail === 'log' ? '' : await traced.stderrTail();
          // A server on this host that never opened the session is named by what it
          // ran, and not where the record keeps the trace from clients.
          const ran = opened?.path === undefined || ctx.options.stderrTail === 'log' ? '' : `\n${opened.command} was started with PATH ${opened.path}`;
          failed({
            errorType: 'sendFailed',
            message: `${said}${ran}${tail === '' ? '' : `\n${tail}`}`,
            ...(why instanceof SignInRefused ? { signedOut: true as const } : {}),
          });
          return;
        }
      }
    }
    finally {
      // A turn that ended any other way leaves its server holding the session.
      handed?.resolve();
    }
  };

  return { sendMessage, endTurn, openOwnTurn, endOwnTurn, sendSteeringMessage };
}