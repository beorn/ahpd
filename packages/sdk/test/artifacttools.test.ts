import { describe, expect, it } from 'vitest';
import { artifactTools, artifactsIn, isGitHubLink, parseArtifacts } from '../src/tools/artifacts.js';
import type { Bag } from '../src/types/common.js';
import type { ToolCall } from '../src/types/host.js';

/*
 * The artifact tools, in the shapes VS Code's host answers them.
 *
 * The checks and the words are the reference host's
 * (`sessionArtifactCollection.ts`, `artifactServerTools.ts`), because a model
 * that got a refusal there fixes the call from its text, and the same text
 * here means the same fix.
 */

/** A `ToolCall` that holds artifacts and nothing else. */
const holding = (start: Bag[] = [], rootConfig: Bag = {}, chat = 'chat:/one', turn: string | null = 'turn-1') => {
  let held = start;
  const at = { chat, turn: () => turn ?? undefined, artifacts: () => [...held], setArtifacts: (list: Bag[]) => { held = list; }, rootConfig: () => rootConfig } as unknown as ToolCall;
  return { at, held: () => held };
};
const tool = (name: string) => {
  const found = artifactTools().find((one) => one.definition.name === name);
  if (!found) throw new Error(`no ${name}`);
  return found;
};

describe('what an entry must carry', () => {
  it('takes the reference host\'s six kinds, each with the field that opens it', () => {
    expect(parseArtifacts({ items: [{ type: 'pullRequest', label: 'PR', isArtifact: true, link: 'https://github.com/softov/ahpd/pull/1' }] }, 'add_artifact_or_reference'))
      .toEqual([{ type: 'pullRequest', label: 'PR', isArtifact: true, link: 'https://github.com/softov/ahpd/pull/1', isGitHub: true }]);
    expect(parseArtifacts({ type: 'file', label: 'Plan', isArtifact: true, uri: 'file:///tmp/plan.md' }, 'add_artifact_or_reference'))
      .toEqual([{ type: 'file', label: 'Plan', isArtifact: true, uri: 'file:///tmp/plan.md' }]);
    expect(parseArtifacts({ type: 'commit', label: 'Fix', isArtifact: false, link: 'https://example.com/c/1', commitHash: 'abc' }, 'add_artifact_or_reference'))
      .toEqual([{ type: 'commit', label: 'Fix', isArtifact: false, link: 'https://example.com/c/1', commitHash: 'abc' }]);
  });

  it('refuses in the reference host\'s words', () => {
    const add = (raw: unknown) => () => parseArtifacts(raw, 'add_artifact_or_reference');
    expect(add({ type: 'poem', label: 'x', isArtifact: true })).toThrow('type must be one of pullRequest, issue, commit, website, file, resource.');
    expect(add({ type: 'website', label: 'x' })).toThrow('isArtifact must be a boolean');
    expect(add({ type: 'website', label: 'x', isArtifact: true, link: 'file:///etc/passwd' })).toThrow("link must be an http(s) URL, but was 'file:'.");
    expect(add({ type: 'website', label: 'x', isArtifact: true, link: 'not a url' })).toThrow('link must be an absolute http(s) URL.');
    expect(add({ type: 'file', label: 'x', isArtifact: true, uri: 'C:\\repo\\plan.md' })).toThrow('uri must be an absolute URI including its scheme');
    expect(add({ items: [] })).toThrow('items must be a non-empty array.');
    expect(add({ items: [{ type: 'file', isArtifact: true, uri: 'file:///x' }] })).toThrow('items[0].label must be a non-empty string.');
  });

  it('knows a GitHub link when it sees one', () => {
    expect(isGitHubLink('https://github.com/softov/ahpd/pull/1')).toBe(true);
    expect(isGitHubLink('https://github.example.com/x/y/pull/1')).toBe(true);
    expect(isGitHubLink('https://git.example.com/x/y/-/merge_requests/1')).toBe(false);
  });

  it('reads what a store holds, leaving out what it cannot draw', () => {
    expect(artifactsIn([
      { id: 'a', type: 'website', label: 'Docs', link: 'https://example.com' },
      { id: 'b', type: 'poem', label: 'x' },
      { id: 'c', type: 'file', label: 'x', isArtifact: 'yes' },
    ])).toEqual([{ id: 'a', type: 'website', label: 'Docs', isArtifact: true, link: 'https://example.com' }]);
  });
});

