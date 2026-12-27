/** Git worktrees, so two sessions in one repository do not edit under each other. */

import { tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { cp, lstat, mkdir, mkdtemp, readdir, readlink, realpath, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import type { LogLevel } from '../log.js';
import type { Worktree, Worktrees } from '../types/worktrees.js';
import { runGit } from './hardened.js';

/**
 * The untracked or ignored entries of a `status --porcelain` answer that are
 * links this host made: a link, whose last segment is one of the `linked`
 * folder names.
 *
 * The links read as untracked when `.gitignore` names the folder in its
 * directory form, and they are not anybody's work. Only while each is still a
 * link: a real folder at that name is. Ignored too, for Windows: there a link
 * is a junction, which git takes for the folder it points at, and so for one
 * the directory pattern ignores.
 */
const linksIn = async (path: string, said: string, linked: readonly string[]): Promise<string[]> => {
  const names = new Set(linked.map((one) => one.replace(/\/+$/, '')));
  if (names.size === 0) return [];
  const found: string[] = [];
  for (const line of said.split('\n')) {
    if (!line.startsWith('?? ') && !line.startsWith('!! ')) continue;
    const entry = line.slice(3).replace(/\/+$/, '');
    if (!names.has(entry.slice(entry.lastIndexOf('/') + 1))) continue;
    if (await lstat(join(path, entry)).then((info) => info.isSymbolicLink(), () => false)) found.push(entry);
  }
  return found;
};

/** `junction` on Windows, for the reason `link` gives. */
const linkType = process.platform === 'win32' ? 'junction' : 'dir';

/**
 * The identity a kept commit falls back to when the person's own is not there:
 * this host, fixed rather than read from a config that may not exist.
 */
const HOST_IDENTITY = {
  GIT_AUTHOR_NAME: 'ahpd', GIT_AUTHOR_EMAIL: 'ahpd@localhost',
  GIT_COMMITTER_NAME: 'ahpd', GIT_COMMITTER_EMAIL: 'ahpd@localhost',
} as const;

/**
 * The locale `git worktree add` runs in, so a failure's stderr is git's own
 * English rather than the person's locale, which a matcher then reads.
 */
const C_LOCALE = { LANG: 'C', LC_ALL: 'C' } as const;

/**
 * The three `-c` settings that turn the Git LFS filter off, so a checkout or
 * an index refresh runs without the missing `git-lfs` command: an empty
 * `process` and `smudge`, and `required=false` so git skips a filter it still
 * cannot run rather than failing.
 */
const GIT_LFS_DISABLED_CONFIG = ['-c', 'filter.lfs.process=', '-c', 'filter.lfs.smudge=', '-c', 'filter.lfs.required=false'] as const;

/** Another git process holds `index.lock` only briefly, so an index refresh retries a few times. */
const INDEX_REFRESH_MAX_ATTEMPTS = 5;
const INDEX_REFRESH_RETRY_DELAY_MS = 200;

/** A `git` failure: git's own words, with its exit code where it exited with one. */
type GitFailure = Error & { code?: number };

/**
 * Run git, and answer what it said. Rejects with git's own words.
 *
 * `stdin` is written to the child and closed, for the commands that take
 * their input that way rather than as arguments: `check-ignore --stdin` is the
 * one, and it is how the reference asks about a list of candidates at once
 * rather than one path at a time. Written to the child rather than passed as
 * an `input` option, which the asynchronous form of `execFile` does not honour
 * - git would sit on an open pipe and never answer.
 */
const git = (dir: string, args: string[], ms = 60_000, stdin?: string, env?: NodeJS.ProcessEnv, leftOut?: (filter: string) => void): Promise<string> =>
  new Promise((resolve, reject) => {
    runGit(dir, args, {
      timeout: ms,
      maxBuffer: 8 << 20,
      windowsHide: true,
      ...(stdin === undefined ? {} : { input: stdin }),
      ...(leftOut === undefined ? {} : { leftOut }),
      ...(env === undefined ? {} : { env: { ...process.env, ...env } }),
    }, (error, out, bad) => {
      if (!error) return resolve(out);
      // git's own message, not node's: "fatal: a branch named x already
      // exists" is something a person can act on and `Command failed` is not.
      // The whole stderr, so a caller that matches a known failure reads every
      // line of it rather than a first line only. The exit code rides along,
      // so an index refresh can read exit 1 as "needs update" rather than a
      // failure.
      const said = bad.trim() || error.message;
      const failure = new Error(said) as GitFailure;
      if (typeof error.code === 'number') failure.code = error.code;
      reject(failure);
    });
  });

/**
 * Whether one stderr line reports that `git-lfs` is required but can't be run,
 * as bash, dash (`: not found`) or Windows report a missing filter command, or
 * as the hooks Git LFS installs report themselves.
 */
const isGitLfsMissing = (line: string): boolean =>
  /\bgit-lfs\b/i.test(line) && /(command not found|: not found|not recognized|no such file|was not found)/i.test(line);

/** Whether git's stderr says git-lfs is missing, read on each line rather than the whole at once. */
const isGitLfsMissingError = (stderr: string): boolean =>
  stderr.split(/[\r\n]+/).some(isGitLfsMissing);

/** Whether `ref` names an existing ref, as `show-ref --verify` answers. */
const refExists = (repository: string, ref: string): Promise<boolean> =>
  git(repository, ['show-ref', '--verify', '--quiet', ref], 5_000).then(() => true, () => false);

/**
 * The repository's default branch, named as VS Code's host names it: the
 * upstream of the local branch the remote's `HEAD` points at, the local branch
 * where that tracks nothing, or the remote branch where there is no local one.
 * Nothing for a repository with no remote default. The `defaultBranch` port
 * method is this, and so is the default ref `baseCandidates` answers.
 */
const defaultBranchOf = async (repository: string): Promise<string | undefined> => {
  const remotes = (await git(repository, ['remote'], 5_000).catch(() => '')).split('\n').map((one) => one.trim()).filter((one) => one !== '');
  const remote = remotes.includes('origin') ? 'origin' : remotes[0];
  if (remote === undefined) return undefined;
  const prefix = `refs/remotes/${remote}/`;
  const pointed = (await git(repository, ['symbolic-ref', '--quiet', `${prefix}HEAD`], 5_000).catch(() => '')).trim();
  if (!pointed.startsWith(prefix)) return undefined;
  const name = pointed.slice(prefix.length);
  const local = await git(repository, ['show-ref', '--verify', '--quiet', `refs/heads/${name}`], 5_000).then(() => true, () => false);
  if (!local) {
    const remoteBranch = await git(repository, ['show-ref', '--verify', '--quiet', pointed], 5_000).then(() => true, () => false);
    return remoteBranch ? `${remote}/${name}` : undefined;
  }
  const upstream = (await git(repository, ['rev-parse', '--abbrev-ref', `${name}@{upstream}`], 5_000).catch(() => '')).trim();
  return upstream === '' ? name : upstream;
};

/**
 * The full ref `base` names, as git reads a short name: `refs/heads/<base>`
 * where that ref exists, else `refs/remotes/<base>` where that does. A base
 * that is already a full ref is answered as itself where it resolves. Nothing
 * for `HEAD`, and for a base that names no existing ref. The `baseRefOf` port
 * method is this.
 */
const refOfBase = async (repository: string, base: string): Promise<string | undefined> => {
  if (base === 'HEAD') return undefined;
  if (base.startsWith('refs/')) return await refExists(repository, base) ? base : undefined;
  if (await refExists(repository, `refs/heads/${base}`)) return `refs/heads/${base}`;
  /*
   * A remote branch: the name starts with a remote `git remote` lists, and the
   * longest name wins so a remote named like a prefix of another is not read as
   * the shorter one.
   */
  const remotes = (await git(repository, ['remote'], 5_000))
    .split('\n').map((one) => one.trim()).filter((one) => one !== '');
  const remote = remotes
    .filter((one) => base.startsWith(`${one}/`))
    .sort((a, b) => b.length - a.length)[0];
  return remote === undefined ? undefined : `refs/remotes/${base}`;
};

/**
 * The base branches a person can pick, as full refs, newest commit first, with
 * the default one named separately. What `list-base-branches` answers.
 *
 * A remote's `HEAD` is left out: it is a symbolic ref rather than a branch, and
 * choosing it would be a detached head instead of the branch somebody meant.
 */
export const baseCandidates = async (repository: string): Promise<{ refs: string[]; defaultRef?: string }> => {
  const said = (await git(repository, ['for-each-ref', '--sort=-committerdate', '--format=%(refname)', 'refs/heads', 'refs/remotes'], 10_000).catch(() => ''));
  const refs = said.split('\n').map((one) => one.trim()).filter((one) => one !== '' && !one.endsWith('/HEAD'));
  const named = await defaultBranchOf(repository);
  const defaultRef = named === undefined ? undefined : await refOfBase(repository, named);
  return { refs, ...(defaultRef === undefined ? {} : { defaultRef }) };
};

/**
 * The plain message for a known `git worktree add` failure, or nothing for one
 * the host does not know, in VS Code's words. The known failures are a path
 * too long, a missing git-lfs, and a lock file left in the way; anything else
 * is thrown as git's own stderr.
 */
export const worktreeAddFailure = (stderr: string): string | undefined => {
  // "File name too long" on macOS and Linux, "Filename too long" in Git for Windows.
  if (/\bfile ?name too long\b/i.test(stderr)) {
    return process.platform === 'win32'
      ? 'A file path in the worktree is too long for Windows. If the full path is longer than 260 characters, run `git config --global core.longpaths true` to allow long paths in Git. If a file or folder name is longer than 255 characters, shorten it in the repository.'
      : 'A file path in the worktree is too long for the file system.';
  }
  if (isGitLfsMissingError(stderr)) return "The repository uses Git LFS, but Git LFS isn't installed or can't be found on the PATH.";
  const lockFile = /Unable to create '(?<lockFile>[^']+\.lock)': File exists/.exec(stderr)?.groups?.lockFile;
  if (lockFile !== undefined) return `Another Git process is using the repository. If no Git process is running, delete the lock file '${lockFile}'.`;
  return undefined;
};

