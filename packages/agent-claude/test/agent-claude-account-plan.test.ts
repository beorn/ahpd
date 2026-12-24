import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AgentView, Bag, Connector, PluginView, ViewHandle } from '@ahpd/sdk';
import { withViewData } from '@ahpd/sdk';
import type { SDKUsageReport } from '@anthropic-ai/claude-agent-sdk';
import { WAIT_MS } from '../../../tools/wait.ts';

/*
 * Claude sessions of one account share one plan copy.
 *
 * A login is keyed by connector id and token; the CLI's own sign-in is keyed
 * by its resolved config folder (`CLAUDE_CONFIG_DIR` or `~/.claude`). A
 * changed plan notifies every watched session of that account via
 * `session/metaChanged` and redraws the login view and agent view. Opening a
 * watched session reads once (at most once a minute per account), falling back
 * to the one-shot `/usage` read when the CLI is down, and `usageReadMinutes`
 * polls on a timer while watched.
 */

const sdk = vi.hoisted(() => {
  interface Feed { held: Record<string, unknown>[]; wake: (() => void) | undefined }
  const fresh = (): Feed => ({ held: [], wake: undefined });
  const state = {
    feeds: [] as Feed[],
    account: (async () => undefined) as () => Promise<unknown>,
    usage: (async () => undefined) as () => Promise<unknown>,
    usageCalls: 0,
    reset() {
      state.feeds = [];
      state.account = async () => undefined;
      state.usage = async () => undefined;
      state.usageCalls = 0;
    },
    async next(feed: Feed): Promise<Record<string, unknown>> {
      while (feed.held.length === 0) await new Promise<void>((resolve) => { feed.wake = resolve; });
      return feed.held.shift() as Record<string, unknown>;
    },
  };
  return state;
});

vi.mock('@anthropic-ai/claude-agent-sdk', async () => (await import('../../sdk/test/support/warmed.js')).warmed({
  createSdkMcpServer: (given: Record<string, unknown>) => ({ type: 'sdk', name: given.name, tools: given.tools }),
  query: ({ prompt }: { prompt: unknown }) => {
    if (typeof prompt === 'object' && prompt !== null && Symbol.asyncIterator in prompt) {
      void (async () => { for await (const _ of prompt as AsyncIterable<unknown>) { /* read */ } })();
    }
    const feed = { held: [] as Record<string, unknown>[], wake: undefined as (() => void) | undefined };
    sdk.feeds.push(feed);
    return {
      async *[Symbol.asyncIterator]() {
        for (;;) yield await sdk.next(feed);
      },
      interrupt: async () => {},
      setPermissionMode: async () => {},
      setModel: async () => {},
      applyFlagSettings: async () => {},
      toggleMcpServer: async () => {},
      reconnectMcpServer: async () => {},
      setMcpServers: async () => {},
      initializationResult: async () => ({}),
      accountInfo: async () => sdk.account(),
      getContextUsage: async () => undefined,
      mcpServerStatus: async () => [],
      reloadSkills: async () => ({ skills: [] }),
      reloadPlugins: async () => ({ plugins: [] }),
      supportedModels: async () => [],
      usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET: async () => {
        sdk.usageCalls += 1;
        return sdk.usage();
      },
      streamInput: async () => {},
      close: () => {},
    };
  },
}));

const { createSession } = await import('../src/session.js');
const { OpenLogins } = await import('../src/logins.js');
const { loginAdapter } = await import('../src/adapter.js');
const { forgetPlans } = await import('../src/session/limits.js');

const DIR = mkdtempSync(join(tmpdir(), 'ahpd-claude-account-plan-'));

const settle = async (times = 30): Promise<void> => {
  for (let i = 0; i < times; i++) await new Promise((r) => { setImmediate(r); });
};

const until = async (done: () => boolean): Promise<void> => {
  const end = Date.now() + WAIT_MS;
  while (!done() && Date.now() < end) await new Promise((r) => { setTimeout(r, 10); });
  await settle();
  if (!done()) throw new Error(`still waiting after ${WAIT_MS} ms`);
};

const usageAnswer = (fiveHour = 40, sevenDay = 10) => ({
  rate_limits_available: true,
  rate_limits: {
    five_hour: { utilization: fiveHour, resets_at: '2026-12-20T12:00:00.000Z' },
    seven_day: { utilization: sevenDay, resets_at: '2026-12-25T12:00:00.000Z' },
  },
});

