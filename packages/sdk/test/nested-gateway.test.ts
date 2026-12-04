import { mkdtempSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { clearFolder } from '../../../tools/holders.ts';
import { createHost } from '../src/host.js';
import type { Agent } from '../src/types/agent.js';
import type { ComputerPort, NestedSpawn, NestedStart } from '../src/types/computers.js';
import type { HostOptions } from '../src/types/host.js';
import type { Peer } from '../src/types/rpc.js';
import type { Host } from '../src/types/host.js';
import { WAIT_MS } from '../../../tools/wait.ts';

/*
 * A session in a machine whose profile reaches its models through this host's
 * model gateway: each start of its host inside carries a token of its own, the
 * host answers whose it is while that host runs, and nothing once the session
 * is disposed, closed, or its host inside has ended.
 *
 * The port is a fake whose `nested` runs a Node script for the host inside: one
 * that waits on its stdin for as long as it is left, or one that ends on the
 * first line it is sent. Neither answers AHP, which is not what is under test.
 */

type Bag = Record<string, any>;

/** Every host a case made, closed after it. */
const hosts: Host[] = [];
const folders: string[] = [];
afterEach(async () => {
  for (const one of hosts.splice(0)) await one.close();
  for (const one of folders.splice(0)) clearFolder(one);
});

/** A host inside that stays until its input closes or it is killed. */
const WAITS = ['-e', 'process.stdin.resume()'];
/** A host inside that ends on the first thing it is sent. */
const ENDS = ['-e', 'process.stdin.once("data", () => process.exit(3))'];

/** An agent whose machine needs mark its key and its base URL for the gateway. */
const keyed = (machine = true): Agent => ({
  provider: 'plain',
  displayName: 'Plain backend',
  schema: () => ({ properties: {} }),
  defaults: () => ({}),
  create: () => { throw new Error('the backend must not be started on this host'); },
  ...(machine ? {
    machine: () => ({
      key: { name: 'ANTHROPIC_API_KEY', gateway: 'key' as const },
      url: { name: 'ANTHROPIC_BASE_URL', gateway: 'url' as const },
      other: { name: 'PLAIN_HOME', default: '/work' },
    }),
  } : {}),
});

/** Wait for something the host does asynchronously, by the clock. */
const until = async (check: () => boolean, ms = WAIT_MS): Promise<void> => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (check()) return;
    await new Promise((resolve) => { setTimeout(resolve, 5); });
  }
  throw new Error(`still waiting after ${ms} ms`);
};

/** A peer that keeps what the host told it. */
const watching = (): Peer & { seen: { method: string; params: Bag }[] } => {
  const seen: { method: string; params: Bag }[] = [];
  return {
    seen,
    send: () => {}, request: async () => ({}), answered: () => {}, close: () => {},
    notify: (method: string, params: unknown) => { seen.push({ method, params: params as Bag }); },
  };
};

interface Made {
  host: Host;
  peer: ReturnType<typeof watching>;
  client: ReturnType<Host['accept']>;
  asked: NestedStart[];
  lines: string[];
  /** What subscribing to the session answered. */
  snapshot?: unknown;
}

/** A host with one agent and the fake port, its log kept, and a client on it. */
const made = async (given: {
  agent?: Agent; gateway?: boolean; at?: string | undefined; script?: string[];
  spawn?: (start: NestedStart) => NestedSpawn;
} = {}): Promise<Made> => {
  const asked: NestedStart[] = [];
  const lines: string[] = [];
  const computers: ComputerPort = {
    how: async () => ({ command: 'true', args: [] }),
    remote: (id: string) => id === 'box',
    modelGateway: async (id: string) => id === 'box' && given.gateway !== false,
    nested: async (_id, start) => {
      asked.push(start);
      return given.spawn?.(start) ?? { command: process.execPath, args: given.script ?? WAITS };
    },
  };
  const options: HostOptions = {
    path: '/tmp/nested-gateway',
    agents: [given.agent ?? keyed()],
    agentPlugins: { plain: '@ahpd/agent-cofold' },
    computers,
    onEvent: (line: string) => { lines.push(line); },
    ...('at' in given ? (given.at === undefined ? {} : { modelGatewayAt: () => given.at }) : { modelGatewayAt: () => 'http://127.0.0.1:37537' }),
  };
  const host = createHost(options);
  hosts.push(host);
  const peer = watching();
  const client = host.accept(peer);
  await client.handle({ method: 'initialize', params: { clientId: 'window', protocolVersions: ['0.9.0'] } });
  return { host, peer, client, asked, lines };
};

/** Create the session on `computer://box` and watch it. */
const open = async (one: Made, uri = 'ahp-session:/boxed'): Promise<void> => {
  await one.client.handle({ method: 'createSession', params: { channel: uri, provider: 'plain', config: { computer: 'computer://box' } } });
  one.snapshot = await one.client.handle({ method: 'subscribe', params: { channel: uri } });
};

/** The sentence the session ended with, when it has. */
const failure = (one: Made): string | undefined => one.peer.seen
  .find(({ method, params }) => method === 'action' && params?.action?.type === 'session/creationFailed')?.params.action.error.message;

