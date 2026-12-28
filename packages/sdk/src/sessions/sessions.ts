/** The two `SessionStore` implementations: one that forgets, one that does not. */

import { createHash } from 'node:crypto';
import { existsSync, fstatSync, lstatSync, mkdirSync, realpathSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { tryAcquireFlock } from '@bearly/flock';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { readJson, writeJsonAtomic } from '../utils/jsonfile.js';
import { asCreatedBy, asMultiRoot, asOrigin } from './remotesession.js';
import { uriFor } from './catalog.js';
import { getCanonicalOpaqueChatUuid, isUUID } from '../vscode/chatid.js';
import type { Scope } from '../usage/scopes.js';
import type { ChangesSummary } from '../types/changes.js';
import type { AutomationOrigin, CreatedBy, MultiRoot, NestedRecord, ProfileHandoffCheckpoint, ProfileHandoffInput, QueuedInputs, PullRequestBaseline, RemoteOrigin, SessionCreation, SessionStore, StoredChat, StoredWorktree } from '../types/sessions.js';
import type { Owner } from '../types/usage.js';
import { isRecord, ownerOf } from '../utils/values.js';

const joinedSessionIds = new WeakMap<SessionStore, string>();
export const joinedSessionId = (store: SessionStore): string | undefined => joinedSessionIds.get(store);

/**
 * What the file store needs beyond the port.
 *
 * The port answers one chat at a time, which is what a caller asks. Writing
 * the whole slot down needs them all, and that is the one question only the
 * store that holds them can answer.
 */
interface Held {
  chatTitlesOf(id: string): Record<string, string> | undefined;
  sendersOf(id: string): Record<string, Owner> | undefined;
  parent(id: string): string | undefined;
  setParent(id: string, value: string | undefined): void;
  rootOf(id: string): string;
  depthOf(id: string): number;
  nested(id: string): NestedRecord | undefined;
  setNested(id: string, value: NestedRecord | undefined): void;
  nestedSessions(): [string, NestedRecord][];
  /** Every session with a recorded folder, by id, and the folder it ran in. */
  recordedFolders(): [string, string][];
  workingDirectory(id: string): string | undefined;
  setWorkingDirectory(id: string, value: string | undefined): void;
  worktree(id: string): StoredWorktree | undefined;
  setWorktree(id: string, value: StoredWorktree | undefined): void;
  baseRef(id: string, chat?: string): string | undefined;
  setBaseRef(id: string, chat: string | undefined, value: string | undefined): void;
  keeps(id: string): Record<string, string> | undefined;
  setKeeps(id: string, value: Record<string, string> | undefined): void;
  additionalWorktrees(id: string): StoredWorktree[];
  setAdditionalWorktrees(id: string, value: StoredWorktree[]): void;
  autoArchivedAt(id: string): string | undefined;
  setAutoArchivedAt(id: string, value: string | undefined): void;
  /** Everything held about one session, in the file's field order, or nothing where nothing is. */
  rowOf(id: string): Row | undefined;
}

/**
 * What a host keeps about its sessions, for as long as the process runs.
 *
 * The default, and the right one for a host embedded in something that has its
 * own place to put this, or for a test. One row per session in a `Map`, so a
 * restart returns every archived session to the catalogue and marks every read
 * one unread - which is a real answer for a host that was never meant to
 * outlive the thing that started it, and the wrong one for a daemon.
 *
 * A row is held only while it says something: a field handed the value that
 * means nothing goes, and a row left with every field gone is not a row at all.
 * So what is held is the sessions something was recorded for, and `prune` sees
 * those and no id that was merely asked about.
 */
export function memorySessions(): SessionStore & Held {
  const rows = new Map<string, Row>();
  /*
   * The ids somebody unlisted, which no row holds: unlisting is what drops the
   * row, so the mark has to outlive it. See `SessionStore.mark`.
   */
  const unlistedIds = new Set<string>();

  /**
   * Apply one change to a session's row, keeping it only while it still says
   * something.
   *
   * The one place a row is written, so every setter forgets a field the same
   * way: by handing `patch` the value that means nothing, which the setter has
   * already turned into the field's absence.
   */
  const patch = (id: string, change: Partial<Row>): void => {
    const held: Row = { ...rows.get(id), ...change };
    if (empty(held)) rows.delete(id);
    else rows.set(id, held);
  };

  /**
   * The top of a session's tree and how far under it the session sits.
   *
   * Walked up the parent links, which is all a tree is here: the `create` tool
   * writes the session it made a child of, and nothing else writes one. A
   * session nothing started is its own root at depth 0.
   *
   * The walk carries what it has seen, because a file edited by hand can hold
   * a loop - a session whose parent is its own descendant - and a walk that
   * trusted the links would never end. A loop stops at the link it would
   * repeat and calls that session the root, which is the answer that keeps the
   * question answerable rather than the answer that is true of a tree.
   */
  const treeOf = (id: string): { root: string; depth: number } => {
    const seen = new Set<string>([id]);
    let at = id;
    let depth = 0;
    for (;;) {
      const up = rows.get(at)?.parent;
      if (up === undefined || up === '' || seen.has(up)) return { root: at, depth };
      seen.add(up);
      at = up;
      depth += 1;
    }
  };

  return {
    creation: (id) => rows.get(id)?.creation,
    setCreation: (id, value) => { patch(id, { creation: value === undefined ? undefined : structuredClone(value) }); },
    commit: async () => {},
    flags: (id) => rows.get(id)?.flags ?? 0,
    setFlags: (id, value) => { patch(id, { flags: value === 0 ? undefined : value }); },
    config: (id) => rows.get(id)?.config,
    setConfig: (id, values) => { patch(id, { config: values }); },
    scope: (id) => rows.get(id)?.scope,
    setScope: (id, value) => { patch(id, { scope: value }); },
    owner: (id) => rows.get(id)?.owner,
    setOwner: (id, value) => { patch(id, { owner: value }); },
    sender: (id, turnId) => rows.get(id)?.senders?.get(turnId),
    setSender: (id, turnId, value) => {
      // Copied rather than edited in place, because the row is replaced whole:
      // the map a row holds is never written to after it is put there.
      const held = new Map(rows.get(id)?.senders);
      if (value === undefined) held.delete(turnId);
      else held.set(turnId, value);
      patch(id, { senders: held.size === 0 ? undefined : held });
    },
    provider: (id) => rows.get(id)?.provider,
    setProvider: (id, value) => { patch(id, { provider: value }); },
    uri: (id) => rows.get(id)?.uri,
    setUri: (id, value) => { patch(id, { uri: value === '' ? undefined : value }); },
    tools: (id) => rows.get(id)?.tools,
    // An empty list is held as that absence: a session that asked for no opt-in
    // tool is one nothing was recorded for, the way an empty chat list is.
    setTools: (id, value) => { patch(id, { tools: value === undefined || value.length === 0 ? undefined : [...value] }); },
    trustedFolder: (id) => rows.get(id)?.trustedFolder,
    setTrustedFolder: (id, value) => { patch(id, { trustedFolder: value === '' ? undefined : value }); },
    ownScratchFolder: (id) => rows.get(id)?.ownScratchFolder,
    setOwnScratchFolder: (id, value) => { patch(id, { ownScratchFolder: value === '' ? undefined : value }); },
    writesOnlyIn: (id) => rows.get(id)?.writesOnlyIn,
    setWritesOnlyIn: (id, value) => { patch(id, { writesOnlyIn: value === '' ? undefined : value }); },
    actsFor: (id) => rows.get(id)?.actsFor,
    setActsFor: (id, value) => { patch(id, { actsFor: value }); },
    participant: (id) => rows.get(id)?.participant,
    setParticipant: (id, value) => { patch(id, { participant: value }); },
    // Only the `false` a request asked for is held: absent is the default, and
    // a `true` written down would be a session nothing can tell from one that
    // never said.
    userSettings: (id) => rows.get(id)?.userSettings,
    setUserSettings: (id, value) => { patch(id, { userSettings: value === true ? undefined : value }); },
    // Only the `true` of a session opened and not adopted is held: absent is
    // every session this host made.
    external: (id) => rows.get(id)?.external,
    setExternal: (id, value) => { patch(id, { external: value === true ? true : undefined }); },
    parent: (id) => rows.get(id)?.parent,
    setParent: (id, value) => { patch(id, { parent: value }); },
    rootOf: (id) => treeOf(id).root,
    depthOf: (id) => treeOf(id).depth,
    nested: (id) => rows.get(id)?.nested,
    setNested: (id, value) => { patch(id, { nested: value }); },
    remoteOrigin: (id) => rows.get(id)?.remoteOrigin,
    setRemoteOrigin: (id, value) => { patch(id, { remoteOrigin: value }); },
    createdBy: (id) => rows.get(id)?.createdBy,
    setCreatedBy: (id, value) => { patch(id, { createdBy: value }); },
    automationOrigin: (id) => rows.get(id)?.automationOrigin,
    setAutomationOrigin: (id, value) => { patch(id, { automationOrigin: value }); },
    multiRoot: (id) => rows.get(id)?.multiRoot,
    setMultiRoot: (id, value) => { patch(id, { multiRoot: value }); },
    worktree: (id) => rows.get(id)?.worktree,
    setWorktree: (id, value) => { patch(id, { worktree: value }); },
    baseRef: (id, chat) => (chat === undefined ? rows.get(id)?.baseRef : rows.get(id)?.chatBaseRefs?.get(chat)),
    setBaseRef: (id, chat, value) => {
      // By chat where one is named, else by session: the two are different
      // answers, a chat's own base winning over the session's for that chat.
      if (chat !== undefined) {
        const held = new Map(rows.get(id)?.chatBaseRefs);
        if (value === undefined) held.delete(chat);
        else held.set(chat, value);
        patch(id, { chatBaseRefs: held.size === 0 ? undefined : held });
        return;
      }
      patch(id, { baseRef: value === '' ? undefined : value });
    },
    keeps: (id) => rows.get(id)?.keeps,
    setKeeps: (id, value) => { patch(id, { keeps: value === undefined || Object.keys(value).length === 0 ? undefined : value }); },
    additionalWorktrees: (id) => rows.get(id)?.additionalWorktrees ?? [],
    setAdditionalWorktrees: (id, value) => { patch(id, { additionalWorktrees: value.length === 0 ? undefined : value }); },
    autoArchivedAt: (id) => rows.get(id)?.autoArchivedAt,
    setAutoArchivedAt: (id, value) => { patch(id, { autoArchivedAt: value === '' ? undefined : value }); },
    archivedAt: (id, chat) => (chat === undefined ? rows.get(id)?.archivedAt : rows.get(id)?.chatArchivedAt?.get(chat)),
    setArchivedAt: (id, chat, value) => {
      if (chat === undefined) {
        patch(id, { archivedAt: value === '' ? undefined : value });
        return;
      }
      const held = new Map(rows.get(id)?.chatArchivedAt);
      if (value === undefined) held.delete(chat);
      else held.set(chat, value);
      patch(id, { chatArchivedAt: held.size === 0 ? undefined : held });
    },
    workingDirectory: (id) => rows.get(id)?.workingDirectory,
    setWorkingDirectory: (id, value) => { patch(id, { workingDirectory: value === '' ? undefined : value }); },
    changes: (id) => rows.get(id)?.changes,
    setChanges: (id, value) => { patch(id, { changes: value }); },
    nestedSessions: () => [...rows.entries()]
      .flatMap(([id, held]) => held.nested === undefined ? [] : [[id, held.nested] as [string, NestedRecord]]),
    // A session whose record names no folder is left out: a folder is where a
    // listing would ask a backend to look, and there is none to name.
    recordedFolders: () => [...rows.entries()]
      .flatMap(([id, held]) => held.workingDirectory === undefined ? [] : [[id, held.workingDirectory] as [string, string]]),
    artifacts: (id) => rows.get(id)?.artifacts,
    setArtifacts: (id, values) => { patch(id, { artifacts: values.length === 0 ? undefined : values }); },
    pullRequests: (id) => rows.get(id)?.pullRequests,
    // An all-empty pair is still a baseline, so it is kept rather than dropped.
    setPullRequests: (id, value) => { patch(id, { pullRequests: value }); },
    customTitle: (id) => rows.get(id)?.customTitle,
    setCustomTitle: (id, value) => { patch(id, { customTitle: value }); },
    chatTitle: (id, chatUri) => rows.get(id)?.chatTitles?.get(chatUri),
    setChatTitle: (id, chatUri, title) => {
      const held = new Map(rows.get(id)?.chatTitles);
      if (title === '') held.delete(chatUri);
      else held.set(chatUri, title);
      patch(id, { chatTitles: held.size === 0 ? undefined : held });
    },
    chatFlags: (id, chatUri) => rows.get(id)?.chatFlags?.get(chatUri) ?? 0,
    setChatFlags: (id, chatUri, value) => {
      const held = new Map(rows.get(id)?.chatFlags);
      // A chat with no bit set is a chat nothing was recorded for, the way a
      // session's own flags are: the map holds the chats that have one.
      if (value === 0) held.delete(chatUri);
      else held.set(chatUri, value);
      patch(id, { chatFlags: held.size === 0 ? undefined : held });
    },
    chatChanges: (id, chatUri) => rows.get(id)?.chatChanges?.get(chatUri),
    setChatChanges: (id, chatUri, value) => {
      const held = new Map(rows.get(id)?.chatChanges);
      if (value === undefined) held.delete(chatUri);
      else held.set(chatUri, value);
      patch(id, { chatChanges: held.size === 0 ? undefined : held });
    },
    chatDraft: (id, chatUri) => rows.get(id)?.chatDrafts?.get(chatUri),
    setChatDraft: (id, chatUri, draft) => {
      const held = new Map(rows.get(id)?.chatDrafts);
      if (draft === undefined) held.delete(chatUri);
      else held.set(chatUri, draft);
      patch(id, { chatDrafts: held.size === 0 ? undefined : held });
    },
    annotations: (id) => rows.get(id)?.annotations,
    setAnnotations: (id, value) => { patch(id, { annotations: value }); },
    flush: () => {},
    profileHandoff: (id) => rows.get(id)?.profileHandoff,
    setProfileHandoff: (id, value) => { patch(id, { profileHandoff: value }); },
    queuedInputs: (id) => rows.get(id)?.queued,
    setQueuedInputs: (id, value) => { patch(id, { queued: value === undefined || value.length === 0 ? undefined : value }); },
    chats: (id) => rows.get(id)?.chats ?? [],
    // An empty list is held as that absence, the way an empty artifact list is:
    // a session with no chat left is a session nothing was recorded for.
    setChats: (id, list) => { patch(id, { chats: list.length === 0 ? undefined : [...list] }); },
    moveChat: (from, to, uri, turns) => {
      /*
       * The moving chat's own record, read before either row is written: its
       * entry on the source's list, the title it was given, its draft, its
       * counts and the senders of the turns it owns. A row is replaced whole,
       * so both rows are built from what is read here.
       */
      const source = rows.get(from);
      const chat = (source?.chats ?? []).find((one) => one.uri === uri);
      const titles = new Map(source?.chatTitles);
      const title = titles.get(uri);
      titles.delete(uri);
      const drafts = new Map(source?.chatDrafts);
      const draft = drafts.get(uri);
      drafts.delete(uri);
      const counted = new Map(source?.chatChanges);
      const counts = counted.get(uri);
      counted.delete(uri);
      const senders = new Map(source?.senders);
      const ours = new Map<string, Owner>();
      for (const turn of turns) {
        const who = senders.get(turn);
        if (who === undefined) continue;
        ours.set(turn, who);
        senders.delete(turn);
      }
      const left = (source?.chats ?? []).filter((one) => one.uri !== uri);
      patch(from, {
        chats: left.length === 0 ? undefined : left,
        chatTitles: titles.size === 0 ? undefined : titles,
        chatDrafts: drafts.size === 0 ? undefined : drafts,
        chatChanges: counted.size === 0 ? undefined : counted,
        senders: senders.size === 0 ? undefined : senders,
      });
      /*
       * And onto the destination, as one write: the entry appended to its list,
       * the senders its turns name, the title, the draft and the counts. Only
       * the fields this move changes are handed over, so a `chatTitles` map
       * the destination already has is not replaced by a copy of itself.
       *
       * The entry is copied, because a read answers with the store's own
       * objects and this one is about to be written into another row.
       */
      const target = rows.get(to);
      const list = [...(target?.chats ?? [])];
      if (chat !== undefined) list.push({ ...chat, ...(from === to ? {} : { sessionConversation: false }) });
      const theirs = new Map(target?.senders);
      for (const [turn, who] of ours) theirs.set(turn, who);
      const named = new Map(target?.chatTitles);
      if (title !== undefined) named.set(uri, title);
      const typed = new Map(target?.chatDrafts);
      if (draft !== undefined) typed.set(uri, draft);
      const totals = new Map(target?.chatChanges);
      if (counts !== undefined) totals.set(uri, counts);
      patch(to, {
        chats: list.length === 0 ? undefined : list,
        ...(ours.size === 0 ? {} : { senders: theirs }),
        ...(title === undefined ? {} : { chatTitles: named }),
        ...(draft === undefined ? {} : { chatDrafts: typed }),
        ...(counts === undefined ? {} : { chatChanges: totals }),
      });
    },
    // A row is held only while it says something, so this is the sessions
    // something was recorded for and no id that was merely asked about.
    sessions: () => [...rows.keys()],
    chatTitlesOf: (id) => {
      const held = rows.get(id)?.chatTitles;
      return held === undefined ? undefined : Object.fromEntries(held);
    },
    sendersOf: (id) => {
      const held = rows.get(id)?.senders;
      return held === undefined ? undefined : Object.fromEntries(held);
    },
    rowOf: (id) => {
      const held = rows.get(id);
      if (held === undefined) return undefined;
      // Written in the field order the file has always used, so a row read back
      // and written again is the same bytes.
      return {
        ...(held.creation === undefined ? {} : { creation: held.creation }),
        ...(held.flags === undefined ? {} : { flags: held.flags }),
        ...(held.config === undefined ? {} : { config: held.config }),
        ...(held.scope === undefined ? {} : { scope: held.scope }),
        ...(held.owner === undefined ? {} : { owner: held.owner }),
        ...(held.senders === undefined ? {} : { senders: held.senders }),
        ...(held.provider === undefined ? {} : { provider: held.provider }),
        ...(held.uri === undefined ? {} : { uri: held.uri }),
        ...(held.tools === undefined ? {} : { tools: held.tools }),
        ...(held.trustedFolder === undefined ? {} : { trustedFolder: held.trustedFolder }),
        ...(held.ownScratchFolder === undefined ? {} : { ownScratchFolder: held.ownScratchFolder }),
        ...(held.writesOnlyIn === undefined ? {} : { writesOnlyIn: held.writesOnlyIn }),
        ...(held.actsFor === undefined ? {} : { actsFor: held.actsFor }),
        ...(held.participant === undefined ? {} : { participant: held.participant }),
        ...(held.userSettings === undefined ? {} : { userSettings: held.userSettings }),
        ...(held.external === undefined ? {} : { external: held.external }),
        ...(held.artifacts === undefined ? {} : { artifacts: held.artifacts }),
        ...(held.pullRequests === undefined ? {} : { pullRequests: held.pullRequests }),
        ...(held.customTitle === undefined ? {} : { customTitle: held.customTitle }),
        ...(held.chatTitles === undefined ? {} : { chatTitles: held.chatTitles }),
        ...(held.chatFlags === undefined ? {} : { chatFlags: held.chatFlags }),
        ...(held.chatChanges === undefined ? {} : { chatChanges: held.chatChanges }),
        ...(held.chatDrafts === undefined ? {} : { chatDrafts: held.chatDrafts }),
        ...(held.annotations === undefined ? {} : { annotations: held.annotations }),
        ...(held.parent === undefined ? {} : { parent: held.parent }),
        ...(held.nested === undefined ? {} : { nested: held.nested }),
        ...(held.chats === undefined ? {} : { chats: held.chats }),
        ...(held.profileHandoff === undefined ? {} : { profileHandoff: held.profileHandoff }),
        ...(held.queued === undefined ? {} : { queued: held.queued }),
        ...(held.remoteOrigin === undefined ? {} : { remoteOrigin: held.remoteOrigin }),
        ...(held.createdBy === undefined ? {} : { createdBy: held.createdBy }),
        ...(held.automationOrigin === undefined ? {} : { automationOrigin: held.automationOrigin }),
        ...(held.multiRoot === undefined ? {} : { multiRoot: held.multiRoot }),
        ...(held.workingDirectory === undefined ? {} : { workingDirectory: held.workingDirectory }),
        ...(held.worktree === undefined ? {} : { worktree: held.worktree }),
        ...(held.baseRef === undefined ? {} : { baseRef: held.baseRef }),
        ...(held.chatBaseRefs === undefined ? {} : { chatBaseRefs: held.chatBaseRefs }),
        ...(held.additionalWorktrees === undefined ? {} : { additionalWorktrees: held.additionalWorktrees }),
        ...(held.autoArchivedAt === undefined ? {} : { autoArchivedAt: held.autoArchivedAt }),
        ...(held.archivedAt === undefined ? {} : { archivedAt: held.archivedAt }),
        ...(held.chatArchivedAt === undefined ? {} : { chatArchivedAt: held.chatArchivedAt }),
        ...(held.changes === undefined ? {} : { changes: held.changes }),
      };
    },
    forget: (id) => { rows.delete(id); },
    // A mark is not a row: it says what must not be listed, and it outlives
    // the row it was made for. Held apart from `rows` for that reason, so a
    // forget does not take it and no setter can write it into a file.
    mark: (ids) => { for (const id of ids) if (id !== '') unlistedIds.add(id); },
    marked: (id) => unlistedIds.has(id),
    unmark: (id) => { unlistedIds.delete(id); },
    prune: (gone) => {
      // One id per row, since a session is remembered under whichever of the
      // row's fields was written last and nothing else names it.
      for (const id of [...rows.keys()]) {
        if (gone(id)) rows.delete(id);
      }
    },
  };
}

export interface FileSessionOptions {
  /**
   * Where to keep them: a directory holding one file per session.
   *
   * A path rather than a directory this module picks, and the caller's decision
   * rather than this module's: where a daemon's state belongs is a daemon's
   * question, and a library that reached for `$XDG_STATE_HOME` would be
   * answering it for a host embedded in an editor too.
   */
  dir: string;
  /** A joined child keeps its session beneath this store, scoped by hub and inner session. */
  joined?: { hostId: string; innerId: string };
  /** The pre-directory store to check for an unmigrated joined session. */
  legacyFile?: string;
  /** Somewhere to say that it could not be read or written. */
  onProblem?(message: string): void;
  /**
   * The folder this store moves with, where it has one.
   *
   * A session's working directory inside it is written relative to it, as
   * `./work/one`, and read back against wherever the folder is now, so the
   * folder can be moved or copied and its sessions still find their work. A
   * row written before this one, with the folder's absolute path, is read as
   * it is and written again relative. A working directory outside it is kept
   * absolute: that is the session's own setting, not this folder's.
   */
  root?: string;
}

/** A working directory as a row keeps it: relative to the root when it is inside it. */
const storedDirectory = (root: string | undefined, path: string): string => {
  if (root === undefined || !isAbsolute(path)) return path;
  const inside = relative(root, path);
  if (inside === '') return '.';
  // Above the root is `..` itself or `..` and a separator; a folder inside it may be called `..x`.
  if (inside === '..' || inside.startsWith(`..${sep}`) || isAbsolute(inside)) return path;
  return `.${sep}${inside}`;
};

/** A working directory as a row keeps it, back to a path: a relative one is read against the root. */
const liveDirectory = (root: string | undefined, stored: string): string =>
  root === undefined || isAbsolute(stored) ? stored : resolve(root, stored);

/**
 * A nested session's record as the file wrote it, or nothing when it is not
 * one: every field a listing reads must be there with its type, and anything
 * else is ignored rather than guessed at.
 */
const nestedOf = (value: unknown): NestedRecord | undefined => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
  const held = value as Partial<Record<keyof NestedRecord, unknown>>;
  const text = (one: unknown): one is string => typeof one === 'string' && one !== '';
  if (!text(held.provider) || !text(held.machine) || !text(held.inner) || typeof held.title !== 'string'
    || !text(held.createdAt) || !text(held.modifiedAt) || !Array.isArray(held.workingDirectories)) return undefined;
  return {
    provider: held.provider,
    machine: held.machine,
    inner: held.inner,
    title: held.title,
    createdAt: held.createdAt,
    modifiedAt: held.modifiedAt,
    workingDirectories: held.workingDirectories.filter((one): one is string => typeof one === 'string'),
  };
};

