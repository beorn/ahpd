import { once } from 'node:events';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import { createHost } from '../src/host.js';
import { fileUsers } from '../src/access/users.js';
import { listen } from '../src/listen.js';
import { echo } from '../../../examples/echo/agent.js';
import { clearFolder } from '../../../tools/holders.js';
import { WAIT_MS } from '../../../tools/wait.js';
import { directory } from './users-gate-helpers.js';
import type { Bag } from '../src/types/common.js';
import type { Peer } from '../src/types/rpc.js';
import type { Principal, Users } from '../src/types/users.js';

/*
 * A person the users file no longer holds loses the connections they had.
 *
 * The file is watched while somebody signed in stands on it, and the socket
 * they are on is closed with 4403 `principal-removed` rather than left reading
 * what they may no longer see. A turn they already started is not stopped.
 */

let root = '';
let path = '';
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'ahpd-removed-close-'));
  path = join(root, 'users.json');
  writeFileSync(path, JSON.stringify({ roles: {}, users: [] }));
});
afterEach(() => { clearFolder(root); });

/** A peer that keeps what it was told, and how the host closed it. */
const peer = () => {
  const notes: { method: string; params: unknown }[] = [];
  const closed: { code: number | undefined; reason: string | undefined }[] = [];
  const one: Peer = {
    send: () => {},
    notify: (method, params) => notes.push({ method, params }),
    request: async () => ({}),
    answered: () => {},
    close: (code, reason) => { closed.push({ code, reason }); },
  };
  return { peer: one, notes, closed };
};

/** A directory whose change is fired by the case, so no file event is waited on. */
const watched = () => {
  let change: (() => void) | undefined;
  const users: Users = {
    ...directory({}),
    watch: (onChange) => {
      change = onChange;
      return { close: () => { change = undefined; } };
    },
  };
  return { users, fire: () => change?.(), watching: () => change !== undefined };
};

const person = (id: string, standing?: () => boolean): Principal => ({
  id, roles: [], can: () => true, ...(standing === undefined ? {} : { standing }),
});

it('closes a removed person\'s socket with 4403 and says why', async () => {
  const users = fileUsers({ path });
  await users.add('ana', ['admin']);
  const ana = await users.principalOf!('ana');
  const host = createHost({ path: root, agents: [echo({ path: root, pace: 0 })], users });
  let accepted = 0;
  const server = await listen({
    port: 0,
    // The door the daemon wires to its directory: a token that names a person.
    identify: async (token) => (token === 'ana' && ana !== undefined ? { principal: ana } : undefined),
  }, (connection, principal, isRoot, opened) => {
    accepted += 1;
    return host.accept(connection, principal, isRoot, opened);
  });
  let socket: WebSocket | undefined;
  try {
    socket = new WebSocket(`ws://127.0.0.1:${server.port}/?tkn=ana`);
    await once(socket, 'open');
    await vi.waitFor(() => expect(accepted).toBe(1));
    const closed = once(socket, 'close');
    await users.remove('ana');
    const [code, reason] = await closed;
    expect([code, String(reason)]).toEqual([4403, 'principal-removed']);
  } finally {
    socket?.terminate();
    await server.close();
    await host.close();
  }
});

it('leaves every other connection open, and the removed one gets nothing more', async () => {
  const { users, fire } = watched();
  let finish: (() => void) | undefined;
  const prompts: string[] = [];
  const inner = echo({ path: root, pace: 0 });
  const agent = {
    ...inner,
    provider: 'hold',
    displayName: 'Hold',
    create: (start: Parameters<typeof inner.create>[0]) => {
      const session = inner.create(start);
      return {
        ...session,
        sendMessage: (turnId: string, text: string) => {
          prompts.push(text);
          finish = () => start.emit('chat', { type: 'chat/turnComplete', turnId, duration: 1 });
        },
      };
    },
  };
  const host = createHost({ path: root, agents: [agent], users });
  let standing = true;
  const removed = peer();
  const remaining = peer();
  const ana = host.accept(removed.peer, person('ana', () => standing));
  const bea = host.accept(remaining.peer, person('bea', () => true));
  try {
    await ana.handle({ method: 'initialize', params: { clientId: 'ana', protocolVersions: ['0.9.0'] } });
    await bea.handle({ method: 'initialize', params: { clientId: 'bea', protocolVersions: ['0.9.0'] } });
    await ana.handle({ method: 'createSession', params: { channel: 'ahp-session:/s', provider: 'hold' } });
    const chat = ((await ana.handle({ method: 'subscribe', params: { channel: 'ahp-session:/s' } })) as {
      snapshot: { state: { defaultChat: string } };
    }).snapshot.state.defaultChat;
    await ana.handle({ method: 'subscribe', params: { channel: chat } });
    await bea.handle({ method: 'subscribe', params: { channel: chat } });

    await ana.handle({
      method: 'dispatchAction',
      params: { channel: chat, action: { type: 'chat/turnStarted', turnId: 'running', message: { origin: { kind: 'user' }, text: 'running turn' } } },
    });
    await vi.waitFor(() => expect(finish).toBeDefined());

    // The listener's own close, which is what the host's close of the peer
    // leads to: the connection is released and its subscriptions with it.
    removed.peer.close = (code, reason) => {
      removed.closed.push({ code, reason });
      ana.close();
    };
    standing = false;
    fire!();
    expect(removed.closed).toEqual([{ code: 4403, reason: 'principal-removed' }]);
    const heard = removed.notes.length;

    finish!();
    const actions = () => remaining.notes
      .filter((note) => note.method === 'action')
      .map((note) => (note.params as Bag).action);
    await vi.waitFor(
      () => expect(actions()).toContainEqual(expect.objectContaining({ type: 'chat/turnComplete', turnId: 'running' })),
      { timeout: WAIT_MS },
    );
    // The turn was not restarted, and the socket that was closed heard none
    // of what followed it.
    expect(prompts).toEqual(['running turn']);
    expect(removed.notes).toHaveLength(heard);
    expect(host.clientRegistry.connected().map((one) => one.clientId)).toEqual(['bea']);
  } finally {
    bea.close();
    await host.close();
  }
});

it('leaves a plugin\'s connection open, because its principal has no standing', async () => {
  const { users, fire } = watched();
  const host = createHost({ path: root, agents: [echo({ path: root, pace: 0 })], users });
  let standing = true;
  const removed = peer();
  const plugin = peer();
  const ana = host.accept(removed.peer, person('ana', () => standing));
  host.accept(plugin.peer, {
    id: 'plugin:bot', roles: [], can: () => true, plugin: 'bot', grants: [],
  });
  try {
    await ana.handle({ method: 'initialize', params: { clientId: 'ana', protocolVersions: ['0.9.0'] } });
    removed.peer.close = (code, reason) => {
      removed.closed.push({ code, reason });
      ana.close();
    };
    standing = false;
    fire!();
    expect(removed.closed).toEqual([{ code: 4403, reason: 'principal-removed' }]);
    expect(plugin.closed).toEqual([]);
  } finally {
    await host.close();
  }
});
