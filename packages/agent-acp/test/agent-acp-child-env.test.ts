import { expect, it } from 'vitest';
import { childEnvironment, connectAcp, withheldNames } from '../src/connection.js';

/* #39633: a spawned server's environment is an allowlist, not this host's own. */

const host = {
  PATH: '/usr/bin',
  HOME: '/home/hh',
  LANG: 'en_US.UTF-8',
  TMPDIR: '/tmp',
  HTTPS_PROXY: 'http://proxy:3128',
  LUNAROUTE_API_KEY: 'sk-test-provider-key',
  ANTHROPIC_API_KEY: 'sk-ant-test-provider-key',
};

it('hands a server the names a program runs with', () => {
  const env = childEnvironment(host);
  expect(env.PATH).toBe('/usr/bin');
  expect(env.HOME).toBe('/home/hh');
  expect(env.LANG).toBe('en_US.UTF-8');
  expect(env.TMPDIR).toBe('/tmp');
  expect(env.HTTPS_PROXY).toBe('http://proxy:3128');
});

it('withholds a provider key this host holds, so printenv in a tool call cannot read it', () => {
  const env = childEnvironment(host);
  expect(env).not.toHaveProperty('LUNAROUTE_API_KEY');
  expect(env).not.toHaveProperty('ANTHROPIC_API_KEY');
  expect(Object.values(env)).not.toContain('sk-test-provider-key');
  expect(Object.values(env)).not.toContain('sk-ant-test-provider-key');
});

it('hands the record its own references, over this host where both name one', () => {
  const env = childEnvironment(host, { CODEX_HOME: '/hh/var/@dev11/codex', PATH: '/record/bin' });
  expect(env.CODEX_HOME).toBe('/hh/var/@dev11/codex');
  expect(env.PATH).toBe('/record/bin');
});

it('leaves a name absent rather than set to nothing', () => {
  const env = childEnvironment({ PATH: '/usr/bin' });
  expect(env).not.toHaveProperty('TMPDIR');
  expect(env).not.toHaveProperty('HOME');
});

it('names what it held back, and never prints the value it held back', () => {
  const env = childEnvironment(host);
  const withheld = withheldNames(host, env);
  expect(withheld).toEqual(['ANTHROPIC_API_KEY', 'LUNAROUTE_API_KEY']);
  expect(withheld.join(' ')).not.toContain('sk-test-provider-key');
  expect(withheld.join(' ')).not.toContain('sk-ant-test-provider-key');
});

it('names a credential a prefix selected but the spawn skipped, without its value', () => {
  // What the host hands a spawn after a `HAB_*` entry skipped the token
  // (#39633): the pointer is there, the credential is not, and the withheld
  // line is what tells a person which name to look at.
  const parent = { PATH: '/usr/bin', HAB_CLI_BIN: '/hh/dev/bin/hab', HAB_GH_TOKEN: 'ghp-secret-value' };
  const env = childEnvironment(parent, { HAB_CLI_BIN: '/hh/dev/bin/hab' });
  const withheld = withheldNames(parent, env);
  expect(withheld).toEqual(['HAB_GH_TOKEN']);
  expect(withheld.join(' ')).not.toContain('ghp-secret-value');
});

it('says the withheld names once for a server, so a program that stopped finding one is read, not guessed at', async () => {
  process.env.HH_39633_POINTER_DROPPED = 'withheld-secret-value';
  const lines: string[] = [];
  const connection = connectAcp({
    command: '/nonexistent/hh-39633-withheld-log-probe',
    handlers: { update: () => {} },
    log: (line: string) => lines.push(line),
  });
  // The log line is written before the spawn; the spawn itself then fails, which
  // is this test's own noise and not what it is asking about.
  await connection.initialize().catch(() => undefined);
  connection.close();
  delete process.env.HH_39633_POINTER_DROPPED;
  const told = lines.filter((line) => line.includes('variables held back from this server'));
  expect(told).toHaveLength(1);
  expect(told[0]).toContain('HH_39633_POINTER_DROPPED');
  expect(told[0]).not.toContain('withheld-secret-value');
});
