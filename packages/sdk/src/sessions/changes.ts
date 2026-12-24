/** What git says a directory has changed, as a host's `ChangesetSource`. */

import { createHash } from 'node:crypto';
import { statSync, watch, type FSWatcher } from 'node:fs';
import { lstat, readFile, readlink, realpath, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import type {
  ChangesetFile, ChangesetKeeps, ChangesetOperation, ChangesetOperationContext, ChangesetOperationResult, ChangesetOperationTarget, ChangesetScope, ChangesetSource, ChangesetState, ChangesSummary, ChangeWords,
} from '../types/changes.js';
import { CHAT_SESSION_SCOPE } from '../types/changes.js';
import type { PullRequests } from '../types/github.js';
import { commitPrompt, cutDiff, pullRequestPrompt, splitWords } from './changewords.js';
import { baselineOf, capture, keptTreeOf, latestOf, removeAll, submodulesOf, writeKeptTree } from './checkpoints.js';
import { runGit } from '../repo/hardened.js';
import { githubRemoteOf } from '../repo/git.js';
import { baseCandidates } from '../repo/worktrees.js';
import { uriOf } from '../resources/fileuri.js';
import { INVALID_PARAMS } from '../rpc.js';

/**
 * How many lines a file has, for one git will not count.
 *
 * Capped, because this is a *summary* and a row saying 40,000 is worth no more
 * than one saying a lot - and reading a hundred-megabyte file to find that out
 * is the expensive way to learn nothing.
 */
const lines = async (path: string): Promise<number> => {
  try {
    const text = await readFile(path, 'utf8');
    if (text === '') return 0;
    return text.split('\n').length - (text.endsWith('\n') ? 1 : 0);
  }
  catch { return 0; }
};

/**
 * How many lines differ between two versions, without diffing them.
 *
 * A count, not a diff: the rows carry both sides and a client renders the
 * real thing from those. Computing a proper LCS here to fill in two numbers
 * would be the same work twice, once where nobody can see it.
 */
const counted = (before: string, after: string): { added: number; removed: number } => {
  // A final newline ends the last line rather than starting another.
  const linesIn = (text: string): string[] => (text === '' ? [] : text.replace(/\n$/, '').split('\n'));
  const was = linesIn(before);
  const now = linesIn(after);
  const shared = new Set(was);
  const added = now.filter((row) => !shared.has(row)).length;
  const kept_ = new Set(now);
  const removed = was.filter((row) => !kept_.has(row)).length;
  return { added, removed };
};

/** One run of lines a diff replaces: `before` at [aStart, aEnd), `after` as the new lines. */
interface LineHunk {
  /** The lines of the before text the run takes out, by their index in it. */
  aStart: number;
  aEnd: number;
  /** The lines of the after text the run puts in, by their index in it. */
  bStart: number;
  bEnd: number;
  /** The lines themselves, so a caller can put one side back without the text. */
  aLines: string[];
  bLines: string[];
}

/**
 * The lines of a text, with a final newline kept as the empty last line it is.
 *
 * Splitting this way and joining with `\n` gives the same text back, which is
 * what reversing a run of lines needs: a difference of the final newline alone
 * is a difference of that last empty line, not a line that vanished.
 */
const linesOf = (text: string): string[] => text.split('\n');

/** How many line pairs may be compared before a difference is taken as one run. */
const DIFF_CELLS = 4_000_000;

/**
 * The runs of lines that differ between two texts.
 *
 * A longest common subsequence over the lines, with the common start and end
 * trimmed off first: the edits this is asked about are an agent's, which are
 * local to the file it changed. A difference too large to compare line by line
 * is one run over the whole text, which is still a truthful edit, only a
 * coarser one.
 */
const diffLines = (before: string, after: string): LineHunk[] => {
  const a = linesOf(before);
  const b = linesOf(after);
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) { endA--; endB--; }
  if (start === endA && start === endB) return [];
  const was = a.slice(start, endA);
  const now = b.slice(start, endB);
  if (was.length * now.length > DIFF_CELLS) {
    return [{ aStart: 0, aEnd: a.length, bStart: 0, bEnd: b.length, aLines: a, bLines: b }];
  }
  // The LCS lengths, with a first row and column of zeroes.
  const dp: Uint32Array[] = [];
  for (let i = 0; i <= was.length; i++) dp.push(new Uint32Array(now.length + 1));
  for (let i = 1; i <= was.length; i++) {
    const row = dp[i] as Uint32Array;
    const above = dp[i - 1] as Uint32Array;
    for (let j = 1; j <= now.length; j++) {
      row[j] = was[i - 1] === now[j - 1]
        ? (above[j - 1] as number) + 1
        : Math.max(above[j] as number, row[j - 1] as number);
    }
  }
  // Walk the table back to the edit script, then read it forward into runs.
  const ops: ('same' | 'minus' | 'plus')[] = [];
  const lines: string[] = [];
  let i = was.length;
  let j = now.length;
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && was[i - 1] === now[j - 1]) {
      ops.push('same'); lines.push(was[i - 1] as string); i--; j--;
    }
    else {
      const up = i > 0 ? ((dp[i - 1] as Uint32Array)[j] as number) : -1;
      const left = ((dp[i] as Uint32Array)[j - 1] as number);
      if (j === 0 || up >= left) {
        ops.push('minus'); lines.push(was[i - 1] as string); i--;
      }
      else {
        ops.push('plus'); lines.push(now[j - 1] as string); j--;
      }
    }
  }
  ops.reverse();
  lines.reverse();
  const hunks: LineHunk[] = [];
  let atA = 0;
  let atB = 0;
  for (let at = 0; at < ops.length;) {
    if (ops[at] === 'same') { atA++; atB++; at++; continue; }
    const aStart = atA;
    const bStart = atB;
    const aLines: string[] = [];
    const bLines: string[] = [];
    while (at < ops.length && ops[at] !== 'same') {
      if (ops[at] === 'minus') { aLines.push(lines[at] as string); atA++; }
      else { bLines.push(lines[at] as string); atB++; }
      at++;
    }
    hunks.push({ aStart: start + aStart, aEnd: start + atA, bStart: start + bStart, bEnd: start + atB, aLines, bLines });
  }
  return hunks;
};

/** Whether a case the person made falls inside one of the agent's own runs. */
const overlapsHunk = (one: LineHunk, changes: readonly LineHunk[]): boolean =>
  changes.some((change) => one.aStart < change.bEnd && one.aEnd > change.bStart);

/**
 * A line index in an edited text, as it was in the text before the edit.
 *
 * The runs between the two are the edit, and only the runs that end above the
 * index move it: a line the edit added above is one the original did not have.
 */
const atOriginal = (at: number, changes: readonly LineHunk[]): number => {
  let moved = 0;
  for (const change of changes) {
    if (change.bEnd <= at) moved += (change.bEnd - change.bStart) - (change.aEnd - change.aStart);
  }
  return at - moved;
};

/**
 * The agent's text with the person's changes put into it.
 *
 * The baseline is the file as it would be with only the agent's edits taken
 * out: the agent's `base`, plus anything the person changed between the
 * agent's `agent` text and the `current` file. A person's change inside one of
 * the agent's runs has no place to go, so it stays out and the row shows it.
 */
const withPersonChanges = (base: string, agent: string, current: string): string => {
  const changes = diffLines(base, agent);
  const persons = diffLines(agent, current);
  const lines = linesOf(base);
  for (const person of [...persons].sort((one, other) => other.aStart - one.aStart)) {
    if (overlapsHunk(person, changes)) continue;
    const start = atOriginal(person.aStart, changes);
    const end = atOriginal(person.aEnd, changes);
    lines.splice(start, end - start, ...person.bLines);
  }
  return lines.join('\n');
};

/**
 * The environment every `git` here runs with: the inherited one, with
 * `GIT_OPTIONAL_LOCKS=0`, git's switch for a background process. A `git
 * status` then refreshes no index, so it never holds `.git/index.lock` while a
 * person's own `git add` needs it. A lock git cannot do without is still taken.
 */
const quiet = (): NodeJS.ProcessEnv => ({ ...process.env, GIT_OPTIONAL_LOCKS: '0' });

/** The protocol's `ChangesetFileStatus.Editing`. */
const EDITING = 1;

/** A row's nonce: one short word for everything its two sides are known by. */
const nonceOf = (...sides: string[]): string =>
  createHash('sha256').update(JSON.stringify(sides)).digest('hex').slice(0, 16);

/** The largest file whose content is read for a nonce; a larger one is known by its size and time. */
const NONCE_BYTES = 4 * 1024 * 1024;

/** What a file on disk holds, as one word that changes when it does. */
const diskMark = async (path: string): Promise<string> => {
  try {
    const found = await lstat(path);
    if (found.isSymbolicLink()) return `link:${await readlink(path)}`;
    if (!found.isFile() || found.size > NONCE_BYTES) return `stat:${found.size}:${found.mtimeMs}`;
    return createHash('sha256').update(await readFile(path)).digest('hex');
  }
  catch { return 'none'; }
};

/** Git's rows with their nonces: the `before` by the commit it is read from, the `after` by the file on disk. */
const withNonces = async (files: ChangesetFile[], commit: string): Promise<ChangesetFile[]> => {
  const marked: ChangesetFile[] = [];
  for (const file of files) {
    marked.push({
      ...file,
      nonce: nonceOf(
        file.edit.before === undefined ? '' : `${commit} ${file.edit.before.uri}`,
        file.edit.after === undefined ? '' : await diskMark(fileURLToPath(file.edit.after.uri)),
      ),
    });
  }
  return marked;
};

/** One `git` run, as text, or nothing when it would not run. */
const git = (dir: string, args: string[]): Promise<string | undefined> =>
  new Promise((answer) => {
    runGit(dir, args, { timeout: 5000, maxBuffer: 32 * 1024 * 1024, env: quiet(), windowsHide: true },
      (error, out) => answer(error ? undefined : out));
  });

/**
 * Whether git tracks a file, which an undo of an edit that started from an
 * empty file reads to tell an existing empty file, written back empty, from one
 * the edit made, which is removed.
 */
const tracked = async (dir: string, at: string): Promise<boolean> =>
  (await git(dir, ['ls-files', '--error-unmatch', '--', at])) !== undefined;

/**
 * The remote a branch with no upstream is pushed to, as VS Code chooses it:
 * the branch's configured push remote (`branch.<name>.pushRemote`,
 * `remote.pushDefault`, then `branch.<name>.remote`), else the remote the
 * GitHub repository is read from, `origin` first, else `origin`, else the only
 * remote. A repository whose GitHub remote is named `upstream` is pushed
 * there, not to an `origin` it does not have.
 * https://github.com/microsoft/vscode/blob/1808c5c2a55e/src/vs/platform/agentHost/node/agentHostGitService.ts
 */
export const pushRemoteOf = async (dir: string, branch: string): Promise<{ name: string; url: string | undefined }> => {
  const listed = (await git(dir, ['remote', '-v'])) ?? '';
  const remotes = [...new Map(listed.split('\n').flatMap((line) => {
    const found = /^(\S+)\s+(\S+)\s+\(fetch\)$/.exec(line.trim());
    return found ? [[found[1] as string, found[2] as string] as const] : [];
  })).entries()].map(([name, url]) => ({ name, url }));
  const named = (name: string | undefined): { name: string; url: string | undefined } | undefined => {
    const clean = name?.trim();
    return clean === undefined || clean === '' ? undefined : { name: clean, url: remotes.find((one) => one.name === clean)?.url };
  };
  const configured = named(await git(dir, ['config', '--get', `branch.${branch}.pushRemote`]))
    ?? named(await git(dir, ['config', '--get', 'remote.pushDefault']))
    ?? named(await git(dir, ['config', '--get', `branch.${branch}.remote`]));
  if (configured !== undefined) return configured;
  const origin = remotes.find((one) => one.name === 'origin');
  const ordered = origin === undefined ? remotes : [origin, ...remotes.filter((one) => one !== origin)];
  return ordered.find((one) => githubRemoteOf(one.url) !== undefined)
    ?? origin
    ?? (remotes.length === 1 ? remotes[0] as { name: string; url: string } : { name: 'origin', url: undefined });
};

/**
 * One `git` run, with the failure kept.
 *
 * `git` above answers `undefined` for every kind of not-working, which is the
 * right shape for a question - a directory that is not a repository has no
 * diff, and why is not interesting. An *operation* is the other case: somebody
 * pressed a button, it did not work, and the only useful thing to say is what
 * git said.
 */
const run = (dir: string, args: string[]): Promise<{ ok: boolean; out: string; err: string }> =>
  new Promise((answer) => {
    runGit(dir, args, { timeout: 30000, maxBuffer: 32 * 1024 * 1024, env: quiet(), windowsHide: true },
      (error, out, errOut) => answer({
        ok: !error,
        out,
        err: errOut.trim() || (error ? error.message : ''),
      }));
  });

/**
 * Whether the index holds a change, which decides how `commit` runs.
 *
 * `--cached` compares the index against HEAD and `--quiet` answers through its
 * exit code. A repository with no commit yet has no HEAD to compare against, so
 * any entry in the index counts there.
 */
const indexHolds = async (dir: string): Promise<boolean> => {
  if (await git(dir, ['rev-parse', '--verify', '--quiet', 'HEAD']) === undefined) {
    const listed = await git(dir, ['ls-files', '--cached']);
    return listed !== undefined && listed.trim() !== '';
  }
  const differs = await run(dir, ['diff', '--cached', '--quiet']);
  return !differs.ok;
};

/**
 * What a changeset's rows say, for deciding whether a re-read found a move.
 *
 * The counts alone miss `git add`: staging a file that was already changed moves
 * nothing in the summary and changes what a commit would take, which is the
 * answer a client holding the changeset is showing.
 */
const treeSignature = (value: { files: ChangesetFile[]; summary: ChangesSummary } | undefined): string =>
  JSON.stringify({
    summary: value?.summary ?? null,
    // The nonce too: a line swapped for another moves no count, and a client
    // left with the old nonce has its operations refused.
    staging: (value?.files ?? []).map((one) => [one.id, one.nonce, one._meta?.['ahpd.staged'] === true, one._meta?.['ahpd.unstaged'] === true]),
  });

/**
 * A path with its symlinks resolved, keeping a name that does not exist yet.
 *
 * The real path of the nearest ancestor that does, with the rest appended: a
 * target that is not on disk still has to be judged by where it would land.
 */
const settled = async (path: string): Promise<string> => {
  const rest: string[] = [];
  let at = resolve(path);
  for (;;) {
    const real = await realpath(at).catch(() => undefined);
    if (real !== undefined) return rest.length === 0 ? real : join(real, ...rest);
    const up = dirname(at);
    if (up === at) return resolve(path);
    rest.unshift(basename(at));
    at = up;
  }
};

/**
 * The path a `file://` URI names, relative to the changeset's directory.
 *
 * The URI is decoded and resolved, and it is inside only when both the path as
 * written and the path with its symlinks followed are, so a target that leaves
 * the directory - by `..`, by a percent-escaped one or by a link - is not. The
 * answer is the path as written: git stages, restores and cleans a link as the
 * entry it is, not the file it points at. `.` is the directory itself, and
 * nothing for a URI that names no file.
 */
const pathIn = async (dir: string, uri: string): Promise<string | undefined> => {
  if (!uri.startsWith('file://')) return undefined;
  let asked: string;
  try { asked = resolve(fileURLToPath(uri)); }
  catch { return undefined; }
  const within = (rel: string): boolean => rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
  const written = relative(resolve(dir), asked);
  if (!within(written) || !within(relative(await settled(dir), await settled(asked)))) return undefined;
  return written === '' ? '.' : written;
};

/**
 * The innermost checked-out submodule a path from a changeset's directory
 * lives in, and the path inside it.
 *
 * `path` is relative to `dir`, as `pathIn` answers it. The walk goes down one
 * repository at a time: each `.gitmodules` names its own submodules, and a
 * file below a submodule of a submodule belongs to the innermost one. A path
 * that is the submodule's own directory is not inside it.
 * https://github.com/microsoft/vscode/blob/db2dbefa9dbf/src/vs/platform/agentHost/node/agentHostGitService.ts#L954-L975
 */
const submoduleAt = async (dir: string, path: string): Promise<{ dir: string; path: string } | undefined> => {
  const prefix = (await git(dir, ['rev-parse', '--show-prefix']))?.trim() ?? '';
  let where = dir;
  let at = `${prefix}${path.split(sep).join('/')}`;
  let found: { dir: string; path: string } | undefined;
  for (;;) {
    const one = (await submodulesOf(where)).find((sub) => at === sub.path || at.startsWith(`${sub.path}/`));
    if (one === undefined) return found;
    // The target is the submodule itself, which the repository that records
    // it restores. The one that holds that repository is what answers.
    if (at === one.path) return found === undefined ? undefined : { dir: where, path: at };
    const inside = at.slice(one.path.length + 1);
    found = { dir: one.root, path: inside };
    where = one.root;
    at = inside;
  }
};

/**
 * The scheme for the side of an edit that is not on disk.
 *
 * `before` is what a file *used to be*, so no `file://` URI addresses it and
 * the filesystem port cannot serve it. This host mints its own URI and
 * resolves it itself, which is what `ChangesetSource.read` is for.
 */
const BEFORE = 'ahp-git:';

/** A path with each of its segments percent-encoded and its slashes kept. */
const escaped = (path: string): string => path.split('/').map(encodeURIComponent).join('/');

const windows = process.platform === 'win32';

/**
 * A native path as a URI's path holds it: slash-separated, from a leading slash.
 *
 * A Windows path written in as it is, `C:\a\b`, has no slash at all: it is one
 * encoded segment, and with no slash before it the drive runs into the
 * authority. `/C:/a/b` is how a `file:` URI holds the same path, and the form
 * a client prints back.
 */
const slashed = (path: string): string => {
  if (!windows) return path;
  const forward = path.replaceAll('\\', '/');
  return forward.startsWith('/') ? forward : `/${forward}`;
};

