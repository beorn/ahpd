import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { rewrite } from './dev-hooks.mjs';

const root = mkdtempSync(join(tmpdir(), 'dev-hooks-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

writeFileSync(join(root, 'index.ts'), '');
writeFileSync(join(root, 'plugin.ts'), '');
mkdirSync(join(root, 'node_modules', 'dep'), { recursive: true });
writeFileSync(join(root, 'node_modules', 'dep', 'index.ts'), '');
writeFileSync(join(root, 'node_modules', 'dep', 'plugin.ts'), '');

const at = (path: string): string => pathToFileURL(join(root, path)).href;

describe('rewrite', () => {
  it('maps a .js import of a .ts parent to the .ts beside it', () => {
    expect(rewrite('./plugin.js', at('index.ts'))).toBe('./plugin.ts');
  });

  it('reads a parent imported again by its path, without its query', () => {
    expect(rewrite('./plugin.js', `${at('index.ts')}?reload=1`)).toBe('./plugin.ts');
  });

  it('leaves a parent under node_modules alone, with a query or without', () => {
    expect(rewrite('./plugin.js', at('node_modules/dep/index.ts'))).toBe('./plugin.js');
    expect(rewrite('./plugin.js', `${at('node_modules/dep/index.ts')}?reload=1`)).toBe('./plugin.js');
  });

  it('leaves a .js with no .ts beside it alone', () => {
    expect(rewrite('./missing.js', `${at('index.ts')}?reload=1`)).toBe('./missing.js');
  });
});