/**
 * A session's automation origin as the file wrote it, or nothing where it is
 * not one: the one kind an origin has here, and the automation and the run as
 * strings. Anything else is ignored rather than guessed at, since a summary
 * names what this says.
 */
const automationOriginOf = (value: unknown): AutomationOrigin | undefined => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
  const held = value as { kind?: unknown; automation?: unknown; run?: unknown; purpose?: unknown };
  if (held.kind !== 'automation' || typeof held.automation !== 'string' || typeof held.run !== 'string') return undefined;
  return {
    kind: 'automation',
    automation: held.automation,
    run: held.run,
    ...(held.purpose === 'scheduledChat' ? { purpose: 'scheduledChat' } : {}),
  };
};

/**
 * A session's worktree as the file wrote it, or nothing when it is not one:
 * the repository, the path and the base as non-empty strings, and a branch
 * that is one too where it is there at all. Anything else is ignored rather
 * than guessed at, since this record decides which tree a host takes away.
 * A `commit` is read back only as a full commit: it says where the counts
 * start, so a half-written one is dropped and the base's name answers instead.
 */
const worktreeOf = (value: unknown): StoredWorktree | undefined => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
  const held = value as Partial<Record<keyof StoredWorktree, unknown>>;
  const text = (one: unknown): one is string => typeof one === 'string' && one !== '';
  if (!text(held.repository) || !text(held.path) || !text(held.base)) return undefined;
  if (held.branch !== undefined && !text(held.branch)) return undefined;
  const commit = typeof held.commit === 'string' && /^[0-9a-f]{40}$/i.test(held.commit) ? held.commit : undefined;
  const baseRef = typeof held.baseRef === 'string' && held.baseRef !== '' ? held.baseRef : undefined;
  return {
    repository: held.repository,
    path: held.path,
    base: held.base,
    ...(held.branch === undefined ? {} : { branch: held.branch }),
    ...(commit === undefined ? {} : { commit }),
    ...(baseRef === undefined ? {} : { baseRef }),
  };
};

