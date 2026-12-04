/**
 * The artifact integration ledger, in one file between starts.
 *
 * The daemon's `ArtifactIntegrationStorage`, written as VS Code's host writes
 * its own: a temporary file at 0600, synced, renamed over the ledger, and its
 * folder synced.
 * https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/artifactIntegrations/node/artifactIntegrationStorage.ts#L27-L71
 */

import { promises as fs } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { dirname } from 'node:path';
import { ArtifactStorageCommitError, reason } from '@ahpd/sdk';
import type { ArtifactIntegrationStorage } from '@ahpd/sdk';

/** What this storage is built over. */
export interface FileArtifactLedgerStorageOptions {
  /** The file the ledger is written to and read from. */
  file: string;
  /** Somewhere to say that the file could not be read, once. */
  onProblem?(message: string): void;
  /** The file system calls, so a test can fail one. */
  fileSystem?: Pick<typeof fs, 'readFile' | 'mkdir' | 'open' | 'rename' | 'unlink'>;
}

export function fileArtifactLedgerStorage(options: FileArtifactLedgerStorageOptions): ArtifactIntegrationStorage {
  const fileSystem = options.fileSystem ?? fs;
  const path = options.file;
  let told = false;
  return {
    resource: path,
    async read() {
      try {
        return await fileSystem.readFile(path, 'utf8');
      }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
        // Said once, and the file is left as it is: nothing here writes over what it could not read.
        if (!told) {
          told = true;
          options.onProblem?.(`Could not read ${path}: ${reason(error)}`);
        }
        throw error;
      }
    },
    async write(text) {
      await fileSystem.mkdir(dirname(path), { recursive: true });
      const temporary = `${path}.${randomUUID()}.tmp`;
      let renamed = false;
      try {
        const handle = await fileSystem.open(temporary, 'wx', 0o600);
        try {
          await handle.writeFile(text, 'utf8');
          await handle.sync();
        }
        finally {
          await handle.close();
        }
        await fileSystem.rename(temporary, path);
        renamed = true;
        // A folder cannot be synced on Windows.
        if (process.platform !== 'win32') {
          const directory = await fileSystem.open(dirname(path), 'r');
          try { await directory.sync(); }
          finally { await directory.close(); }
        }
      }
      catch (error) {
        if (renamed) throw new ArtifactStorageCommitError(error);
        try { await fileSystem.unlink(temporary); }
        catch (cleanup) {
          if ((cleanup as NodeJS.ErrnoException).code !== 'ENOENT') throw new AggregateError([error, cleanup], 'Artifact ledger write and temporary-file cleanup failed');
        }
        throw error;
      }
    },
  };
}
