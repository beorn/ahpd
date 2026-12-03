---
title: A setting disposes an orphan row
status: done
depends: []
layer: "sdk host, server config, docs"
refs:
  - "[code://packages/sdk/src/host/lifecycle.ts#L809-L945](../../../../packages/sdk/src/host/lifecycle.ts#L809-L945) - `removeSession`"
  - "[code://packages/sdk/src/host/lifecycle.ts#L729-L741](../../../../packages/sdk/src/host/lifecycle.ts#L729-L741) - `deletedInside`, the agent's delete inside a machine, which an orphan skips"
  - "[code://packages/sdk/src/host/actions.ts#L296](../../../../packages/sdk/src/host/actions.ts#L296) - `unavailableProvider` read on the host context"
  - "[code://packages/server/src/commands/options.ts#L791-L800](../../../../packages/server/src/commands/options.ts#L791-L800) - the schema of `silentClients` and `agentOffSessions`"
---

## Objective

Under `orphanSessions: 'dispose'`, `disposeSession` and the `delete_session` tool remove a row whose recorded agent is not loaded.
The row, its chats, its checkpoint refs, its scratch folder and its machine's hold go; no agent is asked to delete anything.
Under `refuse`, the default, such a dispose is refused as today.

## Files

- `UPDATE: packages/sdk/src/host/lifecycle.ts:809-945` - the orphan branch of `removeSession`.
- `UPDATE: packages/sdk/src/host/context.ts:465` - `orphanSessions` on the context.
- `UPDATE: packages/sdk/src/types/host.ts:1001` - `HostOptions.orphanSessions`, with its comment.
- `UPDATE: packages/sdk/src/host.ts:1760` - read the option, with `refuse` as the default.
- `UPDATE: packages/sdk/src/host/actions.ts:641-646` - read the key again on a root config change.
- `UPDATE: packages/server/src/config.ts:396` - the key and its comment.
- `UPDATE: packages/server/src/rootconfig.ts:38-46` - the key in `DAEMON_KEYS` and in `LIVE`.
- `UPDATE: packages/server/src/commands/options.ts:791-800` - the schema entry, the `--orphan-sessions` flag and its default.
- `UPDATE: packages/server/src/commands/run.ts:1566` - pass the option to the host.
- `UPDATE: docs/server/CONFIGURE.md:129` - a row for the key.
- `UPDATE: docs/sdk/HOST.md:100` - a row for the key, and the key in the lists at lines 172 and 176.
- `UPDATE: packages/sdk/test/session-delete.test.ts` - the orphan cases.

## Steps

1. Keep `mayDispose` first, so the owner check holds for an orphan row.
2. Treat a row as an orphan when nothing holds it, it has no owner, and `unavailableProvider` names its agent.
3. Refuse an orphan with today's `No agent for session` error when the key is `refuse`.
4. Under `dispose`, read the folder, the chats and the machine's config before anything is forgotten.
5. Remove the checkpoint refs, as a normal dispose does.
6. Skip `deletedInside`, `deleted` and every `disposeProviderChat` call.
7. Forget the chats and the row, and call `ctx.leaveForgotten` with the config read in step 4.
8. Remove the scratch folder, drop the listed row, close its states and broadcast `root/sessionRemoved`, as a normal dispose does.
9. Log the dispose as an orphan's, with the agent it waited for.
10. Answer `null`, as every dispose answers.
11. Add the key to the host options, the context, the live root config read, the server's config and the docs.

## Validation

- Under `refuse`, disposing a waiting row throws `No agent for session` and changes nothing.
- Under `dispose`, the list has no row, every client gets `root/sessionRemoved`, and no agent's `delete` runs.
- Under `dispose`, a person who does not own the row gets "Only the session's owner can delete it."
- Under `dispose`, the session's scratch folder no longer exists.
- `node tools/test-run.mjs packages/sdk/test/session-delete.test.ts packages/server/test/server-root-config.test.ts` passes.
- `pnpm typecheck` passes.

## Resume

Four cases were added to `session-delete.test.ts`: the default refusal, the dispose, the non-owner refusal and the scratch folder.
The file passes, as does `server-root-config.test.ts`, with the key added to its list.
`pnpm exec tsc -p tsconfig.json --noEmit` and `pnpm boundary` pass.
The row is forgotten, so a later listing offers it again under the host's own name until task 02 marks it.
