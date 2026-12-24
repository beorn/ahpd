import type { BotRecord } from './record.js';

/*
 * The managers of bots: what each bot reaches in the host's session tools,
 * and the wake a manager gets when a worker finishes a turn it sent.
 *
 * A bot names its manager with `manager`. A manager reaches every bot below
 * it, at any depth, and a bot reaches none of the bots above it. What a bot
 * reaches is its own `reaches` and that subtree, set on the host with
 * `seatReaches` for the participant `<plugin>:<slug>`. The host keeps it in
 * memory, so `sync` sets every bot again at load, and after each change sets
 * only the bots whose reach moved.
 */

/** What the managers read and write through. */
export interface ManagerSeams {
  /** The plugin's name, the kind of its participants. */
  name: string;
  /** Every bot this host has. */
  bots(): readonly BotRecord[];
  /** One bot, by slug. */
  bot(slug: string): BotRecord | undefined;
  /** Set what a participant of the plugin's kind reaches. */
  seatReaches(participant: string, reach: readonly string[]): Promise<void>;
  /** Wake a bot's private session with this text. */
  wake(bot: BotRecord, text: string): Promise<boolean>;
  /** `wake-worker.md`, filled with these words. */
  text(words: Readonly<Record<string, string>>): string;
  /** The time a wake names. */
  now(): string;
  problem(line: string): void;
}

/** A turn of a worker's private session that ended. */
export interface WorkerTurn {
  /** The worker whose private session the turn ran in. */
  worker: string;
  /** The private session. */
  session: string;
  /** The bot whose session sent the turn's message, where one did. */
  sender: string | undefined;
  /** How the turn ended: `success`, `error`, `cancelled`, `rejected` or `localCommand`. */
  status: string;
}

export interface Managers {
  /** Set on the host each bot whose reach is not what the host was last told. */
  sync(): Promise<void>;
  /** A worker's turn ended: wake its manager where the manager sent it and the worker says so. */
  turnEnded(turn: WorkerTurn): Promise<void>;
}

/** The bots below `slug`, at any depth, each once. A loop a hand edit made ends where it closes. */
export const subtreeOf = (bots: readonly BotRecord[], slug: string): string[] => {
  const below: string[] = [];
  const seen = new Set<string>([slug]);
  const queue = [slug];
  while (queue.length > 0) {
    const above = queue.shift()!;
    for (const one of bots) {
      if (one.manager !== above || seen.has(one.id)) continue;
      seen.add(one.id);
      below.push(one.id);
      queue.push(one.id);
    }
  }
  return below;
};

export function managers(seams: ManagerSeams): Managers {
  /** What the host was last told of each participant, as a key to compare. */
  const told = new Map<string, string>();
  const participantOf = (slug: string): string => `${seams.name}:${slug}`;

  /** A bot's reach on the host: its own `reaches`, then every bot below it. */
  const reachOf = (bots: readonly BotRecord[], bot: BotRecord): string[] => [...new Set([
    ...(bot.reaches ?? []).map((one) => (one === 'owner' ? one : participantOf(one.slice('bot:'.length)))),
    ...subtreeOf(bots, bot.id).map(participantOf),
  ])];

  const set = async (participant: string, reach: string[]): Promise<void> => {
    const key = JSON.stringify(reach);
    if ((told.get(participant) ?? '[]') === key) return;
    try {
      await seams.seatReaches(participant, reach);
      if (reach.length === 0) told.delete(participant);
      else told.set(participant, key);
    }
    catch (error) {
      seams.problem(`what ${participant} reaches was not set: ${error instanceof Error ? error.message : String(error)}`);
    }
  };

  return {
    sync: async () => {
      const bots = seams.bots();
      const now = new Set(bots.map((bot) => participantOf(bot.id)));
      // A bot that is gone reaches nothing.
      for (const participant of [...told.keys()]) if (!now.has(participant)) await set(participant, []);
      for (const bot of bots) await set(participantOf(bot.id), reachOf(bots, bot));
    },
    turnEnded: async (turn) => {
      const worker = seams.bot(turn.worker);
      if (worker?.manager === undefined || worker.wakesManager === false) return;
      if (turn.sender !== worker.manager) return;
      const manager = seams.bot(worker.manager);
      if (manager === undefined) return;
      const text = seams.text({ worker: worker.id, session: turn.session, status: turn.status, time: seams.now() });
      if (!await seams.wake(manager, text)) seams.problem(`${manager.id} was not woken for ${worker.id}'s turn in ${turn.session}`);
    },
  };
}
