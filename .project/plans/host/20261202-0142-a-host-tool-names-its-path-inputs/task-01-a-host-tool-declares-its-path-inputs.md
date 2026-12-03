---
title: A host tool declares its path inputs
status: done
depends: []
layer: "sdk tools"
refs:
  - "[code://packages/sdk/src/types/host.ts#L1465-L1500](../../../../packages/sdk/src/types/host.ts#L1465-L1500) - `HostToolCommon`"
  - "[code://packages/sdk/src/tools/index.ts#L39-L48](../../../../packages/sdk/src/tools/index.ts#L39-L48) - `ahp_resource`"
---

## Objective

`HostToolCommon` has `paths`, the names of the inputs that hold a path or a `file:` URI, and every host tool that takes one declares it.

## Files

- `UPDATE: packages/sdk/src/types/host.ts:1465-1500` - `paths?: string[]` on `HostToolCommon`.
- `UPDATE: packages/sdk/src/tools/index.ts:39-48` - `ahp_resource` declares `uri`.
- `UPDATE: packages/sdk/src/tools/session.ts` - `create_session` declares `workspace`, `set_workspace` declares `workspaceFolder`.
- `UPDATE: packages/sdk/src/tools/comments.ts` - `addComment` declares `resourceUri`, `listComments` declares `resource`.
- `UPDATE: packages/bot/src/provider.ts:271` - the bot tool declares `workspace`.
- `UPDATE: packages/tasks/src/plans.ts` - the tasks tools declare `folder`.
- `CREATE: packages/sdk/test/tool-path-inputs.test.ts` - the declarations.

## Steps

1. Add `paths` to `HostToolCommon`, with a comment on what it bounds.
2. Declare the inputs the *Files* list names.
3. Write a test that lists every host tool input whose name or description says path, folder, uri or workspace.
4. Make that test fail for such an input that no `paths` names, unless the test's own list excuses it.

## Validation

- `tool-path-inputs.test.ts` passes, and fails when you remove a declaration.
- `node tools/test-run.mjs packages/sdk/test/tool-path-inputs.test.ts` passes.

## Resume

Done. `paths` is on `HostToolCommon` and `BoundTool`. Declared by `ahp_resource`, `create_session`, `set_workspace`, the six comment tools, the plan tools (`scope.folder`) and `task_add`, `task_set` (`folder`). The bot has no tool with a path input.
