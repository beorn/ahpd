import { reason } from '@ahpd/sdk';
import type { Participant } from '@ahpd/sdk';
import type { BotRecord } from './record.js';

/**
 * A bot's `readsGroups`, copied onto its entries in the host's group chats.
 *
 * Each group keeps a `reads` flag on each participant, and the host shuts a
 * group to a session that speaks for a participant whose flag is off. A bot
 * participant is `<plugin>:<slug>` of this plugin, and its flag is the bot's
 * own setting: copied when the bot joins a group, and again into every group
 * it is in when an edit changes the setting. A flag that already says what
 * the bot says is left alone, so the change the copy makes is heard once.
 */

/** What the copy reads and writes through: the plugin's group calls and its bots. */
export interface GroupReadsSeams {
  /** The plugin's name, the kind of its participants. */
  name: string;
  /** A bot by slug, or nothing. */
  bot(slug: string): BotRecord | undefined;
  participants(uri: string): Promise<Participant[] | undefined>;
  setParticipant(uri: string, participant: string, fields: Pick<Participant, 'reads'>): Promise<void>;
  groupsWith(participant: string): Promise<string[]>;
  /** Say what went wrong, for the operator to read. */
  problem(line: string): void;
}

export interface GroupReads {
  /** A group's participants changed, or a group was made: copy each bot's setting onto its entry. */
  participantsChanged(session: string, participants: readonly Participant[]): Promise<void>;
  /** A bot was made or edited: copy its setting into every group it is in, where it changed. */
  botChanged(bot: BotRecord, before: BotRecord | undefined): Promise<void>;
}

/** Whether a bot reads groups: yes unless it says no. */
const reads = (bot: Pick<BotRecord, 'readsGroups'>): boolean => bot.readsGroups !== false;

export function groupReads(seams: GroupReadsSeams): GroupReads {
  const prefix = `${seams.name}:`;
  /** Each bot entry of a group set to its bot's setting, where it says otherwise. */
  const copy = async (session: string, participants: readonly Participant[]): Promise<void> => {
    for (const one of participants) {
      if (!one.id.startsWith(prefix)) continue;
      const bot = seams.bot(one.id.slice(prefix.length));
      if (bot === undefined || (one.reads !== false) === reads(bot)) continue;
      try {
        await seams.setParticipant(session, one.id, { reads: reads(bot) });
      }
      catch (error) {
        seams.problem(`${bot.id}'s reading of ${session} was not set: ${reason(error)}`);
      }
    }
  };
  return {
    participantsChanged: copy,
    botChanged: async (bot, before) => {
      // A bot just made is in no group, and one whose setting stayed needs no copy.
      if (before === undefined || reads(before) === reads(bot)) return;
      let groups: string[];
      try { groups = await seams.groupsWith(`${prefix}${bot.id}`); }
      catch (error) {
        seams.problem(`the groups of ${bot.id} were not read: ${reason(error)}`);
        return;
      }
      for (const session of groups) {
        const participants = await seams.participants(session);
        if (participants !== undefined) await copy(session, participants);
      }
    },
  };
}