/**
 * A creation as a file holds it, or nothing where it is not one.
 *
 * A row whose creation this cannot read is damaged as a whole, because a
 * creation guessed at could make a second session or send a first prompt twice.
 * Fork (#38120, @dev/6 adc64b0b): a resume hands the captured plugins and the model
 * config to the launch as they were stored, so their whole shape is checked here;
 * a malformed plugin or a nested config value damages the row.
 */
const creationOf = (value: unknown): SessionCreation | undefined => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
  const held = value as Partial<SessionCreation>;
  if (Object.keys(value).some((key) => !['phase', 'initialPrompt', 'instructions', 'customizations', 'model', 'prompt'].includes(key))) return undefined;
  if (!['reserved', 'admitted', 'complete'].includes(held.phase as string)
    || !['none', 'pending', 'admitted', 'settled'].includes(held.initialPrompt as string)
    || (held.prompt !== undefined && typeof held.prompt !== 'string')
    || (held.instructions !== undefined && (!Array.isArray(held.instructions) || held.instructions.some((one) => typeof one !== 'string')))) return undefined;
  if (held.customizations !== undefined && (!Array.isArray(held.customizations) || held.customizations.some((one) =>
    typeof one !== 'object' || one === null || one.type !== 'plugin' || typeof one.id !== 'string'
    || typeof one.uri !== 'string' || typeof one.name !== 'string' || one.load?.kind !== 'loaded'
    || Object.keys(one).some((key) => !['type', 'id', 'uri', 'name', 'load'].includes(key))
    || Object.keys(one.load).some((key) => key !== 'kind')))) return undefined;
  if (held.model !== undefined) {
    const model = held.model;
    if (typeof model !== 'object' || model === null || Array.isArray(model) || typeof model.id !== 'string'
      || Object.keys(model).some((key) => key !== 'id' && key !== 'config')) return undefined;
    if (model.config !== undefined && (typeof model.config !== 'object' || model.config === null || Array.isArray(model.config)
      || Object.values(model.config).some((one) => one !== null && typeof one !== 'string' && typeof one !== 'boolean'
        && !(typeof one === 'number' && Number.isFinite(one))))) return undefined;
  }
  return value as SessionCreation;
};

/**
 * A session's own counts as the file wrote them, or nothing where it wrote
 * none.
 *
 * A count is a number or it is not there at all: anything else is ignored
 * rather than guessed at, as every other field of a row is. An object with
 * nothing countable in it is not a summary, so a row written by something that
 * meant something else reads as a session whose counts were never read.
 */
const countsOf = (value: unknown): ChangesSummary | undefined => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
  const held = value as ChangesSummary;
  const count = (one: unknown): number | undefined => (typeof one === 'number' && Number.isFinite(one) ? one : undefined);
  const files = count(held.files);
  const additions = count(held.additions);
  const deletions = count(held.deletions);
  if (files === undefined && additions === undefined && deletions === undefined) return undefined;
  return {
    ...(files === undefined ? {} : { files }),
    ...(additions === undefined ? {} : { additions }),
    ...(deletions === undefined ? {} : { deletions }),
  };
};

/** A chat's wake as the file wrote it, or nothing where it is not one. */
const wakeOf = (value: unknown): { wake: NonNullable<StoredChat['wake']> } | undefined => {
  if (typeof value !== 'object' || value === null) return undefined;
  const held = value as { at?: unknown; prompt?: unknown; sender?: unknown };
  if (typeof held.at !== 'number' || !Number.isFinite(held.at) || typeof held.prompt !== 'string') return undefined;
  // The person is carried only where the file wrote one: a wake from before
  // there was a person to write keeps none, which is the same nobody a wake
  // the agent asked for outside a turn has.
  const sender = ownerOf(held.sender);
  return { wake: { at: held.at, prompt: held.prompt, ...(sender === undefined ? {} : { sender }) } };
};

/**
 * A session's chats as the file wrote them, or nothing where the field is not
 * a list of chats at all.
 *
 * An entry is kept when it names a URI and a backend id, which are the two
 * things a rebuild reads; anything else about one is carried only if it has
 * the shape this version wrote. A field that is not a list is the absence of
 * one rather than a reason to refuse the row, so a row holding anything else
 * there loads as a session with no chat recorded.
 */
const chatsOf = (value: unknown): StoredChat[] | undefined => {
  if (!Array.isArray(value)) return undefined;
  const text = (one: unknown): one is string => typeof one === 'string' && one !== '';
  return value.flatMap((one): StoredChat[] => {
    if (typeof one !== 'object' || one === null || Array.isArray(one)) return [];
    const held = one as Partial<Record<keyof StoredChat, unknown>>;
    if (!text(held.uri) || typeof held.backendId !== 'string') return [];
    const origin = held.origin;
    const config = held.config;
    const configValues = held.configValues;
    return [{
      uri: held.uri,
      backendId: held.backendId,
      ...(typeof held.sessionConversation === 'boolean' ? { sessionConversation: held.sessionConversation } : {}),
      ...(typeof held.neverSpoken === 'boolean' ? { neverSpoken: held.neverSpoken } : {}),
      ...(text(held.provider) ? { provider: held.provider } : {}),
      ...(typeof config === 'object' && config !== null && !Array.isArray(config)
        ? { config: config as Record<string, unknown> }
        : {}),
      ...(typeof configValues === 'object' && configValues !== null && !Array.isArray(configValues)
        ? { configValues: configValues as Record<string, unknown> }
        : {}),
      ...(Array.isArray(held.workingDirectories) && held.workingDirectories.every(text) && held.workingDirectories.length > 0
        ? { workingDirectories: [...held.workingDirectories] as string[] }
        : {}),
      ...(typeof held.title === 'string' ? { title: held.title } : {}),
      ...(typeof origin === 'object' && origin !== null && !Array.isArray(origin)
        ? { origin: origin as Record<string, unknown> }
        : {}),
      ...(held.withoutSourceContext === true ? { withoutSourceContext: true } : {}),
      ...(held.interactivity === 'full' || held.interactivity === 'read-only' || held.interactivity === 'hidden'
        ? { interactivity: held.interactivity }
        : {}),
      ...(Array.isArray(held.tools) && held.tools.every((name) => typeof name === 'string') && held.tools.length > 0
        ? { tools: [...held.tools] as string[] }
        : {}),
      ...(text(held.plugin) ? { plugin: held.plugin } : {}),
      ...(held.default === true ? { default: true } : {}),
      ...(held.closed === true ? { closed: true } : {}),
      ...(wakeOf(held.wake) ?? {}),
    }];
  });
};

