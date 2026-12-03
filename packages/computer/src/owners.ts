import { join } from 'node:path';
import { readJsonObject, writeJsonAtomic } from '@ahpd/sdk';
import type { Owner } from '@ahpd/sdk';
import type { Probe } from './devcontainer.js';
import { ownerSaid } from './runtime.js';
import type { LogLevel } from '@ahpd/sdk';

/**
 * The halves of a machine that live beside the daemon's own configuration.
 *
 * A `docker run` machine carries its creator as a label, so the label is the
 * whole of that record. The Dev Container CLI labels a container only through
 * `--id-label`, which is also how it finds the container a folder already has:
 * an owner among them would give a folder a second container and leave the
 * folder's lookup matching two - decision
 * `a-dev-container-owner-is-kept-beside-the-config`.
 *
 * The probed environment is here for the same reason and one more: the CLI
 * keeps no probe its own `exec` could read back, so a container made before
 * this, or by a daemon that lost the file, is only reachable with its user's
 * shell run in there again.
 *
 * The vault-named needs a machine was made with are here as references, so a
 * daemon started afterwards reads the same secrets again for it: the values
 * are never kept, and the needs a session's harness declared are not
 * necessarily the ones the host's agents declare now.
 *
 * So this is where the other halves live, one file beside the daemon's own
 * configuration keyed by machine id. A machine this file has no entry for is
 * charged to the host and probed on its first reach, which is what a container
 * made outside ahpd has always been.
 */

/** The file, in the folder the daemon keeps its own configuration in. */
export const OWNERS_FILE = 'computers.json';

/** Who a machine belongs to, and what its work is charged under. */
export interface Owned {
  owner: Owner;
  team?: string;
  project?: string;
}

/** One need a machine was made with whose value the vault gave, as a reference. */
export interface MadeNeed {
  /** The need's name. */
  need: string;
  /** The variable it sets in the machine. */
  variable: string;
  /** The secret it names, never the value read. */
  secret: string;
  /**
   * The agents whose own need it is, which are the only ones whose commands
   * are given it. Absent on a record written before it was kept, whose value
   * every command is given.
   */
  providers?: string[];
}

/**
 * One box a person made into a computer: the ssh login it is reached with and
 * what the box is for.
 *
 * The login is a connector's id and nothing of the connector itself, so a key,
 * a destination or a host key changed on the connector is what every reach
 * after it uses.
 */
export interface SshBoxRecord {
  /** The id of the `ssh` connector the box is reached with. */
  connector: string;
  /** Where a command and a session start on the box, when not the login directory. */
  workdir?: string;
  /** The command that starts a nested host there, run as written. */
  host?: string[];
  /** The agents the box is prepared for. */
  agents?: string[];
}

/** What one machine's entry holds, any part of which may be absent. */
interface Entry {
  owner?: Owner;
  team?: string;
  project?: string;
  probe?: Probe;
  adopted?: true;
  /**
   * The Dev Container environment an adopted container was made for.
   *
   * An environment's container is adopted as a computer, and its id is what a
   * later removal uses to find the machine its own environment id names.
   */
  environment?: string;
  needs?: MadeNeed[];
  box?: SshBoxRecord;
}

/** A list of strings, or nothing when the value is not one. */
const texts = (value: unknown): string[] | undefined =>
  (Array.isArray(value) && value.every((one) => typeof one === 'string') ? value as string[] : undefined);

/** One box's record, or nothing when it names no connector. */
const boxOf = (said: unknown): SshBoxRecord | undefined => {
  if (typeof said !== 'object' || said === null || Array.isArray(said)) return undefined;
  const one = said as Record<string, unknown>;
  if (typeof one.connector !== 'string' || one.connector === '') return undefined;
  const host = texts(one.host);
  const agents = texts(one.agents);
  return {
    connector: one.connector,
    ...(typeof one.workdir === 'string' && one.workdir !== '' ? { workdir: one.workdir } : {}),
    ...(host === undefined ? {} : { host }),
    ...(agents === undefined ? {} : { agents }),
  };
};

