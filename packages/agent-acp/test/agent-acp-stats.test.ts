import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AgentView, Bag, Engine } from '@ahpd/sdk';
import { loadPlugins } from '../../server/src/plugins.js';
import { acpAgent } from '../src/index.js';
import { presets } from '../src/presets.js';
import { forgetStats, STATS_KEPT, statsOf, statsTableIn, watchStats } from '../src/stats.js';
import { forgetVerifications } from '../src/verification.js';
import { AGENT_VIEW, agentDataOf } from '../src/views.js';
import { clearFolderSoon } from '../../../tools/holders.ts';
import { posix } from '../../../tools/posix.ts';

/*
 * The local stats a row names, run by the agent's probe as the daemon user.
 *
 * The program is a script each case writes, named `opencode`: `models` exits
 * 0, `stats` writes the table a case set and exits with its code, and every
 * call appends its arguments to `calls`. No case runs `opencode`.
 */

const REPO = join(import.meta.dirname, '../../..');

/** What `opencode stats` and `kilo stats` wrote on stdout on 2026-12-08. */
const TABLE = [
  '┌────────────────────────────────────────────────────────┐',
  '│                       OVERVIEW                         │',
  '├────────────────────────────────────────────────────────┤',
  '│Sessions                                              2 │',
  '│Messages                                              0 │',
  '│Days                                                  1 │',
  '└────────────────────────────────────────────────────────┘',
  '',
  '┌────────────────────────────────────────────────────────┐',
  '│                    COST & TOKENS                       │',
  '├────────────────────────────────────────────────────────┤',
  '│Total Cost                                        $0.00 │',
  '│Avg Cost/Day                                      $0.00 │',
  '│Avg Tokens/Session                                    0 │',
  '│Median Tokens/Session                                 0 │',
  '│Input                                                 0 │',
  '│Output                                                0 │',
  '│Cache Read                                            0 │',
  '│Cache Write                                           0 │',
  '└────────────────────────────────────────────────────────┘',
  '',
].join('\n');

/** The lines the table names, in its order. */
const LINES = [
  { label: 'Sessions', value: '2' },
  { label: 'Messages', value: '0' },
  { label: 'Days', value: '1' },
  { label: 'Total Cost', value: '$0.00' },
  { label: 'Avg Cost/Day', value: '$0.00' },
  { label: 'Avg Tokens/Session', value: '0' },
  { label: 'Median Tokens/Session', value: '0' },
  { label: 'Input', value: '0' },
  { label: 'Output', value: '0' },
  { label: 'Cache Read', value: '0' },
  { label: 'Cache Write', value: '0' },
];

const made: string[] = [];
beforeEach(() => { forgetStats(); forgetVerifications(); });
afterEach(async () => {
  for (const path of made.splice(0)) await clearFolderSoon(path);
  forgetStats();
  forgetVerifications();
});

/**
 * A folder holding a fake program named `name`, with builtins only, since a
 * record's PATH holds this folder alone: `stats` writes the table a case set
 * and exits with its code, `models` exits 0, and every call is kept.
 */
function fakeProgram(name: string, said: string, exit = 0): { dir: string; program: string; reply: (said: string, exit?: number) => void; calls: () => string[] } {
  const dir = mkdtempSync(join(tmpdir(), 'ahpd-acp-stats-'));
  made.push(dir);
  const program = join(dir, name);
  const replyFile = join(dir, 'said');
  const codeFile = join(dir, 'exit');
  const callsFile = join(dir, 'calls');
  const reply = (text: string, code = 0): void => {
    writeFileSync(replyFile, text);
    writeFileSync(codeFile, String(code));
  };
  reply(said, exit);
  writeFileSync(program, [
    '#!/bin/sh',
    `printf '%s\\n' "$*" >> '${callsFile}'`,
    `if [ "$1" = models ]; then exit 0; fi`,
    `if [ "$1" != stats ]; then exit 2; fi`,
    `read -r code < '${codeFile}'`,
    `if [ "$code" = 0 ]; then while IFS= read -r line || [ -n "$line" ]; do printf '%s\\n' "$line"; done < '${replyFile}'; else while IFS= read -r line || [ -n "$line" ]; do printf '%s\\n' "$line" >&2; done < '${replyFile}'; fi`,
    'exit "$code"',
    '',
  ].join('\n'));
  chmodSync(program, 0o755);
  const calls = (): string[] => existsSync(callsFile) ? readFileSync(callsFile, 'utf8').split('\n').filter((one) => one !== '') : [];
  return { dir, program, reply, calls };
}

