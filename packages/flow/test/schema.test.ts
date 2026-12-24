/**
 * The form a client draws for a flow shows every field the example flows use, for each node's type.
 *
 * The conditions are resolved the way scena's `SchemaForm` does: an `allOf` entry whose `if` holds
 * adds its `then`.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { beforeAll, expect, it } from 'vitest';
import { schemaGaps } from '@ahpd/sdk';
import { flowSchema, matcherSchema, nodeSchema, optionSchema } from '../src/index.js';

type Schema = Record<string, unknown>;
type Bag = Record<string, unknown>;

const here = dirname(fileURLToPath(import.meta.url));
const examples = join(here, '..', 'examples');
const serverRequire = createRequire(join(here, '..', '..', 'server', 'package.json'));
let flows: Bag[] = [];

beforeAll(async () => {
  const { parseYaml } = await import(pathToFileURL(serverRequire.resolve('@cofold/yaml')).href) as { parseYaml: (text: string) => unknown };
  flows = readdirSync(examples).filter((one) => one.endsWith('.yaml'))
    .map((file) => parseYaml(readFileSync(join(examples, file), 'utf8')) as Bag);
});

const holds = (test: Schema, value: Bag): boolean => {
  for (const [key, sub] of Object.entries((test['properties'] ?? {}) as Record<string, Schema>)) {
    if (!(key in value)) return false;
    if (sub['const'] !== undefined && value[key] !== sub['const']) return false;
    if (Array.isArray(sub['enum']) && !sub['enum'].includes(value[key])) return false;
  }
  return true;
};

/** The fields a form shows for one value, and those it requires. */
const fieldsFor = (schema: Schema, value: Bag): { shown: Set<string>; required: Set<string> } => {
  const shown = new Set(Object.keys((schema['properties'] ?? {}) as Bag));
  const required = new Set((schema['required'] ?? []) as string[]);
  for (const part of (schema['allOf'] ?? []) as Schema[]) {
    if (!holds(part['if'] as Schema, value)) continue;
    const then = part['then'] as Schema;
    for (const key of Object.keys((then['properties'] ?? {}) as Bag)) shown.add(key);
    for (const key of (then['required'] ?? []) as string[]) required.add(key);
  }
  return { shown, required };
};

const check = (schema: Schema, value: Bag, where: string, problems: string[]): void => {
  const { shown, required } = fieldsFor(schema, value);
  for (const key of Object.keys(value)) if (!shown.has(key)) problems.push(`${where}: ${key} has no field`);
  for (const key of required) if (!(key in value)) problems.push(`${where}: ${key} is required`);
};

it('names every value it holds, so no field is drawn as a hole', () => {
  expect(schemaGaps(flowSchema)).toEqual([]);
});

it('shows every field the example flows use, for each node type', () => {
  const problems: string[] = [];
  for (const flow of flows) {
    check(flowSchema, flow, String(flow['id']), problems);
    for (const [id, node] of Object.entries(flow['nodes'] as Record<string, Bag>)) {
      const where = `${String(flow['id'])}.${id}`;
      check(nodeSchema, node, where, problems);
      for (const [i, option] of ((node['options'] ?? []) as Bag[]).entries()) {
        check(optionSchema, option, `${where}.options[${i}]`, problems);
        for (const [j, matcher] of ((option['match'] ?? []) as Bag[]).entries()) {
          check(matcherSchema, matcher, `${where}.options[${i}].match[${j}]`, problems);
        }
      }
    }
  }
  expect(problems).toEqual([]);
});

it('shows an ask its own fields and not a tool\'s', () => {
  const ask = fieldsFor(nodeSchema, { type: 'ask' });
  expect([...ask.shown]).toEqual(expect.arrayContaining(['text', 'menu', 'button', 'options', 'attempts', 'on_invalid', 'on_max']));
  expect(ask.shown.has('tool')).toBe(false);
  const tool = fieldsFor(nodeSchema, { type: 'tool' });
  expect([...tool.shown]).toEqual(expect.arrayContaining(['tool', 'params', 'as', 'on_error', 'next']));
  expect(tool.shown.has('options')).toBe(false);
  // A matcher shows values for contains and a pattern for regex
  expect(fieldsFor(matcherSchema, { type: 'contains' }).shown.has('values')).toBe(true);
  expect(fieldsFor(matcherSchema, { type: 'regex' }).shown.has('pattern')).toBe(true);
  expect(fieldsFor(matcherSchema, { type: 'br_document' }).shown).toEqual(new Set(['type']));
});
