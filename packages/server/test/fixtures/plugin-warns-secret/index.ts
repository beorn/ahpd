import type { PluginHost } from '@ahpd/sdk';

/**
 * A plugin that says a problem and logs a line while it applies, quoting the
 * credential options it was handed.
 *
 * A warning is not what the start's record keeps, but it reaches the log and
 * `ahpd doctor`'s screen, and a plugin's own log line reaches the daemon's log:
 * `apiKey` is `writeOnly` and `token` is `secret`, so both are masked at every
 * level.
 */

export const name = 'warns-secret';

export function apply(host: PluginHost, options: Record<string, unknown>): void {
  host.problem(`the warns fixture carries apiKey ${String(options['apiKey'])} and token ${String(options['token'])} in ${String(options['region'])}`);
  host.log(`the warns fixture logged apiKey ${String(options['apiKey'])} and token ${String(options['token'])} in ${String(options['region'])}`);
}
