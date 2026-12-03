---
title: The root config catches up with VS Code
domain: host
status: active
priority: medium
created: 2026-12-02
revalidated: 2026-12-02
refs:
  - git://56177b1ec - the last commit that holds .project/briefs/the-root-config-catches-up-with-vscode.md
  - git://56177b1ec - the last commit that holds .project/briefs/the-small-vscode-fixes-after-0-16.md, whose `multipleChatProviders` section this plan builds
  - "[decisions/root-config-declares-what-vscode-pushes-and-keeps-every-key.md](../../../decisions/root-config-declares-what-vscode-pushes-and-keeps-every-key.md) - every key a VS Code client pushes is declared"
  - "[code://packages/sdk/src/vscoderootconfig.ts#L63](../../../../packages/sdk/src/vscoderootconfig.ts#L63) - `vscodeRootProperties`"
  - "[code://packages/sdk/src/vscoderootconfig.ts#L112](../../../../packages/sdk/src/vscoderootconfig.ts#L112) - `sessionSyncEnabled`, dropped by VS Code"
  - "[code://packages/sdk/src/vscoderootconfig.ts#L392](../../../../packages/sdk/src/vscoderootconfig.ts#L392) - `sessionCatalogEnabled`, dropped by VS Code"
  - "[code://packages/sdk/src/vscoderootconfig.ts#L433-L453](../../../../packages/sdk/src/vscoderootconfig.ts#L433-L453) - the three `*MultiRootEnabled` keys, dropped by VS Code"
  - "[code://packages/sdk/src/vscoderootconfig.ts#L355-L361](../../../../packages/sdk/src/vscoderootconfig.ts#L355-L361) - `mcpSkillsServerApprovals`, a host-written key ahpd declares, the pattern for `mcpSamplingAllowedServers`"
  - "[code://packages/sdk/src/vscoderootconfig.ts#L583-L599](../../../../packages/sdk/src/vscoderootconfig.ts#L583-L599) - `multipleChatProviders.enabled`, on unless a client pushed `false`"
  - "[code://packages/sdk/src/host/spawn.ts#L630-L635](../../../../packages/sdk/src/host/spawn.ts#L630-L635) - `terminalAutoApproveRules` read per person, then the root, then `terminalAutoApproveDefaults`"
  - "[code://packages/sdk/src/access/personrules.ts#L15](../../../../packages/sdk/src/access/personrules.ts#L15) - `APPROVAL_KEYS`, `terminalAutoApproveRules` among them"
  - "[code://packages/sdk/src/access/permissionrules.ts#L92](../../../../packages/sdk/src/access/permissionrules.ts#L92) - `Shell(...)` rules in `permissions`, already read"
  - "[code://packages/sdk/src/host/gate.ts#L390-L402](../../../../packages/sdk/src/host/gate.ts#L390-L402) - `dispatchNeeds`: a root push of other keys needs `config:change`"
  - "[code://packages/sdk/src/host/handshake.ts#L495](../../../../packages/sdk/src/host/handshake.ts#L495) - `initialize` says `multipleChatProviders` from the root config alone"
  - "[code://docs/server/USERS.md#L116](../../../../docs/server/USERS.md#L116) - says VS Code pushes `terminalAutoApproveRules`, which no window since 1.148 does"
  - "[code://UPSTREAM.md#L85-L92](../../../../UPSTREAM.md#L85-L92) - Pass 8, *Root config*"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/agentHostSchema.ts#L902-L1268 - `platformRootSchema`
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/agentHostConfigurationSync.ts#L112-L135 - a key's sync scope: `All`, `Local` or `Ambient`
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/workbench/contrib/chat/browser/agentSessions/agentHost/agentHostRootConfigForwarder.ts - the forwarder, local agent host only
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/protocolServerHandler.ts#L1086-L1100 - `_mayClientEnableMultipleChatProviders`
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/protocolServerHandler.ts#L1161-L1164 - the gate turned on before `initialize` answers
---

## Goal

ahpd's root config declares again the keys a VS Code window pushes to it, and stops declaring the ones VS Code dropped.
A window that asks for chats on several agents in `initialize` gets them without a reconnect.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The facts were checked at `56177b1ec`, against VS Code at `9f04a0193e28`.

### Searches performed

- `rg -n "agentHost: \{" src/vs` in VS Code - each mirrored setting and its scope.
  - Pushed to a remote host: `computerUseEnabled`, `githubArtifactMarkReadyIgnoredChecks`, `gitCoalesceReads`, `modelRouter.enabled`, `modelRouter.decisionModel`, `prewarmSessions`.
  - Pushed to the local host only: `missionControlUseLocalCredentials`, `ahpJsonlLoggingEnabled`, `byokModelsEnabled`, `utilitySmallModel`, `byokUtilityModelDefault`.
  - Forwarded to the local host only: `terminalIgnoreDefaultAutoApproveRules`, `defaultUrlAllowRules`, and terminal rules as `Shell(...)` rules in `permissions`.
