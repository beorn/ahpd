import { describe, expect, it } from 'vitest';
import { worktreeAddFailure } from '../src/repo/worktrees.js';

/*
 * The plain message a known `git worktree add` failure gets, so a person reads
 * why in words rather than git's whole stderr.
 */

const longPath = (): string => process.platform === 'win32'
  ? 'A file path in the worktree is too long for Windows. If the full path is longer than 260 characters, run `git config --global core.longpaths true` to allow long paths in Git. If a file or folder name is longer than 255 characters, shorten it in the repository.'
  : 'A file path in the worktree is too long for the file system.';

describe('a known worktree add failure', () => {
  it('says a path is too long, in either spelling and any case', () => {
    expect(worktreeAddFailure("fatal: could not create work tree dir '/x/y': File name too long")).toBe(longPath());
    expect(worktreeAddFailure('fatal: FILENAME TOO LONG')).toBe(longPath());
  });

  it('says git-lfs is missing', () => {
    expect(worktreeAddFailure('git-lfs: command not found\nfatal: data.bin: smudge filter lfs failed'))
      .toBe("The repository uses Git LFS, but Git LFS isn't installed or can't be found on the PATH.");
  });

  it('names the lock file in the way', () => {
    expect(worktreeAddFailure("fatal: Unable to create '/repo/.git/index.lock': File exists"))
      .toBe("Another Git process is using the repository. If no Git process is running, delete the lock file '/repo/.git/index.lock'.");
  });

  it('answers nothing for a failure it does not know, so the stderr is thrown as it is', () => {
    expect(worktreeAddFailure('fatal: a branch named x already exists')).toBeUndefined();
  });
});
