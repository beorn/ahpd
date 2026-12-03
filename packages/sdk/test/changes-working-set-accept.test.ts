/*
 * Accept Changes: keeping what the agent wrote.
 *
 * A file target keeps the whole file; a range target keeps the hunks the
 * range touches and leaves the rest listed. The kept content is what a later
 * edit and a discard compare against, so it is written down - under the
 * session's own git ref beside the checkpoints, or on the session's row when
 * the folder has no git - and it outlives the host that read it.
 * https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentHostAcceptChangesOperationProvider.ts#L28-L39
 */

import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createHost } from '../src/host.js';
import { fileResources } from '../src/resources/resources.js';
import { uriOf } from '../src/resources/fileuri.js';
import { gitChanges } from '../src/sessions/changes.js';
import { keptTreeOf } from '../src/sessions/checkpoints.js';
import { memorySessions } from '../src/sessions/sessions.js';
import { BASELINE_TURN } from '../src/types/changes.js';
import type { ChangesetFile, ChangesetOperationTarget, ChangesetSource } from '../src/types/changes.js';
import type { Peer } from '../src/types/rpc.js';
import { echo } from '../../../examples/echo/agent.js';
import { gitSync } from '../../../tools/git.ts';
import { clearFolder } from '../../../tools/holders.ts';

let made: string[] = [];
afterEach(() => {
  for (const dir of made) clearFolder(dir);
  made = [];
});

const folder = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'ahpd-accept-'));
  made.push(dir);
  return dir;
};

const runIn = (dir: string, ...args: string[]): void => { gitSync(['-C', dir, ...args]); };

/** A repository with one commit on `main`. */
const repository = (): string => {
  const dir = folder();
  runIn(dir, 'init', '-q', '-b', 'main');
  runIn(dir, 'config', 'user.email', 'test@example.com');
  runIn(dir, 'config', 'user.name', 'Test');
  writeFileSync(join(dir, 'base.txt'), 'base\n');
  runIn(dir, 'add', '-A');
  runIn(dir, 'commit', '-q', '-m', 'base');
  return dir;
};

const observed = async (source: ChangesetSource, dir: string, path: string, turn: string, before: string, after: string): Promise<void> => {
  await source.observe?.(dir, 's1', turn, path, 'before', before);
  await source.observe?.(dir, 's1', turn, path, 'after', after);
};

const rowOf = async (source: ChangesetSource, dir: string): Promise<ChangesetFile | undefined> =>
  (await source.state(dir, 's1', 'working-set'))?.files[0];

const needed = async (source: ChangesetSource, dir: string): Promise<ChangesetFile> => {
  const row = await rowOf(source, dir);
  if (row === undefined) throw new Error('The Working Set has no row.');
  return row;
};

const nonceOf = (row: ChangesetFile): string => {
  if (row.nonce === undefined) throw new Error('The row has no nonce.');
  return row.nonce;
};

const side = async (source: ChangesetSource, uri: string | undefined): Promise<string | undefined> =>
  uri === undefined ? undefined : (await source.read?.(uri))?.data;

const accept = async (source: ChangesetSource, dir: string, target: ChangesetOperationTarget): Promise<void> => {
  await source.invoke?.({ dir, session: 's1', scope: 'working-set', operationId: 'accept-changes', target });
};

/** The source keeps its no-git contents in this store, as the host wires it. */
const storesIn = (source: ChangesetSource, store: ReturnType<typeof memorySessions>): void => {
  source.useKeeps?.({
    read: (session) => store.keeps?.(session),
    write: (session, value) => store.setKeeps?.(session, value),
  });
};

describe('accepting a file', () => {
  it('takes it out of the Working Set, and it comes back when the agent edits it again', async () => {
    const dir = folder();
    const path = join(dir, 'a.ts');
    writeFileSync(path, 'after\n');
    const source = gitChanges();
    storesIn(source, memorySessions());
    await observed(source, dir, path, 't1', 'before\n', 'after\n');

    const row = await needed(source, dir);
    expect(row.id).toBe(uriOf(path));
    await accept(source, dir, { kind: 'resource', resource: uriOf(path), nonce: nonceOf(row) });
    expect((await source.state(dir, 's1', 'working-set'))?.files).toEqual([]);
    // Accepting keeps the content; it does not write the file.
    expect(readFileSync(path, 'utf8')).toBe('after\n');

    writeFileSync(path, 'after, more\n');
    await observed(source, dir, path, 't2', 'after\n', 'after, more\n');
    const again = await rowOf(source, dir);
    expect(again?.edit.diff).toEqual({ added: 1, removed: 1 });
    expect(await side(source, again?.edit.before?.content.uri)).toBe('after\n');
  });

  it('keeps one hunk of a range and leaves the other listed', async () => {
    const dir = folder();
    const path = join(dir, 'a.ts');
    const before = 'one\ntwo\nthree\nfour\nfive\n';
    const after = 'one\nTWO\nthree\nFOUR\nfive\n';
    writeFileSync(path, after);
    const source = gitChanges();
    const store = memorySessions();
    storesIn(source, store);
    await observed(source, dir, path, 't1', before, after);

    const row = await needed(source, dir);
    expect(row.edit.diff).toEqual({ added: 2, removed: 2 });
    // The second hunk is the one on line 4.
    await accept(source, dir, {
      kind: 'range', resource: uriOf(path), nonce: nonceOf(row), side: 'after',
      range: { startLine: 2, endLine: 2 },
    });

    const rest = await rowOf(source, dir);
    expect(rest?.edit.diff).toEqual({ added: 1, removed: 1 });
    expect(await side(source, rest?.edit.before?.content.uri)).toBe('one\nTWO\nthree\nfour\nfive\n');
    expect(await side(source, rest?.edit.after?.content.uri)).toBe(after);
    // Accepting kept the hunk; the file on disk still has both edits.
    expect(readFileSync(path, 'utf8')).toBe(after);
    expect(store.keeps?.('s1')).toEqual({ 'a.ts': 'one\nTWO\nthree\nfour\nfive\n' });
  });
});

