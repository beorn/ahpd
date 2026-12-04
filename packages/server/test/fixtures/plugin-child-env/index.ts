import { writeFileSync } from 'node:fs';
import type { PluginHost } from '@ahpd/sdk';

/**
 * A plugin that writes what the host's child environment holds of the names in
 * `PROBE_NAMES` to the file `PROBE_OUT`, as JSON.
 *
 * `host.childEnv()` is the base every agent program this host spawns starts
 * from, built from the same `childEnvPass` the host's options carry, so it is
 * what a daemon's child is handed. Written to a file because `say` masks what
 * looks like a secret.
 */

export const name = 'child-env';

export function apply(host: PluginHost): void {
  const out = process.env['PROBE_OUT'];
  if (out === undefined) throw new Error('plugin-child-env needs PROBE_OUT');
  const base = host.childEnv?.() ?? {};
  const names = (process.env['PROBE_NAMES'] ?? '').split(',').filter((one) => one !== '');
  writeFileSync(out, JSON.stringify(Object.fromEntries(names.map((one) => [one, base[one] ?? null]))));
}
