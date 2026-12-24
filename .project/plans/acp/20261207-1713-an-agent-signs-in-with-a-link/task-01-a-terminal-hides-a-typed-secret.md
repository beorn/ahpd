---
title: A terminal hides a typed secret
status: done
depends: []
layer: sdk
refs:
  - "[code://packages/sdk/src/machines/terminals.ts#L350-L374](../../../../packages/sdk/src/machines/terminals.ts#L350-L374) - `tell` and `said`, where each piece of output is kept and sent"
  - "[code://packages/sdk/src/machines/terminals.ts#L225](../../../../packages/sdk/src/machines/terminals.ts#L225) - `argvLine`, shared so the channel quotes a program as the store does"
  - "[code://packages/sdk/src/host/terminals.ts#L829-L883](../../../../packages/sdk/src/host/terminals.ts#L829-L883) - `ownedTerminal`, which gains `typeHidden`"
  - "[code://packages/sdk/src/types/host.ts#L2863-L2875](../../../../packages/sdk/src/types/host.ts#L2863-L2875) - `OwnedTerminal`"
---

## Objective

The host can type a secret into a terminal it owns, followed by Enter. From then on the terminal writes `<secret>` wherever its output holds the secret, in what it keeps and in what it sends. The store's quoting of a program and its arguments is shared, so a caller can build a line around it.

## Files

- `UPDATE: packages/sdk/src/types/terminals.ts` - `Terminal` gains an optional `hide(secret)`.
- `UPDATE: packages/sdk/src/machines/terminals.ts` - the store's terminal answers `hide`: `said` replaces each hidden secret and holds back a tail that could start one; the exit lets the tail go; `commandLine(shell, argv)` is exported.
- `UPDATE: packages/sdk/src/types/host.ts` - `OwnedTerminal` gains `typeHidden(text)`.
- `UPDATE: packages/sdk/src/host/terminals.ts` - `ownedTerminal` answers `typeHidden`.
- `CREATE: packages/sdk/test/terminal-hide.test.ts` - the cases in *Validation*.

## Steps

1. Add `hide?(secret: string): void` to `Terminal`, saying it replaces the secret with `<secret>` in all output from then on.
2. Keep a list of hidden secrets in the store's terminal, and a held tail.
3. Replace each hidden secret, the longest first, in the held tail and the new piece, inside `said`.
4. Hold back the longest end of the result that starts a hidden secret, and say the rest.
5. Say the held tail before `terminal/exited`, and when `hide` is called with nothing held.
6. Export `commandLine(shell, argv)` from the store, made of `kindOf` and `argvLine`.
7. Add `typeHidden(text)` to `OwnedTerminal`: throw where the terminal has no `hide`, else hide the text and write it with `\r` under a pty and `\n` on pipes.
8. Write the cases in *Validation*.

## Validation

- `packages/sdk/test/terminal-hide.test.ts` holds these cases, on a real shell on pipes:
  - a line that prints a hidden secret is kept and sent as `<secret>`, in the content and in each `terminal/data`;
  - a secret printed in two pieces is still replaced, and a tail that only looks like its start is said at the exit;
  - `typeHidden` reaches a program that reads one line, and a program that prints the line back shows `<secret>`;
  - each case fails with `hide` turned into a no-op.
- `node tools/test-run.mjs packages/sdk/test/terminal-hide.test.ts packages/sdk/test/host-terminal-owner.test.ts` passes.
- `pnpm typecheck` passes.

## Resume

Done 2026-12-07. The store also replaces a hidden value in the line a `terminal/commandExecuted` carries, since a pseudoterminal keeps typed input for it. A tail held back is said just before `terminal/exited`. The split case was checked to fail with the hold-back turned off, and the third case shows the value with `hide` turned off.