const usageReport = (sessionPct = 30, weeklyPct = 20): SDKUsageReport => ({
  rate_limits: {
    limits: [
      { kind: 'session', group: 'session', percent: sessionPct, resets_at: '2026-12-20T12:00:00.000Z' },
      { kind: 'weekly_all', group: 'weekly', percent: weeklyPct, resets_at: '2026-12-25T12:00:00.000Z' },
    ],
    extra_usage: null,
  },
} as unknown as SDKUsageReport);

const fakeOneShot = (reports: (() => SDKUsageReport | undefined)) => {
  const calls: { prompt: string; env: Record<string, unknown> }[] = [];
  const run = ({ prompt, options }: { prompt: string; options: Record<string, unknown> }) => {
    calls.push({ prompt, env: (options.env ?? {}) as Record<string, unknown> });
    const report = reports();
    return {
      async *[Symbol.asyncIterator]() {
        if (report !== undefined) yield { type: 'assistant', usage_report: report };
        yield { type: 'result' };
      },
      close: () => {},
    };
  };
  return { run, calls };
};

const metaOf = (session: ReturnType<typeof createSession>): Bag =>
  ((session.sessionState()._meta ?? {}) as Bag);

const metaChanges = (said: Bag[]): Bag[] =>
  said.filter((one) => one.type === 'session/metaChanged');

const openSession = (
  name: string,
  extra: Partial<Parameters<typeof createSession>[0]> = {},
) => {
  const said: Bag[] = [];
  const session = createSession({
    uri: `ahp-session:/${name}`,
    chatUri: `ahp-chat:/${name}`,
    cwd: DIR,
    emit: (channel, action) => { if (channel === 'session') said.push(action); },
    ...extra,
  });
  return { session, said };
};

const viewOf = (): { view: ViewHandle; data: () => unknown; sets: number } => {
  let held: PluginView | undefined;
  let sets = 0;
  const view: ViewHandle = {
    showView: (one) => { held = one; },
    setViewData: (path, value) => { sets += 1; if (held !== undefined) held = withViewData(held, path, value); },
    clearView: () => { held = undefined; },
  };
  return { view, data: () => held?.dataModel, get sets() { return sets; } };
};

beforeEach(() => {
  sdk.reset();
  forgetPlans();
});

afterEach(() => {
  forgetPlans();
  vi.useRealTimers();
});

it('shares one plan across two sessions on the same CLI config folder and separates two folders', async () => {
  const folderA = join(DIR, 'cfg-a');
  const folderB = join(DIR, 'cfg-b');
  sdk.account = async () => ({ subscriptionType: 'max', apiProvider: 'firstParty' });
  sdk.usage = async () => usageAnswer(40, 10);

  const a1 = openSession('a1', { preset: { env: { CLAUDE_CONFIG_DIR: folderA } } });
  await until(() => metaOf(a1.session).quotaSnapshots !== undefined);

  // Second session on the same folder with cliStart: 'send' (no CLI started yet) sees the shared plan immediately.
  const a2 = openSession('a2', { preset: { cliStart: 'send', env: { CLAUDE_CONFIG_DIR: folderA } } });
  expect(metaOf(a2.session).quotaSnapshots).toEqual({
    session: { remainingPercentage: 60, resetDate: '2026-12-20T12:00:00.000Z' },
    weekly: { remainingPercentage: 90, resetDate: '2026-12-25T12:00:00.000Z' },
  });
  expect(metaOf(a2.session)['ahpd.account']).toEqual({ subscriptionType: 'max', apiProvider: 'firstParty' });

  // A session on a different config folder keeps its own separate plan.
  const b1 = openSession('b1', { preset: { cliStart: 'send', env: { CLAUDE_CONFIG_DIR: folderB } } });
  expect(metaOf(b1.session).quotaSnapshots).toBeUndefined();
  expect(metaOf(b1.session)['ahpd.account']).toBeUndefined();

  await a1.session.close();
  await a2.session.close();
  await b1.session.close();
});

