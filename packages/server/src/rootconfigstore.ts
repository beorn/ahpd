/**
 * The root config a client pushed, in one state file between starts.
 *
 * The daemon's `RootConfigStore`: read once, when the store is built, and
 * written whole at each change, beside the file and renamed over it, as VS
 * Code's host writes its own root config file.
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/agentConfigurationService.ts#L1297-L1312
 *
 * What a start takes back from it is the host's to decide, against the root
 * config's schema; the file holds what the host gave it.
 */

import { existsSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { isDeepStrictEqual } from 'node:util';
import { bag, readJson, reason, settled, writeJsonAtomic } from '@ahpd/sdk';
import type { RootConfigStore } from '@ahpd/sdk';

/** What this store is built over. */
export interface FileRootConfigStoreOptions {
  /** The file the root config is written to and read from. */
  file: string;
  /**
   * Values this start holds on, over the file's: `read()` answers them, and
   * `write()` leaves one out of the file while its value has not changed. A
   * push that changes one is written like any other, and the key is held no
   * more. Nothing held is written to the file by itself.
   */
  held?: Record<string, unknown>;
  /** Somewhere to say that the file could not be read or written. */
  onProblem?(message: string): void;
}

/** What the state file holds, versioned so a later shape is known by its number. */
interface StateFile {
  version: 1;
  values: Record<string, unknown>;
}

/*
 * The root config keys no client writes, and the store leaves to the file.
 *
 * `trustedFolders` is @cto's #41592 setting: the folders the person who runs
 * this computer allows an agent to work in, written by their own terminal.
 * `refusedPlaces` is the launcher's and comes from its environment at each
 * start, so what the file holds is never what the host acts on; it is kept
 * here all the same, because a write of ours has no business deleting a line a
 * person put in their own file.
 *
 * The store keeps the file's copy of such a key at every write, because what
 * this process holds may be older than a change the CLI made since.
 */
export const OWNER_KEYS: readonly string[] = ['trustedFolders', 'refusedPlaces'];

/** Whether a key is the owner's own, written at their terminal and by no client. */
export const isOwnerKey = (key: string): boolean => OWNER_KEYS.includes(key);

export function fileRootConfigStore(options: FileRootConfigStoreOptions): RootConfigStore {
  const told = (message: string): void => { options.onProblem?.(message); };

  /*
   * Read once, at the start; `trustedFolders` below is the one key read again.
   *
   * A file that is not there is a daemon's first start, and says nothing. One
   * that could not be read, or that this version does not understand, is said
   * and left until the next change writes it, and the host starts as if
   * nothing was kept, as VS Code's host warns and starts from its defaults.
   * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/agentConfigurationService.ts#L1392-L1398
   */
  let kept: Record<string, unknown> = {};
  const read = readJson(options.file);
  if (!read.ok && read.kind !== 'missing') {
    told(`Could not read ${options.file}: ${reason(read.error)}`);
  }
  else if (read.ok) {
    const held = bag(read.value) as Partial<StateFile>;
    if (held.version === 1) kept = bag(held.values);
    else told(`${options.file} is not a root config this version can read, and was left alone`);
  }

  /*
   * A folder a hand-edited file names as something other than its own real path
   * is not honoured, because settling it again at each start would follow a link
   * the person never wrote - so it is said here rather than dropped in silence.
   * `ahpd config set trustedFolders` stores the real path, so only a file edited
   * by hand meets this.
   */
  const named = kept.trustedFolders;
  if (Array.isArray(named)) {
    for (const one of named) {
      if (typeof one === 'string' && settled(one) !== one)
        told(`trustedFolders names ${one}, which is not the real path of a folder here: it is not trusted. \`ahpd config set trustedFolders <folder>\` writes the real path.`);
    }
  }

  // What is held is read over the file's, until a push changes it.
  const held: Record<string, unknown> = { ...options.held };
  let shown: Record<string, unknown> = { ...kept, ...held };
  // Said once until the file can be read again, and not at every start.
  let unreadable = false;
  // Said once until a push has written the file, and not at every push (#49373).
  let unsaved = false;

  return {
    read: () => shown,
    trustedFolders: () => {
      const disk = readJson(options.file);
      if (!disk.ok && disk.kind === 'missing') return undefined;
      const state = (disk.ok ? bag(disk.value) : {}) as Partial<StateFile>;
      if (state.version === 1) {
        unreadable = false;
        const list = bag(state.values).trustedFolders;
        return Array.isArray(list) ? list.filter((one): one is string => typeof one === 'string') : undefined;
      }
      if (!unreadable) told(`No folder is allowed until ${options.file} can be read: ${disk.ok ? 'its version is not one this ahpd knows' : reason(disk.error)}`);
      unreadable = true;
      return [];
    },
    write: (values) => {
      shown = values;
      /*
       * The host owner's keys are the file's, not this process's: read again
       * here, so a change their terminal made while this daemon ran (the CLI
       * writes the file) is not written back over at the next client push.
       *
       * A read that fails is not "the owner has no keys", and the file is not
       * one to write over either: the pushed values are held in memory and the
       * file is left as it is, until it can be read again (#49373). Said once,
       * not at every push.
       */
      const disk = readJson(options.file);
      if (!disk.ok && disk.kind !== 'missing') {
        if (!unsaved) told(`Could not read ${options.file}: ${reason(disk.error)}; what a client pushes is not saved until the file can be read again`);
        unsaved = true;
        return;
      }
      unsaved = false;
      const owners = disk.ok ? bag((bag(disk.value) as Partial<StateFile>).values) : {};
      const written: Record<string, unknown> = { ...values };
      for (const key of OWNER_KEYS) {
        if (Object.hasOwn(owners, key)) written[key] = owners[key];
        else delete written[key];
      }
      for (const key of Object.keys(held)) {
        // A value the file already held stays in it: the flag holds a key on
        // for this run, and does not take away what a push saved before.
        if (!isDeepStrictEqual(values[key], held[key])) delete held[key];
        else if (!Object.hasOwn(kept, key)) delete written[key];
      }
      kept = written;
      const file: StateFile = { version: 1, values: written };
      try {
        writeJsonAtomic(options.file, file);
      }
      catch (error) {
        told(`Could not write ${options.file}: ${reason(error)}`);
      }
    },
  };
}

/** A place no agent may be trusted to work in, and what it is, for the sentence that refuses it. */
export interface RefusedPlace {
  /** The folder or file, as this computer names it; links are settled before it is compared. */
  path: string;
  /** What it is, in the words of the refusal: "this computer's ahpd settings". */
  what: string;
}

/** A place's path as the host compares it; as written when it names no folder here. */
const settledPlace = (path: string): string => settled(path) ?? path;

/**
 * The sentence saying why this folder may not be trusted, or `undefined` when it may.
 *
 * @cto's four conditions for #41592, in the one place a folder is written: a
 * folder is `/`, is the person's home, or is, lies inside, or holds a place no
 * agent may work in. What the caller is given back is the folder's real path,
 * which is what the host compares a session's folder to, so a link cannot point
 * a trusted name at another folder.
 */
export const folderRefusal = (folder: string, places: readonly RefusedPlace[]): string | undefined => {
  const real = settled(folder);
  if (real === undefined) return `${folder} is not a full path: give the folder from /, as /srv/work.`;
  if (!existsSync(folder)) return `There is no ${folder} to allow: make the folder first, then allow it here.`;
  if (!statSync(folder).isDirectory()) return `${folder} is a file, not a folder an agent could work in.`;
  if (real === '/') return 'Refusing /: that is every folder on this computer, and an agent is allowed one.';
  if (real === settled(homedir())) {
    return `Refusing ${folder}: it is this person's home folder, which holds far more than the one folder an agent works in.`;
  }
  for (const place of places) {
    const at = settledPlace(place.path);
    if (real === at) return `Refusing ${folder}: it is ${place.what}, which no agent may work in.`;
    if (real.startsWith(`${at}/`)) return `Refusing ${folder}: it lies inside ${place.what}, which no agent may work in.`;
    if (at.startsWith(`${real}/`)) return `Refusing ${folder}: it holds ${place.what}, which an agent allowed this folder could reach.`;
  }
  return undefined;
};

/** What the file holds, or the sentence saying why it may not be written over. */
const readForWrite = (file: string): { values: Record<string, unknown> } | { refusal: string } => {
  const read = readJson(file);
  if (!read.ok) {
    if (read.kind === 'missing') return { values: {} };
    return { refusal: `${file} could not be read (${reason(read.error)}), so nothing was written over it: repair or remove it first.` };
  }
  const held = bag(read.value) as Partial<StateFile>;
  if (held.version !== 1) return { refusal: `${file} is not a root config this version can read, so nothing was written over it.` };
  return { values: bag(held.values) };
};

/** The folders this host's owner trusts, as the file holds them; `[]` when it says nothing, or says it unreadably. */
export const trustedFoldersIn = (file: string): string[] => {
  const read = readForWrite(file);
  if ('refusal' in read) return [];
  const held = read.values['trustedFolders'];
  return Array.isArray(held) ? held.filter((one): one is string => typeof one === 'string') : [];
};

/**
 * `trustedFolders` written into the root config by the person at their terminal.
 *
 * One folder as the value adds it to the list, and a JSON array is the list
 * whole, so the connect flow's one folder and a person's own list both reach
 * this writer and the daemon's file is never written by a second one. Every
 * folder is checked and stored as its real path (#41592's first two
 * conditions), and a folder the check refuses writes nothing at all. The key
 * goes on `unset`.
 *
 * What is answered is the list the file holds now. A daemon running on the old
 * value still holds it until a restart, which the command says.
 */
export const writeTrustedFolders = (options: {
  file: string;
  value?: unknown;
  unset?: boolean;
  places: readonly RefusedPlace[];
}): string[] => {
  const read = readForWrite(options.file);
  if ('refusal' in read) throw new Error(read.refusal);
  const held = read.values;
  if (options.unset === true) {
    delete held['trustedFolders'];
    writeJsonAtomic(options.file, { version: 1, values: held } satisfies StateFile);
    return [];
  }
  // A single folder is added to the list; the array is the whole list.
  const whole = Array.isArray(options.value);
  const typed = whole ? options.value as unknown[] : [options.value];
  const list: string[] = whole ? [] : trustedFoldersIn(options.file);
  for (const one of typed) {
    if (typeof one !== 'string' || one.length === 0) throw new Error(`${JSON.stringify(one) ?? 'nothing'} is not a folder: give a full path, as /srv/work.`);
    const refusal = folderRefusal(one, options.places);
    if (refusal !== undefined) throw new Error(refusal);
    const real = settled(one);
    if (real === undefined) throw new Error(`${one} is not a full path: give the folder from /, as /srv/work.`);
    if (!list.includes(real)) list.push(real);
  }
  held['trustedFolders'] = list;
  writeJsonAtomic(options.file, { version: 1, values: held } satisfies StateFile);
  return list;
};