describe('the three tools', () => {
  it('adds, says what it added, and says so once for the same thing twice', async () => {
    const { at, held } = holding();
    const said = await tool('add_artifact_or_reference').run({ items: [
      { type: 'pullRequest', label: 'The fix', isArtifact: true, link: 'https://github.com/softov/ahpd/pull/1' },
      { type: 'website', label: 'Docs', isArtifact: false, link: 'https://example.com/docs' },
    ] }, at);
    expect(said).toMatch(/^Added artifact: [0-9a-f-]+\nAdded reference: [0-9a-f-]+$/);
    expect(held()).toHaveLength(2);
    expect(held()[0]).toMatchObject({ type: 'pullRequest', isGitHub: true });
    const again = await tool('add_artifact_or_reference').run({ type: 'website', label: 'Documentation', isArtifact: false, link: 'https://example.com/docs' }, at);
    expect(again).toMatch(/^Already recorded: [0-9a-f-]+$/);
    expect(held()).toHaveLength(2);
    await expect(async () => tool('add_artifact_or_reference').run({ type: 'resource', label: 'x', isArtifact: true, uri: 'agent-host-session://claude/abc' }, at))
      .rejects.toThrow('sessions and chats created with session-management tools must not be recorded');
  });

  it('promotes a reference in place, keeping its id, and never downgrades an artifact', async () => {
    const { at, held } = holding();
    const added = await tool('add_artifact_or_reference').run({
      items: [{ type: 'website', label: 'Docs', isArtifact: false, link: 'https://example.com/docs' }],
    }, at);
    const id = /^Added reference: ([0-9a-f-]+)$/.exec(added)?.[1];
    expect(id).toBeDefined();
    const promoted = await tool('add_artifact_or_reference').run({
      items: [{ type: 'website', label: 'The docs', isArtifact: true, link: 'https://example.com/docs' }],
    }, at);
    expect(promoted).toBe(`Promoted artifact: ${id}`);
    expect(held()).toHaveLength(1);
    expect(held()[0]).toMatchObject({ id, label: 'The docs', isArtifact: true });
    // An artifact arriving as a reference is a duplicate, not a downgrade.
    const down = await tool('add_artifact_or_reference').run({
      items: [{ type: 'website', label: 'Docs once more', isArtifact: false, link: 'https://example.com/docs' }],
    }, at);
    expect(down).toBe(`Already recorded: ${id}`);
    expect(held()).toHaveLength(1);
    expect(held()[0]).toMatchObject({ id, label: 'The docs', isArtifact: true });
  });

  it('the add tool records the calling chat and turn as the origin', async () => {
    const turned = holding([], {}, 'chat:/two', 'turn-7');
    await tool('add_artifact_or_reference').run({ type: 'website', label: 'Docs', isArtifact: false, link: 'https://example.com/docs' }, turned.at);
    expect(turned.held()[0]).toMatchObject({ origin: { chat: 'chat:/two', turnId: 'turn-7' } });
    // Between turns there is no turn to name; the chat alone is the origin.
    const idle = holding([], {}, 'chat:/two', null);
    await tool('add_artifact_or_reference').run({ type: 'website', label: 'Docs', isArtifact: false, link: 'https://example.com/docs' }, idle.at);
    expect(idle.held()[0]).toMatchObject({ origin: { chat: 'chat:/two' } });
    expect((idle.held()[0] as Bag).origin).not.toHaveProperty('turnId');
    expect(artifactsIn(turned.held())[0]).toMatchObject({ origin: { chat: 'chat:/two', turnId: 'turn-7' } });
  });

  it('a promoted reference keeps its origin and its ID', async () => {
    const first = holding([], {}, 'chat:/first', 'turn-1');
    await tool('add_artifact_or_reference').run({ type: 'website', label: 'Docs', isArtifact: false, link: 'https://example.com/docs' }, first.at);
    const id = (first.held()[0] as Bag).id;
    const later = { ...first.at, chat: 'chat:/later', turn: () => 'turn-9' } as unknown as ToolCall;
    await tool('add_artifact_or_reference').run({ type: 'website', label: 'Docs', isArtifact: true, link: 'https://example.com/docs' }, later);
    expect(first.held()).toHaveLength(1);
    expect(first.held()[0]).toMatchObject({ id, isArtifact: true, origin: { chat: 'chat:/first', turnId: 'turn-1' } });
  });

  it('lists with ids, and removes by one', async () => {
    const { at, held } = holding([{ id: 'one', type: 'file', label: 'Plan', isArtifact: true, uri: 'file:///tmp/plan.md' }]);
    expect(await tool('list_artifacts_and_references').run({}, at)).toBe('one (file, artifact) Plan \u2014 file:///tmp/plan.md');
    expect(await tool('remove_artifact_or_reference').run({ id: 'nobody' }, at)).toBe('No artifact or reference with id nobody.');
    expect(await tool('remove_artifact_or_reference').run({ id: 'one' }, at)).toBe('Removed artifact: one');
    expect(held()).toEqual([]);
    expect(await tool('list_artifacts_and_references').run({}, at)).toBe('No artifacts or references recorded for this session.');
    await expect(async () => tool('remove_artifact_or_reference').run({}, at)).rejects.toThrow('id must be a non-empty string.');
  });

  it('keeps the add tool eager and lets remove and list be discovered', () => {
    const marked = Object.fromEntries(artifactTools().map((one) => [one.definition.name, one.deferLoading]));
    expect(marked).toEqual({
      add_artifact_or_reference: false,
      remove_artifact_or_reference: true,
      list_artifacts_and_references: true,
    });
  });

  it('carries the one wording in the add tool\'s description, and no instruction, as the reference does', () => {
    const add = tool('add_artifact_or_reference');
    expect(add.instruction).toBeUndefined();
    expect(add.definition.description).toContain('Record one or more artifacts or references so they are surfaced next to the chat input.');
  });
});

