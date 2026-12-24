/*
 * The pass list of the environment an agent program starts with.
 *
 * `childEnvPass` is read from the configuration file and checked at the start;
 * the host builds the base from it and hands it to each backend on `Start`, and
 * the start names each agent record whose key the base no longer carries.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { checkConfig } from '../src/commands/options.js';
import { delimiter } from 'node:path';
import { CHILD_ENV_PASS_VARIABLE, REFUSED_PLACES_VARIABLE, childEnvPassOf, childEnvWarnings, refusedPlacesNamed, refusedPlacesOf } from '../src/config.js';
import { childEnvPassProblems } from '../../sdk/src/machines/childenv.js';
import { createHost, ROOT } from '../../sdk/src/host.js';
import { Status } from '../../sdk/src/sessions/catalog.js';
import type { Agent, Start } from '../../sdk/src/types/agent.js';
import type { Host } from '../../sdk/src/types/host.js';
import type { Peer } from '../../sdk/src/types/rpc.js';
import type { Session } from '../../sdk/src/types/session.js';

const source = (key: string): string => `config.json: ${key}`;

afterEach(() => { vi.unstubAllEnvs(); });

describe('the deployment environment pass list', () => {
  it('reads names separated by whitespace or commas, each once and in order', () => {
    expect(CHILD_ENV_PASS_VARIABLE).toBe('AHPD_CHILD_ENV_PASS');
    expect(childEnvPassOf(' HAB_*  XDG_*, NIX_*\tHAB_* ')).toEqual(['HAB_*', 'XDG_*', 'NIX_*']);
    expect(childEnvPassOf(undefined)).toEqual([]);
    expect(childEnvPassOf('  ,  ')).toEqual([]);
  });

  it('accepts the deployment families and keeps the credential refusal identifiable', () => {
    expect(childEnvPassProblems(childEnvPassOf('HAB_* XDG_* NIX_* AHPD_* CODEX_* TRIBE_* KM_* YRD_* GITOMIC_* GIT_AUTHOR_* GIT_COMMITTER_* RECALL_* HERDR_SOCKET_PATH'))).toEqual([]);
    const problems = childEnvPassProblems(childEnvPassOf('ANTHROPIC_API_KEY LUNAROUTE_*'));
    expect(problems).toHaveLength(2);
    expect(problems.every((problem) => problem.includes('@gate/child-env-pass-credential'))).toBe(true);
  });
});

describe('the places a launcher refuses', () => {
  it('reads the path list, each once and in order, and nothing from an empty one', () => {
    expect(REFUSED_PLACES_VARIABLE).toBe('AHPD_REFUSED_PLACES');
    expect(refusedPlacesOf(`/a${delimiter}/b${delimiter}/a`)).toEqual(['/a', '/b']);
    expect(refusedPlacesOf(` /a ${delimiter} ${delimiter}`)).toEqual(['/a']);
    expect(refusedPlacesOf(undefined)).toEqual([]);
    expect(refusedPlacesOf('')).toEqual([]);
  });

  /*
   * An entry that is not a full path from `/` names no folder this host reads,
   * so it is handed back as something the start has to say rather than counted
   * as a place nothing could be refused for.
   */
  it('hands back an entry that is not a full path, rather than counting it as a place', () => {
    expect(refusedPlacesNamed(`/a${delimiter}~/.secrets${delimiter}secrets`)).toEqual({ places: ['/a'], leftOut: ['~/.secrets', 'secrets'] });
    expect(refusedPlacesNamed('/a')).toEqual({ places: ['/a'], leftOut: [] });
  });
});

describe('the start checks childEnvPass', () => {
  it('stops on a credential and on a name a shell cannot read, naming the entry', () => {
    expect(() => checkConfig({ childEnvPass: ['GITHUB_TOKEN'] }, source)).toThrow(/childEnvPass.*"GITHUB_TOKEN"/u);
    expect(() => checkConfig({ childEnvPass: ['2FA'] }, source)).toThrow(/childEnvPass.*"2FA"/u);
  });

  it('starts on a socket and a removal', () => {
    expect(() => checkConfig({ childEnvPass: ['SSH_AUTH_SOCK', '!TZ'] }, source)).not.toThrow();
  });
});

