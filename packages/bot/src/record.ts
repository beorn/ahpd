import { bindingTarget, isRecordSlug, RpcError } from '@ahpd/sdk';
import type { Bag, Owner, StoredRecord } from '@ahpd/sdk';

/**
 * What a bot is, and what a body may say about one.
 *
 * A bot is a record rather than a file in the host's store: it is made by a
 * write to `bot://<slug>`, and the slug is the URI path, the record's `id` and
 * the name of its own folder. So the slug is chosen once and is written nowhere
 * a body can reach - a write that names another `id` is refused rather than
 * obeyed, and a bot never moves.
 *
 * Everything here is about one write: what a body may carry, what is filled in
 * for the parts it left out, and what it may not change about a bot that is
 * already there. The store and the scheme are the other two files.
 */

/** The protocol's code for a resource that is not there. */
export const NOT_FOUND = -32008;

/** The protocol's code for a body this host will not take. */
export const INVALID_PARAMS = -32602;

/** The protocol's code for a resource that is already there. */
export const ALREADY_EXISTS = -32010;

/** The protocol's code for a write against a resource that has moved on. */
export const CONFLICT = -32011;

/**
 * The bodies a client is offered for a bot, and the ones a make with no body
 * is drawn from.
 *
 * A suggestion, not a limit: a bot's body is a tag, and any word is kept. A
 * client draws a body it does not know with one of its own.
 */
export const BOT_BODIES = [
  'robot', 'humanoid', 'alien', 'gumbo', 'circle',
  'semicircle', 'smash', 'square', 'triangle', 'pentagon',
  'hexagon', 'drop', 'bean', 'cloud', 'ghost',
] as const;

/** The colour names a bot may be drawn in. A bot's colour is one of these or a hex colour, `#rrggbb`. */
export const BOT_COLORS = [
  'red', 'orange', 'yellow', 'green', 'teal', 'blue',
  'purple', 'pink', 'brown', 'grey', 'black',
] as const;

/** A bot's body: one of `BOT_BODIES`, or any other word a person chose. */
export type BotBody = string;
/** One of `BOT_COLORS`, or a hex colour kept as `#rrggbb` in lowercase. */
export type BotColor = (typeof BOT_COLORS)[number] | `#${string}`;

/**
 * The opt-in tools a bot's Backs may be offered, as its record names them.
 *
 * Off by default: a bot that names none gets none of `bot_create`,
 * `bot_update` and `group_create`. `post_message` is offered to every Back as
 * before, whatever the list says, until the plan's open question on it is
 * answered.
 */
export const BOT_TOOLS = ['bot_create', 'bot_update', 'group_create', 'post_message'] as const;

/** One of the opt-in tools a bot may name. */
export type BotTool = (typeof BOT_TOOLS)[number];

/** Whether a value is one of the opt-in tools a bot may name. */
export const isBotTool = (said: unknown): said is BotTool => (BOT_TOOLS as readonly unknown[]).includes(said);

/**
 * What the `bots` collection keeps of one bot: everything the host writes down.
 *
 * The persona is not here. `name`, `description` and `instructions` are the
 * parts of the bot's `AGENTS.md` (see `agents.ts`), and the file is their one
 * copy: a record that carried them would be a second copy, out of step the
 * first time the bot rewrote its own file. What is left is what the file
 * cannot say - the folder, the owner, the body it is drawn with.
 *
 * A bot on a computer is the one exception, and only until an edit can reach
 * that computer: its folder is not on this host, so its record keeps the parts
 * it was made with as the last copy there is.
 */
