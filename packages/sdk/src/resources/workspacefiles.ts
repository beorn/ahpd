/** The files under a working directory, listed by ripgrep, or by git where ripgrep is not installed. */

import { spawn } from 'node:child_process';
import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import { join } from 'node:path';
import type { WorkspaceFiles, WorkspaceFilesResult } from '../types/host.js';

/** Maximum number of files cached per working directory. */
const MAX_FILES = 50_000;

/** TTL for a cached file list before we re-enumerate. */
const CACHE_TTL_MS = 30_000;

/** Maximum number of concurrent ripgrep enumerations across all callers. */
const MAX_CONCURRENT_ENUMERATIONS = 4;

interface CacheEntry {
  readonly promise: Promise<WorkspaceFilesResult>;
  expiresAt?: number;
}

/** The git listing a folder falls back to where `rg` is not installed: tracked files, and untracked ones that `.gitignore` does not name. */
const GIT_ARGS = ['ls-files', '-z', '--cached', '--others', '--exclude-standard'];

/** How a person fixes a missing `rg`, as `ahpd doctor` says it. */
const RG_FIX = 'install ripgrep (sudo apt install ripgrep, brew install ripgrep, or winget install BurntSushi.ripgrep.MSVC) or set ripgrepPath in the daemon configuration';

/** Whether a failure is a program that is not there. */
const isMissing = (err: unknown): boolean => (err as { code?: unknown } | null)?.code === 'ENOENT';

/**
 * The files under a working directory, listed by ripgrep, as a host's
 * `WorkspaceFiles`.
 *
 * VS Code's agent host's `AgentHostWorkspaceFiles`, with its arguments, its
 * limits and its cache: `rg --files --hidden --no-require-git --follow
 * --no-config --glob !.git` in the directory, so `.gitignore` and `.ignore`
 * files are honoured, symlinks followed and a person's own `~/.ripgreprc`
 * changes nothing; 50 000 files at most, past which the list says it is
 * truncated; a directory's list shared by every call while it runs and kept 30
 * seconds after; four listings at once at most. VS Code hands its listing a
 * cancellation token, which a completion here has no form of.
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/agentHostWorkspaceFiles.ts
 *
 * Where `rg` is not installed, a folder inside a git work tree is listed by
 * `git ls-files --cached --others --exclude-standard`, which honours
 * `.gitignore` as `rg` does, in the same shape and under the same limits. Any
 * other folder then fails, with an error that names the fix.
 *
 * Deliberately not part of `createHost`: it spawns `rg`, which is a binary
 * rather than a runtime API and may not be installed at all, as `gitBranches`
 * spawns `git`. `command` is the binary, `rg` on the path where none is named;
 * VS Code's own is the one its `@vscode/ripgrep` dependency ships.
 *
 * ```ts
 * createHost({ path, agents: [claude({ paths })], workspaceFiles: ripgrepFiles() });
 * ```
 */