/**
 * Everything a host holds about one session, as the store holds it.
 *
 * A field is absent where nothing was recorded for it, which is the whole of
 * what "unset" means here: the two that are answered with an empty value rather
 * than an absence - the flags, and the artifacts - are held as that absence as
 * well, so a row with nothing set is a row that is not there.
 *
 * Each field carries `undefined` in its type because that is what a setter
 * hands over to clear it, and nothing else in the store ever writes a row.
 */
/** Reject a malformed checkpoint as a unit. Keeping only the readable messages would lose custody. */
const profileHandoffOf = (value: unknown): ProfileHandoffCheckpoint | undefined => {
  const text = (one: unknown): one is string => typeof one === 'string' && one !== '';
  if (!isRecord(value) || !text(value.id) || !text(value.provider) || !Array.isArray(value.chats)) return undefined;
  const chats: ProfileHandoffCheckpoint['chats'][number][] = [];
  const uris = new Set<string>();
  for (const chat of value.chats as unknown[]) {
    if (!isRecord(chat) || !text(chat.uri) || uris.has(chat.uri) || !text(chat.nativeId) || !Array.isArray(chat.pending)) return undefined;
    const pending: ProfileHandoffInput[] = [];
    const ids = new Set<string>();
    for (const input of chat.pending as unknown[]) {
      if (!isRecord(input) || !text(input.id) || ids.has(input.id) || !isRecord(input.message)) return undefined;
      const sender = ownerOf(input.sender);
      const admittedTurnId = input.admittedTurnId;
      if (sender === undefined || (admittedTurnId !== undefined && !text(admittedTurnId))) return undefined;
      pending.push({
        id: input.id, sender, message: input.message,
        ...(admittedTurnId === undefined ? {} : { admittedTurnId }),
      });
      ids.add(input.id);
    }
    chats.push({ uri: chat.uri, nativeId: chat.nativeId, pending });
    uris.add(chat.uri);
  }
  return { id: value.id, provider: value.provider, chats };
};

/** Reject malformed queued inputs as a unit, as a checkpoint is: keeping only the readable ones would lose custody. */
const queuedInputsOf = (value: unknown): QueuedInputs | undefined => {
  if (!Array.isArray(value)) return undefined;
  const checkpoint = profileHandoffOf({
    id: 'queued', provider: 'queued',
    chats: value.map((chat: unknown) => (isRecord(chat) ? { ...chat, nativeId: 'queued' } : chat)),
  });
  return checkpoint?.chats.map(({ uri, pending }) => ({ uri, pending }));
};

interface Row {
  creation?: SessionCreation | undefined;
  flags?: number | undefined;
  config?: Record<string, unknown> | undefined;
  /** `null` is charged to nothing on purpose, which is not the same as never decided. */
  scope?: Scope | null | undefined;
  owner?: Owner | undefined;
  senders?: Map<string, Owner> | undefined;
  provider?: string | undefined;
  /** The name the host holds the session under, when it chose one. */
  uri?: string | undefined;
  /** The opt-in host tools the session's request named, by name. */
  tools?: string[] | undefined;
  /** The one folder the session was started trusted in. */
  trustedFolder?: string | undefined;
  /** The scratch folder the host made for the session, as the real path it had then. */
  ownScratchFolder?: string | undefined;
  /** The one folder every chat of the session may write in. */
  writesOnlyIn?: string | undefined;
  /** The owner a plugin's session acts for, where its plugin named one. */
  actsFor?: Owner | undefined;
  /** The group participant a plugin's session speaks for, `<plugin>:<id>`. */
  participant?: string | undefined;
  /** `false` where the session asked not to load its person's settings. */
  userSettings?: boolean | undefined;
  /** `true` where a backend's session was opened here and not adopted. */
  external?: boolean | undefined;
  artifacts?: Record<string, unknown>[] | undefined;
  pullRequests?: PullRequestBaseline | undefined;
  customTitle?: string | undefined;
  chatTitles?: Map<string, string> | undefined;
  chatFlags?: Map<string, number> | undefined;
  chatChanges?: Map<string, ChangesSummary> | undefined;
  chatDrafts?: Map<string, Record<string, unknown>> | undefined;
  annotations?: Record<string, unknown> | undefined;
  parent?: string | undefined;
  nested?: NestedRecord | undefined;
  chats?: StoredChat[] | undefined;
  profileHandoff?: ProfileHandoffCheckpoint | undefined;
  queued?: QueuedInputs | undefined;
  remoteOrigin?: RemoteOrigin | undefined;
  createdBy?: CreatedBy | undefined;
  automationOrigin?: AutomationOrigin | undefined;
  multiRoot?: MultiRoot | undefined;
  workingDirectory?: string | undefined;
  worktree?: StoredWorktree | undefined;
  /** The base ref a person set for the session, as a full ref. */
  baseRef?: string | undefined;
  /** The base refs a person set for the session's chats, by the chat's URI. */
  chatBaseRefs?: Map<string, string> | undefined;
  /** The contents a person kept, by path from the folder, where there is no git. */
  keeps?: Record<string, string> | undefined;
  additionalWorktrees?: StoredWorktree[] | undefined;
  autoArchivedAt?: string | undefined;
  /** When an archive or restore last moved the session's own time. */
  archivedAt?: string | undefined;
  /** When an archive or restore last moved each of its chats' times, by chat URI. */
  chatArchivedAt?: Map<string, string> | undefined;
  changes?: ChangesSummary | undefined;
}

/**
 * The ids disposed here whose conversations are still in a backend's store.
 *
 * In one file beside the rows rather than a field on a row, because a mark is
 * not a session: it says what a listing must not offer, and it outlives the
 * row it was made for. It is written at once, before that row is forgotten, so
 * a crash between the two does not bring the conversation back.
 */
interface Unlisted {
  version: 1;
  ids: string[];
}

/**
 * Whether a row says nothing at all, and so is not one to keep.
 *
 * The working folder is not counted. It says where a session ran, which is
 * worth keeping for a session something else was recorded for and for no
 * other: a folder alone is a session this host was never told anything about.
 * The URI is not counted for the same reason: a name alone is a session
 * nothing this host ran, and a row with one writes no file.
 */
const empty = (row: Row): boolean =>
  row.creation === undefined && row.flags === undefined && row.config === undefined && row.scope === undefined
  && row.owner === undefined && row.senders === undefined && row.provider === undefined
  && row.tools === undefined && row.trustedFolder === undefined && row.ownScratchFolder === undefined && row.writesOnlyIn === undefined && row.actsFor === undefined && row.participant === undefined && row.userSettings === undefined && row.external === undefined
  && row.artifacts === undefined && row.pullRequests === undefined && row.customTitle === undefined && row.chatTitles === undefined
  && row.chatFlags === undefined && row.chatChanges === undefined && row.chatDrafts === undefined && row.annotations === undefined
  && row.parent === undefined && row.nested === undefined && row.chats === undefined && row.profileHandoff === undefined
  && row.remoteOrigin === undefined && row.createdBy === undefined && row.automationOrigin === undefined && row.multiRoot === undefined
  && row.worktree === undefined && row.baseRef === undefined && row.chatBaseRefs === undefined && row.keeps === undefined
  && row.additionalWorktrees === undefined && row.autoArchivedAt === undefined
  && row.archivedAt === undefined && row.chatArchivedAt === undefined && row.changes === undefined;

/**
 * What is persisted for one session: a `Row` as the file holds it.
 *
 * Versioned, so a later shape can be recognised rather than guessed at, and
 * carrying `id` because a file is opened on its own rather than under the name
 * the store holds it by. The two maps a row keeps are objects here, and the
 * owner is the reference it is spelled as.
 */
interface Saved {
  version: 1;
  id: string;
  /** How far a plugin-started session's creation got. */
  creation?: SessionCreation;
  flags?: number;
  config?: Record<string, unknown>;
  scope?: Scope | null;
  owner?: string;
  senders?: Record<string, string>;
  provider?: string;
  /** The name the host holds the session under, when it chose one. */
  uri?: string;
  /** The opt-in host tools the session's request named, by name. */
  tools?: string[];
  /** The one folder the session was started trusted in. */
  trustedFolder?: string;
  /** The scratch folder the host made for the session, as the real path it had then. */
  ownScratchFolder?: string;
  /** The one folder every chat of the session may write in. */
  writesOnlyIn?: string;
  /** The owner a plugin's session acts for, where its plugin named one. */
  actsFor?: string;
  participant?: string;
  /** `false` where the session asked not to load its person's settings. */
  userSettings?: boolean;
  /** `true` where a backend's session was opened here and not adopted. */
  external?: boolean;
  artifacts?: Record<string, unknown>[];
  pullRequests?: PullRequestBaseline;
  /** The title the session was given, beside each chat's own. */
  customTitle?: string;
  chatTitles?: Record<string, string>;
  /** The read and archived bits of each chat, by the chat's URI. */
  chatFlags?: Record<string, number>;
  /** The counts of each chat's own work, by the chat's URI. */
  chatChanges?: Record<string, ChangesSummary>;
  /** The draft typed into each chat, by the chat's URI. */
  chatDrafts?: Record<string, Record<string, unknown>>;
  /** What clients marked on the session, as the annotations channel holds it. */
  annotations?: Record<string, unknown>;
  /** The id of the session this one was started from, where one did. */
  parent?: string;
  nested?: NestedRecord;
  /** The chats of one session, in the order they were opened. */
  chats?: StoredChat[];
  profileHandoff?: ProfileHandoffCheckpoint;
  queued?: QueuedInputs;
  /** Where this session was sent from, as the window that sent it named it. */
  remoteOrigin?: RemoteOrigin;
  /** The session that made this one, as a window recorded it. */
  createdBy?: CreatedBy;
  /** What started this session, for one an automation began. */
  automationOrigin?: AutomationOrigin;
  /** The multi-root workspace the session was made from, as a window recorded it. */
  multiRoot?: MultiRoot;
  /** The folder the session works in, as a path. */
  workingDirectory?: string;
  /** The worktree this host made for the session. */
  worktree?: StoredWorktree;
  /** The base ref a person set for the session, as a full ref. */
  baseRef?: string;
  /** The base refs a person set for the session's chats, by the chat's URI. */
  chatBaseRefs?: Record<string, string>;
  /** The contents a person kept, by path from the folder, where there is no git. */
  keeps?: Record<string, string>;
  /** The trees the session worked in before a move, kept as its own. */
  additionalWorktrees?: StoredWorktree[];
  /** When the host archived the session because its pull requests were merged. */
  autoArchivedAt?: string;
  /** When an archive or restore last moved the session's own time. */
  archivedAt?: string;
  /** When an archive or restore last moved each chat's time, by the chat's URI. */
  chatArchivedAt?: Record<string, string>;
  /** What this session's own work added and removed, as it was last read. */
  changes?: ChangesSummary;
}

/**
 * An id as the name of the file that holds it, and the name back as an id.
 *
 * An id is an opaque key - anything a backend chose, slashes and colons
 * included - and a file name is not. Percent-encoding is what turns one into the
 * other and reads back as what it was; the id stays the key it always was, and
 * a name this version did not write decodes to nothing worth guessing at.
 */
const fileNameOf = (id: string): string => `${encodeURIComponent(id)}.json`;