export interface BotKept {
  /** The slug: the URI path, and the name of the folder this bot works in. */
  id: string;
  /** Words a client groups bots by. */
  labels: string[];
  /** Which body it is drawn with. */
  body: BotBody;
  /** Which colour it is drawn in. */
  color: BotColor;
  /** The template its `AGENTS.md` is made from, by name. Absent is the plugin's default. */
  template?: string;
  /** The agent provider a session of it runs on, AHP's `provider`, where a bot chooses one. */
  provider?: string;
  /** The model it asks for. */
  model?: string;
  /** The session preset it starts from. */
  preset?: string;
  /**
   * The permission mode its Backs start in, in the words its agent names its
   * own `permissionMode` with: `acceptEdits` or `auto` on Claude, for one.
   * Absent is the plugin's option, then the agent's own default.
   */
  permissionMode?: string;
  /**
   * Whether it is a manager: every chat of its talk may write only in its own
   * folder, and runs its commands in the chat sandbox. A make copies it from
   * the template it names, where the body says nothing. Absent is a bot that
   * is not limited.
   */
  folderOnly?: true;
  /** The folder it works in, which is its own and never moves. */
  workspace: string;
  /** The machine it runs in, where it names one. */
  computer?: string;
  /**
   * Where its folder is in that machine, as the host answered when the bot
   * named it: `mounted` is the folder on this host, mounted at the same path,
   * and `inside` is a folder only the machine holds. Absent for a bot that
   * names no machine, and for one named before the host was asked, which is a
   * folder inside the machine.
   */
  machineFolder?: 'mounted' | 'inside';
  /**
   * Whether the parts this record keeps wait to be written into the bot's
   * `AGENTS.md` in its machine: an edit made while the machine was offline,
   * which the next start of a Back writes. Absent once nothing waits.
   */
  agentsWaiting?: true;
  /**
   * The connectors its sessions may use, by alias.
   *
   * The same map a session's `connectors` config key holds: an alias a model
   * says, and the `connectors://<adapter>/<id>` it stands for. A session the
   * bot starts reads this map live - so an edit here reaches a session that is
   * already running, at its next tool list and its next call - and none of the
   * connectors it names is the record's to check: whether the person of a main
   * chat may use one is asked at each call.
   */
  connectors?: Record<string, string>;
  /**
   * The opt-in tools its Backs may use, of `BOT_TOOLS`. Absent is none, and a
   * person's write is what sets it: `bot_update` does not take it, so a bot
   * cannot widen its own list.
   */
  tools?: BotTool[];
  /**
   * Whether its Backs read groups whose mention did not wake it. Absent is
   * yes; `false` keeps it to the group that woke it.
   */
  readsGroups?: boolean;
  /**
   * What its private session may reach in the host's session tools beyond its
   * own sessions: `owner` for its owner's own sessions, and `bot:<slug>` for
   * that bot's sessions. One way: what it reaches does not reach it back.
   * Absent is nothing else.
   */
  reaches?: string[];
  /**
   * The bot this one works for, by slug, of the same owner. Its manager, and
   * each manager above it, reaches this bot's sessions; this bot reaches none
   * of theirs. Absent is none.
   */
  manager?: string;
  /** Whether a turn its manager sent wakes the manager when it ends. Absent is yes. */
  wakesManager?: boolean;
  /** How many seconds a mention of it waits before it wakes. Absent is the plugin's `mentionDelay`. */
  mentionDelay?: number;
  /** How many of a group's last messages a mention's wake gives it. Absent is the plugin's `wakeMessages`. */
  wakeMessages?: number;
  /** Whose it is. */
  owner: Owner;
  /** When it was made. */
  createdAt: string;
  /** When it was last written. */
  updatedAt: string;
}

/**
 * One bot, as a read answers it: the kept fields and the parts its `AGENTS.md`
 * owns.
 *
 * The parts are read from the file each time a bot is answered, so an edit the
 * bot made to its own file shows on the next read. A bot whose folder has no
 * file answers the parts an older record kept, and a slug as its name.
 */
export interface BotRecord extends BotKept {
  /** What a person called it: the file's `name`, or the slug where the file names none. */
  name: string;
  /** One line about it, for a list of bots, where the file says one. */
  description?: string;
  /** What it was asked to be, in its own words, where the file says one. */
  instructions?: string;
  /**
   * `unavailable` when the agent its `preset` or `provider` names is not one
   * this host serves, which is a bot that wakes nothing until the record or the
   * agent is changed.
   *
   * A read answers it and a write does not read it: a bot may name an agent
   * that is not installed yet, and the record says so rather than refusing the
   * name.
   */
  state?: 'unavailable';
}

