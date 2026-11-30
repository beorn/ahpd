/**
 * @failure a users file that names fleet seats maps a verified seat to no member, to more than one, to a person's
 *   record, or to a member that another seat already speaks as; or a verified seat the file does not name is shown to
 *   an issuer, or signs in while its seat line is gone.
 * @level l1
 * @consumer #39908 (@cto e0b56247 condition 5) seat-to-member binding; #39713 / ADR-0037.
 * @testonly none
 */
import { createHash } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { fileUsers } from '../src/access/users.js';
import type { IdentityVerdict } from '../src/host/identity.js';
import { clearFolder } from '../../../tools/holders.ts';

let root: string;
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'ahpd-users-seats-')); });
afterEach(() => { clearFolder(root); });

function usersFile(name: string, body: unknown): string {
  const file = join(root, name);
  writeFileSync(file, JSON.stringify(body));
  return file;
}

const verified = (actor: string): IdentityVerdict => ({ result: 'verified', actor, sid: 'launch-1' });

const SEATS = {
  roles: { member: ['session:read'] },
  users: [],
  seats: [{ seat: '@chief/chat', member: 'mem_chief_chat', roles: ['member'] }],
};

it('a verified seat signs in as itself, carries its one member, and reaches only the roles the file gives it', async () => {
  const users = fileUsers({
    path: usersFile('seats.json', SEATS),
    identityVerifier: { verifyIdentity: async () => verified('@chief/chat') },
  });
  const who = await users.verify('hab-token');
  expect(who?.id).toBe('@chief/chat');
  expect(who?.seat).toEqual({ member: 'mem_chief_chat', proof: 'hab-id-token' });
  expect(who?.can('session:read')).toBe(true);
  expect(who?.can('file:write')).toBe(false);
  expect(who?.standing?.()).toBe(true);
});

it('a verified actor the file does not name is nobody, and never reaches an issuer', async () => {
  let asked = 0;
  const users = fileUsers({
    path: usersFile('seats-other.json', SEATS),
    identityVerifier: { verifyIdentity: async () => verified('@someone/else') },
    issuerFor: () => {
      asked += 1;
      return undefined;
    },
  });
  expect(await users.verify('hab-token')).toBeUndefined();
  expect(asked).toBe(0);
});

it('a seat line taken away stands for nobody on the next question', async () => {
  const file = usersFile('seats-live.json', SEATS);
  const users = fileUsers({ path: file, identityVerifier: { verifyIdentity: async () => verified('@chief/chat') } });
  const who = await users.verify('hab-token');
  expect(who?.standing?.()).toBe(true);
  writeFileSync(file, JSON.stringify({ ...SEATS, seats: [] }));
  expect(who?.standing?.()).toBe(false);
  expect(who?.can('session:read')).toBe(false);
});

it('a token the verifier does not verify still reaches a person\'s own record, so one host can serve both', async () => {
  const token = 'a-person-token';
  const tokenHash = `sha256:${createHash('sha256').update(token, 'utf8').digest('hex')}`;
  const users = fileUsers({
    path: usersFile('both.json', { ...SEATS, users: [{ id: 'ana', roles: ['member'], token: tokenHash }] }),
    identityVerifier: { verifyIdentity: async () => ({ result: 'absent' }) },
  });
  const person = await users.verify(token);
  expect(person?.id).toBe('ana');
  expect(person?.seat).toBeUndefined();
  expect(person?.can('session:read')).toBe(true);
});

it('a seat whose member changes, or whose member a second seat claims, stands for nobody', async () => {
  const file = usersFile('seats-moved.json', SEATS);
  const users = fileUsers({ path: file, identityVerifier: { verifyIdentity: async () => verified('@chief/chat') } });
  const who = await users.verify('hab-token');
  expect(who?.standing?.()).toBe(true);
  writeFileSync(file, JSON.stringify({ ...SEATS, seats: [{ seat: '@chief/chat', member: 'mem_other' }] }));
  expect(who?.standing?.()).toBe(false);
  writeFileSync(file, JSON.stringify({
    ...SEATS,
    seats: [{ seat: '@chief/chat', member: 'mem_chief_chat' }, { seat: '@chief/other', member: 'mem_chief_chat' }],
  }));
  expect(who?.standing?.()).toBe(false);
  expect(who?.can('session:read')).toBe(false);
});
