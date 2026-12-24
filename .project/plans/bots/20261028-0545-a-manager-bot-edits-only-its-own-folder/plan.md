---
title: A manager bot edits only its own folder
domain: bots
status: built
priority: medium
created: 2026-10-16
revalidated: 2026-12-05
requires:
  - plans/plugin/52-p3-a-message-wakes-the-bot-and-it-replies/plan.md
  - plans/host/100-p2-a-session-gets-its-owners-command-check/plan.md
  - plans/host/101-a-rule-makes-a-tool-call-ask-every-time/plan.md
  - plans/bots/20261113-0817-a-bot-talk-is-one-session-with-back-chats/plan.md
  - plans/bots/20261028-0545-a-bot-session-has-a-front-and-backs/plan.md
changes:
  - specs/bots.md
creates: []
refs:
  - git://ebcee5390 - the commit of ahpd this plan was checked at
  - "[code://packages/bot/src/chat.ts#L1422-L1436](../../../../packages/bot/src/chat.ts#L1422-L1436) - `placeSession`: the talk runs in the bot's folder, trusted; the folder limit joins it"
  - "[code://packages/sdk/src/types/agent.ts#L279-L295](../../../../packages/sdk/src/types/agent.ts#L279-L295) - `SessionPlace`, what `placeSession` answers"
  - "[code://packages/bot/src/template.ts#L6-L22](../../../../packages/bot/src/template.ts#L6-L22) - a template is a `templates` record the bot names in `template`, filled once into `AGENTS.md`"
  - "[code://packages/sdk/src/host/spawn.ts#L807-L816](../../../../packages/sdk/src/host/spawn.ts#L807-L816) - a call the host's rules deny is answered as refused with `host_policy`, and no person is asked"
  - "[code://packages/sdk/src/host/permissions.ts#L373-L390](../../../../packages/sdk/src/host/permissions.ts#L373-L390) - `isDeniedByPermissions`: the session's or the host's deny rules, by tool, command and path"
  - "[code://packages/sdk/src/types/agent.ts#L440-L449](../../../../packages/sdk/src/types/agent.ts#L440-L449) - `Start.alwaysAsks`, the hook each backend asks before its own mode, which the folder limit copies"
  - "[code://packages/agent-claude/src/session/asking.ts#L425-L440](../../../../packages/agent-claude/src/session/asking.ts#L425-L440) - Claude's hook, where `alwaysAsks` is read"
  - "[code://packages/agent-pi/src/session.ts#L578-L583](../../../../packages/agent-pi/src/session.ts#L578-L583) - pi's `decide`, where `alwaysAsks` is read"
  - "[code://packages/agent-cofold/src/turnagent.ts#L421-L428](../../../../packages/agent-cofold/src/turnagent.ts#L421-L428) - cofold's `beforeTool`, where `alwaysAsks` is read"
  - "[code://packages/sdk/src/tools/server.ts#L247-L254](../../../../packages/sdk/src/tools/server.ts#L247-L254) - `mayRun`, how the host's MCP server holds a tool for an ACP agent"
  - "[code://packages/sdk/src/types/sandbox.ts#L55-L59](../../../../packages/sdk/src/types/sandbox.ts#L55-L59) - the chat sandbox's read-write, read-only and denied paths"
  - "[code://packages/sdk/src/sandbox.ts#L39-L46](../../../../packages/sdk/src/sandbox.ts#L39-L46) - `resolveFileSystemPaths`, where a chat's sandbox paths are resolved"
  - "[code://packages/sdk/src/tools/session.ts#L663-L678](../../../../packages/sdk/src/tools/session.ts#L663-L678) - `create_session`: `currentSession` makes a chat in the same talk, `independent` a session of its own"
  - "[code://.project/plans/host/101-a-rule-makes-a-tool-call-ask-every-time/implemented.md](../../../../.project/plans/host/101-a-rule-makes-a-tool-call-ask-every-time/implemented.md) - a rule that holds in every mode needed a hook in each backend"
  - "[code://.project/plans/plugin/52-p7-a-manager-bot-edits-only-its-own-folder/plan.md](../../../../.project/plans/plugin/52-p7-a-manager-bot-edits-only-its-own-folder/plan.md) - the draft this plan replaces"
