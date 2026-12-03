import { readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';

/*
 * The processes still working in folders a case is about to remove.
 *
 * A process a case started by a port, or one its child started, is not a child
 * the case holds, and a `SIGKILL` of the child does not end it. Each of them
 * was told its folder through its environment - `HOME`, `XDG_STATE_HOME`,
 * `DOCKER_FAKE_STATE` - so a process whose environment names a path in one of
 * the folders is one that can still write there. Read from `/proc`, and from
 * the marks a fake CLI leaves under `MARKS` while it runs, which name the path
 * it writes, so a holder is found where there is no `/proc` too.
 */

/** Where a fake CLI keeps its mark while it runs: a file named by its pid, holding the path it writes. */
const MARKS = join(tmpdir(), 'ahpd-test-holders');

/** Whether `value` is `folder` or a path inside it. */
const inside = (value: string, folder: string): boolean => value === folder || value.startsWith(folder + sep);

/** The pids whose mark names a path in one of `folders`. */
const marked = (folders: readonly string[]): number[] => {
  let marks: string[];
  try { marks = readdirSync(MARKS).filter((one) => /^\d+$/u.test(one)); }
  catch { return []; }
  return marks.flatMap((pid) => {
    if (Number(pid) === process.pid) return [];
    // A call ended by `SIGKILL` leaves its mark behind, so a mark is only a
    // holder while its pid is alive, and a dead one's mark goes.
    try { process.kill(Number(pid), 0); }
    catch {
      try { rmSync(join(MARKS, pid), { force: true }); }
      catch { /* gone already */ }
      return [];
    }
    try {
      const path = readFileSync(join(MARKS, pid), 'utf8');
      return folders.some((folder) => inside(path, folder)) ? [Number(pid)] : [];
    }
    catch { return []; }
  });
};

/** The pids whose environment, or whose mark, names a path in one of `folders`, this process left out. */
export const holders = (folders: readonly string[]): number[] => {
  let pids: string[];
  try { pids = readdirSync('/proc').filter((one) => /^\d+$/u.test(one)); }
  catch { return marked(folders); }
  return [...new Set([...marked(folders), ...pids.flatMap((pid) => {
    if (Number(pid) === process.pid) return [];
    try {
      const values = readFileSync(`/proc/${pid}/environ`, 'utf8').split('\0').map((entry) => entry.slice(entry.indexOf('=') + 1));
      return values.some((value) => folders.some((folder) => inside(value, folder))) ? [Number(pid)] : [];
    }
    catch { return []; }
  })])];
};

/** `SIGKILL` every holder of `folders`, until none is left or `ms` has passed. */
export const endHolders = async (folders: readonly string[], ms = 5_000): Promise<void> => {
  const end = Date.now() + ms;
  for (let left = holders(folders); left.length > 0 && Date.now() < end; left = holders(folders)) {
    for (const pid of left) {
      try { process.kill(pid, 'SIGKILL'); }
      catch { /* gone already */ }
    }
    await new Promise((done) => { setTimeout(done, 50); });
  }
};

/** Wait `ms` without yielding, so a synchronous teardown can wait too. */
const pause = (ms: number): void => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); };

/** The errors of a folder another process still has open, which a later try can get past. */
const BUSY = new Set(['EBUSY', 'EPERM', 'ENOTEMPTY']);

/** Remove a folder and all it holds, once. */
const removeOnce = (folder: string): void => { rmSync(folder, { recursive: true, force: true }); };

/**
 * Remove `folder` and all it holds, trying again while another process still
 * lets go of it.
 *
 * Windows refuses to remove a folder that a process has open with `EBUSY`, and
 * Node's synchronous `rm` throws that at once whatever `maxRetries` says. So an
 * `EBUSY`, `EPERM` or `ENOTEMPTY` is tried again here, after a pause that starts
 * at 50 ms and doubles, until `ms` has passed. The pause does not yield: a
 * handle this process holds cannot close during it, and only another process's
 * is waited out.
 *
 * A removal that still fails names the tries and the time waited, what is left
 * in the folder, how long ago each file was last written, and the holders still
 * seen, so a failure on a runner says which file and which process held it.
 * `about` adds what a caller knows of a file it left, such as the last calls a
 * fake CLI recorded there. `remove` is the removal itself, for a case.
 */
