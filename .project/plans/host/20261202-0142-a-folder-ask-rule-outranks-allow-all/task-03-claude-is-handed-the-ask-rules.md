---
title: Claude is handed the ask rules
status: done
depends: [task-02-an-ask-path-is-a-managed-ask.md]
layer: "sdk host"
refs:
  - "[code://packages/sdk/src/host/spawn.ts#L1474](../../../../packages/sdk/src/host/spawn.ts#L1474) - the start's policy, where the owner is known"
  - "[code://packages/sdk/src/host/sessionconfig.ts#L359-L367](../../../../packages/sdk/src/host/sessionconfig.ts#L359-L367) - `schemaPolicy`, the host-wide managed settings"
  - "[code://packages/agent-claude/src/managed.ts#L87-L100](../../../../packages/agent-claude/src/managed.ts#L87-L100) - a managed `Read` or `Write` rule in Claude's grammar"
---

## Objective

A session's start carries its owner's ask rules in `managedSettings.permissions.ask`.
Claude's CLI then asks for a read or a write there that it would allow by itself.

## Files

- `UPDATE: packages/sdk/src/host/spawn.ts:1474` - the start's `managedSettings` adds the owner's ask rules as `Read` and `Write` rules.
- `UPDATE: packages/sdk/test/ask-rules.test.ts` - the start cases.
- `UPDATE: packages/agent-claude/test/agent-claude-managed.test.ts` - the CLI's settings carry the rules.

## Steps

1. Write each `folder:<path>` entry as `Read(<path>/**)` and `Write(<path>/**)`.
2. Write each `file:<path>` entry as `Read(<path>)` and `Write(<path>)`.
3. Add them to the `ask` list of the start's managed permissions, after the operator's own.
4. Keep the host-wide `schemaPolicy` as it is, since it has no owner.
5. Check that agent-claude's `claudeManagedSettingsOf` writes them as managed ask rules.

## Validation

- A start for an owner with a `folder:` rule carries the two rules in `managedSettings.permissions.ask`.
- A start for a session with no owner carries the operator's rules only.
- agent-claude's managed settings hold `Read(/srv/x/**)` and `Edit(/srv/x/**)` as ask rules.
- `node tools/test-run.mjs packages/sdk/test/ask-rules.test.ts` passes, and so does the agent-claude managed test.

## Resume
