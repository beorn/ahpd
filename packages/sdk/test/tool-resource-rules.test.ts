import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { toolServers, type ServingCaller, type ToolsEndpoint, type ToolsServers } from '../src/tools/server.js';
import { hostTools } from '../src/tools/index.js';
import { selectorText } from '../src/access/resourcerules.js';
import { reachOfCaller } from '../src/access/users.js';
import type { BoundTool } from '../src/types/agent.js';
import type { ResourceRuleAnswer } from '../src/types/users.js';
import { clearFolder } from '../../../tools/holders.ts';

/*
 * A bounded caller's tool call, held to the same rules as its `file:*` requests
 * (#39713 slice 2, ADR-0037).
 *
 * A tool declares path inputs in `paths` or `resourceInputs`. The
 * server resolves each of those at call time and refuses a call whose path is
 * outside the caller's folders - and refuses a bounded caller outright for a
 * tool that does not say what it touches, because a path guessed out of an
 * argument nobody declared is the string-prefix mistake slice 1 removed.
 */

const ORIGIN = 'http://127.0.0.1:4242';

let base: string;
let open: string;
let RULES: string;

beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), 'ahpd-tool-rules-'));
  open = join(base, 'open');
  mkdirSync(open);
  writeFileSync(join(open, 'inside.txt'), 'inside');
  writeFileSync(join(base, 'secret.txt'), 'outside');
  // A link that looks like it sits in the granted folder and does not.
  symlinkSync(join(base, 'secret.txt'), join(open, 'escape.txt'));
  RULES = selectorText({ kind: 'folder', realpath: open });
});
afterEach(() => {
  clearFolder(base);
});

/** A tool that takes one optional `path`, declaring it when `declares` is true. */
const tool = (name: string, declares: boolean): BoundTool => ({
  definition: {
    name,
    description: `${name} reads one file`,
    inputSchema: { type: 'object' as const, properties: { path: { type: 'string' } } },
  },
  ...(declares ? { resourceInputs: ['path'] } : {}),
  run: async (input: Record<string, unknown>) => `read ${String(input['path'] ?? '')}`,
});

