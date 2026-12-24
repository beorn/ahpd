import { accessLine, actorOf, reason } from '@ahpd/sdk';
import { mayWrite } from './provider.js';
import type { HostTool, Logger, Owner, OwnerGrants, Principal, ToolCall } from '@ahpd/sdk';
import type { BotProvider } from './provider.js';
import type { BotRecord } from './record.js';
import type { BotStore } from './store.js';

/**
 * The two tools a Back changes bots with: `bot_create` makes one, and
 * `bot_update` edits one, the calling bot or another.
 *
 * A bot can do no more than its owner, and a talk cannot do more than the
 * person whose talk it is: each call is checked against both, and then written
 * through the provider's own `write` as the bot's owner, so every check a
 * person's write is held to holds here too.
 *
 * The person talking is the owner of the talk's session, read from the host.
 * The turn a Back runs is sent on this plugin's own connection, so what the
 * call itself says about its sender - `at.may`, `at.person` - is the plugin's
 * and is not asked. Both people's grants come from the host's `ownerGrants`,
 * which answers the host for every owner on a host with no users directory.
 *
 * A Back keeps its own ways too: these are a second way to change a bot, and
 * the harness's edit of its own `AGENTS.md` is left as it is.
 *
 * Each call is one line in the host log, `access allow` or `access deny`, with
 * the bot as the actor, the owner it acted for, the person talking and the bot
 * it changed, so a change by a bot is told apart from one its owner made.
 */

/** The fields a call may set, which are a bot's persona and the agent it runs on. */
const FIELDS = [
  'name', 'description', 'color', 'body', 'labels', 'instructions', 'template', 'provider', 'model', 'preset', 'computer',
] as const;

/** What the tools read and write through. */
export interface BotToolSeams {
  /** The bots, for the one a call edits and the one its session is a talk with. */
  store: BotStore;
  /** The provider whose `write` makes and edits a bot. */
  provider: Pick<BotProvider, 'write'>;
  /** The bot a session is a talk with, by slug, or nothing for a session that is no bot's. */
  botOf(session: string): Promise<string | undefined>;
  /** Whose a session is, or nothing where the host records no owner. */
  sessionOwner(uri: string): Promise<Owner | undefined>;
  /** The host's `ownerGrants`; absent on a host that cannot say, where every call is refused. */
  ownerGrants?(owner: Owner): Promise<OwnerGrants | 'host' | undefined>;
  /** Whether this host has a users directory. */
  hasUsers: boolean;
  /** The host log, where each call's decision is one line; absent in a test that reads none. */
  log?: Logger;
  /**
   * Make a group chat on the plugin's own connection, acting for `owner`,
   * with these participants and this title, and answer its URI. Absent on a
   * host that serves no group chats.
   */
  makeGroup?(owner: Owner, title: string | undefined, participants: { id: string }[]): Promise<string>;
}

/** A refusal, said to the model as text: a call it can recover from, not a failure of the tool. */
class Refused extends Error {}

/** What a call's log line names, filled in as the call learns it. */
interface Said {
  /** The bot the call is in, the actor. */
  bot?: string;
  /** Its owner, whom the write acts for. */
  owner?: Owner;
  /** The owner of the talk, the person talking. */
  talker?: Owner;
  /** The bot the call makes or changes, `bot://<slug>`. */
  resource?: string;
}

/** Who a call acts for: the bot it is in, its owner's grants and the talker's. */
interface Acting {
  bot: BotRecord;
  owner: OwnerGrants | 'host';
  talker: OwnerGrants | 'host';
  /** The talk's owner as the host names it, or nothing on a host with no users directory. */
  talkerOwner: Owner | undefined;
}

/** Whether these grants hold `grant`; the host holds every one. */
const holds = (grants: OwnerGrants | 'host', grant: `${string}:${string}`): boolean => grants === 'host' || grants.can(grant);

/** The grants as the provider reads a writer, or nobody for the host. */
const readerOf = (grants: OwnerGrants | 'host'): Principal | undefined => (grants === 'host' ? undefined : grants);

/** The bot record's fields a call named, as a write's body. */
const bodyOf = (input: Record<string, unknown>): Record<string, unknown> => Object.fromEntries(
  FIELDS.filter((field) => input[field] !== undefined).map((field) => [field, input[field]]),
);

/** The JSON schema of the fields both tools take. */
const fieldSchema = {
  name: { type: 'string', description: 'What the bot is called.' },
  description: { type: 'string', description: 'One line about it, for a list of bots.' },
  color: { type: 'string', description: 'The colour it is drawn in: a name, or #rrggbb.' },
  body: { type: 'string', description: 'The body it is drawn with.' },
  labels: { type: 'array', items: { type: 'string' }, description: 'Words a client groups bots by.' },
  instructions: { type: 'string', description: 'What it is asked to be, written to its AGENTS.md.' },
  template: { type: 'string', description: 'The template its AGENTS.md is made from, by name.' },
  provider: { type: 'string', description: 'The agent provider its sessions run on.' },
  model: { type: 'string', description: 'The model it asks for.' },
  preset: { type: 'string', description: 'The session preset it starts from.' },
  computer: { type: 'string', description: 'The machine it runs in: disposable:<profile> or computer://<id>. Needs computer:write.' },
} as const;

