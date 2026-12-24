import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { parseYaml, stringifyYaml } from '@cofold/yaml';
import { loggerOf } from '@ahpd/sdk';
import { parseAccessLine } from '../../sdk/src/host/accesslines.js';
import { memoryRecords } from '../../sdk/src/resources/records.js';
import { holds } from '../../sdk/src/access/users.js';
import { botCreate, botUpdate, groupCreate } from '../src/bottools.js';
import { botProvider } from '../src/provider.js';
import { botStore } from '../src/store.js';
import { clearFolder } from '../../../tools/holders.ts';
import type { BotToolSeams } from '../src/bottools.js';
import type { BotRecord } from '../src/record.js';
import type { OwnerGrants } from '../../sdk/src/types/plugin.js';
import type { ToolCall } from '../../sdk/src/types/host.js';
import type { Owner } from '../../sdk/src/types/usage.js';
import type { Grant } from '../../sdk/src/types/users.js';

/*
 * The two tools a Back changes bots with.
 *
 * A call is checked against the bot's owner and the owner of the talk, both
 * read through the host's `ownerGrants`, and then written through the
 * provider's own `write` as the bot's owner. The provider and its store are
 * real, so a refusal the provider gives a person's write is the one a call
 * gets. The host's halves are stubs: whose a session is, which bot it talks
 * with, and what each owner holds.
 */

let root = '';
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'ahpd-bot-tools-')); });
afterEach(() => { clearFolder(root); });

const yaml = { parseYaml, stringifyYaml };
const agents = async (one: BotRecord): Promise<string> => `# ${one.name}\n\n## Instructions\n\n${one.instructions ?? ''}\n`;

/** What each person holds, as the users file would answer them. */
const PEOPLE: Record<string, { grants: Grant[]; memberships?: string[] }> = {
  luiz: { grants: ['bot:put', 'session:create'] },
  maria: { grants: ['bot:chat'] },
  ana: { grants: ['bot:put'] },
  boss: { grants: ['*:*'] },
};

/** The host's `ownerGrants` over that file: the host for `root:`, nothing for a team or a stranger. */
const ownerGrants = async (owner: Owner): Promise<OwnerGrants | 'host' | undefined> => {
  if (owner.startsWith('root:') || owner.startsWith('plugin:')) return 'host';
  if (!owner.startsWith('user:')) return undefined;
  const id = owner.slice('user:'.length);
  const person = PEOPLE[id];
  if (person === undefined) return undefined;
  return { id, roles: [], memberships: person.memberships ?? [], can: (grant) => holds(new Set<string>(person.grants), grant) };
};

/** Each session, the bot it is a talk with and whose it is. */
const TALKS: Record<string, { bot: string; owner?: Owner }> = {
  'luiz-ello': { bot: 'ello', owner: 'user:luiz' },
  'maria-ello': { bot: 'ello', owner: 'user:maria' },
  'boss-ello': { bot: 'ello', owner: 'user:boss' },
  'ana-chief': { bot: 'chief', owner: 'user:ana' },
  'luiz-squad': { bot: 'squad', owner: 'user:luiz' },
  'luiz-orphan': { bot: 'orphan', owner: 'user:luiz' },
  'nobody-ello': { bot: 'ello' },
  'webhook-ello': { bot: 'ello', owner: 'plugin:webhook' },
  'luiz-gaby': { bot: 'gaby', owner: 'user:luiz' },
  'maria-gaby': { bot: 'gaby', owner: 'user:maria' },
  'luiz-anas': { bot: 'anas', owner: 'user:luiz' },
};

/**
 * A call made in one session. `may` throws: the turn a Back runs is the
 * plugin's, so what it says about its sender is never asked.
 */
const called = (session: string): ToolCall => ({
  session,
  chat: `${session}/back`,
  may: () => { throw new Error('ToolCall.may answers for the plugin, and is not asked'); },
  person: () => { throw new Error('ToolCall.person answers for the plugin, and is not asked'); },
} as unknown as ToolCall);

