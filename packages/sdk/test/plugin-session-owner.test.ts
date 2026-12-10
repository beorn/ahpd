import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import { loggerOf } from '../src/log.js';
import { beforeEach, expect, it, vi } from 'vitest';
import { foldHostOptions, pluginHost } from '../src/plugins/plugins.js';
import { idOf } from '../src/sessions/catalog.js';
import { memorySessions } from '../src/sessions/sessions.js';
import { sdkVersion } from '../src/version.js';
import {
  claude, createHost, machine, resetSdk, sdk,
} from './support/host.js';
import {
  directory, hello, peer, signIn,
} from './users-gate-helpers.js';
import type { HostOptions } from '../src/types/host.js';
import type { LoaderContext } from '../src/types/plugin.js';
import type { Grant } from '../src/types/users.js';
import { WORK } from './support/work.js';

vi.mock('@anthropic-ai/claude-agent-sdk', async () => (await import('./support/claude-sdk.js')).fake);

beforeEach(resetSdk);

/*
 * The stored owner remains readable after a session stops being openable.
 * A plugin asks sessionOpens when it needs to reuse a session.
 */

const DIR = WORK;

/** The context every plugin in this repository is handed, without a daemon. */
const context = (): LoaderContext => ({
  path: DIR, paths: [DIR], version: sdkVersion(), hostName: 'test', configDir: DIR, log: loggerOf(() => {}), say: () => {},
});

/**
 * A plugin folded into a host the way the loader folds one.
 *
 * The real host folds in the catalogue and the backend. An ownership lookup
 * can therefore exercise restoration if it accidentally asks the catalogue.
 */
function owned(tokens: Record<string, Grant[]> = { soft: ['session:*'] }, agent = claude({ paths: [DIR] })) {
  const sessions = memorySessions();
  // The store the host keeps is the one the plugin reads its rows from, as the
  // daemon wires it: one store, reached from both sides.
  const { host: plugin, contribution } = pluginHost('bots', context(), { sessions: () => sessions });
  const base: HostOptions = {
    path: DIR,
    agents: [agent],
    ...machine(),
    sessions,
    users: directory(tokens),
  };
  const { options } = foldHostOptions(base, [contribution]);
  const host = createHost(options);
  return { plugin, host, sessions };
}

it('reads the recorded owner without restoring a session whose working directory is gone', async () => {
  const missing = join(DIR, 'removed-worktree');
  const transcript = vi.fn<NonNullable<ReturnType<typeof claude>['transcript']>>(async (_id, at) => {
    if (at?.workingDirectory === undefined) throw new Error('The backend did not get the recorded working directory');
    await stat(at.workingDirectory);
    return [];
  });
  const { plugin, host, sessions } = owned(undefined, { ...claude({ paths: [DIR] }), transcript });
  const uri = 'claude:/gone';
  sessions.setOwner('gone', 'user:soft');
  sessions.setProvider('gone', 'claude');
  sessions.setUri?.('gone', uri);
  sessions.setWorkingDirectory?.('gone', missing);

  await expect(plugin.sessionOwner(uri)).resolves.toBe('user:soft');
  await expect(plugin.sessionOwner('ahp-session:/gone')).resolves.toBeUndefined();
  expect(transcript).not.toHaveBeenCalled();

  const client = host.accept(peer());
  await hello(client, 'soft');
  await signIn(client, 'soft');
  const opened = client.handle({ method: 'subscribe', params: { channel: uri } });
  await expect(opened).rejects.toThrow('could not load session gone');
  await expect(opened).rejects.toThrow(missing);
});

// A rejected callback leaves a durable reservation, not a missing session to
// replace. Ownership reads must not restore it or ask the backend for history.
it('answers the reserved owner after mapping rejection without opening the backend', async () => {
  const { plugin, host, sessions } = owned();
  const client = host.accept(peer());
  await hello(client, 'soft');
  await signIn(client, 'soft');
  const failure = new Error('mapping did not land');
  let uri = '';
  await expect(plugin.startSession({ owner: 'user:soft' }, async (named) => {
    uri = named;
    throw failure;
  })).rejects.toBe(failure);
  const id = idOf(uri);
  expect(sessions.creation(id)?.phase).toBe('reserved');
  const before = { asked: sdk.asked, reads: sdk.reads, listed: sdk.listed, queries: sdk.queries.length };
  expect(await plugin.sessionOwner(uri)).toBe('user:soft');
  expect(await plugin.sessionOwner(`claude:/${id}`)).toBeUndefined();
  expect({ asked: sdk.asked, reads: sdk.reads, listed: sdk.listed, queries: sdk.queries.length }).toEqual(before);
  expect(sessions.creation(id)?.phase).toBe('reserved');
  sessions.setUri?.(id, undefined);
  await expect(plugin.sessionOwner(uri)).rejects.toThrow('has no canonical URI');
});

it('answers the owner of a session this host is running', async () => {
  const { plugin, host } = owned();
  const client = host.accept(peer());
  await hello(client, 'soft');
  await signIn(client, 'soft');

  // Starting a session writes its owner and canonical URI.
  const uri = await plugin.startSession({ owner: 'user:soft' });

  expect(await plugin.sessionOwner(uri)).toBe('user:soft');
});

it('uses the stored provider scheme for a legacy row without a URI', async () => {
  const { plugin, sessions } = owned();
  sessions.setOwner('kept', 'user:soft');
  sessions.setProvider('kept', 'claude');

  // By the URI the row is listed under: a row this host keeps a record for
  // keeps its provider's scheme, and that is the one name it is answered by.
  expect(await plugin.sessionOwner('ahp-session:/kept')).toBeUndefined();
  expect(await plugin.sessionOwner('claude:/kept')).toBe('user:soft');
});

it('answers nothing for a session with no row at all', async () => {
  const { plugin } = owned();

  // No store row and nothing on disk: nobody owns a session this host has not.
  expect(await plugin.sessionOwner('claude:/nobody')).toBeUndefined();
});

it('answers the owner of a reserved start at its own URI, without a restore', async () => {
  const { plugin, sessions } = owned();
  // What a start writes before it calls `named`: a row no backend knows yet.
  sessions.setOwner('held', 'user:soft');
  sessions.setUri?.('held', 'ahp-session:/held');
  sessions.setCreation('held', { phase: 'reserved', initialPrompt: 'none' });

  expect(await plugin.sessionOwner('ahp-session:/held')).toBe('user:soft');
  // The stored owner stays at that URI after creation completes.
  expect(await plugin.sessionOwner('ahp-session:/other')).toBeUndefined();
  sessions.setCreation('held', { phase: 'complete', initialPrompt: 'none' });
  expect(await plugin.sessionOwner('ahp-session:/held')).toBe('user:soft');
});
