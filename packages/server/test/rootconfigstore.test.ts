/*
 * The root config a daemon keeps across a restart.
 *
 * What a restart has to survive is the whole point of the store, so these
 * build a store, write to it, and build another over the same file, and two of
 * them hand the file something it cannot take. What a start takes back from
 * the file is the host's to decide, in `root-config.test.ts`.
 */

import { mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { fileRootConfigStore, trustedFoldersIn, writeTrustedFolders } from '../src/rootconfigstore.js';
import { clearFolder } from '../../../tools/holders.ts';

let dir: string;
let file: string;
/** Everything the store said was wrong with the file. */
let problems: string[];

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ahpd-root-config-'));
  file = join(dir, 'root-config.json');
  problems = [];
});
afterEach(() => { clearFolder(dir); });

/** A store over the test's file, which is what a daemon builds at its start. */
const open = () => fileRootConfigStore({ file, onProblem: (message) => problems.push(message) });

it('reads the root config an earlier store wrote, written whole under its version', () => {
  const values = { defaultShell: '/bin/zsh', permissions: { allow: ['WebFetch(example.com)'], deny: [] }, nonsense: 1 };
  open().write(values);
  expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ version: 1, values });

  expect(open().read()).toEqual(values);
  expect(problems).toEqual([]);
});

it('starts empty and says so when the file is not readable as JSON', () => {
  writeFileSync(file, '{ this is not json');
  const store = open();
  expect(store.read()).toEqual({});
  expect(problems).toHaveLength(1);
  expect(problems[0]).toContain(file);

  // A push leaves that file alone and keeps what it pushed in memory (#49373).
  store.write({ defaultShell: '/bin/zsh' });
  expect(readFileSync(file, 'utf8')).toBe('{ this is not json');
  expect(store.read()).toEqual({ defaultShell: '/bin/zsh' });
  expect(problems).toHaveLength(2);
  expect(problems[1]).toContain('not saved until the file can be read again');
});

it('answers the owner\'s folders as the file holds them now, and none while it cannot be read (hh #48756)', () => {
  const store = open();
  expect(store.trustedFolders?.()).toBeUndefined();
  expect(problems).toEqual([]);
  const holds = (version: number, trustedFolders: unknown) => { writeFileSync(file, JSON.stringify({ version, values: { trustedFolders } })); };
  holds(1, ['/srv/one', 7]);
  expect(store.trustedFolders?.()).toEqual(['/srv/one']);
  holds(1, []);
  expect(store.trustedFolders?.()).toEqual([]);
  expect(problems).toEqual([]);

  // Half written, then of a version this ahpd does not know: nothing is allowed, and it is said once.
  writeFileSync(file, '{"version":1,"values":{"trustedFolders":["/srv/one"');
  expect(store.trustedFolders?.()).toEqual([]);
  holds(7, ['/srv/one']);
  expect(store.trustedFolders?.()).toEqual([]);
  expect(problems).toEqual([expect.stringContaining(`No folder is allowed until ${file} can be read`)]);

  holds(1, ['/srv/two']);
  expect(store.trustedFolders?.()).toEqual(['/srv/two']);
});

it('leaves a file of a version it does not know until the next write, with a word about it', () => {
  writeFileSync(file, JSON.stringify({ version: 7, values: { defaultShell: '/bin/zsh' } }));
  expect(open().read()).toEqual({});
  expect(problems).toHaveLength(1);
  expect(problems[0]).toContain('left alone');
  expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ version: 7, values: { defaultShell: '/bin/zsh' } });
});

/*
 * A folder written by hand as something other than its real path is not
 * trusted, because settling it at each start would follow a link the person
 * never wrote - and the start says so rather than dropping it in silence.
 */
it('says so when a hand-written trusted folder is not a real path here, and keeps the line', () => {
  const real = join(dir, 'work');
  const link = join(dir, 'through-a-link');
  mkdirSync(real);
  symlinkSync(real, link);
  writeFileSync(file, JSON.stringify({ version: 1, values: { trustedFolders: [`${real}/`, link] } }));

  expect(open().read()).toEqual({ trustedFolders: [`${real}/`, link] });
  expect(problems).toHaveLength(2);
  expect(problems[0]).toContain(`${real}/`);
  expect(problems[0]).toContain('not the real path');
  expect(problems[1]).toContain(link);
  // The file keeps what the person wrote: the start says what it cannot honour, it does not edit their file.
  expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ version: 1, values: { trustedFolders: [`${real}/`, link] } });
});

it('says nothing about a file that is not there, which is a first start', () => {
  expect(open().read()).toEqual({});
  expect(problems).toEqual([]);
});

