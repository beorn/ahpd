/** A session's temporary checkpoints and the contents the person accepted. */

import { lstat, mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { BASELINE_TURN } from '../types/changes.js';
import { runGit } from '../repo/hardened.js';

/*
 * Why a checkpoint at all.
 *
 * Git answers what a working tree looks like now, which is not what a session
 * did: a commit takes that answer to zero, and two sessions in one folder have
 * the same one. A checkpoint is the tree as it was at a moment only the
 * session knows about - before its first turn, and at the end of each of them
 * - so the difference between two of them is that session's own work.
 *
 * Why a tree and nothing more.
 *
 * Each checkpoint is a tree object written into the repository's object store
 * and named by nothing there: no commit, no ref. A ref per turn is what piled
 * up under `refs/agents/` in every folder a session ran in, and every ref is
 * something a person's `git for-each-ref`, `git log --all` and every client
 * that lists refs has to read past. The tree's name is held here, in this
 * host's memory, for as long as the host runs.
 *
 * What that costs is said rather than hidden. A tree nothing names is one git
 * may collect (`git gc` prunes unreachable objects older than
 * `gc.pruneExpire`, and all of them with `--prune=now`), and a host that
 * restarts has forgotten every name it held. Either is a session with no
 * baseline, and a session with no baseline has counts nobody can give: they
 * are unknown, with the reason, never zero and never the edit tracker's
 * partial answer passed off as the whole.
 */

/**
 * One `git` run, as text, or nothing when it would not run.
 *
 * The same shape as the source's own runner, with an environment a caller can
 * add to: staging into an index of this call's own is the whole trick below,
 * and `GIT_INDEX_FILE` is what says which index.
 */
const git = (dir: string, args: string[], env?: NodeJS.ProcessEnv): Promise<string | undefined> =>
  new Promise((answer) => {
    runGit(dir, args, {
      timeout: 30_000,
      maxBuffer: 32 * 1024 * 1024,
      env: { ...process.env, GIT_OPTIONAL_LOCKS: '0', ...env },
      // No console window on Windows, where each checkpoint's `git.exe` would
      // open one.
      windowsHide: true,
    }, (error, out) => answer(error ? undefined : out));
  });

/** A submodule `.gitmodules` registers and the working tree has checked out. */
export interface Submodule {
  /** Its path from the outer repository's root, as `.gitmodules` spells it. */
  path: string;
  /** Where it is on disk. */
  root: string;
}

/**
 * The submodules of the repository holding `dir` that are checked out.
 *
 * Read from the repository's own `.gitmodules`, so a directory that happens
 * to hold a repository of its own is not one. A path is kept only when it
 * stays inside the outer repository after its symlinks are followed, and only
 * when it holds a `.git` of its own - a registered submodule that was never
 * checked out has no files to read.
 *
 * Listed in the order `.gitmodules` gives them, which is the order a person
 * wrote.
 * https://github.com/microsoft/vscode/blob/db2dbefa9dbf/src/vs/platform/agentHost/node/agentHostGitService.ts#L920-L952
 */
export const submodulesOf = async (dir: string): Promise<Submodule[]> => {
  const top = (await git(dir, ['rev-parse', '--show-toplevel']))?.trim();
  if (top === undefined || top === '') return [];
  if (await lstat(join(top, '.gitmodules')).catch(() => undefined) === undefined) return [];
  const listed = await git(top, ['config', '-z', '--file', join(top, '.gitmodules'), '--get-regexp', '^submodule\\..*\\.path$']);
  if (listed === undefined || listed === '') return [];
  const real = await realpath(top).catch(() => undefined);
  const found: Submodule[] = [];
  for (const entry of listed.split('\0')) {
    // `key\nvalue`, with each entry NUL-terminated by `-z`.
    const newline = entry.indexOf('\n');
    if (newline < 0) continue;
    const path = entry.slice(newline + 1);
    if (path === '') continue;
    const root = resolve(top, path);
    const fromTop = relative(top, root);
    if (fromTop === '' || fromTop === '..' || fromTop.startsWith(`..${sep}`) || isAbsolute(fromTop)) continue;
    if (real === undefined) continue;
    // The place `.gitmodules` names, with the links followed: git checks a
    // submodule out there and nowhere else, so a registered path that leads
    // anywhere else is not one of this repository's.
    const shown = await realpath(root).catch(() => undefined);
    if (shown === undefined || relative(join(real, path), shown) !== '') continue;
    if (await lstat(join(shown, '.git')).catch(() => undefined) === undefined) continue;
    found.push({ path, root });
  }
  return found;
};

/**
 * The working tree, written as a tree object and nothing else.
 *
 * Two commands and an index of this call's own: `add -A` fills it from the
 * working tree and `write-tree` turns it into a tree object. Nothing moves the
 * person's branch, index or working tree - the index `add` writes is
 * `GIT_INDEX_FILE`'s, in a directory that is removed after - and nothing names
 * the tree: no `commit-tree`, no `update-ref`.
 */
const writeTree = async (dir: string): Promise<string | undefined> => {
  const staging = await mkdtemp(join(tmpdir(), 'ahpd-checkpoint-')).catch(() => undefined);
  if (staging === undefined) return undefined;
  try {
    const env = { GIT_INDEX_FILE: join(staging, 'index') };
    if (await git(dir, ['add', '-A'], env) === undefined) return undefined;
    const tree = (await git(dir, ['write-tree'], env))?.trim();
    return tree === undefined || tree === '' ? undefined : tree;
  }
  catch {
    // A temporary directory this process may not make is the one failure that
    // reaches here, and it is a tree that was not written.
    return undefined;
  }
  finally {
    await rm(staging, { recursive: true, force: true }).catch(() => undefined);
  }
};

interface Checkpoint {
  tree: string;
  submodules: Map<string, string>;
}

/** Capture each registered repository with an index of its own. */
const checkpointAt = async (dir: string): Promise<Checkpoint | undefined> => {
  const tree = await writeTree(dir);
  if (tree === undefined) return undefined;
  const submodules = new Map<string, string>();
  const visit = async (root: string): Promise<void> => {
    for (const sub of await submodulesOf(root)) {
      const path = relative(dir, sub.root);
      if (path === '' || path === '..' || path.startsWith(`..${sep}`) || isAbsolute(path) || submodules.has(path)) continue;
      const captured = await writeTree(sub.root);
      if (captured === undefined) continue;
      submodules.set(path, captured);
      await visit(sub.root);
    }
  };
  await visit(dir);
  return { tree, submodules };
};

/** Whether a directory is in a work tree git will answer for. */
const isRepository = async (dir: string): Promise<boolean> =>
  (await git(dir, ['rev-parse', '--is-inside-work-tree']))?.trim() === 'true';

/** Whether the repository at `dir` still holds a tree of that name. */
const hasTree = async (dir: string, tree: string): Promise<boolean> =>
  await git(dir, ['cat-file', '-e', `${tree}^{tree}`]) !== undefined;

/** Where the contents a person accepted live, one tree per session. */
const keptRefFor = (session: string): string => `refs/agents/${session.replace(/[^A-Za-z0-9._-]/g, '-')}/kept`;

/**
 * The contents a person kept, by path from the folder.
 *
 * One tree, because a keep is a whole file rather than a diff: the Working Set
 * subtracts these contents from what it lists, and a range keep stores the
 * file as it would be with the kept hunks applied. Nothing where the session
 * has kept none, and nothing where the folder is not a repository - a folder
 * with no git keeps these on the session's own row instead.
 */
export const keptTreeOf = async (dir: string, session: string): Promise<Map<string, string> | undefined> => {
  const ref = keptRefFor(session);
  if (await git(dir, ['rev-parse', '--verify', '--quiet', ref]) === undefined) return undefined;
  const listed = await git(dir, ['ls-tree', '-r', '-z', '--name-only', ref]);
  if (listed === undefined) return undefined;
  const keeps = new Map<string, string>();
  for (const path of listed.split('\0')) {
    if (path === '') continue;
    const text = await git(dir, ['show', `${ref}:${path}`]);
    if (text !== undefined) keeps.set(path, text);
  }
  return keeps;
};

/**
 * Write the kept contents under the session's own ref, answering whether
 * there was a repository to write them in.
 *
 * The files are written to a tree of this call's own and added from there, so
 * the person's index and working tree are not touched - the same rule the
 * checkpoints follow. The tree is one commit with no parent, as a checkpoint
 * is: the ref names a state, not a history.
 */
export const writeKeptTree = async (dir: string, session: string, keeps: Map<string, string>): Promise<boolean> => {
  const gitDir = (await git(dir, ['rev-parse', '--absolute-git-dir']))?.trim();
  if (gitDir === undefined || gitDir === '') return false;
  const ref = keptRefFor(session);
  if (keeps.size === 0) {
    await git(dir, ['update-ref', '-d', ref]);
    return true;
  }
  const staging = await mkdtemp(join(tmpdir(), 'ahpd-kept-')).catch(() => undefined);
  if (staging === undefined) return false;
  try {
    const worktree = join(staging, 'tree');
    await mkdir(worktree);
    for (const [path, text] of keeps) {
      const at = join(worktree, path);
      await mkdir(dirname(at), { recursive: true });
      await writeFile(at, text, 'utf8');
    }
    const env = { GIT_INDEX_FILE: join(staging, 'index') };
    const repo = ['--git-dir', gitDir, '--work-tree', worktree];
    // `-f` because a kept file may match the repository's ignore rules, and
    // what a person kept is kept whether or not git would track it.
    if (await git(worktree, [...repo, 'add', '-A', '-f'], env) === undefined) return false;
    const tree = (await git(worktree, [...repo, 'write-tree'], env))?.trim();
    if (tree === undefined || tree === '') return false;
    const author = {
      GIT_AUTHOR_NAME: 'ahpd', GIT_AUTHOR_EMAIL: 'ahpd@localhost',
      GIT_COMMITTER_NAME: 'ahpd', GIT_COMMITTER_EMAIL: 'ahpd@localhost',
    };
    const commit = (await git(worktree, [...repo, 'commit-tree', tree, '-m', 'kept'], { ...env, ...author }))?.trim();
    if (commit === undefined || commit === '') return false;
    return await git(dir, ['update-ref', ref, commit]) !== undefined;
  }
  catch {
    return false;
  }
  finally {
    await rm(staging, { recursive: true, force: true }).catch(() => undefined);
  }
};

/**
 * The two ends a session's changes are a difference between, as far as this
 * host knows them.
 *
 * `none` is a folder that is not a repository, where there are no trees and
 * the edit tracker is the only account there is. `unknown` is a repository
 * where the session's baseline is not held, or is no longer in it, with the
 * reason. `known` has the baseline, and the last finished turn's tree where a
 * turn has finished.
 */
export type CheckpointEnds =
  | { kind: 'none' }
  | { kind: 'unknown'; reason: string }
  | { kind: 'known'; baseline: string; latest?: string; submodules: { root: string; from: string; to: string }[] };

/** One source's checkpoints, held per session. */
export interface SessionTrees {
  /**
   * Write the tree as it is now: the baseline under {@link BASELINE_TURN},
   * kept from its first write on, and a turn's under its own id, which
   * replaces the turn before it. A turn is written only where the session has
   * a baseline, since it is a difference from that.
   */
  capture(dir: string, session: string, turn: string): Promise<void>;
  /** Where the session's two ends are, read again against the repository. */
  ends(dir: string, session: string): Promise<CheckpointEnds>;
  /** Let go of a session's trees, which is all removing them takes. */
  forget(session: string): void;
}

/**
 * The checkpoints of every session one source serves.
 *
 * Keyed by the session alone: the objects are the repository's, shared by
 * every worktree of it, so a session that moves into a worktree of the same
 * repository keeps its baseline, and one that moves into another repository
 * finds it missing there and says so.
 */
export const sessionTrees = (): SessionTrees => {
  const held = new Map<string, { baseline?: Checkpoint; latest?: Checkpoint; failed?: string }>();

  /*
   * The captures of one session, one at a time.
   *
   * A baseline and the turn that follows it are two writes, and the second is
   * only worth writing where the first has landed: the host asks for the
   * baseline as a session starts and does not wait for it, so the first turn
   * of a fast session can end before its baseline is written. Chained rather
   * than guarded, so the order the host asked in is the order they run, and a
   * read waits for the writes asked for before it.
   */
  const capturing = new Map<string, Promise<void>>();
  const inOrder = async (session: string, work: () => Promise<void>): Promise<void> => {
    const before = capturing.get(session) ?? Promise.resolve();
    // The work runs after a failure as well: one capture that could not be
    // written is not a reason the next one is not.
    const next = before.then(work, work);
    capturing.set(session, next);
    await next;
    if (capturing.get(session) === next) capturing.delete(session);
  };

  const capture = async (dir: string, session: string, turn: string): Promise<void> => {
    // A turn the backend named with nothing at all is no tree to write.
    if (turn === '') return;
    await inOrder(session, async () => {
      const mine = held.get(session) ?? {};
      if (turn === BASELINE_TURN) {
        // The tree as the session found it, written once: a session started
        // again in this host keeps the one it began from.
        if (mine.baseline !== undefined) return;
        const baseline = await checkpointAt(dir);
        if (baseline !== undefined) {
          held.set(session, { baseline });
          return;
        }
        // A folder that is not a repository has no trees, and that is the
        // answer rather than a failure; one that is had a tree not written.
        if (await isRepository(dir)) held.set(session, { failed: `git could not write the tree of ${dir} as the session found it` });
        return;
      }
      if (mine.baseline === undefined) return;
      const latest = await checkpointAt(dir);
      if (latest !== undefined) held.set(session, { ...mine, latest });
    });
  };

  const ends = async (dir: string, session: string): Promise<CheckpointEnds> => {
    // The writes asked for before this read are part of what it reads.
    await capturing.get(session);
    if (!await isRepository(dir)) return { kind: 'none' };
    const mine = held.get(session);
    if (mine?.failed !== undefined) return { kind: 'unknown', reason: `no baseline: ${mine.failed}` };
    if (mine?.baseline === undefined) {
      return {
        kind: 'unknown',
        reason: 'no baseline: this host holds no tree of the folder as the session found it, '
          + 'because the session started before this host process did',
      };
    }
    for (const [which, tree] of [['baseline', mine.baseline.tree], ['last turn', mine.latest?.tree]] as const) {
      if (tree !== undefined && !await hasTree(dir, tree)) {
        return {
          kind: 'unknown',
          reason: `no baseline: the ${which} tree ${tree} is not in the repository at ${dir}; `
            + 'git collected it, or the session moved to another repository',
        };
      }
    }
    const submodules: { root: string; from: string; to: string }[] = [];
    if (mine.latest !== undefined && mine.latest.submodules.size > 0) {
      const real = await realpath(dir).catch(() => undefined);
      if (real !== undefined) {
        for (const [path, to] of mine.latest.submodules) {
          const from = mine.baseline.submodules.get(path);
          if (from === undefined || from === to) continue;
          const root = resolve(dir, path);
          const shown = await realpath(root).catch(() => undefined);
          if (shown === undefined || relative(join(real, path), shown) !== '') continue;
          if (await lstat(join(shown, '.git')).catch(() => undefined) === undefined) continue;
          if (await hasTree(root, from) && await hasTree(root, to)) submodules.push({ root, from, to });
        }
      }
    }
    return { kind: 'known', baseline: mine.baseline.tree, ...(mine.latest === undefined ? {} : { latest: mine.latest.tree }), submodules };
  };

  return { capture, ends, forget: (session) => { held.delete(session); } };
};

/** Remove the session's legacy turn checkpoints and its one accepted-content ref. */
export const removeAll = async (dir: string, session: string): Promise<void> => {
  const segment = session.replace(/[^A-Za-z0-9._-]/g, '-');
  const said = await git(dir, ['for-each-ref', '--format=%(refname)', `refs/agents/${segment}/checkpoints/`]);
  if (said !== undefined) {
    for (const ref of said.split('\n').map((line) => line.trim()).filter((line) => line !== '')) {
      await git(dir, ['update-ref', '-d', ref]);
    }
    // The kept tree is beside the checkpoints rather than under their prefix,
    // and it goes with them: no session, no contents to keep.
    await git(dir, ['update-ref', '-d', keptRefFor(session)]);
  }
  // An older host may have written turn refs in the submodules too.
  for (const sub of await submodulesOf(dir)) {
    await removeAll(sub.root, session);
  }
};
