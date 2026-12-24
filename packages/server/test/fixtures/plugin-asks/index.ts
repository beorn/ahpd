import type { PluginHost } from '@ahpd/sdk';

/**
 * A fixture plugin whose manifest asks its entry for three grants.
 *
 * It registers nothing, because what these cases read is what a row, a grant
 * and an answer say about the grants it asks for. It keeps the host of its
 * latest apply on `globalThis`, so a case can connect as the plugin and read
 * what its entry's grants let it do now.
 */

export const name = 'asks';

export function apply(host: PluginHost): void {
  (globalThis as Record<string, unknown>).__pluginAsksHost = host;
}