/** One line, for a file that could not be read or written. */
const complain = (log: (line: string, level?: LogLevel) => void, what: string, why: unknown): void =>
  log(`${what} ${OWNERS_FILE}: ${why instanceof Error ? why.message : String(why)}`, 'error');

/** The file itself. */
const at = (configDir: string): string => join(configDir, OWNERS_FILE);

/**
 * What one entry holds, or nothing when it is neither half.
 *
 * The owner is held to the spelling a reference has everywhere else, so a file
 * a person has edited by hand is read as what it says rather than charged to
 * somebody the usage rules do not know.
 */
const entry = (said: unknown): Entry | undefined => {
  if (typeof said !== 'object' || said === null || Array.isArray(said)) return undefined;
  const one = said as Record<string, unknown>;
  const owner = ownerSaid(one.owner);
  const team = one.team;
  const project = one.project;
  const adopted = one.adopted === true;
  const environment = typeof one.environment === 'string' && one.environment !== '' ? one.environment : undefined;
  const probe = ((): Probe | undefined => {
    if (typeof one.probe !== 'object' || one.probe === null || Array.isArray(one.probe)) return undefined;
    const held = one.probe as Record<string, unknown>;
    if (typeof held.container !== 'string' || typeof held.env !== 'object' || held.env === null || Array.isArray(held.env)) {
      return undefined;
    }
    const env: Record<string, string> = {};
    for (const [key, value] of Object.entries(held.env as Record<string, unknown>)) {
      if (typeof value === 'string') env[key] = value;
    }
    return { container: held.container, env };
  })();
  const needs = Array.isArray(one.needs)
    ? one.needs.flatMap((held: unknown): MadeNeed[] => {
      if (typeof held !== 'object' || held === null) return [];
      const { need, variable, secret, providers } = held as Record<string, unknown>;
      const owners = Array.isArray(providers) && providers.every((one) => typeof one === 'string') ? providers as string[] : undefined;
      return typeof need === 'string' && typeof variable === 'string' && typeof secret === 'string'
        ? [{ need, variable, secret, ...(owners === undefined ? {} : { providers: owners }) }]
        : [];
    })
    : undefined;
  const box = boxOf(one.box);
  if (owner === undefined && probe === undefined && !adopted && environment === undefined && needs === undefined && box === undefined) return undefined;
  return {
    ...(owner === undefined ? {} : { owner }),
    ...(typeof team === 'string' && team !== '' ? { team } : {}),
    ...(typeof project === 'string' && project !== '' ? { project } : {}),
    ...(probe === undefined ? {} : { probe }),
    ...(adopted ? { adopted } : {}),
    ...(environment === undefined ? {} : { environment }),
    ...(needs === undefined ? {} : { needs }),
    ...(box === undefined ? {} : { box }),
  };
};

/**
 * Every machine this file says something about, or nothing when the file is
 * there and could not be read.
 *
 * The two are told apart because a write replaces the whole file: no file is a
 * file with no entries, which is every host that has not written one yet, while
 * one that could not be read or parsed may hold any record and is never written
 * over. A caller that only asks may take both for nothing; one that writes has
 * to know which it has.
 */
const read = (configDir: string, log: (line: string, level?: LogLevel) => void): Record<string, Entry> | undefined => {
  const outcome = readJsonObject(at(configDir));
  // No file is a file with no entries, which is every host that has not
  // written one yet.
  if (!outcome.ok && outcome.kind === 'missing') return {};
  if (!outcome.ok) {
    // Said rather than thrown: a file that is missing, unreadable or is not
    // JSON leaves no owner to name, and a meter that stopped over it would
    // lose the stretches of every machine it still has.
    complain(log, 'could not read', outcome.kind === 'not-object'
      ? new Error('the top of it is not an object of machines')
      : outcome.error);
    return undefined;
  }
  return Object.fromEntries(
    Object.entries(outcome.value)
      .flatMap(([id, one]) => {
        const held = entry(one);
        return held === undefined ? [] : [[id, held] as const];
      }),
  );
};

/**
 * The records a write may be made from, or nothing when the file could not be
 * read.
 *
 * Said once here, so every caller that writes refuses the same way and none of
 * them has to remember: a write is the whole file, and one made over a file
 * nobody could read would drop every machine it names.
 */
