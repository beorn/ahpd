/*
 * #39633: the names a deployment passes down, read from this host's own
 * environment and handed to a spawned server over the portable set.
 */

import { expect, it } from 'vitest';
import { passedEnvironment } from '../src/host/spawn.js';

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
  const env = passedEnvironment(['HERDR_SOCKET_PATH'], host);
  expect(env).toEqual({ HERDR_SOCKET_PATH: '/home/hh/.config/herdr/herdr.sock' });
});

it('hands a whole family when the deployment names its prefix', () => {
  const env = passedEnvironment(['XDG_*'], host);
  expect(env).toEqual({ XDG_CONFIG_HOME: '/state/xdg-config', XDG_RUNTIME_DIR: '/run/user/3001' });
});

it('hands nothing the deployment did not name, so a credential stays behind', () => {
  const env = passedEnvironment(['TRIBE_*'], host);
  expect(env).toEqual({ TRIBE_NAME: '@dev/11' });
  expect(Object.values(env)).not.toContain('aws-secret-value');
  expect(env).not.toHaveProperty('AWS_SECRET_ACCESS_KEY');
});

it('hands nothing at all when the deployment named none', () => {
  expect(passedEnvironment(undefined, host)).toEqual({});
  expect(passedEnvironment([], host)).toEqual({});
});

it('leaves a listed name absent where this host does not hold it', () => {
  const env = passedEnvironment(['NIX_PROFILES'], host);
  expect(env).toEqual({});
});
