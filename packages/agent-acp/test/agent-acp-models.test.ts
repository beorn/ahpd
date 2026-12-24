import { fileURLToPath } from 'node:url';
import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { AgentView, Bag, Engine } from '@ahpd/sdk';
import { hostTools, uriOf } from '@ahpd/sdk';
import { createHost } from '../../sdk/src/host.js';
import type { Peer } from '../../sdk/src/types/rpc.js';
import { loadPlugins } from '../../server/src/plugins.js';
import { acpAgent } from '../src/index.js';
import { effortSchemaOf, modelsIn, readModels } from '../src/models.js';
import { presets } from '../src/presets.js';
import { forgetVerifications } from '../src/verification.js';
import { clearFolderSoon } from '../../../tools/holders.ts';
import { posix } from '../../../tools/posix.ts';
import { WAIT_MS } from '../../../tools/wait.ts';
import { anyone, signIn } from './people.js';

/*
 * The models a row's program lists with no session.
 *
 * The program is a script each case writes, named `agy`: `agy models` prints
 * the lines the real one printed on 2026-12-08, `agy usage` exits 0, and each
 * call leaves a file behind, so a case sees whether it ran. No case runs `agy`.
 */

const FIXTURE = fileURLToPath(new URL('./fixtures/acp-server.mjs', import.meta.url));
const REPO = join(import.meta.dirname, '../../..');
const SHAPE = { args: ['models'], levels: ['low', 'medium', 'high', 'xhigh'] };

const schemaFor = (id: string, levels: readonly string[], displayName = 'ACP'): Bag => effortSchemaOf(
  id,
  levels.map((value) => ({ value, name: value, description: undefined })),
  displayName,
);

/** What `agy models` wrote on stdout on 2026-12-08. */
const AGY_MODELS = [
  'gemini-4-neon-high\tGemini 4 Neon (High)',
  'gemini-4-neon-xhigh\tGemini 4 Neon (XHigh)',
  'gemini-4-neon-medium\tGemini 4 Neon (Medium)',
  'gemini-4-neon-low\tGemini 4 Neon (Low)',
  'gemini-4-carbon-medium\tGemini 4 Carbon (Medium)',
  'gemini-4-carbon-high\tGemini 4 Carbon (High)',
  'gemini-4-carbon-low\tGemini 4 Carbon (Low)',
  'gemini-4-hydrogen-high\tGemini 4 Hydrogen (High)',
  'gemini-4-hydrogen-xhigh\tGemini 4 Hydrogen (XHigh)',
  'gemini-4-hydrogen-medium\tGemini 4 Hydrogen (Medium)',
  'gemini-4-hydrogen-low\tGemini 4 Hydrogen (Low)',
  'gemini-pro-orchestrator-neon\tOrchestrator (Neon)',
  'gemini-pro-orchestrator\tOrchestrator (Carbon)',
  'gemini-pro-orchestrator-argon\tOrchestrator (Argon)',
  'claude-opus-5-5-low\tClaude Opus 5.5 (Low)',
  'claude-opus-5-5-medium\tClaude Opus 5.5 (Medium)',
  'claude-opus-5-5-high\tClaude Opus 5.5 (High)',
  'claude-sonnet-5-5-low\tClaude Sonnet 5.5 (Low)',
  'claude-sonnet-5-5-medium\tClaude Sonnet 5.5 (Medium)',
  'claude-sonnet-5-5-high\tClaude Sonnet 5.5 (High)',
  '',
].join('\n');