it('answers a held key without writing it to the file', () => {
  const store = fileRootConfigStore({ file, held: { clientForwarding: true } });
  expect(store.read()).toEqual({ clientForwarding: true });
  expect(() => readFileSync(file, 'utf8')).toThrow();

  // A push that leaves it as held does not write it either.
  store.write({ clientForwarding: true, defaultShell: '/bin/zsh' });
  expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ version: 1, values: { defaultShell: '/bin/zsh' } });
  expect(store.read()).toEqual({ clientForwarding: true, defaultShell: '/bin/zsh' });
});

it('answers off when no start holds the key', () => {
  open().write({ defaultShell: '/bin/zsh' });
  expect(open().read()).not.toHaveProperty('clientForwarding');
});

it('writes a push that changes a held key, and holds it no more', () => {
  const store = fileRootConfigStore({ file, held: { clientForwarding: true } });
  store.write({ clientForwarding: false });
  expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ version: 1, values: { clientForwarding: false } });
  // A later push that says true is a client's choice now, and is written.
  store.write({ clientForwarding: true });
  expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ version: 1, values: { clientForwarding: true } });
});

it('keeps a held key the file already held when a push leaves it as it was', () => {
  writeFileSync(file, JSON.stringify({ version: 1, values: { clientForwarding: true, defaultShell: 'bash' } }));
  const store = fileRootConfigStore({ file, held: { clientForwarding: true } });
  store.write({ clientForwarding: true, defaultShell: 'zsh' });
  expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ version: 1, values: { clientForwarding: true, defaultShell: 'zsh' } });
});

/*
 * The owner's folders are written by their terminal, into this file, while a
 * daemon runs. The daemon holds what it read at its start, so a client push
 * after that change must not write its older copy of the key back over it.
 */
it('keeps the owner\'s folders the file holds, over what a running daemon held', () => {
  const store = open();
  store.write({ trustedFolders: [], defaultShell: '/bin/sh' });
  // `ahpd config set trustedFolders /srv/work`, which writes the file and not
  // this process.
  writeFileSync(file, JSON.stringify({ version: 1, values: { trustedFolders: ['/srv/work'], defaultShell: '/bin/sh' } }));
  store.write({ trustedFolders: [], defaultShell: '/bin/sh' });
  expect(JSON.parse(readFileSync(file, 'utf8')).values).toEqual({ trustedFolders: ['/srv/work'], defaultShell: '/bin/sh' });
});

/** And taking it back is the file losing the key, so the write drops it too. */
it('drops the owner\'s folders when the file no longer holds the key', () => {
  const store = open();
  store.write({ trustedFolders: ['/srv/work'] });
  writeFileSync(file, JSON.stringify({ version: 1, values: {} }));
  store.write({ trustedFolders: ['/srv/work'] });
  expect(JSON.parse(readFileSync(file, 'utf8')).values).toEqual({});
});

/*
 * #49373: one read of the root config file fails while a client pushes. The
 * file is not written over - it may be the owner's own edit - the push is held
 * in memory, and the log says once that it is not saved until the file reads
 * again.
 */
it('writes nothing over a file one read of which fails, holds the push, and says so once (#49373)', () => {
  writeFileSync(file, JSON.stringify({
    version: 1,
    values: { trustedFolders: ['/srv/work'], refusedPlaces: ['/etc'], defaultShell: '/bin/sh' },
  }));
  const store = open();
  expect(problems).toEqual([]);
  const editing = '{"version":1,"values":{"trustedFolders":["/srv/work"';
  writeFileSync(file, editing);
  store.write({ defaultShell: '/bin/zsh' });
  expect(readFileSync(file, 'utf8'), 'the file is left byte for byte').toBe(editing);
  expect(store.read(), 'the push is kept in memory').toEqual({ defaultShell: '/bin/zsh' });
  expect(problems).toEqual([expect.stringContaining(`Could not read ${file}`)]);
  store.write({ defaultShell: '/bin/bash' });
  expect(readFileSync(file, 'utf8')).toBe(editing);
  expect(store.read()).toEqual({ defaultShell: '/bin/bash' });
  expect(problems, 'said once while the file stays unreadable').toHaveLength(1);
});

it('keeps a folder the owner took away while the file could not be read (#49373)', () => {
  writeFileSync(file, JSON.stringify({ version: 1, values: { trustedFolders: ['/srv/work'] } }));
  const store = open();
  // The owner takes the folder away at their terminal: the file says so, this program has not looked yet.
  const away = JSON.stringify({ version: 1, values: { trustedFolders: [] } });
  writeFileSync(file, away);
  // One read fails before a client push can see that.
  writeFileSync(file, '{"version":1,"values":{"trustedFolders":[]');
  store.write({ defaultShell: '/bin/zsh' });
  expect(readFileSync(file, 'utf8'), 'nothing was written over the owner\'s file').toBe('{"version":1,"values":{"trustedFolders":[]');
  // The file reads again as the owner left it, and the next push saves without the folder.
  writeFileSync(file, away);
  store.write({ defaultShell: '/bin/zsh' });
  expect(JSON.parse(readFileSync(file, 'utf8')).values).toEqual({ trustedFolders: [], defaultShell: '/bin/zsh' });
});