const opencodeOf = (opencode: { dir: string }, logged: string[] = []) => acpAgent({
  command: 'opencode',
  env: { PATH: opencode.dir },
  provider: 'opencode',
  displayName: 'OpenCode',
  stats: { args: ['stats'], parse: statsTableIn },
  log: (line) => { logged.push(line); },
});

describe('the stats table parser', () => {
  it('reads a label and a value from each box row, and no title or separator', () => {
    expect(statsTableIn(TABLE)).toEqual(LINES);
  });

  it('reads the rows a table draws with ASCII edges', () => {
    expect(statsTableIn('|Sessions                                              2 |\n')).toEqual([{ label: 'Sessions', value: '2' }]);
  });

  it('reads no line from output that is not a table', () => {
    expect(statsTableIn('Fetching stats...\nNo stats yet.\n│Sessions│\n│  9 │\n')).toEqual([]);
    expect(statsTableIn('')).toEqual([]);
  });

  it('cleans each label and value, and cuts a long one', () => {
    expect(statsTableIn(`│A\tB    1 │\n`)).toEqual([{ label: 'A B', value: '1' }]);
    const long = statsTableIn(`│${'x'.repeat(300)}    1 │\n`);
    expect(long[0]?.label).toHaveLength(200);
    expect(long[0]?.label.endsWith('...')).toBe(true);
  });

  it(`keeps at most ${String(STATS_KEPT)} lines`, () => {
    const rows = Array.from({ length: 30 }, (_, at) => `│row${String(at)}    1 │`).join('\n');
    expect(statsTableIn(rows)).toHaveLength(STATS_KEPT);
  });
});

describe.skipIf(!posix)('the stats read', () => {
  it('runs stats once at a probe and keeps the lines for the program', async () => {
    const opencode = fakeProgram('opencode', TABLE);
    const logged: string[] = [];
    const agent = opencodeOf(opencode, logged);
    let heard = 0;
    const stop = watchStats((program) => { if (program === opencode.program) heard += 1; });
    try {
      await agent.probe?.();
      expect(opencode.calls()).toEqual(['stats']);
      expect(statsOf(opencode.program)).toEqual(LINES);
      expect(heard).toBe(1);
      // The same lines again move nothing.
      await agent.probe?.();
      expect(heard).toBe(1);
      // Nothing the program wrote is said in a log line.
      expect(logged.join('\n')).not.toContain('Total Cost');
      expect(logged.join('\n')).not.toContain('Sessions');
    } finally {
      stop();
    }
  });

  it('keeps the lines read before for an exit other than 0, or output it cannot read', async () => {
    const opencode = fakeProgram('opencode', TABLE);
    const agent = opencodeOf(opencode);
    await agent.probe?.();
    opencode.reply('Error: no local store', 1);
    await agent.probe?.();
    expect(statsOf(opencode.program)).toEqual(LINES);
    opencode.reply('No stats yet.\n', 0);
    await agent.probe?.();
    expect(statsOf(opencode.program)).toEqual(LINES);
  });

  it('keeps no lines until a read names one', async () => {
    const opencode = fakeProgram('opencode', 'No stats yet.\n');
    const agent = opencodeOf(opencode);
    await agent.probe?.();
    expect(statsOf(opencode.program)).toBeUndefined();
  });

  it('runs no stats command for a record whose row names no reader', async () => {
    const opencode = fakeProgram('opencode', TABLE);
    const agent = acpAgent({ command: 'opencode', env: { PATH: opencode.dir }, provider: 'opencode' });
    await agent.probe?.();
    expect(opencode.calls()).toEqual([]);
    expect(statsOf(opencode.program)).toBeUndefined();
  });
});