/**
 * Whether a bot's folder is on this host, where its `AGENTS.md` is read and
 * written as a file: a bot that names no machine, and one whose machine mounts
 * the folder at the same path. A folder inside a machine is reached only
 * through it.
 */
export const folderHere = (bot: Pick<BotKept, 'computer' | 'machineFolder'>): boolean =>
  bot.computer === undefined || bot.machineFolder === 'mounted';

/** A record as it was written, with whatever parts an older one kept, before its file is read. */
export type KeptBot = BotKept & Partial<Pick<BotRecord, 'name' | 'description' | 'instructions'>>;

/**
 * The record with the parts its `AGENTS.md` owns taken out.
 *
 * What the `bots` collection keeps. A record that carried the parts would be a
 * second copy of them, and one that goes stale the first time the bot edits
 * its own file. A bot on a computer is the caller's exception: its file is not
 * on this host, so what it was made with is all this host has.
 */
export function withoutParts(bot: BotRecord): StoredRecord {
  const taken: StoredRecord = { ...bot };
  delete taken['name'];
  delete taken['description'];
  delete taken['instructions'];
  return taken;
}

/**
 * What one write's body decided, with what it left out filled in.
 *
 * Absent where the body named nothing and there was no record behind it: the
 * owner, the folder and the two times are the host's, so they are filled in
 * where the record is composed rather than here.
 */
export interface BotDraft {
  /** What it is called, which a make must say and an edit may leave alone. */
  name: string;
  labels: string[];
  body: BotBody;
  color: BotColor;
  owner?: Owner | undefined;
  workspace?: string | undefined;
  description?: string | undefined;
  instructions?: string | undefined;
  template?: string | undefined;
  provider?: string | undefined;
  model?: string | undefined;
  preset?: string | undefined;
  /** The permission mode its Backs start in; a blank clears it. */
  permissionMode?: string | undefined;
  /** Whether it is a manager, held to its own folder; a blank or `false` clears it. */
  folderOnly?: true | undefined;
  computer?: string | undefined;
  connectors?: Record<string, string> | undefined;
  /** The opt-in tools its Backs may use; an empty list clears it. */
  tools?: BotTool[] | undefined;
  /** Whether it reads groups whose mention did not wake it; a blank clears it. */
  readsGroups?: boolean | undefined;
  /** What its private session reaches beyond its own sessions; an empty list clears it. */
  reaches?: string[] | undefined;
  /** The bot this one works for; a blank clears it. */
  manager?: string | undefined;
  /** Whether a turn its manager sent wakes the manager when it ends; a blank clears it. */
  wakesManager?: boolean | undefined;
  /** The seconds a mention waits; a blank clears it. */
  mentionDelay?: number | undefined;
  /** The messages a mention's wake gives; a blank clears it. */
  wakeMessages?: number | undefined;
}

/** The keys a body may carry: a bot's own fields, and nothing else. */
const FIELDS = [
  'id', 'name', 'labels', 'description', 'body', 'color', 'instructions', 'template',
  'provider', 'model', 'preset', 'permissionMode', 'folderOnly', 'workspace', 'computer', 'connectors', 'tools', 'owner',
  'readsGroups', 'reaches', 'manager', 'wakesManager', 'mentionDelay', 'wakeMessages',
  // The two times are here rather than refused, because a client that read a
  // bot and wrote the whole record back is writing what it was given. Neither
  // is read: what they hold is the host's.
  'createdAt', 'updatedAt',
  // Whether the agent it names is one this host serves. Answering a read and
  // never a record the host keeps, so a body that carries it back changes
  // nothing and a bot that names a missing agent is still a bot someone made.
  'state',
  // The reader's own session with the bot, which a read answers beside the
  // record, and the back session's name an older record held. Neither is kept.
  'session',
  // Where its folder is in its machine, which the host answers and a body
  // that carries it back does not change.
  'machineFolder',
  // Whether an edit waits for the machine, which the host answers and a body
  // that carries it back does not change.
  'agentsWaiting',
];

/** An owner, as the four kinds the usage rules spell. */
const OWNER = /^(?:user|team|project|root):.+$/;

