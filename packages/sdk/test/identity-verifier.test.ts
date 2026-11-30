/**
 * @failure a host asked to verify identity admits a token when the named module is missing, wrong-versioned, or answers
 *   anything other than `verified`; or the loader resolves a relative path against whatever cwd it was started in.
 * @level l1
 * @consumer #39908 (@cto 78c91ba9) hab-id-token proof; #39713 / ADR-0037.
 * @testonly none
 */
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  IDENTITY_VERIFIER_INTERFACE_VERSION,
  IDENTITY_GATES,
  IdentityVerifierFault,
  identify,
  identityRefusal,
  loadIdentityVerifier,
  type IdentityVerdict,
} from '../src/host/identity.js';

const directory = mkdtempSync(join(tmpdir(), 'ahpd-identity-'));

function moduleFile(name: string, body: string): string {
  const file = join(directory, name);
  writeFileSync(file, body);
  return file;
}

const VERIFIED: IdentityVerdict = { result: 'verified', actor: '@chief/chat', sid: 'launch-1', gen: 3 };
const ABSENT: IdentityVerdict = { result: 'absent' };
const UNREADABLE: IdentityVerdict = { result: 'unreadable', reason: 'not a JWT' };
const CONTRADICTED: IdentityVerdict = { result: 'contradicted', reason: 'key rotated', rule: 'aud-is-own-habitat' };
const UNDECIDED: IdentityVerdict = { result: 'undecided', reason: 'instance not observable' };

describe('#39908 identity verifier seam', () => {
  it('loads a module that declares the interface and answers its verdict for the token', async () => {
    const file = moduleFile('good.mjs',
      `export const IDENTITY_VERIFIER_INTERFACE = ${IDENTITY_VERIFIER_INTERFACE_VERSION};
       export const verifyIdentity = async (token) => token === 'good' ? ${JSON.stringify(VERIFIED)} : ${JSON.stringify(ABSENT)};`);
    const verifier = await loadIdentityVerifier(file);
    expect(await verifier.verifyIdentity('good')).toEqual(VERIFIED);
    expect(await verifier.verifyIdentity('other')).toEqual(ABSENT);
  });

  it('refuses a module with the wrong interface number, a missing function, or no module at all', async () => {
    const wrong = moduleFile('wrong.mjs', `export const IDENTITY_VERIFIER_INTERFACE = 2; export const verifyIdentity = async () => ({ result: 'absent' });`);
    await expect(loadIdentityVerifier(wrong)).rejects.toThrow(IdentityVerifierFault);
    await expect(loadIdentityVerifier(wrong)).rejects.toThrow('interface 2');
    const bare = moduleFile('bare.mjs', `export const IDENTITY_VERIFIER_INTERFACE = ${IDENTITY_VERIFIER_INTERFACE_VERSION};`);
    await expect(loadIdentityVerifier(bare)).rejects.toThrow('no verifyIdentity');
    await expect(loadIdentityVerifier(join(directory, 'missing.mjs'))).rejects.toThrow('cannot be inspected');
  });

  it('refuses a relative path, so a verifier never means whatever cwd the host started in', async () => {
    await expect(loadIdentityVerifier('tools/verifier.mjs')).rejects.toThrow('not absolute');
  });

  it('names every non-verified verdict and admits none of them', () => {
    expect(identityRefusal(VERIFIED)).toBeUndefined();
    expect(identityRefusal(ABSENT)).toBe('IDENTITY_UNVERIFIED');
    expect(identityRefusal(UNREADABLE)).toBe('IDENTITY_UNREADABLE');
    expect(identityRefusal(CONTRADICTED)).toBe('IDENTITY_CONTRADICTED');
    expect(identityRefusal(UNDECIDED)).toBe('IDENTITY_UNDECIDED');
  });

  it('refuses a module or its directory that another user may write, naming the path and mode', async () => {
    const loose = moduleFile('loose.mjs',
      `export const IDENTITY_VERIFIER_INTERFACE = ${IDENTITY_VERIFIER_INTERFACE_VERSION}; export const verifyIdentity = async () => ({ result: 'absent' });`);
    chmodSync(loose, 0o666);
    await expect(loadIdentityVerifier(loose)).rejects.toThrow('writable by others');
    await expect(loadIdentityVerifier(loose)).rejects.toThrow('0666');
    chmodSync(loose, 0o600);
    const open = join(directory, 'open-dir');
    mkdirSync(open, { mode: 0o777 });
    chmodSync(open, 0o777);
    const inside = join(open, 'v.mjs');
    writeFileSync(inside, `export const IDENTITY_VERIFIER_INTERFACE = ${IDENTITY_VERIFIER_INTERFACE_VERSION}; export const verifyIdentity = async () => ({ result: 'absent' });`, { mode: 0o600 });
    chmodSync(inside, 0o600);
    await expect(loadIdentityVerifier(inside)).rejects.toThrow('writable by others');
  });

  it('answers every verdict with its gate, and a throwing verifier is a named refusal, never an admit', async () => {
    const verifier = { verifyIdentity: async (token: string) => {
      if (token === 'boom') throw new Error('key unreadable');
      return token === 'good' ? VERIFIED : ABSENT;
    } };
    const verified = await identify(verifier, 'good');
    expect(verified.ok).toBe(true);
    const absent = await identify(verifier, 'other');
    expect(absent).toMatchObject({ ok: false, code: 'IDENTITY_UNVERIFIED', gate: IDENTITY_GATES.IDENTITY_UNVERIFIED });
    const fault = await identify(verifier, 'boom');
    expect(fault).toMatchObject({ ok: false, code: 'IDENTITY_VERIFIER_FAULT', gate: IDENTITY_GATES.IDENTITY_VERIFIER_FAULT });
    expect(IDENTITY_GATES.IDENTITY_CONTRADICTED).toBe('@gate/identity-token-contradicted');
    expect(IDENTITY_GATES.IDENTITY_UNDECIDED).toBe('@gate/identity-undecided');
  });
});
