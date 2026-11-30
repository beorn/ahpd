/*
 * A users file the config declares, and the start that refuses when it is not
 * one.
 *
 * The directory reads a missing or unreadable file as "nobody is named", which
 * is exactly what a directory holding no records says, so a typo in the path
 * would leave every reach to the root connection with nothing in the log to
 * explain it. The start names the file instead (@gate/host-users-missing), and
 * an empty directory - `{"users": []}` - is still a host that starts and names
 * nobody on purpose.
 */

import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { clearFolder } from '../../../tools/holders.ts';

const REPO = join(import.meta.dirname, '../../..');
const MAIN = 'packages/server/src/main.ts';
const BACKEND = './packages/server/test/fixtures/plugin-echo';

let home: string;
let config: string;
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'ahpd-users-missing-'));
  config = join(home, 'config.json');
});
afterEach(() => { clearFolder(home); });

/** The daemon as a process, over stdio, with a config naming `users`. */
const run = (users: string): Promise<{ code: number | null; stderr: string }> => {
  writeFileSync(config, JSON.stringify({ users }));
  const child = spawn(
    process.execPath,
    [MAIN, '--stdio', '--config-file', config, '--plugin', BACKEND, '--no-update-check'],
    {
      cwd: REPO,
      env: { ...process.env, XDG_CONFIG_HOME: home, CI: '1', NODE_OPTIONS: '--conditions development --import ./scripts/dev.mjs' },
      stdio: ['pipe', 'pipe', 'pipe'],
    },
  );
  child.stdin.end();
  let stderr = '';
  child.stderr.on('data', (chunk: Buffer) => { stderr += String(chunk); });
  child.stdout.resume();
  return new Promise((done) => { child.on('close', (code) => { done({ code, stderr }); }); });
};

describe('a users file the config declares', () => {
  it('is refused by name when it is not there, rather than read as nobody', async () => {
    const said = await run('users.json');
    const path = join(home, 'users.json');
    expect(said.code).toBe(2);
    expect(said.stderr).toContain(`@gate/host-users-missing: --users names ${path}, which this host cannot read (ENOENT)`);
    expect(said.stderr).toContain('{"users": []} is a directory that names nobody');
  });

  it('is refused when it holds something that is not JSON', async () => {
    writeFileSync(join(home, 'users.json'), 'not json at all');
    const said = await run('users.json');
    expect(said.code).toBe(2);
    expect(said.stderr).toContain(`${join(home, 'users.json')} is not a users file`);
    expect(said.stderr).toContain('@gate/host-users-missing');
  });

  it('is refused when it is empty, which parses as nothing at all', async () => {
    writeFileSync(join(home, 'users.json'), '');
    const said = await run('users.json');
    expect(said.code).toBe(2);
    expect(said.stderr).toContain(`${join(home, 'users.json')} is not a users file`);
  });

  it('is refused when it holds an array rather than the object the directory reads', async () => {
    writeFileSync(join(home, 'users.json'), '[]');
    const said = await run('users.json');
    expect(said.code).toBe(2);
    expect(said.stderr).toContain(`${join(home, 'users.json')} holds an array`);
  });

  it('starts when it is a directory that names nobody on purpose', async () => {
    writeFileSync(join(home, 'users.json'), '{\n  "roles": {},\n  "users": []\n}\n');
    const said = await run('users.json');
    expect(said.stderr).not.toContain('@gate/host-users-missing');
  });

  /*
   * A role's resource rule is read as a place, not as a word (#39713,
   * ADR-0037). A folder nobody can resolve is refused here, the way a users
   * file nobody can read is: a typo in a rule would otherwise leave the role
   * with a file grant and no reach, or - if the rule were dropped quietly -
   * the whole disk.
   */
  it('is refused when a role names a rule that does not resolve', async () => {
    const gone = join(home, 'not-a-folder');
    writeFileSync(join(home, 'users.json'), JSON.stringify({
      roles: { bounded: ['file:get', `folder:${gone}`] }, users: [],
    }));
    const said = await run('users.json');
    expect(said.code).toBe(2);
    expect(said.stderr).toContain('@gate/host-users-missing');
    expect(said.stderr).toContain(`role bounded names folder:${gone} does not resolve`);
  });

  it('starts when a role names a rule that resolves', async () => {
    writeFileSync(join(home, 'users.json'), JSON.stringify({
      roles: { bounded: ['file:get', `folder:${home}`] }, users: [],
    }));
    const said = await run('users.json');
    expect(said.stderr).not.toContain('@gate/host-users-missing');
  });
});
