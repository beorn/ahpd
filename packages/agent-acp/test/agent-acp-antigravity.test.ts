import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, expect, it } from 'vitest';
import type { Account, Bag, BoundTool, Emit, Session, Start } from '@ahpd/sdk';
import { DEFAULT_CLIENT_TOOL_TIMEOUT_MS } from '../../sdk/src/tools/clientcalls.js';
import { acpAgent } from '../src/index.js';
import type { AcpOptions } from '../src/types.js';
import { clearFolderSoon } from '../../../tools/holders.ts';
import { WAIT_MS } from '../../../tools/wait.ts';

/*
 * Antigravity's `_meta.antigravity` ACP extensions and inline error handling.
 *
 * Every test drives the real scripted subprocess (`test/fixtures/acp-server.mjs`)
 * and verifies wire requests written to `ACP_LOG`, emitted AHP actions, and
 * `Start.onAccount` callbacks.
 */

const FIXTURE = fileURLToPath(new URL('./fixtures/acp-server.mjs', import.meta.url));

const made: string[] = [];
const started: Session[] = [];

afterEach(async () => {
  for (const session of started.splice(0)) await session.close();
  for (const path of made.splice(0)) await clearFolderSoon(path);
});

const scratch = (): string => {
  const path = mkdtempSync(join(tmpdir(), 'ahpd-acp-antigravity-'));
  made.push(path);
  return path;
};

const until = async (check: () => boolean, ms = WAIT_MS): Promise<void> => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (check()) return;
    await new Promise((resolve) => { setTimeout(resolve, 1); });
  }
  throw new Error(`still waiting after ${ms} ms`);
};

const requestsOf = (log: string): { method?: string; params?: Bag }[] =>
  readFileSync(log, 'utf8')
    .trim()
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line) as { method?: string; params?: Bag });

const endingsOf = (actions: Bag[]): Bag[] => actions.filter((action) =>
  action.type === 'chat/turnComplete' || action.type === 'chat/turnCancelled' || action.type === 'chat/error');

async function openSession(
  flags: string[],
  startOver: Partial<Start> = {},
  optionsOver: Partial<AcpOptions> = {},
) {
  const log = join(scratch(), 'requests.jsonl');
  const actions: Bag[] = [];
  const logged: string[] = [];
  const accounts: Account[] = [];
  const emit: Emit = (_channel, action) => { actions.push(action as Bag); };
  const agent = acpAgent({
    command: process.execPath,
    args: [FIXTURE, ...flags],
    env: { ACP_LOG: log },
    provider: 'antigravity-test',
    log: (line) => { logged.push(line); },
    ...optionsOver,
  });
  const session = await agent.create({
    uri: 'ahp-session:/agy',
    chatUri: 'ahp-chat:/agy',
    settings: {},
    schema: () => ({ type: 'object', properties: {} }),
    emit,
    clientToolTimeoutMs: DEFAULT_CLIENT_TOOL_TIMEOUT_MS,
    trusted: () => true,
    onAccount: (account) => { accounts.push(account); },
    ...startOver,
  });
  started.push(session);
  return { session, log, actions, logged, accounts };
}

async function runTurn(session: Session, actions: Bag[], turnId: string, text: string, turnOptions?: { instructions?: () => string[] }): Promise<Bag> {
  const before = endingsOf(actions).length;
  session.sendMessage(turnId, text, undefined, undefined, turnOptions);
  await until(() => endingsOf(actions).length > before);
  return endingsOf(actions)[before] as Bag;
}