describe('the row that names a stats read', () => {
  const engineOf = async (): Promise<Engine> => {
    const { options } = await loadPlugins([{ name: './packages/agent-acp/src/index.ts', options: {} }], {
      base: { path: REPO, agents: [] },
      configDir: REPO,
      cwd: REPO,
      log: () => {},
    });
    const engine = options.engines?.['acp'];
    if (engine === undefined) throw new Error('no acp engine was registered');
    return engine;
  };
  const viewOf = (id: string, config: Bag): AgentView => ({
    id, engine: 'acp', owner: 'host', name: id, description: undefined, icon: undefined, model: undefined, config,
  });

  it('is opencode\'s and kilo\'s, reading stats with the table parser', () => {
    expect(presets['opencode']?.stats).toEqual({ args: ['stats'], parse: statsTableIn });
    expect(presets['kilo']?.stats).toEqual({ args: ['stats'], parse: statsTableIn });
    expect(Object.entries(presets).filter(([, row]) => row.stats !== undefined).map(([id]) => id).sort()).toEqual(['kilo', 'opencode']);
  });

  it.skipIf(!posix)('reaches a record that runs the row\'s own command, and no other', async () => {
    const engine = await engineOf();
    const opencode = fakeProgram('opencode', TABLE);
    await engine.open(viewOf('opencode', { env: { PATH: opencode.dir } })).probe?.();
    expect(statsOf(opencode.program)).toEqual(LINES);
    forgetStats();
    // A record on a command that is not its row's reads nothing.
    await engine.open(viewOf('opencode', { command: 'ahpd-not-opencode', env: { PATH: opencode.dir } })).probe?.();
    expect(statsOf(opencode.program)).toBeUndefined();
    // A record whose id is no row reads nothing either, though it runs the same program.
    await engine.open(viewOf('mine', { command: 'opencode', env: { PATH: opencode.dir } })).probe?.();
    expect(statsOf(opencode.program)).toBeUndefined();
    expect(opencode.calls().filter((one) => one === 'stats')).toHaveLength(1);
  });
});

describe('the Stats lines a view draws', () => {
  const now = Date.parse('2026-12-08T08:00:00.000Z');
  const linesOf = (data: Bag): string[] => (data['about'] as { label: string; value: string }[]).map((one) => `${one.label}: ${one.value}`);

  it('shows one line per table row under a Stats title, and says how the row reads them', () => {
    const data = agentDataOf([], now, { stats: 'opencode stats', statsLines: LINES });
    expect(linesOf(data)).toEqual(['Usage: Not read', 'Models: From a session', 'Stats: Read with opencode stats']);
    expect(data.statsTitle).toBe('Stats');
    expect(data.stats).toEqual(LINES);
    expect(data.program?.stats).toEqual(LINES);
    expect(data.program?.reads).toEqual({
      usage: { how: 'none' },
      models: { how: 'session' },
      stats: { how: 'command', command: 'opencode stats' },
    });
  });

  it('says the reader is not read yet when it found no line', () => {
    const data = agentDataOf([], now, { stats: 'opencode stats' });
    expect(linesOf(data)).toEqual(['Usage: Not read', 'Models: From a session', 'Stats: Not read']);
    expect(data.statsTitle).toBeUndefined();
    expect(data.stats).toEqual([]);
    expect(data.program?.stats).toBeUndefined();
  });

  it('draws no Stats line, title or list for a row that names no reader', () => {
    const data = agentDataOf([], now, {});
    expect(linesOf(data)).toEqual(['Usage: Not read', 'Models: From a session']);
    expect(data.statsTitle).toBeUndefined();
    expect(data.stats).toEqual([]);
    expect(data.program?.reads.stats).toBeUndefined();
    expect(AGENT_VIEW.components['agent']).toMatchObject({
      children: ['about', 'methodsTitle', 'methods', 'usageTitle', 'windows', 'statsTitle', 'stats', 'logins'],
    });
  });

  it('draws each Stats line as a KeyValue over its label and value', () => {
    expect(AGENT_VIEW.components['stats']).toMatchObject({ component: 'List', children: { path: '/stats', componentId: 'statLine' } });
    expect(AGENT_VIEW.components['statLine']).toEqual({ id: 'statLine', component: 'KeyValue', label: { path: 'label' }, value: { path: 'value' } });
  });
});