/** What one message asked, answered by these servers over this endpoint. */
const call = async (
  servers: ToolsServers,
  endpoint: ToolsEndpoint,
  name: string,
  args: Record<string, unknown>,
): Promise<{ text: string; isError: boolean }> => {
  const answered = await servers.request(new Request(endpoint.url, {
    method: 'POST',
    headers: { authorization: `Bearer ${endpoint.token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
  }));
  if (answered === undefined) throw new Error('the endpoint answered nothing');
  const said = await answered.json() as { result: { content: { text: string }[]; isError?: boolean } };
  return { text: said.result.content[0]?.text ?? '', isError: said.result.isError === true };
};

/** What `alice` reaches: the `open` folder and nothing else. */
const boundedReach = (): ResourceRuleAnswer => ({ kind: 'bounded', selectors: [{ kind: 'folder', realpath: open }] });

/** A bounded caller whose rules are the `open` folder, and where decisions are written. */
const bounded = (written: string[]) => ({
  caller: (): ServingCaller => ({ who: 'alice', reach: boundedReach() }),
  lines: written,
});

/** One endpoint over these tools, with these options. */
const serving = (
  tools: BoundTool[],
  options: { caller?: () => ServingCaller; onDecision?: (line: string) => void; mayRun?: Parameters<ToolsServers['open']>[3] } = {},
): { servers: ToolsServers; endpoint: ToolsEndpoint } => {
  const servers = toolServers({ origin: () => ORIGIN, ...(options.onDecision === undefined ? {} : { onDecision: options.onDecision }) });
  const endpoint = servers.open(tools, undefined, undefined, options.mayRun, options.caller);
  if (endpoint === undefined) throw new Error('the endpoint did not open');
  return { servers, endpoint };
};


it('refuses a bounded caller a tool that says nothing about what it touches', async () => {
  const written: string[] = [];
  const { servers, endpoint } = serving([tool('peek', false)], { ...bounded(written), onDecision: (line) => written.push(line) });
  const said = await call(servers, endpoint, 'peek', { path: join(open, 'inside.txt') });
  expect(said.isError).toBe(true);
  expect(said.text).toContain('cannot find the resource peek touches');
  expect(written).toEqual([`access deny actor=alice tool=peek resource=- rule=${RULES} reason=no-declared-resource`]);
});

it('runs a declared path inside the folder and writes the allow', async () => {
  const written: string[] = [];
  const inside = join(open, 'inside.txt');
  const { servers, endpoint } = serving([tool('peek', true)], { ...bounded(written), onDecision: (line) => written.push(line) });
  const said = await call(servers, endpoint, 'peek', { path: inside });
  expect(said.isError).toBe(false);
  expect(said.text).toBe(`read ${inside}`);
  expect(written).toEqual([`access allow actor=alice tool=peek resource=${inside} rule=${RULES}`]);
});

it('refuses a declared file: URI inside the folder, and one outside it', async () => {
  const written: string[] = [];
  const { servers, endpoint } = serving([tool('peek', true)], { ...bounded(written), onDecision: (line) => written.push(line) });
  const inside = await call(servers, endpoint, 'peek', { path: `file://${join(open, 'inside.txt')}` });
  expect(inside.isError).toBe(false);
  const outside = await call(servers, endpoint, 'peek', { path: `file://${join(base, 'secret.txt')}` });
  expect(outside.isError).toBe(true);
  expect(outside.text).toContain('is outside');
  expect(written.at(-1)).toBe(`access deny actor=alice tool=peek resource=${join(base, 'secret.txt')} rule=${RULES} reason=outside-rule`);
});

it('refuses a `..` escape by where it really resolves', async () => {
  const written: string[] = [];
  const { servers, endpoint } = serving([tool('peek', true)], { ...bounded(written), onDecision: (line) => written.push(line) });
  const said = await call(servers, endpoint, 'peek', { path: `${open}/../secret.txt` });
  expect(said.isError).toBe(true);
  expect(said.text).toContain('is outside');
  expect(written[0]).toContain('reason=outside-rule');
});

it('refuses a symlink that leaves the folder', async () => {
  const { servers, endpoint } = serving([tool('peek', true)], { caller: () => ({ who: 'alice', reach: boundedReach() }) });
  const said = await call(servers, endpoint, 'peek', { path: join(open, 'escape.txt') });
  expect(said.isError).toBe(true);
  expect(said.text).toContain('is outside');
});

it('refuses a declared property that is absent or not a string', async () => {
  const written: string[] = [];
  const { servers, endpoint } = serving([tool('peek', true)], { ...bounded(written), onDecision: (line) => written.push(line) });
  const absent = await call(servers, endpoint, 'peek', {});
  expect(absent.isError).toBe(true);
  expect(absent.text).toContain('path names no file path');
  const number = await call(servers, endpoint, 'peek', { path: 42 });
  expect(number.isError).toBe(true);
  expect(written.filter((line) => line.includes('reason=no-target-in-path'))).toHaveLength(2);
});

it('refuses a URI that is not a file, and a path that does not resolve', async () => {
  const written: string[] = [];
  const { servers, endpoint } = serving([tool('peek', true)], { ...bounded(written), onDecision: (line) => written.push(line) });
  const client = await call(servers, endpoint, 'peek', { path: 'vscode-agent-client://plugin/virtual/plugin/notes.md' });
  expect(client.isError).toBe(true);
  expect(client.text).toContain('is a vscode-agent-client URI');
  expect(written.at(-1)).toContain('reason=not-a-file-scheme');
  const nowhere = await call(servers, endpoint, 'peek', { path: join(base, 'secret.txt', 'leaf.txt') });
  expect(nowhere.isError).toBe(true);
  expect(written.at(-1)).toContain('reason=does-not-resolve');
});

it('refuses every tool of a role whose rule itself is broken', async () => {
  const written: string[] = [];
  const { servers, endpoint } = serving([tool('peek', true)], {
    caller: () => ({ who: 'alice', reach: { kind: 'broken', problem: 'folder:/nowhere does not resolve' } }),
    onDecision: (line) => written.push(line),
  });
  const said = await call(servers, endpoint, 'peek', { path: join(open, 'inside.txt') });
  expect(said.isError).toBe(true);
  expect(said.text).toContain('folder:/nowhere does not resolve');
  expect(written).toEqual(['access deny actor=alice tool=peek resource=- rule=- reason=broken-rule']);
});

it('checks both declared path lists and hands their resolved union to mayRun', async () => {
  const inside = join(open, 'inside.txt');
  const other = join(open, 'other.txt');
  const asked: unknown[][] = [];
  const { servers, endpoint } = serving([{ ...tool('peek', true), paths: ['other', 'path'] }], {
    caller: () => ({ who: 'alice', reach: boundedReach() }),
    mayRun: async (_one, _input, _meta, resources) => { asked.push([...(resources ?? [])]); return true; },
  });
  const refused = await call(servers, endpoint, 'peek', { path: inside, other: join(base, 'secret.txt') });
  expect(refused.isError).toBe(true);
  expect(asked).toEqual([]);
  expect((await call(servers, endpoint, 'peek', { path: inside, other })).isError).toBe(false);
  expect(asked).toEqual([[other, inside]]);
});

it('leaves an unbounded caller exactly as it was', async () => {
  const written: string[] = [];
  const outside = join(base, 'secret.txt');
  const { servers, endpoint } = serving([tool('peek', true), tool('poke', false)], { onDecision: (line) => written.push(line) });
  expect(await call(servers, endpoint, 'peek', { path: outside })).toEqual({ text: `read ${outside}`, isError: false });
  // No declaration, and still runs: only a bounded caller is held to rules.
  expect(await call(servers, endpoint, 'poke', { path: outside })).toEqual({ text: `read ${outside}`, isError: false });
  expect(written).toEqual([]);
});

it('never allows one of this host\'s own tools to a bounded caller without a declaration', async () => {
  const tools = hostTools();
  expect(tools.length).toBeGreaterThan(0);
  const written: string[] = [];
  const { servers, endpoint } = serving(tools, { ...bounded(written), onDecision: (line) => written.push(line) });
  for (const one of tools) {
    const name = one.definition.name;
    const said = await call(servers, endpoint, name, {});
    if (one.paths === undefined && one.resourceInputs === undefined) {
      // Undeclared: refused for exactly that reason, never run.
      expect(said.isError, `${name} ran for a bounded caller without declaring a resource`).toBe(true);
      expect(said.text).toContain(`cannot find the resource ${name} touches`);
    }
    // Declared tools may still refuse for a missing property, but never for
    // naming nothing - and an allow only ever names what was declared.
    expect(written.filter((line) => line.startsWith('access allow') && line.includes(` tool=${name} `))).toEqual([]);
  }
});

it('refuses a relative path even when it would resolve inside the folder from here', async () => {
  const written: string[] = [];
  const { servers, endpoint } = serving([tool('peek', true)], { ...bounded(written), onDecision: (line) => written.push(line) });
  const was = process.cwd();
  process.chdir(open);
  try {
    const said = await call(servers, endpoint, 'peek', { path: 'inside.txt' });
    expect(said.isError).toBe(true);
    expect(said.text).toContain('path is a relative path; a bounded role must name an absolute one');
    expect(written.at(-1)).toContain('reason=relative-path');
  }
  finally {
    process.chdir(was);
  }
});

it('allows a tool that declares it touches no file, and says so with no resource', async () => {
  const written: string[] = [];
  const quiet: BoundTool = {
    definition: { name: 'count', description: 'counts', inputSchema: { type: 'object' as const, properties: {} } },
    resourceInputs: [],
    run: async () => 'counted',
  };
  const { servers, endpoint } = serving([quiet], { ...bounded(written), onDecision: (line) => written.push(line) });
  expect(await call(servers, endpoint, 'count', {})).toEqual({ text: 'counted', isError: false });
  expect(written).toEqual([`access allow actor=alice tool=count resource=- rule=${RULES}`]);
});

it('refuses a client\'s tool whatever it declares, because only this host can declare', async () => {
  const written: string[] = [];
  const theirs: BoundTool = {
    definition: { name: 'clipboard', description: 'a client tool', inputSchema: { type: 'object' as const, properties: {} } },
    resourceInputs: [],
    owner: 'editor',
    run: async () => 'ran',
  };
  const { servers, endpoint } = serving([theirs], { ...bounded(written), onDecision: (line) => written.push(line) });
  const said = await call(servers, endpoint, 'clipboard', {});
  expect(said.isError).toBe(true);
  expect(said.text).toContain('it is a client\'s tool');
  expect(written).toEqual([`access deny actor=alice tool=clipboard resource=- rule=${RULES} reason=client-tool`]);
});

it('answers broken, never unbounded, for a caller the users file cannot speak for', async () => {
  const directory = { fileReach: () => ({ kind: 'unbounded' as const }) };
  // No users directory: nobody to bound, as every gate answers.
  expect(reachOfCaller(undefined, false)).toEqual({ kind: 'unbounded' });
  expect(reachOfCaller({ principal: { id: 'ana', roles: [], can: () => true } }, false)).toEqual({ kind: 'unbounded' });
  // A users directory, and an owner nobody answers for.
  expect(reachOfCaller(undefined, true).kind).toBe('broken');
  // A users directory, and the host's own, a plugin's or an unowned session:
  // it acts as the host, as actingFor answers (#41798).
  expect(reachOfCaller({ root: true }, true)).toEqual({ kind: 'unbounded' });
  // A users directory, and a principal that does not answer.
  const mute = { id: 'bo', roles: [], can: () => true };
  const said = reachOfCaller({ principal: mute }, true);
  expect(said.kind).toBe('broken');
  expect('problem' in said && said.problem).toContain('user bo has no answer');
  // The directory's own principal answers what it holds.
  expect(reachOfCaller({ principal: { id: 'cy', roles: [], can: () => true, ...directory } }, true)).toEqual({ kind: 'unbounded' });
});

it('holds the host\'s own declared tools to the rules: ahp_resource and create_session', async () => {
  const written: string[] = [];
  const { servers, endpoint } = serving(hostTools(), { ...bounded(written), onDecision: (line) => written.push(line) });
  // The two @cto named are the ones that declare a place a call can reach.
  const declared = (name: string) => hostTools().find((one) => one.definition.name === name)?.resourceInputs;
  expect(declared('ahp_resource')).toEqual(['uri']);
  expect(declared('create_session')).toEqual(['workspace']);
  // Outside the folder: refused, and the rule and folder are named.
  const outsideFile = await call(servers, endpoint, 'ahp_resource', { uri: `file://${join(base, 'secret.txt')}` });
  expect(outsideFile.isError).toBe(true);
  expect(outsideFile.text).toContain('is outside');
  expect(written.at(-1)).toContain('tool=ahp_resource');
  expect(written.at(-1)).toContain('reason=outside-rule');
  // Absent: refused rather than guessed at.
  const absent = await call(servers, endpoint, 'create_session', { relationship: 'currentSession', prompt: 'x', title: 'y' });
  expect(absent.isError).toBe(true);
  expect(absent.text).toContain('workspace names no file path');
  expect(written.at(-1)).toContain('reason=no-target-in-workspace');
  const outside = await call(servers, endpoint, 'create_session', { relationship: 'independent', prompt: 'x', title: 'y', workspace: join(base, 'elsewhere') });
  expect(outside.isError).toBe(true);
  expect(outside.text).toContain('is outside');
});

it('lets a declared path inside the folder through, and records the allow', async () => {
  const written: string[] = [];
  const { servers, endpoint } = serving(hostTools(), { ...bounded(written), onDecision: (line) => written.push(line) });
  const inside = join(open, 'inside.txt');
  // The run itself needs a live host and throws here; what this proves is the
  // decision - the call got past the rules and was recorded as an allow.
  await servers.request(new Request(endpoint.url, {
    method: 'POST',
    headers: { authorization: `Bearer ${endpoint.token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'ahp_resource', arguments: { uri: inside } } }),
  }));
  expect(written).toEqual([`access allow actor=alice tool=ahp_resource resource=${inside} rule=${RULES}`]);
});