it('sends session instructions via _meta.antigravity.systemPrompt.append and does not prepend them to the first prompt', async () => {
  const { session, log, actions, logged } = await openSession(['--antigravity'], {
    instructions: ['Stay concise.', 'Cite files.'],
  });

  const opened = requestsOf(log).find((one) => one.method === 'session/new');
  expect(opened?.params?.['_meta']).toEqual({
    antigravity: {
      systemPrompt: {
        append: 'Stay concise.\n\nCite files.',
      },
    },
  });

  const end = await runTurn(session, actions, 't1', 'what are these blocks?');
  expect(end.type).toBe('chat/turnComplete');

  const prompt = requestsOf(log).find((one) => one.method === 'session/prompt');
  expect(prompt?.params?.['prompt']).toEqual([{ type: 'text', text: 'what are these blocks?' }]);
  expect(logged.some((line) => line.includes('open the first prompt'))).toBe(false);

  // Per-turn instructions still ride on the turn prompt they belong to.
  const second = await runTurn(session, actions, 't2', 'follow up', {
    instructions: () => ['Per-turn note.'],
  });
  expect(second.type).toBe('chat/turnComplete');
  const secondPrompt = requestsOf(log).filter((one) => one.method === 'session/prompt')[1];
  expect(secondPrompt?.params?.['prompt']).toEqual([
    { type: 'text', text: '<host_instructions>\nPer-turn note.\n</host_instructions>\n\n' },
    { type: 'text', text: 'follow up' },
  ]);
});

it('falls back to prepending session instructions when the server does not advertise systemPrompt.append', async () => {
  const { session, log, actions, logged } = await openSession(['--antigravity', '--antigravity-no-prompt-cap'], {
    instructions: ['Keep tests deterministic.'],
  });

  const opened = requestsOf(log).find((one) => one.method === 'session/new');
  expect(opened?.params?.['_meta']).toBeUndefined();

  await runTurn(session, actions, 't1', 'hello');
  const prompt = requestsOf(log).find((one) => one.method === 'session/prompt');
  expect(prompt?.params?.['prompt']).toEqual([
    { type: 'text', text: '<host_instructions>\nKeep tests deterministic.\n</host_instructions>\n\n' },
    { type: 'text', text: 'hello' },
  ]);
  expect(logged.filter((line) => line.includes('open the first prompt'))).toHaveLength(1);
});

it('reports _meta.antigravity.tier as the signed-in account plan only when advertised on initialize', async () => {
  const { session, accounts } = await openSession(['--antigravity', '--antigravity-tier=Google AI Ultra']);

  expect(accounts).toHaveLength(1);
  expect(accounts[0]).toMatchObject({ status: 'signedIn', planType: 'Google AI Ultra' });
  expect(typeof accounts[0]?.observedAt).toBe('number');
  // The raw opening _meta stays intact on sessionState().
  expect((session.sessionState() as Bag)['_meta']).toMatchObject({
    antigravity: { tier: { name: 'Google AI Ultra', id: 'g1-ultra-lite-tier' } },
    'ahpd.model': 'fast',
  });

  // Without `tier: true` on initialize, opening `_meta.antigravity.tier` is ignored for onAccount.
  const unadvertised = await openSession([
    '--opening-meta={"antigravity":{"tier":{"name":"Unadvertised Plan"}}}',
  ]);
  expect(unadvertised.accounts).toEqual([]);
});

it('turns Antigravity inline executor errors into chat/error with auth classification', async () => {
  const { session, actions } = await openSession(['--antigravity']);

  const authEnd = await runTurn(session, actions, 't1', 'agyautherr');
  expect(authEnd.type).toBe('chat/error');
  expect(authEnd['part']).toMatchObject({
    kind: 'error',
    error: {
      errorType: 'authRequired',
      message: expect.stringContaining('API_KEY_INVALID'),
    },
  });

  const sendEnd = await runTurn(session, actions, 't2', 'agyerr');
  expect(sendEnd.type).toBe('chat/error');
  expect(sendEnd['part']).toMatchObject({
    kind: 'error',
    error: {
      errorType: 'sendFailed',
      message: expect.stringContaining('Error 503'),
    },
  });

  // Synthetic error text is never streamed as markdown and never stored as an answer;
  // this fork keeps the error itself in the turn, so a late client reads it too.
  expect(actions.filter((a) => a.type === 'chat/responsePart' || a.type === 'chat/delta')).toEqual([]);
  const turns = (session.chatState() as { turns: { responseParts: Bag[] }[] }).turns;
  expect(turns.slice(0, 2).map((one) => one.responseParts)).toEqual([[authEnd['part']], [sendEnd['part']]]);
});