---

## Goal

Every chat of a manager bot's talk refuses an edit, a write or a command outside the bot's folder.
A manager delegates through `independent` sessions, which keep their own rules, so they can work in the project.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The refs were checked again at `ebcee5390` on 2026-12-04, and at `f737613e2` for this plan's tasks.

### What moved since 2026-10-28

- `sessionFor` is gone from `wake.ts`. The Back is a chat of the person's talk, and the talk runs in the bot's folder.
- host/100 p2 and host/101 are built. They give each session the owner's command and edit check, and `Start.alwaysAsks`, read in each backend before its own mode.
- The host refuses a call that the session's or the host's `permissions` deny rules name. The agent gets the refusal, and the turn goes on.
- A chat sandbox bounds the commands a backend runs in it to named paths.
- No manager template exists. A template is any `templates` record, and a bot names one in `template`.

### Searches performed

- `git grep -n -i "manager" -- packages/bot/src` - nothing.
- `git grep -n "alwaysAsks" -- packages/agent-claude/src packages/agent-pi/src packages/agent-cofold/src` - each backend reads the host's rule before its own mode.
- `git grep -n "readwritePaths" -- packages/sdk/src` - the sandbox resolves its paths in `sandbox.ts`.

### Runtime path

```
make from a template with folderOnly -> record folderOnly -> talk: placeSession answers the folder limit -> every chat of the talk: edit outside -> backend hook -> refused with host_policy; command -> chat sandbox, the folder its one read-write path -> the manager delegates with an independent create_session
```

### Gaps

- A chat of a talk has the same tools and rules as any chat.
- The host's refusal holds only where a backend asks. A mode that asks nothing skips it, as host/101 found.
- Nothing marks a bot as a manager, and no template says it.

## Answers

