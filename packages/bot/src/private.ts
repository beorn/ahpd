import { randomUUID } from 'node:crypto';
import { reason } from '@ahpd/sdk';
import type { Bag, MessageAttachment, Owner } from '@ahpd/sdk';
import type { PrivateRows } from './names.js';
import type { BotRecord } from './record.js';

/**
 * Each bot's private session: the one `bot-chat` session of a bot where no
 * person talks, which every wake with no person behind it goes to.
 *
 * The plugin makes it on its own connection, as the webhook makes its session
 * with a bot, and names the bot's owner for it to act for: each of its turns
 * is checked as that owner, never as the host. A bot whose owner the host
 * cannot answer for, a team or a project among them, gets no private session,
 * and the wake is a problem line.
 *
 * The session is made at the bot's first wake and kept in a row of the bot's,
 * because a plugin cannot list the host's sessions. It is made again where the
 * host no longer holds it. A wake is a queued message in its Front, as a
 * person's message reaches the Front of a talk, and the Front wakes its Back.
 */

/** What the private sessions read and send through. */
export interface PrivateSeams {
  /** The row of each bot's private session. */
  rows: PrivateRows;
  /** Whether the host still holds the session at this URI. */
  exists(uri: string): Promise<boolean>;
  /**
   * Make a `bot-chat` session for `bot` at `uri` on the plugin's connection,
   * acting for `owner`. Throws with the host's refusal.
   */
  create(uri: string, bot: string, owner: Owner): Promise<void>;
  /** The Front of a session: its default chat, or nothing where it has none. */
  front(uri: string): Promise<string | undefined>;
  /** Send one action on a chat, and give the host's reason where it refused it. */
  send(chat: string, action: Bag): Promise<string | undefined>;
  /** Say what went wrong, for the operator to read. */
  problem(line: string): void;
}

/** The private session of every bot. */
export interface PrivateSessions {
  /** The private session of `bot`, made where there is none, or nothing where it cannot be. */
  session(bot: BotRecord): Promise<string | undefined>;
  /**
   * Send `text` (and optional `attachments`) into the Front of the private
   * session of `bot`, as a queued message, which wakes its Back. False where it
   * could not be sent, with the cause written as a problem line.
   */
  wake(bot: BotRecord, text: string, attachments?: MessageAttachment[]): Promise<boolean>;
  /** Whether `uri` is a bot's private session this plugin knows. */
  is(uri: string): boolean;
  /** The bot whose private session `uri` is, where this plugin knows it. */
  botOf(uri: string): string | undefined;
  /** Read the rows of these bots, so a session a restart left is known. */
  load(bots: readonly string[]): Promise<void>;
  /**
   * Forget the private session of a removed bot. Its row goes with the bot's
   * folder, which the delete removes.
   */
  forget(bot: string): void;
}

export function privateSessions(seams: PrivateSeams): PrivateSessions {
  /** The private session of each bot this process knows, by slug. */
  const known = new Map<string, string>();
  /** The makings under way, by slug, so two wakes together make one session. */
  const making = new Map<string, Promise<string | undefined>>();

  const make = async (bot: BotRecord): Promise<string | undefined> => {
    const kept = known.get(bot.id) ?? await seams.rows.get(bot.id);
    if (kept !== undefined && await seams.exists(kept)) {
      known.set(bot.id, kept);
      return kept;
    }
    const uri = `ahp-session:/${randomUUID()}`;
    try {
      await seams.create(uri, bot.id, bot.owner);
    }
    catch (error) {
      seams.problem(`${bot.id} has no private session, so its wake was dropped: ${reason(error)}`);
      return undefined;
    }
    known.set(bot.id, uri);
    await seams.rows.put(bot.id, uri);
    return uri;
  };

  const session = (bot: BotRecord): Promise<string | undefined> => {
    const running = making.get(bot.id);
    if (running !== undefined) return running;
    const made = make(bot);
    making.set(bot.id, made);
    const done = (): void => { if (making.get(bot.id) === made) making.delete(bot.id); };
    made.then(done, done);
    return made;
  };

  return {
    session,

    wake: async (bot, text, attachments) => {
      const uri = await session(bot);
      if (uri === undefined) return false;
      let refused: string | undefined;
      try {
        const front = await seams.front(uri);
        if (front === undefined) throw new Error(`${uri} has no Front`);
        refused = await seams.send(front, {
          type: 'chat/pendingMessageSet',
          kind: 'queued',
          id: randomUUID(),
          message: {
            text,
            origin: { kind: 'agent' },
            ...(attachments === undefined || attachments.length === 0 ? {} : { attachments }),
          },
        });
      }
      catch (error) {
        refused = reason(error);
      }
      if (refused === undefined) return true;
      seams.problem(`a wake of ${bot.id} did not reach its private session: ${refused}`);
      return false;
    },

    is: (uri) => [...known.values()].includes(uri),
    botOf: (uri) => [...known.entries()].find(([, one]) => one === uri)?.[0],

    load: async (bots) => {
      for (const bot of bots) {
        if (known.has(bot)) continue;
        try {
          const kept = await seams.rows.get(bot);
          if (kept !== undefined) known.set(bot, kept);
        }
        catch (error) {
          seams.problem(`the private session of ${bot} was not read: ${reason(error)}`);
        }
      }
    },

    forget: (bot) => { known.delete(bot); },
  };
}
