import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { createConnection, createServer, type Server, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createHost } from '../src/host.js';
import {
  CLIENT_FORWARDING_CAPABILITY, createClientForwarding, DESCRIBE_FORWARDING, FORWARDING_CLOSE, FORWARDING_DATA,
  FORWARDING_SESSION, GIT_CREDENTIAL_FORWARDING,
} from '../src/host/forwarding.js';
import type { ClientForwarding, ClientForwardingOptions } from '../src/host/forwarding.js';
import type { HostContext } from '../src/host/context.js';
import type { Host, HostOptions } from '../src/types/host.js';
import type { Connection } from '../src/types/host.js';
import type { Peer } from '../src/types/rpc.js';
import { clearFolder } from '../../../tools/holders.ts';
import { WAIT_MS } from '../../../tools/wait.ts';

/*
 * The Git credentials and agents a client forwards.
 *
 * A fake client, peer and host context stand in for a window and a daemon, so
 * what is checked is the protocol this host speaks and the variables its
 * processes are given. The capability itself is checked against a real host,
 * because that is where `initialize` and the root setting meet.
 */

const SESSION = 'ahp-session:/one';
const CHAT = 'ahp-chat:/one';
const HELPER = 'git-credential-helper.js';
const SSH_SOCKET = 'ssh-agent.sock';
const GIT_SOCKET = 'git.sock';

/** One message the host sent a client. */
interface Note {
  method: string;
  params: Record<string, unknown>;
}

/** A client peer: what it was told, what it was asked, and how it answers. */
interface FakePeer {
  peer: Peer;
  notes: Note[];
  asked: { method: string; params: Record<string, unknown> }[];
}

const fakePeer = (answer: (method: string, params: Record<string, unknown>) => unknown | Promise<unknown>): FakePeer => {
  const notes: Note[] = [];
  const asked: FakePeer['asked'] = [];
  const peer = {
    send: () => {},
    answered: () => {},
    close: () => {},
    notify: (method: string, params: unknown) => { notes.push({ method, params: params as Record<string, unknown> }); },
    request: async (method: string, params: unknown) => {
      const held = params as Record<string, unknown>;
      asked.push({ method, params: held });
      return answer(method, held);
    },
  } as Peer;
  return { peer, notes, asked };
};

/** The newest thing a peer was told, or a failed expectation. */
const lastNote = (one: FakePeer, method: string): Note => {
  const found = one.notes.filter((note) => note.method === method).at(-1);
  if (found === undefined) throw new Error(`the host never sent ${method}`);
  return found;
};

/** A fake host context with the parts the forwarding service reads. */
interface World {
  ctx: HostContext;
  config: Record<string, unknown>;
  sandbox: { enabled: boolean };
  sessions: Map<string, { chats: Map<string, unknown>; defaultChat: string; config: Record<string, unknown> }>;
  byConnection: Map<Connection, string>;
  logs: string[];
}

const world = (over: { users?: boolean; owner?: string } = {}): World => {
  const config: Record<string, unknown> = { clientForwarding: true };
  const sandbox = { enabled: false };
  const sessions = new Map([[SESSION, { chats: new Map([[CHAT, {}]]), defaultChat: CHAT, config: {} }]]);
  const owners = new Map<string, string>();
  if (over.owner !== undefined) owners.set('one', over.owner);
  const byConnection = new Map<Connection, string>();
  const logs: string[] = [];
  const note = (line: string): void => { logs.push(line); };
  const log = Object.assign(note, {
    trace: note, debug: note, info: note, warn: note, error: note,
  });
  const ctx = {
    rootConfig: config,
    options: { path: tmpdir(), agents: [], ...(over.users === true ? { users: {} } : {}) },
    sessions,
    byChat: new Map([[CHAT, { uri: SESSION }]]),
    subagents: new Map(),
    kept: { owner: (id: string) => owners.get(id) },
    ownerFor: (connection: Connection) => byConnection.get(connection),
    sandbox: { config: () => ({ enabled: sandbox.enabled ? 'on' : 'off' }) },
    log,
  } as unknown as HostContext;
  return { ctx, config, sandbox, sessions, byConnection, logs };
};