| What | Source | Task |
| --- | --- | --- |
| "Never does direct work" applies to bots made from the manager template | Softov, 2026-10-16, chose "A template choice" | 01 |
| A key in the template's frontmatter marks a manager, and a make copies it into the bot's record | Softov, 2026-12-04, chose "Template key copied at make" | 01 |
| A host rule refuses an edit or a write outside the folder, with a hook in each backend as host/101 has | Softov, 2026-12-04, chose "Host rule + hook per backend" | 02, 03, 04 |
| The chat sandbox runs a manager's commands, with the bot's folder as its one read-write path | Softov, 2026-12-04, chose "Chat sandbox, folder writable" | 05 |
| Every chat of a manager's talk is held to the bot's folder, and a manager delegates only through `independent` sessions | Softov, 2026-12-04, chose "No, the whole talk is limited" | 02, 05 |
| A refused call tells the agent why, and the turn goes on | [code://packages/sdk/src/host/spawn.ts#L807-L816](../../../../packages/sdk/src/host/spawn.ts#L807-L816) | 02 |
| The folder limit holds in every permission mode. This replaces the defaulted row "The limit holds in every permission mode" | Softov, 2026-12-05, chose "Limit stays in every mode" | 03, 04 |
| The template key and the record field are both `folderOnly`, `true` or absent | `(defaulted: one word for one thing)` | 01 |
| A read outside the folder is allowed | `(defaulted: a manager reads code to plan, as the plan's watch-out said since 2026-10-16)` | 02, 05 |
| The bot's private session is held to the folder too | `(defaulted: it is a session the plugin runs for the bot, and the whole talk is limited)` | 02 |
| On a host with no sandbox runtime a manager's talk runs: the host still holds its file edits to the folder, its commands are not sandboxed, and the talk shows a warning that says so. This replaces the defaulted row "A manager's talk on a host with no sandbox runtime is refused with a sentence" | Softov, 2026-12-05, chose "Run it, warn, edits still limited" | 05 |
| The sandbox starts on for every chat of a manager's talk, and the talk's owner may turn it off on a chat like any other setting. This replaces task 05's step that kept it on whatever a client set | Softov, 2026-12-05, chose "Yes, the owner can turn it off" | 05 |
| An edit of the record may clear `folderOnly`, as any field clears; the bot's owner writes it | `(defaulted: the spec's "An edit clears a field")` | 01 |
| Every agent's commands really run in a sandbox where only the manager's folder is writable. Claude turns its CLI's own sandbox on with the folder as its one writable path. pi sends its commands through ahpd's sandbox from its `spawnHook`. cofold sends its `shell` tool's commands through it. ACP runs the host's terminals through `Start.computers.sandboxed`, and an ACP agent's own commands get the no-sandbox warning | Softov, 2026-12-05, chose "Wire all four" | 05 |
| pi, cofold and ACP declare `sandboxEnabled`, and route every chat's commands through the sandbox while it is on, a manager's or not | `(defaulted: docs/plugins/COMPUTERS.md, *The sandbox*, says a backend whose commands start through `Start.computers.sandboxed` declares the switch and asks for each command)` | 05 |
| The host's own shell tool starts its shell inside the chat's sandbox while it is on | `(defaulted: it runs the commands of every agent, so a manager's commands would leave the sandbox through it)` | 05 |
| Without a sandbox runtime a manager's chat answers its sandbox as off, so no part of the host acts as if one held | `(defaulted: Softov's "Run it, warn, edits still limited")` | 05 |
| On every agent, a session offers the `sandboxEnabled` picker only where the agent's own config does not turn the sandbox on. A Claude preset with `sandbox: "on"` offers none, since it is already on. Elsewhere a manager's chat starts on, and the owner may turn it off. The picker of `f521a1547`, moved to the agent by claude/10 at `e0e3d8ca5`, comes back where the agent's sandbox is off | Softov, 2026-12-06: "if the Agent itself is sandbox. The session does not offer that, then.. because its already on. if off, we can offer it then on session." | 05 |
| A Claude preset with `sandbox: "default"` or none counts as not on, so its session offers the picker | `(defaulted: only "on" turns the agent's sandbox on, and "default" leaves it to the CLI's settings files)` | 05 |
| A session's picker wins over the agent's `off`, so a stored `on` turns the sandbox on | `(defaulted: a picker the session offers is the person's word, from Softov's answer of 2026-12-06)` | 05 |
| A stored `sandboxEnabled` of `true` reads as `on` and `false` as `off`, before the host checks it against the picker, on every agent, so an upgrade never runs a session less sandboxed than it was | The review of 2026-12-06: "Keep it: a stored `sandboxEnabled` of `true` must read as `on`, and `false` as `off`" | 05 |
| pi, cofold and ACP have no agent-level sandbox field, so they read as off and always offer the picker | `(defaulted: none of their schemas or presets names a sandbox, checked at `6953e2f3f`)` | 05 |
| A host tool's declared path is not limited, since no host tool writes a file there, and `create_session` must reach the project to delegate | `(defaulted: the plan's *Goal*, a manager delegates through independent sessions that work in the project)` | 03 |

## Proposed architecture

- **Data flow** - A make reads `folderOnly` from the named template's frontmatter and keeps it on the record. `placeSession` answers the folder as the talk's limit.
- **Event flow** - Each backend asks the new `Start` hook before its own mode, as it asks `alwaysAsks`. A write outside the folder is refused with `host_policy`. A command runs in the chat sandbox, which starts on and which the talk's owner may turn off. Where the host has no sandbox runtime, the talk shows a warning.
- **State flow** - The limit is kept with the session, so a restart and every chat of the talk keep it.
- **Layer responsibilities** - `packages/sdk`: the session's folder limit, the hook, the refusal and the sandbox paths. Each agent package: its hook. `packages/bot`: the template key, the record field and `placeSession`. The docs: `docs/plugins/BOTS.md`.
- **Source-of-truth files** - [`code://packages/sdk/src/types/agent.ts`](../../../../packages/sdk/src/types/agent.ts), [`code://packages/bot/src/chat.ts`](../../../../packages/bot/src/chat.ts)

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - A manager template marks the bot](task-01-a-manager-template-marks-the-bot.md) | done | - |
| [02 - The host holds a session to its folder](task-02-the-host-holds-a-session-to-a-folder.md) | done | 01 |
| [03 - Claude and ACP hold the folder in every mode](task-03-claude-and-acp-hold-the-folder.md) | done | 02 |
| [04 - pi and cofold hold the folder in every mode](task-04-pi-and-cofold-hold-the-folder.md) | done | 02 |
| [05 - A manager's commands run in the sandbox](task-05-a-managers-commands-run-sandboxed.md) | done | 02 |
| [06 - The docs name a manager bot](task-06-the-docs-name-a-manager-bot.md) | done | 03, 04, 05 |

## Risks and tradeoffs

- A manager cannot hand work to a `currentSession` chat, since the whole talk is limited - the docs say to delegate with `independent`.
- A path's real place is what is compared, so a link out of the folder is refused - the check resolves each path as `fileAccess` does.
- A backend with no hook yet has only the host's refusal - each backend gets a task, and the docs name the ones that hold.
- A manager's commands run unsandboxed where the host has no sandbox runtime, or the owner turned it off - the edit limit holds.

## Resume state

- **Done so far:** moved from plugin/52 p7 on 2026-10-28, when Softov made the `bots` domain. The draft was written 2026-10-16. host/100 p2 and host/101 are built. The refs were checked again at `ebcee5390` on 2026-12-04. Softov answered every question on 2026-12-04, and the tasks were written then.
- **Answered on 2026-12-05:** Softov replaced the three defaulted rows on a host with no sandbox, the mode and a sandbox turned off. Task 05 follows them.
- **Built on 2026-12-05:** task 01, the `folderOnly` key on a template and on the record. Task 02, the kept `writesOnlyIn`, `Start.refusesWrite` and the host's refusal. Task 03, Claude's `PreToolUse` hook and ACP's file port. Task 04, pi's `decide` and cofold's `beforeTool`.
- **Answered on 2026-12-05, later:** Softov chose to wire all four backends into a sandbox. Task 05 is rewritten for it.
- **Answered on 2026-12-06:** Softov chose how a session offers the sandbox picker on every agent.
- **Built on 2026-12-06:** task 05, a manager's commands in the sandbox on Claude, pi, cofold, ACP and the host's shell tool.
- **Built on 2026-12-06, later:** task 06, the docs, the spec and the release notes. Merged as #699. `implemented.md` was written when Softov accepted the plan as built on 2026-12-11.
- **Next action:** none; the plan is `built`.
- **Open questions:** none.
- **Watch out for:** the private session's Back may run in `auto`, as [the Back's permission mode](../20261028-0545-a-bot-session-has-a-front-and-backs/plan.md) builds. The limit must not depend on a question. A session in a machine does not read host/101's rule yet, as its `deferred.md` says; check whether the folder limit reaches one.

## Final verification checklist

- [x] A bot made from a template with `folderOnly: true` has `folderOnly` on its record.
- [x] Its Back's edit of a file outside its folder is refused in `default`, `auto` and `bypassPermissions`, on Claude, pi, cofold and an ACP agent.
- [x] Its Back's `touch ../x` fails in the sandbox, and `touch ./x` works. On pi, cofold and ACP in the real runtime; on Claude the CLI's settings are checked, and the CLI was not run.
- [x] A `currentSession` chat of its talk is held too, and an `independent` session it starts is not.
- [x] `node tools/test-run.mjs` passes for `packages/bot`, `packages/sdk` and the four agent packages, and `pnpm exec tsc -p tsconfig.json --noEmit` passes.
- [x] On a host with no sandbox runtime, a manager's talk runs with a warning, and its edits outside the folder are still refused.
- [x] The talk's owner turns the sandbox off on one chat, and that chat's commands run without it.
