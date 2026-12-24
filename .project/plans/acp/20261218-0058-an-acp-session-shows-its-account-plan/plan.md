---
title: An ACP session shows its account plan
domain: acp
status: built
priority: medium
created: 2026-12-17
revalidated: 2026-12-17
requires:
  - plans/host/20261218-0058-a-backend-hears-a-session-is-watched/plan.md
refs:
  - git://a22a2988d - the commit of ahpd the facts were checked at
  - git://a22a2988d - the last commit that holds .project/briefs/an-acp-session-shows-its-account-plan.md, which this plan covers
  - "[code://packages/agent-acp/src/mapping.ts#L597-L608](../../../../packages/agent-acp/src/mapping.ts#L597-L608) - `usage_update` gives only `ahpd.context` and `ahpd.cost` to the turn's usage"
  - "[code://packages/agent-acp/src/session.ts#L278](../../../../packages/agent-acp/src/session.ts#L278) - `sessionState` puts no plan and no account in `_meta`"
  - "[code://packages/agent-acp/src/adapter.ts#L105-L116](../../../../packages/agent-acp/src/adapter.ts#L105-L116) - `measure`: a login's usage command runs once"
  - "[code://packages/agent-acp/src/adapter.ts#L165-L180](../../../../packages/agent-acp/src/adapter.ts#L165-L180) - `measure` runs when the daemon opens the login and when its check runs, and at no other time"
  - "[code://packages/agent-acp/src/logins.ts#L482-L520](../../../../packages/agent-acp/src/logins.ts#L482-L520) - `noted` and `measured` keep a login's plan for its view"
  - "[code://packages/agent-acp/src/facts.ts#L41-L100](../../../../packages/agent-acp/src/facts.ts#L41-L100) - `keep`, `noteUsage` and `readUsage`: a program's facts, told to listeners only when a fact changed"
  - "[code://packages/agent-acp/src/agent.ts#L236-L242](../../../../packages/agent-acp/src/agent.ts#L236-L242) - the agent's probe reads the row's usage command once, for the agent's view"
  - "[code://packages/agent-acp/src/presets.ts#L410](../../../../packages/agent-acp/src/presets.ts#L410) - the Antigravity row reads its usage with `agy usage --json`"
  - "[code://packages/agent-acp/src/plugin.ts#L110](../../../../packages/agent-acp/src/plugin.ts#L110) - a record setting of the `acp` engine, the shape `usageReadMinutes` follows"
  - "[code://packages/agent-claude/src/session/query.ts#L1106-L1130](../../../../packages/agent-claude/src/session/query.ts#L1106-L1130) - the Claude agent's `usageMeta` and `sayMeta`, the keys and the shape to follow"
---

## Goal

An ACP session whose row reads usage, such as Antigravity, shows the plan windows and the account in its Usage view.
A Claude session shows them today.
The plan is one copy for each account, and the login's view and the agent's view show the same copy.
It updates while a person has a session open.
ACP sessions also fill the other usage keys that their agents report, where research finds them.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.

### Searches performed

- `rg "usage" packages/agent-acp/src/presets.ts` - only the Antigravity row names a usage command.
- `rg "measure|noteUsage|readAndKeepUsage" packages/agent-acp/src` - the plan is read when the daemon opens a login, when its check runs, and in the agent's probe; no session reads it.
- `rg "quotaSnapshots|ahpd.account" packages/agent-acp/src` - no session or turn carries either key.

### Runtime path

```
row usage command -> one plan for the account -> each watched session of the account: session/metaChanged with quotaSnapshots and ahpd.account
host: first watcher -> session.watched(true) -> read once (once a minute per account) -> the same path
turn end -> read (once a minute per account) -> the same path
usageReadMinutes > 0 and a watched session of the account -> timer -> read -> the same path
one plan for the account -> the login's view and the agent's view
```

### Gaps

- A session's state and its turns carry no plan and no account.
- A login's view is read once when the daemon opens it, so its windows stop moving.
- `Not found: what ACP agents other than Antigravity report beyond usage_update - not checked for any agent.`

## Answers

