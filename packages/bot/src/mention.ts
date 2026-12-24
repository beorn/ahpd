import { PARTICIPANT_META, reason } from '@ahpd/sdk';
import type { Bag, ConversationMessageEvent, Participant, Speaks } from '@ahpd/sdk';
import { timeWithOffset } from './context.js';
import type { BotRecord } from './record.js';

/**
 * A message in one of the host's group chats that calls a bot: a mention of
 * `@<slug>`, a reply to one of its posts, or any message, as the bot's entry
 * in the group says when it speaks. A bot entry that says nothing speaks on a
 * mention.
 *
 * A call starts a wait of the bot's `mentionDelay`, else the plugin's, and a
 * new call in that time starts it again, so a burst of messages is one wake.
 * When the wait ends, the bot's private session gets `wake-mention.md` filled
 * with the group, who called and the group's last messages. A bot's own post,
 * or any bot's, calls no bot, so two bots never wake each other for ever.
 *
 * The group's messages are text from people the bot's owner may not trust,
 * so they reach the bot only inside the template's `<messages>` block, which
 * no message can close.
 */

/** When a bot participant speaks where its entry names no mode: on a mention, as Softov chose for groups. */
export const BOT_SPEAKS: Speaks = 'mention';

/** What the mentions read and send through. */
export interface MentionSeams {
  /** The plugin's name, the kind of its participants. */
  name: string;
  /** A bot by slug, or nothing. */
  bot(slug: string): BotRecord | undefined;
  /** A group's participants, or nothing where it has none of this plugin's kind. */
  participants(group: string): Promise<Participant[] | undefined>;
  /** A group's last `last` messages, oldest first. */
  messages(group: string, last: number): Promise<Bag[]>;
  /** Whether the group's owner may read the bot: a bot the owner is not told of is woken by nothing. */
  ownerMayRead(group: string, bot: BotRecord): Promise<boolean>;
  /** `wake-mention.md`, filled with these words. */
  text(words: Readonly<Record<string, string>>): string;
  /** Send the filled text to the bot's private session. */
  wake(bot: BotRecord, text: string): Promise<boolean>;
  /** The plugin's `mentionDelay` in seconds, and its `wakeMessages`. */
  delay: number;
  wakeMessages: number;
  /** Say what went wrong, for the operator to read. */
  problem(line: string): void;
}

export interface Mentions {
  /** Hear one message a conversation kept, and start or restart the wait of each bot it calls. */
  heard(message: ConversationMessageEvent): Promise<void>;
  /** Clear every wait, as the plugin closes. */
  close(): void;
}

/** The slugs a text names as `@<slug>`, wherever they are in it, a code span included. */
export const mentioned = (text: string): Set<string> => {
  const found = new Set<string>();
  for (const one of text.matchAll(/(?:^|[^A-Za-z0-9_@-])@([a-z][a-z0-9-]{0,39})(?![a-z0-9-])/g)) found.add(one[1] as string);
  return found;
};

/** Who a kept turn names as its participant. */
const participantOf = (turn: Bag): string | undefined => {
  const meta = (turn['message'] as Bag | undefined)?.['_meta'] as Bag | undefined;
  const said = meta?.[PARTICIPANT_META];
  return typeof said === 'string' ? said : undefined;
};

/** The words of a kept turn: a person's message, or a post's answer. */
const wordsOf = (turn: Bag): string => {
  const said = (turn['message'] as Bag | undefined)?.['text'];
  if (typeof said === 'string' && said !== '') return said;
  const parts = Array.isArray(turn['responseParts']) ? turn['responseParts'] as Bag[] : [];
  return parts.map((part) => (typeof part['content'] === 'string' ? part['content'] : '')).filter((one) => one !== '').join('\n');
};

/**
 * The group's messages as the template shows them: one line each, oldest
 * first, with who said it and when, inside a `<messages>` block. A message
 * that writes the block's own tags is shown with them taken apart, so it
 * stays inside the block.
 */
export const messagesBlock = (turns: readonly Bag[]): string => {
  const lines = turns.map((turn) => {
    const who = participantOf(turn) ?? 'someone';
    const when = typeof turn['startedAt'] === 'string' ? turn['startedAt'] : '';
    const words = wordsOf(turn).replace(/<(\/?)messages\s*>/gi, '&lt;$1messages&gt;').replace(/\r?\n/g, '\n  ');
    return `${who} at ${when}: ${words}`;
  });
  return ['<messages>', ...lines, '</messages>'].join('\n');
};

export function botMentions(seams: MentionSeams): Mentions {
  const prefix = `${seams.name}:`;
  /** The wait of each group and bot, and who called last. */
  const waits = new Map<string, { timer: ReturnType<typeof setTimeout>; from: string }>();

  const fire = async (group: string, slug: string, from: string): Promise<void> => {
    const bot = seams.bot(slug);
    if (bot === undefined) return;
    const turns = await seams.messages(group, bot.wakeMessages ?? seams.wakeMessages);
    const text = seams.text({
      group,
      from,
      time: timeWithOffset(new Date()),
      count: String(turns.length),
      messages: messagesBlock(turns),
    });
    await seams.wake(bot, text);
  };

  const wait = (group: string, bot: BotRecord, from: string): void => {
    const key = `${group}\u0000${bot.id}`;
    const held = waits.get(key);
    if (held !== undefined) clearTimeout(held.timer);
    const timer = setTimeout(() => {
      waits.delete(key);
      fire(group, bot.id, from).catch((error: unknown) => {
        seams.problem(`a mention of ${bot.id} in ${group} did not wake it: ${reason(error)}`);
      });
    }, (bot.mentionDelay ?? seams.delay) * 1000);
    waits.set(key, { timer, from });
  };

  return {
    heard: async (message) => {
      // A bot's post calls no bot, its own self included.
      if (message.participant?.startsWith(prefix) === true) return;
      const participants = await seams.participants(message.session);
      const bots = (participants ?? []).filter((one) => one.id.startsWith(prefix));
      if (bots.length === 0) return;
      const named = mentioned(message.text);
      /** Whose turn the message replies to, read once and only where a mode asks. */
      let repliedTo: Promise<string | undefined> | undefined;
      const replied = (): Promise<string | undefined> => {
        repliedTo ??= message.replyTo === undefined
          ? Promise.resolve(undefined)
          : seams.messages(message.session, 200).then((turns) => {
            const found = turns.find((one) => one['id'] === message.replyTo);
            return found === undefined ? undefined : participantOf(found);
          });
        return repliedTo;
      };
      for (const entry of bots) {
        const bot = seams.bot(entry.id.slice(prefix.length));
        if (bot === undefined) continue;
        const speaks = entry.speaks ?? BOT_SPEAKS;
        if (speaks === 'observe') continue;
        const byMention = named.has(bot.id);
        const calls = speaks === 'always'
          || ((speaks === 'mention' || speaks === 'mention-or-reply') && byMention)
          || ((speaks === 'reply' || speaks === 'mention-or-reply') && !byMention && await replied() === entry.id);
        if (!calls) continue;
        if (!await seams.ownerMayRead(message.session, bot)) continue;
        wait(message.session, bot, message.participant ?? 'someone');
      }
    },
    close: () => {
      for (const one of waits.values()) clearTimeout(one.timer);
      waits.clear();
    },
  };
}