async function made(hasUsers = true) {
  /** The host log's lines, with the level each was written at. */
  const logged: { line: string; level: string | undefined }[] = [];
  const records = memoryRecords();
  const store = botStore(await records.collection('bots'), await records.collection('bots-gone'), () => {}, { yaml, agents });
  const provider = botProvider({
    root: join(root, 'bots'), botsDir: join(root, 'config', 'bots'), store, hostName: 'test', templates: { text: async () => undefined }, yaml, agents,
  });
  // The bots, made by this host's own key, which may name any owner, each
  // naming the two tools, which a bot gets only where its record names them.
  const make = (slug: string, owner: Owner) => provider.write(`bot://${slug}`, {
    data: JSON.stringify({ name: slug, owner, tools: ['bot_create', 'bot_update'] }), encoding: 'utf-8',
  });
  await make('ello', 'user:luiz');
  await make('other', 'user:ana');
  await make('chief', 'user:boss');
  await make('squad', 'team:eng');
  await make('orphan', 'user:gone');
  // Two bots that name group_create: Luiz's, and Ana's, whose owner may make no session.
  for (const [slug, owner] of [['gaby', 'user:luiz'], ['anas', 'user:ana']] as const) {
    await provider.write(`bot://${slug}`, { data: JSON.stringify({ name: slug, owner, tools: ['group_create'] }), encoding: 'utf-8' });
  }
  /** Each group made, with whom it acts for and who is in it. */
  const groups: { owner: Owner; title: string | undefined; participants: { id: string }[] }[] = [];
  const seams: BotToolSeams = {
    store,
    provider,
    botOf: async (session) => TALKS[session]?.bot,
    sessionOwner: async (uri) => (hasUsers ? TALKS[uri]?.owner : undefined),
    ownerGrants: hasUsers ? ownerGrants : async () => 'host',
    hasUsers,
    log: loggerOf((line: string, level?: string) => { logged.push({ line, level }); }),
    makeGroup: async (owner, title, participants) => {
      groups.push({ owner, title, participants });
      return `ahp-session:/group-${groups.length}`;
    },
  };
  return { store, provider, logged, groups, create: botCreate(seams), update: botUpdate(seams), group: groupCreate(seams) };
}

it('makes a bot when its owner talks to it, and the bot is the owner\'s', async () => {
  const { store, create } = await made();

  const said = await create.run({ slug: 'pip', name: 'Pip', instructions: 'Be brief.' }, called('luiz-ello'));

  expect(said).toBe('Made bot://pip, owned by user:luiz.');
  expect(store.get('pip')).toMatchObject({ id: 'pip', name: 'Pip', owner: 'user:luiz' });
});

it('refuses a talker who holds only bot:chat, though the owner may make a bot', async () => {
  const { store, create } = await made();

  const said = await create.run({ slug: 'pip', name: 'Pip' }, called('maria-ello'));

  expect(said).toBe('user:maria may not bot:put, so this talk changes no bot.');
  expect(store.get('pip')).toBeUndefined();
});

it('refuses an edit the owner may not make, with the provider\'s own sentence', async () => {
  const { store, update } = await made();
  const before = store.get('other');

  // The talker is an admin, who may change any bot; the owner, Luiz, may not
  // change Ana's, and a bot can do no more than its owner.
  const said = await update.run({ slug: 'other', name: 'Mine now' }, called('boss-ello'));

  expect(said).toBe('Not written: Only the owner of other, a member of its team or project, an admin or this host may change it');
  expect(store.get('other')).toEqual(before);
});

it('refuses an edit the talker may not make, though the owner may', async () => {
  const { store, update } = await made();
  const before = store.get('ello');

  // Chief's owner is an admin; Ana, talking to it, may not change Luiz's bot.
  const said = await update.run({ slug: 'ello', name: 'Ana\'s now' }, called('ana-chief'));

  expect(said).toBe('user:ana may not change ello: only its owner, a member of its team or project, an admin or this host may.');
  expect(store.get('ello')).toEqual(before);
});

it('edits the calling bot where the call names no slug', async () => {
  const { provider, update } = await made();

  const said = await update.run({ description: 'Answers in one line.', color: 'blue' }, called('luiz-ello'));

  expect(said).toBe('Changed bot://ello.');
  const read = JSON.parse((await provider.read('bot://ello')).data) as Record<string, unknown>;
  expect(read).toMatchObject({ description: 'Answers in one line.', color: 'blue', owner: 'user:luiz' });
});

