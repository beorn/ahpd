/*
 * Discard Changes: undoing what the agent wrote since the last keep.
 *
 * Only the agent's hunks are reversed, on the file as it is now, so a line the
 * person added stays and a hunk already accepted stays. A hunk a later change
 * overlaps is refused rather than taken with it. A file the session created
 * goes, and the agent is told on its next turn.
 * https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/workbench/contrib/sessions/providers/agentHost/AGENT_HOST_SESSIONS_PROVIDER.md#L146-L150
 */

import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createHost } from '../src/host.js';
import { uriOf } from '../src/resources/fileuri.js';
import { gitChanges } from '../src/sessions/changes.js';
import { memorySessions } from '../src/sessions/sessions.js';
import type { Agent } from '../src/types/agent.js';
import type { ChangesetFile, ChangesetOperationTarget, ChangesetSource } from '../src/types/changes.js';
import type { Peer } from '../src/types/rpc.js';
import { echo } from '../../../examples/echo/agent.js';
import { clearFolder } from '../../../tools/holders.ts';

let made: string[] = [];
afterEach(() => {
  for (const dir of made) clearFolder(dir);
  made = [];
});

const folder = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'ahpd-discard-'));
  made.push(dir);
  return dir;
};

/** One turn's edit of one file, as the host captures it. */
const observed = async (source: ChangesetSource, dir: string, session: string, path: string, turn: string, before: string, after: string): Promise<void> => {
  await source.observe?.(dir, session, turn, path, 'before', before);
  await source.observe?.(dir, session, turn, path, 'after', after);
};

const rowOf = async (source: ChangesetSource, dir: string, session = 's1'): Promise<ChangesetFile | undefined> =>
  (await source.state(dir, session, 'working-set'))?.files[0];

const needed = async (source: ChangesetSource, dir: string, session = 's1'): Promise<ChangesetFile> => {
  const row = await rowOf(source, dir, session);
  if (row === undefined) throw new Error('The Working Set has no row.');
  return row;
};

const nonceOf = (row: ChangesetFile): string => {
  if (row.nonce === undefined) throw new Error('The row has no nonce.');
  return row.nonce;
};

const invoke = async (
  source: ChangesetSource,
  dir: string,
  operationId: 'accept-changes' | 'discard-changes',
  target: ChangesetOperationTarget,
  session = 's1',
): Promise<Awaited<ReturnType<NonNullable<ChangesetSource['invoke']>>> | undefined> =>
  source.invoke?.({ dir, session, scope: 'working-set', operationId, target });

/** The source keeps its no-git contents in this store, as the host wires it. */
const storesIn = (source: ChangesetSource, store: ReturnType<typeof memorySessions>): void => {
  source.useKeeps?.({
    read: (session) => store.keeps?.(session),
    write: (session, value) => store.setKeeps?.(session, value),
  });
};

/** A client that hears nothing but answers every request. */
const listening = (): Peer => ({
  send: () => {},
  notify: () => {},
  request: async () => ({}),
  answered: () => {},
  close: () => {},
});

const settle = async (times = 20): Promise<void> => {
  for (let i = 0; i < times; i++) await new Promise((resolve) => { setTimeout(resolve, 0); });
};

describe('discarding a file', () => {
  it('keeps the line the person added after the agent\'s edit', async () => {
    const dir = folder();
    const path = join(dir, 'a.ts');
    writeFileSync(path, 'one\ntwo\nthree\n');
    const source = gitChanges();
    storesIn(source, memorySessions());
    await observed(source, dir, 's1', path, 't1', 'one\ntwo\n', 'one\nTWO\n');
    // The person appends a line, without the agent seeing it.
    writeFileSync(path, 'one\nTWO\nperson\n');

    const row = await needed(source, dir);
    expect(row.edit.diff).toEqual({ added: 1, removed: 1 });
    const done = await invoke(source, dir, 'discard-changes', { kind: 'resource', resource: uriOf(path), nonce: nonceOf(row) });

    expect(readFileSync(path, 'utf8')).toBe('one\ntwo\nperson\n');
    expect(done?.discarded).toEqual([{ resource: uriOf(path), deleted: false }]);
    expect((await source.state(dir, 's1', 'working-set'))?.files).toEqual([]);
  });

  it('keeps an accepted hunk and undoes the one after it', async () => {
    const dir = folder();
    const path = join(dir, 'a.ts');
    const before = 'one\ntwo\nthree\nfour\nfive\n';
    const after = 'one\nTWO\nthree\nFOUR\nfive\n';
    writeFileSync(path, after);
    const source = gitChanges();
    storesIn(source, memorySessions());
    await observed(source, dir, 's1', path, 't1', before, after);

    const row = await needed(source, dir);
    await invoke(source, dir, 'accept-changes', {
      kind: 'range', resource: uriOf(path), nonce: nonceOf(row), side: 'after',
      range: { startLine: 2, endLine: 2 },
    });
    expect(readFileSync(path, 'utf8')).toBe(after);

    const rest = await needed(source, dir);
    expect(rest.edit.diff).toEqual({ added: 1, removed: 1 });
    await invoke(source, dir, 'discard-changes', { kind: 'resource', resource: uriOf(path), nonce: nonceOf(rest) });

    // The first hunk was kept, so only the second one goes.
    expect(readFileSync(path, 'utf8')).toBe('one\nTWO\nthree\nfour\nfive\n');
    expect((await source.state(dir, 's1', 'working-set'))?.files).toEqual([]);
  });

  it('undoes only the hunks a range touches', async () => {
    const dir = folder();
    const path = join(dir, 'a.ts');
    const before = 'one\ntwo\nthree\nfour\nfive\n';
    const after = 'one\nTWO\nthree\nFOUR\nfive\n';
    writeFileSync(path, after);
    const source = gitChanges();
    storesIn(source, memorySessions());
    await observed(source, dir, 's1', path, 't1', before, after);

    const row = await needed(source, dir);
    const done = await invoke(source, dir, 'discard-changes', {
      kind: 'range', resource: uriOf(path), nonce: nonceOf(row), side: 'after',
      range: { startLine: 4, endLine: 4 },
    });

    expect(readFileSync(path, 'utf8')).toBe('one\nTWO\nthree\nfour\nfive\n');
    expect(done?.discarded?.[0]?.lines).toEqual({ startLineNumber: 4, endLineNumberExclusive: 5 });
    // The first hunk is still the agent's, so it stays listed against the
    // baseline the range did not touch.
    const rest = await needed(source, dir);
    expect(rest.edit.diff).toEqual({ added: 1, removed: 1 });
    expect((await source.state(dir, 's1', 'working-set'))?.files).toHaveLength(1);
  });
});

