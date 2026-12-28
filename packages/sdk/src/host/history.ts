import { AhpErrorCodes, JsonRpcErrorCodes } from '@microsoft/agent-host-protocol';
import { INVALID_PARAMS, RpcError } from '../rpc.js';
import { idFor } from '../sessions/catalog.js';
import { localPath, uriOf } from '../resources/fileuri.js';
import { scopeName } from '../usage/scopes.js';
import { bag, str } from '../utils/values.js';
import { chatUriFor } from './channels.js';
import type { Agent, Listed, SessionAt } from '../types/agent.js';
import type { Bag } from '../types/common.js';
import type { Summary } from '../types/catalog.js';
import type { WireTurn } from '../types/wire.js';
import type { HostContext } from './context.js';
import type { Turn } from '@microsoft/agent-host-protocol';

/** How often a replacement asks whether the turn it waits on has ended. */
const TURN_ENDED_POLL_MS = 25;

/**
 * Whether a backend's refused transcript read says the session is not there in
 * OpenCode's words.
 *
 * OpenCode's ACP server answers a load of a session it no longer holds with
 * JSON-RPC invalid params (-32602) and the sentence
 * `Invalid params: session not found: <backend session id>`; every other
 * invalid-param answer it gives (a directory mismatch among them) is a
 * different refusal and stays one. ACP's own `resourceNotFound` is the
 * bridge's answer for a conversation nobody has and comes back `undefined`
 * instead; this is that same fact in the one dialect that reached the host as
 * a thrown error (#49011).
 */
const saysSessionNotFound = (error: unknown): boolean => {
  const value = bag(error);
  return value.code === INVALID_PARAMS && str(value.message)?.includes('session not found:') === true;
};

/** What a session that already happened offers the rest of the host. */
export interface History {
  history: Map<string, Bag[]>;
  subHistory: Map<string, Bag[]>;
  titles: Map<string, string>;
  restoredSubagents(id: string, owner: Agent, turns?: WireTurn<Turn>[]): Promise<Bag[]>;
  /**
   * The folder a session's record says it ran in, which a backend is handed
   * to find or read the session in, or nothing where the record names none:
   * its launch working directory, as VS Code calls the folders it hands a
   * provider for a chat whose own storage records none.
   */
  launchWorkingDirectory(id: string): SessionAt | undefined;
  restoredParentChat(session: string, lead: string, one: Bag): string;
  linkedTurns(session: string, turns: Bag[], workers: Bag[]): Bag[];
  /**
   * A new listing of the backends, shared with every other caller that asks
   * while it runs, and told to the clients as it lands.
   */
  refresh(): Promise<Summary[]>;
  /** The listed sessions' summaries as last listed, and the first listing where there are none yet. */
  listedSessions(): Promise<Summary[]>;
  /** A stored session restored: its row found, and its turns read, or nothing for a session nobody has. */
  restoreSession(id: string): Promise<Bag[] | undefined>;
  /**
   * Whether this host has the session loaded: its turns read, or state held
   * for the session or its default chat.
   */
  loaded(id: string): boolean;
  /**
   * A loaded session's turns read again, and the turns its default chat holds
   * replaced with them.
   *
   * A chat running a turn is not replaced under it: the turn is waited out,
   * that wait is not the caller's, and the read after it carries the turn.
   * Answers the turns read, or nothing where the read is still to happen or
   * the backend has none.
   */
  reloadSession(id: string): Promise<Bag[] | undefined>;
  /**
   * A session's row in the catalogue, found as `restoreSession` finds it with
   * no turns read, or nothing for a session nobody has.
   */
  catalogueRow(id: string): Promise<Summary | undefined>;
  /** A session deleted here, removed from the listed sessions this host holds, by id. */
  removeListedSession(resource: string): void;
  /**
   * A listed row nobody's, claimed by the agent the opening caller names
   * (#38259), and held under the name that agent's sessions are named by.
   *
   * The returned `undo` puts the row back as it was - nobody's, under the
   * neutral name its listing gave it, and listed where it was - for a caller
   * whose open then refuses the row; nothing is returned where there is no
   * such row to adopt.
   */
  adoptListed(id: string, agent: Agent): (() => void) | undefined;
  /**
   * A session this host stopped running, its state evicted and its summary
   * listed from here.
   *
   * Its turns are read again when it is next opened, since the backend has
   * written more of them than any held answer carries.
   */
  evictSessionState(row: Summary): void;
  /**
   * A session the residency let go, its cached turns dropped and its row left
   * as it is.
   *
   * The cache is an accelerator, not the record: the next open reads the
   * transcript again. Turns kept here after the release are a chat nobody is
   * looking at held for the life of the process, which is the memory #45969
   * measured.
   */
  releasedSessionState(id: string): void;
}

