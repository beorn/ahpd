/**
 * @failure Vitest exits while an adopted test grandchild, its scratch, or its home remains.
 * @level l3
 * @consumer The fork's test commands on the shared /hh host.
 * @testonly none
 */
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

const launcher = fileURLToPath(new URL('./test-run.mjs', import.meta.url));
const setup = fileURLToPath(new URL('./test-tmpdir.ts', import.meta.url));
// Inhab owns the actual process tree on the shared host. Standalone and CI use their own runner.
const sharedLinux = process.platform === 'linux' && launcher.startsWith('/hh/');

function identity(pid: number): string | undefined {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
    return stat.slice(stat.lastIndexOf(')') + 2).split(' ')[19];
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    return undefined;
  }
}

it.runIf(sharedLinux).each([
  ['success', 0], ['error', 1], ['SIGINT', 130], ['SIGTERM', 143],
] as const)('cleans the owned test process tree after %s', async (mode, status) => {
  const fixture = mkdtempSync(join(tmpdir(), 'ahpd-test-tree-fixture-'));
  const mark = join(fixture, 'grandchild.json');
  const ready = join(fixture, 'ready');
  const release = join(fixture, 'release');
  const settings = join(fixture, 'vitest.config.mjs');
  const grandchild = `
    const fs = require('node:fs');
    const stat = fs.readFileSync('/proc/self/stat', 'utf8');
    const mark = process.env.TEST_GRANDCHILD;
    fs.writeFileSync(mark + '.new', JSON.stringify({
      pid: process.pid, birth: stat.slice(stat.lastIndexOf(')') + 2).split(' ')[19],
      scratch: process.env.TMPDIR, home: process.env.HOME,
    }));
    fs.renameSync(mark + '.new', mark);
    process.on('SIGTERM', () => {});
    setInterval(() => {}, 1000);
    setTimeout(() => process.exit(0), 20000).unref();
  `;
  const parent = `
    const child = require('node:child_process').spawn(process.execPath,
      ['-e', ${JSON.stringify(grandchild)}], { detached: true, stdio: 'ignore', cwd: process.env.TMPDIR });
    child.unref();
  `;
  writeFileSync(settings, `export default { test: { globals: true, globalSetup: [${JSON.stringify(setup)}] } };`);
  writeFileSync(join(fixture, 'child.test.mjs'), `
    import { spawn } from 'node:child_process';
    import { once } from 'node:events';
    import { existsSync, writeFileSync } from 'node:fs';
    import { setTimeout as delay } from 'node:timers/promises';
    it('leaves a detached child with no living parent', async () => {
      await once(spawn(process.execPath, ['-e', ${JSON.stringify(parent)}], { stdio: 'ignore' }), 'exit');
      for (let i = 0; i < 100 && !existsSync(process.env.TEST_GRANDCHILD); i++) await delay(10);
      if (!existsSync(process.env.TEST_GRANDCHILD)) throw new Error('grandchild did not publish its identity');
      writeFileSync(process.env.TEST_READY, '');
      for (let i = 0; i < 400 && !existsSync(process.env.TEST_RELEASE); i++) await delay(10);
      if (!existsSync(process.env.TEST_RELEASE)) throw new Error('test controller did not release the fixture');
      if (process.env.TEST_EXIT === 'error') throw new Error('deliberate test failure');
    });
  `);
  const sibling = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 20000)'], { stdio: 'ignore' });
  const runner = spawn(process.execPath, [launcher, '--config', settings, '--root', fixture, '--maxWorkers', '1'], {
    env: { ...process.env, TEST_GRANDCHILD: mark, TEST_READY: ready, TEST_RELEASE: release, TEST_EXIT: mode },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const siblingExit = once(sibling, 'exit');
  const runnerExit = once(runner, 'exit');
  let output = '';
  for (const stream of [runner.stdout, runner.stderr]) stream?.on('data', (chunk) => { output += String(chunk); });
  let witness: { pid: number, birth: string, scratch: string, home: string } | undefined;
  try {
    for (let i = 0; i < 500 && !existsSync(ready) && runner.exitCode === null; i++) await delay(10);
    if (existsSync(mark)) witness = JSON.parse(readFileSync(mark, 'utf8')) as typeof witness;
    expect(existsSync(ready), output).toBe(true);
    if (witness === undefined) throw new Error('Missing grandchild witness');
    expect(identity(witness.pid)).toBe(witness.birth);
    if (mode === 'SIGINT' || mode === 'SIGTERM') runner.kill(mode);
    else writeFileSync(release, '');
    expect(await runnerExit, output).toEqual([status, null]);
    expect(identity(witness.pid)).toBeUndefined();
    expect(existsSync(witness.scratch)).toBe(false);
    expect(witness.home).not.toBe(process.env.HOME);
    expect(existsSync(witness.home)).toBe(false);
    expect(sibling.exitCode).toBeNull();
    expect(sibling.signalCode).toBeNull();
  } finally {
    if (runner.exitCode === null && runner.signalCode === null) runner.kill('SIGTERM');
    await runnerExit;
    if (witness !== undefined && identity(witness.pid) === witness.birth) process.kill(witness.pid, 'SIGKILL');
    sibling.kill('SIGTERM');
    await siblingExit;
    rmSync(fixture, { recursive: true, force: true });
  }
}, 15000);
