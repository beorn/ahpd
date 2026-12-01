import { expect, it } from 'vitest';
import type { SessionUpdate } from '@agentclientprotocol/sdk';
import type { Bag } from '@ahpd/sdk';
import { glossOf, mapUpdate } from '../src/mapping.js';
import type { AcpTurn } from '../src/types.js';

/*
 * The name an ACP tool call is drawn by.
 *
 * A title may be a whole shell script, as Codex's `exec_command` sends one, and
 * the name is the call's row, its running line and its done line. What this
 * checks is that the name is the title's first line, cut short, and that the
 * input the agent gave the call is left whole.
 *
 * The permission a server asks about such a call is not here: it needs a
 * fixture mode for a scripted title, which this fork's scripted server does not
 * have. `agent-acp-catalog.test.ts` draws the same long title short, and
 * `agent-acp-turn.test.ts` covers the question and its confirmation.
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