it('refuses a tool the bot no longer names, though a running Back was offered it', async () => {
  const { provider, store, create, update } = await made();
  // A person takes bot_create away; the Back started before still lists it.
  await provider.write('bot://ello', { data: JSON.stringify({ name: 'ello', tools: ['bot_update'] }), encoding: 'utf-8' });

  expect(await create.run({ slug: 'pip', name: 'Pip' }, called('luiz-ello'))).toBe('ello does not name bot_create in its tools, so it may not use it.');
  expect(store.get('pip')).toBeUndefined();
  // And a bot cannot name its tools through bot_update: the field is no input of it.
  await update.run({ tools: ['bot_create'] } as Record<string, unknown>, called('luiz-ello'));
  expect(store.get('ello')?.tools).toEqual(['bot_update']);
});

it('takes no reaches, manager or wakesManager through bot_update, so a bot cannot widen what it reaches', async () => {
  const { provider, store, update } = await made();
  await provider.write('bot://ello', { data: JSON.stringify({ name: 'ello', tools: ['bot_update'] }), encoding: 'utf-8' });

  await update.run({ reaches: ['owner'], manager: 'pip', wakesManager: false, description: 'still ello' } as Record<string, unknown>, called('luiz-ello'));
  expect(store.get('ello')?.description).toBe('still ello');
  expect(store.get('ello')?.reaches).toBeUndefined();
  expect(store.get('ello')?.manager).toBeUndefined();
  expect(store.get('ello')?.wakesManager).toBeUndefined();
  for (const field of ['reaches', 'manager', 'wakesManager']) expect(Object.keys(update.definition.inputSchema?.properties ?? {})).not.toContain(field);
});

it('refuses a bot whose owner is a team, whose grants are no one person\'s', async () => {
  const { store, create } = await made();

  const said = await create.run({ slug: 'pip', name: 'Pip' }, called('luiz-squad'));

  expect(said).toBe('squad belongs to team:eng, whose grants this host cannot read, so it changes no bot. A bot of a team or a project cannot use this tool.');
  expect(store.get('pip')).toBeUndefined();
});

it('fails closed on an owner the users file does not name', async () => {
  const { store, create } = await made();

  const said = await create.run({ slug: 'pip', name: 'Pip' }, called('luiz-orphan'));

  expect(said).toMatch(/^orphan belongs to user:gone, whose grants this host cannot read/);
  expect(store.get('pip')).toBeUndefined();
});

it('refuses a call that is no talk with a bot', async () => {
  const { create, update } = await made();

  expect(await create.run({ slug: 'pip', name: 'Pip' }, called('plain'))).toBe('This chat is not a talk with a bot, so there is no bot to act as.');
  expect(await update.run({ name: 'X' }, called('plain'))).toBe('This chat is not a talk with a bot, so there is no bot to act as.');
});

it('refuses a call that nobody is behind: a talk with no owner, or a plugin\'s', async () => {
  const { store, create } = await made();

  for (const session of ['nobody-ello', 'webhook-ello']) {
    expect(await create.run({ slug: 'pip', name: 'Pip' }, called(session)))
      .toBe('Nobody this host knows is behind this talk, so a bot changes no bot from it.');
  }
  expect(store.get('pip')).toBeUndefined();
});

it('refuses a machine the talker may not name, though the owner may', async () => {
  const { store, create } = await made();

  const said = await create.run({ slug: 'pip', name: 'Pip', computer: 'disposable:dev' }, called('ana-chief'));

  expect(said).toBe('user:ana may not computer:write, so this talk names no machine for a bot.');
  expect(store.get('pip')).toBeUndefined();
});

it('acts as the host on a host with no users directory', async () => {
  const { store, create } = await made(false);

  expect(await create.run({ slug: 'pip', name: 'Pip' }, called('nobody-ello'))).toBe('Made bot://pip, owned by user:luiz.');
  expect(store.get('pip')?.owner).toBe('user:luiz');
});

