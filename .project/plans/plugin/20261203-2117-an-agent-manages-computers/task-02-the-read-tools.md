---
title: Two read tools list a host's computers and read one
status: done
depends: [task-01-the-option-tools.md]
layer: "computer plugin, docs"
refs:
  - "[code://packages/computer/src/tools.ts#L54-L77](../../../../packages/computer/src/tools.ts#L54-L77) - `usable` and `find`, reused for who may see which machine"
  - "[code://packages/sdk/src/tools/session.ts#L795-L825](../../../../packages/sdk/src/tools/session.ts#L795-L825) - the pattern of a sessionless tool with a `grant`"
  - "[code://packages/computer/src/plugin.ts#L1498](../../../../packages/computer/src/plugin.ts#L1498) - `occupants`, the sessions inside each machine"
---

## Objective

`list_computers` and `get_computer` are sessionless tools that need `computer:get`. The first names each machine the caller may use. The second answers one machine's state and the sessions inside it. Neither reads a log.

## Files

- `UPDATE: packages/computer/src/tools.ts` - add the two tools and an option `sessionsOf`.
- `UPDATE: packages/computer/src/plugin.ts` - pass `sessionsOf` over `occupants` to `computerTools`.
- `UPDATE: packages/computer/package.json` - add the two names to the manifest's `tools`.
- `CREATE: packages/computer/test/computer-read-tools.test.ts` - the tests of the two tools.
- `UPDATE: docs/plugins/COMPUTERS.md` - describe the tools.
- `UPDATE: docs/updates/v0_17.md` - one line under *Computers*.

## Steps

1. Add `sessionsOf` to `ToolOptions`, and fill it from `occupants` in `plugin.ts`.
2. Add `list_computers`: sessionless, `grant: 'computer:get'`, `readOnlyHint`, and one row per machine `usable` allows, with its name, image, status, owner and team.
3. Add `get_computer`: it takes `id`, answers what `find` refuses with the same sentence, and answers the runtime's state and the ids from `sessionsOf`.
4. Check `at.may('computer:get')` in both before any read, and answer `at.refusal` without it.
5. Add the names to the manifest's `contracts.tools`.
6. Write the test with the fake docker: a person lists their own, their team's and the host's, and not another person's; a call without the grant is refused.
7. Document the tools and add the release line.

## Validation

- `node tools/test-run.mjs packages/computer/test/computer-read-tools.test.ts` passes.
- The tests wait by the clock with `WAIT_MS` from `tools/wait.ts`, never by counting ticks.

## Resume

Done 2026-12-03. `get_computer` answers the runtime state, not a log, and `sessionsOf` reads the plugin's `occupants`.