describe('a file the session created', () => {
  it('is removed, and the agent is told on its next turn', async () => {
    const dir = folder();
    const path = join(dir, 'made.ts');
    writeFileSync(path, 'made\n');
    const source = gitChanges();
    await observed(source, dir, 'one', path, 't1', '', 'made\n');

    const told: string[][] = [];
    const plain = echo({ path: dir, pace: 0 });
    const agent: Agent = {
      ...plain,
      create: (start) => {
        const session = plain.create(start);
        return {
          ...session,
          sendMessage: (turnId, text, from, attachments, options) => {
            told.push(options?.instructions?.() ?? []);
            return session.sendMessage(turnId, text, from, attachments, options);
          },
        };
      },
    };
    const host = createHost({ path: dir, agents: [agent], changes: source });
    try {
      const client = host.accept(listening());
      await client.handle({ method: 'initialize', params: { clientId: 'one', protocolVersions: ['0.9.0'], initialSubscriptions: ['ahp-root://'] } });
      await client.handle({ method: 'createSession', params: { channel: 'ahp-session:/one', provider: 'echo' } });
      const session = await client.handle({ method: 'subscribe', params: { channel: 'ahp-session:/one' } }) as { snapshot: { state: { defaultChat: string } } };
      const chatUri = session.snapshot.state.defaultChat;
      const channel = 'ahp-session:/one/changeset/working-set';
      const row = await needed(source, dir, 'one');

      await client.handle({
        method: 'invokeChangesetOperation',
        params: { channel, operationId: 'discard-changes', target: { kind: 'resource', resource: uriOf(path), nonce: nonceOf(row) } },
      });
      expect(existsSync(path)).toBe(false);

      await client.handle({
        method: 'dispatchAction',
        params: { channel: chatUri, action: { type: 'chat/turnStarted', turnId: 't1', startedAt: new Date().toISOString(), message: { origin: { kind: 'user' }, text: 'go' } } },
      });
      await settle();
      expect(told.flat()).toContain(`The user undid your creation of ${path}, so the file no longer exists. Don't create it again unless the user asks you to.`);
    }
    finally {
      await host.close();
    }
  });
});

describe('a stale target', () => {
  it('is refused with the changes as they are now', async () => {
    const dir = folder();
    const path = join(dir, 'a.ts');
    writeFileSync(path, 'after\n');
    const source = gitChanges();
    await observed(source, dir, 'one', path, 't1', 'before\n', 'after\n');
    const host = createHost({ path: dir, agents: [echo({ path: dir, pace: 0 })], changes: source });
    try {
      const client = host.accept(listening());
      await client.handle({ method: 'initialize', params: { clientId: 'one', protocolVersions: ['0.9.0'], initialSubscriptions: ['ahp-root://'] } });
      await client.handle({ method: 'createSession', params: { channel: 'ahp-session:/one', provider: 'echo' } });
      const channel = 'ahp-session:/one/changeset/working-set';
      const row = await needed(source, dir, 'one');

      // The file moved after the row was read, so the nonce the client holds
      // is no longer the row's.
      writeFileSync(path, 'after, more\n');
      const refused = await client.handle({
        method: 'invokeChangesetOperation',
        params: { channel, operationId: 'discard-changes', target: { kind: 'resource', resource: uriOf(path), nonce: nonceOf(row) } },
      }).then(() => undefined, (error: { code: number }) => error);
      expect(refused?.code).toBe(-32011);
      expect(readFileSync(path, 'utf8')).toBe('after, more\n');
    }
    finally {
      await host.close();
    }
  });
});
