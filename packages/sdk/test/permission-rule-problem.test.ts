/*
 * A permission rule that can match nothing is said once, by name, as the host
 * reads the rules for a question. A bare name with a wildcard is compared with
 * a tool's whole name, since only a specifier reads a wildcard, so `mcp__board__*`
 * allowed nothing and said nothing.
 */

import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { permissionRuleProblem } from '../src/access/permissionrules.js';
import { createHost } from '../src/host.js';
import { ROOT } from '../src/host/channels.js';
import { fileResources } from '../src/resources/resources.js';
import { echo } from '../../../examples/echo/agent.js';
import type { Agent, Start } from '../src/types/agent.js';
import type { Bag } from '../src/types/common.js';
import type { Peer } from '../src/types/rpc.js';
import type { Session } from '../src/types/session.js';
import { WAIT_MS } from '../../../tools/wait.ts';
import { clearFolder } from '../../../tools/holders.ts';

it('names a bare wildcard rule, and the Mcp form that would match its server', () => {
  expect(permissionRuleProblem('mcp__board__*')).toBe(
    'permission rule "mcp__board__*" matches no tool, since a wildcard is read only inside a specifier: write Mcp(board) for every tool of that MCP server, or Mcp(board/<tool>) for one',
  );
  expect(permissionRuleProblem('Read*')).toBe(
    'permission rule "Read*" matches no tool, since a wildcard is read only inside a specifier, as in Shell(npm run *)',
  );
});

it('names a rule that does not parse', () => {
  expect(permissionRuleProblem('Shell(x')).toBe(
    'permission rule "Shell(x" is not a rule and matches nothing: write a tool name, or Tool(specifier) with balanced parentheses',
  );
});

it('says nothing of a rule in any form the matcher reads', () => {
  for (const rule of ['Mcp(board)', 'Mcp(board/read)', 'Shell(npm run *)', 'Read(./src/**)', 'Edit(*)', 'bash', 'mcp__board__read']) {
    expect(permissionRuleProblem(rule), rule).toBeUndefined();
  }
});

const SESSION = 'ahp-session:/one';
let CHAT = '';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ahpd-rule-problem-'));
  const home = join(dir, 'home');
  mkdirSync(home);
  vi.stubEnv('HOME', home);
  vi.stubEnv('USERPROFILE', home);
});
afterEach(() => {
  vi.unstubAllEnvs();
  clearFolder(dir);
});

const settle = async (times = 8): Promise<void> => {
  for (let i = 0; i < times; i++) await new Promise((done) => { setTimeout(done, 0); });
};

const until = async (ready: () => boolean, what: string, ms = WAIT_MS): Promise<void> => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (ready()) return;
    await settle(1);
  }
  throw new Error(`${what} never happened in ${ms} ms`);
};

/** A client keeping every action it was sent. */
const listening = (): Peer & { heard: Bag[] } => {
  const heard: Bag[] = [];
  return {
    heard,
    send: () => {},
    notify: (method, params) => { if (method === 'action') heard.push((params as { action: Bag }).action); },
    request: async () => ({}),
    answered: () => {},
    close: () => {},
  };
};

/** The echo backend, asking a person about one call in every turn it is sent. */
const asking = (): Agent => {
  const base = echo({ path: dir, pace: 50 });
  return {
    ...base,
    create: (start: Start): Session => {
      const session = base.create(start) as Session;
      return {
        ...session,
        sendMessage: (...args: Parameters<Session['sendMessage']>) => {
          session.sendMessage(...args);
          const turnId = args[0];
          const toolCallId = `call-${turnId}`;
          start.emit('chat', { type: 'chat/toolCallStart', turnId, toolCallId, toolName: 'bash', displayName: 'Bash' });
          start.emit('chat', { type: 'chat/toolCallReady', turnId, toolCallId, invocationMessage: 'Run ls', toolInput: 'ls', confirmationTitle: 'Run Bash?' });
        },
      };
    },
  };
};

/** A host serving the echo backend, with every line it logs kept by level. */
const serving = async (warnings: string[]) => {
  const host = createHost({
    path: dir,
    agents: [asking()],
    resources: fileResources(),
    onEvent: (message, level) => { if (level === 'warn') warnings.push(message); },
  });
  const p = listening();
  const client = host.accept(p);
  await client.handle({ method: 'initialize', params: { clientId: 'window', protocolVersions: ['0.9.0'], initialSubscriptions: [ROOT] } });
  await client.handle({ method: 'createSession', params: { channel: SESSION, provider: 'echo' } });
  CHAT = ((await client.handle({ method: 'subscribe', params: { channel: SESSION } })) as { snapshot: { state: { defaultChat: string } } }).snapshot.state.defaultChat;
  await client.handle({ method: 'subscribe', params: { channel: CHAT } });
  const dispatch = async (channel: string, action: Bag): Promise<void> => {
    await client.handle({ method: 'dispatchAction', params: { channel, action } });
    await settle();
  };
  /** A turn begun, and the question its backend puts in it. */
  const turn = async (turnId: string): Promise<void> => {
    // A start while the chat's turn runs is queued under a host turn id (#41279),
    // so a second turn waits for the one in front to end.
    await until(() => {
      const open = new Set<string>();
      for (const one of p.heard) {
        if (one.type === 'chat/turnStarted') open.add(String(one.turnId));
        else if (one.type === 'chat/turnComplete' || one.type === 'chat/turnCancelled' || one.type === 'chat/error') open.delete(String(one.turnId));
      }
      return open.size === 0;
    }, 'the turn in front to end');
    await dispatch(CHAT, { type: 'chat/turnStarted', turnId, startedAt: new Date().toISOString(), message: { text: 'a turn long enough to be asked about', origin: { kind: 'user' } } });
    await until(() => p.heard.some((one) => one.type === 'chat/toolCallReady' && one.turnId === turnId), 'the question');
    await settle();
  };
  return { host, dispatch, turn };
};

it('says a rule that can match nothing once, across two questions on the same rules', async () => {
  const warnings: string[] = [];
  const { host, dispatch, turn } = await serving(warnings);
  await dispatch(SESSION, { type: 'session/configChanged', config: { permissions: { allow: ['mcp__board__*'], deny: [] } } });
  await turn('t1');
  await dispatch(CHAT, {
    type: 'chat/toolCallConfirmed', turnId: 't1', toolCallId: 'call-t1', approved: true, confirmed: 'user-action', selectedOptionId: 'allow-once',
  });
  await turn('t2');
  const said = warnings.filter((line) => line.includes('"mcp__board__*"'));
  expect(said).toHaveLength(1);
  expect(said[0]).toContain('write Mcp(board)');
  await host.close();
});
