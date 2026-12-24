import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fileUsers } from '../src/access/users.js';
import { builtServer, claude, createHost, hostTools, machine, resetSdk } from './support/host.js';
import type { Principal, Users } from '../src/types/index.js';
import { WAIT_MS } from '../../../tools/wait.ts';
import { clearFolder } from '../../../tools/holders.ts';
import { posix } from '../../../tools/posix.ts';

vi.mock('@anthropic-ai/claude-agent-sdk', async () => (await import('./support/claude-sdk.js')).fake);

/*
 * A terminal the host opens for one person.
 *
 * Its owner, the root connection and a holder of `*:*` may list it, subscribe
 * to it, type into it and dispose it; another member is refused all four,
 * whatever their terminal grants say. The host is in this process, over a
 * real users file, so the grants are the ones the daemon would check, and the
 * terminal runs a real shell on pipes.
 */

const ROOT = 'ahp-root://';

type Bag = Record<string, any>;

let home: string;
let usersFile: string;
beforeEach(() => {
  resetSdk();
  home = mkdtempSync(join(tmpdir(), 'ahpd-owned-'));
  usersFile = join(home, 'users.json');
  // `mo` holds every terminal grant the owner does: the owner rule is what refuses them.
  const member = ['terminal:*', 'session:*', 'chat:*', 'agent:list', 'agent:host'];
  writeFileSync(usersFile, JSON.stringify({
    roles: { member, admin: ['*:*'] },
    users: [{ id: 'cy', roles: ['member'] }, { id: 'mo', roles: ['member'] }, { id: 'ad', roles: ['admin'] }],
  }));
});
afterEach(() => { clearFolder(home); });

/** Wait by the clock until `check` holds. */
const until = async (check: () => boolean, ms = WAIT_MS): Promise<void> => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (check()) return;
    await new Promise((done) => { setTimeout(done, 5); });
  }
  throw new Error(`still waiting after ${ms} ms`);
};

/** A host over the users file, or over none, with a shell on pipes and the host's tools. */
const served = (withUsers = true) => {
  const users = withUsers ? fileUsers({ path: usersFile }) : undefined;
  const host = createHost({
    path: home,
    agents: [claude({ paths: [home] })],
    ...machine(),
    tools: hostTools(),
    ...(users === undefined ? {} : { users }),
  });
  return { host, users };
};

/** A client signed in as `id`, or on a host with no users, anybody, whose notifications are kept. */
const as = async (host: ReturnType<typeof createHost>, users: Users | undefined, id: string) => {
  const actions: Bag[] = [];
  const notes: { method: string; params: Bag }[] = [];
  const client = host.accept({
    send: () => {}, request: async () => ({}), answered: () => {}, close: () => {},
    notify: (method, params) => {
      notes.push({ method, params: params as Bag });
      if (method === 'action') actions.push((params as Bag)['action'] as Bag);
    },
  });
  await client.handle({ method: 'initialize', params: { clientId: id, protocolVersions: ['0.9.0'], initialSubscriptions: [ROOT] } });
  if (users !== undefined) {
    const token = await users.mint(id);
    await client.handle({ method: 'authenticate', params: { channel: ROOT, resource: users.resource.resource, token } });
  }
  const call = async (method: string, params: Bag) => client.handle({ method, params }).then(
    (result) => ({ result: result as Bag }),
    (error: { code: number; message: string }) => ({ code: error.code, message: error.message }),
  );
  /** The terminals this connection's root snapshot lists. */
  const listed = async (): Promise<string[]> => {
    const answer = await call('subscribe', { channel: ROOT }) as Bag;
    return ((answer['result'] as Bag)['snapshot'].state.terminals as { resource: string }[] | undefined ?? []).map((one) => one.resource);
  };
  /** The terminals the last `root/terminalsChanged` it was sent lists, or nothing when none came. */
  const changed = (): string[] | undefined => {
    const last = actions.filter((one) => one['type'] === 'root/terminalsChanged').at(-1);
    return last === undefined ? undefined : (last['terminals'] as { resource: string }[]).map((one) => one.resource);
  };
  const progress = () => notes.filter((one) => one.method === 'root/progress').map((one) => one.params);
  const dispatch = (channel: string, action: Bag) => client.handle({ method: 'dispatchAction', params: { channel, clientSeq: 1, action } });
  return { client, call, listed, changed, progress, dispatch, actions };
};

/** A terminal `cy` owns, which echoes the first line it is given and exits. */
const opened = async (host: ReturnType<typeof createHost>, users: Users | undefined) => {
  const owner: Principal | undefined = users === undefined ? undefined : await users.principalOf?.('cy');
  let text = '';
  const owned = host.ownedTerminal({
    name: 'Install Mine',
    command: 'read line; echo "got $line"',
    shell: '/bin/sh',
    owner,
    client: 'cy',
  });
  if (owned === undefined) throw new Error('the host opened no terminal');
  owned.onData((data) => { text += data; });
  return { owned, owner, text: () => text };
};