it('saves what was pushed at the next push once the file reads again (#49373)', () => {
  writeFileSync(file, JSON.stringify({ version: 1, values: { trustedFolders: ['/srv/work'] } }));
  const store = open();
  writeFileSync(file, 'not json');
  store.write({ defaultShell: '/bin/zsh' });
  expect(store.read()).toEqual({ defaultShell: '/bin/zsh' });
  expect(readFileSync(file, 'utf8')).toBe('not json');
  // The file is readable again: the next push saves the owner's keys and the push.
  writeFileSync(file, JSON.stringify({ version: 1, values: { trustedFolders: ['/srv/work'] } }));
  store.write({ defaultShell: '/bin/zsh' });
  expect(JSON.parse(readFileSync(file, 'utf8')).values).toEqual({ trustedFolders: ['/srv/work'], defaultShell: '/bin/zsh' });
});

describe('the folders a person allows, written at their terminal', () => {
  /** A folder of the case's own, so nothing here touches the suite's home. */
  const folder = (name: string): string => {
    const at = join(dir, name);
    mkdirSync(at, { recursive: true });
    return at;
  };
  const written = (): Record<string, unknown> => (JSON.parse(readFileSync(file, 'utf8')) as { values: Record<string, unknown> }).values;

  it('adds one folder to the list as its real path, beside what the file already holds', () => {
    const target = folder('work');
    const link = join(dir, 'work-by-link');
    symlinkSync(target, link);
    writeFileSync(file, JSON.stringify({ version: 1, values: { clientForwarding: true } }));

    // A folder given by a link is kept as the folder it is, which is what a
    // session's folder is compared to.
    expect(writeTrustedFolders({ file, value: link, places: [] })).toEqual([target]);
    expect(written()).toEqual({ clientForwarding: true, trustedFolders: [target] });

    // One more keeps the first: a second host on this computer has its own folder.
    const other = folder('other');
    expect(writeTrustedFolders({ file, value: other, places: [] })).toEqual([target, other]);
    expect(trustedFoldersIn(file)).toEqual([target, other]);
  });

  it('takes an array as the whole list, and unset takes the key away', () => {
    const one = folder('one');
    const two = folder('two');
    writeTrustedFolders({ file, value: [one, two], places: [] });
    expect(trustedFoldersIn(file)).toEqual([one, two]);
    // The array replaced the list rather than adding to it.
    expect(writeTrustedFolders({ file, value: [two], places: [] })).toEqual([two]);
    expect(writeTrustedFolders({ file, unset: true, places: [] })).toEqual([]);
    expect(written()).toEqual({});
  });

  it('refuses the root, the home folder, and a folder that is, lies in, or holds a named place', () => {
    const secrets = folder('secrets');
    const inside = folder('secrets/inside');
    writeFileSync(file, JSON.stringify({ version: 1, values: {} }));
    const before = readFileSync(file, 'utf8');
    const places = [{ path: secrets, what: "this computer's secrets" }];

    expect(() => writeTrustedFolders({ file, value: '/', places })).toThrow('every folder on this computer');
    expect(() => writeTrustedFolders({ file, value: homedir(), places })).toThrow('home folder');
    expect(() => writeTrustedFolders({ file, value: secrets, places })).toThrow('no agent may work in');
    expect(() => writeTrustedFolders({ file, value: inside, places })).toThrow('lies inside');
    // The folder that holds the place would let an agent reach it.
    expect(() => writeTrustedFolders({ file, value: dir, places })).toThrow('it holds this computer\'s secrets');
    expect(readFileSync(file, 'utf8')).toBe(before);
  });

  it('refuses a folder that is not there, a file, and a name that is not a full path', () => {
    writeFileSync(file, JSON.stringify({ version: 1, values: {} }));
    const before = readFileSync(file, 'utf8');
    expect(() => writeTrustedFolders({ file, value: join(dir, 'absent'), places: [] })).toThrow('There is no');
    const asFile = join(dir, 'a-file');
    writeFileSync(asFile, '');
    expect(() => writeTrustedFolders({ file, value: asFile, places: [] })).toThrow('is a file, not a folder');
    expect(() => writeTrustedFolders({ file, value: 'work', places: [] })).toThrow('is not a full path');
    expect(() => writeTrustedFolders({ file, value: ['/'] , places: [] })).toThrow('every folder on this computer');
    expect(readFileSync(file, 'utf8')).toBe(before);
  });

  it('writes nothing over a root config this version cannot read', () => {
    writeFileSync(file, JSON.stringify({ version: 7, values: { trustedFolders: ['/srv/work'] } }));
    expect(() => writeTrustedFolders({ file, value: folder('work'), places: [] })).toThrow('nothing was written over it');
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ version: 7, values: { trustedFolders: ['/srv/work'] } });
    expect(trustedFoldersIn(file)).toEqual([]);
  });
});
