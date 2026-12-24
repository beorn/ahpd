import { WAIT_MS } from '../../../tools/wait.ts';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, expect, it } from 'vitest';
import type { SessionUpdate } from '@agentclientprotocol/sdk';
import { uriOf } from '@ahpd/sdk';
import type { Bag } from '@ahpd/sdk';
import { createHost } from '../../sdk/src/host.js';
import { acpAgent } from '../src/index.js';
import { glossOf, mapUpdate } from '../src/mapping.js';
import { anyone, signIn } from './people.js';
import type { AcpTurn } from '../src/types.js';
import type { Peer } from '../../sdk/src/types/rpc.js';

/*
 * The name an ACP tool call is drawn by.
 *
 * A title may be a whole shell script, as Codex's `exec_command` sends one, and
 * the name is the call's row, its running line and its done line. What this
 * checks is that the name is the title's first line, cut short, and that the
 * input the agent gave the call is left whole.
 */

const SCRIPT = 'cd packages/agent-acp\npnpm -s typecheck\nnode --test';

it('names a call by the first line of a script it was titled with, and keeps the script in its input', () => {
  const turn: AcpTurn = { turnId: 't1', parts: [], calls: new Map() };
  const rawInput = { command: ['bash', '-lc', SCRIPT] };
  const opened = mapUpdate(turn, { sessionUpdate: 'tool_call', toolCallId: 'c1', title: SCRIPT, kind: 'execute', status: 'in_progress', rawInput } as unknown as SessionUpdate, 1_000);
  const done = mapUpdate(turn, { sessionUpdate: 'tool_call_update', toolCallId: 'c1', status: 'completed' } as unknown as SessionUpdate, 2_000);
  const sent = [...opened, ...done];

  expect(sent.find((one) => one.type === 'chat/toolCallStart')?.displayName).toBe('cd packages/agent-acp');
  const ready = sent.find((one) => one.type === 'chat/toolCallReady');
  // The fork draws the running line as `Running <name>` (mapping.ts), the name
  // alone being the row and the done line.
  expect(ready?.invocationMessage).toBe('Running cd packages/agent-acp');
  expect(ready?.toolInput).toBe(JSON.stringify(rawInput));
  // And the done line as `Ran <name>`, as the same file draws it.
  expect((sent.find((one) => one.type === 'chat/toolCallComplete')?.result as Bag).pastTenseMessage).toBe('Ran cd packages/agent-acp');

  // The call a late client reads is the one a client watching was sent.
  const held = turn.parts[0]?.toolCall as Bag;
  expect(held.displayName).toBe('cd packages/agent-acp');
  expect(held.invocationMessage).toBe('Running cd packages/agent-acp');
  expect(held.pastTenseMessage).toBe('Ran cd packages/agent-acp');
  expect(held.toolInput).toBe(JSON.stringify(rawInput));
});

it('names a call by its first line that is not empty', () => {
  expect(glossOf('\n  \r\n  git status  \ngit diff')).toBe('git status');
  expect(glossOf('Read file')).toBe('Read file');
});

it.each([
  { id: 'c1', name: 'shell', expected: 'shell' },
  { id: 'c2', name: undefined, expected: 'c2' },
  { id: 'c3', name: '\n ', expected: 'c3' },
  { id: 'c4', name: `${'a'.repeat(78)}\u{1F600}${'b'.repeat(12)}\nignored`, expected: `${'a'.repeat(78)}\u{1F600}…` },
])('names a blank tool title $id using its name or call id', ({ id, name, expected }) => {
  const turn: AcpTurn = { turnId: 't1', parts: [], calls: new Map() };
  const update = {
    sessionUpdate: 'tool_call', toolCallId: id, title: ' \n ', status: 'in_progress',
    ...(name === undefined ? {} : { name }),
  } as SessionUpdate;
  const opened = mapUpdate(turn, update, 1_000);
  expect(opened.find((one) => one.type === 'chat/toolCallStart')?.displayName).toBe(expected);
  expect((turn.parts[0]?.toolCall as Bag).displayName).toBe(expected);
});

it('cuts a long line at 80 characters with an ellipsis, and keeps one of 80 whole', () => {
  const whole = 'a'.repeat(80);
  expect(glossOf(whole)).toBe(whole);
  const cut = glossOf('b'.repeat(120));
  expect(cut).toBe(`${'b'.repeat(79)}…`);
  expect(Array.from(cut)).toHaveLength(80);
});

it('never leaves half an emoji where the cut falls', () => {
  // The emoji is the 79th character and the 79th and 80th UTF-16 units, so a
  // cut that counted units would keep its first half alone.
  const title = `${'a'.repeat(78)}\u{1F600}${'z'.repeat(10)}`;
  const cut = glossOf(title);
  expect(cut).toBe(`${'a'.repeat(78)}\u{1F600}…`);
  // A lone surrogate is not text, and encoding one throws.
  expect(() => encodeURIComponent(cut)).not.toThrow();
});

const FIXTURE = fileURLToPath(new URL('./fixtures/acp-server.mjs', import.meta.url));

function peer(): Peer & { notes: { method: string; params: unknown }[] } {
  const notes: { method: string; params: unknown }[] = [];
  return {
    notes,
    send: () => {},
    notify: (method, params) => notes.push({ method, params }),
    request: async () => ({}),
    answered: () => {},
    close: async () => {},
  };
}

/** Let the subprocess's work finish, up to a point; the fixture never sleeps. */
const until = async (check: () => boolean, ms = WAIT_MS): Promise<void> => {
  for (const deadline = Date.now() + ms; Date.now() < deadline;) {
    if (check()) return;
    await new Promise((r) => { setTimeout(r, 1); });
  }
  if (check()) return;
  throw new Error(`still waiting after ${ms} ms`);
};

