/*
 * `ahpd config set` and `ahpd config unset`, run in this process.
 *
 * The configuration is a temporary directory, so no case sees the
 * configuration or the daemon record of whoever runs the suite.
 */

import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Program } from '@cofold/terminal';
import { programGlobals } from '../src/commands/options.js';
import { cliRegistry } from '../src/commands/registry.js';
import { clearFolder } from '../../../tools/holders.ts';

let home: string;
let config: string;
let had: string | undefined;
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'ahpd-config-set-'));
  had = process.env.XDG_CONFIG_HOME;
  process.env.XDG_CONFIG_HOME = home;
  mkdirSync(join(home, 'ahpd'), { recursive: true });
  config = join(home, 'ahpd', 'config.json');
});
afterEach(() => {
  if (had === undefined) delete process.env.XDG_CONFIG_HOME; else process.env.XDG_CONFIG_HOME = had;
  clearFolder(home);
});

const put = (held: unknown): void => { writeFileSync(config, `${JSON.stringify(held, null, 2)}\n`); };
const read = (): Record<string, unknown> => JSON.parse(readFileSync(config, 'utf8')) as Record<string, unknown>;

/** One line as `ahpd` reads it, as typed. */
const typed = async (words: string[]): Promise<{ code: number; said: string }> => {
  let said = '';
  const program = new Program({
    name: 'ahpd',
    version: '0.0.0',
    registry: cliRegistry(),
    globals: programGlobals,
    io: { out: (text) => { said += text; }, err: (text) => { said += text; } },
  });
  return { code: await program.run(words), said };
};

/** One line as `ahpd` reads it, against the case's own daemon file. */
const line = (words: string[]): Promise<{ code: number; said: string }> => typed([...words, '--config-file', config]);

describe('ahpd config set writes one setting', () => {
  it('reads the value as JSON, and keeps every other key', async () => {
    put({ port: 9187 });
    expect((await line(['config', 'set', 'modelApi', 'true'])).code).toBe(0);
    expect((await line(['config', 'set', 'httpApi', '{"port":9300}'])).code).toBe(0);
    expect(read()).toEqual({ port: 9187, modelApi: true, httpApi: { port: 9300 } });
  });

  it('writes a file that does not exist yet', async () => {
    const got = await line(['config', 'set', 'modelApi', 'true']);
    expect(got.code).toBe(0);
    expect(got.said).toContain('Set modelApi.');
    expect(read()).toEqual({ modelApi: true });
  });

  it('writes the new name and removes the old one', async () => {
    put({ http: true, port: 9187 });
    expect((await line(['config', 'set', 'httpApi', 'true'])).code).toBe(0);
    expect(read()).toEqual({ port: 9187, httpApi: true });
  });

  it('writes nothing for a value the start would refuse', async () => {
    put({ port: 9187 });
    await expect(line(['config', 'set', 'modelApi', '{"port":70000}'])).rejects.toThrow('modelApi.port must be an integer');
    expect(read()).toEqual({ port: 9187 });
  });

  it('refuses a key ahpd does not know, and plugins', async () => {
    put({ port: 9187 });
    await expect(line(['config', 'set', 'nothing', 'true'])).rejects.toThrow('nothing is not a setting ahpd knows.');
    await expect(line(['config', 'set', 'plugins', '[]'])).rejects.toThrow('ahpd plugin');
    expect(read()).toEqual({ port: 9187 });
  });
});

describe('ahpd config unset removes one setting', () => {
  it('removes the key and its old name', async () => {
    put({ http: true, port: 9187, modelApi: true });
    expect((await line(['config', 'unset', 'httpApi'])).code).toBe(0);
    expect((await line(['config', 'unset', 'modelApi'])).code).toBe(0);
    expect(read()).toEqual({ port: 9187 });
  });

  it('says so when the file does not set the key', async () => {
    put({ port: 9187 });
    const got = await line(['config', 'unset', 'modelApi']);
    expect(got.code).toBe(0);
    expect(got.said).toContain('sets no modelApi');
    expect(read()).toEqual({ port: 9187 });
  });
});

describe('ahpd config still prints the configuration', () => {
  it('answers config with no words after it', async () => {
    put({ port: 9187 });
    const got = await line(['config']);
    expect(got.code).toBe(0);
    expect(got.said).toContain('port: 9187');
  });
});

describe("ahpd config set writes the owner's folders into the root config", () => {
  const root = (): Record<string, unknown> => JSON.parse(readFileSync(join(home, 'ahpd', 'root-config.json'), 'utf8')).values;
  const folder = (name: string): string => {
    const at = join(home, name);
    mkdirSync(at, { recursive: true });
    return at;
  };

  it('writes the folder in the root config, and leaves the daemon file alone', async () => {
    put({ port: 9187 });
    const work = folder('work');
    const got = await typed(['config', 'set', 'trustedFolders', work]);
    expect(got.code).toBe(0);
    // hh #48756: a running daemon reads the list again at every start of a session, so nobody is told to restart.
    expect(got.said).toBe(`Set trustedFolders: ${work}.\n`);
    expect(root()).toEqual({ trustedFolders: [work] });
    expect(read()).toEqual({ port: 9187 });
  });

  it('refuses the home folder, and writes nothing', async () => {
    await expect(typed(['config', 'set', 'trustedFolders', homedir()])).rejects.toThrow('home folder');
    expect(() => root()).toThrow();
  });

  it('refuses --config-file, because the root config is not that file', async () => {
    const work = folder('work');
    await expect(line(['config', 'set', 'trustedFolders', work])).rejects.toThrow('write it without --config-file');
  });

  it('unsets the key', async () => {
    const work = folder('work');
    await typed(['config', 'set', 'trustedFolders', work]);
    expect((await typed(['config', 'unset', 'trustedFolders'])).code).toBe(0);
    expect(root()).toEqual({});
  });

  /*
   * `refusedPlaces` is the launcher's key, and the owner branch used to take it
   * for another name of `trustedFolders`: `set` wrote a trusted folder under it
   * and said it had set the key, and `unset` dropped every folder the person had
   * allowed. The terminal now refuses the key by name and writes nothing.
   */
  it('refuses refusedPlaces, which is the launcher\'s, and keeps the folders as they were', async () => {
    put({ port: 9187 });
    const work = folder('work');
    const other = folder('other');
    await typed(['config', 'set', 'trustedFolders', work]);
    await expect(typed(['config', 'set', 'refusedPlaces', other])).rejects.toThrow('refusedPlaces is whatever starts this host');
    expect(root()).toEqual({ trustedFolders: [work] });
    await expect(typed(['config', 'unset', 'refusedPlaces'])).rejects.toThrow('refusedPlaces is whatever starts this host');
    expect(root()).toEqual({ trustedFolders: [work] });
    expect(read()).toEqual({ port: 9187 });
  });

  /*
   * The places a launcher names are refused at the terminal as they are at the
   * start: a folder written into the secret places would be a setting the daemon
   * never honoured, so the write says why rather than reporting a success.
   */
  it('refuses a folder the launcher named as a place this machine keeps its secrets', async () => {
    const secrets = folder('secrets');
    const had = process.env.AHPD_REFUSED_PLACES;
    process.env.AHPD_REFUSED_PLACES = secrets;
    try {
      await expect(typed(['config', 'set', 'trustedFolders', secrets])).rejects.toThrow('keeps');
      expect(() => root()).toThrow();
    }
    finally {
      if (had === undefined) delete process.env.AHPD_REFUSED_PLACES; else process.env.AHPD_REFUSED_PLACES = had;
    }
  });
});
