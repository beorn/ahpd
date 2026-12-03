/*
 * Discard Changes on This Turn and on Session Changes: undoing the agent's
 * edits to a file, and nothing else.
 *
 * On This Turn only the turn's tracked hunks are reversed, on the file as it is
 * now, so a line the person added after the turn stays. On Session Changes
 * every turn's edits to the file go, newest first. The operation is offered on
 * the chat's latest turn alone, a hunk a later change overlaps is refused, a
 * file another chat of the session edited is refused, and a file the session
 * created is removed with its later changes.
 * https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/workbench/contrib/sessions/providers/agentHost/AGENT_HOST_SESSIONS_PROVIDER.md#L146-L148
 */

import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createHost } from '../src/host.js';
import { uriOf } from '../src/resources/fileuri.js';
import { gitChanges } from '../src/sessions/changes.js';
import type { Agent } from '../src/types/agent.js';
import { BASELINE_TURN } from '../src/types/changes.js';
import type { ChangesetSource } from '../src/types/changes.js';
import type { Peer } from '../src/types/rpc.js';
import { echo } from '../../../examples/echo/agent.js';
import { gitSync } from '../../../tools/git.ts';
import { clearFolder } from '../../../tools/holders.ts';

let made: string[] = [];
afterEach(() => {
  for (const dir of made) clearFolder(dir);
  made = [];
});

const runIn = (dir: string, ...args: string[]): void => { gitSync(['-C', dir, ...args]); };

/** A repository with one commit on `main`, which is what a turn's scope needs to be offered at all. */
const repository = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'ahpd-turn-discard-'));
  made.push(dir);
  runIn(dir, 'init', '-q', '-b', 'main');
  runIn(dir, 'config', 'user.email', 'test@example.com');
  runIn(dir, 'config', 'user.name', 'Test');
  writeFileSync(join(dir, 'base.txt'), 'base\n');
  runIn(dir, 'add', '-A');
  runIn(dir, 'commit', '-q', '-m', 'base');
  return dir;
};