/**
 * Who a call acts for, or the refusal it is owed.
 *
 * The session first, then its talker, then the bot's owner: a call that is no
 * talk's is told so before anybody's grants are read. A talk whose owner is no
 * person - none on a host with people, or a plugin's, such as a webhook's - is
 * one where nobody can say who asked, and it changes no bot.
 */
const actingOf = async (seams: BotToolSeams, at: ToolCall, said: Said): Promise<Acting> => {
  const slug = await seams.botOf(at.session);
  const bot = slug === undefined ? undefined : seams.store.get(slug);
  if (bot === undefined) throw new Refused('This chat is not a talk with a bot, so there is no bot to act as.');
  said.bot = bot.id;
  said.owner = bot.owner;
  const ownerGrants = seams.ownerGrants;
  if (ownerGrants === undefined) throw new Refused('This host cannot say what a bot\'s owner may do, so a bot changes no bot here.');
  let talkerOwner: Owner | undefined;
  let talker: OwnerGrants | 'host' | undefined;
  if (seams.hasUsers) {
    talkerOwner = await seams.sessionOwner(at.session);
    if (talkerOwner !== undefined) said.talker = talkerOwner;
    if (talkerOwner === undefined || !(talkerOwner.startsWith('user:') || talkerOwner.startsWith('root:'))) {
      throw new Refused('Nobody this host knows is behind this talk, so a bot changes no bot from it.');
    }
    talker = await ownerGrants(talkerOwner);
    if (talker === undefined) throw new Refused(`${talkerOwner} is not somebody this host can answer for, so a bot changes no bot for them.`);
  }
  else {
    talker = 'host';
  }
  const owner = await ownerGrants(bot.owner);
  if (owner === undefined) {
    throw new Refused(`${bot.id} belongs to ${bot.owner}, whose grants this host cannot read, so it changes no bot. A bot of a team or a project cannot use this tool.`);
  }
  return { bot, owner, talker, talkerOwner };
};

/**
 * Refuse a call of a tool the bot's record does not name now. A Back keeps the
 * tools it was started with, so a bot whose owner took one away since is
 * refused here rather than at its next Back.
 */
const named = (bot: BotRecord, tool: 'bot_create' | 'bot_update' | 'group_create'): void => {
  if (bot.tools?.includes(tool) !== true) throw new Refused(`${bot.id} does not name ${tool} in its tools, so it may not use it.`);
};

/** The checks both people pass before a write, the same a person's own write is asked. */
const checkBoth = (acting: Acting, input: Record<string, unknown>, target: BotRecord | undefined): void => {
  const { bot, owner, talker, talkerOwner } = acting;
  if (!holds(owner, 'bot:put')) throw new Refused(`${bot.owner}, who owns ${bot.id}, may not bot:put, so ${bot.id} may not either.`);
  if (!holds(talker, 'bot:put')) throw new Refused(`${talkerOwner ?? 'the person talking'} may not bot:put, so this talk changes no bot.`);
  if (target !== undefined) {
    // The owner's half is the provider's own check, asked again by its write.
    if (!mayWrite(target, talkerOwner, readerOf(talker))) {
      throw new Refused(`${talkerOwner ?? 'the person talking'} may not change ${target.id}: only its owner, a member of its team or project, an admin or this host may.`);
    }
  }
  if (input['computer'] !== undefined && !holds(talker, 'computer:write')) {
    throw new Refused(`${talkerOwner ?? 'the person talking'} may not computer:write, so this talk names no machine for a bot.`);
  }
};

/**
 * Run one call, answering a refusal or the provider's own sentence as text, and
 * write its one log line: `deny` with the reason, or `allow` once the write
 * returned.
 */
const answer = async (seams: BotToolSeams, action: string, at: ToolCall, work: (said: Said) => Promise<string>): Promise<string> => {
  const said: Said = {};
  let text: string;
  let refusal: string | undefined;
  try {
    text = await work(said);
  }
  catch (error) {
    refusal = error instanceof Refused ? error.message : reason(error);
    text = error instanceof Refused ? error.message : `Not written: ${refusal}`;
  }
  accessLine(seams.log, refusal === undefined ? 'allow' : 'deny', actorOf(said.bot === undefined ? 'nobody' : `bot:${said.bot}`, { kind: 'agent-instance' }), {
    action, resource: said.resource, owner: said.owner, talker: said.talker, session: at.session, reason: refusal,
  });
  return text;
};

