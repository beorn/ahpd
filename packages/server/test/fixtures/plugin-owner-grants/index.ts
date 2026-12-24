/**
 * A plugin that keeps the host's `ownerGrants` for the test that loaded it.
 *
 * The reader is left on `globalThis`, in this process's memory, so the test
 * asks it what the daemon's wiring answers about an owner.
 */

import type { Plugin, PluginHost } from '@ahpd/sdk';

export const name = 'owner-grants';

/** Where the reader is left for the test. */
interface Kept {
  __ownerGrants?: PluginHost['ownerGrants'];
}

export const apply: Plugin['apply'] = (host) => {
  (globalThis as typeof globalThis & Kept).__ownerGrants = host.ownerGrants?.bind(host);
};
