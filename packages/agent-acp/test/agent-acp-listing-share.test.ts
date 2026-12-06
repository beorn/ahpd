import { mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, expect, it, vi } from 'vitest';
import { acpAgent, connectAcp } from '../src/index.js';

const FIXTURE = fileURLToPath(new URL('./fixtures/acp-server.mjs', import.meta.url));
const made: string[] = [];
const scratch = (): string => {
  const path = mkdtempSync(join(tmpdir(), 'ahpd-40908-'));
  made.push(path);
  return path;
};
afterEach(async () => {
  await Promise.all(made.splice(0).map((path) => rm(path, { recursive: true, force: true })));
});
const requests = (log: string): { pid?: number; method?: string }[] => {
  try {
    return readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map((line) => JSON.parse(line) as { pid?: number; method?: string });
  }
  catch {
    return [];
  }
};
/** How many `initialize` requests each server process was sent. */
const handshakesPerServer = (log: string): number[] => {
  const counts = new Map<number, number>();
  for (const one of requests(log)) if (one.method === 'initialize' && one.pid !== undefined) counts.set(one.pid, (counts.get(one.pid) ?? 0) + 1);
  return [...counts.values()];
};

/*
 * #40908: a record's listing connection is one server shared by every read in
 * flight (`listingFor`), while list and find keep one shared read per folder
 * (`sharedListing`). Two reads of two folders on one record - a host pass and a
 * session's find in its worktree, or the finds of two sessions in two worktrees
 * - each ran `listedBy`, and each sent its own `initialize` down the one
 * connection. A server that takes one handshake per process refuses the second,
 * and the read that met the refusal closed the shared server under the other:
 * on the Trial host (Dec 5 05:50 PST) dev-8-codex-cde8b8ad's listing server was
 * SIGTERMed 140-270 ms after its spawn, logged as "server ended before
 * initialize (… exited on SIGTERM)", once every two-minute pass.
 */
it('sends one initialize per listing server when two folders are read at once', async () => {
  const root = scratch();
  const [a, b, tree] = ['a', 'b', 'tree'].map((name) => {
    const path = join(root, name);
    mkdirSync(path);
    return path;
  }) as [string, string, string];
  const listed = JSON.stringify([
    { sessionId: 'in-a', cwd: a, title: 'A' },
    { sessionId: 'in-b', cwd: b, title: 'B' },
    { sessionId: 'in-tree', cwd: tree, title: 'Tree' },
  ]);
  const log = join(root, 'requests.jsonl');
  const lines: string[] = [];
  const agent = acpAgent({
    command: process.execPath, args: [FIXTURE, '--one-initialize'], cwd: a, findFreshMs: 60_000,
    env: { ACP_LOG: log, ACP_LISTED: listed }, provider: 'acp-40908', log: (line) => { lines.push(line); },
  });
  // The record's own folder is read first, so each find below goes on to its recorded folder.
  expect((await agent.list?.())?.map((one) => one.id)).toEqual(['in-a']);
  const found = await Promise.all([
    agent.find?.('in-tree', { workingDirectory: tree }),
    agent.find?.('in-b', { workingDirectory: b }),
  ]);
  expect(found.map((one) => one?.id)).toEqual(['in-tree', 'in-b']);
  expect(handshakesPerServer(log).every((count) => count === 1)).toBe(true);
  expect(lines.filter((line) => line.includes('SIGTERM') || line.includes('Internal error'))).toEqual([]);
});

/*
 * The same race as the host sees it, pass after pass: each pass a listing that
 * answers clears the record's backoff (the healthy read in the pass), and then a
 * host read and a worktree find share one server and both handshake. The host
 * read is the one logged, so the record failed with a wait of a minute at every
 * pass and never doubled - the shape of the Trial's dev-8, dev-10, dev-luna6,
 * probe-28571 and mem01m8cefe-hightea records, while records whose every spawn
 * failed doubled to fifteen minutes as #37753 has them.
 */
it('keeps a record whose host read and worktree find overlap from failing at every pass', async () => {
  const root = scratch();
  const [a, tree] = ['a', 'tree'].map((name) => {
    const path = join(root, name);
    mkdirSync(path);
    return path;
  }) as [string, string];
  const listed = JSON.stringify([{ sessionId: 'in-a', cwd: a, title: 'A' }, { sessionId: 'in-tree', cwd: tree, title: 'Tree' }]);
  const log = join(root, 'requests.jsonl');
  const lines: string[] = [];
  const agent = acpAgent({
    command: process.execPath, args: [FIXTURE, '--one-initialize'], cwd: a, findFreshMs: 200,
    env: { ACP_LOG: log, ACP_LISTED: listed }, provider: 'acp-40908-pass', log: (line) => { lines.push(line); },
  });
  let clock = Date.now();
  try {
    for (let pass = 0; pass < 3; pass += 1) {
      // The next pass: past any wait a failure set, and past the rows the last pass read.
      clock += 2 * 60_000;
      vi.spyOn(Date, 'now').mockReturnValue(clock);
      await new Promise((resolve) => { setTimeout(resolve, 250); });
      // A healthy read in the pass: the listing answers.
      expect((await agent.list?.([], true))?.map((one) => one.id)).toEqual(['in-a']);
      // A session's find in its worktree reads that folder; while it is in flight a find whose id the fresh rows
      // lack reads the record's folder again: two reads, one server.
      const inTree = agent.find?.('in-tree', { workingDirectory: tree });
      await new Promise((resolve) => { setTimeout(resolve, 20); });
      await Promise.allSettled([agent.find?.('not-listed-yet'), inTree]);
      vi.restoreAllMocks();
    }
    expect(lines.filter((line) => line.includes('next spawn attempt'))).toEqual([]);
    expect(handshakesPerServer(log).every((count) => count === 1)).toBe(true);
  }
  finally {
    vi.restoreAllMocks();
  }
});

/*
 * Sharing the handshake keeps its retry: every call made while the first
 * handshake is in flight gets its one failure, and nothing holds that failure,
 * so the next call asks the server again.
 */
it('fails every caller of a refused handshake once, and asks again on the next call', async () => {
  const log = join(scratch(), 'requests.jsonl');
  const connection = connectAcp({
    command: process.execPath, args: [FIXTURE, '--fail-first-initialize'], env: { ACP_LOG: log }, handlers: { update: () => {} },
  });
  try {
    const first = await Promise.allSettled([connection.initialize(), connection.initialize()]);
    expect(first.map((one) => one.status)).toEqual(['rejected', 'rejected']);
    expect(requests(log).filter((one) => one.method === 'initialize')).toHaveLength(1);
    expect((await connection.initialize()).protocolVersion).toBe(1);
    expect(requests(log).filter((one) => one.method === 'initialize')).toHaveLength(2);
  }
  finally {
    await connection.close();
  }
});
