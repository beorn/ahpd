---
title: A client forwards its Git setup and agents into a dev container - implemented
date: 2026-12-03
refs:
  - git://a1e986549d49f49ebc0cc0f3ccc357a18f9dfb31
  - "[code://packages/sdk/src/host/forwarding.ts](../../../../packages/sdk/src/host/forwarding.ts)"
  - "[code://packages/sdk/src/host/clientgitconfig.ts](../../../../packages/sdk/src/host/clientgitconfig.ts)"
  - "[code://packages/computer/src/devcontainer.ts](../../../../packages/computer/src/devcontainer.ts)"
---

A VS Code window that opens a dev container through ahpd's relay can now forward its Git setup into it.
That is its Git configuration, Git credentials and SSH and GPG agents.
An agent there can `git push` and sign a commit as the person.
One root setting, `clientForwarding`, turns it on, and it is off by default.

## What was built

- [`code://packages/sdk/src/host/forwarding.ts`](../../../../packages/sdk/src/host/forwarding.ts) - the `vscode.clientForwarding` capability, the `vscode/forwarding/*` methods, the sockets, the credential helper and the client registry.
- [`code://packages/sdk/src/host/clientgitconfig.ts`](../../../../packages/sdk/src/host/clientgitconfig.ts) - copies the client's Git configuration, drops helpers, and copies GPG keys.
- [`code://packages/sdk/src/vscoderootconfig.ts`](../../../../packages/sdk/src/vscoderootconfig.ts) - the `clientForwarding` root key.
- [`code://packages/server/src/wire.ts`](../../../../packages/server/src/wire.ts) - the capture redacts forwarding data, credential input and the two results.
- [`code://packages/computer/src/devcontainer.ts`](../../../../packages/computer/src/devcontainer.ts) - the nested host starts with `--client-forwarding`.
- [`code://packages/server/src/rootconfigstore.ts`](../../../../packages/server/src/rootconfigstore.ts) - holds the key on in memory for that run.
- `PluginContext.clientForwarding()` - a narrow reader the computer plugin uses.

## Verified

- New tests: `host-forwarding.test.ts`, `clientgitconfig.test.ts`, `wire-writer.test.ts`, `rootconfigstore.test.ts` and `devcontainer.test.ts`.
- The sdk, server and computer suites pass, except `computer-git-fetch`'s known leftover case.
- The hand check with a 1.148 window is open, in [`.project/pending/client-forwarding-checks.md`](../../../pending/client-forwarding-checks.md).

## Departures from the plan

- The key reaches the nested host as the start flag `--client-forwarding`, not as a config file key.
- A host's root config comes only from its `root-config.json` and client pushes.
- Review fix: a start with the flag keeps a `clientForwarding` value the file already held.
- Review fix: the shell tests' partial host context gets a `forwarding` stub.

## Left for later

- The hand check with a 1.148 window waits for Softov.
