/*
 * The Working Set: the agent's edits that the person has not kept yet.
 *
 * The rows come from the sides captured as the tools ran. A file's baseline
 * holds everything that is not the agent's edit - the file before the first
 * unkept edit, with whatever the person changed since folded in - so a row
 * shows the agent's hunks and only those.
 * https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/changesetUri.ts#L77-L81
 */

import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { uriOf } from '../src/resources/fileuri.js';
import { gitChanges } from '../src/sessions/changes.js';
import type { ChangesetSource } from '../src/types/changes.js';
import { clearFolder } from '../../../tools/holders.ts';

let made: string[] = [];
afterEach(() => {
  for (const dir of made) clearFolder(dir);
  made = [];
});

/** A folder to run in, which is not a repository: the Working Set is not git's. */
const folder = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'ahpd-working-'));
  made.push(dir);
  return dir;
};

/** One turn's edit of one file, as the host captures it. */
const edited = async (
  source: ChangesetSource,
  dir: string,
  path: string,
  turn: string,
  before: string,
  after: string,
): Promise<void> => {
  await source.observe?.(dir, 's1', turn, path, 'before', before);
  await source.observe?.(dir, 's1', turn, path, 'after', after);
};

/** The text a captured side names. */
const side = async (source: ChangesetSource, uri: string | undefined): Promise<string | undefined> =>
  uri === undefined ? undefined : (await source.read?.(uri))?.data;

describe('the Working Set', () => {
  it('lists a file the agent edited, with the agent\'s change only', async () => {
    const dir = folder();
    const path = join(dir, 'a.ts');
    writeFileSync(path, 'base, changed\n');
    const source = gitChanges();
    await edited(source, dir, path, 't1', 'base\n', 'base, changed\n');

    expect(source.scopes(dir, 's1').map((scope) => scope.id)).toContain('working-set');
    const state = await source.state(dir, 's1', 'working-set');
    expect(state?.files).toHaveLength(1);
    const row = state?.files[0];
    expect(row?.id).toBe(uriOf(path));
    expect(row?.nonce).toEqual(expect.any(String));
    expect(row?.edit.diff).toEqual({ added: 1, removed: 1 });
    expect(await side(source, row?.edit.before?.content.uri)).toBe('base\n');
    expect(await side(source, row?.edit.after?.content.uri)).toBe('base, changed\n');
  });

  it('does not list a line the person added after the agent\'s edit', async () => {
    const dir = folder();
    const path = join(dir, 'a.ts');
    const before = 'one\ntwo\nthree\n';
    const after = 'one\nTWO\nthree\n';
    // The person appended a line to the file the agent had left.
    writeFileSync(path, `${after}person\n`);
    const source = gitChanges();
    await edited(source, dir, path, 't1', before, after);

    const row = (await source.state(dir, 's1', 'working-set'))?.files[0];
    // The person's line is in the baseline and in the file, so the row does
    // not count it: only the agent's changed line is in the difference.
    expect(row?.edit.diff).toEqual({ added: 1, removed: 1 });
    expect(await side(source, row?.edit.before?.content.uri)).toBe('one\ntwo\nthree\nperson\n');
    expect(await side(source, row?.edit.after?.content.uri)).toBe('one\nTWO\nthree\nperson\n');
  });

  it('lists one row when a file\'s edits name it two ways', async () => {
    const dir = folder();
    const path = join(dir, 'a.ts');
    writeFileSync(path, 'agent\nmore\n');
    const source = gitChanges();
    await edited(source, dir, path, 't1', '', 'agent\n');
    await edited(source, dir, `${dir}/./a.ts`, 't2', 'agent\n', 'agent\nmore\n');

    const state = await source.state(dir, 's1', 'working-set');
    expect(state?.files.map((file) => file.id)).toEqual([uriOf(path)]);
    expect(state?.files[0]?.edit.diff).toEqual({ added: 2, removed: 0 });
  });
});
