import { INVALID_PARAMS, RpcError } from '../rpc.js';
import { computerSource } from '../machines/computers.js';
import { pathOfFileUri, resolveTarget, selectorText, coveringSelector } from '../access/resourcerules.js';
import { actorFields, actorOf } from '../access/actor.js';
import { formatAccessLine } from '../access/auditline.js';
import { allowed } from '../resources/resources.js';
import { isRootChannel, methodIn, ownerUriOf, parseResourceWatchChannelUri, schemeOf, servedIn } from './channels.js';
import { bag } from '../utils/values.js';
import { ACTS_FOR_META } from '../sessions/actsfor.js';
import { NEEDS, TARGETS, UNGATED, channelRead, heldToGrants, ownAgentExcused, ownIn, refusalReason, sessionOthersRefusal, sessionOwnerKind } from './gate.js';
import { CHAT_WORKSPACE_META } from './chatworkspace.js';
import { idOf } from '../sessions/catalog.js';
import { parseMcpServerLogsChannel } from './mcplogs.js';
import { bounded, outsideFolders, reaches } from './reach.js';
import { accessLine as writeAccessLine, actorOfConnection } from './accesslines.js';
import type { Grant, Principal } from '../types/users.js';
import type { ConnectionContext, HostContext } from './context.js';

/**
 * The methods that act on one session by name, and so ask who owns it.
 *
 * Reading a session or one of its chats, stating it and ending it: the three
 * acts #39713 row 4 gives the owner. Every other session method is about the
 * session a command makes or the list of them, which names no one.
 */
const SESSION_SCOPED = new Set(['subscribe', 'fetchTurns', 'disposeSession']);

/** What one connection's gate answers for a command. */
export interface Admission {
  admit(method: string, params: Record<string, unknown>): void | Promise<void>;
}

