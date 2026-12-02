/*
 * The one access line, written and read back (#39713, ADR-0037).
 *
 * Three writers produce it and `ahpd audit` reads it, so the shape cannot be
 * each of their opinions: what one writes, the other must read, field for
 * field, including the values that carry a space and the lines written before
 * `actor=` existed.
 */

import { expect, it } from 'vitest';
import { formatAccessLine, parseAccessLine } from '../src/access/auditline.js';

it('writes and reads back an admission line exactly', () => {
  const line = formatAccessLine('deny', {
    actor: 'ana',
    action: 'file:put',
    resource: '/srv/project/notes.txt',
    rule: 'folder:/srv/project',
    reason: 'outside-rule',
  });
  expect(line).toBe('access deny actor=ana action=file:put resource=/srv/project/notes.txt rule=folder:/srv/project reason=outside-rule');
  const read = parseAccessLine(line);
  if (read?.ok !== true) throw new Error(`not read: ${JSON.stringify(read)}`);
  expect(read.record.decision).toBe('deny');
  expect(read.record.fields).toEqual({
    actor: 'ana',
    action: 'file:put',
    resource: '/srv/project/notes.txt',
    rule: 'folder:/srv/project',
    reason: 'outside-rule',
  });
  expect(read.record.at).toBeUndefined();
  expect(read.record.stamp).toBeUndefined();
});

it('quotes a value with a space, and unquotes it on the way back', () => {
  const problem = 'folder:/srv/my project does not resolve (ENOENT)';
  const line = formatAccessLine('deny', { actor: 'ana', action: 'file:get', resource: '-', rule: '-', reason: 'rule-does-not-resolve', detail: problem });
  expect(line).toContain(`detail=${JSON.stringify(problem)}`);
  const read = parseAccessLine(line);
  if (read?.ok !== true) throw new Error(`not read: ${JSON.stringify(read)}`);
  expect(read.record.fields['detail']).toBe(problem);
  expect(read.record.fields['reason']).toBe('rule-does-not-resolve');
  // The quoted value does not swallow the fields after it.
  expect(read.record.fields['actor']).toBe('ana');
});

it('reads the tool door\'s line, with its actor first', () => {
  const line = formatAccessLine('allow', { actor: 'alice', tool: 'peek', resource: '/srv/project/a.txt', rule: 'folder:/srv/project' });
  expect(line).toBe('access allow actor=alice tool=peek resource=/srv/project/a.txt rule=folder:/srv/project');
  const read = parseAccessLine(line);
  if (read?.ok !== true) throw new Error(`not read: ${JSON.stringify(read)}`);
  expect(read.record.fields).toMatchObject({ actor: 'alice', tool: 'peek' });
});

it('reads a stamped daemon log line, keeping the time and the level', () => {
  const at = '2026-12-01 01:20:11.123';
  const read = parseAccessLine(`${at} [warning] access deny actor=ana action=file:get resource=/etc/shadow rule=folder:/srv reason=outside-rule`);
  if (read?.ok !== true) throw new Error(`not read: ${JSON.stringify(read)}`);
  expect(read.record.stamp).toBe(`${at} [warning]`);
  expect(read.record.level).toBe('warning');
  expect(read.record.at?.toISOString()).toBe(new Date(new Date().getFullYear(), 11, 1, 1, 20, 11, 123).toISOString());
  expect(read.record.fields['actor']).toBe('ana');
});

it('reads a line written before actor= existed, and says nothing it did not read', () => {
  const read = parseAccessLine('access deny tool=peek resource=- rule=folder:/srv reason=no-declared-resource');
  if (read?.ok !== true) throw new Error(`not read: ${JSON.stringify(read)}`);
  expect(read.record.fields['actor']).toBeUndefined();
  expect(read.record.fields['tool']).toBe('peek');
});

it('folds an unquoted space back into the value it split', () => {
  const read = parseAccessLine('access deny actor=ana action=file:get resource=/srv/my project/a.txt rule=folder:/srv reason=outside-rule');
  if (read?.ok !== true) throw new Error(`not read: ${JSON.stringify(read)}`);
  expect(read.record.fields['resource']).toBe('/srv/my project/a.txt');
  expect(read.record.fields['rule']).toBe('folder:/srv');
  expect(read.record.fields['reason']).toBe('outside-rule');
});

it('is nothing for an ordinary log line, and a problem for a line that says access and cannot be read', () => {
  expect(parseAccessLine('Listening on http://127.0.0.1:4242')).toBeUndefined();
  expect(parseAccessLine('2026-12-01 01:20:11.123 [info] tools changed')).toBeUndefined();
  const read = parseAccessLine('access deny nonsense');
  expect(read?.ok).toBe(false);
});

it('leaves nothing on the line for a field the writer did not have', () => {
  expect(formatAccessLine('deny', { actor: 'ana', reason: 'no-grant', detail: undefined }))
    .toBe('access deny actor=ana reason=no-grant');
});