/** The folder the sessions' attachments sit under, one folder per session. */
const ATTACHMENTS = 'attachments';

/** The one file beside the rows that holds the ids disposed with no agent. */
const UNLISTED = 'unlisted.json';

/**
 * One session's folder under the attachments root, as a name.
 *
 * An id is an opaque key and a folder name is not. `.` names the folder it is
 * written in, `..` names the one above it, and an empty name names the folder
 * itself: a session called any of the three would keep its attachments among
 * every session's, or beside the sessions directory, where removing it would
 * take the lot. The three are escaped to names no id produces, so a session
 * keeps a folder of its own under the root whatever it is called.
 */
const folderNameOf = (id: string): string => {
  const encoded = encodeURIComponent(id);
  return /^\.{0,2}$/.test(encoded) ? '%2E'.repeat(1 + encoded.length) : encoded;
};

/** Whether a path is inside a folder, and not merely prefixed by its name. */
const below = (root: string, path: string): boolean =>
  path.startsWith(root.endsWith(sep) ? root : `${root}${sep}`);

const idIn = (name: string): string | undefined => {
  try { return decodeURIComponent(name); }
  catch { return undefined; }
};

/**
 * The same store, written down.
 *
 * Composed on `memorySessions` rather than reimplemented, so there is one
 * answer to what a flag is and this file is only the reading and the writing.
 *
 * **One file per session.** What the daemon keeps follows the sessions that
 * exist rather than every session it ever saw: a change writes the one file it
 * belongs to, and a session that goes leaves nothing behind.
 *
 * **Read once, at construction, and synchronously.** Every reader of this is
 * synchronous - a catalogue of a hundred rows asks a hundred times while
 * answering one request - so there is no point at which an async load could
 * have finished before the first question. A daemon reads its folder at
 * startup and never again.
 *
 * **Written after the change, not during it.** A write is a rename over the
 * old file, and doing that inside every `setFlags` would put a `fsync` in the
 * path of somebody moving the highlight down a list. Coalesced onto the next
 * tick instead: many changes in one turn become one pass over what moved.
 * A changed backend chat id is written before its setter returns: a handshake
 * may be the last host callback before the backend starts its first prompt.
 *
 * An unreadable row remains addressable as an error. Other rows still load,
 * and neither a read nor a write may mistake those retained bytes for absence.
 */