export function createAdmission(ctx: HostContext, conn: ConnectionContext): Admission {
  const { connection } = conn;
  /** The plugin channel serving a URI, if any. */
  const servedAt = (channel: string) => servedIn(ctx.options.channels, channel);
  /** The served `x-` command a request names, if any. */
  const commandOf = (method: string) => methodIn(ctx.options.methods, method);

  /**
   * What a command needs, or nothing when it needs nothing.
   *
   * Most methods are one entry in `NEEDS`. Four kinds are not:
   *
   * `subscribe` reads the channel, because `ahp-root://` is the discovery a
   * client reads to find out where to sign in and a session channel is not.
   *
   * Every resource method reads the URI's scheme, because `resourceWrite`
   * on `file:` and `resourceWrite` on a plugin's scheme are the same method
   * and not the same act. `file:` answers the plain capability, which is
   * what a role must have for a client to save the file it has open; any
   * other scheme answers the scoped one, so a role that names plain `put`
   * does not acquire a plugin's scheme by accident. That is what `HANDOFF`'s
   * pending step 9 means by scoping the gate rather than restoring it.
   */
  /**
   * The parameters a request has to spell as a string, or be refused for.
   *
   * `capabilityFor` reads these only when they are strings - `completions`
   * only when its channel is one, the file methods' URIs through a filter -
   * and `String(params.x ?? '')` in the handlers reads them whatever they
   * are. So a value sent another way was gated as something else and then
   * served as this: a channel sent as a list reached the handler with nothing
   * asked for it, and the coercion there made it the session for a caller who
   * had not been checked against it. Refused here, before any handler and
   * before any method's grants, because refusing is the one answer that
   * cannot skip a check.
   *
   * `uri`, `source` and `destination` are the three the file methods read a
   * scheme off, and are asked for only where those methods are: `createChat`
   * sends an object as its `source` and is not a file method.
   */
  const spelled = (params: Record<string, unknown>, ...names: string[]): void => {
    for (const name of names) {
      const said = params[name];
      if (said !== undefined && typeof said !== 'string')
        throw new RpcError(INVALID_PARAMS, `${name} must be a string`);
    }
  };

  /**
   * The root a resource watch channel names, or `undefined` for any other
   * channel: what to watch is in the channel's own name, read before the
   * watch it names is attached.
   */
  const watchedRoot = (channel: string): string | undefined => {
    const root = ctx.watches.get(channel)?.state.root ?? parseResourceWatchChannelUri(channel)?.root;
    return typeof root === 'string' ? root : undefined;
  };

  /** What reading a channel needs, with a plugin channel's own grant where one serves it. */
  const readOf = (channel: string): Grant =>
    channelRead(channel, ctx.channelKind(channel), servedAt(channel)?.channel.grant);

  const capabilityFor = (method: string, params: Record<string, unknown>): Grant[] | undefined => {
    if (method === 'subscribe') {
      const channel = String(params.channel ?? '');
      if (isRootChannel(channel)) return undefined;
      /*
       * A watch answers to the scheme it watches, as the
       * `createResourceWatch` that opened it did: `bot:watch` for a watch on
       * `bot://`, and `file:watch` for a `file:` root.
       */
      const root = watchedRoot(channel);
      if (root !== undefined) {
        const scheme = schemeOf(root);
        return [(scheme === '' || scheme === 'file' ? 'file:watch' : `${scheme}:watch`) as Grant];
      }
      /*
       * A server's own log reads the session it names, because a record can
       * hold that session's traffic and arguments: subscribed to without that
       * read, the channel would hand one person's server log to another.
       */
      const logs = parseMcpServerLogsChannel(channel);
      /*
       * What the channel is spelt as and what it resolves to, both: the
       * snapshot is taken of the resolved channel, so the root under another
       * spelling is asked for what the root needs.
       */
      return [...new Set([
        readOf(channel),
        readOf(ctx.meantBy(channel)),
        ...(logs === undefined ? [] : [readOf(logs.session)]),
      ])];
    }
    /*
     * Completions in a session are the session's commands, so they need
     * what reading it does, as well as the `file:list` a path needs.
     */
    if (method === 'completions' && typeof params.channel === 'string' && params.channel !== '') {
      const channel = params.channel;
      return [...new Set<Grant>(['file:list', readOf(channel), readOf(ctx.meantBy(channel))])];
    }
    /*
     * A chat forked from another is not one started: it copies a transcript
     * out of the chat it names and continues there, which is a wider act than
     * `chat:create` and is asked for by its own operation. A side chat copies
     * nothing, so it is a `chat:create` like any other.
     */
    if (method === 'createChat') {
      const source = (typeof params.source === 'object' && params.source !== null
        ? params.source
        : {}) as Record<string, unknown>;
      if (source.kind === 'fork') return ['chat:fork'];
      /*
       * A chat given a workspace of its own works in a folder of its own, so
       * the ask carries the grant a chat's folders do on top of the one that
       * makes a chat.
       */
      const meta = (typeof params._meta === 'object' && params._meta !== null
        ? params._meta
        : {}) as Record<string, unknown>;
      if (meta[CHAT_WORKSPACE_META] !== undefined) return ['chat:create', 'chat:folders'];
    }
    /*
     * A changeset is a session's, so running an operation on it writes to
     * the session as well as to its files. The file half keeps the whole
     * write group rather than one operation, because a changeset holds an
     * edit, a new file, a rename and a removal, and a client that may run
     * one of them has to be able to write them.
     */
    if (method === 'invokeChangesetOperation') return ['file:write', 'session:changes'];
    /*
     * A session naming a source is asking for a machine to be made for it,
     * which is a `computer:write` on top of the `session:create` any
     * session needs.
     * A `computer://<id>` that already exists is not a source, so a session
     * that names one needs nothing beyond `session:create`.
     */
    if (method === 'createSession') {
      const config = (typeof params.config === 'object' && params.config !== null
        ? params.config
        : {}) as Record<string, unknown>;
      if (computerSource(config.computer) !== undefined) return ['session:create', 'computer:write'];
    }
    /*
     * A move into a session that is not the chat's own writes that session as
     * well as the chat, so both are asked for. A move into a session this host
     * is to make is a `session:create` on top of the move instead, the way a
     * session naming a machine is a `computer:write` on top of it: the
     * destination does not exist, so there is nothing else to ask it for.
     *
     * Compared as sessions, because the chat's channel is a chat and the
     * destination a session: the chat's session is the one the store records
     * it under or its URI was built for, and a destination that is any other
     * session is asked for.
     */
    if (method === 'moveChat') {
      const destination = (typeof params.destination === 'object' && params.destination !== null
        ? params.destination
        : {}) as Record<string, unknown>;
      const kind = String(destination.kind ?? '');
      if (kind === 'newSession') return ['chat:move', 'session:create'];
      const to = String(destination.session ?? '');
      if (to !== '' && ctx.sessionFor(to) !== ctx.sessionFor(String(params.channel ?? '')))
        return ['chat:move', 'session:write'];
    }
    /*
     * Stopping or removing a folder's dev container destroys the machine the
     * folder is, which is `computer:write` as it is for a `computer://` delete
     * and for a session that names a source. The container's own
     * operation rides with it, so a role that may reach the relay surface and
     * not destroy a machine names the two apart.
     */
    if (method === 'vscode/devContainers/stop') return ['container:stop', 'computer:write'];
    if (method === 'vscode/devContainers/remove') return ['container:remove', 'computer:write'];
    /*
     * An `x-` command the daemon or a plugin serves needs the grant it was
     * registered with.
     */
    const command = commandOf(method);
    if (command !== undefined) return [command.method.grant];
    const plain = ownIn(NEEDS, method);
    if (plain === undefined) {
      /*
       * A method in `UNGATED` needs nothing, and one in neither table is a
       * method this host serves that nobody decided about.
       *
       * That one is refused rather than served. Read as "needs no grant", as
       * it was, an entry nobody wrote is the widest answer there is - which
       * is how `shutdown`, in neither table, came to be served to any
       * connection that had completed a handshake, and `shutdown` stops the
       * daemon. Refused by
       * omission, a method added later is one the suite names on the next run
       * instead.
       */
      if (UNGATED.has(method)) return undefined;
      writeAccessLine(ctx.log, 'deny', actorOfConnection(connection), { action: '-', method, reason: 'unclassified-method' });
      throw new RpcError(-32009, `This host has classified ${method} nowhere, so it serves it to nobody`);
    }
    const at = plain.indexOf(':');
    const subject = plain.slice(0, at);
    const operation = plain.slice(at + 1);
    /*
     * Only the file subject is scoped by the URI.
     *
     * A resource method is the only one that carries a URI, and its subject
     * is the scheme that answers it, so `resourceRead` on `computer://` is
     * `computer:get` and every `usage:` URI is `usage:get`. Every other
     * method answers to its own subject, which is fixed and not something
     * the request can name.
     *
     * The scheme's grant is what a read falls back to, not what it always
     * needs: `excused` below asks the provider first.
     */
    if (subject !== 'file') return [plain];
    spelled(params, 'uri', 'source', 'destination');
    const uris = [params.uri, params.source, params.destination]
      .filter((one): one is string => typeof one === 'string');
    if (uris.length === 0) return [plain];
    const needed = new Set<Grant>();
    for (const uri of uris) {
      const scheme = schemeOf(uri);
      needed.add((scheme === '' || scheme === 'file' ? plain : `${scheme}:${operation}`) as Grant);
    }
    return [...needed];
  };

  /**
   * Whether this command is one signed-in person reading their own record.
   *
   * `user://<id>` is theirs and needs no `user:get`, because a client
   * showing a person their own account has to be able to, and a client
   * showing it to somebody else is refused by the grant as before - own
   * only, exactly as it is on `user primary`.
   */
  const ownRecord = (method: string, params: Record<string, unknown>, who: Principal): boolean => {
    if (method !== 'resourceRead') return false;
    if (typeof params.uri !== 'string') return false;
    const at = /^user:\/\/([^/]+)$/.exec(params.uri);
    if (at === null) return false;
    try {
      return decodeURIComponent(at[1] as string) === who.id;
    }
    catch {
      return false;
    }
  };

  /**
   * The operation a provider's `authorize` can excuse, by method: a read, a
   * listing and a watch, which are all reads. Nothing that writes is here.
   */
  const EXCUSED: Record<string, string> = {
    resourceRead: 'get',
    resourceList: 'list',
    createResourceWatch: 'watch',
    subscribe: 'watch',
  };

  /**
   * Which of what a command needs a scheme's own provider has said is
   * theirs.
   *
   * A scheme may open part of itself to a person without a grant of their
   * own, which is how `usage://user:ana` is read by the person it is about. Asked only
   * about a read, a listing or a watch, and only of the scheme the URI is
   * under, so it can widen what somebody sees and never what they change.
   *
   * The excuse is the operation the command is asking for rather than the
   * whole read group, because `denied` compares it against what was asked:
   * a provider that has authorized `user://ana` has said that record may be
   * read, and it has said nothing about every record beside it.
   *
   * A promise only where a provider has to be asked. Everything else is
   * answered here and now, because `admit` is at the front of every command
   * and a command no scheme is behind should not wait a turn of the loop
   * for a question nobody is going to answer.
   */
  const excusedBy = (method: string, params: Record<string, unknown>, who: Principal): Set<Grant> | Promise<Set<Grant>> => {
    /*
     * A served command may let in a caller its grant refuses, the way a
     * scheme opens part of itself. Asked only when the grant is missing, with
     * the request's own params.
     */
    const command = commandOf(method);
    if (command !== undefined) {
      const authorize = command.method.authorize;
      if (authorize === undefined || who.can(command.method.grant)) return new Set();
      return authorize.call(command.method, params, who)
        .then((admitted) => (admitted === true ? new Set<Grant>([command.method.grant]) : new Set<Grant>()));
    }
    /*
     * A plugin channel may let in a reader its grant refuses, the way a
     * scheme opens part of itself. Asked only when the grant is missing, so a
     * reader who holds it subscribes without the plugin being asked.
     */
    if (method === 'subscribe') {
      const channel = String(params.channel ?? '');
      const served = servedAt(channel);
      if (served !== undefined) {
        const authorize = served.channel.authorize;
        if (authorize === undefined || who.can(served.channel.grant)) return new Set();
        return authorize.call(served.channel, channel, who)
          .then((admitted) => (admitted === true ? new Set<Grant>([served.channel.grant]) : new Set<Grant>()));
      }
    }
    const operation = ownIn(EXCUSED, method);
    if (operation === undefined) return new Set();
    /*
     * A subscribe to a watch is asked about the root it watches, so a reader
     * a provider let open the watch may also hear it.
     */
    const watched = method === 'subscribe' ? watchedRoot(String(params.channel ?? '')) : undefined;
    if (method === 'subscribe' && watched === undefined) return new Set();
    const asked = (watched !== undefined ? [watched] : [params.uri, params.source, params.destination])
      .filter((one): one is string => typeof one === 'string')
      .map((uri) => {
        const scheme = schemeOf(uri);
        const authorize = scheme === '' ? undefined : ctx.options.resourceProviders?.[scheme]?.authorize;
        return authorize === undefined ? undefined : { uri, scheme, authorize };
      })
      .filter((one) => one !== undefined);
    if (asked.length === 0) return new Set();
    const excuse = async (): Promise<Set<Grant>> => {
      const excused = new Set<Grant>();
      for (const one of asked) {
        if (await one.authorize(one.uri, who)) {
          excused.add(`${one.scheme}:${operation}` as Grant);
        }
      }
      return excused;
    };
    return excuse();
  };

  /**
   * One access line: the decision, the actor's ids and how each is known.
   *
   * Every writer here goes through this, so a line cannot say who decided and
   * omit what ahpd proved about them. The member is `absent` on every line this
   * host writes today: no method it admits declares a Hightea member, and a
   * param a method never declared is not read to guess one (#39713, ADR-0037).
   * The seam that supplies one is the Hightea host's, and it lands with the
   * slice that passes a proven member down (`actorFields` says both).
   */
  const accessLine = (
    decision: 'allow' | 'deny',
    who: Principal,
    fields: Readonly<Record<string, string | undefined>>,
  ): string => formatAccessLine(decision, { ...actorFields(actorOf(who.id, { principal: who })), ...fields });

  /**
   * What the gate tells one connection about what it has not got.
   *
   * A promise of nothing means the person holds it, and it is thrown out of
   * whatever asked rather than returned, so a caller that does not await is
   * refused exactly as one that does.
   */
  const denied = (
    method: string,
    who: Principal,
    needed: readonly Grant[],
    excused: ReadonlySet<Grant>,
  ): void => {
    const missing = needed.find((one) => excused.has(one) !== true && !who.can(one));
    if (missing === undefined) return;
    ctx.log(accessLine('deny', who, { action: missing, method, resource: '-', rule: '-', reason: 'no-grant' }), 'warn');
    // No `request` key: a role is not something a client can negotiate,
    // and the protocol says that field is omitted when no grant would
    // resolve the denial. Its absence is what tells a client to stop
    // rather than retry.
    throw new RpcError(-32009, refusalReason(who.id, missing), {});
  };

  /**
   * The users gate for one command, which throws what the client is told.
   *
   * Asked of every command at the boundary, and of each channel an
   * `initialize` or a `reconnect` subscribes to, as `subscribe`, since
   * those subscribe without passing the boundary as one. A promise only
   * where a scheme has to be asked whether the person may read before their
   * grant is required; everything else is refused or admitted before this
   * returns, so a caller that awaits a `void` has still had its answer.
   */
  /**
   * The methods whose *allow* is written down: a write, per ADR-0037.
   *
   * A plain read is measured before it is recorded, which is the ADR's own
   * rule; every refusal is written down either way.
   */
  /**
   * What a role's rule bounds, refused by name (#39713, ADR-0037).
   *
   * The grant says whether the action is theirs and the rule says where it
   * reaches. A target is resolved through the disk before it is compared, so a
   * `..` or a symlink that leaves a granted folder is refused for the path it
   * really names, and both sides of the refusal are written down: every denial,
   * and the allow of every write.
   */
  const ruleRefused = (method: string, params: Record<string, unknown>, who: Principal, needed: readonly Grant[]): void => {
    const grant = needed.find((one) => one.startsWith('file:'));
    if (grant === undefined || who.resourceRules === undefined) return;
    const answer = who.resourceRules(grant);
    if (answer.kind === 'unbounded') return;
    if (answer.kind === 'broken') {
      ctx.log(accessLine('deny', who, {
        action: grant, resource: '-', rule: '-', reason: 'rule-does-not-resolve', detail: answer.problem,
      }), 'warn');
      throw new RpcError(-32009, `${who.id} may not ${grant}: ${answer.problem}`);
    }
    const rules = answer.selectors.map(selectorText).join(' ');
    /*
     * A bounded role is refused when the method's target cannot be found.
     *
     * The keys are read from `TARGETS` and nowhere else, so a method whose
     * target sits under a key the gate never learned is refused rather than
     * admitted: a bounded role reaching nothing is the point, and a silent
     * admission here would be the whole disk back.
     */
    const keys = ownIn(TARGETS, method);
    const named = keys === undefined
      ? []
      : keys.map((key) => params[key]).filter((one): one is string => typeof one === 'string');
    if (named.length === 0) {
      ctx.log(accessLine('deny', who, { action: grant, resource: '-', rule: rules, reason: 'no-declared-target' }), 'warn');
      throw new RpcError(-32009, `${who.id} may not ${grant}: cannot find the resource ${method} touches, so a bounded role is refused`);
    }
    for (const uri of named) {
      if (schemeOf(uri) !== 'file' && schemeOf(uri) !== '') {
        ctx.log(accessLine('deny', who, { action: grant, resource: uri, rule: rules, reason: 'not-a-file-resource' }), 'warn');
        throw new RpcError(-32009, `${who.id} may not ${grant}: ${uri} is not a file resource a rule can bound`);
      }
      const path = uri.startsWith('file:') ? pathOfFileUri(uri) : { ok: true as const, value: uri };
      if (!path.ok) {
        ctx.log(accessLine('deny', who, { action: grant, resource: uri, rule: rules, reason: 'not-a-path' }), 'warn');
        throw new RpcError(-32009, `${who.id} may not ${grant}: ${path.problem}`);
      }
      const target = resolveTarget(path.value);
      if (!target.ok) {
        ctx.log(accessLine('deny', who, { action: grant, resource: uri, rule: rules, reason: 'does-not-resolve' }), 'warn');
        throw new RpcError(-32009, `${who.id} may not ${grant}: ${target.problem}`);
      }
      const rule = coveringSelector(answer.selectors, target.value);
      if (rule === undefined) {
        ctx.log(accessLine('deny', who, { action: grant, resource: target.value, rule: rules, reason: 'outside-rule' }), 'warn');
        throw new RpcError(-32009, `${who.id} may not ${grant} here: ${target.value} is outside ${rules}`);
      }
      if (method === 'resourceRequest') {
        ctx.log(accessLine('allow', who, { action: grant, resource: target.value, rule: selectorText(rule) }), 'info');
      }
    }
  };

  /**
   * Whether this command acts on a session somebody else owns (#39713 row 4).
   *
   * A session records its owner; reading, stating or ending one is that
   * owner's, and anybody else's needs `session:others`, which no group grants
   * - only the name itself or `*:*` does, never `session:*` (#41798). A session owned by the host
   * itself, an automation's, stays with `session:read` as it always did: it has
   * no person whose privacy the read would cross.
   *
   * A session this host has no owner for is somebody else's, not nobody's: an
   * unknown owner never becomes an open one, and a record whose person has
   * since left is still that person's. The refusal says what kind of owner it
   * is and never who.
   */
  const ownerOfSession = (method: string, params: Record<string, unknown>, who: Principal, needed: readonly Grant[]): void => {
    if (!SESSION_SCOPED.has(method)) return;
    // A host with no users directory has nobody to name: its sessions record no
    // owner, and there is no second person whose privacy a read would cross.
    // The owner rule is a directory rule, exactly like heldToGrants above.
    if (ctx.options.users === undefined) return;
    // Only a session's (or a chat's, which lives in one) read is the owner's:
    // a subscribe to a terminal, a file or a plugin's channel asks about no
    // session at all, and is gated by that scheme's own grant.
    if (!needed.some((one) => one.startsWith('session:') || one.startsWith('chat:'))) return;
    const channel = typeof params.channel === 'string' ? params.channel : '';
    // A session-scoped command that names no session cannot have its owner
    // checked, so it is refused rather than waved through: unknown is never
    // open, the same rule an unknown owner follows.
    if (channel === '') {
      ctx.log(accessLine('deny', who, { action: 'session:others', method, reason: 'no-channel' }), 'warn');
      throw new RpcError(-32009, `@gate/session-others ${method} names no session, so its owner cannot be checked`);
    }
    // A plugin reading a session of an agent it registered is excused its
    // grants there, and the owner rule is the same question: its agent's work
    // is its own (#39713 row 4 keeps that excuse).
    const sessionChannel = parseMcpServerLogsChannel(channel)?.session ?? channel;
    if (ownAgentExcused(ctx, who, sessionChannel, 'session:read')) return;
    // An annotations or changeset channel is a view of its session: who owns
    // it is who owns that session, not whatever the sub-name resolves to on
    // its own.
    const session = ownerUriOf(ctx.sessionFor(sessionChannel));
    const owner = ctx.kept.owner(idOf(session));
    if (ctx.ownsOrActsFor(session, who)) return;
    const kind = sessionOwnerKind(owner);
    if (who.can('session:others')) {
      ctx.log(accessLine('allow', who, { action: 'session:others', method, session, 'owner-kind': kind }), 'info');
      return;
    }
    ctx.log(accessLine('deny', who, { action: 'session:others', method, session, 'owner-kind': kind, reason: 'not-owner' }), 'warn');
    throw new RpcError(-32009, sessionOthersRefusal(owner));
  };

  /**
   * Whether this command names a terminal the host opened for somebody else.
   *
   * A terminal `ownedTerminal` opened is its owner's: any command whose
   * `channel` names it is refused to anybody else but a holder of `*:*`,
   * whatever their terminal grants say. The refusal never says whose it is.
   */
  const ownerOfTerminal = (method: string, channel: string, who: Principal): void => {
    if (channel === '' || ctx.mayTerminal({ principal: who, root: connection.root }, channel)) return;
    ctx.log(accessLine('deny', who, { action: 'terminal:others', method, resource: channel, reason: 'not-owner' }), 'warn');
    throw new RpcError(-32009, `@gate/terminal-others ${channel} is another person's terminal`);
  };
  // ORDER DEPENDENCY (hh #42481, @cto 78be9026): a subscribe is admitted here, by its channel's grant, BEFORE the
  // list channel parses the query (lists/channel.ts queryOf, in snapshot). Hightea's host plugin
  // (ahpd-plugin-hightea host-lists.ts) proves its shared lists' grants at start by subscribing `<list>://?sort=`:
  // a missing grant is refused here by name, and an allowed one is then refused by queryOf before any row is read. If
  // this order ever flips, that probe stops failing the start and the missing grant is found by readers instead.
  const admit = (method: string, params: Record<string, unknown>): void | Promise<void> => {
    if (!heldToGrants(connection, ctx.options.users !== undefined)) return;
    spelled(params, 'channel');
    const needed = capabilityFor(method, params);
    if (needed === undefined || needed.length === 0) return;
    const who = connection.principal;
    // Where to sign in. A host with no users directory has nowhere, and only a
    // plugin's own connection, which always has a principal, is checked there.
    const signIn = (): Record<string, unknown> => (ctx.options.users === undefined ? {} : { resources: [ctx.options.users.resource] });
    if (who === undefined) {
      throw new RpcError(-32007, `Sign in to use this host`, signIn());
    }
    /*
     * Removed since they signed in, which is a sign-in again and not
     * a role that does not cover this. The directory re-reads its
     * file on every question, so the answer is current as of this
     * command.
     */
    if (who.standing !== undefined && !who.standing()) {
      throw new RpcError(-32007, `Sign in to use this host`, signIn());
    }
    /*
     * A plugin's own connection is excused a session or chat grant on a
     * session of an agent it registered, as a bot's plugin reads its talks.
     */
    const channel = typeof params.channel === 'string' ? params.channel : '';
    ownerOfTerminal(method, channel, who);
    const grantChannel = method === 'subscribe' ? parseMcpServerLogsChannel(channel)?.session ?? channel : channel;
    const own = needed.filter((one) => ownAgentExcused(ctx, who, grantChannel, one));
    /*
     * A plugin's session that acts for an owner it names is asked of that
     * owner, as a plugin's `startSession` is: `createSession` asks the owner's
     * `session:create` itself, so the plugin's own is not asked here.
     */
    if (method === 'createSession' && who.plugin !== undefined && bag(params._meta)[ACTS_FOR_META] !== undefined) own.push('session:create');
    const excused = ownRecord(method, params, who)
      ? new Set<Grant>(['user:get'])
      : excusedBy(method, params, who);
    /*
     * A watch of a `file:` channel stays inside the folders it watches.
     *
     * The channel's root is read from its own name, before the watch is
     * attached, so a person cannot subscribe to a watch on a folder they could
     * not ask for. Asked as the `createResourceWatch` that made it was.
     */
    const fileWatch = (): void | Promise<void> => {
      if (method !== 'subscribe' || !bounded(ctx.options, connection)) return;
      const root = watchedRoot(String(params.channel ?? ''));
      if (root === undefined) return;
      const scheme = schemeOf(root);
      if (scheme !== '' && scheme !== 'file') return;
      return allowed(root).then((path) => {
        if (!reaches(who, path)) {
          writeAccessLine(ctx.log, 'deny', actorOfConnection(connection), { action: 'file:watch', resource: path, rule: 'folders', reason: 'outside-folders' });
          throw outsideFolders(path, who);
        }
      });
    };
    const check = (held: ReadonlySet<Grant>): void | Promise<void> => {
      denied(method, who, needed, new Set([...held, ...own]));
      ruleRefused(method, params, who, needed);
      ownerOfSession(method, params, who, needed);
      return fileWatch();
    };
    return excused instanceof Promise ? excused.then(check) : check(excused);
  };

  return { admit };
}
