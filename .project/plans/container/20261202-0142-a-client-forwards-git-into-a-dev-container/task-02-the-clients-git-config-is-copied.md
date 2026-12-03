---
title: The client's Git configuration is copied
status: done
depends: [task-01-the-host-serves-client-forwarding.md]
layer: "sdk"
refs:
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/clientGitConfig.ts - what is read from the client, where it is written, and which helpers are dropped
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentHostClientForwarding.ts#L436-L449 - a sandboxed session gets only the identity
  - "[code://packages/computer/src/machinegit.ts#L155-L162](../../../../packages/computer/src/machinegit.ts#L155-L162) - the identity a machine gets from the host today"
---

## Objective

The host writes the identity of a client that offers its Git configuration in its home.
It copies the whole global configuration where the home has none, as VS Code does.

## Files

- `UPDATE: packages/sdk/src/host/forwarding.ts` - ask `vscode/forwarding/gitConfig` and `vscode/forwarding/gpgKeys` when a client registers, and apply the answer.
- `CREATE: packages/sdk/src/host/clientgitconfig.ts` - a port of VS Code's `clientGitConfig.ts`: the target files, the copy marker, and the dropped helpers.
- `CREATE: packages/sdk/test/clientgitconfig.test.ts` - the copy, the identity, the sandbox rule and the dropped helpers.

## Steps

1. Read VS Code's `clientGitConfig.ts` at `9f04a0193e28` and port it into `clientgitconfig.ts`.
2. Write the client's `user.name` and `user.email` where the home's configuration has no identity.
3. Copy the whole global configuration, with the files it names, only where the home has none of its own.
4. Mark a copied file so a later client replaces it and a person's own file is never replaced.
5. Remove each copied `credential.*.helper` that the container cannot run, as VS Code does.
6. Import the GPG public keys and the owner trust that `vscode/forwarding/gpgKeys` answers.
7. Write only the identity while any session on the host has its sandbox on.
8. Write only the identity when the sandbox turns on while the client answers.

## Validation

- Test in `packages/sdk/test/clientgitconfig.test.ts` that an empty home gets the copy and a full home keeps its own.
- Test in the same file that a sandboxed host gets only the identity.
- Test in the same file that the copy drops a helper missing from the `PATH` and keeps one on it.
- `pnpm --filter @ahpd/sdk test`, green.

## Resume

Done 2026-12-02. `packages/sdk/src/host/clientgitconfig.ts` ports VS Code's copy, its marker, the identity and the dropped helpers. `forwarding.ts` asks `vscode/forwarding/gitConfig` and `vscode/forwarding/gpgKeys` when a client registers. The five cases in `packages/sdk/test/clientgitconfig.test.ts` pass, with a real Git in a home folder of the case's own. Typecheck and boundary pass.

