/*
 * A session's folder under the daemon's defaults: no snapshot of it is taken,
 * so no git that reads its files for one runs there. The same session on a
 * daemon asked for `git` is the control, which shows the log would name one.
 */
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { uriOf } from '@ahpd/sdk';
import { gitSync } from '../../../tools/git.ts';
import { posix } from '../../../tools/posix.ts';
import { WAIT_MS } from '../../../tools/wait.ts';
import { INITIALIZE, home, rpc, supervised } from './cli.js';

/** The subcommands a snapshot, or a count of what changed since one, is made of. */
const SNAPSHOT = new Set(['add', 'write-tree', 'commit-tree', 'diff', 'update-ref']);

/** Each git subcommand a session ran in its folder, from its start until its first turn had ended. */
const ranFor = async (args: string[]): Promise<Set<string>> => {
  const bin = join(home, 'bin');
  const log = join(home, 'git.log');
  const repo = join(home, 'repo');
  mkdirSync(bin);
  mkdirSync(repo);
  const real = process.env['PATH'] ?? '';
  writeFileSync(log, '');
  // Its own argv on one line, then the real git, found without this folder.
  writeFileSync(join(bin, 'git'), `#!/bin/sh\nprintf '%s\\n' "$*" >> "${log}"\nPATH="${real}" exec git "$@"\n`);
  chmodSync(join(bin, 'git'), 0o755);
  gitSync(['init', '-q', '-b', 'main', repo]);
  writeFileSync(join(repo, 'a.txt'), 'one\n');
  gitSync(['-C', repo, 'add', '-A']);
  gitSync(['-C', repo, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-q', '-m', 'one']);
  const daemon = await supervised(['--path', home, ...args], { PATH: `${bin}:${real}` });
  const session = 'ahp-session:/one';
  const ask = async (...calls: { method: string; params: unknown }[]): Promise<unknown> => (await rpc(daemon.url, [INITIALIZE, ...calls])).at(-1);
  const { snapshot } = await ask(
    { method: 'createSession', params: { channel: session, provider: 'echo', workingDirectories: [uriOf(repo)] } },
    { method: 'subscribe', params: { channel: session } },
  ) as { snapshot: { state: { defaultChat: string } } };
  const chat = snapshot.state.defaultChat;
  const turns = async (): Promise<number> => (await ask({ method: 'subscribe', params: { channel: chat } }) as {
    snapshot: { state: { turns: unknown[] } };
  }).snapshot.state.turns.length;
  await ask({
    method: 'dispatchAction',
    params: { channel: chat, clientSeq: 0, action: { type: 'chat/turnStarted', turnId: 't1', startedAt: new Date().toISOString(), message: { text: 'hello', origin: { kind: 'user' } } } },
  });
  for (const until = Date.now() + WAIT_MS; await turns() === 0;) {
    if (Date.now() > until) throw new Error(`the turn did not end:\n${daemon.said()}`);
    await new Promise((wait) => { setTimeout(wait, 50); });
  }
  // The end of a turn is told before what follows it is done, so the daemon is stopped, which waits for its gits.
  process.kill(daemon.pid, 'SIGTERM');
  await daemon.ended;
  return new Set(readFileSync(log, 'utf8').split('\n').filter((line) => line.includes(` -C ${repo} `))
    .map((line) => line.split(` -C ${repo} `)[1]?.split(' ')[0] ?? ''));
};

it.skipIf(!posix)('takes no snapshot of a session\'s folder unless asked for git', async () => {
  const ran = await ranFor([]);
  // The branch line is still read, so the log is not empty for another reason.
  expect(ran).toContain('status');
  expect([...ran].filter((one) => SNAPSHOT.has(one))).toEqual([]);
});

it.skipIf(!posix)('takes one with sessionChanges git', async () => {
  const ran = await ranFor(['--session-changes', 'git']);
  expect(ran).toContain('add');
  expect(ran).toContain('write-tree');
});
