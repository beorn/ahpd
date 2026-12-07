import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { coveringSelector, parseResourceSelector, resolveTarget, selectorText } from '../src/access/resourcerules.js';
import { fileUsers, reachOfCaller, resourceReach } from '../src/access/users.js';
import { createHost, ROOT } from '../src/host.js';
import { NEEDS, TARGETS } from '../src/host/gate.js';
import { fileResources } from '../src/resources/resources.js';
import { echo } from '../../../examples/echo/agent.js';
import { clearFolder } from '../../../tools/holders.ts';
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
  clearFolder(base);
});

/** A signed-in client of a file host whose directory is the users file above. */
const signedIn = async (onEvent?: (line: string, level?: string) => void, onProblem?: (line: string) => void) => {
  const users = fileUsers({ path: usersPath, paths: [base], ...(onProblem === undefined ? {} : { onProblem }) });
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

it('reads ask: before a folder or file selector, and nothing else', () => {
  expect(parseResourceSelector(`ask:folder:${open}`)).toEqual({ ok: true, selector: { kind: 'folder', realpath: resolve(open) }, ask: true });
  expect(parseResourceSelector(`ask:file:${join(open, 'inside.txt')}`))
    .toEqual({ ok: true, selector: { kind: 'file', realpath: resolve(open, 'inside.txt') }, ask: true });
  expect(parseResourceSelector(`folder:${open}`)).toEqual({ ok: true, selector: { kind: 'folder', realpath: resolve(open) }, ask: false });
  expect(parseResourceSelector(`ask:ask:folder:${open}`).ok).toBe(false);
  expect(parseResourceSelector(`ask:gap:${open}`).ok).toBe(false);
  expect(parseResourceSelector('ask:folder:').ok).toBe(false);
});

/*
 * An `ask:` rule is a question and never a bound: the reach is the folder rules
 * alone, so `resourceReach` keeps meaning what a role may touch, and
 * `asksAbout` answers "who answers" over the same resolved selectors the gate
 * enforces - a path that only looks inside, by `..` or a symlink, is not asked
 * about where it really sits outside (#39713, @cto 3437ad3c).
 */
it('keeps the ask rules out of the reach, and answers asksAbout over the same realpaths', async () => {
  writeFileSync(join(base, 'outside.txt'), 'outside');
  writeFileSync(usersPath, JSON.stringify({
    roles: { bounded: ['file:get', 'file:put', `folder:${open}`, `ask:folder:${open}`, `ask:file:${join(base, 'outside.txt')}`] },
    users: [{ id: 'ana', roles: ['bounded'] }],
  }));
  const { client, users } = await signedIn();
  const who = await users.verify(await users.mint('ana'));
  expect(who).toBeDefined();

  const reach = resourceReach(who!, 'file:get');
  expect(reach.kind).toBe('bounded');
  if (reach.kind !== 'bounded') throw new Error('unreachable');
  expect(reach.selectors.map(selectorText)).toEqual([`folder:${open}`]);

  const asked = (path: string): boolean => who?.asksAbout?.(realpathSync(path)) === true;
  expect(asked(join(open, 'inside.txt'))).toBe(true);
  expect(asked(open)).toBe(true);
  expect(asked(join(base, 'outside.txt'))).toBe(true);
  expect(asked(join(base, 'secret.txt'))).toBe(false);
  // The link looks like it sits in the granted folder; where it really is, no ask rule names it.
  expect(asked(join(open, 'escape.txt'))).toBe(false);

  // Asking never denies: what the gate allowed before an ask rule was added still reads.
  expect(await call(client, 'resourceRead', { uri: `file://${join(open, 'inside.txt')}` })).toHaveProperty('result');
});

/*
 * A selector that does not resolve is the existing broken-rule refusal, ask or
 * not: every file action of the role is refused, so no question is raised where
 * nothing could say what it covers - the refusal must not widen into an ask.
 */
it('keeps a role whose ask rule does not resolve refusing every file action, and asks about nothing', async () => {
  writeFileSync(usersPath, JSON.stringify({
    roles: { bounded: ['file:get', `folder:${open}`, `ask:folder:${join(base, 'gone')}`] },
    users: [{ id: 'ana', roles: ['bounded'] }],
  }));
  const { client, users } = await signedIn();
  const refused = await call(client, 'resourceRead', { uri: `file://${join(open, 'inside.txt')}` });
  expect(refused).toMatchObject({ code: -32009 });
  expect(String((refused as { message: string }).message)).toContain('does not resolve');
  expect(users.brokenRules()).toEqual([
    { role: 'bounded', spelled: [`folder:${open}`, `ask:folder:${join(base, 'gone')}`], problem: expect.stringContaining('does not resolve') },
  ]);
  const who = await users.verify(await users.mint('ana'));
  expect(who?.asksAbout?.(realpathSync(join(open, 'inside.txt')))).toBe(false);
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
  const { client, users } = await signedIn();
  const refused = await call(client, 'resourceRead', { uri: `file://${join(open, 'inside.txt')}` });
  expect(refused).toMatchObject({ code: -32009 });
  expect(String((refused as { message: string }).message)).toContain('does not resolve');
  // The rule the file wrote is kept and reported, so the daemon can name it at
  // start instead of leaving the operator to find it by its first refusal.
  expect(users.brokenRules()).toEqual([
    { role: 'bounded', spelled: [`folder:${join(base, 'gone')}`], problem: expect.stringContaining('does not resolve') },
  ]);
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

/*
 * Every file action a bounded role can be sent, walked from `NEEDS` itself.
 *
 * The fail-open this closes: a method naming its target under a key the gate
 * did not read was admitted, because no target was found and nothing was
 * refused. So the sweep is the requirement - a new file method cannot land
 * without either its keys in `TARGETS` or a refusal for every bounded role -
 * and it is deliberately written over the table rather than over a list a
 * person keeps in step.
 */
it('refuses every file method in NEEDS for a bounded role when the target is outside its rule', async () => {
  const { client } = await signedIn();
  const fileMethods = Object.entries(NEEDS)
    .filter(([, grant]) => String(grant).startsWith('file:'))
    .map(([method]) => method);
  expect(fileMethods.length).toBeGreaterThan(5);

  const outside = `file://${join(base, 'secret.txt')}`;
  for (const method of fileMethods) {
    // Every key any file method is known to read, all naming the same outside
    // path: a method that reads none of them is refused for that reason
    // instead, which is the same answer.
    const answered = await call(client, method, { uri: outside, source: outside, destination: outside, path: outside });
    expect({ method, code: (answered as { code?: number }).code }).toEqual({ method, code: -32009 });
  }

  // And the table is the whole of where a target is looked for: a file method
  // with no entry reaches no bounded role at all.
  for (const method of fileMethods) {
    const answered = await call(client, method, { uri: outside });
    expect((answered as { code?: number }).code).toBe(-32009);
  }
  expect(Object.keys(TARGETS).every((method) => method in NEEDS || method === 'measureWorktreeDiskUsage' || method === 'cancelWorktreeDiskUsage')).toBe(true);
});

/*
 * The answer a tool's workspace is checked against is the same one a file call
 * is, and a rule that was written down is honoured even when the role holds no
 * `file:*` grant of its own: reading it as `unbounded` handed back the whole
 * disk the rule had taken away (#39713).
 */
it('bounds a role that names a folder rule with no file grant, and still widens for a role with a file grant and none', async () => {
  writeFileSync(usersPath, JSON.stringify({
    roles: { sessioner: ['session:write', `folder:${open}`] },
    users: [{ id: 'ana', roles: ['sessioner'] }],
  }));
  const users = fileUsers({ path: usersPath });
  const who = await users.verify(await users.mint('ana'));
  const reach = reachOfCaller(who === undefined ? undefined : { principal: who }, true);
  expect(reach.kind).toBe('bounded');
  if (reach.kind !== 'bounded') throw new Error('unreachable');
  const inside = resolveTarget(join(open, 'inside.txt'));
  expect(inside.ok).toBe(true);
  if (inside.ok) expect(coveringSelector(reach.selectors, inside.value)).toBeDefined();

  // The widest role wins, as it does for a single grant: a second role with a
  // file grant and no rule leaves the person host-wide.
  await users.addRole('wide', ['file:get']);
  await users.add('bo', ['sessioner', 'wide']);
  const bo = await users.verify(await users.mint('bo'));
  expect(reachOfCaller(bo === undefined ? undefined : { principal: bo }, true)).toEqual({ kind: 'unbounded' });
});

it('refuses a person loud once the users file is deleted while the host runs, and never widens them; root still acts as the host (#41798)', async () => {
  const users = fileUsers({ path: usersPath, paths: [base] });
  const who = await users.verify(await users.mint('ana'));
  if (who === undefined) throw new Error('ana should sign in before the file goes');
  expect(reachOfCaller({ principal: who }, true).kind).toBe('bounded');
  // The file goes while the host keeps its users directory: a person met before
  // is still the principal actingFor hands back, and reads the file afresh.
  rmSync(usersPath);
  const after = reachOfCaller({ principal: who }, true);
  expect(after).toEqual({ kind: 'broken', problem: 'user ana is no longer in the users file' });
  expect(who.standing?.()).toBe(false);
  expect(who.can('file:get')).toBe(false);
  // Nobody new signs in, and nobody is answered for.
  expect(await users.principalOf?.('ana')).toBeUndefined();
  // The host's own session, a plugin's and an unowned one stay the host.
  expect(reachOfCaller({ root: true }, true)).toEqual({ kind: 'unbounded' });
});
