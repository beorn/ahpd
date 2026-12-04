import { expect, it } from 'vitest';
import { advancedToolsAlias } from '../src/plugins.js';

/*
 * The daemon's old key `advancedTools` is the computer plugin's option `tools`
 * for one release. Only a spec of `@ahpd/computer` takes it.
 */
it('sets tools on the computer plugin when advancedTools is on', () => {
  const answer = advancedToolsAlias(['@ahpd/computer', { name: '@ahpd/computer', options: { max: 2 } }], true);
  expect(answer.moved).toBe(true);
  expect(answer.specs).toEqual([
    { name: '@ahpd/computer', options: { tools: true } },
    { name: '@ahpd/computer', options: { max: 2, tools: true } },
  ]);
});

it('leaves a spec that says tools itself, another plugin, and a daemon with the key off', () => {
  const own = { name: '@ahpd/computer', options: { tools: false } };
  const other = { name: '@ahpd/bot', options: {} };
  const on = advancedToolsAlias([own, other, '@ahpd/push'], true);
  expect(on).toEqual({ specs: [own, other, '@ahpd/push'], moved: false });
  const off = advancedToolsAlias(['@ahpd/computer'], false);
  expect(off).toEqual({ specs: ['@ahpd/computer'], moved: false });
});
