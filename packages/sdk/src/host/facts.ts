import { createHash } from 'node:crypto';
import { sep } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { ARTIFACTS_META, artifactsIn, isGitHubLink, recordArtifact } from '../tools/artifacts.js';
import { SESSION_META_EXTERNAL_KEY, SESSION_META_WORKSPACELESS_KEY, idOf } from '../sessions/catalog.js';
import { isWorkspaceless } from './lifecycle.js';
import { folderKeyOf, localPath, uriOf } from '../resources/fileuri.js';
import { CREATED_BY_META, MULTI_ROOT_META, REMOTE_ORIGIN_META, SPAWN_DEPTH_META, depthOf } from '../sessions/remotesession.js';
import { reason } from '../utils/values.js';
import { normalizeScopes } from './auth.js';
import type { Bag } from '../types/common.js';

/** A session's `_meta` key: it can move under another session. Written only by VS Code hosts, and by this one. */
export const SESSION_MOVABLE_META = 'vscode.movable';
import type { PullRequest } from '../types/github.js';
import type { HostContext } from './context.js';

/**
 * VS Code's `PULL_REQUEST_CREATION_CLOCK_SKEW_MS`: how much earlier than a
 * session's start a pull request must say it was opened to be the session's
 * baseline.
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/agentHostGitStateService.ts#L46
 */
const PULL_REQUEST_CLOCK_SKEW_MS = 5 * 60_000;

/**
 * VS Code's `MAX_SESSION_PULL_REQUEST_REFERENCES`: how many pull requests each
 * list of a session's GitHub state keeps.
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/common/state/sessionState.ts#L1435-L1436
 */
const MAX_SESSION_PULL_REQUEST_REFERENCES = 10;

/** The key a session's pull requests and what GitHub says of each go under in its `_meta`. */
export const PULL_REQUESTS_META = 'ahpd.pullRequests';

/** A session's `_meta` key: how its folder keys compare, as VS Code's window reads them. */
export const WORKING_DIRECTORY_KEY_POLICY_META = 'vscode.workingDirectoryKeyPolicy';

/** The policy this host writes: its folder keys are exact, so a folder's own case is kept. */
export const WORKING_DIRECTORY_KEY_POLICY = 'matchCase';

/** A session's `_meta` key: the folders read and found not to be Git repositories, by folder key. */
export const NON_REPOSITORY_FOLDERS_META = 'vscode.nonRepositoryFolders';

/** A session's `_meta` key: the repositories found in each folder, by folder key. */
export const SESSION_REPOSITORIES_META = 'vscode.sessionRepositories';

/**
 * A session's `_meta` key: the worktrees its chats' own moves made, as `file`
 * URIs, which a client may offer as locations of its folder. VS Code's
 * convention on the protocol's `_meta`: a client that ignores it lists none.
 * https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/state/sessionState.ts#L2203-L2227
 */
export const SESSION_ISOLATED_CHAT_WORKTREES_META = 'vscode.isolatedChatWorktrees';

/** A session's `_meta` key: the repositories each changeset of several could not read, by changeset URI. */
export const CHANGESET_FOLDER_FAILURES_META = 'vscode.changesetFolderFailures';

/**
 * The most repositories one changeset of a session reads, as VS Code bounds a
 * changeset's folders.
 */
const MAX_CHANGESET_REPOSITORIES = 16;

/**
 * The most session folders one discovery looks at, and the most repositories
 * it finds, as VS Code's host bounds a discovery.
 * https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentHostGitStateService.ts#L76-L78
 */
const MAX_DISCOVERED_FOLDERS = 16;
const MAX_ADDITIONAL_FOLDER_GIT_READS = 16;

/** The longest description a pull request carries in `_meta`, since `_meta` goes with every session summary. */
export const PULL_REQUEST_BODY_LIMIT = 1000;

/**
 * How often a watched directory's pull requests that are not merged are read
 * again, VS Code's interval for a pull request a window shows.
 * https://github.com/microsoft/vscode/blob/6e68549edb69380c9316e49df5d3795d5064a2b0/src/vs/workbench/contrib/sessions/browser/github/models/githubPullRequestModel.ts#L22
 */
export const PULL_REQUEST_POLL_MS = 60_000;

/**
 * How often a folder of a session with a running turn is read again under
 * `turnWrites: poll`, so a command's files show before its turn ends.
 */
const TURN_WRITE_POLL_MS = 2000;

/**
 * The three names the Git state reports for a recorded base ref: the full ref
 * itself, the same base with its remote and no `refs/` prefix, and the branch
 * name with no remote. A local base answers its own name for the last two.
 */
const baseNamesOf = (ref: string): { baseBranchRef: string; baseBranchFullName: string; baseBranchName: string } => {
  const fullName = ref.startsWith('refs/remotes/')
    ? ref.slice('refs/remotes/'.length)
    : ref.startsWith('refs/heads/') ? ref.slice('refs/heads/'.length) : ref;
  const cut = fullName.indexOf('/');
  const name = ref.startsWith('refs/remotes/') && cut !== -1 ? fullName.slice(cut + 1) : fullName;
  return { baseBranchRef: ref, baseBranchFullName: fullName, baseBranchName: name };
};

/** Why a directory's facts and pull requests are being read. */
export type FactsRefreshReason = 'turn' | 'view' | 'operation' | 'start' | 'agentmerge';

/** What a session's directory says about it, and what the host asks to move it. */
export interface Facts {
  describes(uri: string): Bag;
  setArtifacts(uri: string, list: Bag[]): void;
  /** Add to a session's pull request baseline what VS Code's host adds, from what its directory's branch lists. */
  captureBaseline(uri: string): void;
  recordPullRequest(uri: string, dir: string, pullRequest: { url: string; title: string; branch: string }, chat?: string): void;
  /** Whether the session or the directory's current branch already has a pull request on `branch`. */
  hasPullRequestOnBranch(uri: string, dir: string, branch: string | undefined): boolean;
  /** The pull request URLs attached to `uri` in `dir`. */
  sessionPullRequestUrls(uri: string, dir: string): string[];
  /** The branch name of the pull request attached to `uri` in `dir`, when any. */
  sessionPullRequestBranch(uri: string, dir: string): string | undefined;
  metaChanged(dir: string): void;
  dirOfFile(uri: string): string | undefined;
  wroteThrough(uri: string): void;
  refreshWatched(dir: string): Promise<void>;
  startWatchingDir(dir: string): void;
  stopUnwatched(dir: string): void;
  refreshPullRequests(dir: string, forSession?: string, reason?: FactsRefreshReason): Promise<boolean>;
  readFacts(dir: string, forSession?: string, reason?: FactsRefreshReason): Promise<boolean>;
  refreshFacts(dir: string, forSession?: string, reason?: FactsRefreshReason): void;
  sessionMetaChanged(uri: string): void;
  /**
   * The directories a session's changesets read, at most 16: each folder that
   * is in a repository as the folder itself, and each repository found one
   * level inside a folder that is not, as that repository's root.
   */
  changesDirectoriesOf(uri: string): Promise<string[]>;
  /**
   * Set every plugin's `changed` on the entry it closes over.
   *
   * Run at start and again from `replace`, because a plugin a live fold brings
   * has no way to say that its key moved until this runs.
   */
  wireSessionMeta(): void;
  /**
   * Set every plugin's `open`, `update` and `close` on the entry it closes
   * over.
   *
   * Run at start and again from `replace`, because a plugin a live fold brings
   * has no way to open a canvas until this runs.
   */
  wireCanvases(): void;
}