/** The values of the `model` option a session of agy offered on 2026-12-08, in its order, with each model's folded thinking levels. */
const sessionModels = (displayName = 'ACP') => [
  { id: 'gemini-4-neon', name: 'Gemini 4 Neon', configSchema: schemaFor('gemini-4-neon', ['low', 'medium', 'high', 'xhigh'], displayName) },
  { id: 'gemini-4-carbon', name: 'Gemini 4 Carbon', configSchema: schemaFor('gemini-4-carbon', ['low', 'medium', 'high'], displayName) },
  { id: 'gemini-4-hydrogen', name: 'Gemini 4 Hydrogen', configSchema: schemaFor('gemini-4-hydrogen', ['low', 'medium', 'high', 'xhigh'], displayName) },
  { id: 'gemini-pro-orchestrator-neon', name: 'Orchestrator (Neon)' },
  { id: 'gemini-pro-orchestrator', name: 'Orchestrator (Carbon)' },
  { id: 'gemini-pro-orchestrator-argon', name: 'Orchestrator (Argon)' },
  { id: 'claude-opus-5-5', name: 'Claude Opus 5.5', configSchema: schemaFor('claude-opus-5-5', ['low', 'medium', 'high'], displayName) },
  { id: 'claude-sonnet-5-5', name: 'Claude Sonnet 5.5', configSchema: schemaFor('claude-sonnet-5-5', ['low', 'medium', 'high'], displayName) },
];
const SESSION_MODELS = sessionModels();

/** The first lines of what `opencode models` wrote on stdout on 2026-12-08. */
const OPENCODE_IDS = ['opencode/big-pickle', 'opencode/deepseek-v4.1-flash-free', 'opencode/flint-40b-free'];
const OPENCODE_MODELS = [...OPENCODE_IDS, ''].join('\n');

/** The first lines of what `kilo models` wrote on stdout on 2026-12-08. */
const KILO_IDS = ['kilo/~anthropic/claude-fable-latest', 'kilo/~anthropic/claude-opus-latest', 'kilo/~deepseek/deepseek-flash-latest:tee'];
const KILO_MODELS = [...KILO_IDS, ''].join('\n');

/** What a row answers for a program that lists an id with no name: the id is its name. */
const unnamed = (ids: string[]): { id: string; name: string }[] => ids.map((id) => ({ id, name: id }));

const made: string[] = [];
afterEach(async () => {
  for (const path of made.splice(0)) await clearFolderSoon(path);
  forgetVerifications();
});

/**
 * A folder holding a fake program, with builtins only, since a record's PATH
 * holds this folder alone: `models` prints `listed` and exits `exit`, `usage`
 * exits 0, and each call touches `ran-<first argument>`.
 */
function fakeProgram(name: string, listed: string, exit = 0): { dir: string; program: string; ran: (what: string) => boolean } {
  const dir = mkdtempSync(join(tmpdir(), 'ahpd-acp-models-'));
  made.push(dir);
  const program = join(dir, name);
  const listFile = join(dir, 'listed');
  writeFileSync(listFile, listed);
  writeFileSync(program, [
    '#!/bin/sh',
    `: > '${dir}/ran-'"$1"`,
    `if [ "$1" = models ]; then echo 'Fetching available models...' >&2; while IFS= read -r line || [ -n "$line" ]; do printf '%s\\n' "$line"; done < '${listFile}'; exit ${String(exit)}; fi`,
    'if [ "$1" = usage ]; then exit 0; fi',
    'exit 2',
    '',
  ].join('\n'));
  chmodSync(program, 0o755);
  return { dir, program, ran: (what) => existsSync(join(dir, `ran-${what}`)) };
}

/** The fake `agy` the agy cases use. */
const fakeAgy = (listed: string, exit = 0) => fakeProgram('agy', listed, exit);

describe('the model list a row reads', () => {
  it('folds agy\'s 20 lines to the 8 models a session lists, in its order', () => {
    expect(modelsIn(AGY_MODELS, SHAPE.levels)).toEqual(SESSION_MODELS);
  });

  it('keeps an id whose level the row does not name, and a name whose level is not its id\'s', () => {
    expect(modelsIn('fast-turbo\tFast (Turbo)\nmine-high\tMine (Low)\nbare\n-high\tNothing\nhas space\tNo\n', SHAPE.levels)).toEqual([
      { id: 'fast-turbo', name: 'Fast (Turbo)' },
      { id: 'mine', name: 'Mine (Low)', configSchema: schemaFor('mine', ['high']) },
      { id: 'bare', name: 'bare' },
      { id: '-high', name: 'Nothing' },
    ]);
  });

  it('folds nothing for a row that names no levels', () => {
    expect(modelsIn('a-high\tA (High)\n')).toEqual([{ id: 'a-high', name: 'A (High)' }]);
  });

  it('reads one id per line with no name, as opencode and kilo print them', () => {
    expect(modelsIn(OPENCODE_MODELS)).toEqual(unnamed(OPENCODE_IDS));
    expect(modelsIn(KILO_MODELS)).toEqual(unnamed(KILO_IDS));
  });
});

