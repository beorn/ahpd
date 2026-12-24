import { mkdirSync, mkdtempSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { refusesWriteIn } from '../../sdk/src/host/folderlimit.js';
import { clearFolder } from '../../../tools/holders.ts';
import { posix } from '../../../tools/posix.ts';

/*
 * A session held to a folder, a manager bot's talk, on Claude.
 *
 * The host hands `Start.refusesWrite`, and the query names a `PreToolUse` hook
 * that asks it. The CLI runs that hook before its mode, so a `deny` holds in
 * `default`, `auto` and `bypassPermissions` alike. What is checked here is the
 * hook the query was built with, called as the CLI calls it.
 */

vi.mock('@anthropic-ai/claude-agent-sdk', async () => (await import('../../sdk/test/support/warmed.js')).warmed({
  createSdkMcpServer: (given: Record<string, unknown>) => ({ type: 'sdk', name: given.name, tools: given.tools }),
  getSessionInfo: async (id: string) => ({ sessionId: id }),
  query: ({ options }: { options: Record<string, unknown> }) => {
    cli.options.push(options);
    return {
      async *[Symbol.asyncIterator]() { /* nothing streamed */ },
      interrupt: async () => {},
      setPermissionMode: async () => {},
      setModel: async () => {},
      applyFlagSettings: async () => {},
      toggleMcpServer: async () => {},
      reconnectMcpServer: async () => {},
      setMcpServers: async () => {},
      initializationResult: async () => ({}),
      mcpServerStatus: async () => [],
      reloadSkills: async () => ({ skills: [] }),
      reloadPlugins: async () => ({ plugins: [] }),
      supportedModels: async () => [],
      streamInput: async () => {},
      close: () => {},
    };
  },
}));

const cli = vi.hoisted(() => ({ options: [] as Record<string, unknown>[] }));

const { createSession } = await import('../src/session.js');

/** The turns a CLI's start takes, waited out. */
const settle = async (times = 8): Promise<void> => {
  for (let i = 0; i < times; i++) await new Promise((done) => { setImmediate(done); });
};

let dir: string;
let folder: string;
let outside: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ahpd-claude-folder-'));
  folder = join(dir, 'bot');
  outside = join(dir, 'project');
  mkdirSync(folder);
  mkdirSync(outside);
});
afterEach(() => { clearFolder(dir); });

/** One hook input, as the CLI sends it. */
interface HookInput { hook_event_name: string; tool_name: string; tool_input: Record<string, unknown>; tool_use_id: string }
type Hooks = { PreToolUse?: { matcher?: string; hooks: ((input: HookInput) => Promise<unknown>)[] }[] };

/** The query options a session's first send started its CLI with. */
const builtWith = async (start: Record<string, unknown>): Promise<{ permissionMode?: string; hooks?: Hooks; settings?: { sandbox?: Record<string, unknown> } }> => {
  cli.options = [];
  createSession({
    uri: 'ahp-session:/manager',
    chatUri: 'ahp-chat:/manager',
    cwd: folder,
    emit: () => {},
    ...start,
  }).sendMessage('t1', 'hello');
  await settle();
  const one = cli.options.at(0);
  if (one === undefined) throw new Error('no query was built');
  return one;
};

/** What every `PreToolUse` hook answers for one call: a deny's reason, or nothing where none denies it. */
const denied = async (hooks: Hooks | undefined, tool: string, input: Record<string, unknown>): Promise<string | undefined> => {
  for (const entry of hooks?.PreToolUse ?? []) {
    if (entry.matcher !== undefined && entry.matcher !== tool) continue;
    for (const hook of entry.hooks) {
      const answer = await hook({ hook_event_name: 'PreToolUse', tool_name: tool, tool_input: input, tool_use_id: 'toolu_1' }) as
        { hookSpecificOutput?: { permissionDecision?: string; permissionDecisionReason?: string } } | undefined;
      if (answer?.hookSpecificOutput?.permissionDecision === 'deny') return answer.hookSpecificOutput.permissionDecisionReason ?? '';
    }
  }
  return undefined;
};

/** A start held to the case's folder, in one mode. */
const held = (permissionMode: string) => ({
  settings: { permissionMode },
  refusesWrite: (path: string) => refusesWriteIn(folder, path),
  writesOnlyIn: folder,
});

