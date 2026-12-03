---
title: The sdk builds an allowlisted environment
status: done
depends: []
layer: "sdk"
refs:
  - "[code://packages/sdk/src/machines/shellenv.ts#L1-L41](../../../../packages/sdk/src/machines/shellenv.ts#L1-L41) - `isShellName` and the file shape the new one copies"
  - "[code://packages/sdk/src/types/agent.ts#L563-L576](../../../../packages/sdk/src/types/agent.ts#L563-L576) - `Start.shellEnv`, beside which `Start.childEnv` goes"
  - git://bcdbf7af3 - beorn's `childEnvironment` and its list of names
  - git://891ec1d90 - beorn's `looksLikeCredentialName`
---

## Objective

`@ahpd/sdk` exports the default list of names, `looksLikeCredentialName` and a check of `childEnvPass` entries.
It also exports `childEnvironment`, which builds a child's base from an environment and the pass entries.
`Start` carries the base as `childEnv`.

## Files

- `CREATE: packages/sdk/src/machines/childenv.ts` - the default list, `looksLikeCredentialName`, `childEnvPassProblems` and `childEnvironment`.
- `UPDATE: packages/sdk/src/types/agent.ts:563-576` - `Start.childEnv`, the base a backend spawns its agent from, documented beside `shellEnv`.
- `UPDATE: packages/sdk/src/index.ts` - export the new functions and the default list.
- `CREATE: packages/sdk/test/childenv.test.ts` - the cases in *Validation*.

## Steps

1. Write `DEFAULT_CHILD_ENV` with beorn's names from `git://bcdbf7af3`, each `LC_*` and `XDG_*` as a prefix, and no `SSH_AUTH_SOCK`.
2. Write `looksLikeCredentialName` with beorn's last words and provider prefixes from `git://891ec1d90`.
3. Write `childEnvPassProblems(entries)`: one line for an entry that is not `NAME`, `NAME*` or `!NAME` with a shell name.
4. Add one line to `childEnvPassProblems` for an added `NAME` or `NAME*` whose name looks like a credential.
5. Write `childEnvironment(base, pass)`: take the default names, add the pass entries, then drop each `!NAME`.
6. Skip a name that a prefix selects when `looksLikeCredentialName` answers true for it.
7. Return the names held back too, so a spawn can log them.
8. Write `heldBackLog(command, names, log)`: log the held-back names once per command, names only, at `info`.
9. Add `Start.childEnv` to `types/agent.ts`, with a doc that a backend spawns from it and never from `process.env`.

## Validation

- `packages/sdk/test/childenv.test.ts`: the default list passes `PATH`, `HOME` and `XDG_CONFIG_HOME`, and holds back `ANTHROPIC_API_KEY` and `SSH_AUTH_SOCK`.
- The same file: `A*` passes `AMP_SKIP_UPDATE_CHECK` and not `ANTHROPIC_API_KEY`; `!TZ` removes `TZ`; a name set nowhere is absent, not empty.
- The same file: `childEnvPassProblems` refuses `GITHUB_TOKEN`, `2FA` and `a-b`, and accepts `SSH_AUTH_SOCK` and `!LANG`.
- The same file: a second log call for the same command says nothing.
- `pnpm -s typecheck` passes.

## Resume

