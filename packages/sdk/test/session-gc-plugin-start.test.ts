/*
 * Fork, TEMPORARY (#38120): upstream's unused-session removal (54a07b2d7) leaves a session a plugin started -
 * a durable creation reservation - in place, with or without a first prompt and with nobody watching. A
 * client's own `createSession`, which reserves nothing, still goes after the create grace. Drop with the carry
 * in `host/sessiongc.ts` once upstream exempts plugin starts, or every caller sends a first prompt or watches.
 */
import { expect, it } from 'vitest';
import { loggerOf } from '../src/log.js';
import { foldHostOptions, pluginHost } from '../src/plugins/plugins.js';
import { memorySessions } from '../src/sessions/sessions.js';
import { SESSION_CREATE_GRACE_MS } from '../src/host/sessiongc.js';
import { sdkVersion } from '../src/version.js';
import { createHost, echo, machine } from './support/host.js';
import type { HostOptions } from '../src/types/host.js';
import type { LoaderContext } from '../src/types/plugin.js';
import { WORK } from './support/work.js';

const DIR = WORK;

const settle = async (times = 40): Promise<void> => {
  for (let i = 0; i < times; i++) await new Promise((r) => { setTimeout(r, 0); });
};

const clock = () => {
  let at = Date.parse('2026-12-04T12:00:00Z');
  const armed = new Set<{ due: number; fire: () => void }>();
  return {
    now: (): Date => new Date(at),
    timer: (fire: () => void, ms: number): { cancel(): void } => {
      const one = { due: at + ms, fire };
      armed.add(one);
      return { cancel: () => { armed.delete(one); } };
    },
    pass: async (ms: number): Promise<void> => {
      const end = at + ms;
      for (;;) {
        const next = [...armed].filter((one) => one.due <= end).sort((a, b) => a.due - b.due)[0];
        if (next === undefined) break;
        armed.delete(next);
        at = next.due;
        next.fire();
        await settle();
      }
      at = end;
      await settle();
    },
  };
};

const context = (): LoaderContext => ({
  path: DIR, paths: [DIR], version: sdkVersion(), hostName: 'test', configDir: DIR, log: loggerOf(() => {}), say: () => {},
});

const hosting = () => {
  const time = clock();
  const sessions = memorySessions();
  const { host: plugin, contribution } = pluginHost('bots', context(), { sessions: () => sessions });
  const base: HostOptions = { path: DIR, agents: [echo({ path: DIR, pace: 0 })], ...machine(), sessions, timer: time.timer, now: time.now };
  const { options } = foldHostOptions(base, [contribution]);
  return { plugin, host: createHost(options), sessions, time };
};

it.each([
  ['with no first prompt', {}],
  ['with a first prompt', { prompt: 'Say hello' }],
] as const)('a plugin-started session %s, watched by nobody, is still there after the create grace', async (_, extra) => {
  const { plugin, host, sessions, time } = hosting();
  try {
    const uri = await plugin.startSession({ owner: 'root:trial', ...extra });
    const id = uri.split('/').at(-1) as string;
    await settle();
    expect(sessions.provider(id), 'the row before the grace').toBeDefined();
    await time.pass(SESSION_CREATE_GRACE_MS + 1_000);
    expect({ provider: sessions.provider(id), phase: sessions.creation(id)?.phase }, 'the row after the grace').toEqual({ provider: 'echo', phase: 'complete' });
  } finally {
    await host.close();
  }
});

it('still removes a client-made session that nothing reached, after the create grace', async () => {
  const { host, sessions, time } = hosting();
  try {
    const client = host.accept({ send: () => {}, notify: () => {}, request: async () => ({}), answered: () => {}, close: () => {} });
    await client.handle({ method: 'initialize', params: { clientId: 'window', protocolVersions: ['0.9.0'], initialSubscriptions: ['ahp-root://'] } });
    await client.handle({ method: 'createSession', params: { channel: 'ahp-session:/trial-ephemeral', provider: 'echo', config: {} } });
    await settle();
    expect(sessions.provider('trial-ephemeral'), 'the row before the grace').toBe('echo');
    expect(sessions.creation('trial-ephemeral'), 'a client create reserves nothing').toBeUndefined();
    await time.pass(SESSION_CREATE_GRACE_MS + 1_000);
    expect(sessions.provider('trial-ephemeral'), 'the row after the grace').toBeUndefined();
  } finally {
    await host.close();
  }
});