export function createHistory(ctx: HostContext): History {
  const { owners, nameOf, listing } = ctx;

  /**
   * A session that already happened, read from its transcript.
   *
   * Cached, because a client subscribes to the session channel and then to the
   * chat channel and both want the same turns - reading the file twice per
   * open would be this host doing the same work to answer the same question.
   */
  const history = new Map<string, Bag[]>();
  /**
   * Transcripts being read right now, so two callers share one read.
   *
   * An entry lives for the length of the read and is dropped whether it
   * answered or threw. `history` is what remembers.
   */
  const reading = new Map<string, Promise<Bag[] | undefined>>();
  /**
   * The worker chats a stored session holds, read once per session.
   *
   * The counterpart of `history` for the conversations that ran inside the
   * session's calls. Their own files are small, so this holds the read arrays
   * themselves: the read is one directory listing and one file per worker.
   */
  const subHistory = new Map<string, Bag[]>();
  /*
   * As VS Code hands a provider a chat's launch working directories.
   * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/common/agent.ts#L840
   */
  const launchWorkingDirectory = (id: string): SessionAt | undefined => {
    const workingDirectory = ctx.kept.workingDirectory?.(id);
    return workingDirectory === undefined ? undefined : { workingDirectory };
  };
  /** A session's restored workers; an answer is kept only when the read succeeded. */
  const restoredSubagents = async (id: string, owner: Agent, turns?: WireTurn<Turn>[]): Promise<Bag[]> => {
    const held = subHistory.get(id);
    if (held !== undefined) return held;
    if (owner.subagents === undefined) return [];
    let found: Awaited<ReturnType<NonNullable<Agent['subagents']>>>;
    try { found = await owner.subagents(ctx.sessionBackendId(id), turns, launchWorkingDirectory(id)); }
    catch { return []; }
    const built = (found ?? []).map((one) => ({ ...one } as unknown as Bag));
    subHistory.set(id, built);
    return built;
  };
  /** The chat a restored worker's call is in: its parent worker's, or the session's lead chat. */
  const restoredParentChat = (session: string, lead: string, one: Bag): string =>
    (one.parentToolCallId !== undefined && String(one.parentToolCallId) !== ''
      ? ctx.mintSubagentChatUri(session, lead, String(one.parentToolCallId))
      : lead);
  /**
   * A past session's turns, with each worker linked from the call that ran it.
   *
   * The forward half of the pair the protocol requires: the worker's chat says
   * which call spawned it, and the call says which worker it spawned. A copy,
   * because the turn arrays are the cached transcript itself.
   */
  const linkedTurns = (session: string, turns: Bag[], workers: Bag[]): Bag[] => {
    if (workers.length === 0) return turns;
    return turns.map((turn) => {
      const parts = Array.isArray(turn.responseParts) ? turn.responseParts as Bag[] : undefined;
      if (parts === undefined) return turn;
      let touched = false;
      const next = parts.map((part) => {
        const call = (part.toolCall ?? {}) as Bag;
        const callId = typeof call.toolCallId === 'string' ? call.toolCallId : undefined;
        if (callId === undefined) return part;
        // The call that spawned the worker, or one that ran it again.
        const one = workers.find((held) => String(held.toolCallId ?? '') === callId)
          ?? workers.find((held) => Array.isArray(held.resumedBy) && (held.resumedBy as unknown[]).includes(callId));
        // The link rides the call's content, which a call that never finished
        // does not carry; its worker's chat names the call from its origin.
        if (one === undefined || call.status === 'cancelled') return part;
        touched = true;
        const resource = ctx.mintSubagentChatUri(session, ctx.defaultChatFor(session), String(one.toolCallId));
        const held = (Array.isArray(call.content) ? call.content as Bag[] : [])
          .filter((block) => !(block.type === 'subagent' && block.resource === resource));
        const content = {
          type: 'subagent',
          resource,
          title: String(one.title ?? 'Subagent'),
          ...(one.agentName !== undefined ? { agentName: one.agentName } : {}),
          ...(one.description !== undefined ? { description: one.description } : {}),
        };
        return { ...part, toolCall: { ...call, content: [...held, content] } };
      });
      return touched ? { ...turn, responseParts: next } : turn;
    });
  };
  /**
   * The catalogue's own title, kept when a row is opened.
   *
   * The catalogue carries a real summary, and the row and the session it
   * opens agree about what the conversation is called. A first message
   * routinely opens with editor context the person never typed, so a title
   * drawn from it would read `<ide_opened_file>…`.
   */
  const titles = new Map<string, string>();
  /**
   * The listed sessions' summaries as the backends last listed them, and what
   * holds them up to date.
   *
   * A listing is a pass over every transcript on the machine. It runs here
   * once, its summaries held while clients come and go and brought up to date
   * by a refresh a `listSessions` starts behind its own answer, so a client
   * that asks twice pays for one listing and sees what changed either way.
   */
  let listedSummaries: Summary[] = [];
  /**
   * The listing in flight, which a second ask joins, as VS Code coalesces
   * concurrent session listings.
   * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/agentService.ts#L5125
   */
  let inFlightListSessions: Promise<Summary[]> | undefined;
  /**
   * The epoch of the listings: how many have been started, as VS Code dates its
   * session listings by an epoch.
   * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/agentService.ts#L5127-L5131
   *
   * What a delete is dated by, and what tells a caller whether the pass running
   * now began before it asked: the number moves when a pass begins, so one
   * above the count a caller read is a pass that read the store after that
   * caller's question was asked.
   */
  let listingEpoch = 0;
  /**
   * The sessions deleted here, against the epoch each delete happened in.
   *
   * A pass that was already out read the store before the delete, so what it
   * finds still has a row for a session this host has said is gone. Dated, so
   * a pass knows whether it is one of those, and kept until a pass that
   * started after the delete lands, since that is the first one that read the
   * store knowing about it.
   */
  const removedInEpoch = new Map<string, number>();
  /**
   * List the backends again, and tell every client what changed.
   *
   * One at a time: two callers inside the same listing get the same rows, and
   * the second has no catalogue of its own to diff against the first. What
   * went out for each row is compared here, once, for every caller.
   *
   * A listing that throws leaves the held rows as they were, and a backend that
   * refuses inside a listing that answered keeps the rows it had last time: a
   * backend that is not answering is a backend with nothing to say, its
   * sessions all still there. Either way a failed pass leaves a client the
   * catalogue it already had, with the sessions it has open.
   */
  const refresh = (): Promise<Summary[]> => {
    const already = inFlightListSessions;
    if (already !== undefined) return already;
    /*
     * The pass this is, and what it is allowed to bring back.
     *
     * A delete dates itself with the epoch it happened in, and the pass of that
     * epoch is the one that can still be carrying the row: what it read, and
     * the rows it is diffed against, are both filtered by it. The held
     * summaries are taken here, when the pass starts, because a delete during
     * the listing replaces them, and a delete's own rows are the ones this pass
     * has to be judged against.
     */
    const startedAt = ++listingEpoch;
    const goneWhileOut = (row: Summary): boolean => {
      const removed = removedInEpoch.get(idFor(row.resource));
      return removed !== undefined && removed >= startedAt;
    };
    const asked = (async (): Promise<Summary[]> => {
      const before = listedSummaries;
      const listed = await listing(before);
      const found = listed.filter((row) => !goneWhileOut(row));
      ctx.publishSurfacedSessions(before.filter((row) => !goneWhileOut(row)), found);
      listedSummaries = found;
      // A pass that started after a delete read the store knowing about it, so
      // a delete older than this pass has nothing left to hold back.
      for (const [id, removed] of removedInEpoch) if (removed < startedAt) removedInEpoch.delete(id);
      return found;
    })();
    inFlightListSessions = asked;
    const clear = (): void => { if (inFlightListSessions === asked) inFlightListSessions = undefined; };
    asked.then(clear, clear);
    return asked;
  };
  /**
   * A session deleted here, removed from the listed sessions this host holds,
   * as VS Code removes a deleted session so that no listing brings it back.
   *
   * A delete lists nothing, so a row the backend's store has lost is still the
   * row a `listSessions` answers with, and a client is offered the session it
   * was just told is gone. Removed here, and dated, so the pass behind that
   * answer cannot put it back either.
   *
   * By id, the key a row and the store's record share: one id is one session
   * here, whatever scheme its URI is in.
   */
  const removeListedSession = (resource: string): void => {
    const id = idFor(resource);
    listedSummaries = listedSummaries.filter((row) => idFor(row.resource) !== id);
    removedInEpoch.set(id, listingEpoch);
  };
  /**
   * The catalogue as `listSessions` and `restoreSession` read it: the held
   * summaries, or the first listing when there has not been one.
   *
   * A host that has not listed yet has nothing to answer with, so the first
   * client to ask is the one who pays for the listing, and everyone after it
   * is answered from what that one left behind.
   */
  const listedSessions = (): Promise<Summary[]> =>
    (listedSummaries.length === 0 ? refresh() : Promise.resolve(listedSummaries));
  /**
   * A listing of its own, for an id the held rows do not have.
   *
   * `asked` is the epoch its caller read before it asked anybody anything. A
   * pass running now that is numbered above it began after that question, and
   * so read the store knowing the session might be there: it is joined, and
   * whoever else is asking is answered by the same listing. A pass numbered at
   * or below it began before the caller knew it wanted the row: a session
   * written to disk while a pass was in flight is exactly the case this is here
   * for, and that pass answers without it. So it is waited out and followed by
   * a pass of this caller's own.
   */
  const relist = async (asked: number): Promise<Summary[]> => {
    const running = inFlightListSessions;
    if (running !== undefined) {
      if (listingEpoch > asked) return await running;
      await running.catch(() => {});
    }
    return await refresh();
  };
  /**
   * A recorded session's row, asked by id of the backend its record names,
   * as VS Code's host routes a session by its registry's association alone.
   * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/agentHostProviderService.ts#L141-L152
   *
   * Told the folder the record names, so a session that ran outside the paths
   * the backend serves is looked for where it ran. A backend that refuses has
   * nothing to say about it.
   */
  const findOf = async (id: string): Promise<{ agent: Agent; row: Listed } | undefined> => {
    const recorded = ctx.kept.provider(id);
    const agent = recorded === undefined ? undefined : ctx.agents.get(recorded);
    if (agent?.find === undefined) return undefined;
    const row = await agent.find(ctx.sessionBackendId(id), launchWorkingDirectory(id)).catch(() => undefined);
    return row === undefined ? undefined : { agent, row: { ...row, id } };
  };
  /**
   * Whether a missing id costs a listing: a session with no record is found
   * through a backend's own listing alone, as VS Code's host discovers one
   * through its registry's listing, and so is a recorded one whose backend
   * can be asked by id about none.
   */
  const listedOnly = (id: string): boolean => {
    const recorded = ctx.kept.provider(id);
    return recorded === undefined || ctx.agents.get(recorded)?.find === undefined;
  };
  /**
   * A session's row in the catalogue, found as VS Code's host finds a session
   * in its registry: from the held summaries; a nested session's from what
   * this host recorded of it; a recorded session's asked by id of its backend
   * and announced; and one no record ties to a backend that can be asked,
   * from one more listing. Nothing for a session nobody has.
   *
   * `askedEpoch` is the listing epoch its caller read before it asked anybody
   * anything, which `relist` decides by.
   */
  const catalogueRow = async (id: string, askedEpoch: number): Promise<Summary | undefined> => {
    // The held rows are what says whose session this is, so they are read
    // first, and nothing is listed to find a row that is in them.
    const held = listedSummaries.find((item) => idFor(item.resource) === id);
    if (held) return held;
    /*
     * An id somebody unlisted or disposed has no row to find, whatever a
     * backend would say: the mark is the answer, as `loadUnlisted` reads it
     * before any load. Read before anybody is asked, because a disposed row's
     * record is gone and so the lookup below would be one more listing of
     * every backend - seconds on a host with a large codex catalogue, for a
     * question the store already answers (#39031).
     */
    if (ctx.kept.marked?.(id) === true) return undefined;
    const record = ctx.kept.nested?.(id);
    const runs = record === undefined ? undefined : ctx.agents.get(record.provider);
    if (record !== undefined && runs !== undefined) {
      const { title, createdAt, modifiedAt, workingDirectories } = record;
      // Named as a listing names it, which is one name for the row whichever
      // road reached it first.
      const found = ctx.registerListedSession(runs, { id, title, createdAt, modifiedAt, workingDirectories }, undefined, ctx.kept.sessions().includes(id));
      ctx.announceSurfacedSession(found);
      listedSummaries.push(found);
      return found;
    }
    const one = await findOf(id);
    if (one !== undefined) {
      /*
       * Registered and held for every caller.
       *
       * What the host knows about a row is what a client is sent for the next
       * change of it, and this row is in the catalogue as surely as one a
       * listing found, so it goes in with the rest, is announced to every
       * client, and the next opening of it asks nobody anything. It is named
       * as a listing names it: a row this host keeps a record for keeps the
       * name its clients hold.
       */
      const found = ctx.registerListedSession(one.agent, one.row, undefined, ctx.kept.sessions().includes(id));
      ctx.announceSurfacedSession(found);
      if (!listedSummaries.some((heldRow) => heldRow.resource === found.resource)) listedSummaries.push(found);
      return found;
    }
    if (!listedOnly(id)) return undefined;
    /*
     * One more listing for an id the held rows do not have.
     *
     * For a session no record names a backend for, or whose backend cannot be
     * asked about one session: a listing is all there is. One per missing id,
     * shared with whoever else is asking while it runs (`relist` decides which
     * pass answers), and nothing else bounds how often that is, because a
     * client opening sessions nobody has is asking the one question a listing
     * answers.
     */
    return (await relist(askedEpoch)).find((item) => idFor(item.resource) === id);
  };
  /**
   * A stored session restored, as VS Code restores a session and its turns:
   * its row from the catalogue (`catalogueRow`), then its turns, or nothing
   * for a session nobody has.
   * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/agentHostSessionLifecycle.ts#L28
   */
  const restoreSession = async (id: string): Promise<Bag[] | undefined> => {
    // Read before anything is asked of anybody, so a listing this open goes on
    // to start cannot be mistaken for one that was already out.
    const askedEpoch = listingEpoch;
    const cached = history.get(id);
    if (cached)
      return cached;
    /*
     * One read per transcript, however many callers arrive together.
     *
     * A client opens a session by subscribing to three channels in one breath
     * - the session, its chat and its annotations - and all three ask for the
     * same turns, each before any has finished filling the cache, so they
     * share the one read in flight. The turns that come out are small; the
     * read is not. A 35MB transcript costs about 120MB of resident memory while
     * it is being parsed, so three concurrent reads of one session would cost
     * 360MB of it at once, and several sessions opened together multiplied
     * that again.
     */
    const already = reading.get(id);
    if (already) return await already;
    const own = (ctx.kept.nested?.(id) === undefined
      ? ctx.heldChats(id).find((one) => ctx.ownChat(nameOf(id), one.uri))?.uri
      : undefined) ?? chatUriFor(nameOf(id));
    /*
     * A stored session the catalogue does not offer, read back from its own
     * backend: an ACP server lists by folder and page only, so after a restart
     * its listing may not name a session it can still load. The row is
     * registered only once the read answers with turns.
     */
    const loadUnlisted = async (): Promise<{ row: Summary; turns: WireTurn<Turn>[] } | undefined> => {
      // The gate a durable unlist extends, before any load: an id somebody
      // unlisted is not one a client reaches by naming it, because the backend
      // can still answer for it. It comes back only by being made again.
      if (ctx.kept.marked?.(id) === true) return undefined;
      if (!ctx.kept.sessions().includes(id)) return undefined;
      const provider = ctx.kept.provider(id);
      if (provider === undefined) return undefined;
      const agent = ctx.agents.get(provider);
      if (agent?.transcript === undefined) return undefined;
      // No such conversation and a failing backend are answers a client acts on differently.
      const backendId = ctx.sessionBackendId(id);
      const turns = await ctx.transcriptOf(agent, backendId, launchWorkingDirectory(id), nameOf(id), own).catch(
        (error: unknown) => {
          const reason = error instanceof Error ? error.message : String(error);
          /*
           * A session the backend says it no longer holds is a session-not-found
           * refusal that names it, not prose inside an internal error a caller
           * cannot tell apart from a failed load (#49011). It stays a refusal,
           * not the clean answer for a conversation nobody ever had: a
           * conversation that was spoken in is one lost, not one to make again.
           */
          if (saysSessionNotFound(error)) {
            const session = nameOf(id);
            throw new RpcError(
              AhpErrorCodes.SessionNotFound,
              `Session not found: ${session} (${provider} backend session ${backendId})`,
              { session, backendId },
            );
          }
          throw new RpcError(JsonRpcErrorCodes.InternalError, `The ${provider} backend could not load session ${id}: ${reason}`);
        },
      );
      if (turns === undefined || turns.length === 0) return undefined;
      // Times come from the conversation, so a session from last week does not list as created today.
      const now = new Date().toISOString();
      const endOf = (turn: WireTurn<Turn>): string | undefined => {
        if (turn.startedAt === undefined) return undefined;
        if (turn.duration === undefined) return turn.startedAt;
        const startedMs = Date.parse(turn.startedAt);
        return Number.isNaN(startedMs) ? turn.startedAt : new Date(startedMs + turn.duration).toISOString();
      };
      const createdAt = turns[0]?.startedAt ?? now;
      const lastTurn = turns[turns.length - 1];
      const modifiedAt = (lastTurn === undefined ? undefined : endOf(lastTurn)) ?? createdAt;
      const folder = launchWorkingDirectory(id)?.workingDirectory;
      const row = ctx.registerListedSession(agent, {
        id,
        title: titles.get(id) ?? 'Session',
        createdAt,
        modifiedAt,
        workingDirectories: folder === undefined ? [] : [uriOf(folder)],
      }, undefined, true);
      ctx.announceSurfacedSession(row);
      if (!listedSummaries.some((heldRow) => idFor(heldRow.resource) === id)) listedSummaries.push(row);
      return { row, turns };
    };
    const asked = (async (): Promise<Bag[] | undefined> => {
      const found = await catalogueRow(id, askedEpoch);
      // No row is not the same answer as no session: a stored one is read back before saying none.
      const replayed = found === undefined ? await loadUnlisted() : undefined;
      const row = found ?? replayed?.row;
      /*
       * Its config resolved as a created session's, against the folder its
       * choice was made in, as VS Code's host resolves a restored session's
       * with a folder isolation under the values it stored. The tree the
       * record holds says the isolation and the branch it was cut from, and
       * the scope it is charged to is its scope. A session this process holds
       * a config for keeps it.
       * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/agentService.ts#L14877-L14889
       */
      const agent = owners.get(nameOf(id));
      if (row && agent !== undefined && !ctx.decided.has(nameOf(id))) {
        const tree = ctx.kept.worktree?.(id);
        const listed = ctx.wheres.get(nameOf(id))?.[0];
        const scope = ctx.kept.scope(id);
        await ctx.resolveCreatedSessionConfig(
          nameOf(id),
          tree?.repository ?? ctx.kept.workingDirectory?.(id) ?? (listed === undefined ? undefined : localPath(listed)),
          {
            isolation: 'folder',
            ...ctx.storedConfig(agent, id),
            ...(tree === undefined ? {} : { isolation: 'worktree', branch: tree.base }),
            ...(scope === null || scope === undefined ? {} : { scope: scopeName(scope) }),
          },
          ctx.principalFor(ctx.kept.owner(id)),
          true,
        );
      }
      /*
       * A nested session, opened from what this host recorded of it.
       *
       * Its transcript is the inner host's, in the machine, so there are no
       * turns to read here: it opens empty, and the first turn resumes it
       * inside, where the earlier turns are.
       */
      const record = ctx.kept.nested?.(id);
      if (row && record !== undefined && ctx.agents.get(record.provider) !== undefined) {
        titles.set(id, row.title);
        return [];
      }
      const owner = owners.get(nameOf(id));
      /*
       * A row nobody's is read by whichever agent listed the folder, as
       * `recordSeed` reads one: its turns are what a person browses, and a
       * read starts nothing and records no owner (#38259).
       */
      const reader = owner ?? (row === undefined ? undefined : ctx.first);
      if (!row || !reader?.transcript)
        return undefined;
      titles.set(id, row.title);
      const built = replayed?.turns ?? await ctx.transcriptOf(reader, ctx.sessionBackendId(id), launchWorkingDirectory(id), nameOf(id), own);
      if (!built)
        return undefined;
      /*
       * Kept only when it has turns.
       *
       * An empty answer is what a read that failed and a session with nothing
       * in it both look like from this port, and keeping it turns one bad read
       * into a session that draws nothing for the life of this process. The
       * answer is served either way, so a row the catalogue vouches for still
       * opens; what it is not is remembered. A read that did have turns is the
       * large one this cache exists for, and is kept.
       */
      if (built.length > 0)
        history.set(id, built);
      return built;
    })();
    reading.set(id, asked);
    try { return await asked; }
    finally { reading.delete(id); }
  };

  /**
   * A session this host stopped running, its cached turns evicted and its
   * summary held in the listing, as VS Code evicts an idle session's state
   * while its listing goes on carrying it.
   * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/agentService.ts#L11906
   */
  const evictSessionState = (row: Summary): void => {
    const id = idFor(row.resource);
    history.delete(id);
    subHistory.delete(id);
    // Before the first listing there is nothing held to add it to: that
    // listing reads the backend, which lists it.
    if (listingEpoch === 0) return;
    listedSummaries = [...listedSummaries.filter((one) => idFor(one.resource) !== id), row];
  };

  /**
   * A session the residency let go: its cached turns dropped, and nothing else
   * about its row touched, since a release is not a listing change.
   *
   * A read already out would put back what this drops when it answers, so the
   * drop is asked again once it settles; the caller of that read is answered as
   * promised either way.
   */
  const releasedSessionState = (id: string): void => {
    const forget = (): void => {
      history.delete(id);
      subHistory.delete(id);
    };
    const out = reading.get(id);
    if (out === undefined) forget();
    else void out.catch(() => {}).then(forget);
  };

  /** The chat a session's turns are read into, as `restoreSession` names it. */
  const defaultChat = (id: string): string => ctx.defaultChatFor(nameOf(id));

  /**
   * Whether this host has the session loaded: its turns read, or state held
   * for the session or its default chat.
   *
   * VS Code reads its state manager for the same answer, and what it decides
   * is whether a reload is worth a read of the transcript.
   * https://github.com/microsoft/vscode/blob/ddbdd50a9ed1/src/vs/platform/agentHost/node/agentService.ts#L2600-L2601
   */
  const loaded = (id: string): boolean => {
    const session = nameOf(id);
    return history.has(id) || ctx.stateOf(session) !== undefined || ctx.stateOf(defaultChat(id)) !== undefined;
  };

  /**
   * A loaded session's turns read again, and the turns its default chat holds
   * replaced with them: `chat/truncated` and then `chat/turnsLoaded`, the pair
   * the reference host refreshes a chat's persisted history with.
   * https://github.com/microsoft/vscode/blob/ddbdd50a9ed1/src/vs/platform/agentHost/node/agentService.ts#L2623-L2662
   *
   * Replaced rather than merged, because turns that ran live carry ids this
   * host made and turns rebuilt from storage carry the backend's, so the two
   * sets are not the same conversation.
   *
   * A chat running a turn is not replaced under it: the turn is waited out and
   * the read after it is the one that replaces the turns, so the turn is in
   * them. The wait is not the caller's - the request that asked for the reload
   * is answered, as VS Code answers it, and the replacement lands when the
   * chat is quiet.
   */
  const reloadSession = async (id: string): Promise<Bag[] | undefined> => {
    const session = nameOf(id);
    const chat = defaultChat(id);
    /** The held turns forgotten and read again, so the read asks the backend rather than the cache. */
    const read = async (): Promise<Bag[] | undefined> => {
      // A read already out carries the turns this reload replaces, so it is
      // waited on: the read after it is the one asked again.
      const out = reading.get(id);
      if (out !== undefined) await out.catch(() => {});
      const row = listedSummaries.find((one) => idFor(one.resource) === id);
      if (row === undefined) {
        history.delete(id);
        subHistory.delete(id);
      }
      else evictSessionState(row);
      return await restoreSession(id);
    };
    /** The read turns put in the chat's held state, with each worker linked from the call that ran it. */
    const replace = async (turns: Bag[] | undefined): Promise<Bag[] | undefined> => {
      if (turns === undefined || ctx.stateOf(chat) === undefined) return turns;
      const owner = owners.get(session);
      const workers = owner === undefined ? [] : await restoredSubagents(id, owner, turns as unknown as WireTurn<Turn>[]);
      ctx.forgetWorkingDirectories(chat);
      ctx.dispatch(chat, { type: 'chat/truncated' });
      ctx.dispatch(chat, {
        type: 'chat/turnsLoaded',
        turns: ctx.withSender(session, ctx.stampedCalls(session, chat, linkedTurns(session, turns, workers))),
      });
      return turns;
    };
    const turnRunning = (): boolean => {
      const state = ctx.stateOf(chat);
      return state !== undefined && state.activeTurn !== undefined && state.activeTurn !== null;
    };
    if (!turnRunning()) return await replace(await read());
    const ended = new Promise<void>((resolve) => {
      const ask = (): void => {
        if (!turnRunning()) resolve();
        else setTimeout(ask, TURN_ENDED_POLL_MS).unref?.();
      };
      setTimeout(ask, TURN_ENDED_POLL_MS).unref?.();
    });
    void ended.then(async () => await replace(await read())).catch((error: unknown) => {
      ctx.log.warn(`could not read ${session} again: ${error instanceof Error ? error.message : String(error)}`);
    });
    return undefined;
  };

  /**
   * A listed row nobody's, adopted by the agent its opening caller names.
   *
   * Read here because this is where the held summaries are: the row is
   * replaced by the one the catalogue registers for the adopting agent, so the
   * listing, the session's state and every later open answer with one name,
   * one owner and one provider.
   *
   * #38259 (@dev/review2): the held listing is put back with the catalogue's
   * record when the caller's open refuses, so a listing taken between the
   * claim and its undo answers with the row nobody's.
   */
  const adoptListed = (id: string, agent: Agent): (() => void) | undefined => {
    const row = listedSummaries.find((one) => idFor(one.resource) === id);
    const adopted = row === undefined ? undefined : ctx.adoptListedSession(id, agent, row);
    if (adopted === undefined) return undefined;
    const before = listedSummaries;
    listedSummaries = [...listedSummaries.filter((one) => idFor(one.resource) !== id), adopted.summary];
    ctx.announceSurfacedSession(adopted.summary);
    return () => {
      adopted.undo();
      listedSummaries = before;
    };
  };

  return {
    history, subHistory, titles, restoredSubagents, launchWorkingDirectory, restoredParentChat, linkedTurns, refresh,
    listedSessions, restoreSession, loaded, reloadSession, removeListedSession, evictSessionState, releasedSessionState,
    adoptListed,
    catalogueRow: (id) => catalogueRow(id, listingEpoch),
  };
}