const writable = (configDir: string, log: (line: string, level?: LogLevel) => void): Record<string, Entry> | undefined => {
  const held = read(configDir, log);
  if (held !== undefined) return held;
  log(`not writing ${at(configDir)}: it is there and could not be read, so the records it holds would go with the write`, 'error');
  return undefined;
};

/**
 * Replace the file with these records.
 *
 * Written whole beside it and renamed over, so a reader - this daemon, or the
 * next one - never sees half a set of owners. A write refused is said and
 * dropped: the machine is already made, and failing the create over a record of
 * who made it would be worse than the record.
 */
const write = (configDir: string, held: Record<string, Entry>, log: (line: string, level?: LogLevel) => void): void => {
  const path = at(configDir);
  try {
    // 0600, as the daemon's own records are: who owns a machine is not
    // everybody's business on a host with more than one person on it, and a
    // probed environment is what a user's shell was holding.
    writeJsonAtomic(path, held, { mode: 0o600 });
  }
  catch (error) {
    complain(log, 'could not write', error);
  }
};

/** Who a machine is recorded as belonging to, or nothing when it is not in the file. */
export const ownedOf = (configDir: string, id: string, log: (line: string, level?: LogLevel) => void): Owned | undefined => {
  const held = read(configDir, log)?.[id];
  return held?.owner === undefined ? undefined : {
    owner: held.owner,
    ...(held.team === undefined ? {} : { team: held.team }),
    ...(held.project === undefined ? {} : { project: held.project }),
  };
};

/**
 * Record who a machine the Dev Container CLI made belongs to, unless it is
 * already recorded.
 *
 * The first creator pays: a folder keeps the one container it has, and whoever
 * brought it up first is the one whose time it is. A record already there is
 * left exactly as it is, which is what a machine a session made earlier is
 * charged to.
 */
export const claimOwned = (configDir: string, id: string, said: Owned, log: (line: string, level?: LogLevel) => void): void => {
  const held = writable(configDir, log);
  if (held === undefined) return;
  if (held[id]?.owner !== undefined) return;
  write(configDir, { ...held, [id]: { ...held[id], ...said } }, log);
};

/**
 * The containers a connect adopted, by the id each was found under.
 *
 * An adopted container carries no `ahpd.computer` label and never will: Docker
 * cannot add one to a container that already exists, and the CLI is not asked
 * again or it would make a second container beside it. The record here is what
 * makes it listed and inspected like any other machine, under the person whose
 * connect adopted it.
 */
export const adoptedOf = (configDir: string, log: (line: string, level?: LogLevel) => void): string[] =>
  Object.entries(read(configDir, log) ?? {})
    .flatMap(([id, held]) => held.adopted === true ? [id] : []);

/**
 * Record a container a connect adopted, and who adopted it when the connect
 * carried anybody.
 *
 * Written under the container id, which is the machine id it has for the rest
 * of its life, and the record a listing and an up-time stretch read it from.
 * Recorded with no owner as well, as a relay container whose connect carried
 * none is: it is still a computer, listed and found again by its folder, and
 * its time is the host's. An owner already recorded is kept, so the first
 * person to adopt it is the one it is charged to.
 *
 * An environment's container is recorded with the environment id that made
 * it, which is what a later removal finds the machine by. The id is written
 * even where the owner is already held, so a record made before this was kept
 * learns it.
 */
export const claimAdopted = (
  configDir: string,
  id: string,
  said: Partial<Owned> & { environment?: string },
  log: (line: string, level?: LogLevel) => void,
): void => {
  const held = writable(configDir, log);
  if (held === undefined) return;
  const was = held[id];
  const environment = said.environment ?? was?.environment;
  const kept = was?.adopted === true && (was.owner !== undefined || said.owner === undefined);
  if (kept && environment === was?.environment) return;
  const next = kept
    ? { ...was, adopted: true as const }
    : { ...was, ...(was?.owner === undefined ? said : {}), adopted: true as const };
  write(configDir, { ...held, [id]: { ...next, ...(environment === undefined ? {} : { environment }) } }, log);
};

