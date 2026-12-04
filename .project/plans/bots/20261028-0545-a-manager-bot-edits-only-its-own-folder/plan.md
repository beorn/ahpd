---
title: A manager bot edits only its own folder
domain: bots
status: draft
priority: medium
created: 2026-10-16
revalidated: 2026-12-04
requires:
  - plans/plugin/52-p3-a-message-wakes-the-bot-and-it-replies/plan.md
  - plans/host/100-p2-a-session-gets-its-owners-command-check/plan.md
  - plans/host/101-a-rule-makes-a-tool-call-ask-every-time/plan.md
  - plans/bots/20261113-0817-a-bot-talk-is-one-session-with-back-chats/plan.md
changes:
  - specs/bots.md
creates: []
refs:
  - git://ebcee5390 - the commit of ahpd this plan was checked at
  - "[code://packages/bot/src/wake.ts#L488-L532](../../../../packages/bot/src/wake.ts#L488-L532) - `backOf`: the Back chat is started with no `config`, so it has no rule of its own"
  - "[code://packages/bot/src/chat.ts#L1422-L1436](../../../../packages/bot/src/chat.ts#L1422-L1436) - `placeSession`: the talk runs in the bot's folder, trusted"
  - "[code://packages/bot/src/template.ts#L6-L22](../../../../packages/bot/src/template.ts#L6-L22) - a template is a `templates` record the bot names in `template`, filled once into `AGENTS.md`"
  - "[code://packages/sdk/src/host/spawn.ts#L807-L816](../../../../packages/sdk/src/host/spawn.ts#L807-L816) - a call the host's rules deny is answered as refused with `host_policy`, and no person is asked"
  - "[code://packages/sdk/src/host/permissions.ts#L373-L390](../../../../packages/sdk/src/host/permissions.ts#L373-L390) - `isDeniedByPermissions`: the session's or the host's deny rules, by tool, command and path"
  - "[code://packages/sdk/src/vscoderootconfig.ts#L153-L159](../../../../packages/sdk/src/vscoderootconfig.ts#L153-L159) - the `permissions` key: allow, deny and ask rules such as `Edit(./docs/**)`"
  - "[code://packages/sdk/src/types/sandbox.ts#L55-L59](../../../../packages/sdk/src/types/sandbox.ts#L55-L59) - the chat sandbox's read-write, read-only and denied paths, for the commands a backend runs in it"
  - "[code://packages/sdk/src/tools/session.ts#L663-L678](../../../../packages/sdk/src/tools/session.ts#L663-L678) - `create_session`: `currentSession` makes a chat in the same talk, `independent` a session of its own"
  - "[code://.project/plans/host/101-a-rule-makes-a-tool-call-ask-every-time/implemented.md](../../../../.project/plans/host/101-a-rule-makes-a-tool-call-ask-every-time/implemented.md) - a rule that holds in every mode needed a hook in each backend"
  - "[code://.project/plans/plugin/52-p7-a-manager-bot-edits-only-its-own-folder/plan.md](../../../../.project/plans/plugin/52-p7-a-manager-bot-edits-only-its-own-folder/plan.md) - the draft this plan replaces"
---

## Goal

A Back chat of a manager bot refuses an edit, a write or a command outside the bot's folder.
The sessions that it starts keep their own rules, so they can work in the project.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The refs were checked again at `ebcee5390` on 2026-12-04.

### What moved since 2026-10-28

- `sessionFor` is gone from `wake.ts`. The Back is a chat of the person's talk, started by `backOf`, and the talk runs in the bot's folder.
- host/100 p2 and host/101 are built. They give each session the owner's command and edit check, and a host rule that asks every time.
- The host refuses a call that the session's or the host's `permissions` deny rules name. The agent gets the refusal, and the turn goes on.
- A chat sandbox bounds the commands a backend runs in it to named paths.
- No manager template exists. A template is any `templates` record, and a bot names one in `template`.

### Searches performed

- `git grep -n -i "manager" -- packages/bot/src` - nothing.
- `git grep -n "isDeniedByPermissions\|host_policy" -- packages/sdk/src/host` - the host refuses before it asks a person.
- `git grep -n "readwritePaths\|sandboxEnabled" -- packages/sdk/src/types` - the chat sandbox and its switch for each chat.

### Runtime path

```
person -> Front -> wake -> Back chat of a manager bot -> edit or command -> host rule: inside the folder runs, outside is refused -> the agent delegates with create_session
```

### Gaps

- A Back chat has the same tools and rules as any chat of the talk.
- A deny rule names the paths it refuses with a glob. Whether a glob can say "every path outside this folder" is not checked yet.
- The host's refusal holds only where a backend asks. A mode that asks nothing skips it, as host/101 found.
- Nothing marks a bot as a manager.

## Answers

| What | Source | Task |
| --- | --- | --- |
| "Never does direct work" applies to bots made from the manager template | Softov, 2026-10-16, chose "A template choice" | - |
| A refused call tells the agent why, and the turn goes on | [code://packages/sdk/src/host/spawn.ts#L807-L816](../../../../packages/sdk/src/host/spawn.ts#L807-L816) | - |
| The limit holds in every permission mode | `(defaulted: a limit that a mode turns off limits nothing; host/101's rule holds in every mode the same way)` | - |

## Resume state

- **Done so far:** moved from plugin/52 p7 on 2026-10-28, when Softov made the `bots` domain. The draft was written 2026-10-16. No tasks yet. The permission mode of a Back moved to [A bot session has a Front, Backs and wakes](../20261028-0545-a-bot-session-has-a-front-and-backs/plan.md) on 2026-10-22. host/100 p2 and host/101 are built. The refs were checked again at `ebcee5390` on 2026-12-04, and the old question on a refused call is answered by the code.
- **Next action:** ask the open questions, then write the tasks.
- **Open questions:**
  1. How the plugin knows a bot is a manager - proposed: a key in the template's frontmatter, copied into the bot's record at make.
  2. How an edit or a write outside the folder is refused - proposed: a host rule for the Back chat, with a hook in each backend.
  3. How a command outside the folder is refused - proposed: the chat sandbox, with the bot's folder as its one read-write path.
  4. Whether a chat that the Back starts in the talk with `currentSession` is limited too - proposed: no, only the Back chat.
- **Watch out for:** a read outside the folder is allowed, because a manager reads code to plan. The Back's default mode may become `auto`, as the other plan proposes, so the limit must not depend on a question.