it('sends session/metaChanged to watched sibling sessions on change, not unwatched ones, and dedupes unchanged reads', async () => {
  const folder = join(DIR, 'cfg-sibling');
  let pct = 25;
  const oneshot = fakeOneShot(() => usageReport(pct, 10));

  const a = openSession('sib-a', { preset: { cliStart: 'send', env: { CLAUDE_CONFIG_DIR: folder } }, usageQuery: oneshot.run });
  const b = openSession('sib-b', { preset: { cliStart: 'send', env: { CLAUDE_CONFIG_DIR: folder } }, usageQuery: oneshot.run });
  const c = openSession('sib-c', { preset: { cliStart: 'send', env: { CLAUDE_CONFIG_DIR: folder } }, usageQuery: oneshot.run });

  // b is watched; c is not watched. First watch on b triggers one-shot read -> b gets metaChanged, c does not.
  b.session.watched?.(true);
  await until(() => metaChanges(b.said).length === 1);
  expect(metaChanges(c.said)).toHaveLength(0);
  expect(metaOf(b.session).quotaSnapshots).toEqual({
    session: { remainingPercentage: 75, resetDate: '2026-12-20T12:00:00.000Z' },
    weekly: { remainingPercentage: 90, resetDate: '2026-12-25T12:00:00.000Z' },
  });

  // a watches within a minute: rate-limited, no extra read and no extra metaChanged on b.
  a.session.watched?.(true);
  await settle();
  expect(oneshot.calls).toHaveLength(1);
  expect(metaChanges(b.said)).toHaveLength(1);

  // Now simulate a live CLI session reading the SAME plan: nothing changed -> no new metaChanged.
  vi.useFakeTimers({ shouldAdvanceTime: false });
  vi.setSystemTime(Date.now() + 120_000);
  // Trigger a read via re-watching a after unwatch:
  a.session.watched?.(false);
  a.session.watched?.(true);
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  expect(oneshot.calls).toHaveLength(2);
  expect(metaChanges(b.said)).toHaveLength(1);

  // Now the plan changes (pct moves from 25 -> 50) after another minute: both watched sessions (a and b) hear it, c does not.
  pct = 50;
  vi.setSystemTime(Date.now() + 120_000);
  a.session.watched?.(false);
  a.session.watched?.(true);
  for (let i = 0; i < 10; i++) await Promise.resolve();
  expect(oneshot.calls).toHaveLength(3);
  expect(metaChanges(b.said)).toHaveLength(2);
  expect(metaOf(b.session).quotaSnapshots).toMatchObject({ session: { remainingPercentage: 50 } });
  expect(metaChanges(a.said)).toHaveLength(1);
  expect(metaChanges(c.said)).toHaveLength(0);

  await a.session.close();
  await b.session.close();
  await c.session.close();
});

it('propagates the login adapter measure read to watched sessions and shows own sign-in on agent view when no logins are set', async () => {
  const logins = new OpenLogins();
  const loginView = viewOf();
  const connector: Connector = { id: 'work', adapter: 'claude-login', owner: 'host', config: { token: 'token-work' } };
  const adapter = loginAdapter(logins, {
    fetch: async () => new Response(JSON.stringify({ account: { email: 'alice@example.com' }, organization: { organization_type: 'claude_max' } }), { status: 200 }),
    usage: async () => usageReport(35, 15),
  });

  // Open session on login 'work' (watched, CLI down) BEFORE adapter finishes measure.
  const watched = openSession('on-login', {
    preset: { cliStart: 'send', logins: ['work'] },
    logins: { open: logins, owner: () => 'host' },
  });
  const stop = adapter.open(connector, loginView.view);
  // Re-bind session login now that connector is open:
  await watched.session.close();

  const watched2 = openSession('on-login-2', {
    preset: { cliStart: 'send', logins: ['work'] },
    logins: { open: logins, owner: () => 'host' },
    usageQuery: fakeOneShot(() => undefined).run,
  });
  watched2.session.watched?.(true);
  await until(() => metaOf(watched2.session).quotaSnapshots !== undefined);
  expect(metaOf(watched2.session).quotaSnapshots).toMatchObject({
    session: { remainingPercentage: 65 },
    weekly: { remainingPercentage: 85 },
  });
  expect(loginView.data()).toMatchObject({
    plan: 'max',
    windows: [
      expect.objectContaining({ name: 'Session', left: 65, used: 35 }),
      expect.objectContaining({ name: 'Weekly', left: 85, used: 15 }),
    ],
  });
  if (typeof stop === 'function') await stop();
  await watched2.session.close();

  // Agent view for an agent with no logins shows the CLI's own sign-in plan.
  const folder = join(DIR, 'cfg-own-view');
  const agentView = viewOf();
  const record: AgentView = {
    id: 'claude-own', engine: 'claude', owner: 'host', name: 'Claude',
    description: undefined, icon: undefined, model: undefined,
    config: { env: { CLAUDE_CONFIG_DIR: folder } },
  };
  logins.agentOpened(record, agentView.view);

  const own = openSession('own-view-session', {
    preset: { cliStart: 'send', env: { CLAUDE_CONFIG_DIR: folder } },
    logins: { open: logins, owner: () => 'host' },
    usageQuery: fakeOneShot(() => usageReport(20, 5)).run,
  });
  own.session.watched?.(true);
  await until(() => (agentView.data() as { windows?: unknown[] })?.windows?.length === 2);
  expect(agentView.data()).toMatchObject({
    logins: [],
    windows: [
      expect.objectContaining({ name: 'Session', left: 80, used: 20 }),
      expect.objectContaining({ name: 'Weekly', left: 95, used: 5 }),
    ],
  });
  await own.session.close();
});

