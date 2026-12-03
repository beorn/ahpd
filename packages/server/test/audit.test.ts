/*
 * `ahpd audit`: the access decisions the daemon wrote, read back by actor and
 * by resource (#39713, ADR-0037).
 *
 * The log is a temporary `daemon.log` and its rotated `daemon.log.1` under this
 * case's own `XDG_CONFIG_HOME`, so no case reads the log of whoever runs the
 * suite and no daemon is needed: the lines outlive the process that wrote them.
 */

import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Program } from '@cofold/terminal';
import { resolveTarget } from '@ahpd/sdk';
import { programGlobals } from '../src/commands/options.js';
import { cliRegistry } from '../src/commands/registry.js';
import { timeOf } from '../src/logline.js';
import { clearFolder } from '../../../tools/holders.ts';

let home: string;
let log: string;
let rotated: string;
let had: string | undefined;

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'ahpd-audit-'));
  had = process.env.XDG_CONFIG_HOME;
  process.env.XDG_CONFIG_HOME = home;
  mkdirSync(join(home, 'ahpd'), { recursive: true });
  log = join(home, 'ahpd', 'daemon.log');
  rotated = `${log}.1`;
});

afterEach(() => {
  if (had === undefined) delete process.env.XDG_CONFIG_HOME; else process.env.XDG_CONFIG_HOME = had;
  clearFolder(home);
});

/** One stamped line, as the daemon's own writer puts it in the log. */
const stamped = (decision: 'allow' | 'deny', fields: string, at: Date = new Date()): string =>
  `${timeOf(at, 'utc')} [${decision === 'allow' ? 'info' : 'warning'}] access ${decision} ${fields}`;

const ALLOW = 'access allow actor=ana action=file:put resource=/srv/project/a.txt rule=folder:/srv/project';
const DENY = 'access deny actor=bo tool=peek resource=/srv/secret.txt rule=folder:/srv/project reason=outside-rule';

/** What one run said, split as a person and a pipe see it. */
const run = async (words: string[]): Promise<{ code: number; stdout: string; stderr: string }> => {
  let stdout = '';
  let stderr = '';
  const program = new Program({
    name: 'ahpd',
    version: '0.0.0',
    registry: cliRegistry(),
    globals: programGlobals,
    io: { out: (text) => { stdout += text; }, err: (text) => { stderr += text; } },
  });
  return { code: await program.run(words), stdout, stderr };
};

