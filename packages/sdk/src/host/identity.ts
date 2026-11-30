/**
 * The identity-verifier seam (#39713, ADR-0037; used by #39908's `hab-id-token` proof).
 *
 * A host that has to know who a presented token names does not verify it here. The
 * composing layer names a module by absolute path - the shape Tribe's daemon already
 * uses (25074, `--identity-verifier`) - and this loader asks that module. The vendor
 * declares the contract and never learns the other side's types, so a token's
 * signature, claims and liveness keep one implementation and this host gets one
 * verdict kind.
 *
 * A missing file, a wrong interface number, or a module without `verifyIdentity`
 * refuses the start naming the path: a host asked to check identity and unable to
 * is a fault said now, never a silent admit. A verdict that is not `verified` is a
 * named refusal at the call, with the reason kept for the host's log.
 */
import { isAbsolute } from 'node:path';
import { pathToFileURL } from 'node:url';

/** The one interface number a verifier module declares. */
export const IDENTITY_VERIFIER_INTERFACE_VERSION = 1;

/**
 * What one token is, as the verifier answers it.
 *
 * `verified` names the actor (a seat, a service or a participant), the launch
 * (`sid`) and, when the module supplies it, the instance generation. The rest are
 * refusals: `absent` is a token that is not there, `unreadable` one that cannot be
 * parsed or checked, `contradicted` one that was checked and failed, and `undecided`
 * an instance the verifier cannot observe right now. None of the last three is a
 * removal, so a caller retries where it would not for a contradiction.
 */
export type IdentityVerdict =
  | {
      readonly result: 'verified';
      readonly actor: string;
      readonly kind?: 'service' | 'participant';
      readonly sid: string;
      readonly gen?: number;
      /** Epoch seconds; present exactly when the token is a participant's. */
      readonly exp?: number;
    }
  | { readonly result: 'absent' }
  | { readonly result: 'unreadable'; readonly reason: string }
  | { readonly result: 'contradicted'; readonly reason: string; readonly rule?: string }
  | { readonly result: 'undecided'; readonly reason: string };

/** The module a host names: one function, one verdict. */
export interface IdentityVerifier {
  verifyIdentity(token: string): Promise<IdentityVerdict>;
}

/** The bounded code a non-verified verdict answers with, or nothing when the token is verified. */
export type IdentityRefusalCode =
  | 'IDENTITY_UNVERIFIED'
  | 'IDENTITY_UNREADABLE'
  | 'IDENTITY_CONTRADICTED'
  | 'IDENTITY_UNDECIDED';

export function identityRefusal(verdict: IdentityVerdict): IdentityRefusalCode | undefined {
  switch (verdict.result) {
    case 'verified':
      return undefined;
    case 'absent':
      return 'IDENTITY_UNVERIFIED';
    case 'unreadable':
      return 'IDENTITY_UNREADABLE';
    case 'contradicted':
      return 'IDENTITY_CONTRADICTED';
    case 'undecided':
      return 'IDENTITY_UNDECIDED';
  }
}

/** A verifier module this host cannot load: the path and the fault, in the host's own words. */
export class IdentityVerifierFault extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'IdentityVerifierFault';
  }
}

/** What a loaded module must export to be one, checked before it is used. */
export function checkIdentityVerifier(loaded: unknown, file: string): IdentityVerifier {
  if (typeof loaded !== 'object' || loaded === null) {
    throw new IdentityVerifierFault(`identity verifier ${file} exports no module object`);
  }
  const version = (loaded as { IDENTITY_VERIFIER_INTERFACE?: unknown }).IDENTITY_VERIFIER_INTERFACE;
  if (version !== IDENTITY_VERIFIER_INTERFACE_VERSION) {
    throw new IdentityVerifierFault(
      `identity verifier ${file} declares interface ${String(version)}, and this host speaks ${IDENTITY_VERIFIER_INTERFACE_VERSION}`,
    );
  }
  const verify = (loaded as { verifyIdentity?: unknown }).verifyIdentity;
  if (typeof verify !== 'function') {
    throw new IdentityVerifierFault(`identity verifier ${file} exports no verifyIdentity function`);
  }
  return { verifyIdentity: (token: string) => (verify as IdentityVerifier['verifyIdentity']).call(loaded, token) };
}

/** Load the module the composing layer named. An absolute path is required: a name resolved from a cwd would change meaning. */
export async function loadIdentityVerifier(file: string): Promise<IdentityVerifier> {
  if (!isAbsolute(file)) {
    throw new IdentityVerifierFault(`identity verifier path ${file} is not absolute`);
  }
  let loaded: unknown;
  try {
    loaded = await import(pathToFileURL(file).href);
  } catch (error) {
    throw new IdentityVerifierFault(
      `identity verifier ${file} could not be loaded: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  return checkIdentityVerifier(loaded, file);
}
