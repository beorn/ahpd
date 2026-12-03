---
title: An access line names its actor
status: done
depends: []
layer: "sdk host"
refs:
  - "[code://packages/sdk/src/host/admission.ts#L344-L352](../../../../packages/sdk/src/host/admission.ts#L344-L352) - `denied`"
  - "[code://packages/sdk/src/log.ts#L12-L30](../../../../packages/sdk/src/log.ts#L12-L30) - the logger"
---

## Objective

Every access refusal and every allowed write is one line in beorn's format, with the actor and how its id was proven.

## Files

- `CREATE: packages/sdk/src/host/accesslines.ts` - the actor record and `accessLine`.
- `UPDATE: packages/sdk/src/host/admission.ts:344-352` - `denied` writes a line before it throws.
- `UPDATE: packages/sdk/src/host/reach.ts` - a folder refusal and an allowed write write a line.
- `UPDATE: packages/sdk/src/host/gate.ts` - a `session:others` refusal writes a line.
- `UPDATE: packages/sdk/src/host/tooling.ts` - a tool path refusal writes a line.
- `CREATE: packages/sdk/test/access-lines.test.ts` - the cases in *Validation*.

## Steps

1. Read the line format and the actor record in beorn's `git://f64c574c1` and `git://3170cd1e6`.
2. Write `accessLine` to that format, with no token and no secret in any field.
3. Name the actor as a person, a plugin, root or nobody, with how its id was proven.
4. Call it at each refusal point the plan names, at `warn`.
5. Call it for each allowed write, at `info`.
6. Write one line for each turn's start, with its actor.

## Validation

- `access-lines.test.ts`: a refused `resourceRead`, a refused subscribe and a refused tool path each write one line.
- An allowed `resourceWrite` writes one line at `info`.
- No line holds the connection token or a sign-in token.
- `node tools/test-run.mjs packages/sdk/test/access-lines.test.ts` passes.

## Resume

Built. The line format and the actor record are beorn's, in `packages/sdk/src/host/accesslines.ts`, and `accessLine` writes a refusal at `warn` and an allow at `info`.
The hab instance of `git://3170cd1e6` is not ported: `HostOptions` has no `habIdentity` on main, so the `hab-*` fields of a turn line read `absent`.
`git://951a7280b` is not ported.

Covered refusal points, each found with `rg "RpcError\(-32009|outsideFolders|mustReach|holdCallToFolders"`:

- `host/admission.ts`: `denied` (grant), a method classified nowhere, `ownerOfSession` (`session:others`, and a session-scoped command with no channel), and the `fileWatch` folder check.
- `host/actions.ts`: a dispatched action refused for a grant, and for `session:others`.
- `host/reach.ts`: `mustReach`, which serves `vscodemethods.ts`, `chatactions.ts`, `terminals.ts` and `sessionmethods.ts` (session folders).
- `host/resourcemethods.ts`: `reachable`, `listing` and `resourceResolve`; and one allow line for `resourceWrite`, `resourceDelete`, `resourceMkdir`, `resourceMove` and `resourceCopy`.
- `host/toolpaths.ts` and `host/tooling.ts`: a host tool path outside the folders, a relative path, a session whose owner the users file does not name, and the `/mcp` refusal of a tool the operator's `eligibleForAutoApproval` names.
- `host.ts`: one `turn` line per turn start with its actor. It is not an `access` line, so `ahpd audit` does not list it.

Covered in the second round, since the plan's Answers say the lines are each refusal and the allow of each write:

- `host.ts`: one wrapper on every `x-` command a daemon or a plugin serves writes a deny line for a `-32009` its own check throws, with the connection as the actor. This covers `access/tokens.ts`, `access/people.ts`, `usage/usage.ts`, `kinds/operations.ts` and `lists/processes.ts` without a logger in each of them.
- `host/sessionmethods.ts`: `session:trust` and `computer:write` on a place the agent names, a chat moved to an agent the person may not use, and `admitted` refusing a session or a chat's agent. `requireWorkspaceAuthority` takes a log and writes the owner refusal.
- `host/automations.ts`: each run refusal that is an owner or grant one (`computer:write`, a person not signed in, `session:read`, a chat that is somebody else's, `admitted`, `session:create`, `chat:create`) as the owner the run acts for, and the plugin's `session:trust`.
- `host/lifecycle.ts`: `mayDispose`, for both an owner string and a principal.
- `host/spawn.ts`: a call the host refuses outright (`managedSays === 'deny'`, `isForbiddenSnapshotWrite`, `isDeniedByPermissions`, answered `host_policy`) writes one deny line as the session's owner, with the tool and the path and never the command line. An ask that waits for a person writes nothing.
- `tunnels/channel.ts`, `agents/channel.ts`, `connectors/bindings.ts` and `connectors/channel.ts` ("belongs to X, so Y may not use it"): each is built by `ownerRefusal` in `rpc.ts`, still `INVALID_PARAMS` with the same message, with `data: { access: 'deny', rule: 'owner', record }`. The one catch in `host.ts`'s request handler, which every method passes through whichever door it came by (a served command, a record write, a `createSession` config), writes the line for it with the connection as actor and the record as the resource, so none needed its own catch.
- `server/commands/scopes.ts` and `user.ts`: a command refused over HTTP for a grant or as deployment-token-only writes a line to the daemon's log, through `writeRefusalsTo`, which `run.ts` gives its log.

Left out on purpose:

- `-32003` sites (`routing.ts`, `terminals.ts`, `lifecycle.ts` already-exists, `handshake.ts` client id): a name taken or a client id that is another person's. A name clash is not a grant, an owner rule or a folder, and the client id check is a connection problem, not a decision about a resource.
- `chatactions.ts` and `actions.ts` `refuse(...)` for an unknown chat, a read-only chat, a subagent chat, and `spawn.ts` `ctx.refuse` of a backend's relayed rejection: the state of a chat or a backend's word, not an access rule.
- `server/commands/restart.ts` and `update.ts` REFUSED: the daemon declining its own restart or update, not a person being refused.
- `access/users.ts` "a token may not hold what its person does not": thrown as an `Error` on the token command, which `tokens.ts` answers as `-32009`, so the served-method wrapper writes its line.

`packages/sdk/test/users-read-census.test.ts` needed no new row: no read of `options.users` was added.
