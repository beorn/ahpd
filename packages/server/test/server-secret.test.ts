/*
 * The token `--connection-token-file` names, when the folder it goes in is new.
 *
 * A start that is given a file with no token in it writes one, which is how a
 * supervisor points several processes at one secret. The folder that file goes
 * in is part of the same first run: on a machine that has never held this
 * daemon's data there is none, and a write that makes no folder ends the start.
 *
 * Each case works under its own temporary root and reads a configuration of its
 * own, so none of them touches the configuration of whoever runs the suite.
 */

import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as sdk from '@ahpd/sdk';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { optionsFrom, secret } from '../src/commands/options.js';
import type { Options } from '../src/commands/options.js';
import { runForeground } from '../src/commands/run.js';
import { clearFolder } from '../../../tools/holders.ts';

let root: string;
let configFile: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'ahpd-secret-'));
  configFile = join(root, 'config.json');
  writeFileSync(configFile, '{}\n');
});
afterEach(() => { clearFolder(root); });

/** The options of a start given this token file, over a configuration of this case's own. */
const options = (connectionTokenFile: string): Options => optionsFrom({ configFile, connectionTokenFile });

describe('the token in a file', () => {
  it('writes a token into a folder that is not there yet', () => {
    // Two levels, and neither is there: `ahp-desk` keeps this file in its app
    // data folder, which a first run has not made.
    const tokenFile = join(root, 'app-data', 'ahpd', 'token');
    const { token, from } = secret(options(tokenFile));

    expect(token).toBeDefined();
    expect(token).not.toBe('');
    expect(from).toBe(`token: written to ${tokenFile}`);
    expect(existsSync(tokenFile)).toBe(true);
    expect(readFileSync(tokenFile, 'utf8').trim()).toBe(token);
  });

  it('keeps the token it wrote, so a second start reads the same one', () => {
    const tokenFile = join(root, 'app-data', 'ahpd', 'token');
    const first = secret(options(tokenFile));

    const second = secret(options(tokenFile));
    expect(second.token).toBe(first.token);
    expect(second.from).toBe(`token: read from ${tokenFile}`);
    expect(readFileSync(tokenFile, 'utf8').trim()).toBe(first.token);
  });
});

/*
 * A token is held to the characters VS Code's agent host server holds one to,
 * and refused in its words, which name where the token came from and never
 * the token.
 */
describe('a token outside 0-9, a-z, A-Z, _ and -', () => {
  it('is refused from the flag, without the token in the sentence', () => {
    const flagged = (): unknown => secret(optionsFrom({ configFile, connectionToken: 'open sesame!' }));
    expect(flagged).toThrow('The connection token from --connection-token does not adhere to the characters 0-9, a-z, A-Z, _, or -.');
    expect(secret(optionsFrom({ configFile, connectionToken: 'Open_Sesame-1' })).token).toBe('Open_Sesame-1');
  });

  it('is refused from a file, which the sentence names', () => {
    const tokenFile = join(root, 'token');
    writeFileSync(tokenFile, 'open sesame!\n');
    expect(() => secret(options(tokenFile))).toThrow(`The connection token in '${tokenFile}' does not adhere to the characters 0-9, a-z, A-Z, _, or -.`);
  });
});

describe('network startup policy', () => {
  it('requires an authentication policy even on loopback', () => {
    expect(() => secret(optionsFrom({ configFile }))).toThrow('@gate/ahpd-network-auth');
  });

  it('recognizes a users directory as the policy for a network listener', () => {
    const users = join(root, 'users.json');
    writeFileSync(users, JSON.stringify({ users: [{ id: 'local-user', roles: ['admin'] }] }));

    expect(secret(optionsFrom({ configFile, users, host: '192.0.2.1' })).from).toBe('users: from --users');
  });

  it.each([
    { case: 'missing', contents: undefined },
    { case: 'empty', contents: '{"users": []}' },
  ])('refuses a $case users directory before opening the network listener', async ({ contents }) => {
    const users = join(root, 'users.json');
    if (contents !== undefined) writeFileSync(users, contents);
    const listener = vi.spyOn(sdk, 'listen').mockRejectedValue(new Error('Test listeners must remain closed'));
    try {
      await expect(runForeground(optionsFrom({ configFile, users }))).rejects.toThrow('@gate/ahpd-network-auth');
      expect(listener).not.toHaveBeenCalled();
    }
    finally { listener.mockRestore(); }
  });

  it('still allows the explicit development mode', () => {
    expect(secret(optionsFrom({ configFile, withoutConnectionToken: true })).token).toBeUndefined();
  });

  it('does not require network authentication for stdio', () => {
    expect(secret(optionsFrom({ configFile, stdio: true })).token).toBeUndefined();
    expect(secret(optionsFrom({ configFile, stdio: true, host: '0.0.0.0' })).from).toBe('no token: stdio');
  });
});