it('is offered only to a chat that names it, and asks the backend\'s policy before it runs', async () => {
  const { create, update } = await made();

  // A Back names both when it starts (`bot-wake.test.ts`); a chat that names
  // neither is never offered them.
  expect(create.optIn).toBe(true);
  expect(update.optIn).toBe(true);
  // No `confirm: false`: whether a person approves is the backend's policy.
  expect(create.confirm).toBeUndefined();
  expect(update.confirm).toBeUndefined();
  expect([create.definition.name, update.definition.name]).toEqual(['bot_create', 'bot_update']);
});

it('writes one allow line for a make, naming the bot, its owner, the talker and the new bot', async () => {
  const { logged, create } = await made();

  await create.run({ slug: 'pip', name: 'Pip' }, called('luiz-ello'));

  expect(logged).toHaveLength(1);
  expect(logged[0]!.level).toBe('info');
  const read = parseAccessLine(logged[0]!.line);
  if (read === undefined || !read.ok) throw new Error(`not an access line: ${logged[0]!.line}`);
  expect(read.record.decision).toBe('allow');
  expect(read.record.fields).toMatchObject({
    actor: 'bot:ello', owner: 'user:luiz', talker: 'user:luiz', action: 'bot_create', resource: 'bot://pip', session: 'luiz-ello',
  });
  expect(read.record.fields).not.toHaveProperty('reason');
});

it('writes one deny line for a refused edit, with its reason', async () => {
  const { logged, update } = await made();

  const said = await update.run({ slug: 'ello', name: 'Ana\'s now' }, called('ana-chief'));

  expect(logged).toHaveLength(1);
  expect(logged[0]!.level).toBe('warn');
  const read = parseAccessLine(logged[0]!.line);
  if (read === undefined || !read.ok) throw new Error(`not an access line: ${logged[0]!.line}`);
  expect(read.record.decision).toBe('deny');
  expect(read.record.fields).toMatchObject({
    actor: 'bot:chief', owner: 'user:boss', talker: 'user:ana', action: 'bot_update', resource: 'bot://ello', reason: said,
  });
});

it('writes a deny line naming nobody for a call that is no talk with a bot', async () => {
  const { logged, create } = await made();

  await create.run({ slug: 'pip', name: 'Pip' }, called('plain'));

  expect(logged).toHaveLength(1);
  const read = parseAccessLine(logged[0]!.line);
  if (read === undefined || !read.ok) throw new Error(`not an access line: ${logged[0]!.line}`);
  expect(read.record.decision).toBe('deny');
  expect(read.record.fields).toMatchObject({ actor: 'nobody', action: 'bot_create', session: 'plain' });
});

it('makes a group chat for the bot\'s owner, with the bot and the people it names', async () => {
  const { group, groups } = await made();

  const said = await group.run({ title: 'Launch', people: ['user:maria'] }, called('luiz-gaby'));

  expect(said).toBe('Made the group chat ahp-session:/group-1 for user:luiz, with you in it. Post into it with post_message and chat set to ahp-session:/group-1.');
  expect(groups).toEqual([{ owner: 'user:luiz', title: 'Launch', participants: [{ id: 'bot:gaby' }, { id: 'user:maria' }] }]);
});

it('refuses a group chat to a talker, or an owner, who may not make a session', async () => {
  const { group, groups } = await made();

  expect(await group.run({}, called('maria-gaby'))).toBe('user:maria may not session:create, so this talk makes no group chat.');
  expect(await group.run({}, called('luiz-anas'))).toBe('user:ana, who owns anas, may not session:create, so anas makes no group chat.');
  expect(groups).toEqual([]);
});

it('refuses group_create to a bot whose tools do not name it, and people that are no person', async () => {
  const { group, groups } = await made();
  // Opt-in: a Back is offered it only where its bot's tools name it.
  expect(group.optIn).toBe(true);

  expect(await group.run({}, called('luiz-ello'))).toBe('ello does not name group_create in its tools, so it may not use it.');
  expect(await group.run({ people: ['bot:otto'] }, called('luiz-gaby'))).toBe('people is a list of people, each as user:<id>.');
  expect(groups).toEqual([]);
});