- No pusher found for `http.proxySupport`, `http.systemCertificates` and `http.systemCertificatesNode`; task 01 checks it first.
- `rg -n "terminalAutoApproveRules" src/vs` at VS Code `661626d0e72f` (1.148) - no window pushes the key to any host.

### Runtime path

```
window -> root/configChanged -> rootConfig (every key kept) -> ROOT_CONFIG_SCHEMA declares what a client draws
window -> initialize { _meta['vscode.multipleChatProviders'] } -> gate on -> answer with multipleChatProviders
```

### Gaps

- None of the new keys is declared.
- Five keys VS Code dropped are still declared.
- `initialize` reads no `vscode.multipleChatProviders`.

## Answers

| What | Source | Task |
| --- | --- | --- |
| Declare only the keys a window pushes to a remote host, with VS Code's properties | Softov, 2026-12-01: "Only keys sent to ahpd" | 01 |
| Declare `mcpSamplingAllowedServers` as VS Code declares it | Softov, 2026-12-01: "declare mcpSamplingAllowedServers as VS Code" | 01 |
| Keep declaring and reading `terminalAutoApproveRules` | Softov, 2026-12-01: "Keep declaring and reading" | 02 |
| `terminalAutoApproveDefaults` stays the one switch for the default terminal rules; a pushed `terminalIgnoreDefaultAutoApproveRules` is kept with no effect | Softov, 2026-12-01: "Daemon setting only" | - |
| Stop declaring `sessionSyncEnabled`, `sessionCatalogEnabled` and the three `*MultiRootEnabled` keys; a pushed value is still kept | Softov, in the brief, 2026-12-01 | 02 |
| The title keys stay as they are | Softov, 2026-11-10, in the brief | - |
| A window's `initialize` flag turns `multipleChatProviders.enabled` on before the answer, where the connection may change the root config | Softov, 2026-12-01: "Yes, as VS Code" | 03 |
| The flag needs the grant a push of the key needs: `config:change` on a host with users, nothing without users | (defaulted: as VS Code's `_mayClientEnableMultipleChatProviders`) | 03 |
| This plan builds the flag, and the small-fixes plan leaves it out | Softov, 2026-12-01: "Two plans, flag moved" | 03 |
| A proxy key is declared only if task 01 finds a window that pushes it to a remote host | (defaulted: the rule of "Only keys sent to ahpd") | 01 |

## Proposed architecture

- **Data flow** - declarations only, in `vscoderootconfig.ts`, and one check in `handshake.ts` before the answer is built.
- **Layer responsibilities** - sdk: the schema, the handshake and the docs.
- **Source-of-truth files** - [`code://packages/sdk/src/vscoderootconfig.ts`](../../../../packages/sdk/src/vscoderootconfig.ts), [`code://packages/sdk/src/host/handshake.ts`](../../../../packages/sdk/src/host/handshake.ts).

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - the-added-keys-are-declared](task-01-the-added-keys-are-declared.md) | done | - |
| [02 - the-dropped-keys-are-not-declared](task-02-the-dropped-keys-are-not-declared.md) | done | - |
| [03 - initialize-turns-on-chat-providers](task-03-initialize-turns-on-chat-providers.md) | done | - |

## Risks and tradeoffs

- ahpd keeps one key VS Code no longer declares, `terminalAutoApproveRules`, because host/100, ahpw's form and per-person rules read it.
- `handshake.ts` `initialize` `_meta` is also changed by `host/20261202-0142-a-scheduled-chat-runs-into-its-chat`, `container/20261202-0142-a-client-forwards-git-into-a-dev-container` and `beorn/main`. Rebase before task 03.

## Resume state

- **Done so far:** planned 2026-12-02 from the brief. Task 01 answered the proxy check. The three `http.*` settings are `Ambient`, so no window pushes them to a Remote agent host and they are not declared. Task 01 is done: the six remote keys and `mcpSamplingAllowedServers` are declared at `9f04a0193e28`. Task 02 is done: the five dropped keys are no longer declared, and `terminalAutoApproveRules` stays declared with its reason. Task 03 is done: `initialize` reads `_meta['vscode.multipleChatProviders']` and turns the key on where the connection may push it.
- **Next action:** none. Every task is done and the final checklist passes; the reviewer commits and closes the plan.
- **Open questions:** none for Softov.
- **Watch out for:** "pushed" means pushed to a remote host. A key VS Code mirrors only into its local host never reaches ahpd.

## Final verification checklist

- [x] The root schema has the six remote keys and `mcpSamplingAllowedServers`, with VS Code's properties.
- [x] The five dropped keys are gone from the schema, and a push of one is kept and read back.
- [x] A window that flags `vscode.multipleChatProviders` on a host where the gate is off gets `multipleChatProviders` in its `initialize` answer.
