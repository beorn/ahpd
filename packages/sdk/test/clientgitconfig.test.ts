import { execFile } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it } from 'vitest';
import { applyClientGitConfig } from '../src/host/clientgitconfig.js';
import type { IClientGitConfigTarget } from '../src/host/clientgitconfig.js';
import type { ClientGitConfig } from '../src/host/forwarding.js';
import { clearFolder } from '../../../tools/holders.ts';

/*
 * The client's Git configuration, copied where the host has none.
 *
 * A real Git runs in a home folder of the case's own, so what is checked is
 * the file Git ends up reading, not a fake of it.
 */

const homes: string[] = [];
const execFileAsync = promisify(execFile);

afterEach(() => {
  for (const home of homes.splice(0)) clearFolder(home);
});

/** A home folder the case may read back. */
const homeFolder = (): string => {
  const home = mkdtempSync(join(tmpdir(), 'ahpd-gitcfg-'));
  homes.push(home);
  return home;
};

/** Where the host's Git looks for its configuration, with a real Git behind it. */
const targetIn = (home: string, extraPath: readonly string[] = []): IClientGitConfigTarget => {
  const environment: NodeJS.ProcessEnv = { ...process.env };
  for (const key of Object.keys(environment)) {
    if (key === 'GIT_CONFIG_PARAMETERS' || key.startsWith('GIT_CONFIG_')) delete environment[key];
  }
  environment.HOME = home;
  environment.XDG_CONFIG_HOME = join(home, '.config');
  environment.PATH = [...extraPath, environment.PATH ?? ''].filter(Boolean).join(delimiter);
  return {
    home,
    xdgConfigHome: join(home, '.config'),
    environment,
    run: async (command, args) => {
      try {
        const { stdout } = await execFileAsync(command, [...args], { cwd: home, env: environment });
        return { stdout, code: 0 };
      } catch (error) {
        const failed = error as { stdout?: string; code?: unknown };
        if (failed.code === undefined) return undefined;
        return { stdout: failed.stdout ?? '', code: typeof failed.code === 'number' ? failed.code : 1 };
      }
    },
  };
};

/** What a client offers, base64-encoded as the protocol carries it. */
const clientConfig = (config: string, user: { name?: string; email?: string }): ClientGitConfig => ({
  user,
  gitGlobalConfig: { config: Buffer.from(config).toString('base64') },
});

/** A Git setting of a file, as Git reads it. */
const settingOf = async (target: IClientGitConfigTarget, file: string, key: string): Promise<string> =>
  (await target.run('git', ['config', '--file', file, '--get', key]))?.stdout.replace(/\r?\n$/, '') ?? '';

describe('the client\'s Git configuration', () => {
  it('is copied into an empty home, with the client\'s identity', async () => {
    const home = homeFolder();
    const target = targetIn(home);
    const result = await applyClientGitConfig(
      target,
      true,
      async () => clientConfig('[alias]\n\tco = checkout\n', { name: 'Client Name', email: 'client@example.com' }),
      () => {},
    );

    expect(result.config).toBe('copied');
    expect(result.identity).toBe('set');
    const written = readFileSync(join(home, '.gitconfig'), 'utf8');
    expect(written).toContain('Copied from the client');
    expect(written).toContain('co = checkout');
    expect(await settingOf(target, join(home, '.gitconfig'), 'user.name')).toBe('Client Name');
    expect(await settingOf(target, join(home, '.gitconfig'), 'user.email')).toBe('client@example.com');
  });

  it('is not copied into a home that has a configuration of its own', async () => {
    const home = homeFolder();
    const target = targetIn(home);
    writeFileSync(join(home, '.gitconfig'), '[user]\n\tname = Own Name\n\temail = own@example.com\n[alias]\n\tco = checkout\n');

    const result = await applyClientGitConfig(
      target,
      true,
      async () => clientConfig('[alias]\n\tteam = log\n', { name: 'Client Name', email: 'client@example.com' }),
      () => {},
    );

    expect(result.config).toBe('ownConfig');
    expect(result.identity).toBe('existing');
    const written = readFileSync(join(home, '.gitconfig'), 'utf8');
    expect(written).not.toContain('Copied from the client');
    expect(written).not.toContain('team = log');
    expect(written).toContain('Own Name');
    expect(existsSync(join(home, '.config', 'git', 'config'))).toBe(false);
  });

  it('gives only the identity while a session is sandboxed', async () => {
    const home = homeFolder();
    const target = targetIn(home);
    const result = await applyClientGitConfig(
      target,
      false,
      async () => ({ user: { name: 'Sandboxed', email: 'sandboxed@example.com' } }),
      () => {},
    );

    expect(result.config).toBe('notOffered');
    expect(result.identity).toBe('set');
    const written = readFileSync(join(home, '.gitconfig'), 'utf8');
    expect(written).not.toContain('Copied from the client');
    expect(written).toContain('Sandboxed');
    expect(existsSync(join(home, '.config', 'git'))).toBe(false);
  });

  it('gives only the identity when the sandbox turns on while the client answers', async () => {
    const home = homeFolder();
    const target = targetIn(home);
    // The host asks while the sandbox is off, then drops the configuration
    // from an answer that arrives after a session turned it on.
    const result = await applyClientGitConfig(
      target,
      true,
      async () => ({ user: { name: 'Turned On', email: 'turned@example.com' } }),
      () => {},
    );

    expect(result.config).toBe('none');
    expect(result.identity).toBe('set');
    const written = readFileSync(join(home, '.gitconfig'), 'utf8');
    expect(written).not.toContain('Copied from the client');
    expect(written).not.toContain('[alias]');
    expect(written).toContain('Turned On');
  });

  it('drops a helper the host cannot run and keeps one on the PATH', async () => {
    const home = homeFolder();
    const bin = join(home, 'bin');
    mkdirSync(bin);
    const helper = join(bin, 'git-credential-keep');
    writeFileSync(helper, '#!/bin/sh\nexit 0\n');
    chmodSync(helper, 0o755);
    const target = targetIn(home, [bin]);

    const result = await applyClientGitConfig(
      target,
      true,
      async () => clientConfig(
        '[credential]\n\thelper = missing\n[credential "https://example.com"]\n\thelper = keep\n',
        { name: 'Client Name', email: 'client@example.com' },
      ),
      () => {},
    );

    expect(result.config).toBe('copied');
    const file = join(home, '.gitconfig');
    expect(await settingOf(target, file, 'credential.helper')).toBe('');
    expect(await settingOf(target, file, 'credential.https://example.com.helper')).toBe('keep');
  });
});