/**
 * Refresh a tree's index, so `git status` reads the pointer files the LFS
 * retry left rather than a stale stat. Git rehashes files changed in the same
 * second the index was written ("racily clean") through the filter, so the
 * refresh waits until the next whole second first, and runs with the LFS
 * filter off so the missing `git-lfs` is not run again. Exit code 1 ("needs
 * update") is done, a held `index.lock` is retried five times, 200 ms apart,
 * and an ordinary `git status` must then read the tree.
 */
const refreshIndex = async (path: string): Promise<void> => {
  await new Promise((resolve) => { setTimeout(resolve, 1000 - (Date.now() % 1000)); });
  for (let attempt = 1; ; attempt++) {
    try {
      await git(path, [...GIT_LFS_DISABLED_CONFIG, 'update-index', '--refresh'], 60_000, undefined, C_LOCALE);
      break;
    }
    catch (error) {
      if ((error as GitFailure).code === 1) break;
      if (attempt === INDEX_REFRESH_MAX_ATTEMPTS || !/\bindex\.lock\b/.test((error as Error).message)) throw error;
      await new Promise((resolve) => { setTimeout(resolve, INDEX_REFRESH_RETRY_DELAY_MS); });
    }
  }
  await git(path, ['status', '--porcelain', '--untracked-files=no'], 60_000, undefined, C_LOCALE);
};