describe.skipIf(!posix)('the model reader', () => {
  it('reads the program\'s list', async () => {
    const { program } = fakeAgy(AGY_MODELS);
    expect(await readModels(program, SHAPE, {})).toEqual(SESSION_MODELS);
  });

  it('answers no models for an exit other than 0, an empty list, or a program that does not run', async () => {
    expect(await readModels(fakeAgy(AGY_MODELS, 1).program, SHAPE, {})).toEqual([]);
    expect(await readModels(fakeAgy('').program, SHAPE, {})).toEqual([]);
    expect(await readModels(join(fakeAgy('').dir, 'no-such-agy'), SHAPE, {})).toEqual([]);
  });

  it('answers the models from the probe of a record whose row names a reader', async () => {
    const agy = fakeAgy(AGY_MODELS);
    const agent = acpAgent({ command: 'agy', env: { PATH: agy.dir }, provider: 'antigravity', models: structuredClone(SHAPE) });
    expect(await agent.probe?.()).toEqual({ models: SESSION_MODELS, customizations: [], commands: [] });
  });

  it('answers no models from a record whose row names none, and runs nothing', async () => {
    const agy = fakeAgy(AGY_MODELS);
    const agent = acpAgent({ command: 'agy', env: { PATH: agy.dir }, provider: 'antigravity' });
    expect(await agent.probe?.()).toEqual({ models: [], customizations: [], commands: [] });
    expect(agy.ran('models')).toBe(false);
  });
});

