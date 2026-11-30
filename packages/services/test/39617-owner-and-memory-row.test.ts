import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parseDocument } from 'yaml';
import { servicesState } from '../src/channel.js';
import { listServices, type ComposeMachine, type MemoryEpisode } from '../src/compose.js';
import { DRIFT_REF, type DriftAlert } from '../src/drift.js';
import { FIELDS, OWNER_KEY, REMOVE, applyPatch, checkPatch, fromNative, nativeChanges, type ServiceRecord } from '../src/record.js';
import { editEntry } from '../src/splice.js';
import { clearFolder } from '../../../tools/holders.ts';

/*
 * #39617 (@cto 4b173444): a memory alarm or kill pages the service's DECLARED owner, `@chief` where none is declared,
 * through the steward's existing incident rail. Two things the rail needed and did not have:
 *   1. the owner on the service entry, written as `x-hh-owner` beside `x-hh-source` and `x-hh-memory`;
 *   2. the memory alerts attached to their service row — they were raised with a `services-drift:memory:` ref that the
 *      channel's named prefixes did not list, so every one of them landed in the machine-level list where the
 *      steward's per-row reconciliation cannot see it.
 * The structured episode travels beside the alerts, so the page carries measured numbers instead of prose.
 */

const COMPOSE = `processes:
  hello:
    command: bun run hello
    x-hh-memory: {alarm: 3G, kill: 4G}
  bye:
    command: "true"
`;

const reread = (text: string, name: string): ServiceRecord | string =>
  fromNative(name, (parseDocument(text).toJS() as { processes: Record<string, unknown> }).processes[name]);

let dir: string;
afterEach(() => { if (dir !== undefined) clearFolder(dir); });

const machineFor = (text: string): ComposeMachine => {
  dir = mkdtempSync(join(tmpdir(), 'pc-owner-'));
  const file = join(dir, 'pc.yaml');
  writeFileSync(file, text);
  return { name: 'test-machine', configDir: dir, changeLog: join(dir, 'changes.jsonl'), backend: { kind: 'process-compose', files: [file], pc: { socket: join(dir, 'pc.sock') } } };
};

describe('the page owner on a service record (#39617)', () => {
  it('is a field the list answers, and a patch may set or clear it', () => {
    expect(FIELDS).toContain('owner');
    for (const owner of ['@dev/10', '@chief', '@cpo/plat', '@dev/hallo', '@fable/0']) {
      expect(checkPatch({ name: 'hello', owner }), owner).toBeUndefined();
    }
    expect(checkPatch({ name: 'hello', owner: null })).toBeUndefined();
  });

  it('refuses each bad owner by name, and never guesses one', () => {
    const cases: Array<[unknown, string]> = [
      ['dev10', 'it is a seat name such as "@dev/10": one @, then letters'],
      ['@', 'it is a seat name such as "@dev/10": one @, then letters'],
      ['@dev/10 extra', 'it is a seat name such as "@dev/10": one @, then letters'],
      ['@a{{b}}', 'it holds "{{"'],
      [42, 'it is a seat name such as "@dev/10"'],
    ];
    for (const [owner, said] of cases) {
      const why = checkPatch({ name: 'hello', owner });
      expect(why?.code, String(owner)).toBe('INVALID');
      expect(why?.message, String(owner)).toContain(`owner: ${said}`);
    }
  });

  it('writes x-hh-owner, reads it back, and leaves the other entry byte for byte', () => {
    const before = fromNative('hello', { command: 'bun run hello', 'x-hh-memory': { alarm: '3G', kill: '4G' } }) as ServiceRecord;
    expect(before.owner).toBeUndefined();
    const after = applyPatch(before, { name: 'hello', owner: '@dev/10' });
    const text = editEntry(COMPOSE, parseDocument(COMPOSE), 'hello', nativeChanges(before, after));
    expect(text).toContain(`${OWNER_KEY}: "@dev/10"`);
    expect(text).toContain('  bye:\n    command: "true"\n');
    expect(reread(text, 'hello')).toMatchObject({ owner: '@dev/10', memory: { alarm: '3G', kill: '4G' } });
    const cleared = applyPatch(reread(text, 'hello') as ServiceRecord, { name: 'hello', owner: null });
    expect(nativeChanges(reread(text, 'hello') as ServiceRecord, cleared)).toContainEqual([[OWNER_KEY], REMOVE]);
  });
});

describe('a memory condition at the AHP snapshot (#39617)', () => {
  const episode: MemoryEpisode = {
    name: 'hello',
    condition: 'alarm',
    rssBytes: 4 * 1024 ** 3,
    limitBytes: 3 * 1024 ** 3,
    alarmBytes: 3 * 1024 ** 3,
    killBytes: 4 * 1024 ** 3,
  };

  it('keeps the alarm alert on its own row instead of the machine list', () => {
    const listing = listServices(machineFor(COMPOSE));
    if (!listing.ok) throw new Error(listing.message);
    const alerts: DriftAlert[] = [
      { level: 'warning', ref: `${DRIFT_REF}memory:hello`, text: 'hello is at 4.00 GiB, over its 3.00 GiB alarm' },
    ];
    const state = servicesState('test-machine', listing, [], alerts);
    expect(state.rows.find((one) => one.name === 'hello')!.alerts.map((one) => one.ref)).toEqual([`${DRIFT_REF}memory:hello`]);
    expect(state.rows.find((one) => one.name === 'bye')!.alerts).toEqual([]);
    expect(state.alerts).toEqual([]);
  });

  it('carries the measured episode on the row, and nothing when the service is under its alarm', () => {
    const listing = listServices(machineFor(COMPOSE));
    if (!listing.ok) throw new Error(listing.message);
    const withEpisode = servicesState('test-machine', listing, [], [], new Map([['hello', episode]]));
    expect(withEpisode.rows.find((one) => one.name === 'hello')!.memory).toEqual(episode);
    expect(withEpisode.rows.find((one) => one.name === 'bye')!.memory).toBeUndefined();
    const calm = servicesState('test-machine', listing, [], []);
    expect(calm.rows.find((one) => one.name === 'hello')!.memory).toBeUndefined();
  });

  it('gives the owner to the steward through the row record, beside a live episode', () => {
    const listing = listServices(machineFor(COMPOSE.replace('    x-hh-memory:', '    x-hh-owner: "@dev/10"\n    x-hh-memory:')));
    if (!listing.ok) throw new Error(listing.message);
    const owned = servicesState('test-machine', listing, [{ name: 'hello', status: 'Running', exitCode: 0, restarts: 0 }], [], new Map([['hello', episode]]));
    expect(owned.rows.find((one) => one.name === 'hello')!.record?.owner).toBe('@dev/10');
    expect(owned.rows.find((one) => one.name === 'hello')!.memory).toEqual(episode);
  });
});