/** A URI's path back as the native path it names: `/C:/a/b` is `C:\a\b`. */
const unslashed = (path: string): string =>
  windows && /^\/[a-zA-Z]:/.test(path) ? path.slice(1).replaceAll('/', '\\') : path;

/**
 * A path as it is compared. Windows names a file the same in any case and with
 * either separator, and VS Code prints a URI back with its drive letter
 * lowercased, so a side minted under `C:` is asked for under `c:`, and a path a
 * checkpoint joined with `/` is the file a URI names with its own.
 */
const folded = (path: string): string => (windows ? path.replaceAll('/', '\\').toLowerCase() : path);

/**
 * A file's `before`, as `ahp-git://head/<absolute path>`.
 *
 * The authority is the commit the side is read from, and `head` is the last
 * one. A branch's rows are read from the merge base instead, which is a commit
 * with no name anybody gave it, so it is written as the sha itself.
 *
 * `head` rather than nothing, so the authority is never empty: a client that
 * parses and re-prints a URI drops an empty authority's `//`.
 */
const beforeUri = (dir: string, path: string, at = 'head'): string => `${BEFORE}//${at}${escaped(`${slashed(dir)}/${path}`)}`;

/**
 * The tree with nothing in it, as git names it.
 *
 * What a branch is compared against in a repository that has no commit: a
 * worktree cut from an empty one, where every file is new. The hash is git's
 * own and the object needs no writing - git answers for it in any repository.
 */
const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';

/**
 * A URI as its authority and its decoded path segments, or nothing when it does not parse.
 *
 * A query or a fragment is rejoined to the path first: a client that parses
 * `a #1.md` reads `#1.md` as a fragment, and it is still part of the file's
 * name. A segment that does not decode is kept as it was written.
 */
const partsOf = (uri: string): { authority: string; segments: string[] } | undefined => {
  let url: URL;
  try { url = new URL(uri); }
  catch { return undefined; }
  const segments = `${url.pathname}${url.search}${url.hash}`.split('/').map((segment) => {
    try { return decodeURIComponent(segment); }
    catch { return segment; }
  });
  return { authority: url.host, segments };
};

/**
 * The scheme for a side that was *captured* rather than read.
 *
 * A turn's changeset is what the files looked like on either side of that
 * turn, and neither side is on disk once a later turn has run. Both are held
 * here and served from here.
 */
const CAPTURED = 'ahp-edit:';

/** The scope holding the agent's edits that the person has not kept. */
const WORKING_SET = 'working-set';

/**
 * Uncommitted changes, from `git status` and `git diff`.
 *
 * ```ts
 * createHost({ path, agents, changes: gitChanges() });
 * ```
 *
 * Only the `uncommitted` scope. `session` and `turn/<id>` are the other two
 * the protocol defines, and neither can be answered from git alone: git knows
 * what a working tree looks like, not which turn made it look that way.
 */
/** One file, as a turn found it and as the turn left it. */
interface Captured {
  before?: string;
  after?: string;
  /**
   * The lines git counted between the two, where this pair came out of a diff.
   *
   * `counted` of the two texts answers a poorer question - it sorts lines into
   * two sets and cannot see which of them moved - so where git has already
   * said, what it said is what a row carries.
   */
  counts?: { added: number; removed: number };
  /**
   * The path a renamed file came from, as git counted it.
   *
   * A turn's capture is content, so it cannot say that a file moved; only the
   * diff between two commits can. A rename is not an edit a discard can undo,
   * so the session's undo reads this and refuses the file.
   */
  movedFrom?: string;
}

/** The agent's edits to one file that the person has not kept yet. */
interface Working {
  /** The file's path as it was first named, which is what a row is served under. */
  path: string;
  /** The file before the agent's first unkept edit, with every other change folded in. */
  base: string;
  /** The file as the agent last left it. */
  agent: string;
  /** The agent made the file, so undoing every edit removes it. */
  created: boolean;
}

/** The lines one captured pair is worth. */
const countsOf = (sides: Captured): { added: number; removed: number } =>
  sides.counts ?? counted(sides.before ?? '', sides.after ?? '');

/**
 * The line counts of a diff, by path from the repository's root.
 *
 * `git diff --numstat -z` answers `added<TAB>removed<TAB>path` per record, NUL
 * between records: the tabs are *inside* a record and only the separator is
 * NUL, which is the whole point of `-z` - a path may contain a tab, and it may
 * contain a newline, and neither ends the record.
 */
const numstatOf = (said: string): Map<string, { added: number; removed: number; movedFrom?: string }> => {
  const counts = new Map<string, { added: number; removed: number; movedFrom?: string }>();
  const records = said.split('\0');
  for (let i = 0; i < records.length; i++) {
    const record = records[i] as string;
    if (record === '') continue;
    const [rawAdded, rawRemoved, path] = record.split('\t');
    // `-` on both sides is a binary file, which has no lines to count.
    const added = Number(rawAdded);
    const removed = Number(rawRemoved);
    /*
     * A rename writes an empty path and then two records of its own, the old
     * name and the new. The counts are the new name's - it is the file the
     * working tree has - and the old name is kept beside them, because a side
     * of it is read under the name the file had.
     */
    let named: string | undefined;
    let movedFrom: string | undefined;
    if (path === undefined || path === '') {
      movedFrom = records[i + 1];
      i += 2;
      named = records[i];
    }
    else {
      named = path;
    }
    if (named === undefined || named === '') continue;
    counts.set(named, {
      added: Number.isFinite(added) ? added : 0,
      removed: Number.isFinite(removed) ? removed : 0,
      ...(movedFrom !== undefined && movedFrom !== '' ? { movedFrom } : {}),
    });
  }
  return counts;
};

/**
 * The paths a `--name-status` diff touched, with the letter git gave each.
 *
 * `A` is a file the other side did not have, `D` one it has and this side does
 * not, `M` both, and `R` a rename, which is two records: the name the file came
 * from and then the one it has now. `-z` separates the two with NUL rather than
 * a tab, so a path holding either is still one record.
 */
const statusesOf = (said: string): { path: string; status: string; movedFrom?: string }[] => {
  const records = said.split('\0');
  const found: { path: string; status: string; movedFrom?: string }[] = [];
  for (let i = 0; i < records.length; i++) {
    const status = records[i] as string;
    if (status === '') continue;
    const moved = /^[RC]/.test(status);
    const first = records[++i];
    const path = moved ? records[++i] : first;
    if (path === undefined || path === '') continue;
    found.push({ path, status, ...(moved && first !== undefined ? { movedFrom: first } : {}) });
  }
  return found;
};

/**
 * The verbs this source offers, declared once.
 *
 * Ids and labels follow the reference host's where it has one - a client that
 * special-cases `commit` should find it spelled the way it expects - and every
 * one of them writes, which is what the `writes` flag tells a client.
 */
const COMMIT: ChangesetOperation = {
  id: 'commit',
  label: 'Commit',
  description: 'Commit this file, or what is staged, or every change when nothing is',
  scopes: ['changeset', 'resource'],
  icon: 'git-commit',
  group: 'commit',
  writes: true,
};

/**
 * The question `commit` asks, built from the last look at the directory.
 *
 * One sentence serves a file and the whole changeset, so it names the subject
 * line first and then says what the whole changeset would take: the index when
 * it holds anything, and every file when it holds nothing. A session nobody
 * has named is named by the fallback the commit would use, so the sentence
 * does not promise a title that will not be there.
 */
const commitConfirmation = (files: readonly ChangesetFile[], subject: string | undefined): string => {
  const named = (subject ?? '').trim();
  const name = named === '' ? 'Changes from an agent session' : named;
  const asked = `Commit as '${name}'?`;
  const staged = files.filter((one) => one._meta?.['ahpd.staged'] === true).length;
  if (staged > 0) {
    return `${asked} The whole changeset takes ${staged} staged ${staged === 1 ? 'file' : 'files'}.`;
  }
  const untracked = files.filter((one) => one._meta?.['ahpd.staged'] !== true && one.edit.before === undefined).length;
  const counted = `${files.length} ${files.length === 1 ? 'file' : 'files'}`;
  return `${asked} The whole changeset takes ${counted}${untracked > 0 ? `, ${untracked} untracked` : ''}.`;
};

/*
 * The whole changeset, and the id ahpapp asks for. It stays beside
 * `discard-changes` while ahpapp asks for the old id; ahpapp shows its revert
 * button only when the operation list holds `revert` (`useSession.ts:588`,
 * ahpapp `edd4e3a`), so an id that stops being offered takes its button with
 * it. Uncommitted alone offers it, and only on the changeset: a file's Discard
 * Changes is `discard-changes`.
 */
const DISCARD: ChangesetOperation = {
  id: 'discard',
  label: 'Discard Changes',
  description: 'Put every change back the way HEAD has it',
  scopes: ['changeset'],
  confirmation: 'Discard these changes? This cannot be undone.',
  icon: 'discard',
  writes: true,
};

/**
 * The same id on Uncommitted that the Working Set uses, under the same name.
 *
 * There the act is `discard`'s: a file or the whole changeset goes back to
 * HEAD. The Working Set's range belongs to the agent's edits alone, so this
 * one keeps `discard`'s scopes.
 */
const DISCARD_CHANGES_GIT: ChangesetOperation = {
  id: 'discard-changes',
  label: 'Discard Changes',
  description: 'Put this file back the way HEAD has it',
  // One file, as VS Code offers it on Uncommitted; `discard` keeps the whole
  // changeset.
  // https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentHostDiscardChangesOperationProvider.ts#L35-L42
  scopes: ['resource'],
  confirmation: 'Discard these changes? This cannot be undone.',
  icon: 'discard',
  writes: true,
};

/** Staging a path, so the index holds it for the next commit. */
const STAGE: ChangesetOperation = {
  id: 'stage',
  label: 'Stage Changes',
  description: 'Add this file or folder, or every change, to what the next commit takes',
  scopes: ['resource', 'changeset'],
  icon: 'add',
  group: 'stage',
};

/** Taking a path back out of the index, leaving the working tree as it is. */
const UNSTAGE: ChangesetOperation = {
  id: 'unstage',
  label: 'Unstage Changes',
  description: 'Take this file or folder, or every change, out of what the next commit takes, keeping its changes',
  scopes: ['resource', 'changeset'],
  icon: 'remove',
  group: 'stage',
};

/**
 * Undoing the agent rather than undoing the working tree.
 *
 * Separate from `discard` because the two put a file back to different places:
 * `discard` goes to HEAD, which is where a person's own uncommitted work goes
 * too, and this goes to the state the turn found the file in - which is only
 * knowable because both sides were captured as the tool ran.
 */
/*
 * Kept beside `discard-changes` for the reason `discard` is: ahpapp checks for
 * `revert` before it shows its button (`useSession.ts:588`, ahpapp `edd4e3a`).
 */
const REVERT: ChangesetOperation = {
  id: 'revert',
  label: 'Revert This File',
  description: 'Put this file back the way the agent found it',
  scopes: ['resource'],
  confirmation: 'Put this file back the way the agent found it? Anything written since is lost.',
  icon: 'discard',
  writes: true,
};

/**
 * Keeping the agent's edits, so undoing the session leaves them.
 *
 * On the Working Set alone: there is nothing to keep in a set of changes that
 * is already the person's, or in a turn whose edit has already been kept. A
 * file target keeps the whole file; a range target keeps the hunks the range
 * touches and leaves the rest listed.
 * https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentHostAcceptChangesOperationProvider.ts#L28-L39
 */
const ACCEPT_CHANGES: ChangesetOperation = {
  id: 'accept-changes',
  label: 'Accept Changes',
  description: 'Keep these edits, so undoing the session leaves them',
  scopes: ['resource', 'range'],
  icon: 'check',
  writes: true,
};

/**
 * Undoing what the agent wrote since the last keep, and nothing else.
 *
 * On the Working Set alone, where a change is known to be the agent's. Discard
 * Changes on a git scope is `discard`, which goes to HEAD and takes a person's
 * uncommitted work with it. A file target undoes every agent hunk; a range
 * target undoes the hunks it touches. A hunk that a later change overlaps is
 * refused, because reversing it would take that change too.
 * https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/workbench/contrib/sessions/providers/agentHost/AGENT_HOST_SESSIONS_PROVIDER.md#L146-L150
 */
const DISCARD_CHANGES: ChangesetOperation = {
  id: 'discard-changes',
  label: 'Discard Changes',
  description: 'Undo the agent\'s edits since the last keep, leaving your own changes',
  // No confirmation, as VS Code asks none here: like undoing a file in an
  // editing session's working set, it takes only the agent's hunks.
  // https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentHostDiscardChangesOperationProvider.ts#L53-L64
  scopes: ['resource', 'range'],
  icon: 'discard',
  writes: true,
};

/**
 * The same id on a turn's or the session's changeset, and only on a file.
 *
 * The tracked edits of that turn, or of every turn that changed the file, are
 * reversed on the file as it is now, so the person's own changes stay. A
 * range target is not offered: VS Code offers the resource-scoped operation
 * on these changesets.
 * https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/workbench/contrib/sessions/providers/agentHost/AGENT_HOST_SESSIONS_PROVIDER.md#L146-L148
 */
const DISCARD_CHANGES_TRACKED: ChangesetOperation = {
  id: 'discard-changes',
  label: 'Discard Changes',
  description: 'Undo the agent\'s edits to this file, leaving your own changes',
  scopes: ['resource'],
  icon: 'discard',
  writes: true,
};

/*
 * The reference host's pull request pair, under its ids and its labels.
 *
 * `prepare-pull-request` writes nothing: it answers a title, a body and the
 * branches, as a `data:application/json` follow-up the reference client reads
 * into its form (`agentPullRequestOperationMeta.ts`). `create-pr` is the
 * form's submit: what was typed arrives under `_meta['vscode.pullRequest']`,
 * and without it the operation does the same with what `prepare` would have
 * said. Both go on a changeset, not a file.
 */
const PREPARE_PR: ChangesetOperation = {
  id: 'prepare-pull-request',
  label: 'Prepare PR',
  description: 'Generate a pull request title and description and read repository merge options without changing the repository.',
  scopes: ['changeset'],
  icon: 'git-pull-request-create',
  group: 'pull-request',
};

const CREATE_PR: ChangesetOperation = {
  id: 'create-pr',
  label: 'Create PR',
  description: 'Commit what is uncommitted, push the branch, and open a pull request for it',
  scopes: ['changeset'],
  icon: 'git-pull-request-create',
  group: 'pull-request',
  writes: true,
};

/**
 * Check a branch out, before the session has done anything.
 *
 * The reference host offers this on an unused draft's uncommitted changeset,
 * which is where somebody picks the branch a session will start on. The
 * branch arrives as `_meta.treeish`, and `_meta.preCheckoutAction` says what
 * to do with a dirty tree first: `stash` or `commit`. Without either, a dirty
 * tree is a refusal carrying `reason: dirtyWorkingTree`, which is what the
 * reference client reads to offer the two.
 */
const CHECKOUT: ChangesetOperation = {
  id: 'checkout',
  label: 'Checkout',
  scopes: ['changeset'],
  group: 'checkout',
  writes: true,
};

/*
 * The reference host's base-branch pair, under its ids and its group.
 *
 * `list-base-branches` answers the branches a person can pick, as a
 * `data:application/json` follow-up the reference client reads into its picker
 * (`agentBaseBranchOperationMeta.ts`). `set-base-branch` is the picker's
 * submit: the chosen full ref arrives under `_meta['vscode.baseBranchRef']`,
 * and the host records it and reads the rows and the Git state again. Both
 * change only what the rows compare against, so they run during a turn.
 */
// The labels and descriptions are VS Code's, at `9f04a0193e28`
// (`agentHostBaseBranchOperationProvider.ts`).
const LIST_BASE_BRANCHES: ChangesetOperation = {
  id: 'list-base-branches',
  label: 'List Base Branches',
  description: 'List the branches that Branch Changes can compare against.',
  scopes: ['changeset'],
  icon: 'git-branch',
  group: 'base-branch',
};

const SET_BASE_BRANCH: ChangesetOperation = {
  id: 'set-base-branch',
  label: 'Change Base Branch',
  description: 'Compare Branch Changes against another branch.',
  scopes: ['changeset'],
  icon: 'git-branch',
  group: 'base-branch',
  writes: true,
};

/**
 * Whether a session works on its base branch with nothing left to push, which
 * is when Branch Changes offers Commit: the Branch rows are the uncommitted
 * changes then, so the commit is the one on Uncommitted. A local base is the
 * checked-out branch; a remote base is the branch's upstream with nothing
 * outgoing.
 */
const onBaseWithoutOutgoing = (base: string, context: ChangesetOperationContext): boolean => {
  const checked = context.branchName;
  if (checked === undefined) return false;
  if (base === checked) return true;
  return context.upstreamBranchName === base && context.outgoingChanges === 0;
};

/** The reference client's key for the pull request form's fields. */
const PR_META = 'vscode.pullRequest';

/** A branch name from a sentence, the way a person would shorten it. */
const slug = (text: string): string => text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '');

/**
 * A failure the reference client reads more from than the message.
 *
 * `-32602` with `reason: dirtyWorkingTree` is what its checkout form branches
 * on to offer stashing or committing first; the host passes a thrown error's
 * `code` and `data` through as the request's.
 */
class OperationError extends Error {
  readonly code: number;
  readonly data: Record<string, unknown> | undefined;

  constructor(message: string, code: number, data?: Record<string, unknown>) {
    super(message);
    this.name = 'OperationError';
    this.code = code;
    this.data = data;
  }
}