/** The actions on one channel about the scripted call, in order. */
const sentFor = (p: ReturnType<typeof peer>, channel: string): Bag[] => p.notes
  .filter((n) => n.method === 'action')
  .map((n) => n.params as { channel: string; action: Bag })
  .filter((e) => e.channel === channel)
  .map((e) => e.action);

/** The sessions this file started, so each one's subprocess is stopped. */
const opened: { client: ReturnType<ReturnType<typeof createHost>['accept']>; uri: string }[] = [];

afterEach(async () => {
  for (const one of opened.splice(0)) {
    await one.client.handle({ method: 'disposeSession', params: { channel: one.uri } });
  }
});

/** A connected client with one ACP session, whose first turn says `text`. */
async function asking(text: string, toolCallId = 'call-script') {
  const path = mkdtempSync(join(tmpdir(), 'ahpd-acp-'));
  const host = createHost({
    path,
    agents: [acpAgent({ command: process.execPath, args: [FIXTURE], provider: 'acp' })],
    users: anyone(),
  });
  const p = peer();
  const client = host.accept(p);
  await client.handle({
    method: 'initialize',
    params: { clientId: 'probe', protocolVersions: ['0.9.0'], initialSubscriptions: ['ahp-root://'] },
  });
  await signIn(client);
  const uri = 'ahp-session:/one';
  await client.handle({
    method: 'dispatchAction',
    params: {
      channel: 'ahp-root://',
      action: { type: 'root/configChanged', config: { workspaceTrust: { enabled: true, trustedUris: [uriOf(path)] } } },
    },
  });
  await client.handle({ method: 'createSession', params: { channel: uri, provider: 'acp', workingDirectories: [uriOf(path)] } });
  const chatUri = ((await client.handle({ method: 'subscribe', params: { channel: uri } })) as {
    snapshot: { state: { defaultChat: string } };
  }).snapshot.state.defaultChat;
  await client.handle({ method: 'subscribe', params: { channel: chatUri } });
  opened.push({ client, uri });
  void client.handle({
    method: 'dispatchAction',
    params: { channel: chatUri, action: { type: 'chat/turnStarted', turnId: 't1', startedAt: new Date().toISOString(), message: { text, origin: { kind: 'user' } } } },
  });
  const question = (): Bag | undefined => sentFor(p, uri)
    .find((action) => action.type === 'session/inputNeededSet')?.request as Bag | undefined;
  await until(() => question() !== undefined);
  const chat = sentFor(p, chatUri).filter((action) => action.toolCallId === toolCallId);
  return { question: question() as Bag, chat };
}

for (const [what, text] of [['announced before it asks', 'scriptgate'], ['asked about first', 'scriptgate bare']] as const) {
  it(`names a call the agent asks permission for by its first line, for a call ${what}`, async () => {
    const { question, chat } = await asking(text);
    expect(chat.find((one) => one.type === 'chat/toolCallStart')?.displayName).toBe('cd packages/agent-acp');
    // The running line and the question's title are the short name, and the
    // whole script stays in the input, which is the card's arguments.
    const ready = chat.filter((one) => one.type === 'chat/toolCallReady').at(-1);
    expect(ready?.invocationMessage).toBe('Running cd packages/agent-acp');
    expect(ready?.confirmationTitle).toBe('cd packages/agent-acp');
    const held = question.toolCall as Bag;
    expect(held.displayName).toBe('cd packages/agent-acp');
    expect(held.invocationMessage).toBe('Running cd packages/agent-acp');
    expect(held.confirmationTitle).toBe('cd packages/agent-acp');
    expect(JSON.parse(String(held.toolInput)).command).toBe(SCRIPT);
  });
}

/*
 * The title Antigravity gives a `run_command`: a whole shell heredoc, with
 * comment lines that Markdown draws as headings, braces and URLs in its body.
 * The card's title is the command's first line alone, the running line too, and
 * the whole command stays in the arguments a client opens.
 */
const HEREDOC = [
  "ssh -o BatchMode=yes softov@200.11.121.86 'bash -s' <<'EOF'",
  'set -euo pipefail',
  'for i in $(seq 1 20); do',
  '  if curl -sf http://127.0.0.1:9800/health >/dev/null; then break; fi',
  '  sleep 0.5',
  'done',
  '# On-Demand TLS for registered *.hm.ahpn.net tunnel hostnames',
  'https:// {',
  '  tls {',
  '    on_demand',
  '  }',
  '}',
  'EOF',
].join('\n');

it('titles a permission for a raw multi-line command with its first line, not Markdown', async () => {
  const { question, chat } = await asking('heredocgate', 'call-heredoc');
  const first = HEREDOC.split('\n')[0] as string;
  const ready = chat.filter((one) => one.type === 'chat/toolCallReady').at(-1);
  const held = question.toolCall as Bag;

  // What a question is drawn by holds no block Markdown: no new line to start
  // a heading, no heading, and no URL from the command's body.
  expect([ready?.confirmationTitle, held.confirmationTitle]).toEqual([first, first]);
  expect([ready?.invocationMessage, held.invocationMessage]).toEqual([`Running ${first}`, `Running ${first}`]);
  for (const field of [ready?.confirmationTitle, ready?.invocationMessage, held.confirmationTitle, held.invocationMessage]) {
    expect(String(field)).not.toContain('\n');
    expect(String(field)).not.toContain('#');
    expect(String(field)).not.toContain('http');
  }
  // The whole command is still what a client shows as the call's arguments.
  expect(JSON.parse(String(ready?.toolInput)).CommandLine).toBe(HEREDOC);
  expect(JSON.parse(String(held.toolInput)).CommandLine).toBe(HEREDOC);
});