// POSIX only: the terminal runs `/bin/sh`.
describe.skipIf(!posix)('a terminal the host opens for one person', () => {
  it('is on its owner\'s list and an admin\'s, and on no other member\'s', async () => {
    const { host, users } = served();
    const cy = await as(host, users, 'cy');
    const mo = await as(host, users, 'mo');
    const ad = await as(host, users, 'ad');
    const { owned } = await opened(host, users);

    expect(await cy.listed()).toContain(owned.uri);
    expect(await ad.listed()).toContain(owned.uri);
    expect(await mo.listed()).not.toContain(owned.uri);
    // The action that says the list goes out filtered too.
    await until(() => cy.changed() !== undefined && mo.changed() !== undefined);
    expect(cy.changed()).toContain(owned.uri);
    expect(mo.changed()).not.toContain(owned.uri);
    owned.dispose();
    await host.close();
  });

  it('refuses another member\'s subscribe, and answers its owner\'s and an admin\'s', async () => {
    const { host, users } = served();
    const cy = await as(host, users, 'cy');
    const mo = await as(host, users, 'mo');
    const ad = await as(host, users, 'ad');
    const { owned } = await opened(host, users);

    expect(await mo.call('subscribe', { channel: owned.uri })).toMatchObject({ code: -32009, message: expect.stringContaining('another person\'s terminal') });
    expect(await cy.call('subscribe', { channel: owned.uri })).toMatchObject({ result: { snapshot: { resource: owned.uri } } });
    expect(await ad.call('subscribe', { channel: owned.uri })).toMatchObject({ result: { snapshot: { resource: owned.uri } } });
    owned.dispose();
    await host.close();
  });

  it('takes input from its owner alone, and another member\'s reaches no process', async () => {
    const { host, users } = served();
    const cy = await as(host, users, 'cy');
    const mo = await as(host, users, 'mo');
    const { owned, text } = await opened(host, users);

    await mo.dispatch(owned.uri, { type: 'terminal/input', data: 'from-mo\n' });
    // Given time to reach the shell, had it been let through.
    await new Promise((done) => { setTimeout(done, 200); });
    expect(text()).not.toContain('from-mo');

    await cy.dispatch(owned.uri, { type: 'terminal/input', data: 'from-cy\n' });
    await until(() => text().includes('got from-cy'));
    expect(await owned.exited).toBe(0);
    owned.dispose();
    await host.close();
  });

  it('refuses another member\'s dispose, and the terminal stays', async () => {
    const { host, users } = served();
    const cy = await as(host, users, 'cy');
    const mo = await as(host, users, 'mo');
    const { owned } = await opened(host, users);

    expect(await mo.call('disposeTerminal', { channel: owned.uri })).toMatchObject({ code: -32009 });
    expect(await cy.listed()).toContain(owned.uri);
    expect(await cy.call('disposeTerminal', { channel: owned.uri })).toEqual({ result: null });
    expect(await cy.listed()).not.toContain(owned.uri);
    await host.close();
  });

  it('sends a progress frame to its owner and an admin, and not to another member', async () => {
    const { host, users } = served();
    const cy = await as(host, users, 'cy');
    const mo = await as(host, users, 'mo');
    const ad = await as(host, users, 'ad');
    const owner = await users?.principalOf?.('cy');

    host.progress(owner, { progressToken: 't1', progress: 1, message: 'Installing Mine' });
    expect(cy.progress()).toEqual([{ channel: ROOT, progressToken: 't1', progress: 1, message: 'Installing Mine' }]);
    expect(ad.progress()).toHaveLength(1);
    expect(mo.progress()).toEqual([]);
    await host.close();
  });

  it('is left out of the terminals tool of another member\'s session', async () => {
    const { host, users } = served();
    const cy = await as(host, users, 'cy');
    const mo = await as(host, users, 'mo');
    const { owned } = await opened(host, users);
    type Tools = { tools: { name: string; handler: (input: unknown) => Promise<{ content: { text: string }[] }> }[] } | undefined;
    const listedBy = async (who: typeof cy, session: string): Promise<string> => {
      const made = await who.call('createSession', { channel: session, provider: 'claude' });
      expect(made).toMatchObject({ result: {} });
      const server = builtServer('host') as Tools;
      const said = await server?.tools.find((one) => one.name === 'ahp_terminals')?.handler({});
      return said?.content[0]?.text ?? '';
    };

    expect(await listedBy(mo, 'ahp-session:/mos')).not.toContain(owned.uri);
    expect(await listedBy(cy, 'ahp-session:/cys')).toContain(owned.uri);
    owned.dispose();
    await host.close();
  });

  it('is everybody\'s on a host with no users directory', async () => {
    const { host } = served(false);
    const one = await as(host, undefined, 'one');
    const { owned } = await opened(host, undefined);
    expect(await one.listed()).toContain(owned.uri);
    expect(await one.call('subscribe', { channel: owned.uri })).toMatchObject({ result: { snapshot: { resource: owned.uri } } });
    host.progress(undefined, { progressToken: 't2', progress: 1 });
    expect(one.progress()).toHaveLength(1);
    owned.dispose();
    await host.close();
  });
});