export function fileSessions(options: FileSessionOptions): SessionStore {
  const joined = options.joined;
  const scope = joined === undefined ? undefined
    : createHash('sha256').update(JSON.stringify([joined.hostId, joined.innerId])).digest('hex');
  const requestedDir = scope === undefined ? options.dir : join(options.dir, 'nested', scope);
  // The writer lock lives beside the directory, so it covers both creating and retiring it. Only the folder
  // that holds the lock is created here: the store's own directory still appears on its first write, so a
  // daemon that refused a legacy file and opened over nothing leaves no folder behind (#38634).
  const container = dirname(requestedDir);
  mkdirSync(container, { recursive: true, mode: 0o700 });
  // Where the directory resolves to, whether or not it exists yet: the identity every write re-proves.
  const resolvedDir = (): string => existsSync(requestedDir)
    ? realpathSync(requestedDir)
    : join(realpathSync(container), basename(requestedDir));
  const dir = resolvedDir();
  const writer = tryAcquireFlock(`${dir}.lock`, { noFollow: true });
  if (writer === null) throw new Error(`Session store ${dir} already has a writer; close or stop that host before opening another`);
  const inner = memorySessions();
  const told = (message: string): void => { options.onProblem?.(message); };
  const root = options.root === undefined ? undefined : resolve(options.root);
  /** The rows load found with the root's absolute path, which the next save writes relative. */
  let rewritten = 0;
  /**
   * The ids whose file is there and cannot be read, with the reason.
   *
   * Kept apart from the rows: such an id is not a session this store holds,
   * and is not one that is missing either. Its file stays where it is and no
   * write replaces it, so a person can see it and delete it.
   */
  const damaged = new Map<string, string>();
  /*
   * The ids somebody unlisted, in a file of their own.
   *
   * Not a row and not a field of one: unlisting is what drops the row, so a
   * mark kept in it would go with the row it is meant to outlive. The name is
   * reserved - `load` skips it - because a session id is opaque and one could
   * spell it.
   */
  let unlistedIds = new Set<string>();
  const saveUnlisted = (ids: Set<string>): void => {
    owned();
    const file = join(dir, UNLISTED);
    if (ids.size === 0) rmSync(file, { force: true });
    else writeJsonAtomic(file, { version: 1, ids: [...ids] } as Unlisted, { dirMode: 0o700 });
    unlistedIds = ids;
  };
  const markUnlisted = (ids: readonly string[]): void => {
    const next = new Set(unlistedIds);
    for (const id of ids) if (id !== '') next.add(id);
    if (next.size !== unlistedIds.size) saveUnlisted(next);
  };
  const clearUnlisted = (id: string): void => {
    if (!unlistedIds.has(id)) return;
    const next = new Set(unlistedIds);
    next.delete(id);
    saveUnlisted(next);
  };
  /**
   * One session's attachments: a folder of its own, named beside its file.
   *
   * The host writes a pasted picture here and the message names the file, so
   * the bytes are written once rather than carried in every copy of the
   * conversation.
   * Named by the same encoding as the file beside it, because an id is an
   * opaque key and a folder name is not.
   *
   * Answered only for a folder that is strictly inside the attachments root.
   * One this store cannot place there is a line in the log and no folder at
   * all, because the folder that holds every session is the one thing a
   * removal must never reach.
   */
  const attachmentsRoot = join(dir, ATTACHMENTS);
  const attachmentsOf = (id: string): string | undefined => {
    const folder = join(attachmentsRoot, folderNameOf(id));
    if (below(attachmentsRoot, folder)) return folder;
    told(`Not keeping the attachments of ${id} in ${folder}: it is not inside ${attachmentsRoot}`);
    return undefined;
  };
  /** And a session that goes takes them with it, the way its file goes. */
  const attachmentsGone = (id: string): void => {
    const folder = attachmentsOf(id);
    if (folder === undefined) return;
    try { rmSync(folder, { recursive: true, force: true }); }
    catch (error) {
      told(`Could not remove ${folder}: ${error instanceof Error ? error.message : String(error)}`);
    }
  };
  /** Every id this store has heard of: what a prune walks, and what a removal is written for. */
  const heard = new Set<string>();
  /** The ids that moved since the last save, and so the files to write. */
  const dirty = new Set<string>();
  let writing: ReturnType<typeof setTimeout> | undefined;
  /** Closed: what was waiting has been written, and nothing is written again. */
  let closed = false;
  let removeOnClose = false;
  const owned = (): void => {
    if (closed || !writer.held) throw new Error(`Cannot mutate closed session store ${dir}`);
    const held = fstatSync(writer.fd, { bigint: true });
    const path = lstatSync(writer.path, { bigint: true });
    if (path.isSymbolicLink() || held.dev !== path.dev || held.ino !== path.ino || resolvedDir() !== dir) {
      throw new Error(`Session store ${dir} writer identity changed; refusing a write outside its ownership`);
    }
  };

  /**
   * What one session is written down as, or nothing where there is nothing to
   * write: a session somebody looked at and left alone is not remembered.
   *
   * `version` and `id` come first, and the rest in the field order the file has
   * always written, so a row read back and written again is the same bytes.
   */
  const rowOf = (id: string): Saved | undefined => {
    const held = inner.rowOf(id);
    if (held === undefined) return undefined;
    return {
      version: 1,
      id,
      ...(held.creation === undefined ? {} : { creation: held.creation }),
      ...(held.flags === undefined ? {} : { flags: held.flags }),
      ...(held.config === undefined ? {} : { config: held.config }),
      ...(held.scope === undefined ? {} : { scope: held.scope }),
      ...(held.owner === undefined ? {} : { owner: held.owner }),
      ...(held.senders === undefined ? {} : { senders: Object.fromEntries(held.senders) }),
      ...(held.provider === undefined ? {} : { provider: held.provider }),
      ...(held.uri === undefined ? {} : { uri: held.uri }),
      ...(held.tools === undefined ? {} : { tools: held.tools }),
      ...(held.trustedFolder === undefined ? {} : { trustedFolder: held.trustedFolder }),
      ...(held.ownScratchFolder === undefined ? {} : { ownScratchFolder: held.ownScratchFolder }),
      ...(held.writesOnlyIn === undefined ? {} : { writesOnlyIn: held.writesOnlyIn }),
      ...(held.actsFor === undefined ? {} : { actsFor: held.actsFor }),
      ...(held.participant === undefined ? {} : { participant: held.participant }),
      ...(held.userSettings === undefined ? {} : { userSettings: held.userSettings }),
      ...(held.external === undefined ? {} : { external: held.external }),
      ...(held.artifacts === undefined ? {} : { artifacts: held.artifacts }),
      ...(held.pullRequests === undefined ? {} : { pullRequests: held.pullRequests }),
      ...(held.customTitle === undefined ? {} : { customTitle: held.customTitle }),
      ...(held.chatTitles === undefined ? {} : { chatTitles: Object.fromEntries(held.chatTitles) }),
      ...(held.chatFlags === undefined ? {} : { chatFlags: Object.fromEntries(held.chatFlags) }),
      ...(held.chatChanges === undefined ? {} : { chatChanges: Object.fromEntries(held.chatChanges) }),
      ...(held.chatDrafts === undefined ? {} : { chatDrafts: Object.fromEntries(held.chatDrafts) }),
      ...(held.annotations === undefined ? {} : { annotations: held.annotations }),
      ...(held.parent === undefined ? {} : { parent: held.parent }),
      ...(held.nested === undefined ? {} : { nested: held.nested }),
      ...(held.chats === undefined ? {} : { chats: held.chats }),
      ...(held.profileHandoff === undefined ? {} : { profileHandoff: held.profileHandoff }),
      ...(held.queued === undefined ? {} : { queued: held.queued }),
      ...(held.remoteOrigin === undefined ? {} : { remoteOrigin: held.remoteOrigin }),
      ...(held.createdBy === undefined ? {} : { createdBy: held.createdBy }),
      ...(held.automationOrigin === undefined ? {} : { automationOrigin: held.automationOrigin }),
      ...(held.multiRoot === undefined ? {} : { multiRoot: held.multiRoot }),
      ...(held.workingDirectory === undefined ? {} : { workingDirectory: storedDirectory(root, held.workingDirectory) }),
      ...(held.worktree === undefined ? {} : { worktree: held.worktree }),
      ...(held.baseRef === undefined ? {} : { baseRef: held.baseRef }),
      ...(held.chatBaseRefs === undefined ? {} : { chatBaseRefs: Object.fromEntries(held.chatBaseRefs) }),
      ...(held.keeps === undefined ? {} : { keeps: held.keeps }),
      ...(held.additionalWorktrees === undefined ? {} : { additionalWorktrees: held.additionalWorktrees }),
      ...(held.autoArchivedAt === undefined ? {} : { autoArchivedAt: held.autoArchivedAt }),
      ...(held.archivedAt === undefined ? {} : { archivedAt: held.archivedAt }),
      ...(held.chatArchivedAt === undefined ? {} : { chatArchivedAt: Object.fromEntries(held.chatArchivedAt) }),
      ...(held.changes === undefined ? {} : { changes: held.changes }),
    };
  };

  /** Write or remove one session's file. It throws where the write fails. */
  const writeOne = (id: string): void => {
    const file = join(dir, fileNameOf(id));
    if (damaged.has(id)) throw new Error(`Did not write ${file}: it cannot be read, so it is left as it is.`);
    const row = rowOf(id);
    // Nothing left to say about this one, which is a session disposed or a
    // flag read and cleared: its file goes with it.
    if (row === undefined) {
      rmSync(file, { force: true });
      return;
    }
    // The folder is made at 0700: every file under it holds a person's
    // session, which is nobody else's business on a host with more than one
    // person on it.
    writeJsonAtomic(file, row, { dirMode: 0o700 });
  };

  /**
   * Write every waiting row. A row that fails does not stop the others, and is
   * left waiting where `keep` names it, so a commit can retry it.
   */
  const save = (keep?: string): Error | undefined => {
    if (closed) return undefined;
    const waiting = [...dirty];
    dirty.clear();
    let refused: Error | undefined;
    for (const id of waiting) {
      try { writeOne(id); }
      catch (error) {
        const failure = error instanceof Error ? error : new Error(String(error));
        const file = join(dir, fileNameOf(id));
        // Fork (#37472): a row that failed stays waiting, so the next strict flush or commit retries it.
        if (!damaged.has(id)) dirty.add(id);
        if (id === keep) refused = damaged.has(id) ? failure : new Error(`Could not write ${file}: ${failure.message}`);
        else told(damaged.has(id) ? failure.message : `Could not write ${file}: ${failure.message}`);
      }
    }
    return refused;
  };

  /**
   * Fork (#37472, FORK-PATCHES "session store, owned creation and reservations"): `flush` and `close` write every
   * waiting row or throw, rather than only telling the diagnostic callback. A damaged file is told and left, as
   * the timed write leaves it; a closed store or a lost folder lock refuses.
   */
  const saveAll = (): void => {
    if (closed) throw new Error(`Cannot commit closed session store ${dir}`);
    owned();
    const failures: string[] = [];
    for (const id of [...dirty]) {
      if (damaged.has(id)) {
        told(`Did not write ${join(dir, fileNameOf(id))}: it cannot be read, so it is left as it is.`);
        continue;
      }
      try {
        writeOne(id);
        dirty.delete(id);
      }
      catch (error) {
        const message = `Could not write ${join(dir, fileNameOf(id))}: ${error instanceof Error ? error.message : String(error)}`;
        told(message);
        failures.push(message);
      }
    }
    if (failures.length > 0) throw new Error(failures.join('; '));
  };

  const later = (): void => {
    if (writing !== undefined || closed) return;
    writing = setTimeout(() => { writing = undefined; save(); }, 0);
    // A daemon should not be held open by a pending write of a bit somebody
    // toggled a moment before quitting.
    writing.unref?.();
  };

  /**
   * One setter's whole work: record that the id is one this store has heard of,
   * change it, and write the row it changed to on the next tick.
   *
   * Written once, so every setter is this plus the one call it makes - and so
   * none of them can forget to mark what it moved.
   */
  const touched = (id: string, run: () => void): void => {
    owned();
    heard.add(id);
    run();
    dirty.add(id);
    later();
  };

  const load = (): void => {
    let names: string[];
    try { names = readdirSync(dir); }
    // Not there yet, which is what a first run looks like.
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
      throw new Error(`Could not read session store ${dir}: ${(error as NodeJS.ErrnoException).code ?? 'unreadable'}`);
    }
    for (const name of names) {
      if (!name.endsWith('.json')) continue;
      // The unlisted ids' own file, which `loadUnlisted` reads.
      if (name === UNLISTED) continue;
      // A name that is not an id this version could have written is not one of
      // its files.
      const nameId = idIn(name.slice(0, -'.json'.length));
      if (nameId === undefined) continue;
      const file = join(dir, name);
      const read = readJson(file);
      let row: Saved | undefined;
      let reason: string | undefined;
      if (!read.ok) {
        // The parser's error quotes what it choked on, so a file that is not
        // JSON is said to be that and no more.
        if (read.kind === 'missing') continue;
        reason = read.kind === 'unreadable' ? `it cannot be read: ${read.code ?? 'unreadable'}` : 'it is not JSON';
      }
      else {
        const value = read.value as Partial<Saved> | null;
        if (typeof value !== 'object' || value === null || Array.isArray(value) || value.version !== 1) reason = 'it is not a session store this version can read';
        else if (value.id !== nameId) reason = 'the id in it is not the one in its name';
        else if (value.creation !== undefined && creationOf(value.creation) === undefined) reason = 'its creation record is not one this version can read';
        else if (value.profileHandoff !== undefined && profileHandoffOf(value.profileHandoff) === undefined) reason = 'its profile handoff checkpoint is not one this version can read';
        else if (value.queued !== undefined && queuedInputsOf(value.queued) === undefined) reason = 'its queued inputs are not ones this version can read';
        else row = value as Saved;
      }
      // One file this version cannot read is one session it cannot describe,
      // and the rest of the folder is still read. It stays where it is: its id
      // is kept as damaged, and no write replaces it.
      if (row === undefined) {
        damaged.set(nameId, reason ?? 'it cannot be read');
        told(`Could not read ${file}: ${reason}. It is left in place.`);
        continue;
      }
      heard.add(row.id);
      if (row.creation !== undefined) inner.setCreation(row.id, row.creation);
      if (typeof row.flags === 'number') inner.setFlags(row.id, row.flags);
      if (typeof row.config === 'object' && row.config !== null && !Array.isArray(row.config)) inner.setConfig(row.id, row.config);
      // A scope is a team and optionally a project. A row written by a version
      // that meant something else is ignored rather than guessed at.
      const scope = row.scope as Partial<Scope> | null | undefined;
      if (scope === null) inner.setScope(row.id, null);
      else if (typeof scope === 'object' && scope !== null && typeof scope.team === 'string' && scope.team !== ''
        && (scope.project === undefined || (typeof scope.project === 'string' && scope.project !== ''))) {
        inner.setScope(row.id, scope.project === undefined
          ? { team: scope.team }
          : { team: scope.team, project: scope.project });
      }
      const owner = ownerOf(row.owner);
      if (owner !== undefined) inner.setOwner(row.id, owner);
      // A turn's sender is a typed reference or it is nothing, one value at a
      // time: a row written by something that meant something else is ignored
      // rather than guessed at, as an owner that is not one already is.
      if (typeof row.senders === 'object' && row.senders !== null && !Array.isArray(row.senders)) {
        for (const [turnId, sender] of Object.entries(row.senders)) {
          const who = ownerOf(sender);
          if (who !== undefined) inner.setSender(row.id, turnId, who);
        }
      }
      // A harness is named by whatever string the agent called itself, so any
      // non-empty one is taken as it stands. A row written before providers
      // were kept has none, and reads as a session nothing was recorded for.
      if (typeof row.provider === 'string' && row.provider !== '') inner.setProvider(row.id, row.provider);
      // A name is a URI the host chose, so any non-empty string is taken as it
      // stands. A row written before names were kept has none, and is named
      // from its provider as it was before.
      if (typeof row.uri === 'string' && row.uri !== '') inner.setUri?.(row.id, row.uri);
      // Opt-in tool names are strings and nothing else: a list that holds
      // anything else is ignored rather than guessed at, as every other field
      // here is. An empty one is the same as none named, as it is in the store.
      if (Array.isArray(row.tools)) {
        const names = row.tools.filter((one): one is string => typeof one === 'string');
        inner.setTools?.(row.id, names.length === 0 ? undefined : names);
      }
      // A folder, and anything that is not a non-empty string is ignored rather
      // than guessed at, as every other field here is.
      if (typeof row.trustedFolder === 'string' && row.trustedFolder !== '') inner.setTrustedFolder?.(row.id, row.trustedFolder);
      // The scratch folder the host made, read back as the host wrote it.
      if (typeof row.ownScratchFolder === 'string' && row.ownScratchFolder !== '') inner.setOwnScratchFolder?.(row.id, row.ownScratchFolder);
      // The same for the folder its writes are held to.
      if (typeof row.writesOnlyIn === 'string' && row.writesOnlyIn !== '') inner.setWritesOnlyIn?.(row.id, row.writesOnlyIn);
      // An owner a plugin's session acts for, read back as it was written.
      if (typeof row.actsFor === 'string' && row.actsFor !== '') inner.setActsFor?.(row.id, row.actsFor as Owner);
      if (typeof row.participant === 'string' && row.participant !== '') inner.setParticipant?.(row.id, row.participant);
      // Only the `false` a session can mean here: an absent flag is the
      // default, and anything that is not a boolean is ignored rather than
      // guessed at, as every other field is.
      if (row.userSettings === false) inner.setUserSettings?.(row.id, false);
      // Only the `true` a session can mean here, the same way.
      if (row.external === true) inner.setExternal?.(row.id, true);
      if (Array.isArray(row.artifacts)) inner.setArtifacts(row.id, row.artifacts.filter((one) => typeof one === 'object' && one !== null));
      // Only an object with two arrays of strings is a baseline this version
      // understands; anything else is ignored rather than guessed at.
      const baseline = row.pullRequests as Partial<PullRequestBaseline> | undefined;
      if (typeof baseline === 'object' && baseline !== null
        && Array.isArray(baseline.initialPullRequestUrls) && Array.isArray(baseline.associatedPullRequestUrls)) {
        const strings = (list: unknown[]): string[] => list.filter((one): one is string => typeof one === 'string');
        inner.setPullRequests(row.id, {
          initialPullRequestUrls: strings(baseline.initialPullRequestUrls),
          associatedPullRequestUrls: strings(baseline.associatedPullRequestUrls),
        });
      }
      // The session's own title, where it is a string.
      if (typeof row.customTitle === 'string') inner.setCustomTitle?.(row.id, row.customTitle);
      // A record of string titles, one per chat, and anything else is ignored
      // rather than guessed at.
      if (typeof row.chatTitles === 'object' && row.chatTitles !== null && !Array.isArray(row.chatTitles)) {
        for (const [chatUri, title] of Object.entries(row.chatTitles)) {
          if (typeof title === 'string') inner.setChatTitle(row.id, chatUri, title);
        }
      }
      // A record of numbers, one per chat, and anything else is ignored rather
      // than guessed at - as every other field here is.
      if (typeof row.chatFlags === 'object' && row.chatFlags !== null && !Array.isArray(row.chatFlags)) {
        for (const [chatUri, value] of Object.entries(row.chatFlags)) {
          if (typeof value === 'number') inner.setChatFlags(row.id, chatUri, value);
        }
      }
      // A record of counts, one per chat, each read as a session's counts are.
      if (typeof row.chatChanges === 'object' && row.chatChanges !== null && !Array.isArray(row.chatChanges)) {
        for (const [chatUri, value] of Object.entries(row.chatChanges)) {
          const counts = countsOf(value);
          if (counts !== undefined) inner.setChatChanges?.(row.id, chatUri, counts);
        }
      }
      // A record of messages, one per chat: an entry that is no object is ignored.
      if (typeof row.chatDrafts === 'object' && row.chatDrafts !== null && !Array.isArray(row.chatDrafts)) {
        for (const [chatUri, draft] of Object.entries(row.chatDrafts)) {
          if (typeof draft === 'object' && draft !== null && !Array.isArray(draft)) inner.setChatDraft?.(row.id, chatUri, draft);
        }
      }
      // The annotations channel's state, which holds a list: anything else is ignored.
      if (typeof row.annotations === 'object' && row.annotations !== null && Array.isArray((row.annotations as { annotations?: unknown }).annotations)) {
        inner.setAnnotations?.(row.id, row.annotations);
      }
      // The id of a session that started this one. Anything that is not a
      // non-empty string is ignored rather than guessed at, as every other
      // field here is.
      if (typeof row.parent === 'string' && row.parent !== '') inner.setParent(row.id, row.parent);
      const nested = nestedOf(row.nested);
      if (nested !== undefined) inner.setNested(row.id, nested);
      // A row with no list there has no chats recorded, and reads as the empty
      // one this store answers for a session it knows nothing about.
      const chats = chatsOf(row.chats);
      if (chats !== undefined) inner.setChats(row.id, chats);
      // Older plugin starts could write the name before the first durable field (#44915).
      // Only a silent, admitted start with its original default chat identifies the lost name.
      // Derive it from the file id, never from a caller. The next normal commit persists it.
      if (row.uri === undefined && row.creation?.phase === 'admitted' && row.creation.initialPrompt === 'none'
        && owner?.startsWith('plugin:') && isUUID(row.id) && inner.provider(row.id) !== undefined
        && inner.config(row.id) !== undefined && row.nested === undefined && row.external === undefined
        && row.queued === undefined && row.senders === undefined && Array.isArray(row.chats) && row.chats.length === 1) {
        const chat = chats?.[0];
        if (chat?.default === true && chat.neverSpoken === true && chat.backendId === row.id
          && (chat.provider === undefined || chat.provider === row.provider) && getCanonicalOpaqueChatUuid(chat.uri) !== undefined) {
          inner.setUri?.(row.id, uriFor(row.id));
        }
      }
      if (row.profileHandoff !== undefined) inner.setProfileHandoff?.(row.id, row.profileHandoff);
      if (row.queued !== undefined) inner.setQueuedInputs?.(row.id, queuedInputsOf(row.queued));
      // Where a window sent this session from, read back through the same
      // reader that accepted it: a name the window could no longer have sent,
      // or a depth that is not one, is ignored rather than guessed at - as
      // every other field here is.
      const origin = asOrigin(row.remoteOrigin);
      if (origin !== undefined) inner.setRemoteOrigin?.(row.id, origin);
      const createdBy = asCreatedBy(row.createdBy);
      if (createdBy !== undefined) inner.setCreatedBy?.(row.id, createdBy);
      // What started it, read back only as the one kind of origin a session
      // record keeps: anything else is ignored rather than guessed at, as every
      // other field here is.
      const automationOrigin = automationOriginOf(row.automationOrigin);
      if (automationOrigin !== undefined) inner.setAutomationOrigin?.(row.id, automationOrigin);
      const multiRoot = asMultiRoot(row.multiRoot);
      if (multiRoot !== undefined) inner.setMultiRoot?.(row.id, multiRoot);
      // A path, and anything that is not a non-empty string is ignored rather
      // than guessed at, as every other field here is.
      // Relative to the root where the row was written with one, and an
      // absolute path inside it is a row from before: written again relative.
      if (typeof row.workingDirectory === 'string' && row.workingDirectory !== '') {
        inner.setWorkingDirectory(row.id, liveDirectory(root, row.workingDirectory));
        if (storedDirectory(root, row.workingDirectory) !== row.workingDirectory) {
          dirty.add(row.id);
          rewritten += 1;
        }
      }
      const worktree = worktreeOf(row.worktree);
      if (worktree !== undefined) inner.setWorktree(row.id, worktree);
      // A base ref is a full ref string, and anything that is not one is
      // ignored rather than guessed at, as every other field here is.
      if (typeof row.baseRef === 'string' && row.baseRef !== '') inner.setBaseRef(row.id, undefined, row.baseRef);
      // A record of string base refs, one per chat, read as the session's own is.
      if (typeof row.chatBaseRefs === 'object' && row.chatBaseRefs !== null && !Array.isArray(row.chatBaseRefs)) {
        for (const [chatUri, ref] of Object.entries(row.chatBaseRefs)) {
          if (typeof ref === 'string' && ref !== '') inner.setBaseRef(row.id, chatUri, ref);
        }
      }
      // A kept file's path and text, each read as a string and anything else
      // ignored rather than guessed at, as every other field here is.
      if (typeof row.keeps === 'object' && row.keeps !== null && !Array.isArray(row.keeps)) {
        const keeps: Record<string, string> = {};
        for (const [path, text] of Object.entries(row.keeps)) {
          if (typeof text === 'string' && path !== '') keeps[path] = text;
        }
        inner.setKeeps(row.id, keeps);
      }
      // Each read as the session's own tree is, and one that is not a tree
      // is left out, since this record decides which trees a host takes away.
      if (Array.isArray(row.additionalWorktrees)) {
        const additional = row.additionalWorktrees.map(worktreeOf).filter((one): one is StoredWorktree => one !== undefined);
        inner.setAdditionalWorktrees(row.id, additional);
      }
      // A time, and anything that is not one is ignored rather than guessed
      // at, since this record decides which session a host deletes.
      if (typeof row.autoArchivedAt === 'string' && !Number.isNaN(Date.parse(row.autoArchivedAt))) {
        inner.setAutoArchivedAt(row.id, row.autoArchivedAt);
      }
      // The times an archive or restore moved a session or one of its chats
      // to. A string that is not a time is ignored rather than guessed at, as
      // every other field here is.
      if (typeof row.archivedAt === 'string' && !Number.isNaN(Date.parse(row.archivedAt))) {
        inner.setArchivedAt?.(row.id, undefined, row.archivedAt);
      }
      if (typeof row.chatArchivedAt === 'object' && row.chatArchivedAt !== null && !Array.isArray(row.chatArchivedAt)) {
        for (const [chatUri, value] of Object.entries(row.chatArchivedAt)) {
          if (typeof value === 'string' && !Number.isNaN(Date.parse(value))) inner.setArchivedAt?.(row.id, chatUri, value);
        }
      }
      // What the session's own work was when it was last read, which is what
      // its row carries until something reads it again.
      const changes = countsOf(row.changes);
      if (changes !== undefined) inner.setChanges(row.id, changes);
    }
  };

  try {
    if (joined !== undefined) {
      const status = lstatSync(dir, { throwIfNoEntry: false });
      if (status !== undefined && !status.isDirectory()) throw new Error(`Joined session store ${dir} is not a directory`);
      const identityPath = join(dir, 'identity');
      const identity = readJson(identityPath);
      if (!identity.ok && identity.kind === 'missing') {
        const legacy = lstatSync(join(options.dir, fileNameOf(joined.innerId)), { throwIfNoEntry: false });
        const unmigrated = (path: string): Error =>
          new Error(`session ${joined.innerId} is in the legacy shared store ${path}; not migrated`);
        if (legacy !== undefined) throw unmigrated(options.dir);
        if (options.legacyFile !== undefined) {
          const previous = readJson(options.legacyFile);
          if (previous.ok) {
            const whole = previous.value as Partial<Whole> | null;
            if (whole?.version !== 1 || !Array.isArray(whole.sessions)) {
              throw new Error(`Could not read legacy session store ${options.legacyFile}`);
            }
            if (whole.sessions.some((row) => row?.id === joined.innerId)) throw unmigrated(options.legacyFile);
          } else if (previous.kind !== 'missing') {
            throw new Error(`Could not read legacy session store ${options.legacyFile}`);
          }
        }
        mkdirSync(dir, { recursive: true, mode: 0o700 });
        owned();
        writeJsonAtomic(identityPath, { hostId: joined.hostId, innerId: joined.innerId });
      } else {
        const value = identity.ok ? identity.value as Partial<typeof joined> | null : null;
        if (value?.hostId !== joined.hostId || value.innerId !== joined.innerId) {
          throw new Error(`Could not verify joined session identity at ${identityPath}`);
        }
      }
    }
    owned();
    load();
    // The rows load found written the old way, written again relative. An
    // ahpd older than this one reads `./work/one` against its own working
    // directory, so the line names what changed for whoever rolls one back.
    if (rewritten > 0) {
      told(`sessions: ${String(rewritten)} working directories rewritten relative to ${root ?? ''}`);
      later();
    }
    /*
     * Read once, with the rows. A file that cannot be read is a line and no
     * marks: a store that forgot its unlists lists the sessions again, which
     * is the answer a host that never unlisted anything gives, and the caller
     * that asked for the unlist is still the one holding the resume id.
     */
    const marked = readJson(join(dir, UNLISTED));
    if (marked.ok) {
      const saved = marked.value as Partial<Unlisted> | null;
      if (saved?.version === 1 && Array.isArray(saved.ids)) {
        for (const id of saved.ids) if (typeof id === 'string' && id !== '') unlistedIds.add(id);
      } else {
        told(`Could not read ${join(dir, UNLISTED)}: it is not a list of disposed sessions this version can read`);
      }
    }
    else if (marked.kind !== 'missing') {
      told(`Could not read ${join(dir, UNLISTED)}: ${marked.kind === 'unreadable' ? marked.code ?? 'unreadable' : 'it is not JSON'}`);
    }
  }
  catch (error) { writer.release(); throw error; }

  const store: SessionStore = {
    creation: (id) => inner.creation(id),
    setCreation: (id, value) => { touched(id, () => { inner.setCreation(id, value); }); },
    commit: async (id) => {
      if (closed) throw new Error(`The session store is closed, so ${id} was not written.`);
      if (writing !== undefined) {
        clearTimeout(writing);
        writing = undefined;
      }
      // Written whether or not a timer already took it, so a retry after a
      // refusal writes the row again.
      if (heard.has(id) || damaged.has(id)) dirty.add(id);
      // Rows that failed other than this one are told, as a timed write tells
      // them, and are still written for the part that worked.
      const refused = save(id);
      if (refused !== undefined) throw refused;
    },
    flags: (id) => inner.flags(id),
    config: (id) => inner.config(id),
    setFlags: (id, value) => { touched(id, () => { inner.setFlags(id, value); }); },
    setConfig: (id, values) => { touched(id, () => { inner.setConfig(id, values); }); },
    scope: (id) => inner.scope(id),
    setScope: (id, value) => { touched(id, () => { inner.setScope(id, value); }); },
    owner: (id) => inner.owner(id),
    setOwner: (id, value) => { touched(id, () => { inner.setOwner(id, value); }); },
    sender: (id, turnId) => inner.sender(id, turnId),
    setSender: (id, turnId, value) => { touched(id, () => { inner.setSender(id, turnId, value); }); },
    provider: (id) => inner.provider(id),
    setProvider: (id, value) => { touched(id, () => { inner.setProvider(id, value); }); },
    uri: (id) => inner.uri?.(id),
    setUri: (id, value) => { touched(id, () => { inner.setUri?.(id, value); }); },
    tools: (id) => inner.tools?.(id),
    setTools: (id, value) => { touched(id, () => { inner.setTools?.(id, value); }); },
    trustedFolder: (id) => inner.trustedFolder?.(id),
    setTrustedFolder: (id, value) => { touched(id, () => { inner.setTrustedFolder?.(id, value); }); },
    ownScratchFolder: (id) => inner.ownScratchFolder?.(id),
    setOwnScratchFolder: (id, value) => { touched(id, () => { inner.setOwnScratchFolder?.(id, value); }); },
    writesOnlyIn: (id) => inner.writesOnlyIn?.(id),
    setWritesOnlyIn: (id, value) => { touched(id, () => { inner.setWritesOnlyIn?.(id, value); }); },
    actsFor: (id) => inner.actsFor?.(id),
    setActsFor: (id, value) => { touched(id, () => { inner.setActsFor?.(id, value); }); },
    participant: (id) => inner.participant?.(id),
    setParticipant: (id, value) => { touched(id, () => { inner.setParticipant?.(id, value); }); },
    userSettings: (id) => inner.userSettings?.(id),
    setUserSettings: (id, value) => { touched(id, () => { inner.setUserSettings?.(id, value); }); },
    external: (id) => inner.external?.(id),
    setExternal: (id, value) => { touched(id, () => { inner.setExternal?.(id, value); }); },
    parent: (id) => inner.parent(id),
    setParent: (id, value) => { touched(id, () => { inner.setParent(id, value); }); },
    rootOf: (id) => inner.rootOf(id),
    depthOf: (id) => inner.depthOf(id),
    nested: (id) => inner.nested(id),
    setNested: (id, value) => { touched(id, () => { inner.setNested(id, value); }); },
    nestedSessions: () => inner.nestedSessions(),
    recordedFolders: () => inner.recordedFolders(),
    remoteOrigin: (id) => inner.remoteOrigin?.(id),
    setRemoteOrigin: (id, value) => { touched(id, () => { inner.setRemoteOrigin?.(id, value); }); },
    createdBy: (id) => inner.createdBy?.(id),
    setCreatedBy: (id, value) => { touched(id, () => { inner.setCreatedBy?.(id, value); }); },
    automationOrigin: (id) => inner.automationOrigin?.(id),
    setAutomationOrigin: (id, value) => { touched(id, () => { inner.setAutomationOrigin?.(id, value); }); },
    multiRoot: (id) => inner.multiRoot?.(id),
    setMultiRoot: (id, value) => { touched(id, () => { inner.setMultiRoot?.(id, value); }); },
    worktree: (id) => inner.worktree(id),
    setWorktree: (id, value) => { touched(id, () => { inner.setWorktree(id, value); }); },
    baseRef: (id, chat) => inner.baseRef(id, chat),
    setBaseRef: (id, chat, value) => { touched(id, () => { inner.setBaseRef(id, chat, value); }); },
    keeps: (id) => inner.keeps(id),
    setKeeps: (id, value) => { touched(id, () => { inner.setKeeps(id, value); }); },
    additionalWorktrees: (id) => inner.additionalWorktrees(id),
    setAdditionalWorktrees: (id, value) => { touched(id, () => { inner.setAdditionalWorktrees(id, value); }); },
    autoArchivedAt: (id) => inner.autoArchivedAt(id),
    setAutoArchivedAt: (id, value) => { touched(id, () => { inner.setAutoArchivedAt(id, value); }); },
    archivedAt: (id, chat) => inner.archivedAt?.(id, chat),
    setArchivedAt: (id, chat, value) => { touched(id, () => { inner.setArchivedAt?.(id, chat, value); }); },
    workingDirectory: (id) => inner.workingDirectory(id),
    setWorkingDirectory: (id, value) => { touched(id, () => { inner.setWorkingDirectory(id, value); }); },
    changes: (id) => inner.changes(id),
    setChanges: (id, value) => { touched(id, () => { inner.setChanges(id, value); }); },
    artifacts: (id) => inner.artifacts(id),
    setArtifacts: (id, values) => { touched(id, () => { inner.setArtifacts(id, values); }); },
    pullRequests: (id) => inner.pullRequests(id),
    setPullRequests: (id, value) => { touched(id, () => { inner.setPullRequests(id, value); }); },
    customTitle: (id) => inner.customTitle?.(id),
    setCustomTitle: (id, value) => { touched(id, () => { inner.setCustomTitle?.(id, value); }); },
    chatTitle: (id, chatUri) => inner.chatTitle(id, chatUri),
    setChatTitle: (id, chatUri, title) => { touched(id, () => { inner.setChatTitle(id, chatUri, title); }); },
    chatFlags: (id, chatUri) => inner.chatFlags(id, chatUri),
    setChatFlags: (id, chatUri, value) => { touched(id, () => { inner.setChatFlags(id, chatUri, value); }); },
    chatChanges: (id, chatUri) => inner.chatChanges?.(id, chatUri),
    setChatChanges: (id, chatUri, value) => { touched(id, () => { inner.setChatChanges?.(id, chatUri, value); }); },
    chatDraft: (id, chatUri) => inner.chatDraft?.(id, chatUri),
    setChatDraft: (id, chatUri, draft) => { touched(id, () => { inner.setChatDraft?.(id, chatUri, draft); }); },
    annotations: (id) => inner.annotations?.(id),
    setAnnotations: (id, value) => { touched(id, () => { inner.setAnnotations?.(id, value); }); },
    profileHandoff: (id) => inner.profileHandoff?.(id),
    setProfileHandoff: (id, value) => { touched(id, () => { inner.setProfileHandoff?.(id, value); }); },
    queuedInputs: (id) => inner.queuedInputs?.(id),
    setQueuedInputs: (id, value) => { touched(id, () => { inner.setQueuedInputs?.(id, value); }); },
    chats: (id) => inner.chats(id),
    setChats: (id, list) => {
      const before = new Map(inner.chats(id).map((chat) => [chat.uri, chat.backendId]));
      const bindingChanged = list.some((chat) => before.get(chat.uri) !== chat.backendId);
      touched(id, () => { inner.setChats(id, list); });
      // A lazy backend hands its first prompt out after its handshake. Its
      // real chat id must survive a killed host before the next timer tick.
      if (bindingChanged) save();
    },
    // Two rows move, so two files have to be written - which is why this is
    // written out rather than handed to `touched`, which names one.
    moveChat: (from, to, uri, turns) => {
      owned();
      heard.add(from);
      heard.add(to);
      inner.moveChat(from, to, uri, turns);
      dirty.add(from);
      dirty.add(to);
      later();
    },
    // What this store holds is what it read at construction, which is the whole
    // folder, and what it was told since: the composition answers both.
    sessions: () => inner.sessions().filter((id) => !damaged.has(id)),
    damaged: () => damaged,
    attachmentsDir: attachmentsOf,
    mark: markUnlisted,
    marked: (id) => unlistedIds.has(id),
    unmark: clearUnlisted,
    forget: (id) => {
      owned();
      // A person deleted the session, which is the one thing that removes a
      // damaged file.
      if (damaged.delete(id)) {
        try { rmSync(join(dir, fileNameOf(id)), { force: true }); }
        catch (error) { told(`Could not remove ${join(dir, fileNameOf(id))}: ${error instanceof Error ? error.message : String(error)}`); }
      }
      heard.delete(id);
      inner.forget(id);
      attachmentsGone(id);
      if (id === joined?.innerId) removeOnClose = true;
      dirty.add(id);
      later();
    },
    prune: (gone) => {
      owned();
      for (const id of [...heard]) {
        if (!gone(id)) continue;
        heard.delete(id);
        inner.forget(id);
        attachmentsGone(id);
        // The file goes with the row, by the same path a `forget` takes.
        dirty.add(id);
      }
      later();
    },
    flush: () => {
      if (writing !== undefined) {
        clearTimeout(writing);
        writing = undefined;
      }
      saveAll();
    },
    close: () => {
      if (closed) return;
      if (writing !== undefined) {
        clearTimeout(writing);
        writing = undefined;
      }
      // A close that throws still ends this store and lets go of its folder
      // (#37472): otherwise the lock outlives the store, and the next open in
      // this process is refused as a second writer. The error still reaches
      // the caller.
      try {
        saveAll();
        // The exact scope includes the session's backend and chat records.
        if (removeOnClose && joined !== undefined && inner.rowOf(joined.innerId) === undefined && damaged.size === 0) {
          rmSync(dir, { recursive: true });
        }
      }
      finally {
        closed = true;
        writer.release();
      }
    },
  };
  if (joined !== undefined) joinedSessionIds.set(store, joined.innerId);
  return store;
}

