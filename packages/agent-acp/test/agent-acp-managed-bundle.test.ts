// @failure A held managed Codex record launches an obsolete bundle, or a custom path is substituted.
// @level unit
// @consumer ACP local session opening
// @testonly none
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { resolveManagedBundleSpawn } from '../src/session/managed-bundle.js';
import { clearFolder } from '../../../tools/holders.js';

const adapter = 'node_modules/@agentclientprotocol/codex-acp/dist/index.js';
const shim = 'lib/ahpd-trial/node_modules/.bin/codex-acp';
const folders: string[] = [];

afterEach(() => {
  for (const folder of folders.splice(0)) clearFolder(folder);
});

function bundle(store: string, hash: string, source: string) {
  const version = `0.16.0-rc.2-source.${source}`;
  const root = join(store, `${hash.repeat(32)}-ahpd-trial-${version}`);
  const prepared = join(store, `${hash.repeat(32)}-hh-ahpd-trial-node-modules-${version}`);
  const script = join(prepared, adapter);
  mkdirSync(dirname(script), { recursive: true });
  writeFileSync(script, '');
  mkdirSync(dirname(join(root, shim)), { recursive: true });
  symlinkSync(script, join(root, shim));
  return { root, script, command: join(root, shim), pluginRoot: join(root, 'lib/ahpd-trial') };
}

it('uses the current managed command and each matching argv entry without editing the held launch', () => {
  const store = mkdtempSync(join(tmpdir(), 'ahpd-managed-bundle-'));
  folders.push(store);
  const old = bundle(store, '1', 'aaaaaaaa');
  const next = bundle(store, '2', 'bbbbbbbb');
  const interpreter = join(store, `${'3'.repeat(32)}-nodejs-22.23.5/bin/node`);
  const args = Object.freeze(['--env-file=/state/seat.env', old.script, '--quiet', old.command]);
  const held = Object.freeze({ command: interpreter, args });
  const swaps: [string, string][] = [];
  const rewritten = resolveManagedBundleSpawn(held, next.pluginRoot, (before, after) => swaps.push([before, after]), store);
  expect(rewritten).toEqual({ command: interpreter, args: [args[0], next.script, args[2], next.command] });
  expect(held).toEqual({ command: interpreter, args: [args[0], old.script, args[2], old.command] });
  expect(swaps).toEqual([[old.script, next.script], [old.command, next.command]]);
  expect(resolveManagedBundleSpawn({ command: old.command }, next.pluginRoot, () => {}, store)).toEqual({ command: next.command });
});

it('leaves user paths, other layouts, missing counterparts and escaped links untouched', () => {
  const store = mkdtempSync(join(tmpdir(), 'ahpd-managed-bundle-'));
  folders.push(store);
  const old = bundle(store, '1', 'aaaaaaaa');
  const next = bundle(store, '2', 'bbbbbbbb');
  const custom = join(store, `${'3'.repeat(32)}-custom-codex`, adapter);
  const outside = join(store, '..', 'custom-codex');
  const missing = join(old.root, 'different.js');
  const escaped = join(old.root, 'escape.js');
  const wrong = join(old.root, 'wrong.js');
  mkdirSync(dirname(custom), { recursive: true });
  writeFileSync(custom, '');
  writeFileSync(missing, '');
  symlinkSync(custom, escaped);
  symlinkSync(next.script, join(next.root, 'escape.js'));
  symlinkSync(missing, wrong);
  writeFileSync(join(next.root, 'wrong.js'), '');
  const held = { command: custom, args: [outside, missing, escaped, wrong, dirname(old.command), next.script,
    `${old.root}/../${old.root.split('/').at(-1)}/different.js`] };
  expect(resolveManagedBundleSpawn(held, next.pluginRoot, () => { throw new Error('unexpected replacement'); }, store)).toBe(held);
});