/** Whether `path` is one of a repository's registered worktrees, as `git worktree list` names it. */
const isRegisteredWorktree = async (repository: string, path: string): Promise<boolean> => {
  const said = await git(repository, ['worktree', 'list', '--porcelain'], 10_000);
  for (const block of said.split(/\n\s*\n/)) {
    const listed = /^worktree (.+)$/m.exec(block)?.[1]?.trim();
    if (listed !== undefined && listed !== '' && resolve(listed) === resolve(path)) return true;
  }
  return false;
};

/**
 * Keep a forced removal's work in a hidden ref, before `git worktree remove
 * --force` deletes the tree.
 *
 * The working tree is written as a tree object of this call's own, as
 * `checkpoints.ts` writes one: `add -A` fills a temporary index, `write-tree`
 * turns it into a tree object, and `commit-tree` makes a commit of that tree
 * with the tree's `HEAD` as its parent. Nothing moves the branch or the
 * index, and the commit lands under `refs/vscode-preserved-worktrees/`, which
 * is nobody's branch. A clean tree - one whose tree equals `HEAD^{tree}` - is
 * no commit at all. A failure here throws, so a forced removal never loses
 * work silently.
 */
const preserveBeforeRemoval = async (
  repository: string,
  path: string,
  log?: (line: string, level?: LogLevel) => void,
): Promise<void> => {
  // A tree that is gone, or that git no longer has registered, is not this
  // step's to save: a removal already half done.
  if (!await stat(path).then(() => true, () => false)) return;
  if (!await isRegisteredWorktree(repository, path)) return;
  // A registered worktree whose `.git` file is gone has work git cannot read,
  // and a forced removal must not delete it silently.
  if (!await lstat(join(path, '.git')).then((info) => info.isFile(), () => false)) {
    throw new Error(`Cannot preserve registered worktree '${path}': its .git file is missing`);
  }
  const staging = await mkdtemp(join(tmpdir(), 'ahpd-preserve-'));
  try {
    const env = { GIT_INDEX_FILE: join(staging, 'index') };
    await git(path, ['add', '-A'], 60_000, undefined, env);
    const tree = (await git(path, ['write-tree'], 60_000, undefined, env)).trim();
    const head = (await git(path, ['rev-parse', 'HEAD^{tree}'], 60_000).catch(() => '')).trim();
    if (tree === '' || tree === head) return;
    const message = `Preserving worktree before removal: ${path}`;
    // The person's identity first, and this host's where the person has none,
    // as a kept commit falls back.
    const commit = (await git(path, ['commit-tree', tree, '-p', 'HEAD', '-m', message], 60_000, undefined, env)
      .catch(() => git(path, ['commit-tree', tree, '-p', 'HEAD', '-m', message], 60_000, undefined, { ...env, ...HOST_IDENTITY }))).trim();
    if (commit === '') throw new Error('commit-tree answered no commit');
    const ref = `refs/vscode-preserved-worktrees/${randomUUID()}`;
    await git(repository, ['update-ref', ref, commit], 60_000);
    log?.(`preserved ${path} before its forced removal in ${ref}; recover it with: git branch recovered-worktree ${ref}`, 'warn');
  } finally {
    await rm(staging, { recursive: true, force: true }).catch(() => undefined);
  }
};

