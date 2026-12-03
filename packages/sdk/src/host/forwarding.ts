import { execFile, spawn } from 'node:child_process';
import { chmodSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { createServer as createHttpServer } from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { createConnection, createServer, type Server, type Socket } from 'node:net';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { applyClientGitConfig } from './clientgitconfig.js';
import type { IClientGitConfigTarget } from './clientgitconfig.js';
import { idOf } from '../sessions/catalog.js';
import { bag } from '../utils/values.js';
import type { Bag } from '../types/common.js';
import type { Connection } from '../types/host.js';
import type { HostContext } from './context.js';

/**
 * The Git credentials and the SSH, GPG and GnuPG `keyboxd` agents a client
 * forwards to the processes this host starts.
 *
 * While the root key `clientForwarding` is on, a client that said
 * `vscode.clientForwarding` at `initialize` is asked what it offers
 * (`vscode/forwarding/describe`), and the host listens on a Git credential
 * socket and an SSH agent socket in a folder of its own, made owner-only under
 * `/tmp`, as VS Code's agent host does inside a Dev Container. A process of a
 * chat on this host is given `SSH_AUTH_SOCK` and a `credential.helper` that
 * reach those sockets, and a request through one is forwarded to the client
 * as `vscode/forwarding/gitCredential`, `open`, `data` and `close`.
 *
 * The method names and the shapes are VS Code's own, so a window that serves
 * its agent host outside a container serves this host too.
 * https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/clientForwardingProtocol.ts
 *
 * Two rules are this host's: only the clients of a session's owner serve that
 * session, and nothing is forwarded while any session on this host has its
 * sandbox on. The first is enforced where the variables are handed out and in
 * the credential request, which names the chat's session; an SSH agent
 * connection cannot name one, so it is served by the newest client that owns
 * a live session on this host, and only sessions whose owner has a client at
 * all are given the socket.
 */

/** The `_meta` key a client says at `initialize`, and the host answers while the key is on. */
export const CLIENT_FORWARDING_CAPABILITY = 'vscode.clientForwarding';

/** Host to client: what the client forwards. */
export const DESCRIBE_FORWARDING = 'vscode/forwarding/describe';
/** Host to client: connect one of the client's agents to the host's socket. */
export const OPEN_FORWARDING = 'vscode/forwarding/open';
/** Either direction: base64 data of an open agent connection. */
export const FORWARDING_DATA = 'vscode/forwarding/data';
/** Either direction: one side closed an agent connection. */
export const FORWARDING_CLOSE = 'vscode/forwarding/close';
/** Host to client: a Git credential helper operation. */
export const GIT_CREDENTIAL_FORWARDING = 'vscode/forwarding/gitCredential';
/** Host to client: the client's Git identity, and the configuration it offers to copy. */
export const GIT_CONFIG_FORWARDING = 'vscode/forwarding/gitConfig';
/** Host to client: the client's GPG public keys, certificates and owner trust, base64-encoded. */
export const GPG_KEYS_FORWARDING = 'vscode/forwarding/gpgKeys';

/** An agent socket of the client. */
export type ClientForwardingSocket = 'ssh-agent' | 'gpg-agent' | 'keyboxd';

/** What a client offers, as `vscode/forwarding/describe` answers. */
export interface ClientForwardingDescription {
  gitConfig: boolean;
  gitCredentials: boolean;
  sshAgent: boolean;
  gpgAgent: boolean;
  keyboxd: boolean;
}

/** A Git credential helper operation, as Git names it. */
export type ClientGitCredentialOperation = 'get' | 'store' | 'erase';

/** The Git identity a client uses, and the configuration it offers to copy. */
export interface ClientGitConfig {
  user: { name?: string; email?: string };
  gitGlobalConfig?: {
    config?: string;
    xdgConfig?: string;
    /** Files a setting names, with their path relative to the home folder. */
    files?: { key: string; path: string; content: string }[];
  };
}

/** The GPG material a client offers, base64-encoded. */
export interface ClientGpgKeys {
  publicKeys?: string;
  certificates?: string;
  ownertrust?: string;
}

/** The variable a helper's process carries, naming the session whose credentials it asks for. */
export const FORWARDING_SESSION = 'AHPD_FORWARDING_SESSION';

/** How long a client is given to answer a request of the host's. */
const ANSWER_TIMEOUT_MS = 30_000;

/** The nothing a client offers. */
const NOTHING: ClientForwardingDescription = {
  gitConfig: false, gitCredentials: false, sshAgent: false, gpgAgent: false, keyboxd: false,
};

/** The name of the credential helper in the folder the host makes. */
const HELPER = 'git-credential-helper.js';

const WINDOWS = process.platform === 'win32';
const execFileAsync = promisify(execFile);

/** One client's connection, and what it said it offers. */
interface Registered {
  readonly connection: Connection;
  description: ClientForwardingDescription | undefined;
  /** Whether the host asked, so a second update does not ask again. */
  asked: boolean;
}

/** One agent connection the host opened on a client's behalf. */
interface Forwarded {
  /** The number the host gave it, which both sides name in a notification. */
  readonly id: number;
  readonly socket: Socket;
  readonly client: Registered;
  open: boolean;
  /** What the process wrote before the client was connected. */
  readonly pending: Buffer[];
}

/** What the forwarding service needs to know from the host. */
export interface ClientForwarding {
  /**
   * The variables a process of `chat` is started with, or nothing while the
   * key is off, a session is sandboxed, or this chat's owner has no client.
   */
  envFor(chat: string, base?: Readonly<Record<string, string | undefined>>): Record<string, string>;
  /** A client said at `initialize` whether it serves forwarding. */
  clientArrived(connection: Connection, said: boolean): void;
  /** A client came back under an id it used before, which carries no capabilities. */
  clientResumed(connection: Connection, said: boolean): void;
  /** A connection went away, and what it forwarded goes with it. */
  clientGone(connection: Connection): void;
  /** A client's `vscode/forwarding/data`, base64 in the protocol. */
  receiveData(connection: Connection, params: Record<string, unknown>): void;
  /** A client's `vscode/forwarding/close`. */
  receiveClose(connection: Connection, params: Record<string, unknown>): void;
  /** Resolves once every client registered so far has been asked what it offers. */
  settled(): Promise<void>;
  /** Follow the root setting: listen while it is on and stop while it is off. */
  update(): Promise<void>;
  /** Close every forwarded connection and remove the folder. */
  close(): Promise<void>;
}

/** What `createClientForwarding` lets a test replace. */
export interface ClientForwardingOptions {
  /** The folder the sockets and the helper go in; a temporary one when absent. */
  folder?: string;
  /** The Node.js that runs the credential helper; this process's when absent. */
  execPath?: string;
  /** The host's own agent, which serves when no client offers one; this process's `SSH_AUTH_SOCK` when absent. */
  sshAgent?: string;
  /** The GPG directories, as `gpgconf --list-dirs` reports them; read from gpgconf when absent. */
  gpgDirs?: () => Promise<Record<string, string> | undefined>;
}

/** A shell word, quoted for the `sh` Git runs a `!` helper with. */
const shellWord = (text: string): string => `'${text.replace(/'/g, `'\\''`)}'`;

/** The directories `gpgconf --list-dirs` prints, one `name:value` per line. */
export const parseGpgDirs = (text: string): Record<string, string> => {
  const found: Record<string, string> = {};
  for (const line of text.split('\n')) {
    const colon = line.indexOf(':');
    if (colon > 0) found[line.slice(0, colon).trim()] = line.slice(colon + 1).trim();
  }
  return found;
};

/** A non-empty string of a client's answer, or nothing. */
const text = (value: unknown): string | undefined => typeof value === 'string' && value !== '' ? value : undefined;

/** The Git configuration a client answered, keeping only the shape the protocol names. */
const readGitConfig = (answer: Bag): ClientGitConfig => {
  const user = bag(answer.user);
  const global = bag(answer.gitGlobalConfig);
  const files = Array.isArray(global.files)
    ? global.files.flatMap((file): { key: string; path: string; content: string }[] => {
      const one = bag(file);
      const key = text(one.key);
      const path = text(one.path);
      const content = text(one.content);
      return key !== undefined && path !== undefined && content !== undefined ? [{ key, path, content }] : [];
    })
    : [];
  const name = text(user.name);
  const email = text(user.email);
  const config = text(global.config);
  const xdgConfig = text(global.xdgConfig);
  return {
    user: { ...(name === undefined ? {} : { name }), ...(email === undefined ? {} : { email }) },
    ...(config === undefined && xdgConfig === undefined && files.length === 0 ? {} : {
      gitGlobalConfig: {
        ...(config === undefined ? {} : { config }),
        ...(xdgConfig === undefined ? {} : { xdgConfig }),
        ...(files.length === 0 ? {} : { files }),
      },
    }),
  };
};

/** Run a command with `input` on its standard input; `undefined` when it is not installed. */
const runWithInput = (command: string, args: readonly string[], input: Buffer): Promise<{ code: number; stderr: string } | undefined> =>
  new Promise((resolve) => {
    const child = spawn(command, [...args], { stdio: ['pipe', 'ignore', 'pipe'] });
    let stderr = '';
    child.stderr.on('data', (data: Buffer) => { stderr += data.toString(); });
    child.once('error', () => resolve(undefined));
    child.once('close', (code) => resolve({ code: code ?? 1, stderr }));
    // A command may exit before it reads its input.
    child.stdin.on('error', () => {});
    child.stdin.end(input);
  });

/**
 * Answers like an SSH agent without keys.
 *
 * SSH then works as without an agent and `ssh-add -l` reports no identities,
 * which is what a process whose client has no agent gets instead of a
 * connection that hangs.
 */
const serveEmptyAgent = (socket: Socket): void => {
  let buffer = Buffer.alloc(0);
  socket.on('error', () => { socket.destroy(); });
  socket.on('data', (data: Buffer) => {
    buffer = Buffer.concat([buffer, data]);
    while (buffer.length >= 4) {
      const length = buffer.readUInt32BE(0);
      if (length > 256 * 1024) {
        socket.destroy();
        return;
      }
      if (buffer.length < 4 + length) return;
      const type = length ? buffer[4] : undefined;
      buffer = buffer.subarray(4 + length);
      // SSH_AGENTC_REQUEST_IDENTITIES is answered with an empty identities answer, anything else with failure.
      socket.write(type === 11
        ? Buffer.from([0, 0, 0, 5, 12, 0, 0, 0, 0])
        : Buffer.from([0, 0, 0, 1, 5]));
    }
  });
};

/**
 * The Git credential helper the host's processes run.
 *
 * It is started with the socket as its first argument and the operation Git
 * gives a helper as its second, reads the request from its standard input and
 * prints the client's answer. With no answer it prints nothing, so Git asks
 * its other helpers or the user.
 */
const HELPER_SCRIPT = `'use strict';
const http = require('http');
const [socketPath, operation] = process.argv.slice(2);
if (operation !== 'get' && operation !== 'store' && operation !== 'erase') {
  process.exit(0);
}
let input = '';
let sent = false;
function send() {
  if (sent) return;
  sent = true;
  const session = process.env.AHPD_FORWARDING_SESSION;
  const body = JSON.stringify({ operation, input, ...(session ? { session } : {}) });
  const req = http.request({ socketPath, path: '/', method: 'POST', headers: { 'Content-Type': 'application/json' } }, res => {
    const chunks = [];
    res.on('data', chunk => chunks.push(chunk));
    res.on('end', () => {
      if (res.statusCode !== 200) return;
      try {
        process.stdout.write(JSON.parse(Buffer.concat(chunks).toString()).output);
      } catch {
        // No answer.
      }
    });
  });
  req.on('error', () => {});
  req.end(body);
}
process.stdin.setEncoding('utf8');
process.stdin.on('data', chunk => {
  input += chunk;
  if (input === '\\n' || input.endsWith('\\n\\n')) send();
});
process.stdin.on('end', send);
`;

export function createClientForwarding(
  ctx: HostContext,
  options: ClientForwardingOptions = {},
): ClientForwarding {
  const execPath = options.execPath ?? process.execPath;
  const ownAgent = options.sshAgent ?? process.env.SSH_AUTH_SOCK;
  /** The clients that said the capability, newest last. */
  const clients: Registered[] = [];
  /** Whether each client id said the capability at `initialize`, which a `reconnect` does not repeat. */
  const said = new Map<string, boolean>();
  /** The agent connections the host holds, by the number it gave each. */
  const forwarded = new Map<number, Forwarded>();
  const servers = new Map<string, Server>();
  /** The GPG sockets the host replaced, which are taken back when it stops. */
  const gpgPaths: string[] = [];
  /** The descriptions still being asked for. */
  let describing = new Set<Promise<void>>();
  let nextConnection = 0;
  let folder: string | undefined;
  let sshPath: string | undefined;
  let gitPath: string | undefined;
  let helperPath: string | undefined;
  let helperValue: string | undefined;
  let pipePrefix: string | undefined;
  let gpgStarted = false;
  let gpgStarting: Promise<void> | undefined;
  /** The updates in the order they were asked for, so on and off do not cross. */
  let changing: Promise<void> = Promise.resolve();
  let closed = false;

  const enabled = (): boolean => !closed && ctx.rootConfig.clientForwarding === true;

  /** Whether any live session on this host has its sandbox on. */
  const sandboxed = (): boolean => {
    for (const [session, held] of ctx.sessions) {
      const chats = held.chats.size === 0 ? [held.defaultChat] : [...held.chats.keys()];
      for (const chat of chats) {
        if (ctx.sandbox.config(session, chat).enabled === 'on') return true;
      }
    }
    return false;
  };

  /** The session a chat belongs to. */
  const sessionOf = (chat: string): string | undefined =>
    ctx.byChat.get(chat)?.uri ?? ctx.subagents.get(chat)?.session;

  /** Whether `connection` is one of the session's owner's clients. */
  const owns = (connection: Connection, session: string): boolean => {
    if (ctx.options.users === undefined) return true;
    const owner = ctx.ownerFor(connection);
    return owner !== undefined && owner === ctx.kept.owner(idOf(session));
  };

  /** Whether a client of the chat's owner is connected, which is what the variables are gated on. */
  const eligible = (chat: string): boolean => {
    if (ctx.options.users === undefined) return true;
    const session = sessionOf(chat);
    return session !== undefined && clients.some((one) => owns(one.connection, session));
  };

  /** Whether `connection` owns a session that is live on this host. */
  const ownsALiveSession = (connection: Connection): boolean => {
    if (ctx.options.users === undefined) return true;
    const owner = ctx.ownerFor(connection);
    if (owner === undefined) return false;
    for (const session of ctx.sessions.keys()) {
      if (ctx.kept.owner(idOf(session)) === owner) return true;
    }
    return false;
  };

  /**
   * The newest client that offers `wanted` and may serve `session`.
   *
   * With no users directory every client may serve every session, so the
   * newest offering one does. Under a users directory the candidates are the
   * session's owner's clients; a session nobody owns has none. A request that
   * names no session, which an agent connection cannot, is served by the
   * newest client that owns a live session.
   */
  const pick = (
    wanted: (description: ClientForwardingDescription) => boolean,
    session?: string,
  ): Registered | undefined => {
    if (sandboxed()) return undefined;
    if (ctx.options.users === undefined) {
      for (let i = clients.length - 1; i >= 0; i--) {
        const one = clients[i];
        if (one !== undefined && one.description !== undefined && wanted(one.description)) return one;
      }
      return undefined;
    }
    if (session === undefined) {
      for (let i = clients.length - 1; i >= 0; i--) {
        const one = clients[i];
        if (one !== undefined && one.description !== undefined && wanted(one.description)
          && ownsALiveSession(one.connection)) return one;
      }
      return undefined;
    }
    const owner = ctx.kept.owner(idOf(session));
    if (owner === undefined) return undefined;
    for (let i = clients.length - 1; i >= 0; i--) {
      const one = clients[i];
      if (one !== undefined && one.description !== undefined && wanted(one.description)
        && ctx.ownerFor(one.connection) === owner) return one;
    }
    return undefined;
  };

  /** The socket path a name gets, a unix socket in the folder or a named pipe on Windows. */
  const socketPath = (at: string, name: string): string =>
    WINDOWS && pipePrefix !== undefined ? `${pipePrefix}-${name}` : join(at, `${name}.sock`);

  /** Listen on `path`, replacing a stale socket, and let the server go when nothing else holds it. */
  const listen = async (name: string, path: string, server: Server): Promise<void> => {
    if (servers.has(name)) return;
    if (!WINDOWS) {
      try {
        if (lstatSync(path).isSocket()) unlinkSync(path);
      } catch { /* nothing there */ }
    }
    await new Promise<void>((resolve, reject) => {
      const failed = (error: Error): void => {
        server.off('listening', listening);
        reject(error);
      };
      const listening = (): void => {
        server.off('error', failed);
        resolve();
      };
      server.once('error', failed);
      server.once('listening', listening);
      server.listen(path);
    });
    if (!WINDOWS) {
      try { chmodSync(path, 0o600); } catch { /* a named pipe has no mode */ }
    }
    server.unref();
    servers.set(name, server);
  };

  /** Stop a server and take the socket it made back. */
  const unlisten = (name: string): void => {
    servers.get(name)?.close();
    servers.delete(name);
  };

  /** Where this host's Git looks for its configuration. */
  const gitConfigTarget = (): IClientGitConfigTarget => {
    const environment = process.env;
    const home = environment.HOME || homedir();
    return {
      home,
      xdgConfigHome: environment.XDG_CONFIG_HOME || join(home, '.config'),
      environment,
      run: async (command, args) => {
        try {
          const { stdout } = await execFileAsync(command, [...args], { cwd: home, env: environment, timeout: 15_000 });
          return { stdout: stdout.toString(), code: 0 };
        } catch (error) {
          const failed = error as { stdout?: string | Buffer; code?: unknown };
          // No `code` is a command that is not installed.
          if (failed.code === undefined) return undefined;
          return { stdout: (failed.stdout ?? '').toString(), code: typeof failed.code === 'number' ? failed.code : 1 };
        }
      },
    };
  };

  /**
   * Ask a client for its Git identity and configuration, and write what it
   * offers. A session that turned its sandbox on while the client answered
   * gets the identity alone.
   */
  const applyGitConfig = async (one: Registered, description: ClientForwardingDescription): Promise<void> => {
    const offersConfig = description.gitConfig && !sandboxed();
    await applyClientGitConfig(gitConfigTarget(), offersConfig, async () => {
      const answer = await one.connection.peer.request(GIT_CONFIG_FORWARDING, {}, ANSWER_TIMEOUT_MS);
      const config = readGitConfig(bag(answer));
      return offersConfig && sandboxed() ? { user: config.user } : config;
    }, (message) => { ctx.log(message); });
  };

  /** Ask one client what it offers, once, until it connects again. */
  const ask = (one: Registered): Promise<void> => {
    if (one.asked) return Promise.resolve();
    one.asked = true;
    const promise = (async () => {
      let description: ClientForwardingDescription;
      try {
        const answer = await one.connection.peer.request(DESCRIBE_FORWARDING, {}, ANSWER_TIMEOUT_MS) as Bag;
        description = {
          gitConfig: answer.gitConfig === true,
          gitCredentials: answer.gitCredentials === true,
          sshAgent: answer.sshAgent === true,
          gpgAgent: answer.gpgAgent === true,
          keyboxd: answer.keyboxd === true,
        };
      } catch (error) {
        description = NOTHING;
        ctx.log.warn(`client forwarding: a client did not describe its forwarding: ${String(error)}`);
      }
      one.description = description;
      // GnuPG on Windows has a socket emulation of its own, which is not forwarded.
      // Before the Git configuration, so signing it enables finds the agent.
      if (description.gpgAgent && !WINDOWS && enabled()) {
        await startGpg(description.keyboxd).catch((error: unknown) => {
          ctx.log.warn(`client forwarding: the GPG agent was not forwarded: ${String(error)}`);
        });
      }
      if (enabled()) {
        await applyGitConfig(one, description).catch((error: unknown) => {
          ctx.log.warn(`client forwarding: the client's Git configuration was not applied: ${String(error)}`);
        });
      }
    })().finally(() => { describing.delete(promise); });
    describing.add(promise);
    return promise;
  };

  /** The GPG plan, read once: where its sockets are, when it has no private keys of its own. */
  const gpgDirs = options.gpgDirs ?? (async (): Promise<Record<string, string> | undefined> => {
    try {
      const { stdout } = await execFileAsync('gpgconf', ['--list-dirs'], { timeout: 5000 });
      return parseGpgDirs(stdout);
    } catch {
      return undefined;
    }
  });

  /** The newest client that offers `wanted`, even while a session is sandboxed. */
  const newest = (wanted: (description: ClientForwardingDescription) => boolean): Registered | undefined => {
    for (let i = clients.length - 1; i >= 0; i--) {
      const one = clients[i];
      if (one !== undefined && one.description !== undefined && wanted(one.description)) return one;
    }
    return undefined;
  };

  /** Import the client's GPG public keys, certificates and owner trust, where its agent replaced the host's. */
  const importGpgKeys = async (importKeys: boolean, importOwnertrust: boolean): Promise<void> => {
    const client = newest((description) => description.gpgAgent);
    if (client === undefined) return;
    const answer = bag(await client.connection.peer.request(GPG_KEYS_FORWARDING, {}, ANSWER_TIMEOUT_MS));
    const publicKeys = text(answer.publicKeys);
    const certificates = text(answer.certificates);
    const ownertrust = text(answer.ownertrust);
    const imports: [string, string[], string | undefined][] = [
      ['gpg', ['--import', '--import-options', 'restore'], importKeys ? publicKeys : undefined],
      ['gpgsm', ['--import'], importKeys ? certificates : undefined],
      ['gpg', ['--import-ownertrust'], importOwnertrust ? ownertrust : undefined],
    ];
    const failures: string[] = [];
    for (const [command, args, content] of imports) {
      if (content === undefined) continue;
      const result = await runWithInput(command, args, Buffer.from(content, 'base64'));
      if (result === undefined) {
        ctx.log(`client forwarding: ${command} is not installed, so its keys were not imported`);
      } else if (result.code !== 0) {
        failures.push(`${command} ${args[0]}: ${result.stderr.trim()}`);
      }
    }
    if (failures.length > 0) throw new Error(failures.join('\n'));
  };

  /** Start the GPG agent and `keyboxd` listeners, once, where the client's GnuPG can serve. */
  const startGpg = (keyboxd: boolean): Promise<void> => {
    if (gpgStarted || gpgStarting !== undefined) return gpgStarting ?? Promise.resolve();
    gpgStarting = (async () => {
      if (!enabled() || WINDOWS) return;
      const dirs = await gpgDirs();
      const agent = dirs?.['agent-socket'];
      if (dirs === undefined || agent === undefined) {
        ctx.log('client forwarding: GnuPG is not installed here, so its agent is not forwarded');
        return;
      }
      const home = dirs.homedir;
      if (home !== undefined) {
        let keys: string[] = [];
        try { keys = readdirSync(join(home, 'private-keys-v1.d')); } catch { /* no private keys */ }
        if (keys.length > 0) {
          ctx.log('client forwarding: GnuPG here has private keys, so its agent is not forwarded');
          return;
        }
      }
      if (!enabled()) return;
      mkdirSync(dirname(agent), { recursive: true, mode: 0o700 });
      await listen('gpg-agent', agent, createServer((socket) => forward(socket, 'gpg-agent')));
      gpgPaths.push(agent);
      const box = keyboxd ? dirs['keyboxd-socket'] : undefined;
      if (box !== undefined) {
        mkdirSync(dirname(box), { recursive: true, mode: 0o700 });
        await listen('keyboxd', box, createServer((socket) => forward(socket, 'keyboxd')));
        gpgPaths.push(box);
      }
      gpgStarted = true;
      const isFile = (name: string): boolean => {
        if (home === undefined) return false;
        try { return statSync(join(home, name)).isFile(); } catch { return false; }
      };
      // A keyring of the host's own is kept, and so is the client's, as the forwarded agent serves it.
      const importKeys = box === undefined && !isFile('pubring.kbx') && !isFile('pubring.gpg');
      const importOwnertrust = !isFile('trustdb.gpg');
      if (importKeys || importOwnertrust) {
        // Only now, as importing would otherwise start an agent of its own.
        await importGpgKeys(importKeys, importOwnertrust).catch((error: unknown) => {
          ctx.log.warn(`client forwarding: the client's GPG keys were not imported: ${String(error)}`);
        });
      }
    })().catch((error: unknown) => {
      ctx.log.warn(`client forwarding: the GPG agent was not forwarded: ${String(error)}`);
    }).finally(() => {
      if (!gpgStarted) gpgStarting = undefined;
    });
    return gpgStarting;
  };

  /** Stop the GPG listeners and take back the sockets they replaced. */
  const stopGpg = (): void => {
    unlisten('gpg-agent');
    unlisten('keyboxd');
    for (const path of gpgPaths.splice(0)) {
      if (WINDOWS) continue;
      try { unlinkSync(path); } catch { /* already gone */ }
    }
    gpgStarted = false;
    gpgStarting = undefined;
  };

  /** Forward `socket` to an agent the client opened, numbering the connection. */
  const forward = (socket: Socket, name: ClientForwardingSocket): void => {
    const client = pick(name === 'ssh-agent' ? (description) => description.sshAgent
      : name === 'gpg-agent' ? (description) => description.gpgAgent
        : (description) => description.keyboxd);
    if (client === undefined) {
      /**
       * A session may have turned its sandbox on, in which case nothing is
       * forwarded and the process is not given the socket at all. An SSH
       * connection that was already open gets an empty agent rather than the
       * host's own, so no client's anything crosses.
       */
      if (name === 'ssh-agent') {
        if (sandboxed()) socket.destroy();
        else if (ownAgent !== undefined) proxied(socket, ownAgent);
        else serveEmptyAgent(socket);
      } else {
        socket.destroy();
      }
      return;
    }
    const id = ++nextConnection;
    const one: Forwarded = { id, socket, client, open: false, pending: [] };
    forwarded.set(id, one);
    socket.on('error', () => { socket.destroy(); });
    socket.on('data', (data: Buffer) => {
      // The close handler below takes the connection out and tells the client.
      if (sandboxed()) {
        one.socket.destroy();
        return;
      }
      if (one.open) client.connection.peer.notify(FORWARDING_DATA, { connection: id, data: data.toString('base64') });
      else one.pending.push(data);
    });
    socket.on('close', () => {
      if (forwarded.get(id) !== one) return;
      forwarded.delete(id);
      if (one.open) client.connection.peer.notify(FORWARDING_CLOSE, { connection: id });
    });
    void client.connection.peer.request(OPEN_FORWARDING, { connection: id, socket: name }, ANSWER_TIMEOUT_MS).then(() => {
      if (forwarded.get(id) !== one) {
        client.connection.peer.notify(FORWARDING_CLOSE, { connection: id });
        return;
      }
      if (sandboxed()) {
        forwarded.delete(id);
        socket.destroy();
        client.connection.peer.notify(FORWARDING_CLOSE, { connection: id });
        return;
      }
      one.open = true;
      for (const data of one.pending.splice(0)) {
        client.connection.peer.notify(FORWARDING_DATA, { connection: id, data: data.toString('base64') });
      }
    }, (error: unknown) => {
      if (forwarded.get(id) === one) {
        forwarded.delete(id);
        socket.destroy();
      }
      ctx.log.warn(`client forwarding: the client could not open its ${name}: ${String(error)}`);
    });
  };

  /** Hand `socket` to the host's own agent, which is why a host without a client still serves one. */
  const proxied = (socket: Socket, upstream: string): void => {
    const target = createConnection(upstream);
    target.on('error', () => socket.destroy());
    target.on('close', () => socket.destroy());
    socket.on('error', () => { socket.destroy(); });
    socket.on('close', () => target.destroy());
    socket.pipe(target).pipe(socket);
  };

  /** The Git credential request a helper sent, answered with the client's output. */
  const answerCredential = async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(Buffer.from(chunk as Buffer));
    let said: Bag;
    try { said = JSON.parse(Buffer.concat(chunks).toString()) as Bag; }
    catch { response.writeHead(400).end(); return; }
    const operation = said.operation;
    if (operation !== 'get' && operation !== 'store' && operation !== 'erase') {
      response.writeHead(400).end();
      return;
    }
    if (typeof said.input !== 'string') {
      response.writeHead(400).end();
      return;
    }
    const session = typeof said.session === 'string' && said.session !== '' ? said.session : undefined;
    const client = pick((description) => description.gitCredentials, session);
    // Without a client, Git asks its other helpers or the person.
    if (client === undefined) {
      response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ output: '' }));
      return;
    }
    try {
      const answer = await client.connection.peer.request(
        GIT_CREDENTIAL_FORWARDING,
        { operation, input: said.input },
        ANSWER_TIMEOUT_MS,
      ) as Bag;
      const output = typeof answer.gitCredential === 'string' ? answer.gitCredential : '';
      /*
       * A session may have turned its sandbox on, the key may have gone off,
       * or the client may have left while a credential manager asked its
       * person for a password. The answer is dropped rather than handed to a
       * process the setting no longer covers.
       */
      const left = !clients.includes(client) || !enabled();
      const withheld = sandboxed() || left;
      response.writeHead(200, { 'Content-Type': 'application/json' })
        .end(JSON.stringify({ output: withheld ? '' : output }));
    } catch (error) {
      ctx.log.warn(`client forwarding: the client did not answer a Git credential request: ${String(error)}`);
      response.writeHead(502).end();
    }
  };

  /** Start listening, in a folder of the host's own. */
  const open = async (): Promise<void> => {
    if (folder !== undefined) return;
    const at = options.folder ?? mkdtempSync(join(WINDOWS ? tmpdir() : '/tmp', 'ahpd-fwd-'));
    mkdirSync(at, { recursive: true, mode: 0o700 });
    chmodSync(at, 0o700);
    pipePrefix = `\\\\.\\pipe\\ahpd-fwd-${crypto.randomUUID()}`;
    const helper = join(at, HELPER);
    writeFileSync(helper, HELPER_SCRIPT, { mode: 0o600 });
    const git = socketPath(at, 'git');
    const ssh = socketPath(at, 'ssh-agent');
    const started: Server[] = [];
    try {
      const gitServer = createHttpServer((request, response) => { void answerCredential(request, response); });
      started.push(gitServer);
      await listen('git', git, gitServer);
      const sshServer = createServer((socket) => {
        socket.on('error', () => { socket.destroy(); });
        forward(socket, 'ssh-agent');
      });
      started.push(sshServer);
      await listen('ssh-agent', ssh, sshServer);
    } catch (error) {
      for (const server of started) server.close();
      servers.clear();
      pipePrefix = undefined;
      try { rmSync(at, { recursive: true, force: true }); } catch { /* it was never made */ }
      throw error;
    }
    folder = at;
    sshPath = ssh;
    gitPath = git;
    helperPath = helper;
    // Appended after the configured helpers, it serves what they cannot, also after a URL resets the list.
    helperValue = `!f() { ${shellWord(execPath)} ${shellWord(helper)} ${shellWord(git)} "$@"; }; f`;
    for (const one of clients) void ask(one);
  };

  /** Stop listening and remove the folder and everything forwarded through it. */
  const stop = async (): Promise<void> => {
    for (const one of forwarded.values()) one.socket.destroy();
    forwarded.clear();
    stopGpg();
    for (const server of servers.values()) server.close();
    servers.clear();
    const at = folder;
    folder = undefined;
    sshPath = undefined;
    gitPath = undefined;
    helperPath = undefined;
    helperValue = undefined;
    pipePrefix = undefined;
    if (at !== undefined) {
      try { rmSync(at, { recursive: true, force: true }); }
      catch (error) { ctx.log.warn(`client forwarding: could not remove ${at}: ${String(error)}`); }
    }
  };

  /** Add a connection that said the capability, replacing what it said under the same id before. */
  const add = (connection: Connection): void => {
    if (closed) return;
    for (let i = clients.length - 1; i >= 0; i--) {
      const held = clients[i];
      if (held === undefined) continue;
      if (held.connection === connection || held.connection.clientId === connection.clientId) {
        clients.splice(i, 1);
        for (const [id, one] of forwarded) {
          if (one.client !== held) continue;
          forwarded.delete(id);
          one.socket.destroy();
        }
      }
    }
    const one: Registered = { connection, description: undefined, asked: false };
    clients.push(one);
    if (enabled() && folder !== undefined) void ask(one);
  };

  const clientArrived = (connection: Connection, says: boolean): void => {
    said.set(connection.clientId, says);
    if (says) add(connection);
  };

  const clientResumed = (connection: Connection, says: boolean): void => {
    if (says) said.set(connection.clientId, true);
    if (said.get(connection.clientId) === true) add(connection);
  };

  const clientGone = (connection: Connection): void => {
    for (let i = clients.length - 1; i >= 0; i--) {
      const gone = clients[i];
      if (gone === undefined || gone.connection !== connection) continue;
      clients.splice(i, 1);
      for (const [id, one] of forwarded) {
        if (one.client !== gone) continue;
        forwarded.delete(id);
        one.socket.destroy();
      }
    }
    // Lets the host's own GPG agent take its socket back when no client offers one now.
    if (!clients.some((one) => one.description?.gpgAgent === true)) stopGpg();
  };

  const receiveData = (connection: Connection, params: Record<string, unknown>): void => {
    const one = forwarded.get(Number(params.connection));
    if (one === undefined || one.client.connection !== connection) return;
    // The socket's close handler takes it out and tells the client.
    if (sandboxed()) {
      one.socket.destroy();
      return;
    }
    if (typeof params.data !== 'string') return;
    one.socket.write(Buffer.from(params.data, 'base64'));
  };

  const receiveClose = (connection: Connection, params: Record<string, unknown>): void => {
    const id = Number(params.connection);
    const one = forwarded.get(id);
    if (one === undefined || one.client.connection !== connection) return;
    forwarded.delete(id);
    one.socket.end();
  };

  const envFor = (chat: string, base: Readonly<Record<string, string | undefined>> = process.env): Record<string, string> => {
    if (!enabled() || sandboxed() || folder === undefined || sshPath === undefined
      || gitPath === undefined || helperPath === undefined || helperValue === undefined) return {};
    if (!eligible(chat)) return {};
    const session = sessionOf(chat);
    const env: Record<string, string> = {
      SSH_AUTH_SOCK: sshPath,
      ...(session === undefined ? {} : { [FORWARDING_SESSION]: session }),
    };
    // Appended to the Git configuration the child's own environment carries.
    const count = Number(base.GIT_CONFIG_COUNT);
    const index = Number.isSafeInteger(count) && count > 0 ? count : 0;
    env[`GIT_CONFIG_KEY_${index}`] = 'credential.helper';
    env[`GIT_CONFIG_VALUE_${index}`] = helperValue;
    env.GIT_CONFIG_COUNT = String(index + 1);
    return env;
  };

  const settled = async (): Promise<void> => {
    await changing.catch(() => undefined);
    await Promise.all([...describing]);
  };

  const update = (): Promise<void> => {
    changing = changing
      .then(() => (enabled() ? open() : stop()))
      .catch((error: unknown) => { ctx.log.warn(`client forwarding: ${String(error)}`); });
    return changing;
  };

  const close = async (): Promise<void> => {
    if (closed) return;
    closed = true;
    clients.length = 0;
    said.clear();
    await changing.catch(() => undefined);
    await stop();
    await Promise.all([...describing]);
  };

  return { envFor, clientArrived, clientResumed, clientGone, receiveData, receiveClose, settled, update, close };
}