/** Whether two owners are the same: equal, or both the host under any name. */
export const sameOwner = (one: Owner, other: Owner): boolean =>
  one === other || (one.startsWith('root:') && other.startsWith('root:'));

/**
 * Whether this is a slug a bot may have.
 *
 * Lowercase letters, digits and dashes, one to forty of them, starting with a
 * letter: the slug is a folder name and a URI path at once, and both of those
 * are safer with one spelling.
 */
export const isSlug = (slug: string): boolean => /^[a-z][a-z0-9-]{0,39}$/.test(slug);

/** A name or a line, trimmed, where the body named one. */
const line = (key: string, said: unknown): string | undefined => {
  if (said === undefined) return undefined;
  if (typeof said !== 'string') throw new RpcError(INVALID_PARAMS, `${key} is a line of text`);
  const held = said.trim();
  return held === '' ? undefined : held;
};

/**
 * A line of an edit: the one the body says, nothing where it says a blank,
 * and the bot's own where it leaves the key out.
 */
const edited = (body: Bag, key: string, held: string | undefined): string | undefined =>
  (body[key] === undefined ? held : line(key, body[key]));

/**
 * A switch that is on or absent: `true` sets it, and a blank or `false` clears
 * it. Absent from the body keeps what the bot had.
 */
const onOrCleared = (key: string, said: unknown, held: true | undefined): true | undefined => {
  if (said === undefined) return held;
  if (said === true) return true;
  if (said === false || said === null || (typeof said === 'string' && said.trim() === '')) return undefined;
  throw new RpcError(INVALID_PARAMS, `${key} is true, or a blank or false to clear it`);
};

/** The words a body listed, with a key of its own. */
const words = (said: unknown, fallback: string[]): string[] => {
  if (said === undefined) return fallback;
  if (!Array.isArray(said) || said.some((one) => typeof one !== 'string')) {
    throw new RpcError(INVALID_PARAMS, 'labels is a list of words, one per label');
  }
  return (said as string[]).map((one) => one.trim()).filter((one) => one !== '');
};

/** A word, trimmed, or the make's own default. */
const tag = (said: unknown, missing: string, fallback: string): string => {
  if (said === undefined) return fallback;
  if (typeof said !== 'string' || said.trim() === '') {
    throw new RpcError(INVALID_PARAMS, `${missing} is a word`);
  }
  return said.trim();
};

/** One of a closed list, or the make's own default. */
const among = <T extends string>(said: unknown, list: readonly T[], missing: string, fallback: T): T => {
  if (said === undefined) return fallback;
  if (typeof said !== 'string' || !(list as readonly string[]).includes(said)) {
    throw new RpcError(INVALID_PARAMS, `${String(said)} is not ${missing}`);
  }
  return said as T;
};

