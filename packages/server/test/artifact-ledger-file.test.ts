/*
 * The ledger's file, as VS Code's storage tests have it.
 * https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/artifactIntegrations/test/node/artifactIntegrationStorage.test.ts
 */

import { promises as fs, mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { ArtifactStorageCommitError } from '@ahpd/sdk';
import { fileArtifactLedgerStorage } from '../src/artifactledgerstore.js';
import { clearFolder } from '../../../tools/holders.ts';
import { posix } from '../../../tools/posix.ts';

let dir: string;
let file: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ahpd-artifact-ledger-'));
  file = join(dir, 'artifact-integrations.json');
});
afterEach(() => { clearFolder(dir); });

it('a failure before the rename leaves the file and the state unchanged', async () => {
  const storage = fileArtifactLedgerStorage({ file });
  await storage.write('first');
  const failing = fileArtifactLedgerStorage({
    file,
    fileSystem: { ...fs, rename: () => Promise.reject(new Error('rename refused')) },
  });
  await expect(failing.write('second')).rejects.toThrow('rename refused');
  expect(readFileSync(file, 'utf8')).toBe('first');
  expect(readdirSync(dir)).toEqual(['artifact-integrations.json']);
});

// Only the folder's sync follows the rename, and Windows has no such sync.
it.skipIf(!posix)('a failure after the rename is a commit error', async () => {
  let opens = 0;
  const failing = fileArtifactLedgerStorage({
    file,
    // The folder's sync is the second open, and the one that fails.
    fileSystem: { ...fs, open: (async (...args: Parameters<typeof fs.open>) => {
      opens++;
      if (opens === 2) throw new Error('sync refused');
      return fs.open(...args);
    }) as typeof fs.open },
  });
  await expect(failing.write('text')).rejects.toBeInstanceOf(ArtifactStorageCommitError);
  expect(readFileSync(file, 'utf8')).toBe('text');
});

// A file mode is POSIX by nature: Windows has none to read.
it.skipIf(!posix)('the storage writes the file at 0600 and leaves no temporary file', async () => {
  await fileArtifactLedgerStorage({ file }).write('{}');
  expect(statSync(file).mode & 0o777).toBe(0o600);
  expect(readdirSync(dir)).toEqual(['artifact-integrations.json']);
});

it('a missing file reads as nothing, and a write makes its folder', async () => {
  const nested = join(dir, 'a', 'b', 'artifact-integrations.json');
  const storage = fileArtifactLedgerStorage({ file: nested });
  expect(await storage.read()).toBeUndefined();
  await storage.write('x');
  expect(await storage.read()).toBe('x');
});

it('the storage reports an unreadable file once and leaves it', async () => {
  // A folder where the file belongs cannot be read as one.
  mkdirSync(file);
  writeFileSync(join(file, 'inside'), 'kept');
  const problems: string[] = [];
  const storage = fileArtifactLedgerStorage({ file, onProblem: (message) => problems.push(message) });
  await expect(storage.read()).rejects.toThrow();
  await expect(storage.read()).rejects.toThrow();
  expect(problems).toHaveLength(1);
  expect(problems[0]).toContain(file);
  expect(readFileSync(join(file, 'inside'), 'utf8')).toBe('kept');
});
