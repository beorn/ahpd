/**
 * What an ACP agent's program says of itself on `initialize`, read once at a
 * probe with no session.
 *
 * A record that runs its shipped row's own command has the program spawned
 * with the row's own arguments, asked `initialize` and nothing else, and
 * closed with everything it started. `agy acp --process-per-session` answered
 * this on 2026-12-08, with agy 1.5.25:
 *
 *     agentInfo { name: "Antigravity ACP Server", version: "1.5.25" }
 *     agentCapabilities { loadSession, promptCapabilities { image, embeddedContext },
 *       sessionCapabilities { resume, close, load, list, additionalDirectories, fork },
 *       mcpCapabilities { http }, auth { logout }, _meta { antigravity } }
 *     authMethods [{ id: "oauth-personal", name: "Log in with Google", description }, ...]
 *
 * What is kept is plain text and flags: the agent's name, title and version,
 * the protocol version, what it can do, and each sign-in method's id, name,
 * type and description. A terminal method's arguments and environment, and
 * every `_meta`, are never kept. Every string is the program's own text, so
 * it is cut short and kept free of control characters, and a view shows it
 * only as text.
 */

import type { InitializeResponse } from '@agentclientprotocol/sdk';
import { isRecord } from '@ahpd/sdk';
import { connectAcp } from './connection.js';
import type { AcpConnection } from './types.js';

/**
 * How long an initialize read may run.
 *
 * A cold `kilo acp` answered in about 4.8 s and a cold `opencode acp` in about
 * 3.2 s on 2026-12-08, and a machine under load can take several times that.
 * The read is not inside a check's probe bound: it runs beside a start, and
 * what it finds is drawn when it arrives.
 */
export const INITIALIZE_READ_MS = 20_000;

/** How many reads spawn a program at once. */
const READ_SLOTS = 2;

/** What a read found: the facts it kept, or why it found none. */
export interface InitializeRead {
  /** What the program said of itself, for an answer that named a protocol version. */
  about?: AgentAbout;
  /** Why the read found nothing: `timed out`, `could not start`, or how the program exited. */
  missed?: string;
}

/** What a program can do, as its `initialize` answer said it, each flag false where it said nothing. */
export interface AgentAboutCapabilities {
  /** `loadSession`: a session can be opened again with its history. */
  loadSession: boolean;
  /** `promptCapabilities`: what a prompt may carry beyond text. */
  prompt: { image: boolean; audio: boolean; embeddedContext: boolean };
  /** `mcpCapabilities`: the MCP transports it takes beside stdio. */
  mcp: { http: boolean; sse: boolean };
  /** `sessionCapabilities`: what it does with its sessions. */
  sessions: { list: boolean; resume: boolean; fork: boolean; close: boolean; delete: boolean; additionalDirectories: boolean };
  /** `auth`: what it does with its sign-in. */
  auth: { logout: boolean };
}

/** One sign-in method the program offers, as plain text. */
export interface AgentAboutMethod {
  id: string;
  name: string;
  /** `agent`, `terminal`, or what the program named; `agent` where it named none, as ACP says. */
  type: string;
  description?: string;
}

/** What one `initialize` answer said, as plain text and flags. */
export interface AgentAbout {
  /** The ACP version the program speaks. */
  protocolVersion: number;
  /** `agentInfo`, where the program sent one. */
  agent?: { name: string; title?: string; version?: string };
  capabilities: AgentAboutCapabilities;
  /** At most `METHODS_KEPT`, in the program's order. */
  authMethods: AgentAboutMethod[];
}

/** The longest name, title, version or id kept. */
export const NAME_CHARS = 200;
/** The longest description kept. */
export const DESCRIPTION_CHARS = 500;
/** The most sign-in methods kept. */
export const METHODS_KEPT = 16;

/** Control and format characters, which no text a view shows may hold. */
const CONTROL = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu;

/** A string the program sent, as one line of plain text cut to `max`, or nothing for none. */
export const plainText = (value: unknown, max: number): string | undefined => {
  if (typeof value !== 'string') return undefined;
  const text = value.replace(CONTROL, ' ').replace(/\s+/g, ' ').trim();
  if (text === '') return undefined;
  return text.length > max ? `${text.slice(0, max - 3)}...` : text;
};

/** Whether a capability is advertised: ACP says one by its key holding something other than null. */
const said = (value: unknown): boolean => value !== undefined && value !== null && value !== false;