export function gitChanges(): ChangesetSource {
  /**
   * What each turn changed, per session.
   *
   * `session -> turn -> path -> both sides`. Held rather than derived because
   * git cannot answer it: a working tree says what it looks like now, so a
   * turn asked about after two more have run would be handed their work too.
   */
  const seen = new Map<string, Map<string, Map<string, Captured>>>();

  /** The text held for a captured side, by `sideKey` of its session, turn, phase and path. */
  const kept = new Map<string, string>();
  const sideKey = (session: string, turn: string, phase: string, path: string): string =>
    [session, turn, phase, folded(path)].join('\u0000');

  /**
   * The agent's edits the person has not kept, per session and file.
   *
   * Keyed by the resolved path so two spellings of one file are one entry.
   * The baseline is kept rather than recomputed from the captures because a
   * keep moves it: what was kept is no longer the agent's edit.
   */
  const working = new Map<string, Map<string, Working>>();
  const fileKey = (path: string): string => folded(resolve(path));

  /**
   * The chat whose tool made each turn's edits, per session.
   *
   * The session's own id is its default chat: a turn captured without a chat
   * is the default chat's. Held because This Turn is offered on the chat's
   * latest turn, and a changeset's scope names the turn and not the chat it
   * belongs to.
   */
  const turnChat = new Map<string, Map<string, string>>();

  /** The chat a turn's edits belong to: the session's own id for its default chat. */
  const chatOfTurn = (session: string, turn: string): string => turnChat.get(session)?.get(turn) ?? session;

  /**
   * The newest turn one chat made edits in.
   *
   * The session's map holds the turns of every chat, so the default chat's are
   * the ones no other chat owns. A peer chat's turns are the ones recorded
   * under its own id, in the order they were first seen.
   */
  const latestTurnOf = (session: string, chat: string): string | undefined => {
    if (chat !== session) return [...(seen.get(chat)?.keys() ?? [])].at(-1);
    let latest: string | undefined;
    for (const turn of seen.get(session)?.keys() ?? []) if (chatOfTurn(session, turn) === session) latest = turn;
    return latest;
  };

  /**
   * Whether a turn scope is the one This Turn offers Discard Changes on.
   *
   * Only the chat's latest turn is offered: an older turn's edit is already
   * under the turns that came after it, and undoing one of those while leaving
   * the newer ones would have to be ordered against work that is not held.
   * https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/workbench/contrib/sessions/providers/agentHost/AGENT_HOST_SESSIONS_PROVIDER.md#L146-L148
   */
  const latestTurn = (session: string, scope: string): boolean => {
    if (!scope.startsWith('turn/')) return false;
    const turn = scope.slice('turn/'.length);
    return latestTurnOf(session, chatOfTurn(session, turn)) === turn;
  };

  /**
   * The files whose tracked turns a discard undid, per session.
   *
   * Session Changes is the difference between the session's checkpoints, which
   * a discard does not move: the file it undid would be listed again from the
   * checkpoint the turns left. The mark says the tracker, not the checkpoint,
   * is what the file has now, until a later edit to it clears the mark.
   */
  const discardedPaths = new Map<string, Set<string>>();
  const discardMark = (session: string, path: string): void => {
    const set = discardedPaths.get(session) ?? new Set<string>();
    discardedPaths.set(session, set);
    set.add(fileKey(path));
  };

  /** The host's store for a keep, where the folder is not a repository. */
  let hostKeeps: ChangesetKeeps | undefined;

  /**
   * The contents a person kept, by path from the folder.
   *
   * A repository keeps them under the session's own ref. A folder with no git
   * has no ref to write, so the host's session store holds them instead, and
   * the host hands that store over through `useKeeps`.
   */
  const keepsOf = async (dir: string, session: string): Promise<Map<string, string>> => {
    const tree = await keptTreeOf(dir, session);
    if (tree !== undefined) return tree;
    const stored = hostKeeps?.read(session);
    return new Map(Object.entries(stored ?? {}));
  };

  /** Record the kept contents, in git where there is a repository and on the session row where there is not. */
  const saveKeeps = async (dir: string, session: string, keeps: Map<string, string>): Promise<void> => {
    if (await writeKeptTree(dir, session, keeps)) return;
    if (hostKeeps === undefined) {
      throw new Error('This folder is not a repository, and the host has no session store to keep the contents in.');
    }
    hostKeeps.write(session, Object.fromEntries(keeps));
  };

  /**
   * The path a keep is stored under: from the folder, with git's own
   * separators. Not `slashed`, which makes a URI's path and so puts a leading
   * slash on a Windows path, relative or not.
   */
  const keepPathOf = (dir: string, path: string): string => relative(dir, resolve(path)).split(sep).join('/');

  /**
   * The text a confirmation is previewing, by the URI it is served under.
   *
   * Held between the question and the answer. A tool nobody has approved has
   * written nothing, so the file as it *would* be is on no disk, and the
   * client drawing the diff reads it from here.
   */
  const proposed = new Map<string, string>();
  /** The URI one call's preview was minted under, by the session and the call. */
  const proposedBy = new Map<string, string>();
  /**
   * A session and a call as one key.
   *
   * `settle` is given the two and not the path, so the URI cannot be built
   * again from them: it is remembered under this instead.
   */
  const proposedKey = (session: string, toolCallId: string): string => `${session}\u0000${toolCallId}`;

  /**
   * Which files somebody has ticked off, per changeset.
   *
   * A reader's bookkeeping rather than anything about the files: keyed by the
   * scope being read, because reviewing a turn is not reviewing the session
   * that contains it.
   */
  const reviewed = new Map<string, Set<string>>();

  /** The edits under way on each file, by its row id: which turn of which session is making each. */
  const editing = new Map<string, Set<string>>();
  const editKey = (session: string, turnId: string): string => `${session}\u0000${turnId}`;
  /** One turn's edit of one file is over. */
  const editOver = (id: string, key: string): boolean => {
    const by = editing.get(id);
    if (by === undefined || !by.delete(key)) return false;
    if (by.size === 0) editing.delete(id);
    return true;
  };
  /** Rows as they are served, with `Editing` on each file an agent is editing now. */
  const withEditing = (state: ChangesetState | undefined): ChangesetState | undefined =>
    (state === undefined || editing.size === 0 ? state : {
      ...state,
      files: state.files.map((file) => (editing.has(file.id) ? { ...file, status: (file.status ?? 0) | EDITING } : file)),
    });
  const reviewKey = (session: string, scope: string): string => `${session}\u0000${scope}`;

  /**
   * A captured side, as `ahp-edit://turn/<session>/<turn>/<phase>/<path>`.
   *
   * The session is one base64url segment, which holds nothing a client
   * lowercases, decodes or splits; the turn, the phase and each segment of the
   * absolute path are percent-encoded.
   */
  const capturedUri = (session: string, turn: string, path: string, phase: string): string =>
    `${CAPTURED}//turn/${Buffer.from(session, 'utf8').toString('base64url')}`
    + `/${encodeURIComponent(turn)}/${encodeURIComponent(phase)}${escaped(slashed(path))}`;

  /**
   * A proposed side, as `ahp-edit://pending/<session>/<call>/<path>`.
   *
   * A captured side's shape under an authority of its own, and for the same
   * reason: the text is one this source is holding, and no `file:` URI
   * resolves to it. The session is one base64url segment, which holds nothing
   * a client lowercases, decodes or splits; the call id and each segment of
   * the absolute path are percent-encoded.
   */
  const pendingUri = (session: string, toolCallId: string, path: string): string =>
    `${CAPTURED}//pending/${Buffer.from(session, 'utf8').toString('base64url')}`
    + `/${encodeURIComponent(toolCallId)}${escaped(slashed(path))}`;

  /**
   * The text of each side of an edit a call made, by the URI it is served under.
   *
   * Held as long as the captured sides are: the call said what the file held on
   * either side of it, and its content names both.
   */
  const made = new Map<string, string>();

  /**
   * One side of an edit a call made, as `ahp-edit://call/<session>/<call>/<phase>/<path>`.
   *
   * A proposed side's shape, under an authority of its own and with the phase
   * after the call, because a call that made an edit has two sides to name.
   */
  const madeUri = (session: string, toolCallId: string, path: string, phase: 'before' | 'after'): string =>
    `${CAPTURED}//call/${Buffer.from(session, 'utf8').toString('base64url')}`
    + `/${encodeURIComponent(toolCallId)}/${phase}${escaped(slashed(path))}`;

  /**
   * The `kept` key an `ahp-edit:` URI names, or nothing when no side is held under it.
   *
   * Under the `turn` authority the session is the first segment, in base64url.
   * Under any other authority the authority is the session, percent-encoded.
   * The turn is everything up to the phase: a scope such as `compare/<a>/<b>`
   * is one encoded segment as minted, and several once a client has decoded
   * its `%2F`, so each place a phase could start is tried.
   */
  const sideOf = (uri: string): string | undefined => {
    const parts = partsOf(uri);
    if (parts === undefined) return undefined;
    let session: string;
    let rest: string[];
    if (parts.authority === 'turn') {
      session = Buffer.from(parts.segments[1] ?? '', 'base64url').toString('utf8');
      rest = parts.segments.slice(2);
    }
    else {
      try { session = decodeURIComponent(parts.authority); }
      catch { return undefined; }
      rest = parts.segments.slice(1);
    }
    for (let at = 1; at < rest.length; at++) {
      const phase = rest[at] as string;
      if (phase !== 'before' && phase !== 'after') continue;
      const key = sideKey(session, rest.slice(0, at).join('/'), phase, unslashed(`/${rest.slice(at + 1).join('/')}`));
      if (kept.has(key)) return key;
    }
    return undefined;
  };

  /**
   * Fold a run of turns into one edit per file.
   *
   * The first `before` and the last `after`, which is what a range of turns
   * changed taken together: a file edited three times was found in one state
   * and left in another, and the two states in between are the middle of a
   * diff nobody asked for.
   */
  const fold = (turns: Iterable<Map<string, Captured>>): Map<string, Captured> => {
    const flat = new Map<string, Captured>();
    for (const files of turns) {
      for (const [path, sides] of files) {
        const already = flat.get(path);
        // The first `before` and the last `after`: a session's changeset is
        // the whole conversation as one edit, not the last turn of it.
        flat.set(path, {
          ...(already?.before !== undefined ? { before: already.before } : sides.before !== undefined ? { before: sides.before } : {}),
          ...(sides.after !== undefined ? { after: sides.after } : already?.after !== undefined ? { after: already.after } : {}),
        });
      }
    }
    return flat;
  };

  /** Every file a session has touched, in the order it touched them. */
  const across = (session: string): Map<string, Captured> =>
    fold([...(seen.get(session) ?? new Map()).values()]);

  /** The key one file is held under in a turn's captured map, which is its path as the tool named it. */
  const capturedKey = (files: Map<string, Captured>, at: string): string | undefined => {
    if (files.has(at)) return at;
    const wanted = folded(at);
    for (const key of files.keys()) if (folded(key) === wanted) return key;
    return undefined;
  };

  /**
   * The chat a chat-scoped Session Changes scope names, when it is one.
   *
   * A chat's entry is the protocol's `session` scope, so the host asks the
   * source for the chat's id after this prefix instead. The edits under that
   * id are the ones tracked in that chat alone.
   */
  const chatOfScope = (scope: string): string | undefined => {
    if (!scope.startsWith(CHAT_SESSION_SCOPE)) return undefined;
    const chat = scope.slice(CHAT_SESSION_SCOPE.length);
    return chat === '' ? undefined : chat;
  };

  /**
   * The turns from one to another, inclusive.
   *
   * Insertion order is turn order - a turn is first seen when its first tool
   * runs - so a range is a slice. Either end being unknown is a question about
   * something that did not happen, and answers nothing rather than everything.
   */
  const between = (session: string, from: string, to: string): Map<string, Captured> | undefined => {
    const turns = seen.get(session);
    if (!turns) return undefined;
    const order = [...turns.keys()];
    const start = order.indexOf(from);
    const end = order.indexOf(to);
    if (start < 0 || end < 0) return undefined;
    const [lo, hi] = start <= end ? [start, end] : [end, start];
    return fold(order.slice(lo, hi + 1).map((id) => turns.get(id) as Map<string, Captured>));
  };

  /**
   * The same rows, with the ticks a client has made on them.
   *
   * A tick is a reader's note about a diff they are working through, so it is
   * per session and per scope: a file ticked in one turn is not ticked in the
   * session's whole, and the branch a worktree is on is a third list again.
   */
  const withTicks = (session: string, scope: string, files: ChangesetFile[]): ChangesetFile[] => {
    const ticked = reviewed.get(reviewKey(session, scope));
    if (ticked === undefined || ticked.size === 0) return files;
    return files.map((file) => (ticked.has(file.id) ? { ...file, reviewed: true } : file));
  };

  /**
   * Captured sides as the protocol's rows, with both sides fetchable.
   *
   * Minting a URI and remembering what is behind it are the same act, so they
   * are done in the same place: a row that names content nothing can resolve
   * is a row that opens onto an error.
   */
  const rowsOf = (session: string, turn: string, files: Map<string, Captured>): ChangesetFile[] =>
    withTicks(session, turn, [...files].map(([path, sides]) => {
      /*
       * One builder, because this URI is three things at once: the row's `id`,
       * the key a tick is remembered under, and what a client hands back. A
       * path holding a space or a `#` is a different file under each spelling,
       * so the three have to agree.
       */
      const uri = uriOf(path);
      const before = capturedUri(session, turn, path, 'before');
      const after = capturedUri(session, turn, path, 'after');
      if (sides.before !== undefined) kept.set(sideKey(session, turn, 'before', path), sides.before);
      if (sides.after !== undefined) kept.set(sideKey(session, turn, 'after', path), sides.after);
      return {
        id: uri,
        edit: {
          // An empty `before` is a file the turn created, and the protocol
          // says a creation by leaving the side out rather than by a word.
          ...(sides.before ? { before: { uri, content: { uri: before } } } : {}),
          ...(sides.after !== undefined ? { after: { uri, content: { uri: after } } } : {}),
          diff: countsOf(sides),
        },
        nonce: nonceOf(sides.before ?? '', sides.after ?? ''),
      };
    }));

  /**
   * Every file that differs between two commits, with both sides of it.
   *
   * The paths are the repository root's, as `look` reads them, so a change
   * elsewhere in the repository is dropped the same way. A rename is read
   * under the name it came from on the `before` side, which is what makes
   * reverting that row put the file back rather than remove it.
   *
   * The map is keyed by the file's own path, which is what a row's URI and
   * what a revert are named by.
   */
  const sidesBetween = async (dir: string, from: string, to: string): Promise<Map<string, Captured> | undefined> => {
    const said = await git(dir, ['diff', '--numstat', '-z', from, to]);
    // A directory that is not a repository, or a ref git will not resolve.
    if (said === undefined) return undefined;
    const counts = numstatOf(said);
    const prefix = (await git(dir, ['rev-parse', '--show-prefix']))?.trim() ?? '';
    const files = new Map<string, Captured>();
    for (const [atRoot, count] of counts) {
      if (!atRoot.startsWith(prefix)) continue;
      const path = `${dir}/${atRoot.slice(prefix.length)}`;
      /*
       * A side git cannot read is a side the file did not have: `git show`
       * fails for a path one of the two commits does not hold, and that is
       * exactly what a creation and a deletion are made of.
       */
      const before = await git(dir, ['show', `${from}:${count.movedFrom ?? atRoot}`]);
      const after = await git(dir, ['show', `${to}:${atRoot}`]);
      files.set(path, {
        ...(before !== undefined ? { before } : {}),
        ...(after !== undefined ? { after } : {}),
        counts: { added: count.added, removed: count.removed },
        ...(count.movedFrom !== undefined ? { movedFrom: count.movedFrom } : {}),
      });
    }
    return files;
  };

  /**
   * The sessions whose own two commits are known, held until they move.
   *
   * Reading the difference costs a `git diff` and a `git show` per side, and
   * three callers want the same one at nearly the same moment: the scope's
   * rows, the summary a row carries, and whether the scope can be reverted.
   * The two commits it was computed from are held with it, so a later call
   * over the same pair is answered without reading any of it again.
   */
  const fromCheckpoints = new Map<string, { key: string; files: Map<string, Captured> }>();

  /**
   * What a session did, as the difference between two of its checkpoints.
   *
   * Its baseline and the last turn it finished, which are the two ends of a
   * conversation. Nothing where either is missing, and nothing where they are
   * the same commit: the baseline is what `latestOf` answers until a turn has
   * ended, and a turn that is running *now* is in no checkpoint yet - so the
   * edit tracker answers until one is, which is the fallback the reference
   * host takes for a turn with no checkpoint pair.
   */
  const inCheckpoints = async (dir: string, session: string): Promise<Map<string, Captured> | undefined> => {
    const from = await baselineOf(dir, session);
    const to = from === undefined ? undefined : await latestOf(dir, session);
    if (from === undefined || to === undefined || from === to) {
      fromCheckpoints.delete(session);
      return undefined;
    }
    /*
     * A submodule's checkpoints are refs in its own repository, so its two
     * ends are read where they were written. A pair that has not moved is a
     * part of the answer that need not be read again.
     */
    const inner: { path: string; root: string; from: string; to: string }[] = [];
    for (const sub of await submodulesOf(dir)) {
      const subFrom = await baselineOf(sub.root, session);
      const subTo = subFrom === undefined ? undefined : await latestOf(sub.root, session);
      if (subFrom !== undefined && subTo !== undefined && subFrom !== subTo) {
        inner.push({ path: sub.path, root: sub.root, from: subFrom, to: subTo });
      }
    }
    const key = JSON.stringify([from, to, ...inner.map((one) => [one.root, one.from, one.to])]);
    const known = fromCheckpoints.get(session);
    if (known !== undefined && known.key === key) return known.files;
    const files = await sidesBetween(dir, from, to);
    if (files === undefined) {
      fromCheckpoints.delete(session);
      return undefined;
    }
    if (inner.length > 0) {
      const prefix = (await git(dir, ['rev-parse', '--show-prefix']))?.trim() ?? '';
      for (const one of inner) {
        const inside = await sidesBetween(one.root, one.from, one.to);
        if (inside === undefined) continue;
        // The outer tree names the submodule as one entry; the files of its
        // own repository are what changed inside it.
        if (one.path.startsWith(prefix)) files.delete(`${dir}/${one.path.slice(prefix.length)}`);
        for (const [path, sides] of inside) files.set(path, sides);
      }
    }
    fromCheckpoints.set(session, { key, files });
    return files;
  };

  /**
   * A session's changes: its checkpoints where they answer, the tracker where
   * they do not.
   *
   * A path a discard undid is the tracker's to answer, because the checkpoint
   * still holds the turn the discard took back. What the tracker has left of
   * the path is the session's change to it, and nothing there means the
   * session left the file as it found it.
   */
  const sessionFiles = async (dir: string, session: string): Promise<Map<string, Captured>> => {
    const inCheckpoints_ = await inCheckpoints(dir, session);
    if (inCheckpoints_ === undefined) return across(session);
    const marked = discardedPaths.get(session);
    if (marked === undefined || marked.size === 0) return inCheckpoints_;
    const left = new Map([...across(session)].map(([path, sides]) => [fileKey(path), sides] as const));
    // A copy, because the checkpoint answer is cached and read again.
    const files = new Map(inCheckpoints_);
    for (const path of inCheckpoints_.keys()) {
      const key = fileKey(path);
      if (!marked.has(key)) continue;
      const rest = left.get(key);
      if (rest === undefined) files.delete(path);
      else files.set(path, rest);
    }
    return files;
  };

  /** Those files as a row's counts. */
  const summaryOf = (files: Map<string, Captured>): ChangesSummary => {
    let additions = 0;
    let deletions = 0;
    for (const sides of files.values()) {
      const counts = countsOf(sides);
      additions += counts.added;
      deletions += counts.removed;
    }
    return { files: files.size, additions, deletions };
  };

  /**
   * The files one captured scope holds, by absolute path.
   *
   * The same branch `state` takes, wanted twice: an operation on a captured
   * scope needs the side the turn *found* the file in, and there is nowhere
   * else that survives - git only ever knows what the tree looks like now.
   */
  const capturedFor = (session: string, scope: string): Map<string, Captured> | undefined => {
    // A chat's own Session Changes holds the edits tracked in that chat.
    const chat = chatOfScope(scope);
    if (chat !== undefined) return across(chat);
    // The checkpoints where they have been read, since a file a terminal
    // command wrote is in one of them and in nothing the tracker was told.
    if (scope === 'session') return fromCheckpoints.get(session)?.files ?? across(session);
    if (scope.startsWith('compare/')) {
      const [from, to] = scope.slice('compare/'.length).split('/');
      if (!from || !to) return undefined;
      return between(session, from, to);
    }
    if (scope.startsWith('turn/')) return seen.get(session)?.get(scope.slice('turn/'.length));
    return undefined;
  };

  /** The last answer per directory, so a catalogue of rows is not a hundred `git` runs. */
  const held = new Map<string, { files: ChangesetFile[]; summary: ChangesSummary }>();

  /**
   * What changed, as one pass over `git status` and one over `git diff`.
   *
   * `--porcelain=v1 -z` because a filename may contain anything a shell would
   * otherwise eat, newlines included; the NUL form is the only one that
   * survives a path somebody made on purpose.
   */
  const look = async (dir: string): Promise<{ files: ChangesetFile[]; summary: ChangesSummary } | undefined> => {
    /*
     * `--ignore-submodules=none` after the hardened `--ignore-submodules`:
     * git keeps the last one, and the bare flag the hardening adds means
     * `all`, which hides a changed submodule from `status` altogether. The
     * rows taken from it are replaced below by the files inside it.
     */
    const status = await git(dir, ['status', '--porcelain=v1', '-z', '--untracked-files=all', '--ignore-submodules=none']);
    if (status === undefined) return undefined;
    /*
     * Where the directory sits in its repository, as `sub/` or empty at the
     * root. Porcelain and numstat paths are the repository root's, so a path
     * is under the directory when it starts with this, and names the file
     * at the rest of it inside the directory.
     */
    const prefix = (await git(dir, ['rev-parse', '--show-prefix']))?.trim() ?? '';

    /** Line counts per path, for the files git can already diff. */
    const counts = numstatOf(await git(dir, ['diff', '--numstat', '-z', 'HEAD']) ?? '');

    const head = (await git(dir, ['rev-parse', '--verify', '--quiet', 'HEAD']))?.trim() ?? '';
    /** The submodules this repository registers and has checked out, by the path status names them by. */
    const submodules = new Map((await submodulesOf(dir)).map((one) => [one.path, one]));
    /** The rows a submodule's own files replace, kept in case it cannot be read. */
    const expanded: { root: string; base: string; row: ChangesetFile; count: { added: number; removed: number } }[] = [];

    const files: ChangesetFile[] = [];
    const summary: ChangesSummary = { files: 0, additions: 0, deletions: 0 };
    const records = status.split('\0').filter((record) => record !== '');
    for (let at = 0; at < records.length; at++) {
      // `XY <path>`: two status letters, a space, then the path. `X` is the
      // index and `Y` the working tree, which is the whole of what staging is.
      const record = records[at] as string;
      const code = record.slice(0, 2);
      const fromRoot = record.slice(3);
      if (fromRoot === '') continue;
      // A rename or a copy, in the index column or the working-tree one, writes
      // a second NUL record after its own, holding the path the file came from,
      // and it is consumed here or it is read as a row of its own with a status
      // made of that path's first two letters.
      const source = /[RC]/.test(code) ? records[++at] : undefined;
      // A change elsewhere in the repository is not this directory's.
      if (!fromRoot.startsWith(prefix)) continue;
      const path = fromRoot.slice(prefix.length);
      // The path a renamed file came from, inside this directory. A copy's
      // source is still there, so a copy keeps its own path on both sides.
      const moved = code.includes('R') && source !== undefined && source.startsWith(prefix)
        ? source.slice(prefix.length)
        : undefined;
      // A rename from outside this directory is, from inside it, a new file.
      const outside = code.includes('R') && moved === undefined;
      const gone = code.includes('D');
      const fresh = code.includes('A') || code.includes('?') || outside;
      // `?` is git's untracked mark, and an untracked file is in neither the
      // index nor HEAD: it is a working-tree change and never a staged one.
      const staged = (code[0] ?? ' ') !== ' ' && (code[0] ?? ' ') !== '?';
      const unstaged = (code[1] ?? ' ') !== ' ';
      const uri = uriOf(`${dir}/${path}`);
      // An untracked file is in no diff against HEAD, so git reports nothing
      // for it. Every line of it is an addition, which is what it is.
      const count = (outside ? undefined : counts.get(fromRoot)) ?? (fresh
        ? { added: await lines(`${dir}/${path}`), removed: 0 }
        : { added: 0, removed: 0 });

      const file: ChangesetFile = {
        id: uri,
        edit: {
          // Absent `before` is a creation and absent `after` a deletion. The
          // protocol says both by leaving a side out rather than by a word.
          // A rename's `before` is the path it came from, as HEAD has it.
          ...(fresh ? {} : {
            before: moved === undefined
              ? { uri, content: { uri: beforeUri(dir, path) } }
              : { uri: uriOf(`${dir}/${moved}`), content: { uri: beforeUri(dir, moved) } },
          }),
          ...(gone ? {} : {
            after: { uri, content: { uri } },
          }),
          diff: { added: count.added, removed: count.removed },
        },
        // A file can be both (`MM`): staged, then changed again. Saying only one
        // of the two would hide half of what a commit form has to decide.
        _meta: { 'ahpd.staged': staged, 'ahpd.unstaged': unstaged },
      };
      /*
       * A changed submodule is one row, and its own repository holds the files
       * that changed inside it. Its baseline is the commit the outer
       * repository records for it; a submodule new since HEAD has none and
       * keeps the one row that says it is new. The rows the submodule answers
       * name absolute paths under its root, which are under this directory.
       *
       * Their nonces are read from the submodule's own commits too, so the
       * changeset's signature moves when a file inside it does - the reach
       * VS Code's branch fingerprint has into the same submodules.
       * https://github.com/microsoft/vscode/blob/db2dbefa9dbf/src/vs/platform/agentHost/node/agentHostGitService.ts#L891-L913
       * https://github.com/microsoft/vscode/blob/db2dbefa9dbf/src/vs/platform/agentHost/node/agentHostGitService.ts#L1009-L1016
       */
      const submodule = submodules.get(fromRoot);
      const subBase = submodule === undefined || head === ''
        ? undefined
        : (await git(dir, ['rev-parse', '--verify', '--quiet', `${head}:${fromRoot}`]))?.trim();
      if (submodule !== undefined && subBase !== undefined && subBase !== '') {
        expanded.push({ root: submodule.root, base: subBase, row: file, count });
        continue;
      }
      files.push(file);
      summary.files = (summary.files ?? 0) + 1;
      summary.additions = (summary.additions ?? 0) + count.added;
      summary.deletions = (summary.deletions ?? 0) + count.removed;
    }

    /** The rows the outer repository answered, with the submodules' own put in their place. */
    const nonced = await withNonces(files, head);
    for (const one of expanded) {
      const inside = await branchLook(one.root, one.base);
      if (inside === undefined) {
        // The submodule is not readable, so the outer repository's one row is
        // all there is to say about it.
        nonced.push(...await withNonces([one.row], head));
        summary.files = (summary.files ?? 0) + 1;
        summary.additions = (summary.additions ?? 0) + one.count.added;
        summary.deletions = (summary.deletions ?? 0) + one.count.removed;
        continue;
      }
      nonced.push(...inside.files);
      summary.files = (summary.files ?? 0) + (inside.summary.files ?? 0);
      summary.additions = (summary.additions ?? 0) + (inside.summary.additions ?? 0);
      summary.deletions = (summary.deletions ?? 0) + (inside.summary.deletions ?? 0);
      // A submodule's `before` sides are read from its own commits, so `read`
      // has to know the directory they are read in.
      held.set(one.root, inside);
    }
    return { files: nonced, summary };
  };

  /**
   * The commit a branch's changes are read from: where it left its base.
   *
   * The fork point, which is what makes the difference the branch's own work:
   * everything the base has done since is on both sides of it. The base is
   * taken exactly as it was recorded - a local base is the local branch and a
   * remote base the remote one - and `HEAD` is the fallback for a base this
   * repository has never had, or one with no history in common, which leaves
   * the working tree as the only side there is. The empty tree is the last of
   * them, for a repository with no commit at all, where every file is new.
   *
   * Always a commit-ish, so a branch scope that was offered is always one that
   * can be answered.
   */
  const mergeBaseOf = async (dir: string, base: string): Promise<string> => {
    for (const against of [base, 'HEAD']) {
      const found = (await git(dir, ['merge-base', 'HEAD', against]))?.trim();
      if (found !== undefined && found !== '') return found;
    }
    return EMPTY_TREE;
  };

  /**
   * A branch's changes: everything since the fork point, as the tree stands.
   *
   * Which is not what `look` answers. `git status` never mentions a file that
   * was committed on the branch - it is not a change of the working tree - so a
   * session that put its work into commits would show nothing at all. The
   * difference from the fork point is asked of git directly, with the working
   * tree as its second side, so committed and uncommitted work land in one
   * list, which is what the branch of a worktree is.
   *
   * Untracked files are the exception, and the reason `git status` is read at
   * all: no diff names a file git has never been told about. Every line of one
   * is an addition, counted from the file rather than from git.
   *
   * Nothing here is held: the second side is the working tree, which changes
   * without anything of this source's asking.
   */
  const branchLook = async (dir: string, against: string): Promise<{ files: ChangesetFile[]; summary: ChangesSummary } | undefined> => {
    // As in `look`: the last `--ignore-submodules` wins, and a changed
    // submodule has to be in the list before its own files can replace it.
    const status = await git(dir, ['status', '--porcelain=v1', '-z', '--untracked-files=all', '--ignore-submodules=none']);
    if (status === undefined) return undefined;
    const prefix = (await git(dir, ['rev-parse', '--show-prefix']))?.trim() ?? '';
    const counts = numstatOf(await git(dir, ['diff', '--numstat', '-z', '--diff-filter=ADMR', against, '--ignore-submodules=none']) ?? '');
    const statuses = statusesOf(await git(dir, ['diff', '--name-status', '-z', '--diff-filter=ADMR', against, '--ignore-submodules=none']) ?? '');
    const submodules = new Map((await submodulesOf(dir)).map((one) => [one.path, one]));
    /** The submodule rows whose files are read below, by where the row sits. */
    const expanded: { at: number; path: string; count: { added: number; removed: number } }[] = [];

    const files: ChangesetFile[] = [];
    const summary: ChangesSummary = { files: 0, additions: 0, deletions: 0 };
    /**
     * One row, and its lines added to the whole.
     *
     * Every row is the same three things - the name the `before` side is read
     * under, whether there is a side on disk, and the lines between them - so
     * the paths a row is named by are worked out once.
     */
    const row = (path: string, before: string | undefined, after: boolean, count: { added: number; removed: number }): void => {
      const uri = uriOf(`${dir}/${path}`);
      files.push({
        id: uri,
        edit: {
          /*
           * The side git holds, read lazily: it is behind an `ahp-git:` URI
           * naming the commit, so a diff of four hundred files costs one
           * `git diff` rather than four hundred reads of blobs nobody opens.
           */
          ...(before === undefined ? {} : {
            before: { uri: uriOf(`${dir}/${before}`), content: { uri: beforeUri(dir, before, against) } },
          }),
          ...(after ? { after: { uri, content: { uri } } } : {}),
          diff: { added: count.added, removed: count.removed },
        },
      });
      summary.files = (summary.files ?? 0) + 1;
      summary.additions = (summary.additions ?? 0) + count.added;
      summary.deletions = (summary.deletions ?? 0) + count.removed;
    };

    for (const one of statuses) {
      if (!one.path.startsWith(prefix)) continue;
      /*
       * A path `--numstat` does not list is a stat-only change: the refresh is
       * off, so `--name-status` names a file whose timestamp moved and whose
       * content did not, and `--numstat` has no lines to give it. It makes no
       * row. A rename is listed under its new path, and a binary file as
       * `-`/`-`, so both are still here.
       */
      const count = counts.get(one.path);
      if (count === undefined) continue;
      const path = one.path.slice(prefix.length);
      /*
       * The name the `before` side is read under. A rename keeps the name it
       * came from - so reading that side shows a move rather than a file that
       * is all new - and an addition has no name at all. A rename whose source
       * is outside this directory is an addition here, since nothing inside it
       * is where the file was.
       */
      const movedFrom = one.movedFrom !== undefined && one.movedFrom.startsWith(prefix)
        ? one.movedFrom.slice(prefix.length)
        : undefined;
      const before = movedFrom ?? (one.status.startsWith('A') || one.status.startsWith('R') ? undefined : path);
      // A submodule's own files replace the one row that stands for it, so
      // where that row lands is remembered before it is written.
      if (submodules.has(one.path)) expanded.push({ at: files.length, path: one.path, count });
      // And `D` is the one with no side on disk: the base's copy of it is the
      // whole of the difference.
      row(path, before, !one.status.startsWith('D'), count);
    }
    /*
     * And the files git was never told about, which no diff names. Only `??`:
     * a tracked path that moved is in the diff above, and counting it here as
     * well would say it twice.
     */
    for (const record of status.split('\0')) {
      if (!record.startsWith('?? ') || !record.slice(3).startsWith(prefix)) continue;
      const path = record.slice(3 + prefix.length);
      // A file's last newline ends its last line rather than starting one, and
      // `lines` counts it that way.
      row(path, undefined, true, { added: await lines(`${dir}/${path}`), removed: 0 });
    }
    /*
     * A changed submodule is read from the commit this repository records for
     * it, which is the baseline its one row stands for; a submodule new since
     * the base has none and keeps that row. Its own rows are absolute paths
     * under its root, so they are under this directory already.
     * https://github.com/microsoft/vscode/blob/db2dbefa9dbf/src/vs/platform/agentHost/node/agentHostGitService.ts#L891-L913
     */
    const replaced = new Set<number>();
    const inner: ChangesetFile[] = [];
    for (const one of expanded) {
      const base = (await git(dir, ['rev-parse', '--verify', '--quiet', `${against}:${one.path}`]))?.trim();
      if (base === undefined || base === '') continue;
      const root = submodules.get(one.path)?.root;
      if (root === undefined) continue;
      const inside = await branchLook(root, base);
      if (inside === undefined) continue;
      replaced.add(one.at);
      summary.files = (summary.files ?? 0) - 1 + (inside.summary.files ?? 0);
      summary.additions = (summary.additions ?? 0) - one.count.added + (inside.summary.additions ?? 0);
      summary.deletions = (summary.deletions ?? 0) - one.count.removed + (inside.summary.deletions ?? 0);
      inner.push(...inside.files);
      // The submodule's `before` sides are read from its commits, so `read`
      // has to know the directory they are read in.
      held.set(root, inside);
    }
    const kept = files.filter((_, at) => !replaced.has(at));
    return { files: [...await withNonces(kept, against), ...inner], summary };
  };

  /**
   * The branches a pull request would go between, as the tree stands.
   *
   * The base is the host's when it cut a worktree, and otherwise the remote's
   * default branch, which is what `origin/HEAD` points at; a repository with
   * neither is asked for `main` and then `master`, which is where most of
   * them are. The upstream is read so a branch pushed under another name is
   * requested under that name.
   */
  const branches = async (dir: string, base: string | undefined): Promise<{ branch: string; base: string; upstream?: string }> => {
    const branch = (await git(dir, ['rev-parse', '--abbrev-ref', 'HEAD']))?.trim();
    if (branch === undefined || branch === '' || branch === 'HEAD') throw new Error('The working tree is not on a branch.');
    let found = base;
    if (found === undefined) {
      const head = (await git(dir, ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD']))?.trim();
      if (head !== undefined && head !== '') found = head.replace(/^origin\//, '');
    }
    if (found === undefined) {
      for (const candidate of ['main', 'master']) {
        if (await git(dir, ['rev-parse', '--verify', '--quiet', `refs/heads/${candidate}`]) !== undefined) { found = candidate; break; }
      }
    }
    if (found === undefined) throw new Error('Could not tell which branch a pull request would go to.');
    const upstream = (await git(dir, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{upstream}']))?.trim();
    return { branch, base: found, ...(upstream !== undefined && upstream !== '' ? { upstream } : {}) };
  };

  /** What the reference client checks a prepared form against before submitting it. */
  const contextOf = (dir: string, repo: { owner: string; repo: string }, at: { branch: string; base: string; upstream?: string }) => ({
    workingDirectory: uriOf(dir),
    repository: `${repo.owner}/${repo.repo}`,
    branchName: at.branch,
    baseBranchName: at.base,
    ...(at.upstream !== undefined ? { upstreamBranchName: at.upstream } : {}),
  });

  /**
   * Whether this place is writing a commit or a pull request's words.
   *
   * The two differ in more than their prompt: a commit with nothing said is
   * refused in forced mode, and a pull request is a form somebody is about to
   * fill in.
   */
  type WordsKind = 'commit' | 'pull-request';

  /** What a place that writes words has in hand when it asks. */
  interface WordsGiven {
    /** The directory the work is in, for the commits and the diff. */
    dir: string;
    /*
     * Every one but `dir` is optional *and* may be passed as an explicit
     * `undefined`, because the host hands over whatever it has: a session with
     * no title, an operation with no conversation. Writing the `undefined` into
     * the type is what `exactOptionalPropertyTypes` asks for, and the
     * alternative is a call site that builds each argument up with a spread.
     */
    /** What the person typed, when they typed anything. */
    text?: string | undefined;
    /** The session's own title, which the host reads as the subject. */
    subject?: string | undefined;
    /** The branch the words are about. */
    branch?: string | undefined;
    /** The branch the work goes to, for a pull request. */
    base?: string | undefined;
    /** What has been said in the session. */
    conversation?: string | undefined;
    /** The line a commit keeps when there is no subject at all. */
    fallback?: string | undefined;
  }

  /** What one place's words came to, and whether they were the ones asked for. */
  interface Words {
    title: string;
    description: string;
    /** Why the session title was used instead of what the setting named. */
    fellBack?: string;
  }

  /**
   * The paths and the diff a prompt carries.
   *
   * Uncommitted work includes files git has never seen, which `git diff` says
   * nothing about, so a commit's list is widened by the untracked ones - a
   * model writing a message for a new file is the case that would otherwise
   * be handed an empty list.
   */
  const changedBy = async (dir: string, args: string[], untracked: boolean): Promise<{ files: string[]; diff: string }> => {
    /*
     * The paths come from `--numstat` rather than `--name-only`: with the
     * refresh off, `--name-only` names a file whose timestamp moved and whose
     * content did not, and `--numstat` does not. A rename is listed under its
     * new path and a binary file as `-`/`-`, so both are still here.
     */
    const listed = [...numstatOf(await git(dir, ['diff', '--numstat', '-z', ...args]) ?? '').keys()];
    const others = untracked ? (await git(dir, ['ls-files', '--others', '--exclude-standard']))?.trim() ?? '' : '';
    const diff = await git(dir, ['diff', ...args]) ?? '';
    return {
      files: others === '' ? listed : [...listed, ...others.split('\n')],
      diff: cutDiff(diff),
    };
  };

  /**
   * A title and a body, without a model to write them.
   *
   * The session's own title is the sentence somebody already wrote about this
   * work, and the commits on the branch are what was done; between them a
   * reviewer knows what the request is. A branch with nothing committed yet
   * has only the first. A commit keeps the subject line alone, because the
   * body of a commit is not what a row can hold.
   */
  const wordsFromSession = async (kind: WordsKind, given: WordsGiven): Promise<Words> => {
    const line = (given.subject ?? '').split('\n')[0]?.trim();
    if (kind === 'commit') {
      return {
        title: line !== undefined && line !== '' ? line : (given.fallback ?? 'Changes from an agent session'),
        description: '',
      };
    }
    const log = (await git(given.dir, ['log', '--format=%s', `${given.base}..${given.branch}`]))?.trim() ?? '';
    const commits = log === '' ? [] : log.split('\n');
    const title = line !== undefined && line !== '' && line !== 'New session' ? line : (commits[0] ?? given.branch ?? '');
    const description = commits.length > 0
      ? commits.map((one) => `- ${one}`).join('\n')
      : `Changes from an agent session on \`${given.branch}\`.`;
    return { title, description };
  };

  /**
   * The words for one place, from wherever the host says they come from.
   *
   * The one function all three places that write words go through - the commit
   * operation, the commit `create-pr` makes of a dirty tree before it opens
   * the request, and the pull request's own title and description - so a
   * setting cannot be honoured in one of them and forgotten in another.
   *
   * The person's own text wins in every mode: the setting says what happens
   * when they gave none, not whether what they typed is used. In the two modes
   * that ask, the source builds the prompt here and the host answers it; an
   * answer that never came, or came back empty, is the session title with a
   * sentence saying so, which is the reference host's own fallback.
   */
  const wordsFor = async (kind: WordsKind, setting: ChangeWords | undefined, given: WordsGiven): Promise<Words> => {
    const typed = (given.text ?? '').trim();
    if (typed !== '') return { title: typed, description: '' };
    const mode = setting?.setting.mode ?? 'session-title';
    if (mode === 'forced') {
      /*
       * A commit with nothing typed is the refusal this mode is for.
       *
       * A pull request is the other way round: the form it is prepared from is
       * how the person gives the text, so an empty form is the question rather
       * than an answer, and `create-pr` refuses a title that is still empty
       * when the request is actually opened.
       */
      if (kind === 'commit') throw new Error('A commit message is required.');
      return { title: '', description: '' };
    }
    if (mode === 'model' || mode === 'agent') {
      const said = mode === 'model' ? 'the model did not answer' : 'the agent did not answer';
      const ask = setting?.ask;
      if (ask !== undefined) {
        let answer: string | undefined;
        try { answer = await ask(await askOf(kind, given)); }
        catch { answer = undefined; }
        const words = answer === undefined ? undefined : splitWords(answer);
        if (words !== undefined) return words;
        return { ...await wordsFromSession(kind, given), fellBack: `${said}, so the session title was used` };
      }
      const why = setting?.why ?? (mode === 'model' ? 'no model is named' : 'no chat can be asked');
      return { ...await wordsFromSession(kind, given), fellBack: `${why}, so the session title was used` };
    }
    return wordsFromSession(kind, given);
  };

  /**
   * One commit message out of a title and a body.
   *
   * A body is carried when there is one, which is what a model that answered a
   * subject and a paragraph asked for. The session title has no body, so a
   * commit under it is the subject line it always was.
   */
  const asMessage = (words: Words): string =>
    words.description === '' ? words.title : `${words.title}\n\n${words.description}`;

  /** The prompt one place sends, over what changed and what was said. */
  const askOf = async (kind: WordsKind, given: WordsGiven): Promise<string> => {
    const at = kind === 'commit'
      ? await changedBy(given.dir, ['HEAD'], true)
      : await changedBy(given.dir, [`${given.base}...${given.branch}`], false);
    const what = {
      ...(given.branch !== undefined ? { branch: given.branch } : {}),
      ...(given.base !== undefined ? { base: given.base } : {}),
      files: at.files,
      diff: at.diff,
      ...(given.conversation !== undefined ? { conversation: given.conversation } : {}),
    };
    return kind === 'commit' ? commitPrompt(what) : pullRequestPrompt(what);
  };

  /**
   * `prepare-pull-request` and `create-pr`, as the reference host runs them.
   *
   * Prepare answers the form's contents and touches nothing. Create commits
   * what is uncommitted - on a branch of its own first, when the tree is on
   * the base branch - pushes, and opens the request, or answers the one the
   * branch already has. `expectedContext` is the client checking that the
   * tree still stands where the form was prepared against, and a tree that
   * moved is a refusal in the reference host's words.
   */
  const pullRequest = async (
    dir: string,
    operationId: string,
    subject: string | undefined,
    meta: Record<string, unknown>,
    base: string | undefined,
    github: { ask: PullRequests; token?: string; owner: string; repo: string; agentMergePaused?: boolean },
    changeWords: ChangeWords | undefined,
    conversation: string | undefined,
  ): Promise<ChangesetOperationResult> => {
    const asked = (typeof meta[PR_META] === 'object' && meta[PR_META] !== null ? meta[PR_META] : undefined) as Record<string, unknown> | undefined;
    const repo = { owner: github.owner, repo: github.repo };
    const at = await branches(dir, base);
    const expected = asked?.expectedContext;
    if (expected !== undefined && JSON.stringify(expected) !== JSON.stringify(contextOf(dir, repo, at))) {
      throw new Error('The repository or branches have changed since this pull request was prepared. Reopen Create PR to review the current details.');
    }
    if (operationId === 'prepare-pull-request') {
      if (asked?.validateOnly === true) return {};
      const details = {
        ...await wordsFor('pull-request', changeWords, { dir, subject, branch: at.branch, base: at.base, conversation }),
        branchName: at.branch,
        baseBranchName: at.base,
        repository: `${repo.owner}/${repo.repo}`,
        autoMergeAllowed: false,
        mergeMethods: [],
        // Not while artifact integrations are on, when Agent Merge is paused, as VS Code's host answers it.
        // https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentHostPullRequestOperationHandler.ts#L166
        agentMergeAvailable: github.ask.detail !== undefined && github.agentMergePaused !== true,
        context: contextOf(dir, repo, at),
      };
      return { followUp: { content: { uri: `data:application/json,${encodeURIComponent(JSON.stringify(details))}`, contentType: 'application/json' } } };
    }
    if (asked !== undefined) {
      if (typeof asked.title !== 'string' || asked.title.trim() === '') throw new Error('A pull request title is required.');
      if (asked.agentMerge === true && github.ask.detail === undefined) throw new Error('Agent Merge is not available on this host.');
      // A window that sends it anyway is refused in VS Code's words: Agent Merge is paused under integrations.
      // https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentHostPullRequestOperationHandler.ts#L540-L544
      if (asked.agentMerge === true && github.agentMergePaused === true) throw new Error('Agent Merge is disabled in the host configuration.');
      if (asked.autoMergeMethod !== undefined) throw new Error('The repository does not allow the requested auto-merge method.');
    }
    const dirty = (await git(dir, ['status', '--porcelain']))?.trim() !== '';
    let branch = at.branch;
    if (dirty && branch === at.base) {
      // Not on the base branch: a request from `main` to `main` is nothing, so
      // the work gets a branch of its own, named after what it is.
      const line = (subject ?? '').split('\n')[0]?.trim() ?? '';
      const stem = slug(line !== '' && line !== 'New session' ? line : 'changes') || 'changes';
      let name = `agent/${stem}`;
      for (let n = 2; await git(dir, ['rev-parse', '--verify', '--quiet', `refs/heads/${name}`]) !== undefined; n++) name = `agent/${stem}-${n}`;
      const made = await run(dir, ['checkout', '-b', name]);
      if (!made.ok) throw new Error(`Failed to create a branch before creating a pull request: ${made.err}`);
      branch = name;
    }
    if (dirty) {
      const staged = await run(dir, ['add', '-A']);
      if (!staged.ok) throw new Error(`Failed to commit changes before creating a pull request: ${staged.err}`);
      // The same setting as the Commit button: this is a commit, and one
      // written by a different rule would be the setting honoured everywhere
      // but here.
      const message = asMessage(await wordsFor('commit', changeWords, {
        dir, subject, conversation, fallback: `Changes on ${branch}`,
      }));
      const done = await run(dir, ['commit', '-m', message]);
      if (!done.ok) throw new Error(`Failed to commit changes before creating a pull request: ${done.err || done.out.trim()}`);
    }
    const ahead = (await git(dir, ['rev-list', '--count', `${at.base}..${branch}`]))?.trim();
    if (ahead === '0') throw new Error('There are no branch changes to create a pull request for.');
    /*
     * Pushed where the branch already goes, and under its own name to the
     * remote VS Code chooses when it goes nowhere yet. `-u` only then: an
     * upstream already chosen is not this operation's to change.
     */
    const upstream = at.branch === branch ? at.upstream : undefined;
    const [remote, head] = upstream !== undefined && upstream.includes('/')
      ? [upstream.slice(0, upstream.indexOf('/')), upstream.slice(upstream.indexOf('/') + 1)]
      : [(await pushRemoteOf(dir, branch)).name, branch];
    /*
     * The head names the owner of the remote pushed to where it is not the
     * repository's, as VS Code's head owner follows the push: a fork's branch
     * is `<owner>:<branch>` to GitHub.
     */
    const pushedOwner = githubRemoteOf((await git(dir, ['remote', 'get-url', remote]))?.trim())?.owner;
    const fork = pushedOwner !== undefined && pushedOwner !== repo.owner ? pushedOwner : undefined;
    const prHead = fork !== undefined ? `${fork}:${head}` : head;
    const pushed = await run(dir, ['push', ...(upstream === undefined ? ['-u'] : []), remote, `${branch}:${head}`]);
    if (!pushed.ok) throw new Error(`Failed to push branch '${branch}': ${pushed.err}`);
    /*
     * The words the request goes in with: the form's when somebody filled it
     * in, and the host's setting when nobody did.
     *
     * The setting is not asked when the form already answered. A model asked
     * to name a pull request somebody has already named is a second answer to
     * a question nobody asked, and a turn paid for each time.
     */
    const filled = typeof asked?.title === 'string' ? asked.title.trim() : '';
    const said = filled !== ''
      ? { title: filled, description: typeof asked?.description === 'string' ? asked.description : '' }
      : await wordsFor('pull-request', changeWords, { dir, subject, branch, base: at.base, conversation });
    /*
     * A forced host writes no words and the form carried none either, so there
     * is nothing to open a request with. Said here rather than earlier,
     * because a request the branch already has is answered whatever the title
     * would have been.
     */
    if (said.title === '') throw new Error('A pull request title is required.');
    const why = said.fellBack === undefined ? '' : ` - ${said.fellBack}`;
    // Asked under the owner it was pushed to, so a fork's open request is found and not opened twice.
    const existing = (await github.ask.forBranch(repo, head, github.token, dir, ...(fork === undefined ? [] : [fork]))).find((one) => one.state === 'open');
    if (existing !== undefined) {
      return {
        message: `Pushed ${branch}; its pull request is ${existing.url}${why}`,
        followUp: { content: { uri: existing.url, contentType: 'text/html' }, external: true },
        pullRequest: {
          url: existing.url,
          // The port's title when it has one, and what the request was opened or found under otherwise.
          title: existing.title ?? said.title,
          branch: head,
        },
        // The host turns Agent Merge on for this folder, on the branch and
        // page the operation landed on, which are the request's own answer.
        ...(asked?.agentMerge === true ? { agentMerge: true as const } : {}),
      };
    }
    const opened = await github.ask.create(repo, {
      title: said.title,
      body: said.description,
      head: prHead,
      base: at.base,
      draft: asked?.draft === true,
    }, github.token, dir);
    return {
      message: `Opened ${opened.url}${why}`,
      followUp: { content: { uri: opened.url, contentType: 'text/html' }, external: true },
      pullRequest: {
        url: opened.url,
        title: opened.title ?? said.title,
        branch: head,
      },
      ...(asked?.agentMerge === true ? { agentMerge: true as const } : {}),
    };
  };

  /** `checkout`, as the reference host runs it. */
  const checkout = async (dir: string, meta: Record<string, unknown>): Promise<ChangesetOperationResult> => {
    const treeish = typeof meta.treeish === 'string' && meta.treeish !== '' ? meta.treeish : undefined;
    if (treeish === undefined) throw new Error('Select a branch to check out.');
    if (treeish.startsWith('-') || await git(dir, ['rev-parse', '--verify', '--quiet', `refs/heads/${treeish}`]) === undefined) {
      throw new Error(`Branch '${treeish}' is not an existing local branch.`);
    }
    const before = meta.preCheckoutAction === 'stash' || meta.preCheckoutAction === 'commit' ? meta.preCheckoutAction : undefined;
    if (before === 'stash') {
      const stashed = await run(dir, ['stash', 'push', '--include-untracked', '-m', `WIP: Changes before checking out ${treeish}`]);
      if (!stashed.ok) throw new Error(`Failed to stash changes before checking out '${treeish}': ${stashed.err}`);
    }
    else if (before === 'commit') {
      const staged = await run(dir, ['add', '-A']);
      const done = staged.ok ? await run(dir, ['commit', '-m', `WIP: Save changes before checking out ${treeish}`]) : staged;
      if (!done.ok) throw new Error(`Failed to commit changes before checking out '${treeish}': ${done.err || done.out.trim()}`);
    }
    const out = await run(dir, ['checkout', treeish]);
    if (!out.ok) {
      if (before === undefined && /would be overwritten by checkout/.test(out.err)) {
        throw new OperationError(
          `Your local changes would be overwritten by checkout. Commit or stash the current changes before checking out \`${treeish}\`.`,
          INVALID_PARAMS,
          { reason: 'dirtyWorkingTree' },
        );
      }
      throw new Error(`Failed to check out '${treeish}': ${out.err}`);
    }
    return { message: { markdown: `Checked out branch \`${treeish}\`.` } };
  };

  /**
   * The Working Set's rows: the agent's edits since the last keep.
   *
   * Each row is against a baseline that holds the file before the agent's
   * first unkept edit, with anything the person changed since folded in - so
   * the row is the agent's edit and only the agent's edit. The content is
   * served from here because the baseline is on no disk.
   */
  const workingSetOf = async (dir: string, session: string): Promise<ChangesetState> => {
    const edits = new Map(working.get(session) ?? []);
    /*
     * After a restart the captured sides are gone, but the session's
     * checkpoints and the contents it kept are not: a file that differs
     * between them is an edit the person has not kept. The tracker wins where
     * it has the file, since a checkpoint may fold a person's change in.
     */
    let keeps: Map<string, string> | undefined;
    for (const [path, sides] of await sessionFiles(dir, session)) {
      const key = fileKey(path);
      if (edits.has(key)) continue;
      keeps ??= await keepsOf(dir, session);
      const at = resolve(path);
      const kept = keeps.get(keepPathOf(dir, at));
      edits.set(key, {
        path: at,
        base: kept ?? sides.before ?? '',
        agent: sides.after ?? '',
        created: kept === undefined && (sides.before ?? '') === '',
      });
    }
    const files: ChangesetFile[] = [];
    for (const one of edits.values()) {
      const now = await readFile(one.path, 'utf8').catch(() => undefined);
      const current = now ?? '';
      const base = withPersonChanges(one.base, one.agent, current);
      if (base === current) continue;
      const uri = uriOf(one.path);
      const before = capturedUri(session, WORKING_SET, one.path, 'before');
      const after = capturedUri(session, WORKING_SET, one.path, 'after');
      kept.set(sideKey(session, WORKING_SET, 'before', one.path), base);
      kept.set(sideKey(session, WORKING_SET, 'after', one.path), current);
      files.push({
        id: uri,
        edit: {
          // An empty baseline is a file the agent made, which the protocol
          // says by leaving the side out.
          ...(base !== '' ? { before: { uri, content: { uri: before } } } : {}),
          ...(now !== undefined ? { after: { uri, content: { uri: after } } } : {}),
          diff: counted(base, current),
        },
        nonce: nonceOf(base, current),
      });
    }
    return { status: 'ready', files };
  };

  /**
   * The hunks a range touches, as the file now has them.
   *
   * The hunk is the smallest thing a keep takes: a range that reaches any line
   * of one keeps the whole of it. A deletion has no lines of its own in the
   * file now, so it is touched when the range names either line beside it.
   */
  const touchedBy = (hunks: readonly LineHunk[], range: ChangesetOperationTarget['range']): number[] => {
    if (range === undefined) throw new Error('A range target needs a range.');
    const first = Math.min(range.startLine, range.endLine);
    const last = Math.max(range.startLine, range.endLine);
    return hunks.flatMap((hunk, at) => {
      if (hunk.bEnd > hunk.bStart) return hunk.bStart + 1 <= last && hunk.bEnd >= first ? [at] : [];
      return first <= hunk.bStart + 1 && last >= hunk.bStart ? [at] : [];
    });
  };

  /**
   * Keep a file, or the hunks a range touches.
   *
   * The kept content is the file as it would be with only the kept hunks
   * applied, which is what a later edit and a discard compare against. A
   * whole-file keep takes the file as it is; a range keep takes the baseline
   * with the touched hunks applied, so the rest stays listed.
   */
  const acceptChanges = async (dir: string, session: string, target: ChangesetOperationTarget): Promise<ChangesetOperationResult> => {
    const path = await pathIn(dir, target.resource);
    if (path === undefined) throw new Error('That file is not in this directory.');
    if (path === '.') throw new Error('That operation takes one file, not a folder.');
    const at = resolve(join(dir, path));
    const key = fileKey(at);
    const one = working.get(session)?.get(key);
    if (one === undefined) throw new Error('The Working Set does not hold that file.');
    const now = await readFile(at, 'utf8').catch(() => undefined);
    if (now === undefined) throw new Error('That file is gone.');
    const base = withPersonChanges(one.base, one.agent, now);
    const hunks = diffLines(base, now);
    if (hunks.length === 0) throw new Error('The Working Set holds no change to that file.');
    const touched = target.kind === 'range' ? touchedBy(hunks, target.range) : hunks.map((_, index) => index);
    if (touched.length === 0) throw new Error('That range does not touch an agent change.');

    let kept = now;
    if (target.kind === 'range') {
      const lines = linesOf(base);
      // From the bottom up, so a hunk's own positions are the ones the text
      // still has when it is applied.
      for (const index of [...touched].reverse()) {
        const hunk = hunks[index] as LineHunk;
        lines.splice(hunk.aStart, hunk.aEnd - hunk.aStart, ...hunk.bLines);
      }
      kept = lines.join('\n');
    }

    const keeps = await keepsOf(dir, session);
    keeps.set(keepPathOf(dir, at), kept);
    await saveKeeps(dir, session, keeps);

    // What is left is the hunks the range did not reach. The kept content is
    // the baseline they are now against, so the file stays listed with only
    // those hunks.
    const edits = working.get(session) ?? new Map<string, Working>();
    working.set(session, edits);
    if (touched.length === hunks.length) edits.delete(key);
    else edits.set(key, { path: at, base: kept, agent: now, created: false });

    return { message: target.kind === 'range' ? `Accepted the changes to ${path} in this range` : `Accepted ${path}` };
  };

  /**
   * Whether two hunks of the file now change a line in common.
   *
   * A hunk with no lines on the after side is an insertion between two lines,
   * or a deletion that leaves none; it only overlaps another hunk that takes
   * lines around that same point. A change on the line after it is not an
   * overlap, which is what a person appending a line produces.
   */
  const overlapNow = (one: LineHunk, other: LineHunk): boolean => {
    if (one.bEnd === one.bStart && other.bEnd === other.bStart) return one.bStart === other.bStart;
    if (one.bEnd === one.bStart) return other.bStart < one.bStart && one.bStart < other.bEnd;
    if (other.bEnd === other.bStart) return one.bStart < other.bStart && other.bStart < one.bEnd;
    return one.bStart < other.bEnd && one.bEnd > other.bStart;
  };

  /** The lines a range discard undid, as the protocol words them: one-based, end exclusive. */
  const undoneRange = (touched: readonly number[], hunks: readonly LineHunk[]): { startLineNumber: number; endLineNumberExclusive: number } => {
    const chosen = touched.map((index) => hunks[index] as LineHunk);
    return {
      startLineNumber: Math.min(...chosen.map((hunk) => hunk.bStart)) + 1,
      endLineNumberExclusive: Math.max(...chosen.map((hunk) => (hunk.bEnd > hunk.bStart ? hunk.bEnd + 1 : hunk.bStart + 1))),
    };
  };

  /**
   * The hunks of one captured edit reversed on the file as it is now.
   *
   * One reversal for every changeset that undoes the agent's edits: the
   * Working Set since the last keep, a turn's tracked edits, and the session's.
   * A hunk a change made after the agent's edit overlaps is refused, because
   * the two cannot be told apart in the file now and undoing one would undo
   * the other too. The rest of the file is left as it is, so the person's own
   * changes stay.
   */
  const reverseHunks = (hunks: readonly LineHunk[], touched: readonly number[], now: string, agent: string, path: string): string => {
    const persons = diffLines(agent, now);
    for (const index of touched) {
      const hunk = hunks[index] as LineHunk;
      if (persons.some((person) => overlapNow(hunk, person)))
        throw new Error(`Discard Changes cannot undo ${path}: a change made after the agent's edit overlaps it.`);
    }

    const lines = linesOf(now);
    // From the bottom up, so a hunk's own positions are the ones the text
    // still has when it is reversed.
    for (const index of [...touched].sort((one, other) => other - one)) {
      const hunk = hunks[index] as LineHunk;
      lines.splice(hunk.bStart, hunk.bEnd - hunk.bStart, ...hunk.aLines);
    }
    return lines.join('\n');
  };

  /**
   * Undo the agent's hunks since the keep, on the file as it is now.
   *
   * The baseline already holds the person's changes that do not overlap an
   * agent hunk, so reversing the agent hunks on the file now leaves them in
   * place. A hunk a later change overlaps is refused: the two cannot be told
   * apart in the file now, and undoing one would undo the other too.
   */
  const discardChanges = async (dir: string, session: string, target: ChangesetOperationTarget): Promise<ChangesetOperationResult> => {
    const path = await pathIn(dir, target.resource);
    if (path === undefined) throw new Error('That file is not in this directory.');
    if (path === '.') throw new Error('That operation takes one file, not a folder.');
    const at = resolve(join(dir, path));
    const key = fileKey(at);
    const one = working.get(session)?.get(key);
    if (one === undefined) throw new Error('The Working Set does not hold that file.');
    const edits = working.get(session) ?? new Map<string, Working>();
    working.set(session, edits);

    // A file the session created is the session's, so undoing its creation
    // removes it, and whatever was added to it since goes with it.
    if (one.created && !(await tracked(dir, at))) {
      await rm(at, { force: true });
      edits.delete(key);
      return { message: `Removed ${path}, which this session created`, discarded: [{ resource: uriOf(at), deleted: true }] };
    }

    const now = await readFile(at, 'utf8').catch(() => undefined);
    if (now === undefined) throw new Error('That file is gone.');
    const base = withPersonChanges(one.base, one.agent, now);
    const hunks = diffLines(base, now);
    if (hunks.length === 0) throw new Error('The Working Set holds no change to that file.');
    const touched = target.kind === 'range' ? touchedBy(hunks, target.range) : hunks.map((_, index) => index);
    if (touched.length === 0) throw new Error('That range does not touch an agent change.');

    const undone = reverseHunks(hunks, touched, now, one.agent, path);
    await writeFile(at, undone, 'utf8');

    // The baseline is what a restart measures against, and it already holds
    // the person's changes; the undone file is now what the agent's remaining
    // hunks - none, when the whole file went - are measured from.
    const keeps = await keepsOf(dir, session);
    keeps.set(keepPathOf(dir, at), base);
    await saveKeeps(dir, session, keeps);
    edits.set(key, { path: at, base, agent: undone, created: false });

    return {
      message: target.kind === 'range' ? `Discarded the agent's changes to ${path} in this range` : `Discarded the agent's changes to ${path}`,
      discarded: [{
        resource: uriOf(at),
        deleted: false,
        ...(target.kind === 'range' ? { lines: undoneRange(touched, hunks) } : {}),
      }],
    };
  };

  /**
   * Forget one turn's capture of a file, in the session's map and the chat's.
   *
   * A peer chat records its turns twice, once under the session and once under
   * its own id, so an undo has to take the file out of both or the chat's own
   * Session Changes would still list it.
   */
  const forgetCapture = (session: string, turn: string, at: string, key: string): void => {
    seen.get(session)?.get(turn)?.delete(key);
    const chat = chatOfTurn(session, turn);
    const own = chat === session ? undefined : seen.get(chat)?.get(turn);
    const ownKey = own === undefined ? undefined : capturedKey(own, at);
    if (own !== undefined && ownKey !== undefined) own.delete(ownKey);
  };

  /**
   * Undo the tracked edits one turn holds for a file, on the file as it is now.
   *
   * The turn's captured sides are its own edit, so reversing them takes back
   * what the turn did and leaves every other change - the person's, and another
   * turn's - where they are. A hunk a later change overlaps is refused and the
   * file is left untouched. A file another chat of the session also edited is
   * refused, because one chat's discard cannot be ordered against another
   * chat's edits. A file the turn created is removed, with its later changes.
   */
  const discardTurn = async (dir: string, session: string, turn: string, target: ChangesetOperationTarget): Promise<ChangesetOperationResult> => {
    const path = await pathIn(dir, target.resource);
    if (path === undefined) throw new Error('That file is not in this directory.');
    if (path === '.') throw new Error('That operation takes one file, not a folder.');
    const at = resolve(join(dir, path));

    const files = seen.get(session)?.get(turn);
    const key = files === undefined ? undefined : capturedKey(files, at);
    const sides = key === undefined ? undefined : files?.get(key);
    if (files === undefined || key === undefined || sides === undefined) throw new Error('This changeset does not hold that file.');

    // Another chat's edits to the same file cannot be told from this turn's in
    // the file now, so a discard of one cannot be ordered against the other.
    const mine = chatOfTurn(session, turn);
    for (const [other, one] of seen.get(session) ?? []) {
      if (chatOfTurn(session, other) === mine) continue;
      if (capturedKey(one, at) !== undefined)
        throw new Error(`Discard Changes cannot undo ${path}: another chat of this session also edited it.`);
    }

    // A file the turn created is the turn's, so undoing its creation removes
    // it, and whatever was added to it since goes with it.
    if ((sides.before ?? '') === '' && !(await tracked(dir, at))) {
      await rm(at, { force: true });
      forgetCapture(session, turn, at, key);
      discardMark(session, at);
      return { message: `Removed ${path}, which this turn created`, discarded: [{ resource: uriOf(at), deleted: true }] };
    }

    const now = await readFile(at, 'utf8').catch(() => undefined);
    if (now === undefined) throw new Error('That file is gone.');
    const base = withPersonChanges(sides.before ?? '', sides.after ?? '', now);
    const hunks = diffLines(base, now);
    if (hunks.length === 0) throw new Error('This changeset holds no change to that file.');
    const undone = reverseHunks(hunks, hunks.map((_, index) => index), now, sides.after ?? '', path);
    await writeFile(at, undone, 'utf8');

    forgetCapture(session, turn, at, key);
    discardMark(session, at);
    return {
      message: `Discarded the agent's changes to ${path}`,
      discarded: [{ resource: uriOf(at), deleted: false }],
    };
  };

  /**
   * Undo every tracked turn's edits to one file, newest turn first.
   *
   * The file now is taken back through each turn's captured sides in reverse
   * order, so each edit is removed from the text the turn after it left. A hunk
   * an earlier undo already reversed is not in the difference again, so it is
   * skipped rather than applied twice. The file is written once, at the end, so
   * a refusal leaves it untouched. Only one chat's turns may be undone on a
   * file: another chat's edits cannot be ordered against them, and the file is
   * refused. A renamed file is refused too, because the name it came from is a
   * change no turn's capture holds.
   */
  const discardSession = async (dir: string, session: string, scope: string, target: ChangesetOperationTarget): Promise<ChangesetOperationResult> => {
    const path = await pathIn(dir, target.resource);
    if (path === undefined) throw new Error('That file is not in this directory.');
    if (path === '.') throw new Error('That operation takes one file, not a folder.');
    const at = resolve(join(dir, path));

    const asked = chatOfScope(scope);
    const turns = seen.get(session) ?? new Map<string, Map<string, Captured>>();
    const touching = [...turns]
      .map(([turn, files]) => [turn, capturedKey(files, at)] as const)
      .filter((pair): pair is readonly [string, string] => pair[1] !== undefined);

    // A rename is a change git knows and no turn's capture holds, so there is
    // nothing to reverse and the file is refused.
    if (asked === undefined) {
      const checkpointed = [...(await inCheckpoints(dir, session) ?? new Map<string, Captured>())]
        .find(([path]) => fileKey(path) === fileKey(at))?.[1];
      if (checkpointed?.movedFrom !== undefined)
        throw new Error(`Discard Changes cannot undo ${path}: the file was renamed.`);
    }

    if (touching.length === 0) throw new Error('This changeset does not hold that file.');
    const owners = new Set(touching.map(([turn]) => chatOfTurn(session, turn)));
    if (asked === undefined ? owners.size > 1 : touching.some(([turn]) => chatOfTurn(session, turn) !== asked))
      throw new Error(`Discard Changes cannot undo ${path}: another chat of this session also edited it.`);

    // A file the session created goes, with everything written into it since,
    // including the person's own changes - the creation is what is undone.
    const oldest = turns.get(touching[0]?.[0] ?? '')?.get(touching[0]?.[1] ?? '');
    if ((oldest?.before ?? '') === '' && !(await tracked(dir, at))) {
      await rm(at, { force: true });
      for (const [turn, key] of touching) forgetCapture(session, turn, at, key);
      discardMark(session, at);
      return { message: `Removed ${path}, which this session created`, discarded: [{ resource: uriOf(at), deleted: true }] };
    }

    let now = await readFile(at, 'utf8').catch(() => undefined);
    if (now === undefined) throw new Error('That file is gone.');
    for (const [turn, key] of [...touching].reverse()) {
      const sides = turns.get(turn)?.get(key) as Captured;
      const base = withPersonChanges(sides.before ?? '', sides.after ?? '', now);
      const hunks = diffLines(base, now);
      // An edit an earlier undo already reversed is not in the difference
      // between the file now and this turn's baseline, so it is skipped.
      if (hunks.length === 0) continue;
      now = reverseHunks(hunks, hunks.map((_, index) => index), now, sides.after ?? '', path);
    }
    await writeFile(at, now, 'utf8');

    for (const [turn, key] of touching) forgetCapture(session, turn, at, key);
    discardMark(session, at);
    return {
      message: `Discarded the agent's changes to ${path}`,
      discarded: [{ resource: uriOf(at), deleted: false }],
    };
  };

  /** The rows behind one scope, before what is being edited is marked on them. */
  const stateOf = async (dir: string, session: string, scope: string, base?: string): Promise<ChangesetState | undefined> => {
    // The Working Set is the tracker's, not git's: a folder with no repository
    // still has agent edits and still has rows.
    if (scope === WORKING_SET) return workingSetOf(dir, session);
    if (scope === 'uncommitted') {
      const found = held.get(dir) ?? await look(dir);
      if (!found) return undefined;
      return { status: 'ready', files: found.files };
    }
    if (scope === 'branch') {
      const against = base === undefined ? undefined : await mergeBaseOf(dir, base);
      const found = against === undefined ? undefined : await branchLook(dir, against);
      if (found === undefined) return undefined;
      return { status: 'ready', files: withTicks(session, scope, found.files) };
    }
    if (scope === 'session') {
      const files = await sessionFiles(dir, session);
      if (files.size === 0) return { status: 'ready', files: [] };
      return { status: 'ready', files: rowsOf(session, 'session', files) };
    }
    // A chat's own Session Changes reads the edits tracked in that chat, not
    // the session's checkpoints: a checkpoint is the shared working tree and
    // attributes nothing to one chat.
    const chat = chatOfScope(scope);
    if (chat !== undefined) {
      const files = across(chat);
      if (files.size === 0) return { status: 'ready', files: [] };
      return { status: 'ready', files: rowsOf(chat, 'session', files) };
    }
    if (scope.startsWith('compare/')) {
      const [from, to] = scope.slice('compare/'.length).split('/');
      if (!from || !to) return undefined;
      const files = between(session, from, to);
      if (!files) return undefined;
      return { status: 'ready', files: rowsOf(session, `compare/${from}/${to}`, files) };
    }
    if (scope.startsWith('turn/')) {
      const turn = scope.slice('turn/'.length);
      const files = seen.get(session)?.get(turn);
      // A turn nobody has heard of is not an empty changeset - it is a
      // question about something that did not happen.
      if (!files) return undefined;
      return { status: 'ready', files: rowsOf(session, turn, files) };
    }
    return undefined;
  };

  return {
    scopes: (dir, session, base) => {
      const scopes: ChangesetScope[] = held.has(dir)
        ? [{
          id: 'uncommitted',
          label: 'Uncommitted Changes',
          description: 'The working tree, against HEAD',
          changeKind: 'uncommitted',
          // Not reviewable: the working tree is whatever it is now, and a
          // tick against a file that something else may rewrite underneath it
          // is bookkeeping about a thing that has moved.
        }]
        : [];
      /*
       * Branch Changes, for a session on a branch.
       *
       * It goes beside the working tree rather than among the scopes below,
       * because it is not the conversation's: a session that has not said
       * anything yet is still on a branch, and the branch is what its work will
       * be judged by. A worktree session carries the branch it was cut from,
       * and a folder session the base ref recorded at its start.
       */
      if (base !== undefined && held.has(dir)) {
        scopes.push({
          id: 'branch',
          label: 'Branch Changes',
          description: 'Show all changes made on this branch',
          changeKind: 'branch',
          reviewable: true,
        });
      }
      const turns = seen.get(session);
      if (!turns || turns.size === 0) return scopes;
      // The working tree first. A client that shows one changeset shows the
      // first, VS Code opens it, and `commit` is offered on the working tree
      // alone - so the session's own changes must not come before it. "Session
      // Changes" stays in the picker, and what a *conversation* changed is
      // still the one that belongs beside a conversation.
      return [
        ...scopes,
        {
          id: 'session',
          label: 'Session Changes',
          description: 'Show all changes made in this session',
          changeKind: 'session',
          reviewable: true,
        },
        // The agent's edits the person has not kept, beside the conversation
        // they came from. VS Code reads this entry from the session channel
        // only, never from a chat's catalogue.
        {
          id: WORKING_SET,
          label: 'Working Set',
          description: 'Show changes made in this session that have not been accepted',
          changeKind: 'working-set',
        },
        // Templates, which is how the protocol offers a scope that has to be
        // filled in: a client expands them from turns it can already see.
        {
          id: 'turn/{turnId}',
          label: 'This Turn',
          description: 'What one turn changed',
          changeKind: 'turn',
          reviewable: true,
        },
        {
          id: 'compare/{originalTurnId}/{modifiedTurnId}',
          label: 'Between Two Turns',
          description: 'What changed from one turn to another',
          changeKind: 'compare-turns',
          reviewable: true,
        },
      ];
    },

    editing: (path) => editing.has(uriOf(path)),

    editsEnded: (session, turnId) => {
      const key = editKey(session, turnId);
      return [...editing.keys()].filter((id) => editOver(id, key)).map((id) => fileURLToPath(id));
    },

    state: async (dir, session, scope, base) => withEditing(await stateOf(dir, session, scope, base)),

    /** The host's store for a keep, which a folder with no git writes to. */
    useKeeps: (keeps) => { hostKeeps = keeps; },

    /*
     * Both sides of a file, captured as the tool runs.
     *
     * `before` is read as the tool is announced and `after` when its result
     * arrives. A file that did not exist reads as empty, which is what a
     * creation is. A side the caller hands over is taken rather than read,
     * because by the time an agent says it changed a file the only copy of
     * what it held is the diff it sent.
     */
    observe: (dir, session, turnId, path, phase, given, chat) => {
      const id = uriOf(path);
      // The turn belongs to the chat its tool ran in, which This Turn needs to
      // know its latest: the session's own id is its default chat.
      const owner = chat !== undefined && chat !== session ? chat : session;
      const byTurn = turnChat.get(session) ?? new Map<string, string>();
      turnChat.set(session, byTurn);
      byTurn.set(turnId, owner);
      // A new edit is the tracker's again, not the checkpoint the discarded
      // edit is still in.
      discardedPaths.get(session)?.delete(fileKey(path));
      if (phase === 'before') editing.set(id, (editing.get(id) ?? new Set()).add(editKey(session, turnId)));
      return (async () => {
        const text = given ?? await readFile(path, 'utf8').catch(() => undefined);
        const record = (key: string): { sides: Captured; previous: string | undefined } => {
          const turns = seen.get(key) ?? new Map<string, Map<string, Captured>>();
          seen.set(key, turns);
          const files = turns.get(turnId) ?? new Map<string, Captured>();
          turns.set(turnId, files);
          const sides = files.get(path) ?? {};
          // The side this call found, which says whether the edit is still the
          // same turn's work or a person's change came between two turns.
          const previous = sides.after;
          // The first `before` wins: a turn that edits one file twice found it
          // in one state, and the second read is already its own work.
          if (phase === 'before' && sides.before === undefined) sides.before = text ?? '';
          if (phase === 'after') sides.after = text ?? '';
          files.set(path, sides);
          return { sides, previous };
        };
        const { sides, previous } = record(session);
        // A chat other than the default keeps its own turns, so its own
        // Session Changes is the edits made in that chat alone.
        if (chat !== undefined && chat !== session) record(chat);

        /*
         * The file's unkept edit, built as the turn runs.
         *
         * The first turn's `before` is the baseline, and every later turn's
         * `before` differs from the last `after` only by what the person
         * changed between them, which is folded into the baseline.
         */
        if (phase === 'after') {
          const edits = working.get(session) ?? new Map<string, Working>();
          working.set(session, edits);
          const key = fileKey(path);
          const unkept = edits.get(key);
          if (unkept === undefined) {
            edits.set(key, {
              path: resolve(path),
              base: sides.before ?? '',
              agent: sides.after ?? '',
              created: (sides.before ?? '') === '',
            });
          }
          else {
            // A second `after` in one turn is the same edit still running:
            // only a turn's first `after` can follow a person's change.
            if (previous === undefined && sides.before !== undefined) {
              unkept.base = withPersonChanges(unkept.base, unkept.agent, sides.before);
            }
            unkept.agent = sides.after ?? '';
          }
        }

        kept.set(sideKey(session, turnId, phase, path), text ?? '');

        /*
         * A file that has changed again is not the file that was reviewed.
         *
         * The protocol makes this the server's job - it is the authority on
         * what changed - and says to reset explicitly rather than leave a tick
         * standing against content nobody has read. Only on `after`, because
         * `before` is the state a tick was about.
         */
        if (phase === 'after') {
          for (const key of chat !== undefined && chat !== session ? [session, chat] : [session]) {
            for (const scope of [turnId, 'session', 'branch']) {
              // The same builder the row was minted with, or the tick keeps
              // standing against a URI the tick was never made under.
              reviewed.get(reviewKey(key, scope))?.delete(uriOf(path));
            }
          }
        }
      })().catch(() => {}).finally(() => { if (phase === 'after') editOver(id, editKey(session, turnId)); });
    },

    /*
     * A file a person is being asked to approve, held until they answer.
     *
     * The other half of `observe`, and the opposite one: a captured side is
     * what a turn did, and this is what a tool *would* do, which is why it
     * exists only while the question is open. The file is read because it is
     * what the tool was offered, and `apply` turns it into the text the client
     * will be shown.
     */
    propose: async (_dir, session, toolCallId, path, apply) => {
      const current = await readFile(path, 'utf8').catch(() => undefined);
      const text = apply(current);
      if (text === undefined) return undefined;
      const key = proposedKey(session, toolCallId);
      // A call that asks twice is waiting on one answer, the last one, so the
      // URI it minted before goes rather than being held for ever.
      const already = proposedBy.get(key);
      if (already !== undefined) proposed.delete(already);
      const uri = pendingUri(session, toolCallId, path);
      proposed.set(uri, text);
      proposedBy.set(key, uri);
      /*
       * Both sides name the file itself, and only the `after` content is this
       * source's to serve: what the tool would leave is on no disk yet. The
       * `before` side is left out when there is no file, which is how the
       * protocol says a creation. No `diff`: the tool sends no unified diff
       * for this source to count.
       */
      const file = uriOf(path);
      return {
        ...(current === undefined ? {} : { before: { uri: file, content: { uri: file } } }),
        after: { uri: file, content: { uri } },
      };
    },

    /*
     * An edit a call made, with both sides as the call said them.
     *
     * VS Code's file edit tracker keeps the file as it was before the call and
     * as the call left it, under URIs of the call's own, with the lines each
     * side has that the other lacks; an agent that reports its edit as a diff
     * has said both sides already, so they are held as it said them. No
     * `before` is a file the call created, which no line was taken from.
     * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/shared/fileEditTracker.ts#L331-L342
     */
    complete: (session, toolCallId, path, before, after) => {
      const file = uriOf(path);
      const sides = { before: madeUri(session, toolCallId, path, 'before'), after: madeUri(session, toolCallId, path, 'after') };
      if (before !== undefined) made.set(sides.before, before);
      made.set(sides.after, after);
      return {
        ...(before === undefined ? {} : { before: { uri: file, content: { uri: sides.before } } }),
        after: { uri: file, content: { uri: sides.after } },
        diff: counted(before ?? '', after),
      };
    },

    /*
     * The answer is in, or the session is gone: the text goes with it.
     *
     * Nothing else is done on the way out. A tool that was approved has
     * written the file by now, and the file is where its text is read from.
     */
    settle: (session, toolCallId) => {
      const key = proposedKey(session, toolCallId);
      const uri = proposedBy.get(key);
      if (uri === undefined) return;
      proposedBy.delete(key);
      proposed.delete(uri);
    },

    /*
     * The session's own trees, committed where nobody's branch can see them.
     *
     * A turn's changeset is what the tools the session saw wrote, which is not
     * what a terminal command wrote and is nothing at all after a restart. A
     * checkpoint is the tree itself, so two of them are a difference that
     * survives both.
     */
    checkpoint: (dir, session, turn) => capture(dir, session, turn),

    /** And the refs of a session that is gone, which nothing else would remove. */
    removeCheckpoints: (dir, session) => removeAll(dir, session),

    summary: (dir) => held.get(dir)?.summary,

    /*
     * What the session itself did, which is not what the folder holds.
     *
     * The counts that belong to a row: a commit in the folder takes the
     * uncommitted ones to nothing, and two sessions in one folder share them.
     */
    sessionSummary: async (dir, session, running) => {
      /*
       * A turn that is running is in no checkpoint yet, so the working tree is
       * the second side and the baseline is the first. The same answer at the
       * turn's end, when the checkpoint holds that tree.
       */
      if (running === true) {
        const from = await baselineOf(dir, session);
        const found = from === undefined ? undefined : await branchLook(dir, from);
        if (found !== undefined) return found.summary;
      }
      return summaryOf(await sessionFiles(dir, session));
    },

    /*
     * And what the branch a worktree is on has, which is what a row of that
     * session carries instead: the base was chosen when the tree was cut, and
     * everything since it - committed or not - is the work of that session and
     * nobody else's, since the directory is its own.
     */
    branchSummary: async (dir, base) => {
      const against = base === undefined ? undefined : await mergeBaseOf(dir, base);
      const found = against === undefined ? undefined : await branchLook(dir, against);
      return found?.summary;
    },

    /*
     * And what some of a session's turns did, from what the tracker saw in
     * them: a chat's own turns, folded as a session's are.
     */
    chatSummary: (session, turns) => {
      const held = seen.get(session);
      const files = turns.flatMap((turn) => {
        const one = held?.get(turn);
        return one === undefined ? [] : [one];
      });
      return files.length === 0 ? undefined : summaryOf(fold(files));
    },

    /*
     * The `before` side, out of git rather than off the disk.
     *
     * `git show HEAD:<path>` is what the file was at the last commit, which is
     * the only place that version still exists - and a branch's rows name the
     * fork point instead, which is a commit of this source's choosing and the
     * only place *its* version of the file still exists.
     */
    read: async (uri) => {
      /*
       * A preview, of a file the tool was offered and has not written yet, and
       * a side of an edit a call said. Read first, because each is looked up
       * whole: a pending URI says nothing a phase walk could find, and a call's
       * side is held under the URI it was minted as.
       */
      const previewing = proposed.get(uri) ?? made.get(uri);
      if (previewing !== undefined) return { data: previewing, encoding: 'utf-8' };
      // Captured sides are held, not fetched: neither is on disk any more.
      if (uri.startsWith(CAPTURED)) {
        const key = sideOf(uri);
        const text = key === undefined ? undefined : kept.get(key);
        return text === undefined ? undefined : { data: text, encoding: 'utf-8' };
      }
      if (!uri.startsWith(BEFORE)) return undefined;
      /*
       * `head`, or an empty authority, which a client prints as `ahp-git:/<path>`
       * or `ahp-git:///<path>`, or a commit this source named itself - the fork
       * point a branch's rows are read from. Nothing else: whatever the
       * authority holds is handed to git, and a URI from a client is not a
       * reason to run one.
       */
      const parts = partsOf(uri);
      if (parts === undefined) return undefined;
      const at = parts.authority === '' ? 'head' : parts.authority;
      if (at !== 'head' && !/^[0-9a-f]{40}$/.test(at)) return undefined;
      const rest = parts.segments.join('/');
      // The directory is the longest known one this URI starts with: a path
      // has slashes and so does a directory, and splitting on the first one
      // would name neither.
      const dir = [...held.keys()]
        .filter((known) => folded(rest).startsWith(folded(`${slashed(known)}/`)))
        .sort((a, b) => b.length - a.length)[0];
      if (dir === undefined) return undefined;
      const path = rest.slice(slashed(dir).length + 1);
      // `./` names the path from the directory rather than from the root, which
      // differs for a directory below the repository's root.
      const data = await git(dir, ['show', `${at === 'head' ? 'HEAD' : at}:./${path}`]);
      // A file that commit does not have has no before, and empty is the
      // truthful answer for one: on that side it did not exist.
      return { data: data ?? '', encoding: 'utf-8' };
    },

    /*
     * Ticked off, or cleared.
     *
     * The one thing a client may write here, and it writes nothing to disk:
     * it is a reader's note about a diff they are working through. Answers
     * whether it moved, so a client that ticks a file already ticked does not
     * make every other client redraw. The working tree keeps no ticks, as its
     * scope says, and a turn's are kept under the turn's id, which is what
     * its rows are read and reset under.
     */
    review: (_dir, session, scope, files, isReviewed) => {
      if (scope === 'uncommitted')
        return 'The working tree is not reviewable: a file in it may be rewritten under a tick at any time';
      // A chat's Session Changes is ticked under the chat, as its rows are
      // minted: the scope the host asks about names the chat after a prefix.
      const chat = chatOfScope(scope);
      const owner = chat ?? session;
      const named = chat === undefined
        ? scope.startsWith('turn/') ? scope.slice('turn/'.length) : scope
        : 'session';
      const key = reviewKey(owner, named);
      const ticked = reviewed.get(key) ?? new Set<string>();
      reviewed.set(key, ticked);
      let moved = false;
      for (const file of files) {
        if (isReviewed && !ticked.has(file)) { ticked.add(file); moved = true; }
        if (!isReviewed && ticked.delete(file)) moved = true;
      }
      return moved;
    },

    /**
     * What can be done to one scope, and only what can be done *now*.
     *
     * A working tree with nothing in it offers no commit, and a scope holding
     * no captured files offers no revert - an operation advertised against
     * nothing is a button that fails when pressed, and the protocol's whole
     * access model is that a client may only invoke what it was offered.
     */
    operations: (dir, session, scope, context) => {
      // The Working Set is not git's, so it is answered before the repository
      // check: a folder with no git still has agent edits to keep.
      if (scope === WORKING_SET) return [ACCEPT_CHANGES, DISCARD_CHANGES];
      // Not a repository. `held` is only ever set for a directory `git status`
      // answered for, which is the same question as "is there git here".
      if (!held.has(dir)) return [];
      const dirty = held.get(dir)?.summary?.files !== undefined;
      /*
       * A pull request, where there is a GitHub to ask and nothing to ask it
       * about yet: the reference host offers the pair while the branch has no
       * request and something to put in one, and drops it once it has one.
       * On the working tree and on the session's whole, not on a turn.
       */
      const pr = context?.github !== undefined && context.pullRequest !== true && dirty
        && (scope === 'uncommitted' || scope === 'session')
        ? [CREATE_PR, PREPARE_PR]
        : [];
      if (scope === 'uncommitted') {
        return [
          ...(dirty
            ? [{ ...COMMIT, confirmation: commitConfirmation(held.get(dir)?.files ?? [], context?.subject) }, DISCARD, DISCARD_CHANGES_GIT, STAGE, UNSTAGE]
            : []),
          ...pr,
          ...(context?.unused === true ? [CHECKOUT] : []),
        ];
      }
      const files = capturedFor(session, scope);
      if (scope === 'branch') {
        /*
         * Commit on the branch, under the reference host's check: the session
         * works on its base branch with nothing outgoing, where the Branch rows
         * are the uncommitted changes, so the commit is the one on Uncommitted.
         * https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentHostCommitOperationProvider.ts#L76-L100
         */
        const onBase = dirty && context?.base !== undefined && onBaseWithoutOutgoing(context.base, context);
        return [
          ...(onBase ? [{ ...COMMIT, confirmation: commitConfirmation(held.get(dir)?.files ?? [], context?.subject) }] : []),
          LIST_BASE_BRANCHES,
          SET_BASE_BRANCH,
          ...pr,
        ];
      }
      // Session Changes, the session's own and a chat's, undoes every tracked
      // turn's edits to a file; This Turn only the latest turn's.
      const sessionChanges = scope === 'session' || chatOfScope(scope) !== undefined;
      const discardTracked = sessionChanges || latestTurn(session, scope);
      return [
        ...(files && files.size > 0 ? [REVERT] : []),
        ...(files && files.size > 0 && discardTracked ? [DISCARD_CHANGES_TRACKED] : []),
        ...pr,
      ];
    },

    /*
     * Run one.
     *
     * Everything about *whether* this is allowed happened before the call: the
     * host checked the id against what `operations` offered for this scope and
     * the target against the operation's scopes. What is left is the doing,
     * and saying what git said when it did not work.
     */
    invoke: async ({ dir, session, scope, operationId, target, subject, meta, base, github, changeWords, conversation }) => {
      if (operationId === 'accept-changes') {
        if (scope !== WORKING_SET) throw new Error('Accept Changes is offered on the Working Set only.');
        if (target === undefined) throw new Error('Accept Changes takes a file or a range.');
        return acceptChanges(dir, session, target);
      }
      if (operationId === 'discard-changes' && scope === WORKING_SET) {
        if (target === undefined) throw new Error('Discard Changes takes a file or a range.');
        return discardChanges(dir, session, target);
      }
      if (operationId === 'discard-changes' && scope.startsWith('turn/')) {
        if (target === undefined) throw new Error('Discard Changes takes a file.');
        // Offered on a chat's latest turn alone, so an older one is refused
        // where a client asks for it anyway.
        if (!latestTurn(session, scope)) throw new Error('Discard Changes undoes only the latest turn of a chat.');
        return discardTurn(dir, session, scope.slice('turn/'.length), target);
      }
      if (operationId === 'discard-changes' && (scope === 'session' || chatOfScope(scope) !== undefined)) {
        if (target === undefined) throw new Error('Discard Changes takes a file.');
        return discardSession(dir, session, scope, target);
      }
      if (operationId === 'list-base-branches') {
        const answer = await baseCandidates(dir);
        return {
          followUp: {
            content: {
              uri: `data:application/json,${encodeURIComponent(JSON.stringify(answer))}`,
              contentType: 'application/json',
            },
          },
        };
      }
      if (operationId === 'set-base-branch') {
        /*
         * The chosen ref, under the reference client's own key. A ref the
         * picker could not have offered is refused, and the store keeps the
         * base it had: the list is the whole of what a client may set.
         */
        const ref = meta?.['vscode.baseBranchRef'];
        if (typeof ref !== 'string' || ref === '') throw new OperationError('Select a base branch.', INVALID_PARAMS);
        const { refs } = await baseCandidates(dir);
        if (!refs.includes(ref)) throw new OperationError(`Branch Changes cannot compare against '${ref}'.`, INVALID_PARAMS);
        return { baseBranchRef: ref };
      }
      if (operationId === 'checkout') return checkout(dir, meta ?? {});
      if (operationId === 'prepare-pull-request' || operationId === 'create-pr') {
        if (github === undefined) throw new Error('This directory has no GitHub remote to open a pull request on.');
        return pullRequest(dir, operationId, subject, meta ?? {}, base, github, changeWords, conversation);
      }
      if (operationId === 'commit') {
        /*
         * The paths a commit on one file takes: the file, and the path a renamed
         * file came from, so git records one rename rather than an add and a
         * delete. None is the whole changeset.
         */
        let only: string[] | undefined;
        if (target !== undefined) {
          const path = await pathIn(dir, target.resource);
          if (path === undefined) throw new Error('That file is not in this directory.');
          if (path === '.') throw new Error('That operation takes one file, not a folder.');
          const row = (await look(dir))?.files.find((one) => one.id === uriOf(`${dir}/${path}`));
          const from = row?.edit.before?.uri;
          only = from !== undefined && from !== row?.id
            ? [relative(dir, fileURLToPath(from)), path]
            : [path];
        }
        /*
         * The message, under this host's own key.
         *
         * The protocol has no field for it, so it travels in `_meta` - the bag
         * the reference client already puts a pull request's arguments in.
         * `message` is the person's own words, which win in every mode; with
         * none, the setting says where the words come from.
         */
        const sent = meta?.['ahpd.commit'];
        const asked = typeof sent === 'object' && sent !== null
          ? sent as Record<string, unknown>
          : undefined;
        const typed = typeof asked?.message === 'string' ? asked.message.trim() : '';
        const words = await wordsFor('commit', changeWords, { dir, text: typed, subject, conversation });
        const message = asMessage(words);
        /*
         * What is staged is the selection, and `add -A` is the fallback.
         *
         * A person stages in git, and a commit that also swept in the working
         * tree would commit something other than what they chose. `-A` is kept
         * for the empty index, because there the changeset the person is
         * looking at is the only thing that says what a commit should take,
         * untracked files included.
         */
        if (only !== undefined) {
          /*
           * One file, as the working tree has it, and nothing else the index holds.
           *
           * `--only` commits the named paths and leaves the rest of the index
           * staged. It does not know an untracked file, so the paths that are on
           * disk are added first; a path that is gone is not, because `add`
           * refuses a path it finds nowhere, and `--only` records it as deleted.
           */
          const present: string[] = [];
          for (const path of only) {
            if (await lstat(join(dir, path)).then(() => true, () => false)) present.push(path);
          }
          if (present.length > 0) {
            const added = await run(dir, ['add', '--', ...present]);
            if (!added.ok) throw new Error(`Could not stage: ${added.err}`);
          }
        } else if (!await indexHolds(dir)) {
          const added = await run(dir, ['add', '-A']);
          if (!added.ok) throw new Error(`Could not stage: ${added.err}`);
        }
        const done = await run(dir, only === undefined
          ? ['commit', '-m', message]
          : ['commit', '--only', '-m', message, '--', ...only]);
        if (!done.ok) throw new Error(`Could not commit: ${done.err || done.out.trim()}`);
        const at = (await git(dir, ['rev-parse', '--short', 'HEAD']))?.trim();
        // The subject line, because the rest of the message is a body a row
        // cannot hold - the same first line `git log --oneline` would show.
        const subject_ = message.split('\n')[0] ?? message;
        const why = words.fellBack === undefined ? '' : ` - ${words.fellBack}`;
        return { message: at ? `Committed ${at}: ${subject_}${why}` : `Committed: ${subject_}${why}` };
      }

      // No target is the whole changeset, which is every change under the directory.
      const whole = target === undefined;
      const path = whole ? '.' : await pathIn(dir, target.resource);
      // Refused rather than clamped: a target outside this directory is a
      // client asking to write somewhere this changeset is not about.
      if (path === undefined) throw new Error('That file is not in this directory.');
      const folder = path === '.';
      const named = whole ? 'every change' : folder ? 'the folder' : path;
      const at = folder ? dir : join(dir, path);
      // The two undos below act on one file, and a folder is a different act
      // than either of them means. The whole changeset is a discard of its own.
      if (folder && !whole && (operationId === 'discard' || operationId === 'discard-changes' || operationId === 'revert')) {
        throw new Error('That operation takes one file, not a folder.');
      }

      if ((operationId === 'discard' || operationId === 'discard-changes') && whole) {
        /*
         * Every tracked change back to HEAD, then every untracked file removed.
         *
         * A repository with no commit is refused: there every file is new, and
         * putting the tree back to nothing would delete all of it. `restore`
         * fails on a directory that holds only untracked files, because no path
         * under it is known to git, and that failure leaves nothing for it to
         * do. `clean` removes the files of a directory git does not track and
         * then fails to remove the directory itself, so it is judged by what is
         * left.
         */
        if (await git(dir, ['rev-parse', '--verify', '--quiet', 'HEAD']) === undefined) {
          throw new Error('Nothing to discard to: this repository has no commit yet.');
        }
        const back = await run(dir, ['restore', '--staged', '--worktree', '--source=HEAD', '--', '.']);
        if (!back.ok && !/did not match/.test(back.err)) throw new Error(`Could not discard: ${back.err || back.out.trim()}`);
        const cleaned = await run(dir, ['clean', '-f', '--', '.']);
        const left = cleaned.ok ? '' : await git(dir, ['ls-files', '--others', '--exclude-standard', '--', '.']);
        if (left !== '') throw new Error(`Could not discard: ${cleaned.err || cleaned.out.trim()}`);
        return { message: 'Discarded every change' };
      }

      if (operationId === 'discard' || operationId === 'discard-changes') {
        /*
         * Tracked and untracked are different undos.
         *
         * A file git knows goes back to HEAD; a file it does not was never
         * anywhere else, so putting it back means removing it. `restore` will
         * not do the second - it fails on a pathspec it has no record of - so
         * the failure is the signal to try the other one.
         *
         * A file inside a submodule is that repository's, not this one's: git
         * does not walk into a gitlink, so the same undo runs there, under the
         * path the file has inside it.
         */
        const undo = await submoduleAt(dir, path) ?? { dir, path };
        const back = await run(undo.dir, ['restore', '--staged', '--worktree', '--source=HEAD', '--', undo.path]);
        if (!back.ok) {
          const cleaned = await run(undo.dir, ['clean', '-f', '--', undo.path]);
          if (!cleaned.ok) throw new Error(`Could not discard: ${back.err || cleaned.err}`);
        }
        return { message: `Discarded ${named}` };
      }

      if (operationId === 'revert') {
        const sides = capturedFor(session, scope)?.get(at);
        if (!sides) throw new Error('This changeset does not hold that file.');
        /*
         * No `before` is a file the turn created, and putting a creation back
         * means it should not be there.
         *
         * Empty counts as none, which is the same reading `rowsOf` gives when
         * it decides whether to draw a `before` side at all - one rule, so a
         * row that shows as a creation reverts as one.
         */
        // And the agent is told what was undone of its edits, as its file.
        if (sides.before === undefined || sides.before === '') {
          await rm(at, { force: true });
          return { message: `Removed ${named}, which this changeset created`, discarded: [{ resource: uriOf(at), deleted: true }] };
        }
        await writeFile(at, sides.before, 'utf8');
        return { message: `Reverted ${named}`, discarded: [{ resource: uriOf(at), deleted: false }] };
      }

      if (operationId === 'stage') {
        const added = await run(dir, ['add', '-A', '--', path]);
        if (!added.ok) throw new Error(`Could not stage: ${added.err || added.out.trim()}`);
        return { message: `Staged ${named}` };
      }

      if (operationId === 'unstage') {
        /*
         * A repository with no commit yet has no `HEAD` for `restore --staged`
         * to read, and taking an entry out of the index there is `rm --cached`.
         */
        const noCommit = await git(dir, ['rev-parse', '--verify', '--quiet', 'HEAD']) === undefined;
        const done = noCommit
          ? await run(dir, ['rm', '--cached', '-r', '-q', '--', path])
          : await run(dir, ['restore', '--staged', '--', path]);
        if (!done.ok) throw new Error(`Could not unstage: ${done.err || done.out.trim()}`);
        return { message: `Unstaged ${named}` };
      }

      throw new Error(`No operation called ${operationId}`);
    },

    refresh: async (dir) => {
      const found = await look(dir);
      const before = treeSignature(held.get(dir));
      if (!found) {
        if (!held.has(dir)) return false;
        held.delete(dir);
        return true;
      }
      held.set(dir, found);
      return treeSignature(found) !== before;
    },

    /*
     * What git writes outside the host: the index, HEAD and the branch's ref.
     *
     * A person stages, commits, checks out or resets in a program this host is
     * not, and none of it comes through the host. The git directory is watched
     * rather than the files themselves because git replaces the index by
     * rename: a watch on the file would be watching an inode nothing writes
     * again. A linked worktree keeps its index and HEAD in its own git
     * directory and its refs in the common one, so each is watched where it
     * lives. Non-recursive handles, one per directory.
     */
    watch: (dir, onChange) => {
      let closed = false;
      let stop: (() => void) | undefined;
      const ready = (async () => {
        const found = await git(dir, ['rev-parse', '--absolute-git-dir']);
        if (found === undefined || found === '' || closed) return;
        const gitDir = found.trim();
        const common = (await git(dir, ['rev-parse', '--path-format=absolute', '--git-common-dir']))
          ?.trim() || gitDir;

        let timer: ReturnType<typeof setTimeout> | undefined;
        const fire = () => {
          if (timer !== undefined) clearTimeout(timer);
          // One `git add` writes the index more than once, and a commit writes
          // both files, so the events are coalesced before anything runs git.
          timer = setTimeout(() => {
            timer = undefined;
            if (!closed) onChange();
          }, 150);
        };

        const handles: FSWatcher[] = [];
        /**
         * One directory watched, through the shared debounce.
         *
         * `wanted` says which names there are worth a re-read; `onName` is told
         * every name before that, which is where a moved `HEAD` is caught.
         */
        const opened = (
          at: string,
          wanted: (name: string | null) => boolean,
          onName?: (name: string) => void,
        ): FSWatcher | undefined => {
          if (closed) return undefined;
          let watcher: FSWatcher;
          try {
            watcher = watch(at, (_event, name) => {
              if (name !== null) onName?.(name);
              if (wanted(name)) fire();
            });
          }
          catch {
            // A directory this process may not watch: the other triggers still
            // work, and a watcher is an extra rather than the answer.
            return undefined;
          }
          handles.push(watcher);
          /*
           * A failed watcher takes its own handle and anything it queued with
           * it. The other directories stay watched, and an `error` with no
           * listener on an `FSWatcher` ends the process instead.
           */
          watcher.on('error', () => {
            if (timer !== undefined) clearTimeout(timer);
            timer = undefined;
            watcher.close();
            const held = handles.indexOf(watcher);
            if (held >= 0) handles.splice(held, 1);
            if (watcher === refWatcher) {
              refWatcher = undefined;
              refDir = undefined;
            }
          });
          return watcher;
        };

        /** The checked-out branch, as `refs/heads/...`, or nothing when detached. */
        const branchOf = async (): Promise<string | undefined> => {
          const said = await git(dir, ['symbolic-ref', '-q', 'HEAD']);
          const branch = said?.trim();
          return branch === undefined || branch === '' ? undefined : branch;
        };

        /*
         * The branch's own ref, watched where the ref lives.
         *
         * A ref moves without the index or `HEAD` being written - a soft reset,
         * or a commit from another program - and the loose ref file is then the
         * only thing that says the uncommitted changeset moved.
         */
        let refDir: string | undefined;
        let refWatcher: FSWatcher | undefined;
        const watchRef = async (): Promise<void> => {
          const branch = await branchOf();
          const at = branch === undefined ? undefined : dirname(join(common, branch));
          if (at === refDir) return;
          refDir = at;
          if (refWatcher !== undefined) {
            refWatcher.close();
            const held = handles.indexOf(refWatcher);
            if (held >= 0) handles.splice(held, 1);
          }
          refWatcher = undefined;
          if (branch === undefined || at === undefined) return;
          const name = basename(branch);
          refWatcher = opened(at, (event) => event === null || event === name);
        };

        // The index and HEAD; `packed-refs` joins them only where it lives in
        // this same directory, since a worktree keeps it in the common one.
        opened(gitDir, (name) => name === null || name === 'index' || name === 'HEAD'
          || (common === gitDir && name === 'packed-refs'),
        (name) => { if (name === 'HEAD') void watchRef(); });
        if (common !== gitDir) {
          opened(common, (name) => name === null || name === 'packed-refs');
        }
        await watchRef();

        const shut = (): void => {
          closed = true;
          if (timer !== undefined) clearTimeout(timer);
          timer = undefined;
          for (const held of handles) held.close();
        };
        stop = shut;
        if (closed) stop();
      })().catch(() => {});
      return Object.assign(() => {
        closed = true;
        stop?.();
      }, { ready });
    },

    /*
     * The whole working tree, while a turn runs and the host is told to watch
     * rather than poll.
     *
     * A command an agent runs writes files this host hears nothing about, and
     * a recursive watch is the other way to read them before the turn ends.
     * The host's own checkpoints sit under `.git/refs/agents` and change no
     * file a changeset lists, so an event there is dropped before the debounce
     * rather than after it.
     * https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentHostFileMonitorService.ts#L22
     */
    watchTree: (dir, onChange) => {
      let closed = false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      /*
       * VS Code's own list of what a working-tree watch leaves out, which
       * includes the host's checkpoints under `.git/refs/agents`. `.git` and
       * `.git/refs` themselves are left out too: on Windows a recursive watch
       * also reports the folder that holds a new entry, so a checkpoint would
       * otherwise arrive as a change of `.git/refs`, and a real ref's change
       * still arrives as its own file.
       * https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentHostFileMonitorService.ts#L17-L28
       */
      const leftOut = (name: string | null): boolean => {
        if (name === null) return false;
        const parts = name.split(/[\\/]/u);
        const last = parts[parts.length - 1] ?? '';
        if (last.includes('.watchman-cookie-')) return true;
        const at = parts.indexOf('.git');
        if (at < 0) return false;
        const inner = parts.slice(at + 1);
        if (inner.length === 0) return true;
        if (['lfs', 'logs', 'objects', 'subtree-cache'].includes(inner[0] ?? '')) return true;
        if (inner[0] === 'refs' && (inner.length === 1 || inner[1] === 'agents')) return true;
        return last.endsWith('.lock') || last === 'FETCH_HEAD' || inner.includes('fsmonitor--daemon');
      };
      let watcher: FSWatcher;
      try {
        // `fs.watch` reports a missing folder asynchronously on Linux, where a
        // watch that fails must answer `undefined`, so the folder is read first.
        if (!statSync(dir).isDirectory()) return undefined;
        watcher = watch(dir, { recursive: true }, (_event, name) => {
          if (closed || leftOut(typeof name === 'string' ? name : null)) return;
          // A command writes many files and the system reports each write more
          // than once, so a folder is read again once its events go quiet, as
          // the Git-directory watch coalesces them.
          if (timer !== undefined) clearTimeout(timer);
          timer = setTimeout(() => {
            timer = undefined;
            if (!closed) onChange();
          }, 150);
        });
      }
      catch {
        // A tree this process may not watch: the host reads it again when the
        // turn ends, and tries the watch again at the next turn's start or end.
        return undefined;
      }
      /*
       * A failed watcher takes its handle and the read it queued, as the
       * Git-directory watch does; an `error` with no listener would end the
       * process instead.
       */
      watcher.on('error', () => {
        closed = true;
        if (timer !== undefined) clearTimeout(timer);
        timer = undefined;
        watcher.close();
      });
      return () => {
        closed = true;
        if (timer !== undefined) clearTimeout(timer);
        timer = undefined;
        watcher.close();
      };
    },
  };
}
