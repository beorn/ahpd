---
title: An ACP server gets the allowlist
status: done
depends: [task-02-a-pass-list-is-read-and-checked.md]
layer: "agent-acp"
refs:
  - "[code://packages/agent-acp/src/connection.ts#L214-L231](../../../../packages/agent-acp/src/connection.ts#L214-L231) - the spawn and its comment on credentials"
  - "[code://packages/agent-acp/src/session/opening.ts#L654-L681](../../../../packages/agent-acp/src/session/opening.ts#L654-L681) - the env on this host and through a machine"
  - "[code://packages/agent-acp/src/catalog.ts#L476-L492](../../../../packages/agent-acp/src/catalog.ts#L476-L492) - a catalog read in a machine"
  - "[code://packages/agent-acp/src/plugin.ts#L447-L452](../../../../packages/agent-acp/src/plugin.ts#L447-L452) - the sign-in check that reads `process.env`"
  - "[code://packages/computer/src/byname.ts#L22-L31](../../../../packages/computer/src/byname.ts#L22-L31) - `dockerOwn`, the docker names"
---

## Objective

An ACP server on this host starts from `Start.childEnv` with the record's `env` over it.
Through a machine's program, the program also gets `DOCKER_*`, `SSH_AUTH_SOCK` and the machine's own `env`.
A row signs in from its key variable only when the record's `env` sets it.

## Files

- `UPDATE: packages/agent-acp/src/connection.ts:214-231` - `connectAcp` takes the base and spawns with `{ ...base, ...options.env }`; the comment says why.
- `UPDATE: packages/agent-acp/src/session/opening.ts:654-681` - the base on this host, and the base with the program's names through a machine.
- `UPDATE: packages/agent-acp/src/catalog.ts:476-492` - a catalog read takes the base from the plugin host.
- `UPDATE: packages/agent-acp/src/plugin.ts:117` - the `env` doc says it goes over the base, not the daemon's whole environment.
- `UPDATE: packages/agent-acp/src/plugin.ts:447-452` - the row's sign-in reads the record's `env` only.
- `UPDATE: packages/agent-acp/README.md` - a key in the daemon's environment needs a record `env` entry.
- `CREATE: packages/agent-acp/test/agent-acp-child-env.test.ts` - the cases in *Validation*.

## Steps

1. Give `connectAcp` an option for the base, and spawn with `{ ...base, ...options.env }`.
2. Log the held-back names with the sdk's once-per-command helper.
3. On this host, pass `start.childEnv` from `opening.ts`.
4. Through a machine, pass the base plus each `DOCKER_*` name and `SSH_AUTH_SOCK` from `process.env`, then the machine's `env`.
5. Pass the plugin host's base to both catalog spawns.
6. Remove `process.env[one]` from the row's sign-in check in `plugin.ts`.
7. Rewrite the `connectAcp` comment and the `env` description.

## Validation

- `packages/agent-acp/test/agent-acp-child-env.test.ts`: a fixture server prints its environment.
- It sees `PATH` and its record's variable, and not `ANTHROPIC_API_KEY` from the test process.
- The same file: through a fake machine program, the program sees `DOCKER_HOST` and `SSH_AUTH_SOCK`.
- The same file: a codex record with no `env` and `OPENAI_API_KEY` on the process sends no `authenticate`.
- The agent-acp suite passes.

## Resume