describe('the row that names a model reader', () => {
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

  it('is antigravity\'s, opencode\'s and kilo\'s, with each row\'s own command', () => {
    expect(presets['antigravity']?.models).toEqual(SHAPE);
    expect(presets['opencode']?.models).toEqual({ args: ['models'] });
    expect(presets['kilo']?.models).toEqual({ args: ['models'] });
    expect(Object.entries(presets).filter(([, row]) => row.models !== undefined).map(([id]) => id).sort()).toEqual(['antigravity', 'kilo', 'opencode']);
  });

  it.skipIf(!posix)('answers opencode\'s models for a record on opencode', async () => {
    const engine = await engineOf();
    const opencode = fakeProgram('opencode', OPENCODE_MODELS);
    expect((await engine.open(viewOf('opencode', { env: { PATH: opencode.dir } })).probe?.())?.models).toEqual(unnamed(OPENCODE_IDS));
    expect(opencode.ran('models')).toBe(true);
  });

  it.skipIf(!posix)('reaches a record that runs the row\'s own command, and no other', async () => {
    const engine = await engineOf();
    const agy = fakeAgy(AGY_MODELS);
    expect((await engine.open(viewOf('antigravity', { env: { PATH: agy.dir } })).probe?.())?.models).toEqual(sessionModels('antigravity'));
    // Another program, found on the same PATH, is not the row's, so it lists nothing.
    const other = fakeAgy(AGY_MODELS);
    writeFileSync(join(other.dir, 'ahpd-not-agy'), `#!/bin/sh\nexec '${other.program}' "$@"\n`);
    chmodSync(join(other.dir, 'ahpd-not-agy'), 0o755);
    expect((await engine.open(viewOf('antigravity', { command: 'ahpd-not-agy', env: { PATH: other.dir } })).probe?.())?.models).toEqual([]);
    expect(other.ran('models')).toBe(false);
    // A record's own text is never a reader.
    expect((await engine.open(viewOf('mine', { command: 'agy', env: { PATH: other.dir }, models: SHAPE })).probe?.())?.models).toEqual([]);
    expect(other.ran('models')).toBe(false);
    // Neither is a record on a command that is not its row's, though it lists
    // the same shape as opencode.
    const opencode = fakeProgram('opencode', OPENCODE_MODELS);
    expect((await engine.open(viewOf('mine', { command: 'opencode', env: { PATH: opencode.dir }, models: { args: ['models'] } })).probe?.())?.models).toEqual([]);
    expect(opencode.ran('models')).toBe(false);
  });

  it.skipIf(!posix)('seeds probed effort levels so create_session accepts reasoningEffort before any session opens', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ahpd-acp-create-effort-'));
    made.push(dir);
    const log = join(dir, 'requests.jsonl');
    // Wrapper named `agy` that prints `fast` and `thorough` with their levels on `models`,
    // and runs the ACP fixture server (with `--model-levels`) when invoked as an ACP server.
    const wrapper = join(dir, 'agy');
    writeFileSync(wrapper, [
      '#!/bin/sh',
      'if [ "$1" = models ]; then',
      '  printf "fast-off\\tFast (Off)\\nfast-deep\\tFast (Deep)\\nthorough-off\\tThorough (Off)\\nthorough-deep\\tThorough (Deep)\\nthorough-max\\tThorough (Max)\\n"',
      '  exit 0',
      'fi',
      `exec '${process.execPath}' '${FIXTURE}' --model-levels --described`,
      '',
    ].join('\n'));
    chmodSync(wrapper, 0o755);

    const agent = acpAgent({
      command: 'agy',
      args: ['acp'],
      provider: 'antigravity',
      displayName: 'Antigravity',
      honoursTrust: true,
      env: { PATH: `${dir}:${process.env.PATH ?? ''}`, ACP_LOG: log },
      models: { args: ['models'], levels: ['off', 'deep', 'max'] },
    });

    // Probed models carry thinkingLevel before any session opens.
    const probed = await agent.probe?.();
    expect(probed?.models.map((one) => [one.id, ((one.configSchema?.properties as Bag | undefined)?.thinkingLevel as Bag | undefined)?.enum]))
      .toEqual([['fast', ['off', 'deep']], ['thorough', ['off', 'deep', 'max']]]);

    // Opening a session on `fast` keeps probed levels for `thorough`, while live levels replace `fast`.
    const session = await agent.create({
      uri: 'ahp-session:/seeded',
      chatUri: 'ahp-chat:/seeded',
      workingDirectory: dir,
      settings: {},
      schema: () => ({ type: 'object', properties: {} }),
      clientToolTimeoutMs: 1_000,
      emit: () => {},
    });
    try {
      const fastSchema = (session.models().find((one) => one.id === 'fast')?.configSchema?.properties as Bag | undefined)?.thinkingLevel as Bag | undefined;
      const thoroughSchema = (session.models().find((one) => one.id === 'thorough')?.configSchema?.properties as Bag | undefined)?.thinkingLevel as Bag | undefined;
      expect(fastSchema?.enumDescriptions).toEqual(['Answers at once', 'Thinks before it answers']);
      expect(thoroughSchema?.enum).toEqual(['off', 'deep', 'max']);

      // A re-probe after the live session does not clobber the live descriptions learned for `fast`.
      const reprobed = await agent.probe?.();
      const fastReprobed = (reprobed?.models.find((one) => one.id === 'fast')?.configSchema?.properties as Bag | undefined)?.thinkingLevel as Bag | undefined;
      expect(fastReprobed?.enumDescriptions).toEqual(['Answers at once', 'Thinks before it answers']);
    } finally {
      await session.close();
    }

    // End-to-end: create_session with reasoningEffort works on a fresh host before any session has opened.
    const hostDir = mkdtempSync(join(tmpdir(), 'ahpd-acp-host-effort-'));
    made.push(hostDir);
    const hostLog = join(hostDir, 'requests.jsonl');
    const hostWrapper = join(hostDir, 'agy');
    writeFileSync(hostWrapper, [
      '#!/bin/sh',
      'if [ "$1" = models ]; then',
      '  printf "fast-low\\tFast (Low)\\nthorough-low\\tThorough (Low)\\nthorough-max\\tThorough (Max)\\n"',
      '  exit 0',
      'fi',
      `exec '${process.execPath}' '${FIXTURE}' --model-levels`,
      '',
    ].join('\n'));
    chmodSync(hostWrapper, 0o755);

    const host = createHost({
      path: hostDir,
      agents: [acpAgent({
        command: 'agy',
        args: ['acp'],
        provider: 'antigravity',
        displayName: 'Antigravity',
        honoursTrust: true,
        env: { PATH: `${hostDir}:${process.env.PATH ?? ''}`, ACP_LOG: hostLog },
        models: { args: ['models'], levels: ['low', 'max'] },
      })],
      tools: hostTools(),
      users: anyone(),
    });
    const notes: { method: string; params: unknown }[] = [];
    const p: Peer = {
      send: () => {},
      notify: (method, params) => notes.push({ method, params }),
      request: async () => ({}),
      answered: () => {},
      close: async () => {},
    };
    const client = host.accept(p);
    await client.handle({
      method: 'initialize',
      params: { clientId: 'probe', protocolVersions: ['0.9.0'], initialSubscriptions: ['ahp-root://'] },
    });
    await signIn(client);
    await client.handle({
      method: 'dispatchAction',
      params: { channel: 'ahp-root://', action: { type: 'root/configChanged', config: { sessionModelOptions: 'tool', workspaceTrust: { enabled: true, trustedUris: [uriOf(hostDir)] } } } },
    });
    // Wait for boot probe to publish the agent's models with thinkingLevel.
    const deadline = Date.now() + WAIT_MS;
    while (Date.now() < deadline) {
      const root = (await client.handle({ method: 'subscribe', params: { channel: 'ahp-root://' } })) as {
        snapshot: { state: { agents?: { provider: string; models?: { id: string }[] }[] } };
      };
      if ((root.snapshot.state.agents?.find((one) => one.provider === 'antigravity')?.models?.length ?? 0) > 0) break;
      await new Promise((r) => { setTimeout(r, 10); });
    }
    const createTool = host.sessionlessTools({ root: true }).find((one) => one.definition.name === 'create_session');
    const created = await createTool?.run?.({
      relationship: 'independent',
      title: 'With effort',
      agent: 'antigravity',
      model: 'thorough',
      reasoningEffort: 'max',
      workspace: hostDir,
      worktree: false,
      prompt: 'hi',
    }) as string;
    expect(created).toContain('New session created');
    const listed = (await client.handle({ method: 'listSessions', params: { channel: 'ahp-root://' } })) as { items: { resource: string }[] };
    const sessionUri = listed.items[0]?.resource;
    expect(sessionUri).toBeDefined();
    const sessionSnap = (await client.handle({ method: 'subscribe', params: { channel: sessionUri as string } })) as {
      snapshot: { state: { defaultChat: string } };
    };
    const chatUri = sessionSnap.snapshot.state.defaultChat;
    try {
      let seenModel: Bag | undefined;
      const turnDeadline = Date.now() + WAIT_MS;
      while (Date.now() < turnDeadline) {
        const snap = (await client.handle({ method: 'subscribe', params: { channel: chatUri } })) as {
          snapshot: { state: { turns?: { message?: { model?: Bag } }[] } };
        };
        if ((snap.snapshot.state.turns?.length ?? 0) > 0) {
          seenModel = snap.snapshot.state.turns?.[0]?.message?.model;
          break;
        }
        await new Promise((r) => { setTimeout(r, 10); });
      }
      expect(seenModel).toMatchObject({
        id: 'thorough',
        config: { thinkingLevel: 'max' },
      });
      const sets = readFileSync(hostLog, 'utf8')
        .split('\n')
        .filter((line) => line.trim() !== '')
        .map((line) => JSON.parse(line) as { method: string; params?: { configId?: string; value?: string } })
        .filter((one) => one.method === 'session/set_config_option')
        .map((one) => [one.params?.configId, one.params?.value]);
      expect(sets).toEqual([['model', 'thorough'], ['thinking', 'max']]);
    } finally {
      await client.handle({ method: 'disposeSession', params: { channel: sessionUri as string } });
      await host.close();
    }
  });
});
