---
title: Five small host fixes from beorn's fork - implemented
date: 2026-12-02
refs:
  - git://406d54063bfe3dd4d0d47931c55f77545840ce32
  - "[code://packages/sdk/src/machines/terminals.ts](../../../../packages/sdk/src/machines/terminals.ts)"
  - "[code://packages/sdk/src/repo/hardened.ts](../../../../packages/sdk/src/repo/hardened.ts)"
  - "[code://packages/sdk/src/host/sleep.ts](../../../../packages/sdk/src/host/sleep.ts)"
  - "[code://packages/server/src/redaction.ts](../../../../packages/server/src/redaction.ts)"
---

Five small fixes that beorn's fork carries are now in the host, each made on its own.

## What was built

- [`code://packages/sdk/src/machines/terminals.ts`](../../../../packages/sdk/src/machines/terminals.ts) - a session's zsh terminal sets `VSCODE_AGENT_ZSH_FIXUPS=1`, so `!` does not open a history expansion and `#` starts a comment.
- [`code://tsconfig.base.json`](../../../../tsconfig.base.json) - `types: ["node"]`, so a `@types` package above the checkout cannot change what compiles.
- [`code://packages/sdk/src/host/sleep.ts`](../../../../packages/sdk/src/host/sleep.ts) - a sleep refusal names the watcher's channel, client and socket.
- [`code://packages/sdk/src/repo/hardened.ts`](../../../../packages/sdk/src/repo/hardened.ts) - every hardened `git diff` carries `-c diff.autoRefreshIndex=false`, so a background read leaves `.git/index` alone.
- [`code://packages/sdk/src/sessions/changes.ts`](../../../../packages/sdk/src/sessions/changes.ts) - Branch Changes rows and a commit prompt's file list take only the paths `--numstat` lists. A rename and a binary file still count.
- [`code://packages/server/src/redaction.ts`](../../../../packages/server/src/redaction.ts) - a URL that already carries `<redacted>` gets no second marker.

## Verified

- `pty.test.ts` (51 tests), `session-sleep.test.ts` (41), `git-hardened.test.ts` (9, with a real repository whose index is unchanged after a diff), `changes-branch.test.ts`, `changewords.test.ts` and `redaction.test.ts` (3).
- `pnpm build`, `tsc`, `pnpm boundary`, and the sdk, server and computer suites pass.
- The zsh fixup was not run by hand, which needs a machine with zsh.

## Departures from the plan

- Task 04 was extended on Softov's word. A file that only `--name-status` lists makes no Branch Changes row nor commit prompt entry.

## Left for later

- Nothing.
