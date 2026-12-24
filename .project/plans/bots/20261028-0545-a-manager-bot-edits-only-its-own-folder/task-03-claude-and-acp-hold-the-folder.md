---
title: Claude and ACP hold the folder in every mode
status: done
depends:
  - task-02-the-host-holds-a-session-to-a-folder.md
layer: "packages/agent-claude, packages/agent-acp, packages/sdk"
refs:
  - "[code://packages/agent-claude/src/session/asking.ts#L425-L440](../../../../packages/agent-claude/src/session/asking.ts#L425-L440) - the hook where `alwaysAsks` is read"
  - "[code://packages/agent-claude/src/claude.ts#L880](../../../../packages/agent-claude/src/claude.ts#L880) - `alwaysAsks` handed to the session"
  - "[code://packages/sdk/src/tools/server.ts#L247-L254](../../../../packages/sdk/src/tools/server.ts#L247-L254) - `mayRun`, the host's MCP server's check for an ACP agent"
  - "[code://.project/plans/host/101-a-rule-makes-a-tool-call-ask-every-time/implemented.md](../../../../.project/plans/host/101-a-rule-makes-a-tool-call-ask-every-time/implemented.md) - how each backend was given `alwaysAsks`"
---

## Objective

Claude refuses a write outside the limit in every mode, `bypassPermissions` included. An ACP agent's write through the host's tools is refused, and its own writes are refused where it asks the host.

## Files

- `UPDATE: packages/agent-claude/src/claude.ts:880` - hand `refusesWrite` to the session beside `alwaysAsks`.
- `UPDATE: packages/agent-claude/src/session/context.ts` - `refusesWrite` on the session's options.
- `UPDATE: packages/agent-claude/src/session/asking.ts:425-440` - deny a write tool's call outside the limit in the `PreToolUse` hook.
- `UPDATE: packages/agent-acp/src/session/handlers.ts` - refuse a permission request for a write outside the limit.
- `UPDATE: packages/sdk/src/tools/server.ts:247-254` - refuse a host tool's write outside the limit in `mayRun`.
- `CREATE: packages/agent-claude/test/agent-claude-folder-limit.test.ts` - the cases for Claude.
- `CREATE: packages/agent-acp/test/agent-acp-folder-limit.test.ts` - the cases for ACP.

## Steps

1. Read the path of each write tool's input, as Claude's hook reads it for an edit rule.
2. Deny the call in the hook with the refusal's sentence, before the hook reads the mode.
3. Refuse an ACP permission request whose path is outside the limit, with the same sentence.
4. Refuse a host tool's call in `mayRun` where a declared path input is outside the limit.

## Validation

- `packages/agent-claude/test/agent-claude-folder-limit.test.ts`: the hook denies an `Edit` outside in `default`, `auto` and `bypassPermissions`.
- Cases: an `Edit` inside runs; a `Read` outside runs.
- `packages/agent-acp/test/agent-acp-folder-limit.test.ts`: the agent refuses a write request outside.
- `node tools/test-run.mjs` passes for `packages/agent-claude`, `packages/agent-acp` and `packages/sdk`.

## Resume

Done on 2026-12-05.

- Claude had no `PreToolUse` hook left: commit `6ad6c36d3` removed the rule hook of host/101 after it was built. `folderFirst` in `asking.ts` is a new one, named in the query only for a session with `refusesWrite`.
- The hook denies `Write`, `Edit`, `MultiEdit` and `NotebookEdit` by the path field `kinds.ts` names for each. It reads no mode, and the CLI runs it before its mode.
- ACP refuses a `fs/write_text_file` out of the folder with a `RequestError` that carries the sentence, since a plain Error reaches the agent as "Internal error".
- ACP's question for a write names its first location out of the folder. The host's refusal of task 02 then answers it, and nobody is asked.
- An ACP agent that writes a file with its own tool and asks nothing is not reached by this. The sandbox of task 05 is what holds its commands.
- Step 4 is not built. No host tool writes a file at a path it declares, and `create_session`'s `workspaceFolder` must reach the project, as the plan's *Answers* say.
- The fixture `test/fixtures/acp-server.mjs` gained `writeout` and `permedit`.