export function createFacts(ctx: HostContext): Facts {
  const {
    options, sessions, owners, connections, worktreeOf, githubFacts, kept, log, getAuthToken, dispatch,
    dirOf, leadOf, changesetAt, changesetOf, catalogueOf, contentMoved, operationsMoved, listedMeta, wheres,
  } = ctx;
  // How a running turn's writes are seen, from the host's own option: read as
  // each turn starts, so a live push applies to the next turn.
  ctx.turnWrites = options.turnWrites ?? 'poll';

  /**
   * The keys plugins add to a session's `_meta`.
   *
   * Asked on every composition rather than kept, because the value is the
   * plugin's own and a copy here would be a second answer to what it says. A
   * reader that throws costs its key and not the map: `session/metaChanged`
   * carries the whole of it, and a plugin that cannot answer must not take the
   * directory's facts with it.
   */
  const pluginMeta = (uri: string): Bag => {
    const values: Bag = {};
    for (const served of options.sessionMeta ?? []) {
      for (const one of served.keys) {
        let value: unknown;
        try {
          value = one.read(uri);
        }
        catch (error) {
          log.error(`plugin ${served.by}: the value of ${one.key} for ${uri} was not read: ${reason(error)}`);
          continue;
        }
        if (value !== undefined) values[one.key] = value;
      }
    }
    return values;
  };

  /** One folder a session works in: its local path, and the URI as the session or chat spells it. */
  interface SessionFolder {
    path: string;
    uri: string;
  }

  /**
   * Every folder a session works in, each once.
   *
   * The session's own folders come from its chats, because a chat answers its
   * folders as URIs and the first folder of a chat given a workspace of its
   * own is that workspace rather than the session's first. Where the chats
   * name none, the session's folders are the ones it holds.
   */
  const foldersOf = (uri: string): SessionFolder[] => {
    const found: SessionFolder[] = [];
    const seen = new Set<string>();
    const add = (path: string, spelled?: string): void => {
      if (path === '' || seen.has(path)) return;
      seen.add(path);
      found.push({ path, uri: spelled ?? uriOf(path) });
    };
    const held = sessions.get(uri);
    if (held === undefined) {
      for (const one of wheres.get(uri) ?? []) add(localPath(one), one);
      return found;
    }
    for (const chat of held.chats.values()) {
      for (const one of chat.workingDirectories()) add(localPath(one), one);
    }
    if (held.workingDirectory !== undefined) add(held.workingDirectory);
    for (const one of held.additional ?? []) add(one);
    return found;
  };

  /** The sessions this host runs that work in `dir`, in any position. */
  const havingFolder = (dir: string): string[] =>
    [...sessions.keys()].filter((uri) => foldersOf(uri).some((one) => one.path === dir));

  /** What a discovery found for one session, and whether its map is worth publishing. */
  interface SessionRepositories {
    /** The repositories of each discovered folder, by folder key. */
    repositories: Record<string, { root: string; kind: 'folder' | 'nested' }[]>;
    /** The nested roots, each read under its own scope. */
    nested: string[];
    /** Whether `vscode.sessionRepositories` says anything a client does not already know. */
    publish: boolean;
  }
  /** What discovery found for each session, by session URI. */
  const discovered = new Map<string, SessionRepositories>();
  /** The folders read and found not to be a Git repository, by folder path. */
  const nonRepositories = new Set<string>();

  /** The scope id of one folder, as `gitData` is keyed by it. */
  const scopeIdOf = (folder: string): string =>
    createHash('sha1').update(JSON.stringify([folderKeyOf(folder)])).digest('hex');

  /**
   * Find the repositories of each folder of a session, and read the Git facts
   * of each repository found one level inside a folder that is not in one.
   *
   * Bounded and shaped as VS Code's host discovers them: the first
   * `MAX_DISCOVERED_FOLDERS` folders are looked at, and the first
   * `MAX_ADDITIONAL_FOLDER_GIT_READS` repositories after the first folder are
   * found. A folder that is in a repository names its own root; one that is
   * not is looked into once, and a root already seen - another folder, or
   * another folder's own root - is not listed again.
   * https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentHostGitStateService.ts#L1093-L1133
   */
  const discoverRepositories = async (uri: string): Promise<boolean> => {
    const directories = options.directories;
    if (directories?.repositoryRoot === undefined) return false;
    const folders = foldersOf(uri);
    const looked = folders.slice(0, MAX_DISCOVERED_FOLDERS);
    let remaining = Math.max(0, MAX_ADDITIONAL_FOLDER_GIT_READS - Math.max(0, folders.length - 1));
    let changed = false;

    // Every folder's own root first, because a nested root that is another
    // folder's is already seen when the search reaches it.
    const ownRoots = new Map<string, string>();
    for (const one of looked) {
      const root = await directories.repositoryRoot(one.path);
      if (root === undefined) {
        if (!nonRepositories.has(one.path)) {
          nonRepositories.add(one.path);
          changed = true;
        }
        continue;
      }
      ownRoots.set(one.path, root);
      if (nonRepositories.delete(one.path)) changed = true;
    }
    const seen = new Set<string>();
    for (const one of looked) seen.add(scopeIdOf(one.uri));
    for (const root of ownRoots.values()) seen.add(scopeIdOf(uriOf(root)));

    const repositories: Record<string, { root: string; kind: 'folder' | 'nested' }[]> = {};
    const nested: string[] = [];
    let nestedFound = false;
    let rootAboveFolder = false;
    for (const one of looked) {
      const ownRoot = ownRoots.get(one.path);
      const entries: { root: string; kind: 'folder' | 'nested' }[] = [];
      if (ownRoot !== undefined) {
        const root = uriOf(ownRoot);
        if (scopeIdOf(root) !== scopeIdOf(one.uri)) rootAboveFolder = true;
        entries.push({ root, kind: 'folder' });
      }
      else if (remaining > 0 && directories.nestedRepositories !== undefined) {
        const found = await directories.nestedRepositories(one.path, remaining);
        for (const at of found) {
          if (remaining <= 0) break;
          const root = uriOf(at);
          const id = scopeIdOf(root);
          if (seen.has(id)) continue;
          seen.add(id);
          remaining -= 1;
          nestedFound = true;
          entries.push({ root, kind: 'nested' });
          nested.push(at);
          // Each nested repository is read under its own root, as VS Code's
          // host reads one it discovered.
          if (await directories.refresh?.(at) === true) changed = true;
          if (await refreshPullRequests(at, uri, 'start')) changed = true;
        }
      }
      repositories[folderKeyOf(one.uri)] = entries;
    }
    const next: SessionRepositories = {
      repositories,
      nested,
      // VS Code's own test for a map that says something: a repository was
      // found inside a folder, a folder sits below its repository's root, or
      // more than one folder has a repository of its own.
      publish: nestedFound || rootAboveFolder || ownRoots.size > 1,
    };
    if (!isDeepStrictEqual(discovered.get(uri), next)) {
      discovered.set(uri, next);
      changed = true;
    }
    return changed;
  };

  /**
   * The directories a session's changesets read.
   *
   * A folder that is in a repository is read as the folder, so its rows stay
   * inside it and a folder below its repository's root changes nothing. A
   * folder that is not in one is read as each repository found one level
   * inside it. The order is the order discovery found them, and the list is
   * bounded as VS Code bounds a changeset's folders.
   */
  const changesDirectoriesOf = async (uri: string): Promise<string[]> => {
    if (!discovered.has(uri)) await discoverRepositories(uri);
    const found = discovered.get(uri);
    const repositories = found?.repositories ?? {};
    const dirs: string[] = [];
    for (const one of foldersOf(uri)) {
      const entries = repositories[folderKeyOf(one.uri)] ?? [];
      if (entries.some((entry) => entry.kind === 'folder')) dirs.push(one.path);
      else for (const entry of entries) dirs.push(localPath(entry.root));
    }
    return [...new Set(dirs)].slice(0, MAX_CHANGESET_REPOSITORIES);
  };

  /**
   * The session's `_meta`, whole.
   *
   * `git` is the port's answer plus the one fact only this host knows - the
   * branch a worktree was cut from - and `github` is what was last heard from
   * GitHub. Composed in one place because `session/metaChanged` replaces the
   * map entirely: a producer that dispatched its own part would erase the
   * other's.
   */
  const metaOf = (uri: string): Bag | undefined => {
    const added = pluginMeta(uri);
    const dir = dirOf(uri);
    // A session in no directory still has what its plugins say about it, which
    // is the one part of the map that does not come from where it works.
    if (dir === undefined) return Object.keys(added).length === 0 ? undefined : added;
    const base = worktreeOf(uri)?.base;
    /*
     * The git facts of one folder, as its directory answers them.
     *
     * The branch a worktree was cut from is this host's own fact, and the
     * tree it cut is the session's first folder; a chat's own workspace and
     * the session's other folders continue the branch they were on.
     */
    const meta = options.directories?.meta(dir);
    const recorded = kept.baseRef?.(idOf(uri)) ?? worktreeOf(uri)?.baseRef;
    const gitOf = (at: string): Record<string, unknown> | undefined => {
      const atMeta = at === dir ? meta : options.directories?.meta(at);
      const git = typeof (atMeta as { git?: unknown } | undefined)?.git === 'object'
        ? (atMeta as { git: Record<string, unknown> }).git
        : undefined;
      if (at !== dir || git === undefined) return git;
      // The recorded full ref, or the base a person set, names all three Git
      // state keys; an older record with only a short name keeps
      // `baseBranchName` alone, as it did before a base was recorded.
      if (recorded !== undefined) return { ...git, ...baseNamesOf(recorded) };
      return base !== undefined && base !== 'HEAD' ? { ...git, baseBranchName: base } : git;
    };
    const firstGit = gitOf(dir);
    const told = meta === undefined || firstGit === undefined ? meta : { ...meta, git: firstGit };
    /*
     * Every folder the session works in, its own first, each with the git
     * state its own directory answered. The maps below carry each one under
     * its own key, which is what a window looks a folder up by.
     */
    const folders = foldersOf(uri);
    const firstFolder = folders.find((one) => one.path === dir) ?? { path: dir, uri: uriOf(dir) };
    const ordered = [firstFolder, ...folders.filter((one) => one.path !== dir)];
    const gitStates = new Map<string, Record<string, unknown> | undefined>([[dir, firstGit]]);
    for (const one of ordered) {
      if (!gitStates.has(one.path)) gitStates.set(one.path, gitOf(one.path));
    }
    /*
     * The repositories of each folder, as discovery found them: a folder that
     * is in a repository names its own root, and a folder that is not names
     * each repository one level inside it. The map is absent where nothing
     * says the folders are not each their own repository.
     * https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/meta/vscode/agentSessionRepositoriesMeta.ts#L6-L46
     */
    const found = discovered.get(uri);
    const repositories = found?.publish === true ? found.repositories : undefined;
    const nested = found?.nested ?? [];
    for (const root of nested) {
      if (!gitStates.has(root)) gitStates.set(root, gitOf(root));
    }
    /*
     * The folders of a session of several that were read and are not in a
     * repository, by key. Its first folder is the session's own Git state, so
     * it is not one of them.
     * https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/meta/vscode/agentSessionNonRepositoryFoldersMeta.ts#L6-L30
     */
    const nonRepository = ordered.slice(1)
      .filter((one) => nonRepositories.has(one.path))
      .map((one) => folderKeyOf(one.uri));
    const artifacts = kept.artifacts(idOf(uri));
    const baseline = kept.pullRequests(idOf(uri));
    // The directory's facts and the session's baseline meet here: the
    // baseline is one session's and the facts are every session's in the
    // directory, and `session/metaChanged` carries the whole map. Composed
    // once because the keys below carry the same thing, and a second
    // composition is a second thing that can drift.
    // Composed once per folder and kept, so the session's own `github` and
    // the same folder's entry in `githubData` are one object, as they were
    // when the map carried the session folder alone.
    const githubByFolder = new Map<string, Bag | undefined>();
    const githubOf = (at: string): Bag | undefined => {
      if (githubByFolder.has(at)) return githubByFolder.get(at);
      const github = githubFacts.get(at);
      const sessionPr = sessionPrOf(uri, at);
      // The baseline is the branch the session began on, which is its first
      // folder's.
      const atBaseline = at === dir ? baseline : undefined;
      const facts = github === undefined && sessionPr === undefined && atBaseline === undefined
        ? undefined
        : {
          ...github,
          ...sessionPr,
          ...(atBaseline === undefined ? {} : {
            initialPullRequestUrls: atBaseline.initialPullRequestUrls,
            associatedPullRequestUrls: atBaseline.associatedPullRequestUrls,
          }),
        };
      githubByFolder.set(at, facts);
      return facts;
    };
    const github = githubOf(dir);
    const published = [
      ...ordered.map((one) => ({ uri: one.uri, facts: githubOf(one.path) })),
      ...nested.map((root) => ({ uri: uriOf(root), facts: githubOf(root) })),
    ].filter((one): one is { uri: string; facts: Bag } => one.facts !== undefined);
    const pullRequests = pullRequestsMetaOf(uri, dir);
    /*
     * The git state again for each other chat of the session, under the scope
     * of the folders it works in, as VS Code's host writes the git state of a
     * chat that is not the session's default: `gitData` keyed by the scope's
     * id, the hash of its folders' sorted keys, and `workingDirectoryScopeIds`
     * naming the id of each folder list as the chat gives it. The state is
     * the one of the folder the chat's agent runs in, which is the chat's
     * first.
     * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/agentHostGitStateService.ts#L959-L972
     * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/common/agentHostWorkingDirectories.ts#L29-L35
     */
    const held = sessions.get(uri);
    const scopes: { list: string; id: string; git: Record<string, unknown> }[] = [];
    if (held !== undefined) {
      for (const [chatUri, chat] of held.chats) {
        if (chatUri === held.defaultChat) continue;
        const chatFolders = chat.workingDirectories();
        const keys = [...new Set(chatFolders.map(folderKeyOf))].sort();
        const id = createHash('sha1').update(JSON.stringify(keys)).digest('hex');
        const where = chatFolders[0] === undefined ? undefined : localPath(chatFolders[0]);
        const git = where === undefined ? undefined : gitStates.get(where);
        if (git !== undefined) scopes.push({ list: JSON.stringify(chatFolders), id, git });
      }
    }
    // And each repository found inside a folder, under the scope of its root
    // alone, as the reference writes a folder's Git state for it.
    for (const root of nested) {
      const git = gitStates.get(root);
      if (git === undefined) continue;
      const rootFolder = uriOf(root);
      scopes.push({
        list: JSON.stringify([rootFolder]),
        id: createHash('sha1').update(JSON.stringify([folderKeyOf(rootFolder)])).digest('hex'),
        git,
      });
    }
    const folderFailures = ctx.folderFailuresOf(uri);
    // The trees a chat's own move made: the session's own tree is not one.
    const isolatedTrees = (kept.additionalWorktrees?.(idOf(uri)) ?? [])
      .filter((one) => one.chat !== undefined)
      .map((one) => uriOf(one.path));
    return {
      // A plugin's keys first, so the directory's facts win a collision: the
      // plugin's key is its own name and this host's answer about where the
      // session is.
      ...added,
      ...told,
      [WORKING_DIRECTORY_KEY_POLICY_META]: WORKING_DIRECTORY_KEY_POLICY,
      ...(scopes.length === 0 ? {} : {
        gitData: Object.fromEntries(scopes.map((one) => [one.id, one.git])),
        workingDirectoryScopeIds: Object.fromEntries(scopes.map((one) => [one.list, one.id])),
      }),
      /*
       * The same state under the three names it is read by: `githubData`
       * keyed by each folder's key, `workingDirectoryKeys` saying which
       * folder that key is, and `github` for a client that has not moved to
       * the per-folder map. A folder whose directory has answered nothing
       * has no entry: a key published with nothing under it is a different
       * answer from one never published.
       */
      ...(published.length === 0
        ? {}
        : {
          ...(github === undefined ? {} : { github }),
          githubData: Object.fromEntries(published.map((one) => [folderKeyOf(one.uri), one.facts])),
          workingDirectoryKeys: Object.fromEntries(published.map((one) => [one.uri, folderKeyOf(one.uri)])),
        }),
      /*
       * The repositories of each folder, and the folders read and found to be
       * no repository. Both are written only when there is something to say:
       * absent, a client reads each folder as its own repository.
       */
      ...(repositories === undefined ? {} : { [SESSION_REPOSITORIES_META]: repositories }),
      ...(nonRepository.length === 0 ? {} : { [NON_REPOSITORY_FOLDERS_META]: nonRepository }),
      ...(isolatedTrees.length === 0 ? {} : { [SESSION_ISOLATED_CHAT_WORKTREES_META]: isolatedTrees }),
      // The repositories each changeset of a session of several could not
      // read, by changeset URI, as the window names them beside the rows that
      // did load. Empty when every repository answered, or when the owner has
      // one repository and the changeset itself failed.
      ...(Object.keys(folderFailures).length === 0 ? {} : { [CHANGESET_FOLDER_FAILURES_META]: folderFailures }),
      // The session's own, beside the directory's: what the agent recorded
      // as worth coming back to, under the key the reference client reads.
      ...(artifacts !== undefined && artifacts.length > 0 ? { [ARTIFACTS_META]: artifacts } : {}),
      // What GitHub says of each pull request the session shows, keyed by its URL.
      ...(pullRequests === undefined ? {} : { [PULL_REQUESTS_META]: pullRequests }),
    };
  };

  /** One session's attached pull requests in one folder, as `_meta.github` reports them. */
  interface SessionPullRequests {
    pullRequestUrls: string[];
    pullRequestBranchName?: string;
    pullRequestState?: PullRequest['state'];
    pullRequestStateUrl?: string;
  }
  /** Each session's attached pull requests per folder, keyed by session id and then folder path. */
  const sessionGithub = new Map<string, Map<string, SessionPullRequests>>();
  /** The pull requests GitHub last listed for each directory's branch, with when each was opened. */
  const listed = new Map<string, PullRequest[]>();
  /** The branch name `listed.get(dir)` was read for. */
  const listedBranch = new Map<string, string>();
  /** The branch known to already have a pull request in each directory, for `create-pr` gating. */
  const branchPullRequests = new Map<string, { branch: string; urls: string[] }>();
  /** The comparison the reference makes, so a URL with a trailing slash is the same one. */
  const urlKey = (url: string): string => url.trim().replace(/\/+$/, '').toLowerCase();
  /** What GitHub last said of each pull request a directory's sessions show, by directory and then by `urlKey`. */
  const details = new Map<string, Map<string, PullRequest>>();
  const sessionPrOf = (uri: string, dir: string): SessionPullRequests | undefined => sessionGithub.get(idOf(uri))?.get(dir);
  const setSessionPr = (uri: string, dir: string, next: SessionPullRequests | undefined): boolean => {
    const id = idOf(uri);
    let byDir = sessionGithub.get(id);
    const before = byDir?.get(dir);
    if (next === undefined) {
      if (before === undefined) return false;
      byDir?.delete(dir);
      if (byDir !== undefined && byDir.size === 0) sessionGithub.delete(id);
      return true;
    }
    if (isDeepStrictEqual(before, next)) return false;
    if (byDir === undefined) {
      byDir = new Map();
      sessionGithub.set(id, byDir);
    }
    byDir.set(dir, next);
    return true;
  };
  const clearDirSessionPrs = (dir: string): boolean => {
    let changed = false;
    for (const [id, byDir] of [...sessionGithub]) {
      if (!byDir.delete(dir)) continue;
      changed = true;
      if (byDir.size === 0) sessionGithub.delete(id);
    }
    return changed;
  };
  /** Whether a pull request was opened before `uri` began (less clock skew), or has no timestamp before a baseline exists. */
  const isBaselinePullRequest = (
    uri: string,
    pr: PullRequest,
    held: ReturnType<typeof kept.pullRequests>,
  ): boolean => {
    const began = Date.parse(sessions.get(uri)?.createdAt ?? '');
    const opened = Date.parse(pr.createdAt ?? '');
    return Number.isFinite(opened)
      ? Number.isNaN(began) || opened < began - PULL_REQUEST_CLOCK_SKEW_MS
      : held?.initialPullRequestUrls === undefined;
  };
  /**
   * Whether another session already claims `url` in `dir`.
   *
   * A session claims a pull request when it recorded it as an artifact, took it
   * over via `create-pr`, or holds it in its attached list without having
   * inherited it in its baseline. A second session sharing the same folder will
   * not auto-attach a pull request another session already owns.
   */
  const claimedByOther = (uri: string, dir: string, url: string): boolean => {
    const self = idOf(uri);
    const key = urlKey(url);
    for (const [otherId, byDir] of sessionGithub) {
      if (otherId === self) continue;
      const held = byDir.get(dir);
      if (held === undefined || !held.pullRequestUrls.some((one) => urlKey(one) === key)) continue;
      const initial = kept.pullRequests(otherId)?.initialPullRequestUrls ?? [];
      if (!initial.some((one) => urlKey(one) === key)) return true;
    }
    for (const otherId of kept.sessions()) {
      if (otherId === self) continue;
      const associated = kept.pullRequests(otherId)?.associatedPullRequestUrls ?? [];
      if (associated.some((one) => urlKey(one) === key)) return true;
      if (artifactsIn(kept.artifacts(otherId)).some((one) => one.type === 'pullRequest' && one.link !== undefined && urlKey(one.link) === key)) {
        return true;
      }
    }
    return false;
  };
  /** Update the held pull request state on any session in `dir` whose selected pull request matches `answered`. */
  const syncKnownStates = (dir: string, answered: readonly PullRequest[]): boolean => {
    if (answered.length === 0) return false;
    const byKey = new Map(answered.map((one) => [urlKey(one.url), one]));
    let changed = false;
    for (const uri of havingFolder(dir)) {
      const held = sessionPrOf(uri, dir);
      const first = held?.pullRequestUrls[0];
      if (held === undefined || first === undefined) continue;
      const matched = byKey.get(urlKey(first));
      if (matched === undefined) continue;
      const next: SessionPullRequests = { ...held, pullRequestState: matched.state, pullRequestStateUrl: first };
      if (setSessionPr(uri, dir, next)) changed = true;
    }
    return changed;
  };
  /** Whether the session or the directory's current branch already has a pull request on `branch`. */
  const hasPullRequestOnBranch = (uri: string, dir: string, branch: string | undefined): boolean => {
    if (typeof branch !== 'string') return false;
    const own = sessionPrOf(uri, dir);
    if (own !== undefined && own.pullRequestUrls.length > 0 && own.pullRequestBranchName === branch) return true;
    if (ctx.rootConfig.autoAttachPullRequests === false) return false;
    const known = branchPullRequests.get(dir);
    return known !== undefined && known.branch === branch && known.urls.length > 0;
  };
  const sessionPullRequestUrls = (uri: string, dir: string): string[] => sessionPrOf(uri, dir)?.pullRequestUrls ?? [];
  const sessionPullRequestBranch = (uri: string, dir: string): string | undefined => sessionPrOf(uri, dir)?.pullRequestBranchName;
  /**
   * A session's own pull requests: its pull request artifacts and the ones
   * associated with it, as VS Code's restricted reconciliation names its
   * candidates.
   * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/agentHostPullRequestAssociationResolver.ts#L249-L258
   */
  const candidatesOf = (uri: string): string[] => [
    ...artifactsIn(kept.artifacts(idOf(uri))).filter((one) => one.type === 'pullRequest').map((one) => String(one.link)),
    ...(kept.pullRequests(idOf(uri))?.associatedPullRequestUrls ?? []),
  ];
  /**
   * Every pull request a session shows, as VS Code's window lists them: its
   * attached branch pull requests, then its own, each once, as many as the
   * GitHub state holds.
   * https://github.com/microsoft/vscode/blob/6e68549edb69380c9316e49df5d3795d5064a2b0/src/vs/workbench/contrib/sessions/common/github/sessionGitHubReferences.ts#L62-L121
   */
  const sessionUrls = (uri: string): string[] => {
    const dir = dirOf(uri);
    const held = dir === undefined ? undefined : sessionPrOf(uri, dir)?.pullRequestUrls;
    const dirs = Array.isArray(held) ? held.filter((one): one is string => typeof one === 'string') : [];
    return pullRequestUrlsOf([...dirs, ...candidatesOf(uri)]);
  };
  /**
   * What GitHub said of each pull request a session shows, keyed by its URL,
   * or nothing when none is held. A description is cut at
   * `PULL_REQUEST_BODY_LIMIT`, and `bodyTruncated` says so.
   */
  const pullRequestsMetaOf = (uri: string, dir: string): Bag | undefined => {
    const held = details.get(dir);
    if (held === undefined) return undefined;
    const entries = sessionUrls(uri).flatMap((url) => {
      const one = held.get(urlKey(url));
      if (one === undefined) return [];
      const cut = one.body !== undefined && one.body.length > PULL_REQUEST_BODY_LIMIT;
      return [[url, cut ? { ...one, body: (one.body as string).slice(0, PULL_REQUEST_BODY_LIMIT), bodyTruncated: true } : one] as const];
    });
    return entries.length === 0 ? undefined : Object.fromEntries(entries);
  };
  /** Hold what GitHub said of each of `answered` for `dir`, answering whether anything held changed. */
  const holdDetails = (dir: string, answered: readonly PullRequest[]): boolean => {
    let held = details.get(dir);
    if (held === undefined) {
      held = new Map();
      details.set(dir, held);
    }
    let changed = false;
    for (const one of answered) {
      const key = urlKey(one.url);
      if (isDeepStrictEqual(held.get(key), one)) continue;
      held.set(key, one);
      changed = true;
    }
    return changed;
  };
  /**
   * Read each of `urls` by its page and hold the answer, answering whether
   * anything held changed.
   *
   * A pull request held as merged is not read again, as VS Code's window
   * stops reading one. A read that fails keeps what was held, and the next
   * URL is read.
   * https://github.com/microsoft/vscode/blob/6e68549edb69380c9316e49df5d3795d5064a2b0/src/vs/sessions/contrib/github/browser/github.contribution.ts#L264-L275
   */
  const readDetails = async (dir: string, urls: readonly string[], token: string | undefined): Promise<boolean> => {
    const byUrl = options.github?.byUrl;
    if (byUrl === undefined) return false;
    let changed = false;
    for (const url of urls) {
      if (details.get(dir)?.get(urlKey(url))?.state === 'merged') continue;
      let one;
      try {
        one = await byUrl.call(options.github, url, token, dir);
      }
      catch (error) {
        log.error(`${dir}: GitHub did not answer for ${url}: ${error instanceof Error ? error.message : String(error)}`);
        continue;
      }
      if (one !== undefined) {
        if (holdDetails(dir, [one])) changed = true;
        if (syncKnownStates(dir, [one])) changed = true;
      }
    }
    return changed;
  };
  /** The token a client lent for GitHub, or nothing. */
  const githubToken = (): string | undefined => options.github === undefined
    ? undefined
    : getAuthToken(String(options.github.resource.resource ?? ''), normalizeScopes(options.github.resource.scopes_supported));
  /**
   * Pull request URLs as VS Code's host writes them into a session's GitHub
   * state, most recent first: a pull request's URL with its host in lower case
   * and no trailing slash, each once by the reference's comparison, and
   * `MAX_SESSION_PULL_REQUEST_REFERENCES` of them at most. A URL is read as
   * VS Code's pattern reads one, `https://<host>/<owner>/<repo>/pull/<number>`
   * with one trailing slash at most, and any other is kept as it is.
   * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/common/state/sessionState.ts#L1435-L1447
   */
  const pullRequestUrlsOf = (urls: readonly string[]): string[] => {
    const seen = new Set<string>();
    return urls
      .map((url) => {
        const parts = url.startsWith('https://') ? url.slice('https://'.length).split('/') : [];
        if (parts.length === 6 && parts[5] === '') parts.pop();
        const [host, owner, repo, pull, number] = parts;
        if (parts.length !== 5 || !host || !owner || !repo || pull !== 'pull' || !number
          || ![...number].every((digit) => digit >= '0' && digit <= '9')) return url;
        return `https://${host.toLowerCase()}/${owner}/${repo}/pull/${number}`;
      })
      .filter((url) => {
        const key = urlKey(url);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .slice(0, MAX_SESSION_PULL_REQUEST_REFERENCES);
  };
  /**
   * GitHub state with a pull request moved to the front of its list, the list
   * kept behind it, with the branch it is for, and the held state kept only
   * where it names that pull request, in any case, as VS Code's host writes it.
   * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/common/state/sessionState.ts#L1448-L1465
   */
  const withMostRecentSessionPullRequest = (held: Partial<SessionPullRequests> | undefined, url: string, branch: string): SessionPullRequests => {
    const urls = Array.isArray(held?.pullRequestUrls) ? held.pullRequestUrls.filter((one): one is string => typeof one === 'string') : [];
    const pullRequestUrls = pullRequestUrlsOf([url, ...urls]);
    const pullRequestState = held?.pullRequestState;
    const pullRequestStateUrl = held?.pullRequestStateUrl;
    const stateApplies = typeof pullRequestStateUrl === 'string' && pullRequestStateUrl.toLowerCase() === pullRequestUrls[0]?.toLowerCase();
    return {
      pullRequestUrls,
      pullRequestBranchName: branch,
      ...(stateApplies && pullRequestState !== undefined ? { pullRequestState, pullRequestStateUrl } : {}),
    };
  };
  const attachedPullRequest = (
    held: Partial<SessionPullRequests> | undefined,
    pr: PullRequest,
    branch: string,
  ): SessionPullRequests => {
    const base = withMostRecentSessionPullRequest(held, pr.url, branch);
    const stateUrl = base.pullRequestUrls[0];
    return stateUrl === undefined
      ? base
      : { ...base, pullRequestState: pr.state, pullRequestStateUrl: stateUrl };
  };
  /**
   * Add to a session's pull request baseline what VS Code's host adds to one.
   *
   * Only a folder-isolated session has a baseline, or one that holds one
   * already; a worktree session has none. A session on a host with no
   * worktrees to make works in its folder, so it is a folder session too. A
   * pull request its directory's
   * branch lists goes in when GitHub says it was opened before the session
   * began, less five minutes of clock skew, or, with no time given, while the
   * session holds no baseline yet; one the session already relates or another
   * session claims is left out. A folder session whose branch lists none holds
   * an empty one.
   * Called when GitHub answers for the directory and when a session opens
   * onto an answer already held.
   * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/agentHostGitStateService.ts#L396-L411
   */
  const captureBaseline = (uri: string): void => {
    const id = idOf(uri);
    const dir = dirOf(uri);
    const found = dir === undefined ? [] : listed.get(dir) ?? [];
    if (dir !== undefined && ctx.rootConfig.autoAttachPullRequests !== false && sessionPrOf(uri, dir) === undefined) {
      const branch = listedBranch.get(dir);
      const git = (options.directories?.meta(dir) as { git?: Record<string, unknown> } | undefined)?.git;
      const newest = found[0];
      if (newest !== undefined && branch !== undefined && branch === git?.branchName && branch !== git?.baseBranchName
        && !claimedByOther(uri, dir, newest.url)) {
        setSessionPr(uri, dir, attachedPullRequest(undefined, newest, branch));
      }
    }
    const held = kept.pullRequests(id);
    if (ctx.decided.get(uri)?.isolation === 'worktree' && held?.initialPullRequestUrls === undefined) return;
    const related = new Set([...(held?.initialPullRequestUrls ?? []), ...(held?.associatedPullRequestUrls ?? [])].map(urlKey));
    const added = found.filter((one) => {
      if (related.has(urlKey(one.url))) return false;
      if (dir !== undefined && claimedByOther(uri, dir, one.url)) return false;
      return isBaselinePullRequest(uri, one, held);
    }).map((one) => one.url);
    if (held?.initialPullRequestUrls !== undefined && added.length === 0) return;
    kept.setPullRequests(id, {
      ...held,
      // The newly found first, as VS Code's host adds one to the baseline.
      initialPullRequestUrls: pullRequestUrlsOf([...added, ...(held?.initialPullRequestUrls ?? [])]),
      associatedPullRequestUrls: held?.associatedPullRequestUrls ?? [],
    });
  };
  /**
   * Move a pull request out of the baseline and into the session's own.
   *
   * Called when the pull request becomes the session's, which is the
   * `create-pr` association. The URL leads the associated list, leaves the
   * initial one whatever spelling it arrived with, and `pullRequestUrls` is
   * left alone: that is the directory's whole set and `refreshPullRequests`
   * is its writer.
   */
  const promotePullRequest = (uri: string, url: string): void => {
    const held = kept.pullRequests(idOf(uri));
    const promoted = urlKey(url);
    kept.setPullRequests(idOf(uri), {
      initialPullRequestUrls: (held?.initialPullRequestUrls ?? []).filter((one) => urlKey(one) !== promoted),
      associatedPullRequestUrls: pullRequestUrlsOf([url, ...(held?.associatedPullRequestUrls ?? [])]),
    });
  };
  /**
   * Replace what a session recorded, and say so.
   *
   * `session/metaChanged` carries the whole map, which `metaOf` composes; the
   * row moves with it, since the window draws the pills from the row.
   */
  const setArtifacts = (uri: string, list: Bag[]): void => {
    kept.setArtifacts(idOf(uri), list);
    // The whole map, running or not: the action replaces it, and a session's
    // state holds its origin and owner beside its artifacts, as VS Code's host
    // merges every producer's keys into the one it publishes.
    const meta = describes(uri)._meta as Bag | undefined;
    dispatch(uri, { type: 'session/metaChanged', ...(meta ? { _meta: meta } : {}) });
    ctx.markSummaryDirty(uri);
    ctx.artifactsChanged(uri);
  };
  /**
   * What a session's `_meta` holds because of its agent.
   *
   * While something runs it, read off the backend's own state rather than kept
   * here, so a key it adds or drops is one this host follows without having to
   * know about it. While nothing runs it, the `_meta` the backend put on the
   * row it listed - kept by `registerListedSession`, which is where a browsed session is
   * remembered. A running agent's map replaces the listed one whole: the agent
   * knows the session as it is now, and the row knew it as the listing did.
   */
  const agentMeta = (uri: string): Bag => {
    const held = sessions.get(uri);
    const lead = held === undefined ? undefined : leadOf(held);
    if (lead === undefined) return listedMeta.get(uri) ?? {};
    const meta = (lead.sessionState() as { _meta?: unknown } | undefined)?._meta;
    return typeof meta === 'object' && meta !== null ? (meta as Bag) : {};
  };

  /**
   * What is true of a session because of where it is.
   *
   * Spread into a `SessionState` and into a `SessionSummary` alike, so only
   * fields both declare belong here - see `changesetsOf` for the one that had
   * to come out.
   */
  /**
   * Whether a session can move under another session: moving chats is on, and
   * its default chat is its only chat, its workers apart.
   * https://github.com/microsoft/vscode/blob/ddbdd50a9ed1/src/vs/platform/agentHost/node/agentHostChatMovability.ts#L496-L509
   */
  const sessionMovable = (uri: string): boolean => {
    if (ctx.rootConfig['chatMoves.enabled'] !== true) return false;
    const held = sessions.get(uri);
    return held !== undefined && [...held.chats.keys()].every((chat) => chat === held.defaultChat);
  };

  const describes = (uri: string): Bag => {
    const dir = dirOf(uri);
    /*
     * Whose a session is, as a typed reference, and nothing where nobody owns
     * it - a host with no users directory has no person to name.
     *
     * Read before the early return below, because a session in no directory is
     * exactly the one that still says whose it is, and its owner is no fact of
     * where it is.
     */
    const owner = kept.owner(idOf(uri));
    /*
     * Where a window sent this session from, and what it was made by.
     *
     * The window's own keys, written where the window reads them: the origin
     * it sent, the depth that came with it and the session that made this one.
     * The origin is a fact about the session and not about its directory, so
     * it is here rather than in `metaOf` - a session sent here may be in no
     * directory at all, and the window that sent it still reads its summary.
     *
     * The depth is the deeper of what this host holds and what the origin
     * says, which is the window's own arithmetic: a session sent on from here
     * is that much further from the one that began the work.
     */
    const origin = kept.remoteOrigin?.(idOf(uri));
    const made = kept.createdBy?.(idOf(uri));
    const multiRoot = kept.multiRoot?.(idOf(uri));
    /*
     * The map has two producers and both have to be in it.
     *
     * The backend adds its own keys beside the protocol's fields - the model a
     * session is on is one - and this host adds the directory's facts. Every
     * place a session is described spreads this helper, and `_meta` is
     * replaced whole rather than merged, so a description that carried only
     * this host's keys would erase the backend's on the state, on the browsed
     * state, on the row and on the notification alike.
     *
     * The host's keys win a collision: a fact read from the directory is this
     * host's answer about where the session is, and the backend has no way to
     * know it.
     */
    const byAgent = agentMeta(uri);
    const sent = {
      ...(origin === undefined
        ? {}
        : { [REMOTE_ORIGIN_META]: { session: origin.session, chat: origin.chat, depth: origin.depth }, [SPAWN_DEPTH_META]: depthOf(byAgent, origin) }),
      ...(made === undefined ? {} : { [CREATED_BY_META]: made }),
      ...(multiRoot === undefined ? {} : { [MULTI_ROOT_META]: multiRoot }),
      // A backend's session made outside this host and adopted by nobody here,
      // marked where the window reads it.
      ...(ctx.isExternal(uri) ? { [SESSION_META_EXTERNAL_KEY]: true } : {}),
      // And one working in its own scratch folder, which the window draws as a
      // chat with no workspace.
      ...(isWorkspaceless(uri, dir) ? { [SESSION_META_WORKSPACELESS_KEY]: true } : {}),
      // And one that can move under another session, as VS Code's host says it.
      ...(sessionMovable(uri) ? { [SESSION_MOVABLE_META]: true } : {}),
    };
    // The sandbox's floor and each chat's applied state, the host's own keys.
    const sandbox = ctx.sandbox.meta(uri);
    if (dir === undefined) {
      const meta = { ...byAgent, ...pluginMeta(uri), ...sandbox, ...sent, ...(owner === undefined ? {} : { 'ahpd.owner': owner }) };
      return Object.keys(meta).length === 0 ? {} : { _meta: meta };
    }
    /*
     * The project, the repository the directory is in, as VS Code's agents
     * name it: a worktree's session is in the repository it was cut from, and
     * a folder outside git is in none. Anything past the path is the host's to
     * be told, not this file's to go and find - `git` is a binary, and a host
     * may be given none.
     * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/copilot/copilotGitProject.ts#L18-L30
     */
    const project = options.directories?.project?.(dir);
    const told = metaOf(uri);
    const meta = { ...byAgent, ...told, ...sandbox, ...sent, ...(owner === undefined ? {} : { 'ahpd.owner': owner }) };
    return {
      ...(project === undefined ? {} : { project }),
      ...(Object.keys(meta).length === 0 ? {} : { _meta: meta }),
      // Not `changes`: `SessionSummary` declares it and `SessionState` does
      // not, so it goes on the row rather than in both - which is the rule
      // this helper states and had broken.

    };
  };

  /** Every session in a directory, since a fact is the directory's. */
  const inThere = (dir: string): string[] => [...sessions.keys()].filter((uri) => dirOf(uri) === dir);
  /** The base ref of the sessions in a directory, for a facts read to count commits ahead against. */
  const baseRefFor = (dir: string): string | undefined => {
    for (const uri of inThere(dir)) {
      const ref = kept.baseRef?.(idOf(uri)) ?? worktreeOf(uri)?.baseRef;
      if (ref !== undefined) return ref;
    }
    return undefined;
  };
  /** Each of `uris` says its `_meta`, and its row, as VS Code's producers dispatch `session/metaChanged`. */
  const sayMeta = (uris: Iterable<string>): void => {
    for (const uri of uris) {
      const meta = describes(uri)._meta as Bag | undefined;
      dispatch(uri, { type: 'session/metaChanged', ...(meta ? { _meta: meta } : {}) });
      ctx.markSummaryDirty(uri);
      // And the verbs, since a branch that gained a pull request offers
      // different ones from a branch that lacks it.
      operationsMoved(uri);
    }
  };
  /** `_meta` changed for the sessions in a directory. */
  const metaChanged = (dir: string): void => sayMeta(inThere(dir));

  /**
   * The sessions in a directory that a move of its changesets is told to.
   *
   * Every running one, and each catalogued one that is not running whose
   * changeset a connection watches.
   */
  const toldIn = (dir: string): string[] => {
    const told = new Set(inThere(dir));
    for (const connection of connections) {
      for (const channel of connection.activeSubscriptions) {
        const at = changesetAt(channel);
        if (at === undefined || at.dir !== dir) continue;
        if (!sessions.has(at.owner) && owners.has(at.owner)) told.add(at.owner);
      }
    }
    return [...told];
  };

  /**
   * Whether any connection is watching a changeset of a session in `dir`.
   *
   * The uncommitted changeset is only worth re-reading for a client that is
   * showing it: a directory nobody is looking at has nothing to update, and
   * `git status` is not free.
   */
  const watchedIn = (dir: string): boolean => {
    const told = toldIn(dir);
    if (told.length === 0) return false;
    for (const connection of connections) {
      for (const channel of connection.activeSubscriptions) {
        if (told.some((uri) => changesetOf(channel, uri))) return true;
      }
    }
    return false;
  };

  /** The session directory a path or a `file:` URI is inside, longest first. */
  const dirOfFile = (uri: string): string | undefined => {
    const path = localPath(uri);
    const dirs = new Set<string>();
    for (const uri_ of sessions.keys()) {
      const dir = dirOf(uri_);
      if (dir !== undefined) dirs.add(dir);
    }
    return [...dirs]
      // The system's separator, which is what `localPath` answers in.
      .filter((dir) => path === dir || path.startsWith(dir.endsWith(sep) ? dir : `${dir}${sep}`))
      .sort((a, b) => b.length - a.length)[0];
  };

  /** A write that landed through the host moves the changeset of its directory. */
  const wroteThrough = (uri: string): void => {
    const dir = dirOfFile(uri);
    if (dir !== undefined) void refreshWatched(dir);
  };

  /** The directories with a re-read in flight, and one waiting behind it. */
  const refreshing = new Set<string>();
  const waiting = new Set<string>();

  /**
   * A re-read of one directory, watched-only and coalesced.
   *
   * Every trigger below ends here. A move runs `git status` and `git diff`,
   * which is not free, so it happens only while a client watches a changeset of
   * a session in this directory, and a burst is at most two re-reads: one
   * running and one waiting behind it.
   */
  const refreshWatched = async (dir: string): Promise<void> => {
    if (refreshing.has(dir)) {
      waiting.add(dir);
      return;
    }
    refreshing.add(dir);
    try {
      for (;;) {
        waiting.delete(dir);
        if (!watchedIn(dir)) return;
        let moved = false;
        try {
          moved = await options.changes?.refresh?.(dir) ?? false;
        }
        catch {
          moved = false;
        }
        /*
         * What moved, said to each session there. A directory removed while
         * this ran fails the reads that describe it, and every caller starts
         * this without waiting, so a failure ends the re-read here instead of
         * leaving a rejection nobody handles.
         */
        if (moved) {
          try {
            for (const uri of toldIn(dir)) {
              // Only a list that differs from the one the session's state
              // holds, as `readFacts` says one.
              const changesets = catalogueOf(uri, dir);
              if (!ctx.relaysChangesets(uri) && !isDeepStrictEqual(ctx.stateOf(uri)?.changesets ?? [], changesets))
                dispatch(uri, { type: 'session/changesetsChanged', changesets });
              ctx.chatChangesetsMoved(uri);
              ctx.markSummaryDirty(uri);
              await contentMoved(uri);
            }
          }
          catch {
            return;
          }
        }
        if (!waiting.has(dir)) return;
      }
    }
    finally {
      refreshing.delete(dir);
    }
  };

  /**
   * Whether a client watches a changeset of a session that works in `dir`, in
   * any position.
   *
   * A session's changesets are read in its first folder, so a folder that is
   * not the first has none of its own: its facts stay current while a client
   * watches a changeset of a session working there.
   */
  const folderWatched = (dir: string): boolean => {
    const there = havingFolder(dir);
    if (there.length === 0) return false;
    for (const connection of connections) {
      for (const channel of connection.activeSubscriptions) {
        if (there.some((uri) => changesetOf(channel, uri))) return true;
      }
    }
    return false;
  };
  /**
   * Read one folder's facts again, and tell every session that works in it.
   *
   * A folder that is not a session's first has no changesets of its own, so
   * its events re-read the facts and the pull requests, and not the changes.
   */
  const refreshFolderFacts = (dir: string): void => {
    void (async () => {
      const facts = await options.directories?.refresh?.(dir) === true;
      const pullRequests = await refreshPullRequests(dir);
      if (facts || pullRequests) sayMeta(havingFolder(dir));
    })().catch(() => {});
  };

  /** A source watch per directory, opened when the first changeset there is read, and per other folder of its sessions. */
  const dirWatchers = new Map<string, () => void>();
  /** The pull request poll of each watched directory, with whether a tick is reading. */
  const polls = new Map<string, { timer: ReturnType<typeof setInterval>; reading: boolean }>();
  /**
   * Read again each pull request held for `dir` that is not merged, while a
   * client watches it, so a merge made on GitHub outside any turn shows within
   * `PULL_REQUEST_POLL_MS`. A tick that finds the one before it still reading
   * reads nothing.
   */
  const pollPullRequests = (dir: string): void => {
    if (polls.has(dir) || options.github?.byUrl === undefined) return;
    const poll = {
      reading: false,
      timer: setInterval(() => {
        if (poll.reading || !watchedIn(dir)) return;
        const open = [...(details.get(dir)?.values() ?? [])].filter((one) => one.state !== 'merged').map((one) => one.url);
        if (open.length === 0) return;
        poll.reading = true;
        void readDetails(dir, open, githubToken())
          .then((changed) => { if (changed) metaChanged(dir); }, () => {})
          .finally(() => { poll.reading = false; });
      }, PULL_REQUEST_POLL_MS),
    };
    poll.timer.unref?.();
    polls.set(dir, poll);
  };
  const stopWatchingDir = (dir: string): void => {
    dirWatchers.get(dir)?.();
    dirWatchers.delete(dir);
    const poll = polls.get(dir);
    if (poll !== undefined) clearInterval(poll.timer);
    polls.delete(dir);
  };
  /**
   * Open a source watch on `dir` unless one is open, and on each event read
   * what that folder is: its changesets where a client watches them, and
   * otherwise its facts while a client watches a session working there.
   */
  const startFolderWatch = (dir: string): void => {
    if (dirWatchers.has(dir)) return;
    const moved = (): void => {
      if (watchedIn(dir)) void refreshWatched(dir);
      else if (folderWatched(dir)) refreshFolderFacts(dir);
      // The last session left: nothing here is worth a watcher, so this closes
      // the handle rather than leaving it firing for nobody.
      else stopUnwatched(dir);
    };
    const stop = options.changes?.watch?.(dir, moved);
    if (stop === undefined) return;
    dirWatchers.set(dir, stop);
    /*
     * A change made while the source was arming its watch reached no watcher,
     * so the directory is read again once it says it is armed - unless this
     * watch was stopped by then.
     */
    void stop.ready?.then(() => {
      if (dirWatchers.get(dir) === stop) moved();
    }, () => {});
  };
  /**
   * Watch the folder a session's changesets are read in, and every other
   * folder of that session.
   *
   * Each folder has its own git state, so a client that reads one changeset
   * makes all of its session's folders worth watching.
   */
  const startWatchingDir = (dir: string): void => {
    pollPullRequests(dir);
    startFolderWatch(dir);
    for (const uri of inThere(dir)) {
      for (const one of foldersOf(uri)) startFolderWatch(one.path);
    }
  };

  /**
   * A folder being read while a turn writes there: the sessions whose turn is
   * running, and the timer or the watch that reads it.
   *
   * One of each per folder, so two sessions working in the same place share a
   * timer or a watch, and neither closes it while the other's turn runs.
   */
  interface TurnReading {
    sessions: Set<string>;
    timer?: ReturnType<typeof setInterval> | undefined;
    /** Whether the read a tick started is still running, which skips the next tick. */
    reading: boolean;
    stop?: (() => void) | undefined;
  }
  const turnReadings = new Map<string, TurnReading>();

  /** Whether the session's own chat has a turn running, which is the turn a person reads. */
  const turnRuns = (uri: string): boolean => {
    const chat = sessions.get(uri)?.defaultChat;
    const state = chat === undefined ? undefined : ctx.stateOf(chat);
    return state?.activeTurn !== undefined && state.activeTurn !== null;
  };

  /** Close the timer or the watch a folder holds, and forget the folder. */
  const closeTurnReading = (dir: string, held: TurnReading): void => {
    if (held.timer !== undefined) clearInterval(held.timer);
    held.timer = undefined;
    held.stop?.();
    held.stop = undefined;
    if (turnReadings.get(dir) === held) turnReadings.delete(dir);
  };

  /** Drop the sessions whose turn no longer runs, and close the folder when none is left. */
  const pruneTurnReading = (dir: string, held: TurnReading): void => {
    for (const uri of [...held.sessions]) {
      if (!sessions.has(uri) || !turnRuns(uri)) held.sessions.delete(uri);
    }
    if (held.sessions.size > 0) return;
    closeTurnReading(dir, held);
  };

  /** Read the folder on every tick, and skip a tick while the read before it runs. */
  const pollTurnWrites = (dir: string, held: TurnReading): void => {
    if (held.stop !== undefined) {
      held.stop();
      held.stop = undefined;
    }
    if (held.timer !== undefined) return;
    held.timer = setInterval(() => {
      pruneTurnReading(dir, held);
      if (held.timer === undefined) return;
      // Two reads of one folder at once add nothing, and `git status` is not free.
      if (held.reading || !watchedIn(dir)) return;
      held.reading = true;
      void refreshWatched(dir).finally(() => {
        held.reading = false;
        pruneTurnReading(dir, held);
      });
    }, TURN_WRITE_POLL_MS);
    held.timer.unref?.();
  };

  /** Read the folder when its working tree changes, which a command's write does. */
  const watchTurnWrites = (dir: string, held: TurnReading): void => {
    if (held.timer !== undefined) {
      clearInterval(held.timer);
      held.timer = undefined;
      held.reading = false;
    }
    if (held.stop !== undefined) return;
    const stop = options.changes?.watchTree?.(dir, () => {
      pruneTurnReading(dir, held);
      if (held.sessions.size === 0) return;
      void refreshWatched(dir);
    });
    if (stop === undefined) {
      // A failed watch leaves the turn's end to read the folder again, and the
      // next turn start or end tries the watch once more.
      log.warn(`watching ${dir} for a turn's writes failed; its changes show when the turn ends`);
      return;
    }
    held.stop = stop;
  };

  /** Read `dir` while the session's turn runs, under the mode set now. */
  const startTurnReading = (dir: string, uri: string): void => {
    let held = turnReadings.get(dir);
    if (held === undefined) {
      held = { sessions: new Set(), reading: false };
      turnReadings.set(dir, held);
    }
    held.sessions.add(uri);
    if (ctx.turnWrites === 'watch') watchTurnWrites(dir, held);
    else pollTurnWrites(dir, held);
  };

  /** Drop the session from every folder, and close the folders no other turn reads. */
  const stopTurnReading = (uri: string): void => {
    for (const [dir, held] of [...turnReadings]) {
      held.sessions.delete(uri);
      if (held.sessions.size === 0) {
        closeTurnReading(dir, held);
        continue;
      }
      // A watch that failed is tried again as another turn there ends.
      if (ctx.turnWrites === 'watch' && held.stop === undefined) watchTurnWrites(dir, held);
    }
  };

  /*
   * The session's own turn starts and ends on the event stream, where every
   * action a person or a backend does passes. A worker's turn is not the
   * session's and neither is another chat's, so the default chat's active turn
   * is what both halves read, after its state has taken the action.
   */
  ctx.sessionEvents.turns((turn) => {
    for (const one of foldersOf(turn.session)) startTurnReading(one.path, turn.session);
  });
  ctx.sessionEvents.watch((event) => {
    if (event.kind !== 'turnCompleted' && event.kind !== 'turnCancelled' && event.kind !== 'turnFailed') return;
    if (turnRuns(event.session)) return;
    stopTurnReading(event.session);
  });

  /** The watch on a directory, closed once no client watches a changeset of a session working in it. */
  const stopUnwatched = (dir: string): void => {
    for (const at of [dir, ...dirWatchers.keys()]) {
      if (watchedIn(at) || folderWatched(at)) continue;
      stopWatchingDir(at);
    }
    // A session that went while its turn ran leaves no end event, so its
    // folders are pruned here, where a session's going already lands.
    for (const [at, held] of [...turnReadings]) pruneTurnReading(at, held);
  };
  /**
   * Ask GitHub about the branch a directory is on, answering whether what it
   * said differs from what was held.
   *
   * Only where the git facts name a GitHub remote. The pull request of the
   * branch is looked up as VS Code's host looks one up for a session: with the
   * root's `autoAttachPullRequests` on, for a branch that is not the base, and
   * until one is known for that branch; the one found goes first and the ones
   * known stay behind it, so a switch to a branch with none keeps them. A
   * known one's state is read again whenever the folder is, as VS Code's host
   * syncs a pull request's status on a git state refresh. With the setting
   * off nothing is looked up, and the list keeps the pull requests a session
   * there recorded or associated, as VS Code's restricted reconciliation keeps
   * the artifact and explicit ones.
   * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/agentHostGitStateService.ts#L175-L275
   * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/agentHostPullRequestAssociationResolver.ts#L203-L265
   * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/agentHostPullRequestStatusService.ts#L142-L144
   *
   * Asked with a token a client lent when one has, and otherwise however the
   * port can; an answer that fails keeps what was held, since the network
   * being down is not the pull request being gone.
   */
  const refreshPullRequests = async (dir: string, forSession?: string, reason?: FactsRefreshReason): Promise<boolean> => {
    if (options.github === undefined) return false;
    const git = (options.directories?.meta(dir) as { git?: Record<string, unknown> } | undefined)?.git;
    const owner = git?.githubOwner;
    const repo = git?.githubRepo;
    const branch = git?.branchName;
    if (typeof owner !== 'string' || typeof repo !== 'string') {
      details.delete(dir);
      listed.delete(dir);
      listedBranch.delete(dir);
      branchPullRequests.delete(dir);
      const clearedSessions = clearDirSessionPrs(dir);
      return githubFacts.delete(dir) || clearedSessions;
    }
    const token = githubToken();
    /** The URLs the branch read of this pass answered, which the session reads skip. */
    const answeredNow = new Set<string>();
    /**
     * After the branch, each pull request a session in `dir` shows, with the
     * setting on or off, as VS Code's window reads every one it lists. Answers
     * whether the branch's state or anything held moved.
     */
    const withSessions = async (moved: boolean): Promise<boolean> => {
      const scope = forSession !== undefined ? [forSession] : inThere(dir);
      const urls = [...new Set(scope.flatMap(sessionUrls))].filter((url) => !answeredNow.has(urlKey(url)));
      const read = await readDetails(dir, urls, token);
      return moved || read;
    };
    const beforeRepo = githubFacts.get(dir);
    let repoMoved = beforeRepo === undefined || beforeRepo.owner !== owner || beforeRepo.repo !== repo;
    if (repoMoved) {
      if (beforeRepo !== undefined) {
        clearDirSessionPrs(dir);
        listed.delete(dir);
        listedBranch.delete(dir);
        branchPullRequests.delete(dir);
      }
      githubFacts.set(dir, { owner, repo });
    }
    if (ctx.rootConfig.autoAttachPullRequests === false) {
      /*
       * Each session's lists kept to its own candidates, its pull request
       * artifacts and the ones associated with it, as VS Code's restricted mode
       * keeps a session's state: its baseline as well, and the selected pull
       * request with its status gone where the list's first is no candidate.
       * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/agentHostPullRequestAssociationResolver.ts#L392-L418
       */
      let moved = repoMoved;
      const scope = forSession !== undefined ? [forSession] : havingFolder(dir);
      for (const uri of scope) {
        const own = new Set(candidatesOf(uri).map(urlKey));
        const baseline = kept.pullRequests(idOf(uri));
        if (baseline?.initialPullRequestUrls !== undefined) {
          const initial = baseline.initialPullRequestUrls.filter((url) => own.has(urlKey(url)));
          if (initial.length !== baseline.initialPullRequestUrls.length) {
            kept.setPullRequests(idOf(uri), { ...baseline, initialPullRequestUrls: initial });
            moved = true;
          }
        }
        const heldPr = sessionPrOf(uri, dir);
        if (heldPr !== undefined) {
          const restricted = heldPr.pullRequestUrls.filter((url) => own.has(urlKey(url)));
          const keepsSelected = heldPr.pullRequestUrls[0] !== undefined
            && restricted[0] !== undefined
            && urlKey(heldPr.pullRequestUrls[0]) === urlKey(restricted[0]);
          const next = keepsSelected
            ? { ...heldPr, pullRequestUrls: restricted }
            : restricted.length > 0 ? { pullRequestUrls: restricted } : undefined;
          if (setSessionPr(uri, dir, next)) moved = true;
        }
      }
      return withSessions(moved);
    }
    if (typeof branch !== 'string' || branch === git?.baseBranchName) return withSessions(repoMoved);
    const there = havingFolder(dir);
    const target = forSession ?? (there.length === 1 ? there[0] : undefined);
    const heldPr = target === undefined ? undefined : sessionPrOf(target, dir);
    const answered = heldPr !== undefined && heldPr.pullRequestBranchName === branch;
    if (answered && heldPr.pullRequestUrls[0] === undefined) return withSessions(repoMoved);
    let found;
    try {
      found = answered && options.github.byUrl !== undefined
        ? await options.github.byUrl(heldPr.pullRequestUrls[0] as string, token, dir).then((one) => (one === undefined ? [] : [one]))
        : await options.github.forBranch({ owner, repo }, branch, token, dir);
    }
    catch (error) {
      log.error(`${dir}: GitHub did not answer for ${branch}: ${error instanceof Error ? error.message : String(error)}`);
      return withSessions(false);
    }
    for (const one of found) answeredNow.add(urlKey(one.url));
    const heldFound = holdDetails(dir, found);
    if (answered) {
      const stateMoved = syncKnownStates(dir, found);
      return withSessions(repoMoved || stateMoved || heldFound);
    }
    listed.set(dir, found);
    listedBranch.set(dir, branch);
    if (found.length > 0) branchPullRequests.set(dir, { branch, urls: pullRequestUrlsOf(found.map((one) => one.url)) });
    else if (branchPullRequests.get(dir)?.branch === branch) branchPullRequests.delete(dir);
    let moved = repoMoved || syncKnownStates(dir, found);
    const newest = found[0];
    if (target !== undefined) {
      // A changeset view in one session must not claim a brand-new PR while
      // another session in the same folder is actively running a turn.
      const deferToActiveTurn = reason === 'view'
        && newest !== undefined
        && there.some((other) => other !== target && turnRuns(other))
        && !isBaselinePullRequest(target, newest, kept.pullRequests(idOf(target)));
      if (newest !== undefined && !deferToActiveTurn && !claimedByOther(target, dir, newest.url)) {
        if (setSessionPr(target, dir, attachedPullRequest(heldPr, newest, branch))) moved = true;
      }
      if (!deferToActiveTurn) captureBaseline(target);
    }
    else if (there.length > 1) {
      // Directory-level refresh with multiple sessions sharing `dir`: only
      // attach a PR that predates a session (baseline) and is unclaimed; a
      // newly created PR waits for the session whose turn or operation owns it.
      for (const uri of there) {
        const baseline = kept.pullRequests(idOf(uri));
        if (newest !== undefined
          && sessionPrOf(uri, dir) === undefined
          && isBaselinePullRequest(uri, newest, baseline)
          && !claimedByOther(uri, dir, newest.url)) {
          if (setSessionPr(uri, dir, attachedPullRequest(undefined, newest, branch))) moved = true;
        }
        if (baseline?.initialPullRequestUrls === undefined) captureBaseline(uri);
      }
    }
    return withSessions(moved || heldFound);
  };

  /**
   * Record the pull request an operation opened or found again, and say so.
   *
   * The same promotion the add tool runs, since a reference to the same URL is
   * upgraded rather than duplicated. The association is written before
   * `refreshFacts` asks GitHub, so the operation's own answer is already there
   * and GitHub's later answer is the one that survives.
   */
  const recordPullRequest = (uri: string, dir: string, pullRequest: { url: string; title: string; branch: string }, asked?: string): void => {
    /*
     * The chat the pull request is recorded for: the one Create PR was used
     * from, else the session's default. An entry recorded before keeps the
     * origin it has; one recorded without gets this chat.
     * https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentHostPullRequestOperationProvider.ts#L282-L297
     */
    const chat = asked ?? ctx.defaultChatFor(uri);
    const recorded = recordArtifact(artifactsIn(kept.artifacts(idOf(uri))), {
      type: 'pullRequest',
      label: pullRequest.title,
      isArtifact: true,
      link: pullRequest.url,
      isGitHub: isGitHubLink(pullRequest.url),
      ...(chat === '' ? {} : { origin: { chat } }),
    }, () => crypto.randomUUID());
    const withOrigin = recorded.artifact.origin !== undefined || chat === ''
      ? recorded.held
      : recorded.held.map((one) => (one.id === recorded.artifact.id ? { ...one, origin: { chat } } : one));
    // Promote and attach to this session before `setArtifacts` dispatches, so
    // one `_meta` move says all three and no other session in `dir` inherits it.
    promotePullRequest(uri, pullRequest.url);
    setSessionPr(uri, dir, withMostRecentSessionPullRequest(sessionPrOf(uri, dir), pullRequest.url, pullRequest.branch));
    const prior = branchPullRequests.get(dir);
    branchPullRequests.set(dir, {
      branch: pullRequest.branch,
      urls: pullRequestUrlsOf([pullRequest.url, ...(prior?.branch === pullRequest.branch ? prior.urls : [])]),
    });
    setArtifacts(uri, withOrigin as unknown as Bag[]);
    for (const other of inThere(dir)) operationsMoved(other);
  };

  /**
   * Ask git again, and tell everyone if the answer moved.
   *
   * A branch changes underneath a session - somebody checks one out in a
   * terminal - so it is re-read when a turn ends rather than only when a
   * session starts. `session/metaChanged` replaces `_meta` whole, which is
   * what `metaOf` writes.
   *
   * The facts and then the pull requests, which need the facts' remote, beside
   * the changes. Resolves once all of it is read, with whether the changes
   * moved. A read that fails is a read that moved nothing, so this never
   * rejects.
   */
  const readFacts = async (dir: string, forSession?: string, reason?: FactsRefreshReason): Promise<boolean> => {
    const facts = (async () => {
      /*
       * Every folder each session here works in, not only the one its
       * changesets are read in: each has its own git state and its own pull
       * requests, and the map carries all of them.
       */
      const dirs = [...new Set([dir, ...(forSession !== undefined ? foldersOf(forSession) : inThere(dir).flatMap(foldersOf)).map((one) => one.path)])];
      const notify = new Set<string>();
      for (const at of dirs) {
        const dirMoved = await options.directories?.refresh?.(at, baseRefFor(at)) === true;
        const prMoved = await refreshPullRequests(at, forSession, reason);
        if (dirMoved) {
          for (const uri of havingFolder(at)) notify.add(uri);
        }
        else if (prMoved) {
          if (forSession !== undefined) notify.add(forSession);
          else for (const uri of havingFolder(at)) notify.add(uri);
        }
      }
      // Then the repositories one level inside the folders that are not in
      // one, whose own facts are read as each is found.
      for (const uri of forSession !== undefined ? [forSession] : inThere(dir)) {
        if (await discoverRepositories(uri)) notify.add(uri);
      }
      if (notify.size > 0) sayMeta(notify);
    })().catch(() => {});

    /*
     * And what it changed.
     *
     * The catalogue entry to the sessions here - the protocol has
     * `session/changesetsChanged` carry the *list* a session offers - and then
     * the files to each watched changeset of one, which is the same answer to a
     * different question: the list says which changesets there are, and a
     * watching client holds the files of one of them.
     */
    const files = (options.changes?.refresh?.(dir) ?? Promise.resolve(false)).then(async (moved) => {
      if (!moved) return false;
      for (const uri of inThere(dir)) {
        /*
         * Asked per session, because two of the scopes are the session's own;
         * a session whose backend serves its changesets has them said there.
         * Said only where it differs from the list the session's state holds,
         * as VS Code's state manager skips a catalogue equal to the one it has.
         * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/agentHostStateManager.ts#L2587-L2609
         */
        const changesets = catalogueOf(uri, dir);
        if (!ctx.relaysChangesets(uri) && !isDeepStrictEqual(ctx.stateOf(uri)?.changesets ?? [], changesets))
          dispatch(uri, { type: 'session/changesetsChanged', changesets });
        ctx.chatChangesetsMoved(uri);
        ctx.markSummaryDirty(uri);
      }
      /*
       * The files themselves, as `refreshWatched` sends them. A directory
       * removed while this ran fails the reads that describe it, and the facts
       * are still the facts, so a failure here is not a failed read - the
       * answer below is whether the files moved.
       */
      try {
        for (const uri of toldIn(dir)) await contentMoved(uri);
      }
      catch {
        // Swallowed on purpose, for the reason above.
      }
      return true;
    }).catch(() => false);
    const [, moved] = await Promise.all([facts, files]);
    return moved;
  };
  /** `readFacts`, for a caller with nothing to wait for. */
  const refreshFacts = (dir: string, forSession?: string, reason?: FactsRefreshReason): void => {
    void readFacts(dir, forSession, reason);
  };
  /**
   * A plugin's key moved for one session.
   *
   * `session/metaChanged` carries the whole map, so the one place that composes
   * it answers for the plugin too; the row moves with it, as it does when the
   * directory's facts move.
   */
  const sessionMetaChanged = (uri: string): void => {
    const meta = describes(uri)._meta as Bag | undefined;
    dispatch(uri, { type: 'session/metaChanged', ...(meta ? { _meta: meta } : {}) });
    ctx.markSummaryDirty(uri);
  };
  /*
   * A plugin announces a change through the host it was applied to, which is
   * built after it and not before: `apply` returns a contribution and the
   * daemon folds it.
   *
   * Run again by `replace`, because a plugin a live fold brings holds an entry
   * nothing has set this on yet.
   */
  const wireSessionMeta = (): void => {
    for (const served of options.sessionMeta ?? []) served.changed = sessionMetaChanged;
  };
  wireSessionMeta();

  /**
   * A plugin's canvases reach the store through the host it was applied to.
   *
   * The store is read from `ctx` here and not closed over, because the host
   * sets this on each entry at start and again from `replace`, and one entry a
   * live fold brings has to reach the same store as the rest.
   */
  const wireCanvases = (): void => {
    for (const served of options.pluginCanvases ?? []) {
      served.open = (chat, state) => ctx.canvases.open(chat, state, served.by);
      served.update = (resource, state) => ctx.canvases.update(resource, state, served.by);
      served.close = (resource) => ctx.canvases.close(resource, served.by);
      // The unload road, which is the host's and not the plugin's: it is not
      // refused while the key is off, so an unloaded plugin takes its canvases
      // with it either way.
      served.closeAll = () => ctx.canvases.closeAll(served.by);
    }
  };
  wireCanvases();

  return {
    describes, setArtifacts, captureBaseline, recordPullRequest, hasPullRequestOnBranch, sessionPullRequestUrls, sessionPullRequestBranch,
    metaChanged, dirOfFile, wroteThrough,
    changesDirectoriesOf,
    refreshWatched, startWatchingDir, stopUnwatched, refreshPullRequests, readFacts, refreshFacts,
    sessionMetaChanged, wireSessionMeta, wireCanvases,
  };
}