/** Read `initialize`'s answer into what is kept, or nothing for an answer with no protocol version. */
export const aboutOf = (answer: InitializeResponse | undefined): AgentAbout | undefined => {
  if (answer === undefined || typeof answer.protocolVersion !== 'number' || !Number.isInteger(answer.protocolVersion)) return undefined;
  const caps = isRecord(answer.agentCapabilities) ? answer.agentCapabilities : {};
  const prompt = isRecord(caps.promptCapabilities) ? caps.promptCapabilities : {};
  const mcp = isRecord(caps.mcpCapabilities) ? caps.mcpCapabilities : {};
  const sessions = isRecord(caps.sessionCapabilities) ? caps.sessionCapabilities : {};
  const auth = isRecord(caps.auth) ? caps.auth : {};
  const info = isRecord(answer.agentInfo) ? answer.agentInfo : undefined;
  const name = plainText(info?.name, NAME_CHARS);
  const title = plainText(info?.title, NAME_CHARS);
  const version = plainText(info?.version, NAME_CHARS);
  const authMethods: AgentAboutMethod[] = [];
  for (const one of Array.isArray(answer.authMethods) ? answer.authMethods : []) {
    if (authMethods.length === METHODS_KEPT) break;
    if (!isRecord(one)) continue;
    // Read as a plain record: a program may name a `type` this SDK's union does not.
    const method: Record<string, unknown> = one;
    const id = plainText(method['id'], NAME_CHARS);
    const named = plainText(method['name'], NAME_CHARS);
    if (id === undefined || named === undefined) continue;
    const description = plainText(method['description'], DESCRIPTION_CHARS);
    authMethods.push({
      id,
      name: named,
      type: plainText(method['type'], NAME_CHARS) ?? 'agent',
      ...(description === undefined ? {} : { description }),
    });
  }
  return {
    protocolVersion: answer.protocolVersion,
    ...(name === undefined ? {} : {
      agent: { name, ...(title === undefined ? {} : { title }), ...(version === undefined ? {} : { version }) },
    }),
    capabilities: {
      loadSession: caps.loadSession === true,
      prompt: { image: prompt['image'] === true, audio: prompt['audio'] === true, embeddedContext: prompt['embeddedContext'] === true },
      mcp: { http: mcp['http'] === true, sse: mcp['sse'] === true },
      sessions: {
        list: said(sessions['list']),
        resume: said(sessions['resume']),
        fork: said(sessions['fork']),
        close: said(sessions['close']),
        delete: said(sessions['delete']),
        additionalDirectories: said(sessions['additionalDirectories']),
      },
      auth: { logout: said(auth['logout']) },
    },
    authMethods,
  };
};

/** The reads running now, by program and arguments, so records on one program spawn it once. */
const running = new Map<string, Promise<InitializeRead>>();

/** The reads that have a slot now, at most `READ_SLOTS`. */
let spawning = 0;

/** The reads waiting for a slot, in the order they asked. */
const waiting: (() => void)[] = [];

/** Wait for one of the `READ_SLOTS`, and take it. */
const takeSlot = async (): Promise<void> => {
  if (spawning < READ_SLOTS) {
    spawning += 1;
    return;
  }
  await new Promise<void>((resolve) => { waiting.push(resolve); });
};

/** Give the slot back: to the next read waiting for it, or to the count. */
const giveSlot = (): void => {
  const next = waiting.shift();
  if (next === undefined) spawning -= 1;
  else next();
};

/**
 * Why a program is gone, as the miss line says it. Nothing the program wrote
 * is read: the exit code and the signal are the whole of it.
 */
export const goneReason = (connection: Pick<AcpConnection, 'exit'>): string => {
  const exit = connection.exit();
  if (exit === undefined) return 'could not start';
  if (exit.code !== null) return `exited with code ${exit.code}`;
  return 'exited';
};

/**
 * Spawn the program once with the row's arguments, ask `initialize` and
 * nothing else, and close it, whatever it answered.
 *
 * The program runs with the session's environment, and nothing it writes is
 * logged: no `log` reaches the connection. An answer that does not come
 * within `limitMs` is `timed out`, a program that goes without answering is
 * `could not start` or how it exited, and an answer with no protocol version
 * is a read that found nothing. Never rejects. A read of the same program with
 * the same arguments while one runs is that read, and `onMiss` is called once,
 * by the read that started it. At most `READ_SLOTS` reads spawn a program at
 * once, so a start with several agents does not start them all together.
 */
export const readInitialize = async (
  program: string,
  args: readonly string[],
  env: Readonly<Record<string, string>>,
  limitMs: number = INITIALIZE_READ_MS,
  onMiss?: (reason: string) => void,
): Promise<InitializeRead> => {
  const key = [program, ...args].join('\0');
  const held = running.get(key);
  if (held !== undefined) return held;
  const missed = (reason: string): InitializeRead => {
    onMiss?.(reason);
    return { missed: reason };
  };
  const read = (async (): Promise<InitializeRead> => {
    await takeSlot();
    try {
      let connection: AcpConnection;
      try {
        connection = connectAcp({ command: program, args: [...args], base: { ...env }, handlers: { update: () => {} } });
      } catch {
        return missed('could not start');
      }
      let timer: ReturnType<typeof setTimeout> | undefined;
      const limit = new Promise<undefined>((resolve) => {
        timer = setTimeout(() => { resolve(undefined); }, limitMs);
        timer.unref?.();
      });
      try {
        const answer = await Promise.race([
          connection.initialize().then((reply) => ({ reply }), (why) => ({ failed: why })),
          limit,
        ]);
        if (answer === undefined) return missed('timed out');
        if ('failed' in answer) return missed(goneReason(connection));
        const about = aboutOf(answer.reply);
        return about === undefined ? {} : { about };
      } finally {
        if (timer !== undefined) clearTimeout(timer);
        await connection.close().catch(() => {});
      }
    } finally {
      giveSlot();
    }
  })();
  running.set(key, read);
  void read.finally(() => { running.delete(key); });
  return read;
};
