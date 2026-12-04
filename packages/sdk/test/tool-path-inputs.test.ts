import { expect, it } from 'vitest';
import { hostTools } from '../src/tools/index.js';

/*
 * A host tool names the inputs that hold a path.
 *
 * What a call is held to is what the tool declares, so a tool that takes a
 * path and does not say so runs with the host's reach. This walks every
 * input of every host tool and fails for one that reads like a path and that
 * neither declaration names, unless the list below excuses it with the reason.
 */

type Schema = { type?: unknown; description?: unknown; properties?: Record<string, Schema> };

/** Inputs that read like a path and hold none, with why. */
const EXCUSED: Record<string, string> = {
  // A filter on the listing: matches text in a working directory, reads nothing.
  'list_sessions.workspace': 'a filter over sessions the caller already lists',
  'list_sessions.path': 'a text the working directories are matched against',
  'create_session.relationship': 'an enum whose description mentions a workspace',
  // A link shown to a person; the host reads nothing from it.
  'add_artifact_or_reference.uri': 'registered for display and never read',
  'get_artifact_status.artifact': 'an id, link or URI matched against the recorded entries, and never opened',
};

/** Inputs that name a session by its `agent-host-session://` URI, which the host's own records answer. */
const SESSION_URIS = new Set(['session', 'into']);

const LOOKS = /path|folder|uri|workspace|resource/i;

const inputs = (schema: Schema | undefined, prefix = ''): { name: string }[] =>
  Object.entries(schema?.properties ?? {}).flatMap(([name, one]) => {
    const full = `${prefix}${name}`;
    const here = !SESSION_URIS.has(name) && one.type === 'string' && LOOKS.test(`${name} ${String(one.description ?? '')}`) ? [{ name: full }] : [];
    return [...here, ...inputs(one, `${full}.`)];
  });

it('names every input that reads like a path', () => {
  const missing: string[] = [];
  for (const tool of hostTools()) {
    const declared = new Set([...(tool.paths ?? []), ...(tool.resourceInputs ?? [])]);
    for (const { name } of inputs(tool.definition.inputSchema as Schema)) {
      if (declared.has(name) || `${tool.definition.name}.${name}` in EXCUSED) continue;
      missing.push(`${tool.definition.name}.${name}`);
    }
  }
  expect(missing).toEqual([]);
});

it('declares the inputs the host reads a path from', () => {
  const declared = Object.fromEntries(hostTools().map((one) => [one.definition.name, one.paths ?? one.resourceInputs ?? []]));
  expect(declared.ahp_resource).toEqual(['uri']);
  expect(declared.create_session).toEqual(['workspace']);
  expect(declared.set_workspace).toEqual(['workspaceFolder']);
  expect(declared.addComment).toEqual(['resourceUri', 'resource']);
  expect(declared.listComments).toEqual(['resource']);
});

it('names only inputs the tool has', () => {
  for (const tool of hostTools()) {
    for (const name of [...(tool.paths ?? []), ...(tool.resourceInputs ?? [])]) {
      const top = (tool.definition.inputSchema as Schema).properties ?? {};
      expect(Object.hasOwn(top, name), `${tool.definition.name}.${name}`).toBe(true);
    }
  }
});
