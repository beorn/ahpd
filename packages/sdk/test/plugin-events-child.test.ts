import { expect, it } from 'vitest';
import { WAIT_MS } from '../../../tools/wait.ts';
import { createSessionEvents } from '../src/host/sessionevents.js';
import { memorySessions } from '../src/sessions/sessions.js';
import type { HostContext } from '../src/host/context.js';
import type { HostEvent } from '../src/types/events.js';
import { WORK_URI } from './support/work.js';

/*
 * `child_finished`, the host event a plugin hears a child session's finish by.
 *
 * The host says `childFinished` on the session that started a child each time
 * the child goes quiet, and once more when it ends. A plugin hears the same
 * moment as `child_finished`, with the parent and the child, once for each.
 */

const PARENT = 'echo:/parent-1';
const PARENT_CHAT = 'echo:/parent-1/lead';
const CHILD = 'echo:/child-1';
const CHILD_CHAT = 'echo:/child-1/lead';

/** The stream over a stand-in host: a live parent, a child of it, and what the host fired. */
function area(over: { parentAsleep?: boolean; noParent?: boolean } = {}) {
  const lead = { workingDirectories: () => [WORK_URI] };
  const byChat = new Map([[CHILD_CHAT, { uri: CHILD, chat: {} }]]);
  const sessions = new Map([[CHILD, { defaultChat: CHILD_CHAT, agent: { provider: 'echo' }, chats: new Map([[CHILD_CHAT, lead]]) }]]);
  if (over.parentAsleep !== true) {
    byChat.set(PARENT_CHAT, { uri: PARENT, chat: {} });
    sessions.set(PARENT, { defaultChat: PARENT_CHAT, agent: { provider: 'echo' }, chats: new Map([[PARENT_CHAT, lead]]) });
  }
  const kept = memorySessions();
  if (over.noParent !== true) kept.setParent?.('child-1', 'parent-1');
  const fired: HostEvent[] = [];
  const woken: string[] = [];
  const made = createSessionEvents({
    byChat,
    subagents: new Map(),
    sessions,
    origins: new Map(),
    kept,
    // A parent asleep in the catalogue is one the host can wake.
    owners: new Map(over.parentAsleep === true ? [[PARENT, { provider: 'echo' }]] : []),
    wake: async (uri: string) => {
      woken.push(uri);
      byChat.set(PARENT_CHAT, { uri: PARENT, chat: {} });
      sessions.set(PARENT, { defaultChat: PARENT_CHAT, agent: { provider: 'echo' }, chats: new Map([[PARENT_CHAT, lead]]) });
    },
    fire: async (event: HostEvent) => { fired.push(event); },
    nameOf: (id: string) => `echo:/${id}`,
    leadOf: (held: { chats: Map<string, unknown>; defaultChat: string }) => held.chats.get(held.defaultChat),
    log: { warn: () => {}, error: () => {} },
  } as unknown as HostContext);
  const children = (): HostEvent[] => fired.filter((one) => one.type === 'child_finished');
  return { made, fired, children, woken, kept };
}

/** A turn of the child that starts and ends with nothing queued behind it. */
const quiet = (made: ReturnType<typeof area>['made'], turn: string): void => {
  made.observe(CHILD_CHAT, { type: 'chat/turnStarted', turnId: turn });
  made.observe(CHILD_CHAT, { type: 'chat/turnComplete', turnId: turn });
};

it('fires one child_finished on the parent when a child goes quiet, and one more at its next quiet turn', () => {
  const { made, children } = area();

  quiet(made, 't1');
  expect(children()).toEqual([{ type: 'child_finished', session: PARENT, child: CHILD, ended: false }]);

  quiet(made, 't2');
  expect(children()).toHaveLength(2);
});

it('fires one child_finished when a child ends', () => {
  const { made, children } = area();

  made.ended(CHILD);

  expect(children()).toEqual([{ type: 'child_finished', session: PARENT, child: CHILD, ended: true }]);
});

it('fires none for a session that has no parent', () => {
  const { made, children } = area({ noParent: true });

  quiet(made, 't1');
  made.ended(CHILD);

  expect(children()).toEqual([]);
});

it('wakes a parent asleep in the catalogue, then fires on it', async () => {
  const { made, children, woken } = area({ parentAsleep: true });

  made.ended(CHILD);

  const end = Date.now() + WAIT_MS;
  while (children().length === 0 && Date.now() < end) await new Promise((resolve) => setTimeout(resolve, 10));
  expect(woken).toEqual([PARENT]);
  expect(children()).toEqual([{ type: 'child_finished', session: PARENT, child: CHILD, ended: true }]);
});

it('names the chat of the parent that started the child, and the child\'s title', () => {
  const { made, children, kept } = area();
  kept.setCreatedBy?.('child-1', { session: PARENT, chat: 'echo:/parent-1/back', turnId: 'p1' });
  kept.setCustomTitle?.('child-1', 'Port the makefile');

  quiet(made, 't1');

  expect(children()).toEqual([{
    type: 'child_finished', session: PARENT, child: CHILD, ended: false, chat: 'echo:/parent-1/back', title: 'Port the makefile',
  }]);
});