it.each(['default', 'auto', 'bypassPermissions'])('denies an edit outside the folder in %s, and runs one inside', async (mode) => {
  const built = await builtWith(held(mode));
  expect(built.permissionMode).toBe(mode);

  expect(await denied(built.hooks, 'Edit', { file_path: join(outside, 'a.ts'), old_string: 'a', new_string: 'b' })).toContain('writes only in');
  expect(await denied(built.hooks, 'Write', { file_path: join(outside, 'b.ts'), content: 'x' })).toContain('writes only in');
  expect(await denied(built.hooks, 'MultiEdit', { file_path: join(outside, 'c.ts'), edits: [] })).toContain('writes only in');
  expect(await denied(built.hooks, 'NotebookEdit', { notebook_path: join(outside, 'd.ipynb'), new_source: '' })).toContain('writes only in');
  expect(await denied(built.hooks, 'Edit', { file_path: join(folder, '..', 'project', 'a.ts'), old_string: 'a', new_string: 'b' })).toContain('writes only in');

  expect(await denied(built.hooks, 'Edit', { file_path: join(folder, 'AGENTS.md'), old_string: 'a', new_string: 'b' })).toBeUndefined();
  expect(await denied(built.hooks, 'Write', { file_path: join(folder, 'notes', 'plan.md'), content: 'x' })).toBeUndefined();
});

it('lets a read outside the folder through', async () => {
  const built = await builtWith(held('bypassPermissions'));
  expect(await denied(built.hooks, 'Read', { file_path: join(outside, 'a.ts') })).toBeUndefined();
  expect(await denied(built.hooks, 'Grep', { pattern: 'x', path: outside })).toBeUndefined();
});

// A directory link needs a privilege on Windows that a test run may not hold.
it.skipIf(!posix)('denies an edit through a link that leaves the folder', async () => {
  symlinkSync(outside, join(folder, 'out'), 'dir');
  const built = await builtWith(held('bypassPermissions'));
  expect(await denied(built.hooks, 'Edit', { file_path: join(folder, 'out', 'a.ts'), old_string: 'a', new_string: 'b' })).toContain('writes only in');
});

it('names no folder hook for a session that is not held to a folder', async () => {
  const built = await builtWith({ settings: { permissionMode: 'bypassPermissions' } });
  expect(built.hooks?.PreToolUse).toBeUndefined();
  expect(await denied(built.hooks, 'Edit', { file_path: join(outside, 'a.ts'), old_string: 'a', new_string: 'b' })).toBeUndefined();
});

/*
 * The CLI's own sandbox, which runs a manager's Bash commands: on, with the
 * folder its one writable path beside the working folder, which is the same
 * folder, and no command let out of it. The CLI enforces it; what is checked
 * here is what the CLI is told.
 */
it.each(['default', 'bypassPermissions'])('turns the CLI\'s own sandbox on for a held session in %s, with the folder its one writable path', async (mode) => {
  const built = await builtWith(held(mode));
  expect(built.settings?.sandbox).toMatchObject({ enabled: true, allowUnsandboxedCommands: false, filesystem: { allowWrite: [folder] } });
});

it('lets the talk\'s owner turn a held chat\'s sandbox off, and the folder limit on edits stays', async () => {
  const built = await builtWith({ ...held('bypassPermissions'), settings: { permissionMode: 'bypassPermissions', sandboxEnabled: 'off' } });
  expect(built.settings?.sandbox).toEqual({ enabled: false });
  expect(await denied(built.hooks, 'Edit', { file_path: join(outside, 'a.ts'), old_string: 'a', new_string: 'b' })).toContain('writes only in');
});

it('holds a record\'s own sandbox to the folder too, where the session offers no picker', async () => {
  const built = await builtWith({ ...held('default'), preset: { sandbox: 'on' } });
  expect(built.settings?.sandbox).toMatchObject({ enabled: true, allowUnsandboxedCommands: false, filesystem: { allowWrite: [folder] } });
});

it('leaves the sandbox to the record for a session held to no folder', async () => {
  const built = await builtWith({ settings: { permissionMode: 'default' } });
  expect(built.settings?.sandbox).toBeUndefined();
});

