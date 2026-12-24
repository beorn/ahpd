import type { PluginHost } from '@ahpd/sdk';

/**
 * A fixture plugin that holds a port, so the daemon cannot reload it.
 *
 * The port is a command parser that reads no line, the smallest port there
 * is. It keeps its host on `globalThis`, so a case can connect as the plugin
 * and read that a revoked grant still works here until the daemon restarts.
 */

export const name = 'port-asks';

export function apply(host: PluginHost): void {
  host.registerCommandParser(() => undefined);
  (globalThis as Record<string, unknown>).__pluginPortAsksHost = host;
}
