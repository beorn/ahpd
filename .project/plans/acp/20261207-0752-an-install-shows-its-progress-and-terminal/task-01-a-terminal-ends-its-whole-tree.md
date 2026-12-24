---
title: A terminal ends its whole tree
status: done
depends: []
layer: sdk, server
refs:
  - "[code://packages/sdk/src/machines/terminals.ts#L945-L964](../../../../packages/sdk/src/machines/terminals.ts#L945-L964) - `close`, which kills the group on pipes and only the shell under a pty"
  - "[code://packages/sdk/src/types/terminals.ts#L263-L271](../../../../packages/sdk/src/types/terminals.ts#L263-L271) - `Pty`, the port a pseudoterminal is handed in through"
  - "[code://packages/server/src/pty.ts](../../../../packages/server/src/pty.ts) - the Bun pseudoterminal, and `node-pty` on Node, both of which know their pid"
  - "[code://packages/agent-acp/src/install.ts#L39-L48](../../../../packages/agent-acp/src/install.ts#L39-L48) - `endTree`, what the install's limit does today"
---

## Objective

A host terminal can be ended with every process in its group, at once, under a pty as on pipes. The install's limit uses it, so the limit still ends the whole process tree once the line runs in a terminal.

## Files

- `UPDATE: packages/sdk/src/types/terminals.ts:263-271` - `Pty` gains an optional `pid`; `Terminal` gains an optional `end()`.
- `UPDATE: packages/sdk/src/machines/terminals.ts:945-964` - the store's terminal answers `end()`: the group by the pty's pid, else as `close` does on pipes, and `taskkill /T /F` on Windows.
- `UPDATE: packages/server/src/pty.ts` - the Bun pseudoterminal says its pid.
- `UPDATE: packages/server/test/server-pty.test.ts` - the Bun pseudoterminal says its pid.
- `CREATE: packages/server/test/terminal-end.test.ts` - `end` on pipes and under a real pseudoterminal.

## Steps

1. Add `readonly pid?: number` to `Pty`, with a note that `node-pty` and Bun both have one.
2. Add `end?(): void` to `Terminal`: end the process and its group with `SIGKILL`, and let go.
3. Answer `end` in the store's terminal: under a pty with a pid, kill `-pid`; on Windows, end the tree by pid; else run `close`.
4. Make the Bun pseudoterminal answer `pid` from its subprocess.
5. Add a case that starts a child which ignores a hang-up, on pipes and under a pty, calls `end`, and finds the shell and the child gone.

## Validation

- `node tools/test-run.mjs packages/server/test/terminal-end.test.ts packages/server/test/server-pty.test.ts` passes; the pty case returns early where `node-pty` does not load.
- `pnpm typecheck` passes.

## Resume

Done 2026-12-07. The cases live in `packages/server`, not `packages/sdk`, because a real pseudoterminal needs the daemon's `node-pty` loader. The child in the case ignores a hang-up: with a plain child, `close` under a pty also ended it, so the case did not tell `end` from `close`. With the hang-up ignored, `close` fails the pty case and `end` passes it.
