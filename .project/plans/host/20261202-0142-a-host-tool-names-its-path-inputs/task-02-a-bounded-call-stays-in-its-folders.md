---
title: A bounded call stays in its folders
status: done
depends: [task-01-a-host-tool-declares-its-path-inputs.md]
layer: "sdk host"
refs:
  - "[code://packages/sdk/src/host/tooling.ts#L3055-L3070](../../../../packages/sdk/src/host/tooling.ts#L3055-L3070) - a session's tool run"
  - "[code://packages/sdk/src/host/tooling.ts#L2889](../../../../packages/sdk/src/host/tooling.ts#L2889) - a sessionless tool run"
---

## Objective

Before a host tool runs, each declared path input passes the session owner's folders, and a relative one is refused.

## Files

- `UPDATE: packages/sdk/src/host/tooling.ts:3055-3070` - the check before `one.run` in a session.
- `UPDATE: packages/sdk/src/host/tooling.ts:2889` - the check for a sessionless caller, against the caller's principal.
- `UPDATE: packages/sdk/test/file-access.test.ts` - the tool cases.

## Steps

1. Read each input `paths` names, and skip one that is absent or not a string.
2. Take a `file:` URI as its path, and skip a URI of another scheme.
3. Refuse a relative path with an error result that names the input.
4. Ask `reaches` for the session owner's principal, and answer an error result when it is outside.
5. Leave the call to plan A's ask path when the path is under an ask rule.

## Validation

- An `ahp_resource` call on `/etc/hostname` in a `member` session answers an error under `controlled`.
- A `create_session` call with `workspace: "relative"` answers an error that names `workspace`.
- A `vscode-agent-client://` URI passes the check.
- `node tools/test-run.mjs packages/sdk/test/file-access.test.ts` passes.

## Resume

Done. `host/toolpaths.ts` finds the paths and asks `reach.ts`; `tooling.ts` runs the check before `one.run` for a session and a sessionless caller; `spawn.ts` counts a declared path under an ask rule as a managed ask.