/** `bot_create`: a new bot, owned by the calling bot's owner. */
export function botCreate(seams: BotToolSeams): HostTool {
  return {
    definition: {
      name: 'bot_create',
      title: 'Create Bot',
      description: 'Make a new bot. It belongs to your owner, and it is made only where both your owner and the person talking to you may make a bot.',
      inputSchema: {
        type: 'object',
        properties: {
          slug: { type: 'string', description: 'The new bot\'s name in its address, bot://<slug>: lowercase letters, digits and a dash, starting with a letter.' },
          ...fieldSchema,
        },
        required: ['slug', 'name'],
      },
      annotations: { title: 'Create Bot', readOnlyHint: false, destructiveHint: false },
    },
    // Offered only where a Back's tools name it, as `post_message` is.
    optIn: true,
    run: (input, at) => answer(seams, 'bot_create', at, async (said) => {
      const acting = await actingOf(seams, at, said);
      named(acting.bot, 'bot_create');
      const slug = typeof input['slug'] === 'string' ? input['slug'].trim() : '';
      if (slug === '') throw new Refused('Which bot should be made? Give bot_create its slug.');
      said.resource = `bot://${slug}`;
      checkBoth(acting, input, undefined);
      await seams.provider.write(`bot://${slug}`, {
        data: JSON.stringify(bodyOf(input)),
        encoding: 'utf-8',
        createOnly: true,
      }, acting.bot.owner, undefined, readerOf(acting.owner));
      return `Made bot://${slug}, owned by ${acting.bot.owner}.`;
    }),
  };
}

/** `bot_update`: an edit of one bot, the calling bot where the call names none. */
export function botUpdate(seams: BotToolSeams): HostTool {
  return {
    definition: {
      name: 'bot_update',
      title: 'Update Bot',
      description: 'Change a bot: yourself where no slug is given, or another bot. Only the fields you give change, and the change is made only where both your owner and the person talking to you may change that bot.',
      inputSchema: {
        type: 'object',
        properties: {
          slug: { type: 'string', description: 'The bot to change, bot://<slug>. Absent is yourself.' },
          ...fieldSchema,
          ifMatch: { type: 'string', description: 'The updatedAt you last read, so an edit made since is not undone.' },
        },
      },
      annotations: { title: 'Update Bot', readOnlyHint: false, destructiveHint: false },
    },
    optIn: true,
    run: (input, at) => answer(seams, 'bot_update', at, async (said) => {
      const acting = await actingOf(seams, at, said);
      named(acting.bot, 'bot_update');
      const asked = typeof input['slug'] === 'string' && input['slug'].trim() !== '' ? input['slug'].trim() : acting.bot.id;
      said.resource = `bot://${asked}`;
      const target = seams.store.get(asked);
      if (target === undefined) throw new Refused(`There is no bot ${asked}; make one with bot_create.`);
      checkBoth(acting, input, target);
      const ifMatch = input['ifMatch'];
      await seams.provider.write(`bot://${asked}`, {
        data: JSON.stringify(bodyOf(input)),
        encoding: 'utf-8',
        ...(typeof ifMatch === 'string' ? { ifMatch } : {}),
      }, acting.bot.owner, undefined, readerOf(acting.owner));
      return `Changed bot://${asked}.`;
    }),
  };
}

/**
 * `group_create`: a group chat of the host's, made for the calling bot's owner
 * with the bot as a participant, and the people the call names.
 *
 * Made only where both the bot's owner and the person talking may create a
 * session, as `bot_create` is held to both. The group acts for the owner, so
 * the owner is its first participant and changes who is in it.
 */
export function groupCreate(seams: BotToolSeams): HostTool {
  return {
    definition: {
      name: 'group_create',
      title: 'Create Group Chat',
      description: 'Make a group chat for your owner, with you in it and the people you name. It is made only where both your owner and the person talking to you may make a session. Post into it with post_message and its chat.',
      inputSchema: {
        type: 'object',
        properties: {
          title: { type: 'string', description: 'What the group is called.' },
          people: { type: 'array', items: { type: 'string' }, description: 'The people to add besides your owner, each as user:<id>.' },
        },
      },
      annotations: { title: 'Create Group Chat', readOnlyHint: false, destructiveHint: false },
    },
    // Offered only where a Back's tools name it, as `bot_create` is.
    optIn: true,
    run: (input, at) => answer(seams, 'group_create', at, async (said) => {
      const acting = await actingOf(seams, at, said);
      named(acting.bot, 'group_create');
      const { bot, owner, talker, talkerOwner } = acting;
      if (!holds(owner, 'session:create')) throw new Refused(`${bot.owner}, who owns ${bot.id}, may not session:create, so ${bot.id} makes no group chat.`);
      if (!holds(talker, 'session:create')) throw new Refused(`${talkerOwner ?? 'the person talking'} may not session:create, so this talk makes no group chat.`);
      const asked = input['people'];
      if (asked !== undefined && (!Array.isArray(asked) || asked.some((one) => typeof one !== 'string' || !/^user:[^\s:]+$/.test(one)))) {
        throw new Refused('people is a list of people, each as user:<id>.');
      }
      if (seams.makeGroup === undefined) throw new Refused('This host serves no group chats.');
      const title = typeof input['title'] === 'string' && input['title'].trim() !== '' ? input['title'].trim() : undefined;
      const people = ((asked ?? []) as string[]).map((id) => ({ id }));
      const group = await seams.makeGroup(bot.owner, title, [{ id: `bot:${bot.id}` }, ...people]);
      said.resource = group;
      return `Made the group chat ${group} for ${bot.owner}, with you in it. Post into it with post_message and chat set to ${group}.`;
    }),
  };
}