describe('how the chat shows an entry, behind chatResources', () => {
  const add = tool('add_artifact_or_reference');
  const plan = (mode?: string) => ({ type: 'file', label: 'Plan', isArtifact: true, uri: 'file:///tmp/plan.md', ...(mode === undefined ? {} : { mode }) });

  it('offers mode in the schema only while chat resources are on', () => {
    const off = add.forSession?.({ rootConfig: {} } as never);
    expect(off).toBeUndefined();
    const on = add.forSession?.({ rootConfig: { chatResources: true } } as never);
    const items = (on?.definition?.inputSchema as unknown as { properties: { items: { items: { properties: Record<string, { enum?: string[] }> } } } }).properties.items.items;
    expect(items.properties.mode?.enum).toEqual(['pinned', 'aboveInput']);
    expect((add.definition.inputSchema as unknown as { properties: { items: { items: { properties: Record<string, unknown> } } } }).properties.items.items.properties.mode).toBeUndefined();
  });

  it('ignores mode, even an invalid one, while chat resources are off', async () => {
    const { at, held } = holding();
    await add.run({ items: [plan('sideways')] }, at);
    expect(held()[0]?.mode).toBeUndefined();
  });

  it('refuses an invalid mode with the reference words while they are on', async () => {
    const { at } = holding([], { chatResources: true });
    await expect(async () => add.run({ items: [plan('sideways')] }, at))
      .rejects.toThrow('Invalid add_artifact_or_reference input: items[0].mode must be one of pinned, aboveInput.');
  });

  it('records the mode, asks again on a change, and counts the changes after the first', async () => {
    const { at, held } = holding([], { chatResources: true });
    await add.run({ items: [plan()] }, at);
    expect(held()[0]?.mode).toBeUndefined();
    expect(await add.run({ items: [plan('pinned')] }, at)).toMatch(/^Updated how the chat shows the artifact: /);
    expect(held()[0]).toMatchObject({ mode: 'pinned' });
    expect(held()[0]?.modeRevision).toBeUndefined();
    await add.run({ items: [plan('aboveInput')] }, at);
    expect(held()[0]).toMatchObject({ mode: 'aboveInput', modeRevision: 1 });
    expect(await add.run({ items: [plan('aboveInput')] }, at)).toMatch(/^Already recorded: /);
    expect(held()).toHaveLength(1);
  });

  it('keeps a reference\'s mode and revision when it is promoted', async () => {
    const { at, held } = holding([{ id: 'r', type: 'file', label: 'Plan', isArtifact: false, uri: 'file:///tmp/plan.md', mode: 'pinned', modeRevision: 2 }], { chatResources: true });
    expect(await add.run({ items: [plan()] }, at)).toBe('Promoted artifact: r');
    expect(held()[0]).toMatchObject({ id: 'r', isArtifact: true, mode: 'pinned', modeRevision: 2 });
  });

  it('reads a stored mode only when it is valid', () => {
    const read = artifactsIn([
      { id: 'a', type: 'file', label: 'A', isArtifact: true, uri: 'file:///a', mode: 'aboveInput', modeRevision: 3 },
      { id: 'b', type: 'file', label: 'B', isArtifact: true, uri: 'file:///b', mode: 'sideways', modeRevision: 0 },
    ]);
    expect(read[0]).toMatchObject({ mode: 'aboveInput', modeRevision: 3 });
    expect(read[1]?.mode).toBeUndefined();
    expect(read[1]?.modeRevision).toBeUndefined();
  });

  it('keeps parseArtifacts blind to mode unless asked', () => {
    expect(parseArtifacts({ items: [plan('pinned')] }, 'x')[0]?.mode).toBeUndefined();
    expect(parseArtifacts({ items: [plan('pinned')] }, 'x', true)[0]?.mode).toBe('pinned');
  });
});
