import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ripgrepFiles } from '../src/resources/workspacefiles.js';
import { fileCompletions } from '../src/host/filecompletions.js';
import { gitSync } from '../../../tools/git.ts';
import { clearFolder } from '../../../tools/holders.ts';

/*
 * VS Code's listing of a working directory, driven against a stand-in for
 * ripgrep that prints the files it is told to and writes down how it was run:
 * the arguments VS Code passes, the directory it runs in, the lines read back
 * as paths, and the listing calls share for 30 seconds.
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/agentHostWorkspaceFiles.ts#L83-L238
 */

let made: string[] = [];
afterEach(() => {
  for (const dir of made) clearFolder(dir);
  made = [];
});

const folder = (): string => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'ahpd-rg-')));
  made.push(dir);
  return dir;
};

/** A stand-in for ripgrep that prints `lines` and writes down each run, as its directory and its arguments. */
const standIn = (lines: string[]): { command: string; runs: () => string[][] } => {
  const dir = folder();
  const log = join(dir, 'runs.jsonl');
  const command = join(dir, 'rg');
  writeFileSync(command, [
    `#!${process.execPath}`,
    `require('node:fs').appendFileSync(${JSON.stringify(log)}, JSON.stringify([process.cwd(), ...process.argv.slice(2)]) + '\\n');`,
    `process.stdout.write(${JSON.stringify(lines.join('\n'))});`,
    '',
  ].join('\n'));
  chmodSync(command, 0o755);
  const runs = (): string[][] => {
    try {
      return readFileSync(log, 'utf8').split('\n').filter((one) => one !== '').map((one) => JSON.parse(one) as string[]);
    }
    catch {
      return [];
    }
  };
  return { command, runs };
};

// A script with a shebang is what stands in for ripgrep, and Windows runs none.
describe.skipIf(process.platform === 'win32')('a listing by ripgrep', () => {
  it('lists the files ripgrep prints, run in the directory with VS Code\'s arguments', async () => {
    const work = folder();
    const rg = standIn(['a.txt', 'src/b.ts']);
    const listed = await ripgrepFiles(rg.command).getFiles(work);
    expect(listed).toEqual({ files: [join(work, 'a.txt'), join(work, 'src', 'b.ts')], isTruncated: false });
    expect(rg.runs()).toEqual([[work, '--files', '--hidden', '--no-require-git', '--follow', '--no-config', '--glob', '!.git']]);
  });

  it('shares one listing between the calls of the 30 seconds after it', async () => {
    const work = folder();
    const rg = standIn(['a.txt']);
    const files = ripgrepFiles(rg.command);
    const [one, two] = await Promise.all([files.getFiles(work), files.getFiles(work)]);
    await files.getFiles(work);
    expect(one).toEqual(two);
    expect(rg.runs()).toHaveLength(1);
  });

  it('lists nothing once it is closed', async () => {
    const work = folder();
    const rg = standIn(['a.txt']);
    const files = ripgrepFiles(rg.command);
    files.close?.();
    expect(await files.getFiles(work)).toEqual({ files: [], isTruncated: false });
    expect(rg.runs()).toEqual([]);
  });
});

it('fails a listing where the binary is not there, and tries again at the next call', async () => {
  const work = folder();
  const files = ripgrepFiles(join(work, 'no-such-rg'));
  await expect(files.getFiles(work)).rejects.toMatchObject({ code: 'ENOENT' });
  await expect(files.getFiles(work)).rejects.toMatchObject({ code: 'ENOENT' });
});

describe('without rg on the path', () => {
  const git = (cwd: string, ...args: string[]): void => {
    gitSync(['-c', 'user.email=t@t', '-c', 'user.name=t', ...args], { cwd });
  };

  it('lists the tracked and untracked files of a git folder and skips the ignored', async () => {
    const work = folder();
    git(work, 'init', '-q');
    mkdirSync(join(work, 'src'));
    writeFileSync(join(work, '.gitignore'), 'ignored.txt\n');
    writeFileSync(join(work, 'tracked.txt'), '');
    writeFileSync(join(work, 'src', 'new.ts'), '');
    writeFileSync(join(work, 'ignored.txt'), '');
    git(work, 'add', 'tracked.txt');
    const listed = await ripgrepFiles(join(work, 'no-such-rg')).getFiles(work);
    expect(listed.isTruncated).toBe(false);
    expect([...listed.files].sort()).toEqual([join(work, '.gitignore'), join(work, 'src', 'new.ts'), join(work, 'tracked.txt')].sort());
  });

  it('fails a folder that is not a git repository with the fix, and logs it once', async () => {
    const work = folder();
    const files = ripgrepFiles(join(work, 'no-such-rg'));
    await expect(files.getFiles(work)).rejects.toThrow(/ripgrepPath/u);
    await expect(files.getFiles(work)).rejects.toThrow(/install ripgrep/u);
    const log = vi.fn();
    const at = { token: '', triggerChar: '@', rangeStart: 0, rangeEnd: 1 };
    await fileCompletions([work], at, files, log);
    await fileCompletions([work], at, files, log);
    expect(log).toHaveBeenCalledTimes(1);
    expect(log.mock.calls[0]?.[0]).toContain('ripgrepPath');
  });
});
