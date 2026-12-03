import { PassThrough } from 'node:stream';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { WAIT_MS } from '../../../tools/wait.ts';
import { memorySessions } from '../src/sessions/sessions.js';
import { overStdio } from '../src/listen.js';
import { uriFor } from '../src/sessions/catalog.js';
import { uriOf } from '../src/resources/resources.js';
import { actions, hello, peer, resetSdk, sendTurn, serving, settle } from './support/host.js';
import { WORK } from './support/work.js';
import type { SessionStore } from '../src/types/sessions.js';

vi.mock('@anthropic-ai/claude-agent-sdk', async () => (await import('./support/claude-sdk.js')).fake);

beforeEach(resetSdk);

/*
 * A workspace a window removed.
 *
 * A multi-root workspace is a file, and every session made from it records
 * that file under `_meta.multiRoot`. When a person removes the workspace from
 * VS Code the sessions stay, with their folders, and only the record goes:
 * `vscode/detachSessionsFromWorkspace` removes it from loaded and stored
 * sessions alike and answers the ones it detached. A connection a hub or an
 * outer host carries is refused, because the call changes every session of the
 * host and not only the ones that client can see.
 * https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentService.ts#L2629-L2660
 * https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/protocolServerHandler.ts#L4412-L4417
 */

const ONE = uriOf(join(tmpdir(), 'ahpd-detach-one.code-workspace'));
const TWO = uriOf(join(tmpdir(), 'ahpd-detach-two.code-workspace'));
const FOLDER = uriOf(join(tmpdir(), 'ahpd-detach-folder'));
const SESSION = 'ahp-session:/loaded';
const STORED = 'stored';
const ELSEWHERE = 'elsewhere';

/** A VS Code window, named as the host reads one, so the session is an AHP one. */
const EDITOR_WINDOW = {
  clientInfo: { name: 'vscode-editor-window', version: '1.0.0' },
  _meta: { 'vscode.ahpSessionUris': true, 'vscode.ahpChatUris': true },
};

const detach = (files: string[]) => ({ method: 'vscode/detachSessionsFromWorkspace', params: { workspaceFiles: files } });

const createLoaded = (client: { handle(r: { method: string; params: unknown }): unknown }) => client.handle({
  method: 'createSession',
  params: {
    channel: SESSION, provider: 'claude', workingDirectories: [FOLDER],
    _meta: { multiRoot: { workspaceFile: ONE } },
  },
});

/** A host with a store and a connected window, both of the caller's making. */
async function direct(store: SessionStore) {
  const host = serving(WORK, [], { sessions: store });
  const p = peer();
  p.request = async () => ({ trusted: true });
  const client = host.accept(p);
  await client.handle(hello(['0.9.0'], EDITOR_WINDOW));
  return { host, client, p };
}

/**
 * A store recording one workspace for a stored session, and another for a
 * second one, as the window that removed the first recorded them.
 */
function seeded() {
  const store = memorySessions();
  store.setMultiRoot?.(STORED, { workspaceFile: ONE });
  store.setMultiRoot?.(ELSEWHERE, { workspaceFile: TWO });
  return store;
}