| What | Source | Task |
| --- | --- | --- |
| One copy of the plan for each account: a login by its connector and fingerprint, the program's own sign-in by its program | The brief's change | 01 |
| A session's state `_meta` gets `quotaSnapshots` and `ahpd.account`, the Claude agent's keys; each turn's usage `_meta` gets the plan as it was at that turn | The brief's change | 01 |
| Only watched sessions of the account send `session/metaChanged`, and only when the plan changed | Softov, 2026-12-17: "the update action can be also a thing 'only if necessary'" | 01 |
| The login's view, the agent's view and the sessions show the same copy | The brief's change | 01 |
| A program that names no usage command shows no plan | The brief's change | 01 |
| The plan is read when a turn ends, at most once a minute for each account | Softov, 2026-12-17: "while some session is running keep as it is", read with the Claude plan's turn-end read | 02 |
| The first watcher of a session reads the plan of its account once, skipped when it was read less than a minute ago | Softov, 2026-12-17: "Session open (suggested)" | 02 |
| A record setting `usageReadMinutes` reads the plan every N minutes while a session of the account is watched; `0` is off and the default | Softov, 2026-12-17: "configurable onto the agent, disabled by default could the read timer in minutes, 0 disabled, 5 minutes, etc." | 02 |
| Research which other usage keys the ACP agents report, and fill the ones they offer | Softov, 2026-12-17: "Also research more keys" | 03 |
| The name `usageReadMinutes`, the same as the Claude agent's | `(defaulted: one word for one thing across the backends)` | 02 |
| Attach `quotaSnapshots` to `turn.usage._meta` only when the turn reports usage, matching Claude | Softov, 2026-12-18: "yes" | 01 |
| Fill session `ahpd.context` with `free`, `ahpd.model`, `turn.usage.model` from `_meta.quota.model_usage` or active model, and `ahpd.connectors` from the login | Softov, 2026-12-18: "Fill all three" | 03 |
| Defer Codex, Goose and omp vendor extensions to follow-up plans in `deferred.md` | Softov, 2026-12-18: "Defer Codex/Goose/omp vendor extensions to follow-up plans" | 03 |
| Skip discovered facts with no direct Claude usage key | Softov, 2026-12-18: "Skip facts with no Claude key" | 03 |

## Proposed architecture

- **Data flow** - the plan of each account lives in one store in `facts.ts`, keyed by the login or the program. The adapter's `measure`, the agent's probe and the session reads all write it.
- **Event flow** - a changed plan tells its listeners, as `keep` does today; each watched session of the key sends `session/metaChanged`, and the views redraw.
- **State flow** - `watched(true)` adds the session to its key's watched set, reads once, and starts the key's timer when `usageReadMinutes` is above 0. `watched(false)` removes it, and stops the timer when the set is empty.
- **Layer responsibilities** - `facts.ts`: the plan, the sets, the timer · `session.ts`, `session/turn.ts`: `watched` and `_meta` · `adapter.ts`, `logins.ts`: the login's view · `plugin.ts`: the setting.
- **Source-of-truth files** - [`code://packages/agent-acp/src/facts.ts`](../../../../packages/agent-acp/src/facts.ts)

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - a session reads its account plan](task-01-a-session-reads-its-account-plan.md) | done | - |
| [02 - a watched session reads its plan](task-02-a-watched-session-reads-its-plan.md) | done | 01 |
| [03 - more usage keys from ACP agents](task-03-more-usage-keys-from-acp-agents.md) | done | 01 |

## Risks and tradeoffs

- `agy usage --json` takes up to 30 s, and nobody has checked its rate limits - a read runs at most once a minute for each account. The timer is off by default.
- Research may find no keys beyond `usage_update` for some agents - task 03 then records what each agent reports, and fills nothing for it.

## Resume state

- **Done so far:** All tasks (`01`, `02`, `03`) are done; see [implemented.md](implemented.md) and [deferred.md](deferred.md).
- **Next action:** None; plan is built.
- **Open questions:** none.
- **Watch out for:** `readAndKeepUsage` runs in the probe with the row's own env. A session on a login reads with the login's env.

## Final verification checklist

- [x] An Antigravity session's state carries `quotaSnapshots` and `ahpd.account`, and ahpw's Usage view shows the windows.
- [x] A read by one session reaches the other watched sessions of the account, the login's view and the agent's view.
- [x] Opening a session reads the plan once, and not again within a minute.
- [x] With `usageReadMinutes` at 0, no read runs between turns.
- [x] The research note lists what each ACP agent reports, and the keys it found are filled.
- [x] `pnpm typecheck` and `node tools/test-run.mjs packages/agent-acp` pass.