/** One client of that world, and the owner it signs in as. */
const clientOf = (
  made: World,
  answer: (method: string, params: Record<string, unknown>) => unknown | Promise<unknown>,
  owner?: string,
): FakePeer & { connection: Connection } => {
  const fake = fakePeer(answer);
  const connection = { clientId: 'window', peer: fake.peer } as unknown as Connection;
  if (owner !== undefined) made.byConnection.set(connection, owner);
  return { ...fake, connection };
};

/** What a client offers, in the shape `vscode/forwarding/describe` answers. */
const offers = (over: Partial<Record<'gitConfig' | 'gitCredentials' | 'sshAgent' | 'gpgAgent' | 'keyboxd', boolean>> = {}) => ({
  gitConfig: false, gitCredentials: false, sshAgent: false, gpgAgent: false, keyboxd: false, ...over,
});

const opened: { service: ClientForwarding; folder: string }[] = [];
const hosts: Host[] = [];

afterEach(async () => {
  for (const { service, folder } of opened.splice(0)) {
    await service.close();
    clearFolder(folder);
  }
  for (const host of hosts.splice(0)) await host.close();
});

/** A service on a folder of its own, which the case may read back. */
const serviceOn = async (made: World, over: ClientForwardingOptions = {}): Promise<{ service: ClientForwarding; folder: string }> => {
  const folder = over.folder ?? mkdtempSync(join(tmpdir(), 'ahpd-fwd-'));
  const service = createClientForwarding(made.ctx, { ...over, folder });
  opened.push({ service, folder });
  await service.update();
  return { service, folder };
};

/** Register a client that said the capability, and wait for its description. */
const register = async (service: ClientForwarding, one: FakePeer & { connection: Connection }): Promise<void> => {
  service.clientArrived(one.connection, true);
  await service.settled();
};

