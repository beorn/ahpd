---
title: Five small host fixes from beorn's fork
domain: host
status: active
priority: medium
created: 2026-12-02
revalidated: 2026-12-02
refs:
  - git://56177b1ec - the last commit that holds .project/briefs/small-host-fixes-from-beorns-fork.md
  - git://3816350c8 - beorn's fork sets `VSCODE_AGENT_ZSH_FIXUPS=1` for a zsh that a session holds
  - git://153edb33c - beorn's fork sets `types` to `["node"]` in `tsconfig.base.json`
  - git://078786736 - beorn's fork names the client that keeps a session awake
  - git://0e5a973ef - beorn's fork passes `-c diff.autoRefreshIndex=false` to every hardened `git diff`
  - git://5b52f027f - beorn's fork keeps one redaction marker on a URL cleared twice
  - "[code://packages/server/shellintegration/shellIntegration-rc.zsh#L109-L116](../../../../packages/server/shellintegration/shellIntegration-rc.zsh#L109-L116) - the zsh script reads `VSCODE_AGENT_ZSH_FIXUPS`"
  - "[code://packages/sdk/src/machines/terminals.ts#L440-L460](../../../../packages/sdk/src/machines/terminals.ts#L440-L460) - a shell's flags, set as VS Code sets them, with no zsh fixups"
  - "[code://packages/sdk/src/machines/terminals.ts#L313](../../../../packages/sdk/src/machines/terminals.ts#L313) - the terminal's claim"
  - "[code://tsconfig.base.json#L1-L19](../../../../tsconfig.base.json#L1-L19) - the shared compiler options, with no `types` key"
  - "[code://packages/sdk/src/host/sleep.ts#L208-L216](../../../../packages/sdk/src/host/sleep.ts#L208-L216) - `watched` answers yes or no"
  - "[code://packages/sdk/src/host/sleep.ts#L248](../../../../packages/sdk/src/host/sleep.ts#L248) - the refusal says \"a client watches it\""
  - "[code://packages/sdk/src/types/host.ts#L2195-L2202](../../../../packages/sdk/src/types/host.ts#L2195-L2202) - a connection's `clientId` and `socket`"
  - "[code://packages/sdk/src/repo/hardened.ts#L14-L36](../../../../packages/sdk/src/repo/hardened.ts#L14-L36) - `gitArgv`, with no `diff.autoRefreshIndex`"
  - "[code://packages/sdk/src/sessions/changes.ts#L54-L60](../../../../packages/sdk/src/sessions/changes.ts#L54-L60) - the changeset reads run with `GIT_OPTIONAL_LOCKS=0`"
  - "[code://packages/server/src/redaction.ts#L24](../../../../packages/server/src/redaction.ts#L24) - `URL_WITH_QUERY`, whose query part stops at a `<`"
  - "[code://packages/server/src/redaction.ts#L37-L40](../../../../packages/server/src/redaction.ts#L37-L40) - `redactUrlForLog` adds `?<redacted>` to what it matched"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentHostTerminalManager.ts#L339-L343 - VS Code sets `VSCODE_AGENT_ZSH_FIXUPS=1` for a session's claim on zsh
  - https://git-scm.com/docs/git-config#Documentation/git-config.txt-diffautoRefreshIndex - `diff.autoRefreshIndex`, on by default
---

## Goal

Five defects that beorn's fork fixed are fixed on ahpd's main.
An agent's zsh reads `!` and `#` as a script does, and the typecheck loads only Node's types.
A sleep refusal names its watcher, a `git diff` leaves the index alone, and a URL cleared twice has one marker.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The facts were checked at `56177b1ec`.

### Gaps