export interface SessionMigrationOptions {
  /** The folder the store keeps one file per session in. */
  dir: string;
  /** The one file a daemon before this layout left behind. */
  file: string;
  /** Somewhere to say that it could not be read or written. */
  onProblem?(message: string): void;
}

/** What the one file held, before the store was a file per session. */
interface Whole {
  version: 1;
  sessions: Omit<Saved, 'version'>[];
}

/**
 * Split a store written as one file into a file per session, once.
 *
 * A daemon that carried every session it ever saw has them all in one file, and
 * the store this version opens reads a folder. So the rows become that folder's
 * files and the old file is renamed out of the way, which is what says it has
 * been read: a daemon that finds the folder already there leaves both alone,
 * and so does one that finds no file.
 *
 * Every row's values are carried as they were written. A config a later version
 * would refuse is a person's setting and is read back as the store reads any
 * other stored value.
 *
 * A file this version cannot read is left exactly as it is and named in a
 * warning: it is the only copy of what somebody archived, and guessing at it is
 * worse than leaving it for a daemon that can read it.
 */
export function migrateSessions(options: SessionMigrationOptions): void {
  const said = (message: string): void => { options.onProblem?.(message); };
  // A folder means the split has already happened, whatever became of the file.
  if (existsSync(options.dir)) return;
  const read = readJson(options.file);
  // Not there, which is what a first run looks like.
  if (!read.ok && read.kind === 'missing') return;
  if (!read.ok) {
    said(`Could not read ${options.file}: ${read.error instanceof Error ? read.error.message : String(read.error)}`);
    return;
  }
  const whole = read.value as Partial<Whole>;
  if (whole.version !== 1 || !Array.isArray(whole.sessions)) {
    said(`Ignoring ${options.file}: it is not a session store this version can read.`);
    return;
  }
  try {
    for (const row of whole.sessions) {
      if (typeof row?.id !== 'string' || row.id === '') continue;
      writeJsonAtomic(join(options.dir, fileNameOf(row.id)), { ...row, version: 1 }, { dirMode: 0o700 });
    }
    // Renamed rather than deleted, and only once every row is a file: a
    // daemon that is killed halfway has to find something to start from again.
    renameSync(options.file, `${options.file}.migrated`);
  }
  catch (error) {
    said(`Could not migrate ${options.file}: ${error instanceof Error ? error.message : String(error)}`);
  }
}
