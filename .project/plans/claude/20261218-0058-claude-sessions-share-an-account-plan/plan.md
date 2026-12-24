---
title: Claude sessions of one account share one plan
domain: claude
status: built
priority: medium
created: 2026-12-17
revalidated: 2026-12-17
requires:
  - plans/host/20261218-0058-a-backend-hears-a-session-is-watched/plan.md
refs:
  - git://a22a2988d - the commit of ahpd the facts were checked at
  - git://a22a2988d - the last commit that holds .project/briefs/claude-sessions-of-one-account-show-one-plan.md, which this plan covers
  - "[code://packages/agent-claude/src/session/limits.ts#L41-L58](../../../../packages/agent-claude/src/session/limits.ts#L41-L58) - `plans` is keyed by a login's connector and token; `own` keeps one plan for each session on the CLI's own sign-in"
  - "[code://packages/agent-claude/src/session/limits.ts#L264-L300](../../../../packages/agent-claude/src/session/limits.ts#L264-L300) - `refreshLimits`: the usage request through the session's CLI, at most once a minute for each plan"
  - "[code://packages/agent-claude/src/session/limits.ts#L302-L322](../../../../packages/agent-claude/src/session/limits.ts#L302-L322) - `publish`: a changed plan goes to the login's connector view only"
  - "[code://packages/agent-claude/src/session/query.ts#L1052-L1064](../../../../packages/agent-claude/src/session/query.ts#L1052-L1064) - `introduce`: a session reads the account and the usage when its CLI starts"
  - "[code://packages/agent-claude/src/session/query.ts#L1106-L1130](../../../../packages/agent-claude/src/session/query.ts#L1106-L1130) - `usageMeta` and `sayMeta`: the session's `_meta` gets the plan, and `session/metaChanged` goes out only when the text changed"
  - "[code://packages/agent-claude/src/session/query.ts#L1708](../../../../packages/agent-claude/src/session/query.ts#L1708) - after a turn ends, the session reads the usage and says its own `_meta`"
  - "[code://packages/agent-claude/src/usage.ts#L33-L77](../../../../packages/agent-claude/src/usage.ts#L33-L77) - `usageOf` and `snapshotsOf`: a one-shot `/usage` read that needs no session, used by the login view"
  - "[code://packages/agent-claude/src/adapter.ts#L140-L151](../../../../packages/agent-claude/src/adapter.ts#L140-L151) - `measure`: the login view's own read, written to the view and not to the sessions' plan"
  - "[code://packages/agent-claude/src/session/disk.ts#L72](../../../../packages/agent-claude/src/session/disk.ts#L72) - `configDirOf`: the config folder the CLI's own sign-in lives in"
  - "[code://packages/agent-claude/src/options.ts#L320-L323](../../../../packages/agent-claude/src/options.ts#L320-L323) - `watchWaitMs`, the shape of a record setting with a default"
---

## Goal

Two Claude sessions on one account show the same plan windows.
Each session keeps only its own usage.
The plan of the account is one copy, which every session of the account, the login's view and the agent's view read.
A session that a person opens shows a fresh plan.
An agent may also read the plan on a timer while a session of its account is open.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.

### Searches performed

- `rg "own\.(get|set)|plans\.(get|set)" packages/agent-claude/src/session/limits.ts` - the only two stores of a plan.
- `rg "measured|noted" packages/agent-claude/src` - the login view gets its plan from `publish` and from the adapter's own `measure`, two writers.
- `rg "idle" packages/agent-claude/src/options.ts packages/agent-claude/src/session/query.ts` - nothing stops a session's CLI on a timer, so a watched idle session may still have its CLI up.

### Runtime path

```
CLI start | turn end -> refreshLimits (session CLI, once a minute per account) -> one plan for the account -> each watched session of the account: sayMeta -> session/metaChanged
host: first watcher -> session.watched(true) -> read once (once a minute per account) -> the same path
usageReadMinutes > 0 and a watched session of the account -> timer -> read -> the same path
one plan for the account -> the login's view and the agent's view
```

### Gaps

- A plan on the CLI's own sign-in is one copy per session, so two sessions of one account disagree.
- A plan read by one session reaches no other session until that session's own next read.
- The login view's read writes to the view and not to the plan the sessions read.
- `Not found: a read of the plan when a person opens a session - searched "subscribe", "watched" in packages/agent-claude/src.`

## Answers