/**
 * The machine an environment was recorded as, or nothing when this file has no
 * entry naming it.
 *
 * An environment's container carries no label of ours, so the record beside the
 * configuration is the only place the environment id and the machine id are
 * held together.
 */
export const machineOfEnvironment = (
  configDir: string,
  environmentId: string,
  log: (line: string, level?: LogLevel) => void,
): string | undefined =>
  Object.entries(read(configDir, log) ?? {})
    .find(([, held]) => held.environment === environmentId)?.[0];

/**
 * The environment an adopted machine was made for, or nothing when its record
 * names none.
 *
 * This is what tells a `computer://` delete that the machine is an
 * environment's, whose containers and volumes go together.
 */
export const environmentOf = (
  configDir: string,
  id: string,
  log: (line: string, level?: LogLevel) => void,
): string | undefined => read(configDir, log)?.[id]?.environment;

/**
 * What one userEnvProbe run found for a machine, or nothing when this file has
 * none for it.
 */
export const probeOf = (configDir: string, id: string, log: (line: string, level?: LogLevel) => void): Probe | undefined =>
  read(configDir, log)?.[id]?.probe;

/**
 * Keep what one userEnvProbe run found, against the container it was taken for.
 *
 * The container is recorded beside it so a container made again is probed
 * again: the probe is what the user's shell was holding when the container was
 * made, and a container the CLI has since replaced has a shell that has since
 * been started afresh.
 */
export const keepProbe = (
  configDir: string,
  id: string,
  probe: Probe,
  log: (line: string, level?: LogLevel) => void,
): void => {
  const held = writable(configDir, log);
  if (held === undefined) return;
  write(configDir, { ...held, [id]: { ...held[id], probe } }, log);
};

/**
 * The vault-named needs a machine was made with, or nothing when this file has
 * none for it: a machine made with none, or made before they were recorded.
 */
export const madeNeedsOf = (configDir: string, id: string, log: (line: string, level?: LogLevel) => void): MadeNeed[] | undefined =>
  read(configDir, log)?.[id]?.needs;

/**
 * Record the vault-named needs a machine was made with, by need, variable, the
 * secret each names and the agents it belongs to. The values read are never
 * written here.
 */
export const keepMadeNeeds = (
  configDir: string,
  id: string,
  needs: readonly MadeNeed[],
  log: (line: string, level?: LogLevel) => void,
): void => {
  const held = writable(configDir, log);
  if (held === undefined) return;
  write(configDir, { ...held, [id]: { ...held[id], needs: needs.map(({ need, variable, secret, providers }) => ({
    need,
    variable,
    secret,
    ...(providers === undefined ? {} : { providers }),
  })) } }, log);
};

/** Forget a machine, which is what its being removed means. */
export const forgetOwned = (configDir: string, id: string, log: (line: string, level?: LogLevel) => void): void => {
  const held = writable(configDir, log);
  if (held === undefined) return;
  if (held[id] === undefined) return;
  const rest = { ...held };
  delete rest[id];
  write(configDir, rest, log);
};

/** Every ssh box this file holds, by machine id. */
export const sshBoxesOf = (configDir: string, log: (line: string, level?: LogLevel) => void): Record<string, SshBoxRecord> =>
  Object.fromEntries(Object.entries(read(configDir, log) ?? {})
    .flatMap(([id, held]) => (held.box === undefined ? [] : [[id, held.box] as const])));

/**
 * Record one ssh box and who made it, in place of whatever the file held for
 * that id.
 *
 * Thrown rather than said when the file cannot be read or written: a box whose
 * record was not kept is not a computer, and the create that asked for it is
 * the one that has to say so.
 */
export const keepSshBox = (
  configDir: string,
  id: string,
  box: SshBoxRecord,
  owned: Partial<Owned>,
  log: (line: string, level?: LogLevel) => void,
): void => {
  const held = read(configDir, log);
  if (held === undefined) throw new Error(`${at(configDir)} could not be read, so ${id} is not recorded`);
  writeJsonAtomic(at(configDir), { ...held, [id]: { ...owned, box } }, { mode: 0o600 });
};
