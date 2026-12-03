import { describe, expect, it } from 'vitest';
import { childEnvPassProblems, childEnvironment, heldBackLog } from '../src/machines/childenv.js';

const host = {
  PATH: '/usr/bin',
  HOME: '/home/a',
  TZ: 'UTC',
  XDG_CONFIG_HOME: '/x',
  ANTHROPIC_API_KEY: 'sk-secret',
  SSH_AUTH_SOCK: '/tmp/agent',
  AMP_SKIP_UPDATE_CHECK: '1',
};

describe('childEnvironment', () => {
  it('passes the default names and holds back a key and the agent socket', () => {
    const { env, heldBack } = childEnvironment(host);
    expect(env).toMatchObject({ PATH: '/usr/bin', HOME: '/home/a', XDG_CONFIG_HOME: '/x' });
    expect(env).not.toHaveProperty('ANTHROPIC_API_KEY');
    expect(env).not.toHaveProperty('SSH_AUTH_SOCK');
    expect(heldBack).toEqual(['AMP_SKIP_UPDATE_CHECK', 'ANTHROPIC_API_KEY', 'SSH_AUTH_SOCK']);
    expect(heldBack.join(' ')).not.toContain('sk-secret');
  });

  it('a prefix passes its family and skips a credential it selects', () => {
    const { env, heldBack } = childEnvironment(host, ['A*']);
    expect(env.AMP_SKIP_UPDATE_CHECK).toBe('1');
    expect(env).not.toHaveProperty('ANTHROPIC_API_KEY');
    expect(heldBack).toContain('ANTHROPIC_API_KEY');
  });

  it('a !NAME entry removes a default name', () => {
    expect(childEnvironment(host, ['!TZ']).env).not.toHaveProperty('TZ');
  });

  it('an exact entry adds SSH_AUTH_SOCK', () => {
    expect(childEnvironment(host, ['SSH_AUTH_SOCK']).env.SSH_AUTH_SOCK).toBe('/tmp/agent');
  });

  it('leaves a name the host does not hold absent, not empty', () => {
    const { env } = childEnvironment({ PATH: '/bin', TZ: undefined });
    expect(env).toEqual({ PATH: '/bin' });
  });
});

describe('childEnvPassProblems', () => {
  it('refuses a credential, a bad name and a bad shape', () => {
    expect(childEnvPassProblems(['GITHUB_TOKEN'])).toHaveLength(1);
    expect(childEnvPassProblems(['2FA'])).toHaveLength(1);
    expect(childEnvPassProblems(['a-b'])).toHaveLength(1);
  });

  it('accepts a socket, a removal and a prefix', () => {
    expect(childEnvPassProblems(['SSH_AUTH_SOCK', '!LANG', 'AMP_*'])).toEqual([]);
  });

  it('accepts removing a name that looks like a credential', () => {
    expect(childEnvPassProblems(['!GITHUB_TOKEN'])).toEqual([]);
  });
});

describe('heldBackLog', () => {
  it('says the names once per command, without a value', () => {
    const lines: string[] = [];
    const log = (line: string): void => void lines.push(line);
    heldBackLog('cmd-a', ['ANTHROPIC_API_KEY'], log);
    heldBackLog('cmd-a', ['ANTHROPIC_API_KEY'], log);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('ANTHROPIC_API_KEY');
  });
});
