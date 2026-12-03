/*
 * #39633: the names a deployment passes down, read from this host's own
 * environment and handed to a spawned server over the portable set.
 */

import { expect, it } from 'vitest';
import { childEnvironment } from '../src/machines/childenv.js';

const host = {
  PATH: '/usr/bin',
  XDG_CONFIG_HOME: '/state/xdg-config',
  XDG_RUNTIME_DIR: '/run/user/3001',
  HAB_ID_TOKEN_FILE: '/state/token.g225',
  TRIBE_NAME: '@dev/11',
  HERDR_SOCKET_PATH: '/home/hh/.config/herdr/herdr.sock',
  AWS_SECRET_ACCESS_KEY: 'aws-secret-value',
  NOT_SELECTED: 'stays-here',
};

it('hands the server an exact name the deployment listed', () => {
  const { env } = childEnvironment(host, ['HERDR_SOCKET_PATH']);
  expect(env.HERDR_SOCKET_PATH).toBe('/home/hh/.config/herdr/herdr.sock');
});

it('hands a whole family when the deployment names its prefix', () => {
  const { env } = childEnvironment(host, ['TRIBE_*']);
  expect(env).toMatchObject({ XDG_CONFIG_HOME: '/state/xdg-config', XDG_RUNTIME_DIR: '/run/user/3001', TRIBE_NAME: '@dev/11' });
});

it('hands nothing the deployment did not name, so a credential stays behind', () => {
  const { env } = childEnvironment(host, ['TRIBE_*']);
  expect(env.TRIBE_NAME).toBe('@dev/11');
  expect(env).not.toHaveProperty('NOT_SELECTED');
  expect(Object.values(env)).not.toContain('aws-secret-value');
  expect(env).not.toHaveProperty('AWS_SECRET_ACCESS_KEY');
});

it('hands the portable defaults when the deployment named none', () => {
  const expected = { PATH: '/usr/bin', XDG_CONFIG_HOME: '/state/xdg-config', XDG_RUNTIME_DIR: '/run/user/3001' };
  expect(childEnvironment(host).env).toEqual(expected);
  expect(childEnvironment(host, []).env).toEqual(expected);
});

it('leaves a listed name absent where this host does not hold it', () => {
  const { env } = childEnvironment(host, ['NIX_PROFILES']);
  expect(env).not.toHaveProperty('NIX_PROFILES');
});

/*
 * The check that matters is at the crossing, not at the entry: a prefix
 * selects names a deployment never wrote down, and one of them can be a
 * credential (#39633, @cto re-read of bcdbf7af3).
 */

it('skips a credential a prefix selected, and hands the rest of the family', () => {
  const { env } = childEnvironment({ HAB_CLI_BIN: '/hh/dev/bin/hab', HAB_X: '1', HAB_GH_TOKEN: 'ghp-secret-value' }, ['HAB_*']);
  expect(env).toEqual({ HAB_CLI_BIN: '/hh/dev/bin/hab', HAB_X: '1' });
  expect(Object.values(env)).not.toContain('ghp-secret-value');
});

it('skips a provider key a short prefix selected', () => {
  const { env } = childEnvironment({ APPDATA: '/appdata', ANTHROPIC_API_KEY: 'sk-ant-secret-value' }, ['A*']);
  expect(env).toEqual({ APPDATA: '/appdata' });
  expect(env).not.toHaveProperty('ANTHROPIC_API_KEY');
});

it('withholds credential names selected by the default families or an exact entry', () => {
  const { env, heldBack } = childEnvironment({ XDG_CONFIG_HOME: '/cfg', XDG_TEST_TOKEN: 'fake', LC_TEST_SECRET: 'fake', APP_TOKEN: 'fake' }, ['APP_TOKEN']);
  expect(env).toEqual({ XDG_CONFIG_HOME: '/cfg' });
  expect(heldBack).toEqual(['APP_TOKEN', 'LC_TEST_SECRET', 'XDG_TEST_TOKEN']);
});