/** Wait for something the host does asynchronously, by the clock. */
const until = async (ok: () => boolean): Promise<void> => {
  for (const end = Date.now() + WAIT_MS; Date.now() < end;) {
    if (ok()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error('the host did nothing in time');
};

/**
 * The sockets the host hands a process, read from its variables: a file in the
 * host's folder on POSIX, a named pipe on Windows, which no folder names.
 */
const sshSocketOf = (env: Record<string, string>): string => env.SSH_AUTH_SOCK ?? '';
const helperWordsOf = (env: Record<string, string>): string[] =>
  [...(env.GIT_CONFIG_VALUE_0 ?? '').matchAll(/'((?:[^']|'\\'')*)'/gu)].map((one) => (one[1] ?? '').replace(/'\\''/gu, "'"));

/** Connect to a socket and keep what it answers. */
const dial = (path: string): Promise<{ socket: Socket; heard: Buffer[]; closed: Promise<void> }> => new Promise((resolve, reject) => {
  const socket = createConnection(path);
  const heard: Buffer[] = [];
  const closed = new Promise<void>((done) => { socket.once('close', () => done()); });
  socket.on('data', (data: Buffer) => { heard.push(data); });
  socket.once('error', reject);
  socket.once('connect', () => resolve({ socket, heard, closed }));
});

/** Run the helper the host wrote, as Git runs it, and keep what it printed. */
const runHelper = (helper: Record<string, string>, env: Record<string, string>, input: string): Promise<string> => new Promise((resolve, reject) => {
  // The helper's script and its socket, as the host wrote them into its command.
  const [, script, socket] = helperWordsOf(helper);
  const child = spawn(process.execPath, [script ?? '', socket ?? '', 'get'], {
    env: { ...process.env, ...env },
    stdio: ['pipe', 'pipe', 'ignore'],
  });
  const chunks: Buffer[] = [];
  child.stdout.on('data', (chunk: Buffer) => chunks.push(chunk));
  child.once('error', reject);
  child.once('close', () => resolve(Buffer.concat(chunks).toString()));
  child.stdin.end(input);
});

/** A host whose root config holds `clientForwarding`, let go after the case. */
const hostWith = (key: boolean): Host => {
  const host = createHost({
    path: mkdtempSync(join(tmpdir(), 'ahpd-fwd-host-')),
    agents: [],
    rootConfigStore: { read: () => ({ clientForwarding: key }), write: () => {} },
  } as HostOptions);
  hosts.push(host);
  return host;
};

/** The `_meta` an initialize answered. */
const metaOf = (answer: unknown): Record<string, unknown> =>
  ((answer as { _meta?: Record<string, unknown> })._meta ?? {});

describe('the capability', () => {
  it('is answered to a client that said it, while the root key is on', async () => {
    const host = hostWith(true);
    const said = host.accept(fakePeer(() => ({})).peer);
    const answer = await said.handle({
      method: 'initialize',
      params: { clientId: 'said', protocolVersions: ['0.9.0'], _meta: { [CLIENT_FORWARDING_CAPABILITY]: true } },
    });
    expect(metaOf(answer)[CLIENT_FORWARDING_CAPABILITY]).toBe(true);

    // A client that did not say it is not told it may forward.
    const silent = host.accept(fakePeer(() => ({})).peer);
    const other = await silent.handle({ method: 'initialize', params: { clientId: 'silent', protocolVersions: ['0.9.0'] } });
    expect(metaOf(other)[CLIENT_FORWARDING_CAPABILITY]).toBeUndefined();
  });

  it('is not answered while the root key is off', async () => {
    const host = hostWith(false);
    const said = host.accept(fakePeer(() => ({})).peer);
    const answer = await said.handle({
      method: 'initialize',
      params: { clientId: 'said', protocolVersions: ['0.9.0'], _meta: { [CLIENT_FORWARDING_CAPABILITY]: true } },
    });
    expect(metaOf(answer)[CLIENT_FORWARDING_CAPABILITY]).toBeUndefined();
  });
});

describe('the variables a process is given', () => {
  it('names the sockets and the helper while the key is on, and nothing while it is off', async () => {
    const made = world();
    const { service, folder } = await serviceOn(made);
    // An empty base: the runner's own environment may already carry GIT_CONFIG_COUNT.
    const env = service.envFor(CHAT, {});
    expect(env.SSH_AUTH_SOCK).toEqual(process.platform === 'win32' ? expect.stringMatching(/^\\\\\.\\pipe\\ahpd-fwd-.*-ssh-agent$/u) : join(folder, SSH_SOCKET));
    expect(env[FORWARDING_SESSION]).toBe(SESSION);
    expect(env.GIT_CONFIG_COUNT).toBe('1');
    expect(env.GIT_CONFIG_KEY_0).toBe('credential.helper');
    expect(env.GIT_CONFIG_VALUE_0).toContain(join(folder, HELPER));
    expect(helperWordsOf(env)[2]).toEqual(process.platform === 'win32' ? expect.stringMatching(/-git$/u) : join(folder, GIT_SOCKET));

    // Appended after the configuration the child's own environment carries.
    const withCount = service.envFor(CHAT, { GIT_CONFIG_COUNT: '2' });
    expect(withCount.GIT_CONFIG_COUNT).toBe('3');
    expect(withCount.GIT_CONFIG_KEY_2).toBe('credential.helper');
    expect(withCount.GIT_CONFIG_KEY_0).toBeUndefined();

    made.config.clientForwarding = false;
    await service.update();
    expect(service.envFor(CHAT)).toEqual({});
  });

  it('gives nothing while any session is sandboxed', async () => {
    const made = world();
    const { service } = await serviceOn(made);
    made.sandbox.enabled = true;
    expect(service.envFor(CHAT)).toEqual({});
    made.sandbox.enabled = false;
    expect(service.envFor(CHAT).SSH_AUTH_SOCK).toBeDefined();
  });

  it('gives nothing to a session whose owner has no client', async () => {
    const made = world({ users: true, owner: 'user:a' });
    const { service } = await serviceOn(made);
    const other = clientOf(made, () => offers({ gitCredentials: true }), 'user:b');
    await register(service, other);
    // The chat belongs to user:a, and only user:b's window is connected.
    expect(service.envFor(CHAT)).toEqual({});
  });
});

describe('Git credentials', () => {
  it('answers a helper with the picked client\'s output', async () => {
    const made = world();
    const { service, folder } = await serviceOn(made);
    const one = clientOf(made, (method) => {
      if (method === DESCRIBE_FORWARDING) return offers({ gitCredentials: true });
      if (method === GIT_CREDENTIAL_FORWARDING) return { gitCredential: 'username=me\npassword=secret\n' };
      return {};
    });
    await register(service, one);

    const env = service.envFor(CHAT);
    // The helper's command as the host sets it, on an empty base so it is entry 0.
    const helper = service.envFor(CHAT, {});
    const output = await runHelper(helper, env, 'protocol=https\nhost=example.com\n\n');
    expect(output).toBe('username=me\npassword=secret\n');

    const asked = one.asked.find((one) => one.method === GIT_CREDENTIAL_FORWARDING);
    expect(asked?.params).toEqual({ operation: 'get', input: 'protocol=https\nhost=example.com\n\n' });
    expect(one.asked.find((one) => one.method === GIT_CREDENTIAL_FORWARDING)?.params.session).toBeUndefined();
  });

  it('drops an answer when a session turned its sandbox on while the client answered', async () => {
    const made = world();
    const { service, folder } = await serviceOn(made);
    let resolveCredential: ((value: unknown) => void) | undefined;
    const pending = new Promise<unknown>((resolve) => { resolveCredential = resolve; });
    const one = clientOf(made, (method) => {
      if (method === DESCRIBE_FORWARDING) return offers({ gitCredentials: true });
      if (method === GIT_CREDENTIAL_FORWARDING) return pending;
      return {};
    });
    await register(service, one);

    const env = service.envFor(CHAT);
    // The helper's command as the host sets it, on an empty base so it is entry 0.
    const helper = service.envFor(CHAT, {});
    const answered = runHelper(helper, env, 'protocol=https\nhost=example.com\n\n');
    await until(() => one.asked.some((one) => one.method === GIT_CREDENTIAL_FORWARDING));
    made.sandbox.enabled = true;
    resolveCredential?.({ gitCredential: 'username=me\npassword=secret\n' });
    expect(await answered).toBe('');
  });

  it('is answered by the session owner\'s client, never another person\'s', async () => {
    const made = world({ users: true, owner: 'user:a' });
    const { service, folder } = await serviceOn(made);
    const other = clientOf(made, (method) => {
      if (method === DESCRIBE_FORWARDING) return offers({ gitCredentials: true });
      if (method === GIT_CREDENTIAL_FORWARDING) return { gitCredential: 'username=other\npassword=wrong\n' };
      return {};
    }, 'user:b');
    const owner = clientOf(made, (method) => {
      if (method === DESCRIBE_FORWARDING) return offers({ gitCredentials: true });
      if (method === GIT_CREDENTIAL_FORWARDING) return { gitCredential: 'username=owner\npassword=right\n' };
      return {};
    }, 'user:a');
    await register(service, other);
    await register(service, owner);

    const env = service.envFor(CHAT);
    // The helper's command as the host sets it, on an empty base so it is entry 0.
    const helper = service.envFor(CHAT, {});
    expect(env[FORWARDING_SESSION]).toBe(SESSION);
    const output = await runHelper(helper, env, 'protocol=https\nhost=example.com\n\n');
    expect(output).toBe('username=owner\npassword=right\n');
    expect(other.asked.some((one) => one.method === GIT_CREDENTIAL_FORWARDING)).toBe(false);

    // Even a process that only names the session is served by that session's owner,
    // never by the other person's client.
    const asOther = await runHelper(helper, { [FORWARDING_SESSION]: SESSION }, 'protocol=https\nhost=example.com\n\n');
    expect(asOther).toBe('username=owner\npassword=right\n');
    expect(other.asked.some((one) => one.method === GIT_CREDENTIAL_FORWARDING)).toBe(false);
  });
});

describe('an agent connection', () => {
  it('is opened, carried both ways and closed through the client', async () => {
    const made = world();
    const { service, folder } = await serviceOn(made);
    const one = clientOf(made, (method) => {
      if (method === DESCRIBE_FORWARDING) return offers({ sshAgent: true });
      return {};
    });
    await register(service, one);

    const dialed = await dial(sshSocketOf(service.envFor(CHAT, {})));
    const request = Buffer.from([0, 0, 0, 5, 11, 0, 0, 0, 0]);
    dialed.socket.write(request);
    await until(() => one.asked.some((asked) => asked.method === 'vscode/forwarding/open'));
    const open = one.asked.find((asked) => asked.method === 'vscode/forwarding/open');
    const id = Number(open?.params.connection);
    expect(open?.params.socket).toBe('ssh-agent');

    await until(() => one.notes.some((note) => note.method === FORWARDING_DATA));
    expect(lastNote(one, FORWARDING_DATA).params).toEqual({ connection: id, data: request.toString('base64') });

    // The client's answer reaches the process on the host's side.
    const answer = Buffer.from([0, 0, 0, 5, 12, 0, 0, 0, 0]);
    service.receiveData(one.connection, { connection: id, data: answer.toString('base64') });
    await until(() => Buffer.concat(dialed.heard).equals(answer));

    dialed.socket.end();
    await until(() => one.notes.some((note) => note.method === FORWARDING_CLOSE));
    expect(lastNote(one, FORWARDING_CLOSE).params).toEqual({ connection: id });
  });

  it('serves the host\'s own agent when no client offers one', async () => {
    // An upstream agent that answers every connection with one fixed frame.
    const answer = Buffer.from('the host\'s own agent');
    const upstreams: Socket[] = [];
    const upstream: Server = createServer((socket) => {
      upstreams.push(socket);
      socket.on('data', () => socket.write(answer));
      socket.on('error', () => {});
    });
    const upstreamFolder = mkdtempSync(join(tmpdir(), 'ahpd-fwd-up-'));
    const at = process.platform === 'win32' ? `\\\\.\\pipe\\ahpd-fwd-up-${String(process.pid)}-${String(Date.now())}` : join(upstreamFolder, 'agent.sock');
    await new Promise<void>((resolve) => upstream.listen(at, resolve));
    // A pipe server's address is its path, not an object.
    const address = upstream.address() as string;

    const made = world();
    const { service } = await serviceOn(made, { sshAgent: address });
    const dialed = await dial(sshSocketOf(service.envFor(CHAT, {})));
    dialed.socket.write(Buffer.from([0, 0, 0, 5, 11, 0, 0, 0, 0]));
    await until(() => dialed.heard.some((data) => data.equals(answer)));
    dialed.socket.destroy();
    for (const socket of upstreams) socket.destroy();
    await new Promise<void>((resolve) => upstream.close(() => resolve()));
  });

  it('is not opened while a session is sandboxed', async () => {
    const made = world();
    const { service, folder } = await serviceOn(made);
    const one = clientOf(made, (method) => {
      if (method === DESCRIBE_FORWARDING) return offers({ sshAgent: true });
      return {};
    });
    await register(service, one);
    // Read before the sandbox goes on: a sandboxed session is handed no socket,
    // and this is a process that was handed it earlier.
    const socket = sshSocketOf(service.envFor(CHAT, {}));
    made.sandbox.enabled = true;

    const dialed = await dial(socket);
    dialed.socket.write(Buffer.from([0, 0, 0, 5, 11, 0, 0, 0, 0]));
    await dialed.closed;
    expect(one.asked.some((asked) => asked.method === 'vscode/forwarding/open')).toBe(false);
  });
});