/**
 * Where a repository's worktrees live: `<repo>.worktrees`, beside it.
 *
 * Beside rather than inside, because a worktree inside its own repository is
 * a directory git then has to be told to ignore, and every tool that walks the
 * tree finds the same project twice. The name is the one VS Code's host uses,
 * so a worktree either of them makes is one the other finds.
 *
 * A `root` puts them under that folder instead, as `<root>/<repo>/<name>`. That is this host's own
 * departure from the reference, which fixes the location and offers no
 * setting, so a tree made under a root is one the reference host does not
 * find.
 */
export const worktreesOf = (repository: string, root?: string): string =>
  root === undefined
    ? join(dirname(repository), `${basename(repository)}.worktrees`)
    : join(root, basename(repository));

/**
 * Whether `candidate` is one of a repository's own worktrees: a folder under
 * its `<repo>.worktrees`, and never that folder itself, as VS Code decides
 * which working directory may inherit its repository's trust. A tree under a
 * configured root is outside the layout.
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/common/worktreePaths.ts#L26-L42
 */
export const isWorktreeUnderRepository = (candidate: string, repository: string): boolean => {
  const inside = relative(resolve(worktreesOf(repository)), resolve(candidate));
  return inside !== '' && inside !== '..' && !inside.startsWith(`..${sep}`) && !isAbsolute(inside);
};

