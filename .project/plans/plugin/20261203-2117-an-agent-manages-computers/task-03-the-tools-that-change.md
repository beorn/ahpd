---
title: The tools make, start, stop, remove and run in a computer
status: done
depends: [task-02-the-read-tools.md]
layer: "computer plugin, docs"
refs:
  - "[code://packages/computer/src/provider.ts#L555-L610](../../../../packages/computer/src/provider.ts#L555-L610) - `computerMethods`: the grants and the calls the tools mirror"
  - "[code://packages/computer/src/tools.ts#L176-L190](../../../../packages/computer/src/tools.ts#L176-L190) - `run_in_computer`, which becomes sessionless"
---

## Objective

`create_computer`, `start_computer`, `stop_computer` and `remove_computer` are sessionless tools, and `run_in_computer` is sessionless too. A caller with no session makes a machine from a manifest, starts and stops one, removes one, and runs a command in one.

## Files

- `UPDATE: packages/computer/src/tools.ts` - add the four tools and make `run_in_computer` sessionless.
- `UPDATE: packages/computer/src/plugin.ts` - pass the provider and the catalogue refresh to `computerTools`.
- `UPDATE: packages/computer/package.json` - add the four names to the manifest's `tools`.
- `CREATE: packages/computer/test/computer-manage-tools.test.ts` - the tests of the four tools and the sessionless run.
- `UPDATE: packages/computer/test/computer-plugin.test.ts` - the tool list now holds the new names.
- `UPDATE: docs/plugins/COMPUTERS.md` - describe the tools and their grants.
- `UPDATE: docs/updates/v0_17.md` - one line under *Computers*.

## Steps

1. Add the provider and `refresh` to `computerTools`, as `computerMethods` takes them.
2. Add `create_computer`: it takes `name` and `manifest`, needs `computer:put`, calls `provider.create` with the caller as owner, and refreshes.
3. Add `start_computer` and `stop_computer`: each takes `name`, needs `computer:put`, keeps to the machines `find` allows, calls `provider.setState`, and refreshes.
4. Add `remove_computer`: it takes `name`, needs `computer:delete`, keeps to the machines `find` allows, calls `provider.destroy`, and refreshes.
5. Make `run_in_computer` sessionless, ask `computer:put`, and keep its text.
6. Answer a refusal with the sentence of `at.refusal`, and a machine the caller may not use with the sentence `find` gives.
7. Write the tests: each tool makes its change on the fake docker, a missing grant refuses, and another person's machine is not found.
8. Document the tools and add the release line.

## Validation

- `node tools/test-run.mjs packages/computer/test/computer-manage-tools.test.ts` passes.
- `node tools/test-run.mjs packages/computer`, `packages/sdk` and `packages/server` pass at the end.

## Resume


- Done 2026-12-03: the four tools and the sessionless `run_in_computer` are in `tools.ts`, the plugin passes the provider and refresh, docs and the release line are written. Tests: `computer-manage-tools.test.ts`.