it('sends _meta.antigravity.systemPrompt.append on session/resume, session/load and session/fork as well', async () => {
  const resumed = await openSession(['--antigravity'], {
    resume: 'existing-session',
    seed: [{ id: 't0', startedAt: '2026-12-03T00:00:00.000Z', message: { text: 'hi' }, responseParts: [], state: 'complete' }],
    instructions: ['Stay concise.'],
  });
  expect(requestsOf(resumed.log).find((one) => one.method === 'session/resume')?.params?.['_meta']).toEqual({
    antigravity: { systemPrompt: { append: 'Stay concise.' } },
  });

  const loaded = await openSession(['--antigravity', '--no-resume'], {
    resume: 'existing-session',
    instructions: ['Stay concise.'],
  });
  expect(requestsOf(loaded.log).find((one) => one.method === 'session/load')?.params?.['_meta']).toEqual({
    antigravity: { systemPrompt: { append: 'Stay concise.' } },
  });

  const forked = await openSession(['--antigravity', '--fork'], {
    resume: 'existing-session',
    forkAt: 't0',
    seed: [{ id: 't0', startedAt: '2026-12-03T00:00:00.000Z', message: { text: 'hi' }, responseParts: [], state: 'complete' }],
    instructions: ['Stay concise.'],
  });
  expect(requestsOf(forked.log).find((one) => one.method === 'session/fork')?.params?.['_meta']).toEqual({
    antigravity: { systemPrompt: { append: 'Stay concise.' } },
  });
});

it('does not misclassify quoted error text or non-Antigravity servers as executor errors', async () => {
  const agy = await openSession(['--antigravity']);
  const quotedEnd = await runTurn(agy.session, agy.actions, 't1', 'agyquoted');
  expect(quotedEnd.type).toBe('chat/turnComplete');

  // A non-Antigravity server sending the same line stays a normal completion.
  const plain = await openSession([]);
  const plainEnd = await runTurn(plain.session, plain.actions, 't1', 'agyautherr');
  expect(plainEnd.type).toBe('chat/turnComplete');
});

it('drops the host ask_user tool for Antigravity on open and on setTools, and keeps it for other ACP servers', async () => {
  const askUser: BoundTool = { definition: { name: 'ask_user', description: 'ask', inputSchema: { type: 'object', properties: {} } }, run: async () => '' };
  const other: BoundTool = { definition: { name: 'list_sessions', description: 'list', inputSchema: { type: 'object', properties: {} } }, run: async () => '' };
  const initial: BoundTool[] = [askUser, other];

  const served = (flags: string[]) => {
    let current: BoundTool[] = [...initial];
    return {
      tools: initial,
      toolsServer: () => ({
        url: 'http://127.0.0.1:4242/ahp-mcp/test',
        token: 'tok',
        setTools: (next: BoundTool[]) => { current = [...next]; },
        close: () => {},
      }),
      names: () => current.map((one) => one.definition.name),
      flags,
    };
  };

  const agyTools = served(['--antigravity', '--mcp-http']);
  const agy = await openSession(agyTools.flags, { tools: agyTools.tools, toolsServer: agyTools.toolsServer });
  await runTurn(agy.session, agy.actions, 't1', 'hello');
  expect(agyTools.names()).toEqual(['list_sessions']);
  await agy.session.setTools?.([askUser, other]);
  expect(agyTools.names()).toEqual(['list_sessions']);

  const plainTools = served(['--mcp-http']);
  const plain = await openSession(plainTools.flags, { tools: plainTools.tools, toolsServer: plainTools.toolsServer });
  await runTurn(plain.session, plain.actions, 't1', 'hello');
  expect(plainTools.names()).toEqual(['ask_user', 'list_sessions']);
  await plain.session.setTools?.([askUser, other]);
  expect(plainTools.names()).toEqual(['ask_user', 'list_sessions']);
});