describe('detaching sessions from a workspace', () => {
  it('removes the record from a loaded and a stored session, and keeps their folders', async () => {
    const store = seeded();
    const { client, p } = await direct(store);
    await createLoaded(client);
    // The session starts at its first send, which is when its folders are
    // known to the chat a client reads them from.
    await sendTurn(client, SESSION);
    await settle(8);

    const answer = await client.handle(detach([ONE])) as { sessions: string[] };
    expect(answer.sessions.sort()).toEqual([SESSION, uriFor(STORED)].sort());

    expect(store.multiRoot?.('loaded')).toBeUndefined();
    expect(store.multiRoot?.(STORED)).toBeUndefined();
    // The workspace the window kept is named by its own session, unchanged.
    expect(store.multiRoot?.(ELSEWHERE)).toEqual({ workspaceFile: TWO });

    const state = (await client.handle({ method: 'subscribe', params: { channel: SESSION } }) as {
      snapshot: { state: { _meta?: Record<string, unknown>; defaultChat: string } };
    }).snapshot.state;
    expect(state._meta ?? {}).not.toHaveProperty('multiRoot');
    const chat = (await client.handle({ method: 'subscribe', params: { channel: state.defaultChat } }) as {
      snapshot: { state: { workingDirectories?: string[] } };
    }).snapshot.state;
    expect(chat.workingDirectories).toEqual([FOLDER]);

    // The loaded session says so on its own channel; a stored one has no
    // channel to say it on.
    const changed = actions(p, SESSION).filter((one) => one.action.type === 'session/metaChanged');
    expect(changed.length).toBeGreaterThan(0);
    expect(changed.at(-1)?.action._meta ?? {}).not.toHaveProperty('multiRoot');
    expect(actions(p, uriFor(STORED))).toEqual([]);
  });

  it('detaches the others, then rejects naming the session that failed', async () => {
    const base = seeded();
    base.setMultiRoot?.('broken', { workspaceFile: ONE });
    const store: SessionStore = {
      ...base,
      setMultiRoot: (id, value) => {
        if (id === 'broken' && value === undefined) throw new Error('the record cannot be written');
        base.setMultiRoot?.(id, value);
      },
    };
    const { client } = await direct(store);
    await createLoaded(client);

    await expect(client.handle(detach([ONE]))).rejects.toMatchObject({
      code: -32603,
      message: `Failed to detach 1 of 3 sessions from their workspace: ${uriFor('broken')}`,
    });

    // The others are detached; a failed session keeps its workspace, so
    // detaching again retries it.
    expect(base.multiRoot?.('loaded')).toBeUndefined();
    expect(base.multiRoot?.(STORED)).toBeUndefined();
    expect(base.multiRoot?.('broken')).toEqual({ workspaceFile: ONE });
  });

  it('refuses a connection a node\'s own token admitted, and changes nothing', async () => {
    const store = seeded();
    const host = serving(WORK, [], { sessions: store });
    const p = peer();
    const client = host.accept(p, undefined, true, { node: 'node-a' });
    await client.handle(hello(['0.9.0'], EDITOR_WINDOW));

    await expect(client.handle(detach([ONE]))).rejects.toMatchObject({
      code: -32600,
      message: 'Detaching sessions from a workspace is not available over a relayed connection.',
    });
    expect(store.multiRoot?.(STORED)).toEqual({ workspaceFile: ONE });
  });

  it('refuses a connection an outer host carries over stdio, and changes nothing', async () => {
    const store = seeded();
    const host = serving(WORK, [], { sessions: store });
    const input = new PassThrough();
    const output = new PassThrough();
    const listener = await overStdio(
      { input, output },
      (connectionPeer, principal, root, opened) => host.accept(connectionPeer, principal, root, opened),
    );

    const frames: Record<string, any>[] = [];
    let pending = '';
    output.setEncoding('utf8');
    output.on('data', (chunk: string) => {
      pending += chunk;
      let at = pending.indexOf('\n');
      while (at !== -1) {
        const line = pending.slice(0, at);
        pending = pending.slice(at + 1);
        if (line !== '') frames.push(JSON.parse(line) as Record<string, any>);
        at = pending.indexOf('\n');
      }
    });
    const send = (frame: unknown): void => { input.write(`${JSON.stringify(frame)}\n`); };
    const wait = async (count: number): Promise<void> => {
      const deadline = Date.now() + WAIT_MS;
      while (frames.length < count && Date.now() < deadline) await new Promise((r) => { setTimeout(r, 2); });
    };

    send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { clientId: 'probe', protocolVersions: ['0.9.0'] } });
    await wait(1);
    send({ jsonrpc: '2.0', id: 2, ...detach([ONE]) });
    await wait(2);

    expect(frames[1]?.error).toMatchObject({
      code: -32600,
      message: 'Detaching sessions from a workspace is not available over a relayed connection.',
    });
    expect(store.multiRoot?.(STORED)).toEqual({ workspaceFile: ONE });
    await listener.close();
  });
});