it('hands a start a token of its chat, answered with its session while the host inside runs', async () => {
  const one = await made();
  await open(one);
  await until(() => one.asked.length === 1);
  const gateway = one.asked[0]?.gateway;
  expect(gateway).toMatchObject({ keys: ['ANTHROPIC_API_KEY'], urls: ['ANTHROPIC_BASE_URL'], local: 'http://127.0.0.1:37537' });
  const token = gateway?.token ?? '';
  expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
  await until(() => one.host.whose(token) !== undefined);
  expect(one.host.whose(token)).toMatchObject({ session: 'ahp-session:/boxed' });
  expect(one.host.whose(token)?.chat).toMatch(/^ahp-chat:/);
  // Only that token: a guess near it is nobody's.
  expect(one.host.whose(token.slice(1))).toBeUndefined();
  expect(one.lines.join('\n')).not.toContain(token);
});

it('answers nothing for the token once the session is disposed', async () => {
  const one = await made();
  await open(one);
  await until(() => one.asked.length === 1);
  const token = one.asked[0]?.gateway?.token ?? '';
  await until(() => one.host.whose(token) !== undefined);
  await one.client.handle({ method: 'disposeSession', params: { channel: 'ahp-session:/boxed' } });
  expect(one.host.whose(token)).toBeUndefined();
  expect(one.lines.join('\n')).not.toContain(token);
});

it('answers nothing for the token once the session has left memory', async () => {
  const one = await made();
  await open(one);
  await until(() => one.asked.length === 1);
  const token = one.asked[0]?.gateway?.token ?? '';
  await until(() => one.host.whose(token) !== undefined);
  // The daemon stopping closes every session without disposing it.
  await one.host.close();
  expect(one.host.whose(token)).toBeUndefined();
});

it('answers nothing for the token once the host inside has ended, and says nothing of it', async () => {
  const one = await made({ script: ENDS });
  await open(one);
  await until(() => failure(one) !== undefined);
  const token = one.asked[0]?.gateway?.token ?? '';
  expect(token).not.toBe('');
  expect(one.host.whose(token)).toBeUndefined();
  expect(failure(one)).not.toContain(token);
  expect(one.lines.join('\n')).not.toContain(token);
  expect(JSON.stringify(one.peer.seen)).not.toContain(token);
});

it('refuses the session in a sentence while this host serves no model API', async () => {
  const one = await made({ at: undefined });
  await open(one);
  // The refusal comes before the client is watching, so it is in the state it reads.
  const said = (): string => `${failure(one) ?? ''} ${JSON.stringify(one.snapshot)}`;
  await until(() => said().includes('serves no model API'));
  expect(said()).toContain('computer://box reaches its models through this host\'s model gateway, and this host serves no model API; turn on modelApi, or set modelGateway to false in the machine\'s profile');
  expect(one.asked).toEqual([]);
});

it('hands no gateway to a machine whose profile does not set it, nor to an agent that marks no variable', async () => {
  const off = await made({ gateway: false });
  await open(off);
  await until(() => off.asked.length === 1);
  expect(off.asked[0]?.gateway).toBeUndefined();
  expect(off.asked[0]).toEqual({ plugins: ['@ahpd/agent-cofold'], provider: 'plain' });

  const bare = await made({ agent: keyed(false) });
  await open(bare);
  await until(() => bare.asked.length === 1);
  expect(bare.asked[0]?.gateway).toBeUndefined();
});

it('sends the start\'s input before anything else, and starts it again when it ends before saying anything', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'ahpd-nested-gateway-'));
  folders.push(folder);
  const heard = join(folder, 'stdin.txt');
  const ended: { code: number | null; stderr: string }[] = [];
  // The first start is an ssh whose forward found its port taken; the second
  // keeps every byte it is sent.
  const failing = ['-e', 'process.stderr.write("Error: remote port forwarding failed for listen port 34567\\n"); process.exit(255)'];
  const keeping = ['-e', 'process.stdin.on("data", (chunk) => require("node:fs").appendFileSync(process.argv[1], chunk))', heard];
  const one = await made({
    spawn: (start) => ({
      command: process.execPath,
      args: failing,
      input: `${start.gateway?.token ?? ''}\n`,
      again: async (end) => {
        ended.push(end);
        return { command: process.execPath, args: keeping, input: `${start.gateway?.token ?? ''}\n` };
      },
    }),
  });
  await open(one);
  await until(() => existsSync(heard) && readFileSync(heard, 'utf8').includes('initialize'));
  const token = one.asked[0]?.gateway?.token ?? '';
  const said = readFileSync(heard, 'utf8');
  // The token first, on a line of its own, then what the client had written.
  expect(said.startsWith(`${token}\n`)).toBe(true);
  expect(said.slice(token.length + 1)).toMatch(/^\{.*"method":"initialize"/);
  expect(ended).toEqual([{ code: 255, stderr: 'Error: remote port forwarding failed for listen port 34567\n' }]);
  // Still the one start, so the token is still held.
  expect(one.host.whose(token)).toMatchObject({ session: 'ahp-session:/boxed' });
  expect(one.lines.join('\n')).not.toContain(token);
});

it('ends a start that ends before saying anything when nothing starts it again', async () => {
  const one = await made({
    spawn: (start) => ({
      command: process.execPath,
      args: ['-e', 'process.stderr.write("no host here\\n"); process.exit(4)'],
      input: `${start.gateway?.token ?? ''}\n`,
      again: async () => undefined,
    }),
  });
  await open(one);
  await until(() => failure(one) !== undefined);
  const token = one.asked[0]?.gateway?.token ?? '';
  expect(failure(one)).toContain('no host here');
  expect(failure(one)).not.toContain(token);
  expect(one.host.whose(token)).toBeUndefined();
});
