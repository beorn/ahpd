---
title: A dev container's host forwards
status: todo
depends: [task-01-the-host-serves-client-forwarding.md, task-02-the-clients-git-config-is-copied.md]
layer: "computer, docs"
refs:
  - "[code://packages/computer/src/devcontainer.ts#L1289-L1293](../../../../packages/computer/src/devcontainer.ts#L1289-L1293) - the config the nested host reads: `paths`, `sessions`, `automations`, `plugins`"
  - "[code://packages/computer/src/devcontainer.ts#L1312-L1320](../../../../packages/computer/src/devcontainer.ts#L1312-L1320) - the nested host's start, over the relay's pipes"
  - "[code://.project/plans/container/02-vscode-offers-our-dev-container/task-01-the-tunnel-route-tried-by-hand.md](../02-vscode-offers-our-dev-container/task-01-the-tunnel-route-tried-by-hand.md) - the Windows run this hand check goes with"
---

## Objective

The nested host in a relayed dev container gets the outer host's `clientForwarding` value.
A window's forwarding then reaches the agents in that container.

## Files

- `UPDATE: packages/computer/src/devcontainer.ts:1289-1293` - add `clientForwarding` from the outer root config to the nested host's config.
- `UPDATE: packages/computer/src/plugin.ts` - hand the launcher a reader of the outer root key.
- `UPDATE: packages/computer/test/devcontainer.test.ts` - the nested config carries the key when it is on and omits it when it is off.
- `UPDATE: docs/plugins/CONTAINERS.md` - what is forwarded, the key, the sandbox rule, and the risk.
- `UPDATE: docs/server/REFERENCE.md` - the `clientForwarding` root key.
- `CREATE: .project/pending/client-forwarding-checks.md` - the hand check with a 1.148 window over the Tunnel route.

## Steps

1. Read the outer `clientForwarding` when a connect or an environment connect writes the nested config.
2. Write it into that config as a root value, and leave it out while it is off.
3. Leave the outer host's own processes and every other computer without forwarding.
4. Document the key in `docs/server/REFERENCE.md`, with the token rule: while it is off, no credential reaches a machine.
5. Document in `docs/plugins/CONTAINERS.md` what a window forwards and when it forwards nothing.
6. Write the pending file as a check by hand, to run with container/02 task 01.
7. Make its first step check that the window says `vscode.clientForwarding` to the nested host.
8. Make that step say: when the window does not, stop and ask Softov.
9. Make its other steps run `git push` over HTTPS, `ssh-add -l` and a signed commit in the container.

## Validation

- `packages/computer/test/devcontainer.test.ts`: the written config holds `clientForwarding: true` only while the outer key is on.
- `pnpm --filter @ahpd/computer test`, green.
- By hand: the pending file, once container/02's route works.

## Resume