/** Whether a value is a colour a stored bot may have: one of the names, or `#rrggbb` in lowercase. */
export const isBotColor = (said: unknown): said is BotColor =>
  (BOT_COLORS as readonly unknown[]).includes(said) || (typeof said === 'string' && /^#[0-9a-f]{6}$/.test(said));

/** One of the colour names, a hex colour in lowercase, or the make's own default. */
const colour = (said: unknown, fallback: BotColor): BotColor => {
  if (typeof said === 'string' && /^#[0-9a-fA-F]{6}$/.test(said)) return said.toLowerCase() as BotColor;
  return among(said, BOT_COLORS, 'a colour a bot is drawn in', fallback as (typeof BOT_COLORS)[number]);
};

/** A body at random, which is what a make that named none is drawn with. */
const drawn = (): BotBody => BOT_BODIES[Math.floor(Math.random() * BOT_BODIES.length)] ?? BOT_BODIES[0];

/**
 * The bindings a body named, or the refusal it is owed.
 *
 * The same check `bindingsOf` makes when it reads a session's config: an alias
 * that is not a lowercase slug, and a value that is not
 * `connectors://<adapter>/<id>`, are what that reader skips. A bot is written
 * once and read on every message, so a binding it would skip is refused here
 * rather than dropped: the person who wrote it is told, while the session that
 * would have been offered nothing says nothing. The keys are kept in the order
 * the body wrote them, which is the order the model is offered them in.
 */
const aliased = (said: unknown): Record<string, string> => {
  if (typeof said !== 'object' || said === null || Array.isArray(said)) {
    throw new RpcError(INVALID_PARAMS, 'connectors is an object from an alias to connectors://<adapter>/<id>');
  }
  const out: Record<string, string> = {};
  for (const [alias, value] of Object.entries(said as Bag)) {
    if (!isRecordSlug(alias)) {
      throw new RpcError(INVALID_PARAMS, `${alias} is not a connector alias: lowercase letters, digits and a dash, starting with a letter`);
    }
    if (bindingTarget(value) === undefined) {
      throw new RpcError(INVALID_PARAMS, `${JSON.stringify(value)} is not a connector; write connectors://<adapter>/<id>`);
    }
    out[alias] = value as string;
  }
  return out;
};

/**
 * The opt-in tools a body named, each once, in the order of `BOT_TOOLS`, or
 * the refusal a name outside them is owed. An empty list is none.
 */
const toolsNamed = (said: unknown): BotTool[] | undefined => {
  if (!Array.isArray(said) || said.some((one) => typeof one !== 'string')) {
    throw new RpcError(INVALID_PARAMS, `tools is a list of the tools a bot may use: ${BOT_TOOLS.join(', ')}`);
  }
  const wrong = (said as string[]).find((one) => !isBotTool(one));
  if (wrong !== undefined) throw new RpcError(INVALID_PARAMS, `${wrong} is not a tool a bot may name; name ${BOT_TOOLS.join(', ')}`);
  const named = BOT_TOOLS.filter((one) => (said as string[]).includes(one));
  return named.length === 0 ? undefined : named;
};

/** Whether one entry of `reaches` is one a bot may name: `owner`, or `bot:<slug>`. */
export const isReach = (one: string): boolean => one === 'owner' || (one.startsWith('bot:') && isSlug(one.slice('bot:'.length)));

/**
 * What a body says a bot reaches, each once, in the order given, or the
 * refusal a wrong entry is owed. An empty list is none.
 */
const reachesNamed = (said: unknown): string[] | undefined => {
  if (!Array.isArray(said) || said.some((one) => typeof one !== 'string')) {
    throw new RpcError(INVALID_PARAMS, 'reaches is a list of owner and bot:<slug>');
  }
  const wrong = (said as string[]).find((one) => !isReach(one));
  if (wrong !== undefined) throw new RpcError(INVALID_PARAMS, `${wrong} is not something a bot reaches; name owner or bot:<slug>`);
  const named = [...new Set(said as string[])];
  return named.length === 0 ? undefined : named;
};

/** The manager an edit names: a slug, nothing for a blank, and the bot's own where the body leaves it out. */
const managerNamed = (body: Bag, held: string | undefined): string | undefined => {
  const said = body['manager'];
  if (said === undefined) return held;
  if (blank(said)) return undefined;
  if (typeof said !== 'string' || !isSlug(said.trim())) throw new RpcError(INVALID_PARAMS, 'manager is the slug of the bot this one works for');
  return said.trim();
};

/** Whether a body's value is a blank, which clears a field: an empty line or a null. */
const blank = (said: unknown): boolean => said === null || (typeof said === 'string' && said.trim() === '');

/** A yes or no of an edit: the body's, nothing for a blank, and the bot's own where the body leaves it out. */
const yesNo = (body: Bag, key: string, held: boolean | undefined): boolean | undefined => {
  const said = body[key];
  if (said === undefined) return held;
  if (blank(said)) return undefined;
  if (typeof said !== 'boolean') throw new RpcError(INVALID_PARAMS, `${key} is true or false`);
  return said;
};

/**
 * A count of an edit, at least 1: the body's, nothing for a blank, and the
 * bot's own where the body leaves it out. A number written as text is read as
 * one, as a form sends it. `whole` refuses a fraction.
 */
const counted = (body: Bag, key: string, held: number | undefined, whole: boolean): number | undefined => {
  const said = body[key];
  if (said === undefined) return held;
  if (blank(said)) return undefined;
  const value = typeof said === 'string' ? Number(said.trim()) : said;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 1 || (whole && !Number.isInteger(value))) {
    throw new RpcError(INVALID_PARAMS, `${key} is ${whole ? 'a whole number' : 'a number'} of at least 1`);
  }
  return value;
};

/**
 * The draft one write's body makes, or the refusal it is owed.
 *
 * `existing` is the bot a write edits, where there is one, and it is what makes
 * an edit an edit: what the body left out is kept from it, a blank clears a line
 * a bot may be without, and what it may not
 * move - the slug, the owner, the folder - is refused where the body names
 * another.
 */
export function checkRecord(slug: string, said: unknown, existing?: BotRecord): BotDraft {
  if (typeof said !== 'object' || said === null || Array.isArray(said)) {
    throw new RpcError(INVALID_PARAMS, `${slug} is made from an object with a name`);
  }
  const body = said as Bag;
  for (const key of Object.keys(body)) {
    if (!FIELDS.includes(key)) throw new RpcError(INVALID_PARAMS, `${key} is not something a bot has`);
  }

  const id = line('id', body['id']);
  if (id !== undefined && id !== slug) {
    throw new RpcError(INVALID_PARAMS, `${id} is not this bot; ${slug} is`);
  }

  const name = line('name', body['name']) ?? existing?.name;
  if (name === undefined) throw new RpcError(INVALID_PARAMS, `${slug} needs a name`);

  const said_ = line('owner', body['owner']);
  if (said_ !== undefined && !OWNER.test(said_)) {
    throw new RpcError(INVALID_PARAMS, `${said_} is not an owner; write user:, team:, project: or root:`);
  }
  if (said_ !== undefined && existing !== undefined && !sameOwner(said_ as Owner, existing.owner)) {
    throw new RpcError(INVALID_PARAMS, `${said_} is not whose this bot is; it is ${existing.owner}`);
  }

  const template = line('template', body['template']);
  if (template !== undefined && !isSlug(template)) {
    throw new RpcError(INVALID_PARAMS, `${template} is not a template name: lowercase letters, digits and a dash, starting with a letter`);
  }

  const workspace = line('workspace', body['workspace']);
  if (workspace !== undefined && existing !== undefined && workspace !== existing.workspace) {
    throw new RpcError(INVALID_PARAMS, `${workspace} is not where this bot works; it is ${existing.workspace}`);
  }

  return {
    name,
    labels: words(body['labels'], existing?.labels ?? []),
    body: tag(body['body'], 'body', existing?.body ?? drawn()),
    color: colour(body['color'], existing?.color ?? BOT_COLORS[0]),
    owner: said_ as Owner | undefined,
    workspace,
    description: edited(body, 'description', existing?.description),
    instructions: edited(body, 'instructions', existing?.instructions),
    template: body['template'] === undefined ? existing?.template : template,
    provider: edited(body, 'provider', existing?.provider),
    model: edited(body, 'model', existing?.model),
    preset: edited(body, 'preset', existing?.preset),
    permissionMode: edited(body, 'permissionMode', existing?.permissionMode),
    folderOnly: onOrCleared('folderOnly', body['folderOnly'], existing?.folderOnly),
    computer: edited(body, 'computer', existing?.computer),
    // Absent rather than empty where the body named none: a bot with no
    // connectors and one whose map nobody has read are the same bot, and the
    // reader answers nothing for both.
    connectors: body['connectors'] === undefined ? existing?.connectors : aliased(body['connectors']),
    tools: body['tools'] === undefined ? existing?.tools : toolsNamed(body['tools']),
    readsGroups: yesNo(body, 'readsGroups', existing?.readsGroups),
    reaches: body['reaches'] === undefined ? existing?.reaches : reachesNamed(body['reaches']),
    manager: managerNamed(body, existing?.manager),
    wakesManager: yesNo(body, 'wakesManager', existing?.wakesManager),
    mentionDelay: counted(body, 'mentionDelay', existing?.mentionDelay, false),
    wakeMessages: counted(body, 'wakeMessages', existing?.wakeMessages, true),
  };
}