export const removeFolder = (
  folder: string,
  about?: (path: string) => string | undefined,
  { remove = removeOnce, ms = 5_000 }: { remove?: (folder: string) => void; ms?: number } = {},
): void => {
  const began = Date.now();
  let tries = 0;
  let wait = 50;
  for (;;) {
    tries += 1;
    try {
      remove(folder);
      return;
    }
    catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      const left = ms - (Date.now() - began);
      if (code !== undefined && BUSY.has(code) && left > 0) {
        pause(Math.min(wait, left));
        wait *= 2;
        continue;
      }
      let rest: string[] = [];
      try { rest = readdirSync(folder, { recursive: true }).map(String); }
      catch { /* the folder is gone after all */ }
      const described = rest.map((one) => {
        const path = join(folder, one);
        let age = '';
        try { age = ` written ${String(Math.round(Date.now() - statSync(path).mtimeMs))}ms ago`; }
        catch { /* gone since the listing */ }
        let more: string | undefined;
        try { more = about?.(path); }
        catch { /* nothing to add */ }
        return `${one}${age}${more === undefined ? '' : ` (${more})`}`;
      });
      const shown = described.length > 20 ? [...described.slice(0, 20), `and ${String(described.length - 20)} more`] : described;
      const seen = holders([folder]);
      const tried = `${String(tries)} ${tries === 1 ? 'try' : 'tries'} in ${String(Date.now() - began)}ms`;
      throw new Error(
        `${error instanceof Error ? error.message : String(error)}, after ${tried}. Still in it: ${shown.join(', ') || 'nothing'}. Holders: ${seen.join(', ') || 'none'}.`,
        { cause: error },
      );
    }
  }
};


/** `SIGKILL` every holder of `folders`, until none is left or `ms` has passed, without yielding. */
export const endHoldersNow = (folders: readonly string[], ms = 5_000): void => {
  const end = Date.now() + ms;
  for (let left = holders(folders); left.length > 0 && Date.now() < end; left = holders(folders)) {
    for (const pid of left) {
      try { process.kill(pid, 'SIGKILL'); }
      catch { /* gone already */ }
    }
    pause(50);
  }
};

/**
 * Clear a temp folder a case made: end every process still working in it,
 * then remove it, trying again while Windows finishes releasing a file. One
 * synchronous call, so any teardown takes it in place of `rmSync`.
 */
export const clearFolder = (folder: string, about?: (path: string) => string | undefined): void => {
  endHoldersNow([folder]);
  removeFolder(folder, about);
};

/**
 * Clear a temp folder a case made, as {@link clearFolder} does, but awaited:
 * it yields between its tries, so a handle this process is still closing, such
 * as a child's pipe or a watcher the case started, can let go of the folder.
 * The synchronous one waits without yielding and cannot outlast such a handle.
 * A folder still held after `ms` fails with {@link removeFolder}'s account.
 */
export const clearFolderSoon = async (
  folder: string,
  about?: (path: string) => string | undefined,
  ms = 5_000,
): Promise<void> => {
  await endHolders([folder]);
  const end = Date.now() + ms;
  let wait = 50;
  for (;;) {
    try {
      removeOnce(folder);
      return;
    }
    catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      const left = end - Date.now();
      if (code === undefined || !BUSY.has(code) || left <= 0) break;
      await new Promise((done) => { setTimeout(done, Math.min(wait, left)); });
      wait *= 2;
    }
  }
  // One last try, which names what is left and who holds it when it fails.
  removeFolder(folder, about, { ms: 0 });
};
