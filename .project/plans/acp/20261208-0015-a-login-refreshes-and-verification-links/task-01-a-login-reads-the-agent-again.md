---
title: A login reads the agent again
status: done
depends: []
layer: sdk, server
refs:
  - "[code://packages/sdk/src/agents/channel.ts#L1779-L1893](../../../../packages/sdk/src/agents/channel.ts#L1779-L1893) - `loginOne`, whose zero exit gains the probe"
  - "[code://packages/sdk/src/agents/channel.ts#L1656-L1736](../../../../packages/sdk/src/agents/channel.ts#L1656-L1736) - `installOne`, whose good end gains the probe"
  - "[code://packages/sdk/src/host.ts#L2054-L2094](../../../../packages/sdk/src/host.ts#L2054-L2094) - `probeAgent`, which `Host.probeAgain` calls"
  - "[code://packages/sdk/src/types/host.ts#L2782-L2790](../../../../packages/sdk/src/types/host.ts#L2782-L2790) - `agentTurnedOff` and `agentTurnedOn`, the shape of a host hook the channel calls by id"
---

## Objective

A login or an install that ends well has the host probe the agent it serves. The root then publishes the probe's models and account without a session.

## Files

- `UPDATE: packages/sdk/src/types/host.ts` - `Host.probeAgain(provider)`.
- `UPDATE: packages/sdk/src/host.ts` - `probeAgain` calls `probeAgent` on the served agent of that provider.
- `UPDATE: packages/sdk/src/agents/channel.ts` - the `probeAgain` option, called after a login or an install that ends well.
- `UPDATE: packages/server/src/commands/run.ts` - wires `probeAgain` to the host.
- `UPDATE: packages/sdk/test/agents-login.test.ts` - a zero exit probes the agent again, a failure does not.
- `UPDATE: packages/sdk/test/agents-missing-program.test.ts` - an install that works probes the agent again.
- `UPDATE: packages/sdk/test/host-snapshots.test.ts` - `probeAgain` publishes a probe's new models on `root/agentsChanged`.

## Steps

1. Add `probeAgain(provider: string): void` to `Host`, beside `agentTurnedOn`.
2. Implement it in `host.ts` as `probeAgent(agents.get(provider))`, doing nothing for an unknown provider.
3. Add `probeAgain?(id: string): void` to `AgentsChannelOptions`.
4. Call it in `loginOne` after `buildAndProbe` on a zero exit, and in `installOne` after a run that ends well.
5. Wire `probeAgain: (id) => { host.probeAgain(id); }` in `run.ts`.
6. Write the cases in *Validation*.

## Validation

- `packages/sdk/test/host-snapshots.test.ts`: a backend whose probe answers no model, then two, publishes the two after `probeAgain`; an unknown provider changes nothing.
- `packages/sdk/test/agents-login.test.ts`: a login that exits 0 calls `probeAgain` with the record's id once; one that fails does not.
- `packages/sdk/test/agents-missing-program.test.ts`: an install that ends well calls `probeAgain`; one that fails does not.
- `node tools/test-run.mjs packages/sdk` and `packages/server` pass.

## Resume

Done 2026-12-08. Departures and findings:

- The host case went into `host-snapshots.test.ts`, in *what a backend offers, asked again*, beside the other probe cases, rather than a new file.
- The host case also checks that a closed host probes nothing.
- The login case and the install case each fail with the call to `options.probeAgain` removed.
- For an ACP agent the probe still answers no model, so "Models 0" stays until task 02.
