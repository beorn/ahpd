import { mkdirSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { refusesWriteIn } from '../../sdk/src/host/folderlimit.js';
import type { Bag, Start } from '../../sdk/src/types/index.js';
import { driveCall, opened, root, settled } from './fake-pi.js';
import { posix } from '../../../tools/posix.ts';

/*
 * A session held to a folder, a manager bot's talk, on pi.
 *
 * The host hands `Start.refusesWrite`, and `decide` asks it before the mode or
 * the operator's rule: a write or an edit of a path out of the folder is
 * refused in every mode, with the host's sentence. The fake pi in
 * `fake-pi.ts` drives one call through the session's hook as pi would.
 */

/** What the session did with one call: ran it, put it to a person, or refused it with a reason. */
async function verdict(mode: string, toolName: string, input: Bag, held = true): Promise<'run' | 'ask' | { refused: string }> {
  const folder = join(root, 'bot');
  mkdirSync(folder, { recursive: true });
  const { session, pi } = opened({
    workingDirectory: folder,
    settings: { permissionMode: mode },
    ...(held ? { refusesWrite: (path: string) => refusesWriteIn(folder, path) } : {}),
  } as Partial<Start>);
  pi.hold();
  session.sendMessage('t1', 'hello');
  await settled();
  let resolved = false;
  let answer: Bag | undefined;
  void driveCall(pi, 'c1', toolName, input).then((result) => { resolved = true; answer = result; });
  await settled();
  if (resolved) {
    session.close();
    return answer === undefined ? 'run' : { refused: String(answer.reason ?? '') };
  }
  session.confirm('c1', false);
  await settled();
  session.close();
  return 'ask';
}

const MODES = ['default', 'acceptEdits', 'auto', 'bypassPermissions', 'dontAsk', 'plan'];

it.each(MODES)('refuses a write or an edit out of the folder in %s', async (mode) => {
  const outside = join(root, 'project', 'a.ts');
  for (const tool of ['write', 'edit']) {
    const answer = await verdict(mode, tool, { path: outside, content: 'x' });
    expect([mode, tool, answer]).toEqual([mode, tool, { refused: expect.stringContaining('writes only in') }]);
  }
  expect(await verdict(mode, 'write', { path: join(root, 'bot', '..', 'project', 'b.ts'), content: 'x' }))
    .toEqual({ refused: expect.stringContaining('writes only in') });
  expect(await verdict(mode, 'write', { path: '../project/c.ts', content: 'x' }))
    .toEqual({ refused: expect.stringContaining('writes only in') });
});

it('runs a write inside the folder as its mode says', async () => {
  expect(await verdict('bypassPermissions', 'write', { path: join(root, 'bot', 'notes.md'), content: 'x' })).toBe('run');
  expect(await verdict('auto', 'edit', { path: 'notes.md', oldText: 'a', newText: 'b' })).toBe('run');
  expect(await verdict('default', 'write', { path: join(root, 'bot', 'notes.md'), content: 'x' })).toBe('ask');
});

it('lets a read out of the folder through', async () => {
  expect(await verdict('bypassPermissions', 'read', { path: join(root, 'project', 'a.ts') })).toBe('run');
});

// A directory link needs a privilege on Windows that a test run may not hold.
it.skipIf(!posix)('refuses a write through a link that leaves the folder', async () => {
  mkdirSync(join(root, 'project'), { recursive: true });
  mkdirSync(join(root, 'bot'), { recursive: true });
  symlinkSync(join(root, 'project'), join(root, 'bot', 'out'), 'dir');
  expect(await verdict('bypassPermissions', 'write', { path: join(root, 'bot', 'out', 'a.ts'), content: 'x' }))
    .toEqual({ refused: expect.stringContaining('writes only in') });
});

it('leaves a session that is not held to a folder to its mode', async () => {
  expect(await verdict('bypassPermissions', 'write', { path: join(root, 'project', 'a.ts'), content: 'x' }, false)).toBe('run');
});
