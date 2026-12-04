---
title: A spawned agent gets an allowlisted environment - implemented
date: 2026-12-03
refs:
  - git://ab321a0aebb52d56e691470bf9b4f9aae7a32f49 - #596, tasks 01 to 06
  - git://8a9f1a36aa4a699a8e1ef5197541cbf6afdabd86 - #640, task 07
  - "[code://packages/sdk/src/machines/childenv.ts](../../../../packages/sdk/src/machines/childenv.ts)"
  - "[code://packages/server/src/config.ts](../../../../packages/server/src/config.ts)"
  - "[code://packages/agent-pi/src/backend.ts](../../../../packages/agent-pi/src/backend.ts)"
  - "[code://packages/agent-cofold/src/turnagent.ts](../../../../packages/agent-cofold/src/turnagent.ts)"
---

A spawned agent no longer inherits the daemon's whole environment.
It starts from a fixed list of the daemon's variables, with the record's own `env` over it.
An operator changes the list with `childEnvPass` in `config.json`.

## What was built

- [`code://packages/sdk/src/machines/childenv.ts`](../../../../packages/sdk/src/machines/childenv.ts) - `childEnvironment` builds the base, and `looksLikeCredentialName` guards it. Held-back names are logged once per command, names only.
- [`code://packages/server/src/config.ts`](../../../../packages/server/src/config.ts) - the `childEnvPass` key. `NAME` and `NAME*` add names, and `!NAME` drops a default.
- A credential-like name in `childEnvPass` stops the start. A credential that a prefix selects is skipped.
- The base reaches each spawn as `Start.childEnv`.
- These spawns take it: an ACP server, the Claude CLI and its usage read, a machine's docker program, the host terminals and a joined host.
- [`code://packages/agent-pi/src/backend.ts`](../../../../packages/agent-pi/src/backend.ts) - pi's shell tool runs from the base, with the session's variables over it.
- [`code://packages/agent-cofold/src/turnagent.ts`](../../../../packages/agent-cofold/src/turnagent.ts) - cofold's shell takes the base through the `env` option of `@cofold/tools` 0.5.0, with the record's `env` over it. `withShellEnv` and `assignmentsFor` are gone.
- A record that relied on a daemon key is named in a start warning. The fix is `{ "fromEnv": "NAME" }` under its `env`, as the 0.17 notes say.
- `SSH_AUTH_SOCK` is not on the list, so an agent's `git push` over ssh needs it in `childEnvPass`.

## Verified

- #596: typecheck and boundary pass. The sdk, server, computer, agent-claude, agent-pi, agent-acp and agent-cofold suites passed before the rebase.
- #596 added `childenv.test.ts`, `child-env-pass.test.ts`, `agent-acp-child-env.test.ts`, `agent-claude-child-env.test.ts` and `agent-pi-shell-env.test.ts`.
- #640: `agent-cofold-shell.test.ts` runs a real command. A daemon-only variable does not reach it, a base and a record variable do, and the record's value wins.
- #640: `packages/agent-cofold` 20 files, 338 tests pass. `tsc` and `pnpm boundary` are clean.

## Departures from the plan

- Task 07 shipped in a second PR, #640, because it waited for the `@cofold/tools` 0.5.0 release.
- Review fix: two agent-claude tests pinned the old behaviour. The CLI's env is now built where the query is made, and they check that.
- When no base is given, cofold's shell falls back to `childEnvironment(process.env).env`, as pi's shell does.

## Left for later

- none.
