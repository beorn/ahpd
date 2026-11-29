import type { PluginHost } from '@ahpd/sdk';

/**
 * A plugin that says a problem while it applies, quoting the credential
 * options it was handed.
 *
 * A warning is not what the start's record keeps, but it is what a log and
 * `ahpd doctor`'s screen show, so the marked values are taken out of it too:
 * `apiKey` is `writeOnly` and `token` is `secret`.
 */

export const name = 'warns-secret';

export function apply(host: PluginHost, options: Record<string, unknown>): void {
  host.problem(`the warns fixture carries apiKey ${String(options['apiKey'])} and token ${String(options['token'])} in ${String(options['region'])}`);
}
