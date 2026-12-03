---
title: A client forwards its Git setup and agents into a dev container
domain: container
status: active
priority: medium
created: 2026-12-02
revalidated: 2026-12-02
refs:
  - git://56177b1ec - the last commit that holds .project/briefs/a-client-forwards-git-and-agents-into-computers-when-turned-on.md
  - "[code://packages/sdk/src/host/shellauth.ts#L17-L30](../../../../packages/sdk/src/host/shellauth.ts#L17-L30) - the sibling: a host socket and a helper behind a root setting, the shape this copies"
  - "[code://packages/sdk/src/vscoderootconfig.ts#L284-L289](../../../../packages/sdk/src/vscoderootconfig.ts#L284-L289) - `shellAuthentication`, the root key the new key sits beside"
  - "[code://packages/sdk/src/host/spawn.ts#L1190-L1196](../../../../packages/sdk/src/host/spawn.ts#L1190-L1196) - an agent process gets the helper variables only on this host"
  - "[code://packages/sdk/src/host/shells.ts#L262-L268](../../../../packages/sdk/src/host/shells.ts#L262-L268) - a shell gets them the same way"
  - "[code://packages/sdk/src/host/handshake.ts#L575-L600](../../../../packages/sdk/src/host/handshake.ts#L575-L600) - the `vscode.*` capabilities in the `initialize` `_meta`"
  - "[code://packages/server/src/wire.ts#L88-L130](../../../../packages/server/src/wire.ts#L88-L130) - the traffic capture's replacer"
  - "[code://packages/computer/src/devcontainer.ts#L1289-L1320](../../../../packages/computer/src/devcontainer.ts#L1289-L1320) - the nested host's config file and its `ahpd --stdio` start over the relay's pipes"
  - "[code://packages/computer/src/machinegit.ts#L155-L162](../../../../packages/computer/src/machinegit.ts#L155-L162) - a machine gets only the host's `user.name` and `user.email` today"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/clientForwardingProtocol.ts#L18-L77 - the `vscode/forwarding/*` methods and their shapes
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/meta/vscode/agentHostClientForwardingMeta.ts#L7-L17 - `vscode.clientForwarding` in `initialize` `_meta`, both ways
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentHostClientForwarding.ts#L308-L449 - the sandbox rule, the newest client, the credential helper, the SSH socket and its fallback
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/clientGitConfig.ts - how the client's Git configuration is copied, and which helpers are dropped
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/ahpJsonlLogger.ts#L463-L475 - what the traffic log redacts
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/sessions/contrib/providers/remoteAgentHost/electron-browser/devContainerAgentHostConnector.contribution.ts#L887-L892 - a window offers forwarding only on a Dev Container connection
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/workbench/contrib/sessions/providers/remoteAgentHost/browser/devContainerSource.ts#L28-L33 - only SSH, Tunnel and WSL entries are a Dev Container source
---

## Goal

A VS Code window opens a dev container through ahpd's relay.
It then forwards its Git configuration, its Git credentials and its SSH and GPG agents into that container.
An agent there can then `git push` and sign a commit as the person.
One root setting turns it on, and it is off by default.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The facts were checked at `56177b1ec`.

### Searches performed

- `rg "clientForwarding|vscode/forwarding" packages/*/src` - nothing.
- `rg "SSH_AUTH_SOCK|credential\.helper" packages/computer/src` - no socket is carried into a machine.
- VS Code `git grep clientForwarding` at `9f04a0193e28` - only the Dev Container connector and an editor window attached to a container offer it.

### Runtime path

```
window -> vscode/devContainers/connect on ahpd -> relay -> nested ahpd --stdio in the container
window initialize _meta vscode.clientForwarding -> nested host answers the same key (root key on)
nested host -> vscode/forwarding/describe, gitConfig -> client
agent in the container -> SSH_AUTH_SOCK / git credential helper -> nested host socket -> vscode/forwarding/open, data, gitCredential -> client
```

### Gaps

- No `vscode/forwarding/*` method is served, and no capability is said.
- The nested host's config carries no setting for it.
- The capture redacts no forwarding field.

## Answers

