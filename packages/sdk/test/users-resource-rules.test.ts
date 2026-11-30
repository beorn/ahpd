import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { coveringSelector, resolveTarget, selectorText } from '../src/access/resourcerules.js';
import { fileUsers, resourceReach } from '../src/access/users.js';
import { createHost, ROOT } from '../src/host.js';
import { fileResources } from '../src/resources/resources.js';
import { echo } from '../../../examples/echo/agent.js';
import { RECORD, call, hello, signIn } from './users-gate-helpers.js';

/*
 * A role's resource half (#39713, ADR-0037): `folder:` and `file:` rules written
 * beside a role's grants in the existing users file.
 *
 * The point of the slice is that `file:get` stops being the whole disk for a
 * role that names a folder - and that a path which only *looks* inside, by
 * `..` or by a symlink, is refused for where it really resolves.
 */

let base: string;
let open: string;
let usersPath: string;
const made: ReturnType<typeof createHost>[] = [];

beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), 'ahpd-rules-'));
  open = join(base, 'open');
  mkdirSync(open);
  writeFileSync(join(open, 'inside.txt'), 'inside');
  writeFileSync(join(base, 'secret.txt'), 'outside');
  // A link that looks like it sits in the granted folder and does not.
  symlinkSync(join(base, 'secret.txt'), join(open, 'escape.txt'));
  usersPath = join(base, 'users.json');
  writeFileSync(usersPath, JSON.stringify({
    roles: { bounded: ['file:get', 'file:list', 'file:put', `folder:${open}`] },
    users: [{ id: 'ana', roles: ['bounded'] }],
  }));
});
afterEach(async () => {
  for (const one of made.splice(0)) await one.close();
  rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

/** A signed-in client of a file host whose directory is the users file above. */
const signedIn = async (onEvent?: (line: string, level?: string) => void, onProblem?: (line: string) => void) => {
  const users = fileUsers({ path: usersPath, ...(onProblem === undefined ? {} : { onProblem }) });
  const secret = await users.mint('ana');
  const host = createHost({
    path: base,
    agents: [{ ...echo({ path: base, pace: 0 }), provider: 'base', displayName: 'Base' }],
    resources: fileResources(),
    users,
    ...(onEvent === undefined ? {} : { onEvent }),
  });
  made.push(host);
  const client = host.accept({ send: () => {}, notify: () => {}, request: async () => ({}), answered: () => {}, close: () => {} });
  await hello(client);
  await signIn(client, secret);
  return { client, users };
};

it('reads inside the granted folder and refuses outside it by naming the rule and the folder', async () => {
  const { client } = await signedIn();
  expect(await call(client, 'resourceRead', { uri: `file://${join(open, 'inside.txt')}` })).toHaveProperty('result');

  const refused = await call(client, 'resourceRead', { uri: `file://${join(base, 'secret.txt')}` });
  expect(refused).toMatchObject({ code: -32009 });
  expect(String((refused as { message: string }).message)).toContain('outside');
  expect(String((refused as { message: string }).message)).toContain(`folder:${open}`);
});

it('refuses a symlink and a .. path for where they really resolve', async () => {
  const { client } = await signedIn();
  const linked = await call(client, 'resourceRead', { uri: `file://${join(open, 'escape.txt')}` });
  expect(linked).toMatchObject({ code: -32009 });
  expect(String((linked as { message: string }).message)).toContain(join(base, 'secret.txt'));

  const climbed = await call(client, 'resourceRead', { uri: `file://${join(open, '..', 'secret.txt')}` });
  expect(climbed).toMatchObject({ code: -32009 });
});

it('writes down every refusal and the allow of every write', async () => {
  const said: string[] = [];
  const { client } = await signedIn((line) => { said.push(line); });
  expect(await call(client, 'resourceWrite', {
    uri: `file://${join(open, 'new.txt')}`, data: 'written', encoding: 'utf-8',
  })).toHaveProperty('result');
  await call(client, 'resourceWrite', { uri: `file://${join(base, 'nope.txt')}`, data: 'x', encoding: 'utf-8' });

  expect(said.some((one) => one.includes('access allow') && one.includes('action=file:put') && one.includes(join(open, 'new.txt')))).toBe(true);
  expect(said.some((one) => one.includes('access deny') && one.includes('action=file:put') && one.includes(join(base, 'nope.txt')) && one.includes(`rule=folder:${open}`))).toBe(true);
});

it('lists the reach from the same rules, and the listing agrees with enforcement', async () => {
  const { client, users } = await signedIn();
  const who = await users.verify(await users.mint('ana').then((again) => again));
  expect(who).toBeDefined();
  const reach = resourceReach(who!, 'file:get' as const);
  expect(reach.kind).toBe('bounded');
  if (reach.kind !== 'bounded') throw new Error('unreachable');

  const sample = [join(open, 'inside.txt'), join(open, 'new.txt'), join(base, 'secret.txt'), join(open, 'escape.txt'), join(open, 'deeper/one.txt')];
  for (const path of sample) {
    const resolved = resolveTarget(path);
    expect(resolved.ok).toBe(true);
    if (!resolved.ok) continue;
    const listed = coveringSelector(reach.selectors, resolved.value) !== undefined;
    const answered = await call(client, 'resourceRead', { uri: `file://${path}` });
    // The gate's own refusal is -32009. Anything else - a read, or the
    // resource's NOT_FOUND for a path that is not there - got past it.
    const enforced = (answered as { code?: number }).code !== -32009;
    expect({ path, listed }).toEqual({ path, listed: enforced });
  }
  expect(reach.selectors.map(selectorText)).toEqual([`folder:${open}`]);
});

it('refuses every file action of a role whose rule does not resolve, rather than widening it', async () => {
  writeFileSync(usersPath, JSON.stringify({
    roles: { bounded: ['file:get', `folder:${join(base, 'gone')}`] },
    users: [{ id: 'ana', roles: ['bounded'] }],
  }));
  const { client } = await signedIn();
  const refused = await call(client, 'resourceRead', { uri: `file://${join(open, 'inside.txt')}` });
  expect(refused).toMatchObject({ code: -32009 });
  expect(String((refused as { message: string }).message)).toContain('does not resolve');
});

it('leaves a role with no rule host-wide, and says so once', async () => {
  writeFileSync(usersPath, JSON.stringify({
    roles: { wide: ['file:get'] },
    users: [{ id: 'ana', roles: ['wide'] }],
  }));
  const said: string[] = [];
  const { client } = await signedIn(undefined, (line) => { said.push(line); });
  expect(await call(client, 'resourceRead', { uri: `file://${join(base, 'secret.txt')}` })).toHaveProperty('result');
  expect(said.filter((one) => one.includes('no folder or file rule is declared')).length).toBe(1);
});
