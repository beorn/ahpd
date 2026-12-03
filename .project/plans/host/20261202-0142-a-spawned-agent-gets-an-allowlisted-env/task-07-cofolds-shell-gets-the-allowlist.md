---
title: cofold's shell gets the allowlist
status: done
depends: [task-02-a-pass-list-is-read-and-checked.md]
layer: "agent-cofold"
refs:
  - file:///github/cofold/.project/briefs/the-shell-takes-an-environment.md - the `@cofold/tools` change this task waits on, a brief in cofold
  - "[code://packages/agent-cofold/src/capabilities.ts#L68-L90](../../../../packages/agent-cofold/src/capabilities.ts#L68-L90) - `withShellEnv` puts the record's variables in front of each command"
  - "[code://packages/agent-cofold/src/turnagent.ts#L392-L399](../../../../packages/agent-cofold/src/turnagent.ts#L392-L399) - the turn's capabilities, given `start.env`"
  - npm://@cofold/tools@0.5.0 - `dist/shell.d.ts`, `shell({ env })` and `execShell({ env })` take the whole environment a command runs with; absent, it inherits `process.env`
---

## Objective

Every command of cofold's own shell runs with the base, and the record's `env` over it, as pi's shell does.

## Files

- `UPDATE: packages/agent-cofold/src/capabilities.ts:68-90` - the shell runs from the base with the record's variables over it.
- `UPDATE: packages/agent-cofold/src/turnagent.ts:392-399` - the base reaches `capabilitiesOf`.
- `UPDATE: packages/agent-cofold/package.json` - `@cofold/tools` at the release whose shell takes an `env`.
- `UPDATE: packages/agent-cofold/test/agent-cofold-shell.test.ts` - the cases in *Validation*.

## Steps

1. Run `npm view @cofold/tools versions` and find the release whose `shell` takes `env`, as the cofold brief `the-shell-takes-an-environment` describes.
2. Stop and ask Softov when npm has no such release.
3. Hand `Start.childEnv` to `capabilitiesOf` beside `start.env`.
4. Give the `shell` capability the base with the record's `env` over it as its `env`.
5. Drop the `export` prefix of `withShellEnv`, which the `env` option replaces.
6. Keep leaving out cofold's shell where the host's `bash` stands in for it.

## Validation

- `packages/agent-cofold/test/agent-cofold-shell.test.ts`: a command's environment has no test variable outside the base.
- The same file: the record's variable still reaches the command.
- The agent-cofold suite passes.

## Resume

- Done with `@cofold/tools@0.5.0`: `capabilitiesOf` gives the shell capability `env` (`{ ...start.childEnv, ...start.env }`), `withShellEnv` and `assignmentsFor` are gone, and `agent-cofold-shell.test.ts` has the base and record cases. `shellFamilyOf` stays for the question's language.