describe('ahpd audit reads the daemon log', () => {
  it('prints one allow and one deny, in the order they happened', async () => {
    const early = new Date('2026-12-01T00:00:00.000Z');
    writeFileSync(log, `${stamped('allow', ALLOW.slice('access allow '.length), early)}\n${stamped('deny', DENY.slice('access deny '.length), new Date('2026-12-01T00:00:01.000Z'))}\n`);
    const said = await run(['audit']);
    expect(said.code).toBe(0);
    expect(said.stdout.trimEnd().split('\n')).toEqual([
      `${timeOf(early, 'utc')} [info] ${ALLOW}`,
      `${timeOf(new Date('2026-12-01T00:00:01.000Z'), 'utc')} [warning] ${DENY}`,
    ]);
    // Every line was accounted for, so nothing had to be explained.
    expect(said.stderr).toBe('');
  });

  it('answers one actor\'s decisions and nobody else\'s', async () => {
    writeFileSync(log, `${stamped('allow', ALLOW.slice('access allow '.length))}\n${stamped('deny', DENY.slice('access deny '.length))}\n`);
    const said = await run(['audit', '--actor', 'bo']);
    expect(said.code).toBe(0);
    expect(said.stdout).toContain(DENY);
    expect(said.stdout).not.toContain(ALLOW);
  });

  it('filters by decision and rejects an unknown decision', async () => {
    writeFileSync(log, `${ALLOW}\n${DENY}\n`);
    const said = await run(['audit', '--decision', 'deny']);
    expect(said.code).toBe(0);
    expect(said.stdout.trim()).toBe(DENY);
    await expect(run(['audit', '--decision', 'maybe'])).rejects.toThrow('allow or deny');
  });

  it('covers a folder\'s children on segment boundaries, never by string prefix', async () => {
    const project = join(home, 'srv', 'project');
    const sibling = join(home, 'srv', 'project-other');
    mkdirSync(project, { recursive: true });
    mkdirSync(sibling, { recursive: true });
    const inside = resolveTarget(join(project, 'a.txt'));
    const outside = resolveTarget(join(sibling, 'b.txt'));
    if (!inside.ok || !outside.ok) throw new Error('the case could not resolve its own folders');
    // The daemon writes resolved paths, so the lines name what the disk says.
    const folder = join(inside.value, '..');
    writeFileSync(log, [
      stamped('allow', `actor=ana action=file:put resource=${inside.value} rule=folder:${folder}`),
      // A sibling folder whose name merely starts with the queried one's.
      stamped('deny', `actor=ana action=file:get resource=${outside.value} rule=folder:${folder} reason=outside-rule`),
    ].join('\n'));
    const covered = await run(['audit', '--resource', project]);
    expect(covered.code).toBe(0);
    expect(covered.stdout).toContain(inside.value);
    expect(covered.stdout).not.toContain('project-other');
  });

  it('reads the rotated log too, oldest first', async () => {
    writeFileSync(rotated, `${stamped('allow', ALLOW.slice('access allow '.length))}\n`);
    writeFileSync(log, `${stamped('deny', DENY.slice('access deny '.length))}\n`);
    const said = await run(['audit']);
    expect(said.code).toBe(0);
    const lines = said.stdout.trimEnd().split('\n');
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain(ALLOW);
    expect(lines[1]).toContain(DENY);
  });

  it('says which files it looked in when nothing matched', async () => {
    writeFileSync(rotated, `${stamped('allow', ALLOW.slice('access allow '.length))}\n`);
    writeFileSync(log, `${stamped('deny', DENY.slice('access deny '.length))}\n`);
    const said = await run(['audit', '--actor', 'nobody', '--since', '10m']);
    expect(said.code).toBe(0);
    expect(said.stdout).toBe('');
    // Named: both files, how many lines each, the two lines it found, and the
    // filters it was asked with.
    expect(said.stderr).toContain(`${rotated} (1 lines)`);
    expect(said.stderr).toContain(`${log} (1 lines)`);
    expect(said.stderr).toContain('2 access line(s)');
    expect(said.stderr).toContain('actor=nobody');
    expect(said.stderr).toContain('since=');
  });

  it('fails by name when this host never wrote a log', async () => {
    const failed = run(['audit']);
    await expect(failed).rejects.toThrow(/No daemon log at .*daemon\.log.* writes each allow and each refusal/);
  });

  it('prints the line written before actor= existed as actor=unknown, and counts it', async () => {
    writeFileSync(log, [
      'access deny tool=peek resource=- rule=- reason=no-declared-resource',
      stamped('allow', ALLOW.slice('access allow '.length)),
    ].join('\n'));
    const said = await run(['audit']);
    expect(said.code).toBe(0);
    expect(said.stdout).toContain('access deny actor=unknown tool=peek resource=- rule=- reason=no-declared-resource');
    expect(said.stderr).toContain('1 line(s) carried no actor and print as actor=unknown');
  });

  it('answers --actor unknown with the lines nobody can be named on', async () => {
    writeFileSync(log, [
      'access deny tool=peek resource=- rule=- reason=no-declared-resource',
      stamped('allow', ALLOW.slice('access allow '.length)),
    ].join('\n'));
    const said = await run(['audit', '--actor', 'unknown']);
    expect(said.code).toBe(0);
    expect(said.stdout).toContain('tool=peek');
    expect(said.stdout).not.toContain(ALLOW);
  });

  it('takes only the newest --limit decisions', async () => {
    writeFileSync(log, [
      stamped('allow', 'actor=ana action=file:put resource=/srv/a rule=folder:/srv', new Date('2026-12-01T00:00:00.000Z')),
      stamped('deny', 'actor=ana action=file:get resource=/srv/b rule=folder:/srv reason=outside-rule', new Date('2026-12-01T00:00:01.000Z')),
      stamped('deny', 'actor=ana action=file:get resource=/srv/c rule=folder:/srv reason=outside-rule', new Date('2026-12-01T00:00:02.000Z')),
    ].join('\n'));
    const said = await run(['audit', '--limit', '1']);
    expect(said.code).toBe(0);
    expect(said.stdout.trimEnd().split('\n')).toHaveLength(1);
    expect(said.stdout).toContain('/srv/c');
  });

  it('leaves the lines older than --since out, and names the moment', async () => {
    const now = Date.now();
    writeFileSync(log, [
      stamped('allow', 'actor=ana action=file:put resource=/srv/old rule=folder:/srv', new Date(now - 3_600_000)),
      stamped('deny', 'actor=ana action=file:get resource=/srv/new rule=folder:/srv reason=outside-rule', new Date(now - 60_000)),
    ].join('\n'));
    const said = await run(['audit', '--since', '10m']);
    expect(said.code).toBe(0);
    expect(said.stdout).toContain('/srv/new');
    expect(said.stdout).not.toContain('/srv/old');
  });

  it('writes one JSON object per line and nothing else on stdout', async () => {
    writeFileSync(log, [
      stamped('allow', ALLOW.slice('access allow '.length)),
      stamped('deny', DENY.slice('access deny '.length)),
    ].join('\n'));
    const said = await run(['audit', '--json']);
    expect(said.code).toBe(0);
    const lines = said.stdout.trimEnd().split('\n');
    expect(lines).toHaveLength(2);
    const objects = lines.map((line) => JSON.parse(line) as Record<string, unknown>);
    expect(objects[0]).toMatchObject({ decision: 'allow', actor: 'ana', action: 'file:put', resource: '/srv/project/a.txt' });
    expect(objects[1]).toMatchObject({ decision: 'deny', actor: 'bo', tool: 'peek', reason: 'outside-rule' });
    // One object per line: no array, and no pretty-printing across lines.
    for (const line of lines) expect(line.trimStart().startsWith('{')).toBe(true);
    expect(said.stderr).toBe('');
  });

  it('compares a non-file URI exactly as written', async () => {
    writeFileSync(log, [
      stamped('allow', 'actor=ana action=file:get resource=/srv/project/a.txt rule=folder:/srv/project'),
      stamped('deny', 'actor=ana action=file:get resource="plugin://notes/x.md" rule=- reason=not-a-file-resource'),
    ].join('\n'));
    const byName = await run(['audit', '--resource', 'plugin://notes/x.md']);
    expect(byName.code).toBe(0);
    expect(byName.stdout).toContain('plugin://notes/x.md');
    expect(byName.stdout).not.toContain('/srv/project/a.txt');
  });
});
