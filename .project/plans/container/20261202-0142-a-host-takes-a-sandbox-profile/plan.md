---
title: A host takes a sandbox profile
domain: container
status: active
priority: medium
created: 2026-12-02
revalidated: 2026-12-02
refs:
  - git://56177b1ec - the last commit that holds .project/briefs/a-host-takes-a-sandbox-profile.md
  - "[code://packages/computer/src/sandbox.ts#L37-L40](../../../../packages/computer/src/sandbox.ts#L37-L40) - `SANDBOX_PROPERTY`, the schema of the root `sandbox` key"
  - "[code://packages/computer/src/sandbox.ts#L94-L100](../../../../packages/computer/src/sandbox.ts#L94-L100) - `sandboxConfiguration`, which declares the root `sandbox` key"
  - "[code://packages/sdk/src/types/sandbox.ts#L14](../../../../packages/sdk/src/types/sandbox.ts#L14) - `SANDBOX_ROOT_KEY`"
  - "[code://packages/sdk/src/sandbox.ts#L117-L125](../../../../packages/sdk/src/sandbox.ts#L117-L125) - `sessionSandboxConfig`: the root values, then the chat's selection, within the floor"
  - "[code://packages/sdk/src/host/sandbox.ts#L258-L263](../../../../packages/sdk/src/host/sandbox.ts#L258-L263) - a chat's sandbox reads the root `sandbox` key"
  - "[code://packages/sdk/src/host/machines.ts#L567-L572](../../../../packages/sdk/src/host/machines.ts#L567-L572) - a new session's machine reads the root `sandbox` key"
  - "[code://packages/sdk/src/host/actions.ts#L513-L516](../../../../packages/sdk/src/host/actions.ts#L513-L516) - a root change of `sandbox` applies every chat's sandbox again"
  - "[code://packages/sdk/src/host/gate.ts#L388-L398](../../../../packages/sdk/src/host/gate.ts#L388-L398) - `dispatchNeeds`: a push of any other root key needs `config:change`"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/sandboxConfigSchema.ts#L73-L78 - `ISandboxProfileAssignment {id, name, sandbox}`
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/sandboxConfigSchema.ts#L203-L238 - the `sandboxProfile` property, `getSandboxProfileAssignment` and `resolveRootSandboxConfig`
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/sandboxProfiles.ts#L15-L44 - the window reads the profile only when the root schema declares the key
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/sessionSandbox.ts#L18-L35 - `getRootSandboxConfig`, then the chat's own selection
---

## Goal

ahpd declares the root key `sandboxProfile` and lays it over the root `sandbox`.
A VS Code window then shows its sandbox profile picker for an ahpd host.
A profile the window assigns becomes the sandbox every chat on the host starts from.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The facts were checked at `56177b1ec`.

### Searches performed

- `rg "sandboxProfile" packages/*/src` - nothing.
- `rg "SANDBOX_ROOT_KEY\]" packages/sdk/src` - the two readers in the refs.

### Runtime path

```
window -> root/configChanged {sandboxProfile} (config:change) -> root config persisted
  -> [new] resolveRootSandboxConfig(sandbox, sandboxProfile) -> sessionSandboxConfig -> every chat's sandbox applied again
  -> a new session's machine reads the same merged value
```

### Gaps

- The root schema declares no `sandboxProfile`, so a window shows no picker.
- Both readers read the root `sandbox` alone.

## Answers

| What | Source | Task |
| --- | --- | --- |
| ahpd declares the root key `sandboxProfile {id, name, sandbox}` beside `sandbox` | Softov, 2026-11-30, in the brief | 01 |
| `{}` clears the profile, and the last write wins | Softov, 2026-11-30, in the brief | 01, 02 |
| A session's sandbox is the root `sandbox` with the profile's laid over it, then ahpd's per-chat rules | Softov, 2026-11-30, in the brief | 02 |
| Both readers of the root `sandbox` read the merged value | the brief's change | 02 |
| A changed profile applies to every running chat at once, as a change of root `sandbox` does | Softov, 2026-12-01: "At once, like root sandbox" | 02 |
| Writing `sandboxProfile` needs `config:change`, as every root key | Softov, 2026-12-01: "config:change" | 02 |
| The key is declared by the computer plugin, in `sandboxConfiguration`, its `sandbox` typed by `SANDBOX_PROPERTY`, with no property required | (defaulted: where the root `sandbox` key is declared) | 01 |
| A value with no `id`, no `name` or no `sandbox` means no profile | (defaulted: VS Code `getSandboxProfileAssignment`) | 02 |
| The merge is `{...sandbox, ...profile.sandbox}` | (defaulted: VS Code `resolveRootSandboxConfig`) | 02 |
| The profile persists like every root key | (defaulted: `persistRootConfig`) | 02 |
| The gate needs no change, since `dispatchNeeds` already answers `config:change` | [code://packages/sdk/src/host/gate.ts#L388-L398](../../../../packages/sdk/src/host/gate.ts#L388-L398) | 02 |

## Proposed architecture

- **Data flow** - the window pushes `sandboxProfile`; the host merges it over `sandbox` wherever it reads the root sandbox.
- **Event flow** - a push that names `sandboxProfile` calls `rootChanged`, as one naming `sandbox` does.
- **Layer responsibilities** - computer: the schema; sdk: the merge, the readers and the change.
- **Source-of-truth files** - [`code://packages/sdk/src/sandbox.ts`](../../../../packages/sdk/src/sandbox.ts).

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - The root declares a sandbox profile](task-01-the-root-declares-a-sandbox-profile.md) | done | - |
| [02 - The profile lays over the root sandbox](task-02-the-profile-lays-over-the-root-sandbox.md) | done | 01 |
| [03 - The docs name the profile](task-03-the-docs-name-the-profile.md) | done | 02 |

## Risks and tradeoffs

- One person's profile changes every chat on the host at once - only `config:change` may write it.
- A profile can carry `advanced.runtime` with `network.tlsTerminate`, which [container/20261121-2250-a-chat-sandbox-trusts-a-host-ca](../20261121-2250-a-chat-sandbox-trusts-a-host-ca/plan.md) reads - nothing changes there, as the root `sandbox` can carry it already.

## Resume state

- **Done so far:** tasks 01, 02 and 03 on 2026-12-02.
- **Next action:** none; every task is done, and the reviewer runs the suites and closes the plan.
- **Open questions:** none.
- **Watch out for:** [host/20261202-0142-the-root-config-catches-up-with-vscode](../../host/20261202-0142-the-root-config-catches-up-with-vscode/plan.md) leaves `sandboxProfile` to this plan.

## Final verification checklist

- [ ] A test: the root schema declares `sandboxProfile` while the computer plugin is loaded.
- [ ] A test: a profile overrides the keys it names and keeps the rest of the root `sandbox`; `{}` restores the root.
- [ ] A test: a push of `sandboxProfile` applies every running chat's sandbox again, and a principal without `config:change` is refused.
- [ ] A test: a new session's machine reads the merged value.
- [ ] `pnpm typecheck`, `pnpm boundary`, and the sdk and computer suites, one at a time.
