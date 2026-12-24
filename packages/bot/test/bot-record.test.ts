import { expect, it } from 'vitest';
import {
  BOT_BODIES, BOT_COLORS, checkRecord, isSlug,
} from '../src/record.js';
import type { BotRecord } from '../src/record.js';

/*
 * What a bot is, before anything stores one.
 *
 * A bot is made by a write to `bot://<slug>`, so the slug is the URI path and
 * the record's own `id`, and a body is what a person chose about it. Everything
 * a body is allowed to say is decided here: what it may name, what it may not,
 * and what is filled in for it.
 */

/** One bot as it would have been stored, for the cases about editing one. */
const WAS: BotRecord = {
  id: 'motion',
  name: 'Motion',
  labels: ['mascot'],
  body: 'robot',
  color: 'red',
  workspace: '/home/softov/.bots/motion',
  owner: 'user:soft',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

it('draws a bot in one of fifteen bodies and one of eleven colours', () => {
  // The bodies and the palette a client draws a bot from. A list this host does
  // not have is a bot a client could not render, so the set is closed.
  expect(BOT_BODIES).toHaveLength(15);
  expect(BOT_COLORS).toHaveLength(11);
  expect(BOT_BODIES).toContain('robot');
  expect(BOT_BODIES).toContain('ghost');
  expect(BOT_COLORS).toContain('red');
  expect(BOT_COLORS).toContain('black');
});

it('takes a slug of lowercase letters, digits and dashes', () => {
  expect(isSlug('motion')).toBe(true);
  expect(isSlug('a')).toBe(true);
  expect(isSlug('bot-2')).toBe(true);
  expect(isSlug('a'.repeat(40))).toBe(true);

  expect(isSlug('')).toBe(false);
  expect(isSlug('Motion')).toBe(false);
  expect(isSlug('two words')).toBe(false);
  expect(isSlug('a/b')).toBe(false);
  expect(isSlug('-motion')).toBe(false);
  expect(isSlug('2motion')).toBe(false);
  expect(isSlug('a'.repeat(41))).toBe(false);
});

it('makes a bot from a name, filling what the body left out', () => {
  const draft = checkRecord('motion', { name: 'Motion' });

  expect(draft.name).toBe('Motion');
  // Empty rather than absent, because a bot with no labels and a bot whose
  // labels nobody has read are the same bot.
  expect(draft.labels).toEqual([]);
  expect(BOT_BODIES).toContain(draft.body);
  expect(BOT_COLORS).toContain(draft.color);
  // The owner, the folder and the times are the host's rather than the body's.
  expect(draft.owner).toBeUndefined();
  expect(draft.workspace).toBeUndefined();
});

it('refuses a body that is not a bot, or that names a field a bot does not have', () => {
  expect(() => checkRecord('motion', 'a string')).toThrow(/object/);
  expect(() => checkRecord('motion', [])).toThrow(/object/);
  expect(() => checkRecord('motion', null)).toThrow(/object/);
  expect(() => checkRecord('motion', {})).toThrow(/name/);
  expect(() => checkRecord('motion', { name: '   ' })).toThrow(/name/);
  expect(() => checkRecord('motion', { name: 'Motion', colour: 'red' })).toThrow(/colour/);
});

it('keeps any word as a body, and refuses a colour outside the list', () => {
  expect(checkRecord('motion', { name: 'Motion', body: 'flame' })).toMatchObject({ body: 'flame' });
  expect(checkRecord('motion', { name: 'Motion', body: ' flame ' })).toMatchObject({ body: 'flame' });
  expect(() => checkRecord('motion', { name: 'Motion', body: '' })).toThrow(/body/);
  expect(() => checkRecord('motion', { name: 'Motion', body: 7 })).toThrow(/body/);
  expect(() => checkRecord('motion', { name: 'Motion', color: 'chartreuse' })).toThrow(/chartreuse/);
  expect(() => checkRecord('motion', { name: 'Motion', labels: [1] })).toThrow(/labels/);

  // And takes the two it was given, rather than filling them.
  expect(checkRecord('motion', { name: 'Motion', body: 'ghost', color: 'black', labels: ['mascot'] }))
    .toMatchObject({ body: 'ghost', color: 'black', labels: ['mascot'] });
});

it('takes a hex colour, kept in lowercase, and refuses any other form', () => {
  expect(checkRecord('motion', { name: 'Motion', color: '#2F6FDF' })).toMatchObject({ color: '#2f6fdf' });
  expect(() => checkRecord('motion', { name: 'Motion', color: '#fff' })).toThrow(/#fff/);
  expect(() => checkRecord('motion', { name: 'Motion', color: '2f6fdf' })).toThrow(/2f6fdf/);
  expect(() => checkRecord('motion', { name: 'Motion', color: '#2f6fdg' })).toThrow(/#2f6fdg/);
});

it('refuses a body that names another bot', () => {
  expect(() => checkRecord('motion', { name: 'Motion', id: 'other' })).toThrow(/other/);
  // The same id is what a client that read the bot and wrote it back sends.
  expect(checkRecord('motion', { name: 'Motion', id: 'motion' }).name).toBe('Motion');
});

it('keeps what an edit did not name, and refuses what an edit may not move', () => {
  const draft = checkRecord('motion', { name: 'Moved' }, WAS);
  expect(draft).toMatchObject({ name: 'Moved', labels: ['mascot'], body: 'robot', color: 'red' });

  // A client that read the bot and wrote the whole record back is naming the
  // host's own values, which is not an edit of them.
  expect(checkRecord('motion', { ...WAS, name: 'Moved' }, WAS).owner).toBe('user:soft');
  expect(checkRecord('motion', { ...WAS, name: 'Moved' }, WAS).workspace).toBe(WAS.workspace);

  expect(() => checkRecord('motion', { name: 'Moved', id: 'other' }, WAS)).toThrow(/other/);
  expect(() => checkRecord('motion', { name: 'Moved', owner: 'user:ana' }, WAS)).toThrow(/user:ana/);
  expect(() => checkRecord('motion', { name: 'Moved', workspace: '/elsewhere' }, WAS)).toThrow(/elsewhere/);
});

it('keeps no back session name, and takes a body that still carries one', () => {
  // A bot's Back is a chat of each person's own session, so the record names no
  // session, and a body an older client wrote back, or a read's own `session`,
  // is taken without one.
  expect(checkRecord('motion', { name: 'Motion' })).not.toHaveProperty('session');
  expect(checkRecord('motion', { name: 'Motion', session: 'reviews' })).not.toHaveProperty('session');
  expect(checkRecord('motion', { name: 'Calm' }, WAS)).not.toHaveProperty('session');
});

it('takes a template by name, refuses one that is not a slug, and keeps it on an edit', () => {
  expect(checkRecord('motion', { name: 'Motion', template: 'short' }).template).toBe('short');
  expect(() => checkRecord('motion', { name: 'Motion', template: '../x' })).toThrow(expect.objectContaining({ code: -32602 }) as Error);
  expect(checkRecord('motion', { name: 'Calm' }, { ...WAS, template: 'short' }).template).toBe('short');
  expect(checkRecord('motion', { name: 'Calm' }, WAS).template).toBeUndefined();
});

it('takes a map of connector aliases, and refuses one the host would not read', () => {
  const map = { work: 'connectors://ap-resend/account-123' };
  expect(checkRecord('motion', { name: 'Motion', connectors: map }).connectors).toEqual(map);

  // What an edit does not name is kept, and a map it names - empty included -
  // is the bot's, because a bot with no connectors is a bot that binds none.
  expect(checkRecord('motion', { name: 'Calm' }, { ...WAS, connectors: map }).connectors).toEqual(map);
  expect(checkRecord('motion', { name: 'Calm', connectors: {} }, { ...WAS, connectors: map }).connectors).toEqual({});
  expect(checkRecord('motion', { name: 'Calm' }, WAS).connectors).toBeUndefined();

  // A bot is written once and read on every message, so what `bindingsOf`
  // would skip is refused here: an alias the model cannot say, and a value
  // that names no connector.
  expect(() => checkRecord('motion', { name: 'Motion', connectors: 'work' })).toThrow(/connectors/);
  expect(() => checkRecord('motion', { name: 'Motion', connectors: ['work'] })).toThrow(/connectors/);
  expect(() => checkRecord('motion', { name: 'Motion', connectors: { Work: 'connectors://ap-resend/account-123' } })).toThrow(/Work/);
  expect(() => checkRecord('motion', { name: 'Motion', connectors: { work: 'account-123' } })).toThrow(/account-123/);
  expect(() => checkRecord('motion', { name: 'Motion', connectors: { work: 'connectors://ap-resend/account-123/extra' } })).toThrow(/ap-resend/);
  expect(() => checkRecord('motion', { name: 'Motion', connectors: { work: 7 } })).toThrow(/7/);
});

it('keeps the permission mode its Backs start in, in any word its agent names one with', () => {
  // A make names it, an edit changes it, and an edit that leaves it out keeps it.
  expect(checkRecord('motion', { name: 'Motion', permissionMode: ' acceptEdits ' }).permissionMode).toBe('acceptEdits');
  const held = { ...WAS, permissionMode: 'acceptEdits' };
  expect(checkRecord('motion', { permissionMode: 'auto' }, held).permissionMode).toBe('auto');
  expect(checkRecord('motion', { color: 'blue' }, held).permissionMode).toBe('acceptEdits');
  // A blank clears it, so its Backs go back to the option and the agent's default.
  expect(checkRecord('motion', { permissionMode: '' }, held).permissionMode).toBeUndefined();
  // No list of modes here: an ACP agent names its server's own.
  expect(checkRecord('motion', { name: 'Motion', permissionMode: 'read-only' }).permissionMode).toBe('read-only');
  // A value that is not text is refused with the protocol's code for a body it will not take.
  expect(() => checkRecord('motion', { name: 'Motion', permissionMode: 7 })).toThrow(expect.objectContaining({ code: -32602, message: 'permissionMode is a line of text' }));
});

it('clears a line an edit blanks, keeps one it leaves out, and makes a bot without one a make blanks', () => {
  const keys = ['description', 'instructions', 'template', 'provider', 'model', 'preset', 'permissionMode', 'computer'] as const;
  const all = Object.fromEntries(keys.map((key) => [key, `${key}-one`]));
  const held = {
    id: 'motion', name: 'Motion', labels: [], body: 'robot', color: 'red', workspace: '/w', owner: 'user:soft',
    createdAt: '2026-10-11T09:00:00.000Z', updatedAt: '2026-10-11T09:00:00.000Z', ...all,
  } as never;
  for (const key of keys) {
    const draft = checkRecord('motion', { [key]: ' ' }, held) as unknown as Record<string, unknown>;
    expect(draft[key]).toBeUndefined();
    for (const other of keys.filter((one) => one !== key)) expect(draft[other]).toBe(`${other}-one`);
    expect((checkRecord('motion', { name: 'Motion', [key]: '' }) as unknown as Record<string, unknown>)[key]).toBeUndefined();
  }
  // The name is the one line a bot always has.
  expect(checkRecord('motion', { name: '' }, held).name).toBe('Motion');
});

it('keeps whether a bot reads groups, how long a mention waits and how many messages a wake gives', () => {
  const made = checkRecord('motion', { name: 'Motion', readsGroups: false, mentionDelay: 3.5, wakeMessages: '5' });
  expect(made).toMatchObject({ readsGroups: false, mentionDelay: 3.5, wakeMessages: 5 });

  // An edit that leaves them out keeps them, and a blank clears each.
  const was: BotRecord = { ...WAS, readsGroups: false, mentionDelay: 30, wakeMessages: 40 };
  expect(checkRecord('motion', { labels: [] }, was)).toMatchObject({ readsGroups: false, mentionDelay: 30, wakeMessages: 40 });
  const cleared = checkRecord('motion', { readsGroups: '', mentionDelay: '', wakeMessages: null }, was);
  expect(cleared.readsGroups).toBeUndefined();
  expect(cleared.mentionDelay).toBeUndefined();
  expect(cleared.wakeMessages).toBeUndefined();
});

it('leaves a bot that names no group setting to read groups and to the plugin options', () => {
  const made = checkRecord('motion', { name: 'Motion' });
  // Absent is yes for reading, and the plugin's own option for the two counts.
  expect(made.readsGroups).toBeUndefined();
  expect(made.mentionDelay).toBeUndefined();
  expect(made.wakeMessages).toBeUndefined();
});

it('refuses a mention wait or a message count under 1, and a reading that is no yes or no', () => {
  const refused = (body: Record<string, unknown>) => {
    try {
      checkRecord('motion', { name: 'Motion', ...body });
      return undefined;
    }
    catch (error) {
      return { code: (error as { code?: number }).code, message: (error as Error).message };
    }
  };
  expect(refused({ mentionDelay: 0 })).toEqual({ code: -32602, message: 'mentionDelay is a number of at least 1' });
  expect(refused({ mentionDelay: -2 })).toMatchObject({ code: -32602 });
  expect(refused({ mentionDelay: 'soon' })).toMatchObject({ code: -32602 });
  expect(refused({ wakeMessages: 0 })).toEqual({ code: -32602, message: 'wakeMessages is a whole number of at least 1' });
  expect(refused({ wakeMessages: 2.5 })).toMatchObject({ code: -32602 });
  expect(refused({ readsGroups: 'no' })).toEqual({ code: -32602, message: 'readsGroups is true or false' });
});