export function ripgrepFiles(command = 'rg'): WorkspaceFiles {
  const cache = new Map<string, CacheEntry>();
  /** Active ripgrep child processes, killed on close. */
  const activeChildren = new Set<ChildProcessWithoutNullStreams>();
  let isDisposed = false;

  /*
   * VS Code's `Limiter` of its enumerations: one more waits until one running
   * ends.
   * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/agentHostWorkspaceFiles.ts#L22-L25
   */
  let running = 0;
  const waiting: (() => void)[] = [];
  const limited = async (work: () => Promise<WorkspaceFilesResult>): Promise<WorkspaceFilesResult> => {
    if (running >= MAX_CONCURRENT_ENUMERATIONS) await new Promise<void>((go) => { waiting.push(go); });
    running += 1;
    try {
      return await work();
    }
    finally {
      running -= 1;
      waiting.shift()?.();
    }
  };

  /**
   * One program listing the files of a directory, a path to each line.
   * `separator` ends a path and `okCodes` are the exits that are an answer.
   */
  const run = (
    program: string,
    args: readonly string[],
    workingDirectory: string,
    separator: string,
    okCodes: readonly number[],
  ): Promise<WorkspaceFilesResult> =>
    new Promise<WorkspaceFilesResult>((resolve, reject) => {
      /** A path without the carriage return a Windows `rg` ends its lines with. */
      const trimmed = (line: string): string => (separator === '\n' ? line.replace(/\r$/, '') : line);
      let child: ChildProcessWithoutNullStreams;
      try {
        child = spawn(program, args, { cwd: workingDirectory });
      }
      catch (err) {
        reject(err);
        return;
      }
      activeChildren.add(child);

      const results: string[] = [];
      let buffer = '';
      let errors = '';
      let limitHit = false;
      let settled = false;

      const finish = (files: string[], error?: Error): void => {
        if (settled) {
          return;
        }
        settled = true;
        activeChildren.delete(child);
        if (error) {
          reject(error);
        } else {
          resolve({ files, isTruncated: limitHit });
        }
      };

      child.stdout.setEncoding('utf8');
      child.stdout.on('data', (chunk: string) => {
        if (limitHit) {
          return;
        }
        buffer += chunk;
        let newlineIndex: number;
        while ((newlineIndex = buffer.indexOf(separator)) >= 0) {
          const line = trimmed(buffer.slice(0, newlineIndex));
          buffer = buffer.slice(newlineIndex + 1);
          if (!line) {
            continue;
          }
          results.push(join(workingDirectory, line));
          if (results.length >= MAX_FILES) {
            limitHit = true;
            try {
              child.kill();
            }
            catch {
              // ignore
            }
            break;
          }
        }
      });

      child.stderr.setEncoding('utf8');
      child.stderr.on('data', (chunk: string) => {
        // Read, so the program never blocks on a full pipe, and kept for the error.
        if (errors.length < 1000) errors += chunk;
      });

      child.on('error', (err) => {
        if (isDisposed) {
          finish([]);
          return;
        }
        finish([], err);
      });

      child.on('close', (code) => {
        if (isDisposed) {
          finish([]);
          return;
        }
        // Flush any trailing line still in the buffer.
        if (!limitHit && buffer.length > 0) {
          const line = trimmed(buffer);
          if (line) {
            results.push(join(workingDirectory, line));
          }
          buffer = '';
        }
        if (!limitHit && (code === null || !okCodes.includes(code))) {
          finish([], Object.assign(
            new Error(`${program === command ? 'ripgrep' : program} exited with code ${code ?? 'unknown'} while enumerating ${workingDirectory}`),
            { stderr: errors.trim() },
          ));
          return;
        }
        finish(results);
      });
    });

  /** A listing by ripgrep, or by git where ripgrep is not there. */
  const enumerate = async (workingDirectory: string): Promise<WorkspaceFilesResult> => {
    // Mirror the workbench's `ripgrepFileSearch.ts` invocation: pass
    // `--no-config` so a user's global `~/.ripgreprc` cannot change
    // enumeration results (or enable preprocessors etc.).
    const args = ['--files', '--hidden', '--no-require-git', '--follow', '--no-config', '--glob', '!.git'];
    try {
      return await run(command, args, workingDirectory, '\n', [0, 1]);
    }
    catch (err) {
      if (!isMissing(err) || isDisposed) throw err;
      try {
        return await run('git', GIT_ARGS, workingDirectory, '\0', [0]);
      }
      catch (gitErr) {
        const why = isMissing(gitErr) ? 'git is not installed either' : `it is not a git folder${(gitErr as { stderr?: string }).stderr ? ` (${(gitErr as { stderr: string }).stderr.split('\n')[0] ?? ''})` : ''}`;
        throw Object.assign(
          new Error(`@ cannot list the files of ${workingDirectory}: ${command} is not installed and ${why}; ${RG_FIX}`),
          { code: 'ENOENT', cause: err },
        );
      }
    }
  };

  return {
    getFiles: (workingDirectory) => {
      const now = Date.now();
      const existing = cache.get(workingDirectory);
      if (existing && (existing.expiresAt === undefined || existing.expiresAt > now)) {
        return existing.promise;
      }
      const shared = limited(() => (isDisposed ? Promise.resolve({ files: [], isTruncated: false }) : enumerate(workingDirectory)));
      const entry: CacheEntry = { promise: shared };
      cache.set(workingDirectory, entry);
      shared.then(() => {
        if (cache.get(workingDirectory) === entry) {
          entry.expiresAt = Date.now() + CACHE_TTL_MS;
        }
      }, () => {
        if (cache.get(workingDirectory) === entry) {
          cache.delete(workingDirectory);
        }
      });
      return shared;
    },
    close: () => {
      isDisposed = true;
      for (const child of activeChildren) {
        try {
          child.kill();
        }
        catch {
          // ignore
        }
      }
      activeChildren.clear();
      cache.clear();
    },
  };
}
