---
title: A host terminal belongs to who asked for it
status: done
depends: []
layer: sdk
refs:
  - "[code://packages/sdk/src/host/terminals.ts#L194-L219](../../../../packages/sdk/src/host/terminals.ts#L194-L219) - `heldShell`, which the owned terminal opens through"
  - "[code://packages/sdk/src/host/terminals.ts#L449-L468](../../../../packages/sdk/src/host/terminals.ts#L449-L468) - `terminalInfo`, the list the owner rule filters"
  - "[code://packages/sdk/src/host/admission.ts#L393-L431](../../../../packages/sdk/src/host/admission.ts#L393-L431) - the session owner rule this one copies"
  - "[code://packages/sdk/src/host/actions.ts#L170-L225](../../../../packages/sdk/src/host/actions.ts#L170-L225) - the dispatch gate"
  - "[code://packages/sdk/src/host/root.ts#L900-L925](../../../../packages/sdk/src/host/root.ts#L900-L925) - the root snapshot for one connection"
  - "[code://packages/sdk/src/host.ts#L813-L870](../../../../packages/sdk/src/host.ts#L813-L870) - the root actions for one connection"
  - "[code://packages/sdk/src/host/tooling.ts#L3080-L3085](../../../../packages/sdk/src/host/tooling.ts#L3080-L3085) - the `ahp_terminals` tool's list"
  - "[code://packages/sdk/src/host/sessionmethods.ts#L1474-L1494](../../../../packages/sdk/src/host/sessionmethods.ts#L1474-L1494) - how `root/progress` is sent today"
---

## Objective

The host can open a terminal of its own for one person. Only that person, the root connection and a holder of `*:*` may list it, subscribe to it, read it, type into it or dispose it. The host can send `root/progress` to the same connections.

## Files

- `UPDATE: packages/sdk/src/host/context.ts` - the owner of each owned terminal, by URI, and the question whether one connection may see a terminal.
- `UPDATE: packages/sdk/src/host/terminals.ts` - `ownedTerminal`, a `shell` option on `heldShell`, `terminalInfo` for one connection, and the owner dropped when the terminal goes.
- `UPDATE: packages/sdk/src/host/admission.ts` - a command whose `channel` is an owned terminal is refused to anybody else.
- `UPDATE: packages/sdk/src/host/actions.ts` - a dispatch on an owned terminal is refused to anybody else.
- `UPDATE: packages/sdk/src/host/root.ts` - the root snapshot lists only the terminals the connection may see.
- `UPDATE: packages/sdk/src/host.ts` - `root/terminalsChanged` is projected per connection; `ownedTerminal` and `progress` on the host.
- `UPDATE: packages/sdk/src/host/tooling.ts` - `ahp_terminals` lists only what the session's owner may see.
- `UPDATE: packages/sdk/src/types/host.ts` - `Host.ownedTerminal`, `Host.progress` and their types.
- `CREATE: packages/sdk/test/host-terminal-owner.test.ts` - the owner rule over a real users file.
- `UPDATE: packages/sdk/test/users-read-census.test.ts` - the two new reads of `options.users`, classed as owner rules.

## Steps

1. Keep `terminalOwners`, a map from an owned terminal's URI to its owner's principal id, or `undefined` for the root, in the host context.
2. Add `mayTerminal(connection, uri)`: true with no users directory, for a terminal with no owner, for the root connection, for the owner and for a holder of `*:*`.
3. Add a `shell` option to `HeldShellOptions` and pass it to the store.
4. Add `ownedTerminal({ name, command, shell?, env?, owner, client })` that opens a held shell in the daemon's folder, claimed by the client, records the owner and says the root list.
5. Answer it with `{ uri, onData, exited, end, dispose }`, and answer `undefined` on a host with no terminal store.
6. Drop the owner wherever a terminal leaves the map: `disposeTerminal`, `dispose`, and a host close.
7. Refuse in `admit` any command whose `channel` is an owned terminal the connection may not see, with an access line and `-32009`.
8. Refuse in `applyDispatch` any action on an owned terminal the connection may not see, with an access line and a rejection.
9. Filter `terminals` in the root snapshot for each connection, and filter `root/terminalsChanged` in `projectActionForClient`.
10. Filter the `ahp_terminals` list by the session's owner.
11. Add `progress(owner, frame)` that sends `root/progress` to each root subscriber that may see the owner's terminals.
12. Write the cases in *Validation*.

## Validation

- `packages/sdk/test/host-terminal-owner.test.ts` holds these cases, over a users file with an owner, another member with every terminal grant, and an admin with `*:*`:
  - the owner's root snapshot and `root/terminalsChanged` list the terminal, and the other member's do not;
  - the other member's `subscribe` to it is refused, and the owner's and the admin's are answered;
  - the other member's `terminal/input` is refused and reaches no process, and the owner's reaches it;
  - the other member's `disposeTerminal` is refused and the terminal stays;
  - a `root/progress` frame reaches the owner and the admin and not the other member;
  - the `ahp_terminals` tool of the other member's session does not list it;
  - a host with no users directory lists it to every connection.
- `node tools/test-run.mjs packages/sdk` passes.

## Resume

Done 2026-12-07. The owner is kept as `user:<id>` or `plugin:<name>`, so a plugin and a person of one name are two owners. The `ahp_terminals` tool asks by the owner the session acts for, and a session with no recorded owner sees no owned terminal. The refusal at the gate is `-32009` with `@gate/terminal-others`, and the access line says `terminal:others`. Each case was checked to fail with the rule turned off. The census test of `options.users` reads needed the two new reads, which the plan did not know of.
