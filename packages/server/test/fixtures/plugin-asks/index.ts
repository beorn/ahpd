import type { PluginHost } from '@ahpd/sdk';

/**
 * A fixture plugin whose manifest asks its entry for three grants.
 *
 * It registers nothing, because what these cases read is what a row, a grant
 * and an answer say about the grants it asks for.
 */

export const name = 'asks';

export function apply(_host: PluginHost): void {}
