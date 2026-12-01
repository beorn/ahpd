/**
 * First startup import: take custody before the command registry or plugins
 * evaluate. This path never enters the vault, agent records or ambient child
 * environment. Only pluginHost's literal binding grant exposes the callback.
 */
const file = process.env['AHPD_SERVICE_TOKEN_FILE'];
const tokenFile = process.env['HAB_ID_TOKEN_FILE'];
const bearer = process.env['HAB_ID_TOKEN'];
delete process.env['AHPD_SERVICE_TOKEN_FILE'];
delete process.env['HAB_ID_TOKEN_FILE'];
delete process.env['HAB_ID_TOKEN'];

import { readFileSync } from 'node:fs';

/** The native host callback; unavailable startup custody is a named failure. */
export const serviceIdentityEnvironment = (): Readonly<{ HAB_ID_TOKEN_FILE: string }> => {
  if (!file) throw new Error('SERVICE_IDENTITY_UNAVAILABLE: no private service identity FILE pointer at startup');
  return Object.freeze({ HAB_ID_TOKEN_FILE: file });
};

/**
 * The identity this process was started with, kept past the scrub above for the one path that must vouch for a
 * child: `ahpd secrets exec`'s mint asks hab to prove the caller's resident identity (#39156 B), and hab's parent
 * selector reads exactly these names. Nothing else in this process is handed them; the wrapper's own child still
 * gets only a minted token file when it names a child.
 */
export const residentIdentity = (): Readonly<{ HAB_ID_TOKEN?: string; HAB_ID_TOKEN_FILE?: string; AHPD_SERVICE_TOKEN_FILE?: string }> =>
  Object.freeze({
    ...(bearer === undefined ? {} : { HAB_ID_TOKEN: bearer }),
    ...(tokenFile === undefined ? {} : { HAB_ID_TOKEN_FILE: tokenFile }),
    ...(file === undefined ? {} : { AHPD_SERVICE_TOKEN_FILE: file }),
  });

/**
 * The token this process was launched with: the 0600 file first, then the legacy value, as every reader does.
 *
 * Exposed to this package only, for the one caller that must NAME the identity rather than hand it on (#39713);
 * it never reaches the vault, a record, or a child's environment.
 */
export const residentHabToken = (): string | undefined => {
  if (tokenFile !== undefined && tokenFile !== '') {
    try {
      const said = readFileSync(tokenFile, 'utf8').trim();
      if (said !== '') return said;
    } catch (error) {
      throw new Error(`HAB_ID_TOKEN_FILE ${tokenFile} cannot be read (${error instanceof Error ? error.message : String(error)}), so the identity this process runs as cannot be named`);
    }
  }
  return bearer === undefined || bearer === '' ? undefined : bearer;
};