| What | Source | Task |
| --- | --- | --- |
| One copy of the plan for each account. A login is keyed as today; the CLI's own sign-in is keyed by its config folder, `CLAUDE_CONFIG_DIR` or `~/.claude` | The brief's change, Softov, 2026-12-17: "account be something 'global' onto the account" | 01 |
| Only watched sessions of the account send `session/metaChanged`, and only when the plan changed | Softov, 2026-12-17: "the update action can be also a thing 'only if necessary'" | 01 |
| The plan reaches every client through the session's state and `_meta`, with no protocol change | Softov, 2026-12-17: "you proposed a change onto the protocol it does not work to show info on vscode. so its not acceptable" | 01 |
| The login's view, the agent's view and the sessions show the same copy | The brief's change | 01 |
| A turn's usage `_meta` keeps the plan as it was at that turn | The brief's change | 01 |
| While a session runs, the reads stay as they are: when its CLI starts and after each turn, at most once a minute per account | Softov, 2026-12-17: "while some session is running keep as it is" | 01 |
| The first watcher of a session reads the plan of its account once, skipped when it was read less than a minute ago | Softov, 2026-12-17: "Session open (suggested)" | 02 |
| A record setting `usageReadMinutes` reads the plan every N minutes while a session of the account is watched; `0` is off and the default | Softov, 2026-12-17: "configurable onto the agent, disabled by default could the read timer in minutes, 0 disabled, 5 minutes, etc." | 02 |
| A read outside a turn asks the session's CLI when it is up, and otherwise runs the one-shot `/usage` read of `usage.ts` | `(defaulted: the CLI that is up costs no new process; the one-shot read already serves the login view)` | 02 |
| A read on the CLI's own sign-in runs the one-shot read with that config folder and no token | `(defaulted: the same account the sessions sign in to)` | 02 |
| The name `usageReadMinutes` | `(defaulted: names the unit, as the record settings do)` | 02 |
| The agent's view and an opened view do not start a read; a plugin is not told when a view is read | Softov, 2026-12-17, chose "Session open" over "Session + view open" | - |
| Claude's agent view shows the CLI's own sign-in plan when no logins are configured on the record | Softov, 2026-12-18: "claude - cli own when no login is set" | 01 |
| Skip the one-shot `/usage` read when a login has no profile scopes or the account is known planless or uses API-key or cloud env | Softov, 2026-12-18: "yes" | 02 |

## Proposed architecture

- **Data flow** - `limits.ts` keeps one `Plan` for each account key, and a set of the live sessions of each key. A read writes the plan; the adapter's `measure` writes into the same plan.
- **Event flow** - a plan whose text changed calls `sayMeta` on each watched session of its key, and notes the login's view and the agent's view.
- **State flow** - `watched(true)` adds the session to its key's watched set, reads once, and starts the key's timer when `usageReadMinutes` is above 0. `watched(false)` removes it, and stops the timer when the set is empty.
- **Layer responsibilities** - `session/limits.ts`: the plan, the sets, the timer · `session/query.ts`: `watched` and `sayMeta` · `adapter.ts`: the login view's read · `options.ts`: the setting.
- **Source-of-truth files** - [`code://packages/agent-claude/src/session/limits.ts`](../../../../packages/agent-claude/src/session/limits.ts)

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - one plan for each account](task-01-one-plan-for-each-account.md) | done | - |
| [02 - a watched session reads its plan](task-02-a-watched-session-reads-its-plan.md) | done | 01 |

## Risks and tradeoffs

- The usage request through the session's CLI is experimental in the SDK - the one-shot read is the fallback. A missing method is no answer, as today.
- A timer read starts one short CLI process each N minutes - the timer is off by default. It stops when no client watches a session of the account.
- Two daemon users may name one config folder path - each user resolves the path, so two users never share a key.

## Resume state

- **Done so far:** both tasks are done; see [implemented.md](implemented.md).
- **Next action:** none.
- **Open questions:** none.
- **Watch out for:** a session's `ctx.login` changes when a turn fails over to another login. The session moves to the other key's sets at that moment.

## Final verification checklist

- [x] Two sessions on the CLI's own sign-in show the same windows after either one reads.
- [x] A plan read by one session sends `session/metaChanged` to the other session only while it is watched.
- [x] The login's view shows the same windows as its sessions.
- [x] Opening a session reads the plan once, and not again within a minute.
- [x] With `usageReadMinutes` at 0, no read runs between turns; at 5, one read runs every 5 minutes while a session is watched.
- [x] `pnpm typecheck` and `node tools/test-run.mjs packages/agent-claude` pass.
