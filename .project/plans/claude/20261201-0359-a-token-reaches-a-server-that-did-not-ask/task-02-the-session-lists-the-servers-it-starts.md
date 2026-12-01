---
title: The session lists the servers it starts
status: implemented
depends: []
layer: "agent-claude"
refs:
  - "[code://packages/agent-claude/src/session/servers.ts#L551-L569](../../../../packages/agent-claude/src/session/servers.ts#L551-L569) - `provisionalCustomizations`"
---

## Objective

Before a CLI answers, the session lists each server in `ctx.mcpServers` as `stopped`, under the id the CLI's answer gives it later.

## Files

- `UPDATE: packages/agent-claude/src/session/servers.ts:551-569` - add the servers of `ctx.mcpServers` that the scan does not hold.
- `UPDATE: packages/agent-claude/test/` - the customizations suite; find it with `rg -ln "provisional" packages/agent-claude/test`.

## Steps

1. Pass the names of `ctx.mcpServers` to `customizationsOf` with the scan's names, without duplicates.
2. Check that a listed server keeps the same `id` once the CLI answers, so a client's `target` stays valid.
3. Add a case: a session with a record-declared server lists it as `stopped` before its CLI starts.

## Validation

- The case passes, and the existing customization cases pass.
- A targeted `authenticate` for that server is not refused by `targetOf` before the CLI starts.

## Resume
