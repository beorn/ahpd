---
title: pi runs without its own tools
status: done
depends: []
layer: "agent-pi"
refs:
  - "[code://packages/agent-pi/src/plugin.ts#L87](../../../../packages/agent-pi/src/plugin.ts#L87) - `RECORD_FIELDS`"
  - "[code://packages/agent-pi/src/plugin.ts#L125-L135](../../../../packages/agent-pi/src/plugin.ts#L125-L135) - the record schema"
  - "[code://packages/agent-pi/src/backend.ts#L316-L345](../../../../packages/agent-pi/src/backend.ts#L316-L345) - the shell tool and `createAgentSessionFromServices`"
  - git://492047737 - beorn's version
---

## Objective

A pi record with `builtinTools: false` builds pi with `noTools: 'builtin'` and without the shell tool that carries the record's variables.
A start that still finds a built-in tool active is refused, and the active tools are logged.

## Files

- `UPDATE: packages/agent-pi/src/plugin.ts:87` - `builtinTools` among the record fields.
- `UPDATE: packages/agent-pi/src/plugin.ts:125-135` - its schema and description, beside `hostTools`, and the plugin option.
- `UPDATE: packages/agent-pi/src/backend.ts:316-345` - `noTools: 'builtin'` and `excludeTools`, no rebuilt shell tool, and the check of the active tools.
- `UPDATE: packages/agent-pi/test/agent-pi-tools.test.ts` - the cases in *Validation*.
- `UPDATE: packages/agent-pi/test/fake-pi.ts` - the fake reports its active tools.

## Steps

1. Add `builtinTools` to the record fields and the plugin options, on by default.
2. With it off, open pi with `noTools: 'builtin'` and `excludeTools` naming pi's tools.
3. With it off, build no shell tool for the record's variables.
4. Read pi's active tools after it opens.
5. When one of pi's own tools is active, log the active tools and fail the start, naming the tool.

## Validation

- `packages/agent-pi/test/agent-pi-tools.test.ts`: `builtinTools: false` opens pi with `noTools: 'builtin'`, keeps the host's tools, and builds no shell tool.
- The same file: a fake that keeps `bash` active fails the start with `bash` in the message.
- The same file: that start logs the active tools.
- The agent-pi suite passes.

## Resume

