/**
 * @failure a host asked to verify identity admits a token when the named module is missing, wrong-versioned, or answers
 *   anything other than `verified`; or the loader resolves a relative path against whatever cwd it was started in.
 * @level l1
 * @consumer #39908 (@cto 78c91ba9) hab-id-token proof; #39713 / ADR-0037.
 * @testonly none
 */
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  IDENTITY_VERIFIER_INTERFACE_VERSION,
  IdentityVerifierFault,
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
    await expect(loadIdentityVerifier(join(directory, 'missing.mjs'))).rejects.toThrow('could not be loaded');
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
});