/** One turn's edit of one file, as the host captures it. */
const observed = async (
  source: ChangesetSource,
  dir: string,
  session: string,
  path: string,
  turn: string,
  before: string,
  after: string,
  chat?: string,
): Promise<void> => {
  await source.observe?.(dir, session, turn, path, 'before', before, chat);
  await source.observe?.(dir, session, turn, path, 'after', after, chat);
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

/** The channel a client addresses one turn's changeset by. */
const turnChannel = (session: string, turn: string): string => `${session}/changeset/turn/${turn}`;

describe('discarding a turn\'s file', () => {
  it('keeps the line the person added after the turn\'s edit', async () => {
    const dir = repository();
    const path = join(dir, 'a.ts');
    writeFileSync(path, 'one\nTWO\nthree\n');
    const source = gitChanges();
    await source.refresh?.(dir);
    await observed(source, dir, 's1', path, 't1', 'one\ntwo\nthree\n', 'one\nTWO\nthree\n');
    // The person appends a line, without the agent seeing it.
    writeFileSync(path, 'one\nTWO\nthree\nperson\n');

    expect(source.operations?.(dir, 's1', 'turn/t1').map((one) => one.id)).toEqual(['revert', 'discard-changes']);
    const done = await source.invoke?.({
      dir, session: 's1', scope: 'turn/t1', operationId: 'discard-changes',
      target: { kind: 'resource', resource: uriOf(path) },
    });

    expect(readFileSync(path, 'utf8')).toBe('one\ntwo\nthree\nperson\n');
    expect(done?.discarded).toEqual([{ resource: uriOf(path), deleted: false }]);
    expect((await source.state(dir, 's1', 'turn/t1'))?.files).toEqual([]);
    expect((await source.state(dir, 's1', 'session'))?.files).toEqual([]);
  });

  it('does not offer the operation on an older turn', async () => {
    const dir = repository();
    const source = gitChanges();
    await source.refresh?.(dir);
    await observed(source, dir, 's1', join(dir, 'a.ts'), 't1', 'a\n', 'A\n');
    await observed(source, dir, 's1', join(dir, 'b.ts'), 't2', 'b\n', 'B\n');

    expect(source.operations?.(dir, 's1', 'turn/t1').map((one) => one.id)).toEqual(['revert']);
    expect(source.operations?.(dir, 's1', 'turn/t2').map((one) => one.id)).toEqual(['revert', 'discard-changes']);
  });

  it('refuses an older turn a client asks for anyway, and leaves its file', async () => {
    const dir = repository();
    const path = join(dir, 'a.ts');
    writeFileSync(path, 'A\n');
    const source = gitChanges();
    await source.refresh?.(dir);
    await observed(source, dir, 's1', path, 't1', 'a\n', 'A\n');
    await observed(source, dir, 's1', join(dir, 'b.ts'), 't2', 'b\n', 'B\n');

    await expect(source.invoke?.({
      dir, session: 's1', scope: 'turn/t1', operationId: 'discard-changes',
      target: { kind: 'resource', resource: uriOf(path) },
    })).rejects.toThrow('Discard Changes undoes only the latest turn of a chat.');
    expect(readFileSync(path, 'utf8')).toBe('A\n');
  });

  it('writes a tracked empty file back empty rather than removing it', async () => {
    const dir = repository();
    const path = join(dir, '__init__.py');
    writeFileSync(path, '');
    runIn(dir, 'add', '-A');
    runIn(dir, 'commit', '-q', '-m', 'empty');
    writeFileSync(path, 'agent\n');
    const source = gitChanges();
    await source.refresh?.(dir);
    await observed(source, dir, 's1', path, 't1', '', 'agent\n');

    const done = await source.invoke?.({
      dir, session: 's1', scope: 'turn/t1', operationId: 'discard-changes',
      target: { kind: 'resource', resource: uriOf(path) },
    });

    expect(existsSync(path)).toBe(true);
    expect(readFileSync(path, 'utf8')).toBe('');
    expect(done?.discarded).toEqual([{ resource: uriOf(path), deleted: false }]);
  });

  it('leaves Session Changes where the checkpoints still hold the turn', async () => {
    const dir = repository();
    const path = join(dir, 'a.ts');
    const source = gitChanges();
    await source.checkpoint?.(dir, 's1', BASELINE_TURN);
    await source.refresh?.(dir);
    writeFileSync(path, 'one\nTWO\nthree\n');
    await observed(source, dir, 's1', path, 't1', 'one\ntwo\nthree\n', 'one\nTWO\nthree\n');
    await source.checkpoint?.(dir, 's1', 't1');
    expect((await source.state(dir, 's1', 'session'))?.files.map((file) => file.id)).toEqual([uriOf(path)]);

    await source.invoke?.({
      dir, session: 's1', scope: 'turn/t1', operationId: 'discard-changes',
      target: { kind: 'resource', resource: uriOf(path) },
    });

    // The checkpoint still holds the turn, but the tracker says the file was
    // put back, so the session no longer changed it.
    expect(readFileSync(path, 'utf8')).toBe('one\ntwo\nthree\n');
    expect((await source.state(dir, 's1', 'session'))?.files).toEqual([]);
  });
});

describe('a turn\'s file the operation refuses', () => {
  it('is left untouched when a later change overlaps the agent\'s hunk', async () => {
    const dir = repository();
    const path = join(dir, 'a.ts');
    writeFileSync(path, 'one\nPERSON\nthree\n');
    const source = gitChanges();
    await source.refresh?.(dir);
    await observed(source, dir, 'one', path, 't1', 'one\ntwo\nthree\n', 'one\nTWO\nthree\n');
    const host = createHost({ path: dir, agents: [echo({ path: dir, pace: 0 })], changes: source });
    try {
      const client = host.accept(listening());
      await client.handle({ method: 'initialize', params: { clientId: 'one', protocolVersions: ['0.9.0'], initialSubscriptions: ['ahp-root://'] } });
      await client.handle({ method: 'createSession', params: { channel: 'ahp-session:/one', provider: 'echo' } });

      const refused = await client.handle({
        method: 'invokeChangesetOperation',
        params: {
          channel: turnChannel('ahp-session:/one', 't1'),
          operationId: 'discard-changes',
          target: { kind: 'resource', resource: uriOf(path) },
        },
      }).then(() => undefined, (error: { message?: string }) => error);

      expect(refused?.message).toContain('overlaps');
      expect(readFileSync(path, 'utf8')).toBe('one\nPERSON\nthree\n');
      expect((await source.state(dir, 'one', 'turn/t1'))?.files).toHaveLength(1);
    }
    finally {
      await host.close();
    }
  });

  it('is left untouched when another chat of the session also edited it', async () => {
    const dir = repository();
    const path = join(dir, 'a.ts');
    writeFileSync(path, 'one\nTWO\nthree\nfour\n');
    const source = gitChanges();
    await source.refresh?.(dir);
    const host = createHost({ path: dir, agents: [echo({ path: dir, pace: 0 })], changes: source });
    try {
      const client = host.accept(listening());
      await client.handle({ method: 'initialize', params: { clientId: 'one', protocolVersions: ['0.9.0'], initialSubscriptions: ['ahp-root://'] } });
      await client.handle({ method: 'createSession', params: { channel: 'ahp-session:/one', provider: 'echo' } });
      const peer = 'ahp-chat:/peer';
      await client.handle({ method: 'createChat', params: { channel: 'ahp-session:/one', chat: peer } });
      // The default chat and the peer both edited the file.
      await observed(source, dir, 'one', path, 't1', 'one\ntwo\nthree\nfour\n', 'one\nTWO\nthree\nfour\n');
      await observed(source, dir, 'one', path, 't2', 'one\nTWO\nthree\nfour\n', 'one\nTWO\nthree\nFOUR\n', 'peer');

      const refused = await client.handle({
        method: 'invokeChangesetOperation',
        params: {
          channel: turnChannel('ahp-session:/one', 't1'),
          operationId: 'discard-changes',
          target: { kind: 'resource', resource: uriOf(path) },
        },
      }).then(() => undefined, (error: { message?: string }) => error);

      expect(refused?.message).toContain('another chat');
      expect(readFileSync(path, 'utf8')).toBe('one\nTWO\nthree\nfour\n');
    }
    finally {
      await host.close();
    }
  });
});

describe('a file the turn created', () => {
  it('is removed, and the agent is told on its next turn', async () => {
    const dir = repository();
    const path = join(dir, 'made.ts');
    writeFileSync(path, 'made\n');
    const source = gitChanges();
    await source.refresh?.(dir);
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

      await client.handle({
        method: 'invokeChangesetOperation',
        params: {
          channel: turnChannel('ahp-session:/one', 't1'),
          operationId: 'discard-changes',
          target: { kind: 'resource', resource: uriOf(path) },
        },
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

describe('discarding a file on Session Changes', () => {
  it('undoes every turn\'s edit, newest first, and keeps the line the person added between them', async () => {
    const dir = repository();
    const path = join(dir, 'a.ts');
    const source = gitChanges();
    await source.refresh?.(dir);
    await observed(source, dir, 's1', path, 't1', 'one\nthree\n', 'one\nA\nthree\n');
    // The person appends a line between the two turns, and the second turn
    // finds it there.
    writeFileSync(path, 'one\nA\nthree\nperson\n');
    await observed(source, dir, 's1', path, 't2', 'one\nA\nthree\nperson\n', 'one\nA\nB\nthree\nperson\n');
    writeFileSync(path, 'one\nA\nB\nthree\nperson\n');

    expect(source.operations?.(dir, 's1', 'session').map((one) => one.id)).toEqual(['revert', 'discard-changes']);
    const done = await source.invoke?.({
      dir, session: 's1', scope: 'session', operationId: 'discard-changes',
      target: { kind: 'resource', resource: uriOf(path) },
    });

    expect(readFileSync(path, 'utf8')).toBe('one\nthree\nperson\n');
    expect(done?.discarded).toEqual([{ resource: uriOf(path), deleted: false }]);
    expect((await source.state(dir, 's1', 'session'))?.files).toEqual([]);
    expect((await source.state(dir, 's1', 'turn/t1'))?.files).toEqual([]);
    expect((await source.state(dir, 's1', 'turn/t2'))?.files).toEqual([]);
  });

  it('skips an edit This Turn already undid', async () => {
    const dir = repository();
    const path = join(dir, 'a.ts');
    const source = gitChanges();
    await source.refresh?.(dir);
    await observed(source, dir, 's1', path, 't1', 'one\nthree\n', 'one\nA\nthree\n');
    await observed(source, dir, 's1', path, 't2', 'one\nA\nthree\n', 'one\nA\nB\nthree\n');
    writeFileSync(path, 'one\nA\nB\nthree\n');

    // The newest turn goes first, on its own changeset.
    await source.invoke?.({
      dir, session: 's1', scope: 'turn/t2', operationId: 'discard-changes',
      target: { kind: 'resource', resource: uriOf(path) },
    });
    expect(readFileSync(path, 'utf8')).toBe('one\nA\nthree\n');

    // Session Changes holds the older turn alone now, so the undone edit is
    // not reversed a second time.
    await source.invoke?.({
      dir, session: 's1', scope: 'session', operationId: 'discard-changes',
      target: { kind: 'resource', resource: uriOf(path) },
    });
    expect(readFileSync(path, 'utf8')).toBe('one\nthree\n');
    expect((await source.state(dir, 's1', 'session'))?.files).toEqual([]);
  });

  it('removes a file the session created', async () => {
    const dir = repository();
    const path = join(dir, 'made.ts');
    const source = gitChanges();
    await source.refresh?.(dir);
    await observed(source, dir, 's1', path, 't1', '', 'made\n');
    await observed(source, dir, 's1', path, 't2', 'made\n', 'made\nmore\n');
    writeFileSync(path, 'made\nmore\n');

    const done = await source.invoke?.({
      dir, session: 's1', scope: 'session', operationId: 'discard-changes',
      target: { kind: 'resource', resource: uriOf(path) },
    });

    expect(existsSync(path)).toBe(false);
    expect(done?.discarded).toEqual([{ resource: uriOf(path), deleted: true }]);
    expect((await source.state(dir, 's1', 'session'))?.files).toEqual([]);
  });

  it('refuses a file another chat of the session edited', async () => {
    const dir = repository();
    const path = join(dir, 'a.ts');
    writeFileSync(path, 'one\nTWO\nthree\nFOUR\n');
    const source = gitChanges();
    await source.refresh?.(dir);
    await observed(source, dir, 's1', path, 't1', 'one\ntwo\nthree\nfour\n', 'one\nTWO\nthree\nfour\n');
    await observed(source, dir, 's1', path, 't2', 'one\nTWO\nthree\nfour\n', 'one\nTWO\nthree\nFOUR\n', 'peer');

    const refused = await source.invoke?.({
      dir, session: 's1', scope: 'session', operationId: 'discard-changes',
      target: { kind: 'resource', resource: uriOf(path) },
    }).then(() => undefined, (error: { message?: string }) => error);

    expect(refused?.message).toContain('another chat');
    expect(readFileSync(path, 'utf8')).toBe('one\nTWO\nthree\nFOUR\n');
  });

  it('refuses a renamed file', async () => {
    const dir = repository();
    const moved = join(dir, 'moved.txt');
    const source = gitChanges();
    await source.checkpoint?.(dir, 's1', BASELINE_TURN);
    runIn(dir, 'mv', 'base.txt', 'moved.txt');
    await source.checkpoint?.(dir, 's1', 't1');
    expect((await source.state(dir, 's1', 'session'))?.files.map((file) => file.id)).toEqual([uriOf(moved)]);

    const refused = await source.invoke?.({
      dir, session: 's1', scope: 'session', operationId: 'discard-changes',
      target: { kind: 'resource', resource: uriOf(moved) },
    }).then(() => undefined, (error: { message?: string }) => error);

    expect(refused?.message).toContain('renamed');
    expect(existsSync(moved)).toBe(true);
    expect(existsSync(join(dir, 'base.txt'))).toBe(false);
  });

  it('is refused by the host while a turn runs in a chat of the session', async () => {
    const dir = repository();
    const path = join(dir, 'a.ts');
    writeFileSync(path, 'one\nTWO\nthree\n');
    const source = gitChanges();
    await source.refresh?.(dir);
    const host = createHost({ path: dir, agents: [echo({ path: dir, pace: 500 })], changes: source });
    try {
      const client = host.accept(listening());
      await client.handle({ method: 'initialize', params: { clientId: 'one', protocolVersions: ['0.9.0'], initialSubscriptions: ['ahp-root://'] } });
      await client.handle({ method: 'createSession', params: { channel: 'ahp-session:/one', provider: 'echo' } });
      await observed(source, dir, 'one', path, 't1', 'one\ntwo\nthree\n', 'one\nTWO\nthree\n');
      const session = await client.handle({ method: 'subscribe', params: { channel: 'ahp-session:/one' } }) as { snapshot: { state: { defaultChat: string } } };
      const chatUri = session.snapshot.state.defaultChat;
      await client.handle({
        method: 'dispatchAction',
        params: { channel: chatUri, action: { type: 'chat/turnStarted', turnId: 't-run', startedAt: new Date().toISOString(), message: { origin: { kind: 'user' }, text: 'hello there' } } },
      });

      const refused = await client.handle({
        method: 'invokeChangesetOperation',
        params: {
          channel: 'ahp-session:/one/changeset/session',
          operationId: 'discard-changes',
          target: { kind: 'resource', resource: uriOf(path) },
        },
      }).then(() => undefined, (error: { message?: string }) => error);

      expect(refused?.message).toContain('disabled');
      expect(readFileSync(path, 'utf8')).toBe('one\nTWO\nthree\n');
    }
    finally {
      await host.close();
    }
  });
});