| What | Source | Task |
| --- | --- | --- |
| ahpd serves `vscode.clientForwarding` and asks the client through `vscode/forwarding/*` | Softov, 2026-11-30, in the brief | 01, 02 |
| Only the nested host of a relayed dev container serves it; the outer host and other computers get nothing | Softov, 2026-12-01: "Dev container's nested host" | 01, 04 |
| One root key, for root only, copied into the nested host's config | Softov, 2026-12-01: "Root only" | 01, 04 |
| The key reaches the nested host as the start flag `--client-forwarding`, held by the root config store and not written to the file | Softov, 2026-12-02: "Start flag" | 04 |
| The key is off by default | Softov, 2026-11-30, in the brief | 01 |
| Forwarding wins while the key is on; the rule of the brief "A machine never holds the git token" holds while it is off | Softov, 2026-12-01: "Forwarding wins while on" | 01, 04 |
| The client's whole global Git configuration is copied where the container has none, as VS Code does | Softov, 2026-12-01: "As VS Code" | 02 |
| Nothing is forwarded while any session on the host is sandboxed; a sandboxed session gets only the identity | Softov, 2026-11-30, in the brief | 01, 02 |
| Only the clients of the session's owner serve forwarding | Softov, 2026-12-01, in the brief | 01 |
| The capture redacts forwarded credentials, Git configuration and agent data | Softov, 2026-11-30, in the brief | 03 |
| The method names, shapes and capability key are VS Code's | (defaulted: `clientForwardingProtocol.ts` L18-L77) | 01 |
| The root key is `clientForwarding`, a boolean beside `shellAuthentication` | (defaulted: the sibling's shape; VS Code's host starts with `--client-forwarding`) | 01 |
| A plugin reads only whether `clientForwarding` is on, through a narrow reader on its context | Softov, 2026-12-02: "Narrow reader" | 04 |
| The variables reach the processes the host starts, agents and shells, through the seam shell authentication uses | [code://packages/sdk/src/host/spawn.ts#L1196](../../../../packages/sdk/src/host/spawn.ts#L1196) | 01 |
| A command the outer host runs by `docker exec` gets none | [code://packages/sdk/src/host/shells.ts#L268](../../../../packages/sdk/src/host/shells.ts#L268) | 01 |
| The sockets live in an owner-only folder under `/tmp`, removed when the key goes off | (defaulted: shell authentication and VS Code `_getFolder`) | 01 |
| With no client offering an SSH agent, the host's own agent serves, else an empty agent | (defaulted: VS Code `_forwardSshAgent`) | 01 |
| A credential that arrives after a session turned the sandbox on is dropped | (defaulted: VS Code `_answerGitCredential`) | 01 |
| A relayed nested host has one client, the relay's principal, so the owner rule holds there by construction | (defaulted: one nested host per relay connection, [code://packages/computer/src/devcontainer.ts#L1321](../../../../packages/computer/src/devcontainer.ts#L1321)) | 01 |
| Forwarded data takes the relay's path, which the session's frames already take | (defaulted: no new network path for a remote Docker) | 04 |
| The capture redacts `vscode/forwarding/data`, the `input` of `gitCredential`, and the `gitCredential` and `gitGlobalConfig` results | (defaulted: VS Code `ahpJsonlLogger.ts` L463-L475) | 03 |

## Proposed architecture

- **Data flow** - the window offers forwarding in `initialize`, and the nested host asks for its description and Git configuration. Each socket a process in the container dials becomes a forwarded connection.
- **State flow** - the sockets, the helper and the forwarded connections live in the host's memory and an owner-only folder; nothing is persisted.
- **Layer responsibilities** - sdk: the capability, the methods, the sockets, the helper and the environment; computer: the nested host's config; server: the capture.
- **Source-of-truth files** - `packages/sdk/src/host/forwarding.ts`, created here.

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - The host serves client forwarding](task-01-the-host-serves-client-forwarding.md) | done | - |
| [02 - The client's Git configuration is copied](task-02-the-clients-git-config-is-copied.md) | done | 01 |
| [03 - The capture redacts forwarding](task-03-the-capture-redacts-forwarding.md) | done | 01 |
| [04 - A dev container's host forwards](task-04-a-dev-container-host-forwards.md) | done | 01, 02 |

## Risks and tradeoffs

- While the key is on, any process in the container can use a forwarded password or agent - the key is off by default.
- A copied configuration can name a hook or a shell helper that runs in the container - it is the person's own, in their own container.
- The hand check needs the Tunnel or SSH route of [container/02](../02-vscode-offers-our-dev-container/plan.md) - the pending file runs with that plan's task 01.

## Resume state

- **Done so far:** 01, the host serves client forwarding. That is the root key, the sockets, the helper, the client registry, the sandbox and owner rules, and the tests. 02, the client's Git configuration is copied. That is the identity, the copy marker, the dropped helpers and the GPG keys. 03, the capture redacts forwarding. That is the data, the credential input and the two results. 04, a dev container's host forwards. That is the narrow reader, the `--client-forwarding` start flag with the store's held key, the docs and the hand check.
- **Next action:** the hand check in [.project/pending/client-forwarding-checks.md](../../../pending/client-forwarding-checks.md) with container/02 task 01.
- **Open questions:** none.
- **Watch out for:** the key reaches the nested host only as the `--client-forwarding` start flag, because a host's root config comes only from its `root-config.json` store and client pushes. The hand check must show that the nested host applies it. [host/20261202-0142-credentials-stay-out-of-logs](../../host/20261202-0142-credentials-stay-out-of-logs/plan.md) edits the same replacer in `wire.ts`. [host/20261202-0142-a-spawned-agent-gets-an-allowlisted-env](../../host/20261202-0142-a-spawned-agent-gets-an-allowlisted-env/plan.md) filters the daemon's environment. The variables this plan adds are the host's own, and go on after that filter.

## Final verification checklist

- [ ] A test: a client that says `vscode.clientForwarding` is answered with it only while the root key is on.
- [ ] A test: a process the host starts gets `SSH_AUTH_SOCK` and the credential helper, and a sandboxed session makes both answer nothing.
- [ ] A test: the capture of a forwarding exchange holds no credential, configuration or agent data.
- [ ] A test: the nested host's start line carries `--client-forwarding` while the outer root key is on.
- [ ] The hand check in `.project/pending/` passes with a 1.148 window.
- [ ] `pnpm typecheck`, `pnpm boundary`, and the sdk, server and computer suites, one at a time.