it('polls on usageReadMinutes while watched, stops when unwatched, and starts no timer at 0', async () => {
  vi.useFakeTimers();
  const folder = join(DIR, 'cfg-timer');
  let pct = 10;
  const oneshot = fakeOneShot(() => usageReport(pct, 5));

  // Default usageReadMinutes (0): reads once on open, never again on timer.
  const off = openSession('timer-off', {
    preset: { cliStart: 'send', env: { CLAUDE_CONFIG_DIR: folder } },
    usageQuery: oneshot.run,
  });
  off.session.watched?.(true);
  await vi.advanceTimersByTimeAsync(10 * 60_000);
  expect(oneshot.calls).toHaveLength(1);
  expect(oneshot.calls[0]?.env['CLAUDE_CONFIG_DIR']).toBe(folder);
  off.session.watched?.(false);
  await off.session.close();

  // usageReadMinutes: 5 reads every 5 minutes while watched and stops when unwatched.
  forgetPlans();
  const folder5 = join(DIR, 'cfg-timer-5');
  const oneshot5 = fakeOneShot(() => {
    pct += 10;
    return usageReport(pct, 5);
  });
  const on = openSession('timer-on', {
    preset: { cliStart: 'send', usageReadMinutes: 5, env: { CLAUDE_CONFIG_DIR: folder5 } },
    usageQuery: oneshot5.run,
  });
  on.session.watched?.(true);
  await vi.advanceTimersByTimeAsync(0);
  expect(oneshot5.calls).toHaveLength(1);

  await vi.advanceTimersByTimeAsync(5 * 60_000);
  expect(oneshot5.calls).toHaveLength(2);

  await vi.advanceTimersByTimeAsync(5 * 60_000);
  expect(oneshot5.calls).toHaveLength(3);

  // Once unwatched, timer stops and no further reads run.
  on.session.watched?.(false);
  await vi.advanceTimersByTimeAsync(15 * 60_000);
  expect(oneshot5.calls).toHaveLength(3);
  await on.session.close();
});

it('skips one-shot read for API-key/cloud environments and logins without profile scopes', async () => {
  const oneshot = fakeOneShot(() => usageReport(10, 10));

  const apiKey = openSession('api-key', {
    preset: { cliStart: 'send', env: { ANTHROPIC_API_KEY: 'sk-test', CLAUDE_CONFIG_DIR: join(DIR, 'cfg-apikey') } },
    usageQuery: oneshot.run,
  });
  apiKey.session.watched?.(true);
  await settle();
  expect(oneshot.calls).toHaveLength(0);
  await apiKey.session.close();

  const logins = new OpenLogins();
  logins.opened({ id: 'no-profile', adapter: 'claude-login', owner: 'host', config: { token: 'tok-no-profile' } });
  const noScope = openSession('no-scope', {
    preset: { cliStart: 'send', logins: ['no-profile'] },
    logins: { open: logins, owner: () => 'host' },
    usageQuery: oneshot.run,
  });
  noScope.session.watched?.(true);
  await settle();
  expect(oneshot.calls).toHaveLength(0);
  await noScope.session.close();
});