/** A backend that keeps the `Start` it was handed. */
const holding = (): { agent: Agent; start: () => Start } => {
  let started: Start | undefined;
  const agent: Agent = {
    provider: 'fake',
    displayName: 'Fake',
    schema: () => ({ type: 'object', properties: {} }),
    defaults: () => ({}),
    list: async () => [],
    create: (start: Start): Session => {
      started = start;
      return {
        uri: start.uri,
        chatUri: start.chatUri,
        models: () => [],
        agentId: () => start.uri,
        customizations: () => [],
        allTurns: () => [],
        activity: () => undefined,
        status: () => Status.Idle,
        title: () => 'Held',
        modifiedAt: () => new Date().toISOString(),
        workingDirectories: () => [],
        settings: () => ({}),
        sessionState: () => ({
          provider: 'fake', title: 'Held', status: Status.Idle,
          lifecycle: 'ready', defaultChat: start.chatUri, chats: [{ resource: start.chatUri, title: 'Held' }],
          workingDirectories: [], customizations: [], config: { schema: start.schema(), values: {} },
        }),
        chatState: () => ({
          resource: start.chatUri, title: 'Held', status: Status.Idle,
          modifiedAt: new Date().toISOString(), turns: [], queuedMessages: [], interactivity: 'full',
        }),
        sendMessage: () => {},
        changeModel: () => {},
        changeAgent: () => {},
        abort: () => {},
        setDraft: () => {},
        confirm: () => false,
        answer: () => false,
        setCustomizationEnabled: async () => false,
        startMcpServer: async () => false,
        stopMcpServer: async () => false,
        close: () => {},
      } as unknown as Session;
    },
  };
  return { agent, start: () => started as Start };
};

const quiet: Peer = { send: () => {}, notify: () => {}, request: async () => ({}), answered: () => {}, close: () => {} };

describe('a session starts from the base', () => {
  const opened: Host[] = [];
  afterEach(async () => { await Promise.all(opened.splice(0).map(async (host) => { await host.close(); })); });

  it('holds the passed socket and not the removed name', async () => {
    vi.stubEnv('SSH_AUTH_SOCK', '/tmp/agent');
    vi.stubEnv('TZ', 'UTC');
    vi.stubEnv('PATH', '/usr/bin');
    vi.stubEnv('ANTHROPIC_API_KEY', 'sk-secret');
    const { agent, start } = holding();
    const host = createHost({ path: '/', agents: [agent], childEnvPass: ['SSH_AUTH_SOCK', '!TZ'] });
    opened.push(host);
    const client = host.accept(quiet);
    await client.handle({ method: 'initialize', params: { channel: ROOT, clientId: 'env', protocolVersions: ['0.9.0'], initialSubscriptions: [ROOT] } });
    await client.handle({ method: 'createSession', params: { channel: 'ahp-session:/env', provider: 'fake' } });
    const env = start().childEnv ?? {};
    expect(env['SSH_AUTH_SOCK']).toBe('/tmp/agent');
    expect(env['PATH']).toBe('/usr/bin');
    expect(env).not.toHaveProperty('TZ');
    expect(env).not.toHaveProperty('ANTHROPIC_API_KEY');
  });
});

describe('the start warning', () => {
  it('names a codex record that relied on a key the daemon holds, once, without the value', () => {
    const lines = childEnvWarnings(
      [{ id: 'codex', engine: 'acp', config: {} }],
      { OPENAI_API_KEY: 'sk-secret', PATH: '/bin' },
      { PATH: '/bin' },
    );
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('codex');
    expect(lines[0]).toContain('OPENAI_API_KEY');
    expect(lines[0]).toContain('fromEnv');
    expect(lines[0]).not.toContain('sk-secret');
  });

  it('says nothing for a record that names the key itself, or for a key the base carries', () => {
    expect(childEnvWarnings([{ id: 'codex', engine: 'acp', config: { env: { OPENAI_API_KEY: { fromEnv: 'OPENAI_API_KEY' } } } }], { OPENAI_API_KEY: 'x' }, {})).toEqual([]);
    expect(childEnvWarnings([{ id: 'codex', engine: 'acp', config: {} }], { OPENAI_API_KEY: 'x' }, { OPENAI_API_KEY: 'x' })).toEqual([]);
  });

  it('takes ANTHROPIC_API_KEY for a Claude record', () => {
    const lines = childEnvWarnings([{ id: 'work', engine: 'claude', config: {} }], { ANTHROPIC_API_KEY: 'x' }, {});
    expect(lines[0]).toContain('ANTHROPIC_API_KEY');
  });
});