describe('a keep that outlives the host', () => {
  it('stays the Working Set\'s baseline after a new host on the same repository', async () => {
    const dir = repository();
    const path = join(dir, 'a.ts');
    writeFileSync(path, 'one\ntwo\n');
    const source = gitChanges();
    await source.checkpoint?.(dir, 's1', BASELINE_TURN);
    writeFileSync(path, 'one\nTWO\n');
    await observed(source, dir, path, 't1', 'one\ntwo\n', 'one\nTWO\n');
    await source.checkpoint?.(dir, 's1', 't1');

    const row = await needed(source, dir);
    expect(row.edit.diff).toEqual({ added: 1, removed: 1 });
    await accept(source, dir, { kind: 'resource', resource: uriOf(path), nonce: nonceOf(row) });
    expect((await source.state(dir, 's1', 'working-set'))?.files).toEqual([]);

    // A new host has no captured sides. The accepted text is still in the repository.
    const again = gitChanges();
    expect((await again.state(dir, 's1', 'working-set'))?.files).toEqual([]);
    expect(await keptTreeOf(dir, 's1')).toEqual(new Map([['a.ts', 'one\nTWO\n']]));
    expect(readFileSync(path, 'utf8')).toBe('one\nTWO\n');
  });

  it('is stored on the session\'s row where there is no git, and goes with the session', async () => {
    const dir = folder();
    const first = join(dir, 'a.ts');
    const second = join(dir, 'b.ts');
    const store = memorySessions();
    const source = gitChanges();
    storesIn(source, store);
    writeFileSync(first, 'agent\n');
    await observed(source, dir, first, 't1', '', 'agent\n');
    const row = await needed(source, dir);
    await accept(source, dir, { kind: 'resource', resource: uriOf(first), nonce: nonceOf(row) });
    expect(store.keeps?.('s1')).toEqual({ 'a.ts': 'agent\n' });

    // A new host with the same store reads the first keep, and writes the
    // next one beside it rather than over it.
    const again = gitChanges();
    storesIn(again, store);
    writeFileSync(second, 'agent b\n');
    await observed(again, dir, second, 't2', '', 'agent b\n');
    const other = await needed(again, dir);
    await accept(again, dir, { kind: 'resource', resource: uriOf(second), nonce: nonceOf(other) });
    expect(store.keeps?.('s1')).toEqual({ 'a.ts': 'agent\n', 'b.ts': 'agent b\n' });

    // The row is the session's, so a session that is gone takes its keeps.
    store.forget('s1');
    expect(store.keeps?.('s1')).toBeUndefined();
  });
});

/** A client that hears nothing but answers every request. */
const listening = (): Peer => ({
  send: () => {},
  notify: () => {},
  request: async () => ({}),
  answered: () => {},
  close: () => {},
});

describe('a stale target', () => {
  it('is refused with the changes as they are now', async () => {
    const dir = folder();
    const path = join(dir, 'a.ts');
    writeFileSync(path, 'after\n');
    const source = gitChanges();
    await observed(source, dir, path, 't1', 'before\n', 'after\n');
    const host = createHost({ path: dir, agents: [echo({ path: dir, pace: 0 })], resources: fileResources(), changes: source });
    try {
      const client = host.accept(listening());
      await client.handle({ method: 'initialize', params: { clientId: 'one', protocolVersions: ['0.9.0'], initialSubscriptions: ['ahp-root://'] } });
      await client.handle({ method: 'createSession', params: { channel: 'ahp-session:/s1', provider: 'echo' } });
      const channel = 'ahp-session:/s1/changeset/working-set';
      // The nonce is the source's, so the row the client was shown can be
      // read from the source; only the refusal has to come from the host.
      const found = (await source.state(dir, 's1', 'working-set'))?.files.find((file) => file.id === uriOf(path));
      if (found === undefined) throw new Error('The Working Set has no row.');
      const row = found;
      expect(row.nonce).toEqual(expect.any(String));

      // The person changed the file after the row was shown, so the nonce
      // the client holds is no longer the row's.
      writeFileSync(path, 'after, more\n');
      const refused = await client.handle({
        method: 'invokeChangesetOperation',
        params: { channel, operationId: 'accept-changes', target: { kind: 'resource', resource: uriOf(path), nonce: row.nonce } },
      }).then(() => undefined, (error: { code: number }) => error);
      expect(refused?.code).toBe(-32011);
    }
    finally {
      await host.close();
    }
  });
});