/** The directory name for a branch: no slashes, since it has to be one segment. */
export const worktreeFor = (branch: string): string =>
  branch.replace(/^agents\//, '').replace(/\//g, '-');

/**
 * Git worktrees, as a host's `Worktrees` port.
 *
 * Deliberately not part of `createHost`: it spawns `git`, which is a binary
 * rather than a runtime API and may not be installed at all. A host without it
 * offers no isolation and every session runs in the folder it was pointed at,
 * which is what this daemon did before there was a choice.
 *
 * ```ts
 * createHost({ path, agents: [claude({ paths })], worktrees: gitWorktrees() });
 * ```
 */
export function gitWorktrees(options: { log?: (line: string, level?: LogLevel) => void } = {}): Worktrees {
  return {
    repository: async (dir) => {
      const found = await git(dir, ['rev-parse', '--show-toplevel'], 5_000).catch(() => undefined);
      const root = found?.trim();
      // git writes a Windows path with forward slashes; this host's own
      // spelling is what every caller compares it with.
      return root === undefined || root === '' ? undefined : resolve(root);
    },

    gitDir: async (dir) => {
      /*
       * One call for all three answers, under the same limit as `repository`.
       *
       * Both git directories, because they differ for a linked worktree and
       * they are what a caller checks the tree's own `.git` against: the
       * directory for a main checkout is the common one, and for a worktree
       * it is the entry the tree's `.git` file names.
       *
       * Outside a repository is the one refusal answered as nothing; anything
       * else git says - a config it cannot read, an owner it does not trust -
       * rejects in git's words, so a caller can tell the two apart.
       */
      let said: string;
      try {
        said = await git(dir, ['rev-parse', '--path-format=absolute', '--git-common-dir', '--absolute-git-dir', '--show-toplevel'], 5_000);
      }
      catch (error) {
        if (/not a git repository/i.test((error as Error).message)) return undefined;
        throw error;
      }
      const [common, own, top] = said.split('\n').map((line) => line.trim());
      if (common === undefined || common === '' || own === undefined || own === '' || top === undefined || top === '') return undefined;
      return { gitDir: resolve(common), worktreeDir: resolve(own), repository: resolve(top) };
    },

    commitOf: async (dir) => {
      const found = await git(dir, ['rev-parse', 'HEAD'], 5_000).catch(() => undefined);
      const commit = found?.trim();
      return commit === undefined || commit === '' ? undefined : commit;
    },

    branches: async (repository) => {
      /*
       * The branch checked out, then local branches by most recent commit,
       * then the remote ones.
       *
       * Ordered rather than alphabetical because the useful answer is almost
       * always near the top of the first list, and a picker that opens on
       * `archive/2019-cleanup` is one somebody has to search. The checked-out
       * one first because "work from here" is what a folder session means,
       * and it is what somebody who never opens the picker gets - the
       * reference host defaults to the same.
       */
      const [current, said] = await Promise.all([
        git(repository, ['branch', '--show-current'], 5_000).catch(() => ''),
        git(
          repository,
          ['for-each-ref', '--sort=-committerdate', '--format=%(refname:short)', 'refs/heads', 'refs/remotes'],
          10_000,
        ).catch(() => ''),
      ]);
      const seen = new Set<string>();
      if (current.trim() !== '') seen.add(current.trim());
      for (const line of said.split('\n')) {
        const name = line.trim();
        // `origin/HEAD` is a symbolic ref rather than a branch, and checking
        // it out is a detached head instead of the branch somebody meant.
        if (name === '' || name.endsWith('/HEAD')) continue;
        seen.add(name.replace(/^origin\//, ''));
      }
      return [...seen];
    },

    /*
     * The remote's `HEAD`, `origin`'s where there is one and the first
     * remote's otherwise, named as VS Code's host names it: the upstream of
     * the local branch it points at, the local branch where that tracks
     * nothing, or the remote branch where there is no local one.
     * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/agentHostGitService.ts#L107-L137
     * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/shared/worktreeIsolation.ts#L1036-L1044
     */
    defaultBranch: async (repository) => defaultBranchOf(repository),

    /*
     * A remote branch is fetched before a tree is cut from it, so the tree
     * starts where the remote is now rather than where the last fetch left it.
     *
     * A local branch wins over a remote branch of the same name, as git reads
     * the name: `refs/heads/<base>` is what `git worktree add` checks out, so
     * fetching `refs/remotes/<base>` would change nothing. `HEAD` and a name
     * with neither ref are cut as they stand.
     */
    fetchBranch: async (repository, base) => {
      if (base === 'HEAD') return 'local';
      if (await refExists(repository, `refs/heads/${base}`)) return 'local';
      if (!await refExists(repository, `refs/remotes/${base}`)) return 'local';
      /*
       * The remote and the branch, split by the names `git remote` lists
       * rather than at the first slash: a remote may hold a slash, and
       * `origin/feature/x` is the branch `feature/x` of `origin`. The longest
       * name wins, so a remote named like a prefix of another is not read as
       * the shorter one.
       */
      const remotes = (await git(repository, ['remote'], 5_000))
        .split('\n').map((one) => one.trim()).filter((one) => one !== '');
      const remote = remotes
        .filter((one) => base.startsWith(`${one}/`))
        .sort((a, b) => b.length - a.length)[0];
      // A remote ref nothing names a remote for is one that was removed from
      // the configuration: there is nothing to fetch it from.
      if (remote === undefined) return 'local';
      // A fetch reaches the network, so it gets the longest limit a git call
      // here is given rather than the five seconds a local read is.
      await git(repository, ['fetch', '--quiet', remote, base.slice(remote.length + 1)], 60_000);
      return 'fetched';
    },

    /*
     * The full ref a recorded base names, which is what a session's Branch
     * Changes is recorded and compared against. A local branch wins over a
     * remote branch of the same name, as git reads a short name, and a base
     * that is already a full ref is taken as it is where it resolves. `HEAD`
     * names no ref of its own; its base is the repository's default branch,
     * read by `defaultBranch` above.
     */
    baseRefOf: async (repository, base) => refOfBase(repository, base),

    create: async (worktree: Worktree) => {
      await mkdir(dirname(worktree.path), { recursive: true });
      /*
       * A new branch, or the one that was chosen.
       *
       * `--no-track` unless asked, because the new branch is this session's
       * own: tracking would make it push to the base branch's upstream by
       * default, so a `git push` inside a worktree session would go at the
       * branch it was started *from*. That is the one mistake in here that
       * reaches a shared repository.
       *
       * No branch at all is `worktreeCreateNewBranch: false` - the session
       * continues `base` rather than starting something. Git refuses a second
       * worktree on a branch already checked out, and that refusal is right.
       */
      const add = (force: boolean): string[] => worktree.branch === undefined
        ? ['worktree', 'add', worktree.path, worktree.base]
        : [
          'worktree', 'add', worktree.track === true ? '--track' : '--no-track',
          force ? '-B' : '-b', worktree.branch, worktree.path, worktree.base,
        ];
      let gitLfsPointerFiles = false;
      const leftOut = (filter: string): void => {
        options.log?.(`@ahpd/sdk: only ${worktree.repository} itself sets up the filter ${filter}, so ${worktree.path} was made without it and its files are as git stores them`, 'warn');
      };
      try {
        await git(worktree.repository, add(false), 60_000, undefined, C_LOCALE, leftOut);
      }
      catch (error) {
        const said = (error as Error).message;
        if (!isGitLfsMissingError(said)) throw new Error(worktreeAddFailure(said) ?? said);
        /*
         * git-lfs is not there, so its files could not be checked out. When
         * the tree itself is there, only the post-checkout hook failed and
         * there is nothing to add again; otherwise the add runs once more with
         * the LFS filters off, which leaves the pointer files in place, and
         * with `-B` in place of `-b` because the first run may have left the
         * branch.
         */
        if (!await stat(worktree.path).then(() => true, () => false)) {
          try {
            await git(worktree.repository, [...GIT_LFS_DISABLED_CONFIG, ...add(true)], 60_000, undefined, C_LOCALE);
          }
          catch (retry) {
            const retried = (retry as Error).message;
            // A retry that still fails on a missing git-lfs but left the tree
            // behind goes on with the pointer files; anything else fails the
            // start with the known failure's words.
            if (!isGitLfsMissingError(retried) || !await stat(worktree.path).then(() => true, () => false)) {
              throw new Error(worktreeAddFailure(retried) ?? retried);
            }
          }
        }
        await refreshIndex(worktree.path);
        gitLfsPointerFiles = true;
      }
      const sharing = worktree.symlink ?? [];
      if (sharing.length > 0) {
        /*
         * Before the include copy, as the reference runs it: a folder that is
         * linked should not also be copied, and the links are what the copy
         * runs against.
         *
         * One try around the whole pass rather than each link. `node_modules`
         * can be enormous, a pattern can name a folder this machine has no
         * permission to link, and none of that is a reason a session should
         * not start - a worktree without the link still runs an agent, which
         * is not true of one that never began.
         */
        try {
          for (const folder of await ignoredFolders(worktree.repository, sharing)) {
            await link(worktree.repository, worktree.path, folder);
          }
        } catch (error) {
          options.log?.(`@ahpd/sdk: could not link every folder into ${worktree.path}: ${(error as Error).message}`, 'warn');
        }
      }
      for (const pattern of worktree.include ?? []) {
        // Best effort, one pattern at a time: a `.env` that is not there is
        // the ordinary case, and a session that refused to start over a
        // missing optional file would be worse than one without it.
        await copy(worktree.repository, worktree.path, pattern).catch(() => undefined);
      }
      return gitLfsPointerFiles ? { gitLfsPointerFiles: true } : undefined;
    },

    dirty: async (path, linked = []) => {
      // `--porcelain` says nothing at all about a clean tree, which makes the
      // empty answer the reliable one. Untracked files count: a file the
      // agent wrote and never added is exactly the work worth keeping. With
      // folders linked, every untracked file on its own line, so a link
      // inside an untracked folder is not hidden behind the folder.
      const every = linked.length === 0 ? [] : ['--untracked-files=all'];
      const said = await git(path, ['status', '--porcelain', ...every], 10_000).catch(() => 'unknown');
      const links = new Set(await linksIn(path, said, linked));
      return said.split('\n').some((line) => line.trim() !== '' && !(line.startsWith('?? ') && links.has(line.slice(3))));
    },

    list: async (repository) => {
      const said = await git(repository, ['worktree', 'list', '--porcelain'], 10_000);
      const entries: { path: string; branch?: string }[] = [];
      for (const block of said.split(/\n\s*\n/)) {
        const path = /^worktree (.+)$/m.exec(block)?.[1]?.trim();
        if (path === undefined || path === '') continue;
        const branch = /^branch refs\/heads\/(.+)$/m.exec(block)?.[1]?.trim();
        // In this host's own spelling, as `repository` answers: git writes a Windows path with forward slashes.
        entries.push({ path: resolve(path), ...(branch === undefined ? {} : { branch }) });
      }
      // The first is the primary checkout, which is not a linked worktree.
      return entries.slice(1);
    },
    remove: async (repository, path, branch, linked = [], force = false) => {
      /*
       * The host's own links out of the way first, since git refuses a tree
       * with anything untracked in it, and that refusal is still the guard
       * for everything else. Put back when it refuses, so a tree that stays
       * is the tree it was.
       *
       * The ignored entries as well, by the folder that matched and not its
       * contents. On Windows a link left in place is a folder to git, and
       * `worktree remove` deletes what is inside it: the checkout's own
       * `node_modules`, through the junction.
       */
      const said = linked.length === 0
        ? ''
        : await git(path, ['status', '--porcelain', '--untracked-files=all', '--ignored=matching'], 10_000).catch(() => '');
      const links: { entry: string; target: string }[] = [];
      for (const entry of await linksIn(path, said, linked)) {
        links.push({ entry, target: await readlink(join(path, entry)) });
      }
      for (const { entry } of links) await rm(join(path, entry));
      try {
        /*
         * `--force` only for a removal a person confirmed: it takes the tree
         * whatever it holds. The work nobody committed is kept first, under a
         * hidden ref, so the forced removal does not lose it.
         */
        if (force) await preserveBeforeRemoval(repository, path, options.log);
        await git(repository, ['worktree', 'remove', ...(force ? ['--force'] : []), path]);
      }
      catch (error) {
        for (const { entry, target } of links) await symlink(target, join(path, entry), linkType).catch(() => undefined);
        throw error;
      }
      /*
       * The branch too, and only the one this host made.
       *
       * Named by the caller rather than derived from the directory: a branch
       * prefix a client asked for changes the name, and guessing it wrong
       * either deletes nothing or - far worse - names somebody else's. `-d`
       * refuses to delete a branch carrying commits nothing else has, which
       * is the same judgement the dirty check makes about uncommitted work.
       */
      if (branch !== undefined) await git(repository, ['branch', '-d', branch]).catch(() => undefined);
    },

    commit: async (path, message, linked = []) => {
      const said = await git(path, ['status', '--porcelain', '--untracked-files=all'], 10_000);
      const links = await linksIn(path, said, linked);
      await git(path, ['add', '-A', '--', '.', ...links.map((one) => `:(exclude,literal)${one}`)]);
      // A clean tree stages nothing, and is no commit at all.
      const staged = await git(path, ['diff', '--cached', '--name-only']);
      if (staged.trim() === '') return;
      /*
       * The commit that keeps work is this host's, not the person's, so it
       * skips their signing and their hooks: a passphrase prompt or a failing
       * `pre-commit` would stop the archive that the commit is in service of.
       * A first run that fails - the ordinary case is no `user.email` - runs
       * again as `ahpd <ahpd@localhost>`, and that second failure is the one
       * the caller's `could not commit` line names.
       */
      await git(path, ['commit', '--quiet', '--no-gpg-sign', '--no-verify', '-m', message])
        .catch(() => git(path, ['commit', '--quiet', '--no-gpg-sign', '--no-verify', '-m', message], 60_000, undefined, HOST_IDENTITY));
    },

    head: async (path) => {
      // `--quiet` answers a detached `HEAD` with a bare failure, which is the
      // same answer as a tree git cannot read: no branch to name.
      const said = await git(path, ['symbolic-ref', '--quiet', '--short', 'HEAD'], 10_000).catch(() => '');
      const name = said.trim();
      return name === '' ? undefined : name;
    },

    pushed: async (path) => {
      // No upstream fails `rev-parse`, and that is the same answer as commits
      // nobody pushed: the branch is not on a remote as it is here.
      const upstream = await git(path, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}'], 10_000).catch(() => '');
      if (upstream.trim() === '') return false;
      const ahead = await git(path, ['rev-list', '@{u}..HEAD'], 10_000).catch(() => undefined);
      return ahead !== undefined && ahead.trim() === '';
    },
  };
}

/**
 * Copy one git-ignored path into the new worktree, keeping its place.
 *
 * A glob only in the shallow sense the reference uses it: a literal path, or
 * one trailing `*` in the last segment. A full matcher here would be a
 * dependency and a surprise - the patterns clients send are `.env`,
 * `.env.local` and `node_modules`.
 */
const copy = async (from: string, to: string, pattern: string): Promise<void> => {
  if (pattern.includes('..') || pattern.startsWith('/')) return;
  const star = pattern.lastIndexOf('*');
  if (star === -1) {
    await cp(join(from, pattern), join(to, pattern), { recursive: true, errorOnExist: false });
    return;
  }
  const at = pattern.lastIndexOf('/');
  const dir = at === -1 ? '' : pattern.slice(0, at);
  const leaf = at === -1 ? pattern : pattern.slice(at + 1);
  if (leaf.indexOf('*') !== leaf.lastIndexOf('*')) return;
  const [before, after] = leaf.split('*');
  const entries = await readdir(join(from, dir)).catch(() => [] as string[]);
  for (const entry of entries) {
    if (!entry.startsWith(before ?? '') || !entry.endsWith(after ?? '')) continue;
    const source = join(from, dir, entry);
    // Directories as well as files: `node_modules` is the pattern that makes
    // the difference between a worktree that builds and one that does not.
    const what = await stat(source).catch(() => undefined);
    if (!what) continue;
    await cp(source, join(to, dir, entry), { recursive: what.isDirectory(), errorOnExist: false });
  }
};

/** Git's NUL-separated output, as the entries it was. A path may hold a space. */
const entriesOf = (output: string): string[] => output.split('\0').filter((one) => one !== '');

/** Whether a repository-relative folder sits inside one of `folders`, or is one. */
const inside = (folder: string, folders: ReadonlySet<string>, self = true): boolean => {
  let at = self ? folder.length : folder.lastIndexOf('/');
  while (at > 0) {
    if (folders.has(`${folder.slice(0, at)}/`)) return true;
    at = folder.lastIndexOf('/', at - 1);
  }
  return false;
};

/**
 * The folders in a checkout that a set of `.gitignore` patterns names.
 *
 * Not the shallow matcher `copy` uses, and deliberately not: these patterns are
 * `.gitignore` syntax, where `node_modules/` means every directory of that name
 * at any depth, and a glob over one directory answers it for the root and
 * nothing else. So git is asked, the way the reference asks.
 *
 * A candidate is an ignored *file*'s ancestor - git names `node_modules` only
 * through the files inside it - and it is kept only when three things agree:
 * the checkout ignores it, these patterns match it, and it sits inside a
 * wholly ignored folder. Each is asked separately because each can fail while
 * the others pass: a pattern can match a file git tracks, a folder can be
 * ignored by a `.gitignore` the patterns never mention, and a folder matched at
 * the top can hold another folder matched at the bottom.
 *
 * Nothing here is fatal. An answer git refuses is an empty list, and the caller
 * has a session to start either way.
 */
const ignoredFolders = async (repository: string, patterns: string[]): Promise<string[]> => {
  // A pattern reaching outside the repository, or holding a line break, is one
  // a `.gitignore` file cannot carry - and a line break would split it into
  // two patterns and link neither.
  const clean = patterns.filter((one) =>
    one.trim() !== '' && !one.includes('..') && !one.startsWith('/') && !/[\r\n]/.test(one));
  if (clean.length === 0) return [];
  const temp = await mkdtemp(join(tmpdir(), 'ahpd-link-'));
  try {
    const excludes = join(temp, 'patterns');
    // A throwaway repository whose only job is to be a matcher. It has to be a
    // repository at all because `check-ignore` answers against one, and the
    // patterns reach it the way they reach a repository: `core.excludesFile`.
    const matcher = join(temp, 'matcher');
    await mkdir(matcher);
    await writeFile(excludes, `${clean.join('\n')}\n`);

    const base = ['ls-files', '--others', '--ignored', '-z'];
    const [ignoredOutput, matchedOutput, directoryOutput] = await Promise.all([
      git(repository, [...base, '--exclude-standard'], 30_000),
      git(repository, [...base, `--exclude-from=${excludes}`], 30_000),
      git(repository, [...base, '--exclude-standard', '--directory'], 30_000),
    ]);

    const named = new Set(entriesOf(matchedOutput));
    const candidates = new Set<string>();
    for (const file of entriesOf(ignoredOutput)) {
      if (!named.has(file)) continue;
      let at = file.lastIndexOf('/');
      while (at !== -1) {
        candidates.add(file.slice(0, at));
        at = file.lastIndexOf('/', at - 1);
      }
    }
    if (candidates.size === 0) return [];

    await git(matcher, ['init', '-q'], 10_000);
    /*
     * Each candidate offered as the directory it is, with its trailing slash.
     * A pattern written the way gitignore writes one - `node_modules/` - matches
     * directories and nothing else, and without the slash on the path git would
     * answer about a file and say nothing.
     */
    const asked = `${[...candidates].map((one) => `${one}/`).join('\0')}\0`;
    const [ignoredAnswer, matchedAnswer] = await Promise.all([
      git(repository, ['check-ignore', '--no-index', '-z', '--stdin'], 30_000, asked),
      git(matcher, ['-c', `core.excludesFile=${excludes}`, 'check-ignore', '--no-index', '-z', '--stdin'], 30_000, asked),
    ]);

    const ignored = new Set(entriesOf(ignoredAnswer));
    const matched = new Set(entriesOf(matchedAnswer));
    const wholly = new Set(entriesOf(directoryOutput).filter((one) => one.endsWith('/')));
    const folders = [...candidates].filter((one) =>
      ignored.has(`${one}/`) && matched.has(`${one}/`) && inside(one, wholly));
    // A folder inside another kept one, since linking the parent brings it.
    const kept = new Set(folders.map((one) => `${one}/`));
    return folders.filter((one) => !inside(one, kept, false));
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
};

/**
 * Point one folder of a new worktree at the checkout's, as a symbolic link.
 *
 * Four checks, all the reference's, and each is there because of what goes
 * wrong without it. Two skip, two refuse.
 *
 * - A source already inside the worktree is skipped. A checkout and the tree
 *   made from it can share a directory, and a link from a worktree into itself
 *   resolves nowhere.
 * - A target parent that is a symbolic link, or is not a directory, is refused.
 *   A link under a link is one whose target nobody can say.
 * - A target that already exists is skipped. `lstat` and not `stat`, so a
 *   dangling link counts as existing: replacing it would take a link somebody
 *   made on purpose.
 * - Anything else is a folder whose parent is made and whose link is written.
 *
 * `junction` on Windows, as the reference does: a directory symlink there needs
 * a privilege an ordinary agent process does not have, and a junction does not.
 */
const link = async (from: string, to: string, folder: string): Promise<void> => {
  const at = folder.split('/');
  const source = join(from, ...at);
  const target = join(to, ...at);
  const [where, tree] = await Promise.all([realpath(source), realpath(to)]);
  // `relative` rather than a prefix test, so the separator is the platform's.
  const reached = relative(tree, where);
  if (reached === '' || (!reached.startsWith('..') && !isAbsolute(reached))) return;

  let current = to;
  for (const segment of at.slice(0, -1)) {
    current = join(current, segment);
    const what = await lstat(current).catch(() => undefined);
    // A parent that is not there yet is the ordinary case, and the mkdir below
    // makes it; only a parent that is there and is the wrong thing is a refusal.
    if (what === undefined) break;
    if (what.isSymbolicLink())
      throw new Error(`cannot link ${folder}: ${current} is a symbolic link`);
    if (!what.isDirectory())
      throw new Error(`cannot link ${folder}: ${current} is not a directory`);
  }

  if (await lstat(target).then(() => true, () => false)) return;
  await mkdir(dirname(target), { recursive: true });
  await symlink(source, target, linkType);
};