- No code sets `VSCODE_AGENT_ZSH_FIXUPS`, so an agent's zsh expands `!` and keeps `#` as text.
- `tsconfig.base.json` has no `types` key, so `tsc` loads every `@types` package above the checkout.
- A sleep refusal says "a client watches it" and names no client.
- With git 2.47.3, `GIT_OPTIONAL_LOCKS=0 git diff --numstat -z HEAD` rewrote `.git/index` after a stat-only change; `-c diff.autoRefreshIndex=false` left it alone.
- `redactSecretsInText` turns `https://h.example.com/x?<redacted>` into `https://h.example.com/x?<redacted><redacted>`.
- `tsc -p tsconfig.json --noEmit --types node` passed at `3f3f4f80a`; each package's build was not checked, because a fresh build writes `dist`.

## Answers

| What | Source | Task |
| --- | --- | --- |
| One plan with one task for each fix | Softov, 2026-12-01: "One plan, five tasks" | 01-05 |
| A terminal a session claims gets `VSCODE_AGENT_ZSH_FIXUPS=1` when its shell is zsh | Softov, 2026-12-01, in the brief | 01 |
| `tsconfig.base.json` sets `types` to `["node"]` | Softov, 2026-12-01, in the brief | 02 |
| A sleep refused for a watcher names the channel, the client id, and the socket where there is one | Softov, 2026-12-01, in the brief | 03 |
| Every `git diff` that `gitArgv` builds gets `-c diff.autoRefreshIndex=false` | Softov, 2026-12-01, in the brief | 04 |
| A path `--numstat` does not list is a stat-only change and makes no Branch Changes row nor commit prompt entry | Softov, 2026-12-02 | 04 |
| `redactSecretsInText` gives one marker on a URL, however many passes clear it | Softov, 2026-12-01, in the brief | 05 |
| zsh is told by the shell's file name, as the `PROMPT_EOL_MARK` line tells it | (defaulted: as VS Code's `isZsh`) | 01 |
| No `es2024.promise` in `lib` | (defaulted: no ahpd code uses `Promise.withResolvers`) | 02 |
| The refusal names the first watcher found, without beorn's `stop` sleep reason | (defaulted: #548 covers the case `stop` was for) | 03 |
| The pattern is beorn's: `[?#](?:<redacted>)*` before the query | (defaulted: the fork's tested fix) | 05 |

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - an-agents-zsh-gets-the-fixups](task-01-an-agents-zsh-gets-the-fixups.md) | done | - |
| [02 - the-typecheck-loads-only-node-types](task-02-the-typecheck-loads-only-node-types.md) | done | - |
| [03 - a-sleep-refusal-names-its-watcher](task-03-a-sleep-refusal-names-its-watcher.md) | done | - |
| [04 - a-git-diff-leaves-the-index-alone](task-04-a-git-diff-leaves-the-index-alone.md) | done | - |
| [05 - a-cleared-url-keeps-one-marker](task-05-a-cleared-url-keeps-one-marker.md) | done | - |

## Risks and tradeoffs

- A package that uses a global from another `@types` package would stop compiling. - Task 02 runs the full build first.
- `daemon/20261202-0142-a-plugins-failure-is-kept-without-secrets` requires this plan for task 05. - Task 05 can be built and merged first.

## Resume state

- **Done so far:** all five tasks are done.
- **Next action:** Softov's review. The reviewer ran the sdk, server and computer suites on 2026-12-02, and all pass. Task 04 was extended on his word: a path `--numstat` does not list makes no Branch Changes row nor commit prompt entry.
- **Open questions:** none.
- **Watch out for:** `git-hardened.test.ts` asserts the exact argv of a `diff`, so task 04 updates that expectation.

## Final verification checklist

- [ ] An agent's zsh runs `echo "a!b" # note` and prints `a!b`.
- [ ] `pnpm typecheck` and `pnpm build` pass with `types: ["node"]`.
- [ ] A refused sleep's log line names the channel and the client.
- [ ] A changeset read after a `touch` leaves `.git/index` as it was.
- [ ] A URL redacted twice has one marker.
- [ ] The sdk and server suites pass, and `check-windows` passes.
