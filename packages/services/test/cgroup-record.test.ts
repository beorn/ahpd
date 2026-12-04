import { describe, expect, it } from 'vitest';
import { parseDocument } from 'yaml';
import { MEMORY_KEY, applyPatch, bytesOfSize, checkPatch, fromNative, nativeChanges, same, type ServiceRecord } from '../src/record.js';
import { editEntry } from '../src/splice.js';

/*
 * #39512: the kernel cap is declared once, in `x-hh-memory`, and written twice - the declaration, and the launcher
 * line it makes (`ahpd cgroup exec <svc> --max <bytes> --swap-max <bytes> --oom-group <0|1> -- '<cmd>'`). The two must
 * agree, a row without `max` must be byte-for-byte what it was before this change, and the launcher wraps OUTSIDE the
 * secrets wrapper so the cap holds the whole tree.
 */

const COMPOSE = `processes:
  backup:
    command: bun run backup
  api:
    command: node api.js
`;

const reread = (text: string, name: string): ServiceRecord | string =>
  fromNative(name, (parseDocument(text).toJS() as { processes: Record<string, unknown> }).processes[name]);

const withCap = (before: ServiceRecord, memory: Record<string, unknown>, text = COMPOSE): string => {
  const after = applyPatch(before, { name: before.name, memory: memory as never });
  return editEntry(text, parseDocument(text), before.name, nativeChanges(before, after));
};

describe('a kernel cap on a service record (#39512)', () => {
  it('takes the one cap the kernel enforces: alarm below max, and no poll kill', () => {
    expect(checkPatch({ name: 'backup', memory: { alarm: '2G', max: '3G' } })).toBeUndefined();
    expect(checkPatch({ name: 'backup', memory: { alarm: '1G', max: '3G', swapMax: '512M', oomGroup: false } })).toBeUndefined();
    // One cap wins (@cto 2026-12-04): a row the kernel caps cannot also declare the poll's kill.
    expect(checkPatch({ name: 'backup', memory: { alarm: '2G', kill: '4G', max: '3G' } }))
      .toMatchObject({ code: 'INVALID', message: expect.stringContaining('the kernel\'s cap is the row\'s killer') });
    // The alarm must page strictly before the cap, or it never pages at all.
    expect(checkPatch({ name: 'backup', memory: { alarm: '3G', max: '3G' } }))
      .toMatchObject({ code: 'INVALID', message: expect.stringContaining('is not below memory.max') });
  });

  it('refuses a row with no killer, and the kernel-only fields without a kernel cap', () => {
    expect(checkPatch({ name: 'backup', memory: { alarm: '3G' } }))
      .toMatchObject({ code: 'INVALID', message: 'memory needs a kill value when it has no kernel max: the poll is the only killer' });
    expect(checkPatch({ name: 'backup', memory: { alarm: '1G', kill: '2G', swapMax: '512M' } }))
      .toMatchObject({ code: 'INVALID', message: expect.stringContaining('memory.swapMax is only enforced with memory.max') });
    expect(checkPatch({ name: 'backup', memory: { alarm: '1G', kill: '2G', oomGroup: true } }))
      .toMatchObject({ code: 'INVALID', message: expect.stringContaining('memory.oomGroup is only enforced with memory.max') });
  });

  it('writes the launcher line and the declaration together, and reads them back as one record', () => {
    const before = fromNative('backup', { command: 'bun run backup' }) as ServiceRecord;
    const text = withCap(before, { alarm: '2G', max: '3G' });
    const bytes = String(bytesOfSize('3G'));
    expect(text).toContain(`${MEMORY_KEY}:\n      alarm: 2G\n      max: 3G`);
    expect(text).toContain(`command: ahpd cgroup exec backup --max ${bytes} --swap-max 0 --oom-group 1 -- 'bun run backup'`);
    const back = reread(text, 'backup');
    expect(back).toMatchObject({ memory: { alarm: '2G', max: '3G' }, command: 'bun run backup' });
    expect(same(back, applyPatch(before, { name: 'backup', memory: { alarm: '2G', max: '3G' } }))).toBe(true);
  });

  it('carries a declared swap cap and a group kill that is off', () => {
    const before = fromNative('backup', { command: 'bun run backup' }) as ServiceRecord;
    const text = withCap(before, { alarm: '1G', max: '3G', swapMax: '512M', oomGroup: false });
    expect(text).toContain(`--swap-max ${String(bytesOfSize('512M'))} --oom-group 0`);
    expect(reread(text, 'backup')).toMatchObject({ memory: { swapMax: '512M', oomGroup: false } });
  });

  it('wraps OUTSIDE the secrets wrapper, so the cap holds the whole tree, and round-trips both', () => {
    const before = fromNative('api', { command: 'node api.js' }) as ServiceRecord;
    const withSecret = applyPatch(before, { name: 'api', env: { TOKEN: { $secret: 'app:token' } } });
    const text = editEntry(COMPOSE, parseDocument(COMPOSE), 'api', nativeChanges(before, withSecret));
    const text2 = withCap(withSecret, { alarm: '512M', max: '1G' }, text);
    expect(text2).toContain(`--max ${String(bytesOfSize('1G'))} --swap-max 0 --oom-group 1 -- 'ahpd secrets exec api --env TOKEN=app:token -- '\\''node api.js'\\'''`);
    const back = reread(text2, 'api');
    expect(back).toMatchObject({ command: 'node api.js', env: { TOKEN: { $secret: 'app:token' } }, memory: { max: '1G' } });
  });

  it('leaves a row without max exactly as it was', () => {
    const before = fromNative('backup', { command: 'bun run backup' }) as ServiceRecord;
    const text = withCap(before, { alarm: '3G', kill: '4G' });
    expect(text).toContain('command: bun run backup');
    expect(text).not.toContain('cgroup exec');
  });

  it('refuses a cap that is declared but not run, or run but not declared', () => {
    expect(fromNative('backup', { command: 'bun run backup', [MEMORY_KEY]: { alarm: '2G', max: '3G' } }))
      .toBe('its x-hh-memory declares max 3G but its command does not run through the cgroup launcher, so the cap would never be enforced');
    const line = `ahpd cgroup exec backup --max ${String(bytesOfSize('3G'))} --swap-max 0 --oom-group 1 -- 'bun run backup'`;
    expect(fromNative('backup', { command: line }))
      .toBe('its command runs through the cgroup launcher but the entry declares no x-hh-memory, so the cap it runs under is not the row\'s own');
    expect(fromNative('backup', { command: line, [MEMORY_KEY]: { alarm: '1G', max: '2G' } }))
      .toBe(`its command's cgroup launcher (${String(bytesOfSize('3G'))} bytes, group kill) does not match its x-hh-memory (${String(bytesOfSize('2G'))} bytes, group kill)`);
  });

  it('reads a launcher that is not the form the driver writes as a row it does not edit', () => {
    expect(fromNative('backup', { command: 'ahpd cgroup exec backup --max 999 -- \'bun run\'' }))
      .toContain('its command uses the cgroup launcher in a form the driver does not write');
    expect(fromNative('backup', { command: `ahpd cgroup exec other --max 999 --swap-max 0 --oom-group 1 -- 'x'` }))
      .toContain('names the service other');
  });
});
