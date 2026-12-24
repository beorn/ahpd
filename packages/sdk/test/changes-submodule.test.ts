import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { gitChanges } from '../src/sessions/changes.js';
import { uriOf } from '../src/resources/fileuri.js';
import { gitSync } from '../../../tools/git.ts';
import { clearFolder } from '../../../tools/holders.ts';

/*
 * A changed submodule lists the files changed inside it.
 *
 * Git reports a submodule as one entry, if at all, so a changeset that read
 * only the outer repository said `lib +0 -0` about a file somebody edited
 * inside it. The rows are the submodule's own, read from the commit the outer
 * repository records for it, and the operations on them run there.
 * https://github.com/microsoft/vscode/blob/db2dbefa9dbf/src/vs/platform/agentHost/node/agentHostGitService.ts#L889-L913
 */

let made: string[] = [];
afterEach(() => {
  for (const dir of made) clearFolder(dir);
  made = [];
});

/** One git command whose output nobody reads. */
const runIn = (dir: string, ...args: string[]): void => { gitSync(['-C', dir, ...args]); };

/** Git's own answer, for the assertions about the repository rather than the source. */
const gitIn = (dir: string, ...args: string[]): string => gitSync(['-C', dir, ...args]);

/**
 * A repository with a submodule checked out at `lib`.
 *
 * The submodule is a repository of its own, committed first, so the outer
 * repository records a commit of it and `HEAD:lib` is the baseline its rows
 * are read from.
 */
const repositoryWithSubmodule = (): string => {
  const root = mkdtempSync(join(tmpdir(), 'ahpd-submodule-'));
  made.push(root);
  const sub = join(root, 'sub');
  const dir = join(root, 'parent');
  mkdirSync(sub);
  mkdirSync(dir);
  runIn(sub, 'init', '-q', '-b', 'main');
  writeFileSync(join(sub, 'lib.txt'), 'lib\n');
  runIn(sub, 'add', '.');
  runIn(sub, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'sub');
  runIn(dir, 'init', '-q', '-b', 'main');
  writeFileSync(join(dir, 'README.md'), 'readme\n');
  runIn(dir, '-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', sub, 'lib');
  runIn(dir, 'add', '.');
  runIn(dir, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'init');
  return dir;
};

describe('a changed submodule', () => {
  it('lists the files changed inside it, with their line counts, instead of one row for it', async () => {
    const dir = repositoryWithSubmodule();
    writeFileSync(join(dir, 'lib', 'lib.txt'), 'lib\nedit\n');
    writeFileSync(join(dir, 'lib', 'new.txt'), 'new\n');

    const source = gitChanges();
    await source.refresh?.(dir);
    const state = await source.state(dir, 's1', 'uncommitted');
    const rows = new Map((state?.files ?? []).map((one) => [one.id, one]));

    // The gitlink itself is not a row: its files are.
    expect(rows.has(uriOf(join(dir, 'lib')))).toBe(false);
    expect(rows.get(uriOf(join(dir, 'lib', 'lib.txt')))?.edit.diff).toEqual({ added: 1, removed: 0 });
    expect(rows.get(uriOf(join(dir, 'lib', 'new.txt')))?.edit.diff).toEqual({ added: 1, removed: 0 });
    expect(rows.size).toBe(2);
  });

  it('discards a file inside the submodule there, not in the outer repository', async () => {
    const dir = repositoryWithSubmodule();
    writeFileSync(join(dir, 'lib', 'lib.txt'), 'lib\nedit\n');

    const source = gitChanges();
    await source.refresh?.(dir);
    const state = await source.state(dir, 's1', 'uncommitted');
    const resource = uriOf(join(dir, 'lib', 'lib.txt'));
    expect(state?.files.some((one) => one.id === resource)).toBe(true);

    if (source.invoke === undefined) throw new Error('gitChanges() no longer runs operations');
    await source.invoke({
      dir,
      session: 'ahp-session:/s',
      scope: 'uncommitted',
      operationId: 'discard-changes',
      target: { kind: 'resource', resource },
    });

    expect(gitIn(join(dir, 'lib'), 'status', '--porcelain')).toBe('');
  });

  it('writes a Session Changes checkpoint inside the submodule, where the edit was made', async () => {
    const dir = repositoryWithSubmodule();
    const source = gitChanges();
    await source.checkpoint?.(dir, 's1', '0');
    writeFileSync(join(dir, 'lib', 'lib.txt'), 'lib\nedit\n');
    await source.checkpoint?.(dir, 's1', '1');

    const state = await source.state(dir, 's1', 'session');
    const row = state?.files.find((one) => one.id === uriOf(join(dir, 'lib', 'lib.txt')));

    // The outer tree records the submodule as the same commit on both sides,
    // so the row can only come from the submodule's own checkpoint.
    expect(row?.edit.diff).toEqual({ added: 1, removed: 0 });

    writeFileSync(join(dir, 'lib', 'lib.txt'), 'lib\nedit\nagain\n');
    await source.checkpoint?.(dir, 's1', '2');
    const next = await source.state(dir, 's1', 'session');
    expect(next?.files.find((one) => one.id === row?.id)?.edit.diff).toEqual({ added: 2, removed: 0 });
    expect(gitIn(dir, 'for-each-ref', '--format=%(refname)', 'refs/agents/')).toBe('');
    expect(gitIn(join(dir, 'lib'), 'for-each-ref', '--format=%(refname)', 'refs/agents/')).toBe('');
  });

  it('reads a Branch Changes row from the commit the branch records for the submodule', async () => {
    const dir = repositoryWithSubmodule();
    runIn(dir, 'checkout', '-q', '-b', 'work');
    writeFileSync(join(dir, 'lib', 'lib.txt'), 'lib\nedit\n');

    const source = gitChanges();
    await source.refresh?.(dir);
    const state = await source.state(dir, 's1', 'branch', 'main');
    const row = state?.files.find((one) => one.id === uriOf(join(dir, 'lib', 'lib.txt')));

    expect(row?.edit.diff).toEqual({ added: 1, removed: 0 });
    // The `before` side is the submodule's own file at the recorded commit,
    // which is the commit its branch rows are measured from.
    const before = row?.edit.before?.content.uri;
    expect(before).toBeDefined();
    expect(await source.read?.(before as string)).toEqual({ data: 'lib\n', encoding: 'utf-8' });
  });
});
