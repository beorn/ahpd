import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import type { ToolDefinition } from '@earendil-works/pi-coding-agent';
import { clearFolder } from '../../../tools/holders.ts';
import { openPi } from '../src/backend.js';
import type { BackendOptions, PiBackend } from '../src/backend.js';
import type { AgentView, Bag, Engine, PluginHost } from '../../sdk/src/types/index.js';
import { apply } from '../src/plugin.js';
import { fakePi, root } from './fake-pi.js';
import { startedNow } from '../../sdk/test/support/started.js';
import { DEFAULT_CLIENT_TOOL_TIMEOUT_MS } from '../../sdk/src/tools/clientcalls.js';

const temps: string[] = [];
const backends: PiBackend[] = [];

afterEach(() => {
  for (const backend of backends.splice(0)) backend.dispose();
  for (const dir of temps.splice(0)) clearFolder(dir);
});

const tempDir = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'agent-pi-builtin-tools-'));
  temps.push(dir);
  return dir;
};

const customTool = (name: string): ToolDefinition => ({
  name,
  label: name,
  description: `Test host tool ${name}`,
  parameters: { type: 'object', properties: {} } as unknown as ToolDefinition['parameters'],
  execute: async () => ({ content: [{ type: 'text', text: 'ok' }], details: {} }),
});

it('builtinTools: false constructs pi with only custom tools and zero built-ins even when env is set', async () => {
  const cwd = tempDir();
  const sessionDir = tempDir();
  const backend = await openPi({
    cwd,
    sessionDir,
    trustProject: false,
    builtinTools: false,
    env: { HIGHTEA_TEST_TOKEN: 'dummy' },
    tools: [customTool('hightea_thread_read'), customTool('hightea_thread_post'), customTool('read')],
  });
  backends.push(backend);

  expect(backend.activeTools?.()).toEqual(['hightea_thread_read', 'hightea_thread_post', 'read']);
  for (const builtin of ['bash', 'powershell', 'edit', 'write', 'grep', 'find', 'ls']) {
    expect(backend.activeTools?.()).not.toContain(builtin);
  }
});

it('default builtinTools keeps pi built-in tools alongside custom tools', async () => {
  const cwd = tempDir();
  const sessionDir = tempDir();
  const backend = await openPi({
    cwd,
    sessionDir,
    trustProject: false,
    tools: [customTool('hightea_thread_read')],
  });
  backends.push(backend);

  const active = backend.activeTools?.() ?? [];
  expect(active).toContain('hightea_thread_read');
  expect(active).toContain('read');
  expect(active).toContain('bash');
});

it('engine forwards record config.builtinTools: false to open()', async () => {
  const seen: BackendOptions[] = [];
  const sent: Bag[] = [];
  const engines: Record<string, Engine> = {};
  const host = {
    paths: [root],
    registerEngine: (engine: Engine) => { engines[engine.name] = engine; },
    log: () => {},
  } as unknown as PluginHost;
  apply(host, {
    open: async (options: BackendOptions) => {
      seen.push(options);
      return fakePi().backend;
    },
  });
  const engine = engines['pi'];
  if (engine === undefined) throw new Error('no pi engine registered');

  const record: AgentView = {
    id: 'pi-hightea',
    engine: 'pi',
    owner: 'host',
    name: 'Pi',
    description: undefined,
    icon: undefined,
    model: 'google/gemini-2.5-flash',
    config: { builtinTools: false, projectTrust: 'deny', hostTools: true },
  };
  const agent = engine.open(record);
  const session = startedNow(agent.create({
    uri: 'ahp-session:/pi-builtin-off',
    chatUri: 'ahp-chat:/pi-builtin-off',
    settings: {},
    clientToolTimeoutMs: DEFAULT_CLIENT_TOOL_TIMEOUT_MS,
    workingDirectory: root,
    schema: () => ({ type: 'object', properties: {} }),
    emit: (_channel: string, action: Bag) => { sent.push(action); },
    trusted: () => true,
  }));
  try {
    session.sendMessage('t1', 'hello');
    const end = Date.now() + 5_000;
    while (Date.now() < end && !sent.some((a) => a.type === 'chat/turnComplete' || a.type === 'chat/error')) {
      await new Promise((resolve) => { setTimeout(resolve, 5); });
    }
    expect(seen).toHaveLength(1);
    expect(seen[0]?.builtinTools).toBe(false);
  } finally {
    await session.close();
  }
});
