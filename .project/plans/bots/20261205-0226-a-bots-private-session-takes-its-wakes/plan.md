---
title: A bot's private session takes its wakes
domain: bots
status: built
priority: medium
created: 2026-12-04
revalidated: 2026-12-05
requires:
  - plans/bots/20261028-0545-a-bot-session-has-a-front-and-backs/plan.md
  - plans/bots/20261113-0817-a-bot-talk-is-one-session-with-back-chats/plan.md
  - plans/bots/20261028-0545-a-bot-changes-bots-with-a-tool/plan.md
changes:
  - specs/bots.md
creates: []
refs:
  - git://f737613e2 - the commit of ahpd this plan was checked at
  - "[code://packages/webhook/src/plugin.ts#L235-L290](../../../../packages/webhook/src/plugin.ts#L235-L290) - the webhook's one plugin-owned session with each bot, the shape the private session copies"
  - "[code://packages/bot/src/chat.ts#L549-L557](../../../../packages/bot/src/chat.ts#L549-L557) - `talkFor`: a plugin's session is no talk, so it is never refused as a second one"
  - "[code://packages/sdk/src/automations/targets.ts#L16-L31](../../../../packages/sdk/src/automations/targets.ts#L16-L31) - `targetOf`: a `chat` target sends each run into one chat that exists"
  - "[code://packages/sdk/src/host/automations.ts#L1146-L1157](../../../../packages/sdk/src/host/automations.ts#L1146-L1157) - `beginAutomation`, where a `chat` target goes to `beginInChat` and makes no session"
  - "[code://packages/sdk/src/types/agent.ts#L1130-L1144](../../../../packages/sdk/src/types/agent.ts#L1130-L1144) - `placeSession`, the agent's say over a session a client creates, the shape a run's new question copies"
  - "[code://packages/bot/src/names.ts#L181](../../../../packages/bot/src/names.ts#L181) - `FrontSessions`, the rows the private session's row copies"
  - "[code://packages/bot/src/wake.ts#L118-L122](../../../../packages/bot/src/wake.ts#L118-L122) - the wake's `watched` seam, which part 1 built; the private session answers it false"
  - "[code://packages/bot/src/template.ts#L37-L60](../../../../packages/bot/src/template.ts#L37-L60) - the default `AGENTS.md` template and its folder `templates/bots/`"
  - "[code://packages/bot/src/folder.ts#L52-L63](../../../../packages/bot/src/folder.ts#L52-L63) - `prepareAgentsTemplate`, which writes the default at load where it is absent"
  - "[code://packages/bot/src/context.ts#L28-L32](../../../../packages/bot/src/context.ts#L28-L32) - `contextBlock`, the shape the wake templates keep"
  - "[code://packages/sdk/src/host/sessionevents.ts#L185-L199](../../../../packages/sdk/src/host/sessionevents.ts#L185-L199) - `toParent`: the host says `childFinished` on the parent session"
  - "[code://packages/sdk/src/host/sessionevents.ts#L360-L389](../../../../packages/sdk/src/host/sessionevents.ts#L360-L389) - the parent is the stored link, said each time a child goes quiet or ends"
  - "[code://packages/sdk/src/types/events.ts#L31-L51](../../../../packages/sdk/src/types/events.ts#L31-L51) - the plugin events, where no child event is"
  - "[code://packages/sdk/src/tools/session.ts#L438-L450](../../../../packages/sdk/src/tools/session.ts#L438-L450) - `delegated`: a session `create_session` starts names its source chat"
  - "[code://packages/sdk/src/host/owners.ts#L112-L116](../../../../packages/sdk/src/host/owners.ts#L112-L116) - `actingFor`: a `plugin:` owner acts as the host, and a `user:` owner as the person"
  - "[code://.project/plans/bots/20261028-0545-a-bot-changes-bots-with-a-tool/task-01-the-host-reads-an-owners-grants.md](../20261028-0545-a-bot-changes-bots-with-a-tool/task-01-the-host-reads-an-owners-grants.md) - `host.ownerGrants`, the owner reader whose resolution the private session acts by"
  - "[code://packages/sdk/src/types/agent.ts#L366-L500](../../../../packages/sdk/src/types/agent.ts#L366-L500) - `Start`: an automation's start has no `reader`"
  - "[code://docs/sdk/SESSIONS.md#L24](../../../../docs/sdk/SESSIONS.md#L24) - a provisional session that no message reaches is removed after 90 s"
  - "[code://.project/plans/plugin/52-p6-a-bot-wakes-when-a-session-it-started-finishes/plan.md](../../../../.project/plans/plugin/52-p6-a-bot-wakes-when-a-session-it-started-finishes/plan.md) - dropped draft: the finished-session wake"
  - "[code://.project/plans/plugin/52-p11-a-bot-has-a-private-session/plan.md](../../../../.project/plans/plugin/52-p11-a-bot-has-a-private-session/plan.md) - dropped draft: the private session and the wake templates"
  - file:///home/softov/.config/ahpd/templates/bots/wake-automation.md - the example automation template, with its words
---

## Goal

Each bot has one private session, where no person chats, and every wake with no person behind it goes there.
A wake's text is a template a person can edit, shipped as a default like `AGENTS.md`.
A session that a bot's Back started wakes that Back when it finishes.
An automation can wake a bot.
This is part 2 of the session plan that Softov split on 2026-12-04; part 1 is [the Back's permission mode](../20261028-0545-a-bot-session-has-a-front-and-backs/plan.md).

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.

### Searches performed

- `git grep -n "createSession" -- packages/webhook/src` - the webhook makes its session with the bot on its own connection, with `config: { bot }`.
- `git grep -n "childFinished" -- packages/sdk/src packages/bot/src` - an automation trigger kind, said on the parent session; no plugin event carries it.
- `git grep -n "bot" -- packages/sdk/src/types/automations.ts` - no automation action names a bot.
- `git grep -n "targetOf\|beginInChat" -- packages/sdk/src` - an automation with a `chat` target already sends into a chat that exists, and makes no session.
- `ls ~/.config/ahpd/templates/bots/` - `AGENTS.md`, `wake-mention.md` and `wake-automation.md`.

### Runtime path

```
first wake of a bot -> private session: createSession(bot-chat, bot) on the plugin's connection -> row -> message in its Front -> backOf: the agent's default -> an approval goes to the bot's owner -> Back turn
child session goes quiet -> child_finished on the parent -> the bot's Back that started it -> wake-finished template -> queued message -> post_message to its Front
automation run on bot-chat with a bot -> the agent answers its private session -> beginInChat, as a chat target -> the run's message, in wake-automation -> its Back
```

### Gaps

- A bot has no session of its own, and an automation starts a new session for each run unless it names a chat target.
- No wake template exists. What a Back is told is `POST_INSTRUCTION` and the context block, in the code.
- `childFinished` reaches no plugin.
- A plugin-owned session acts as the host, as `actingFor` answers for a `plugin:` owner. Nothing lets a plugin's session act for an owner it names.

## Answers

| What | Source | Task |
| --- | --- | --- |
| Each bot has one private session, where no person chats, and only system instructions and wake automations send to it | Softov, 2026-10-18, "each bot will have its own private session.. no one can chat on it.. only system instructions or wake automations." This replaces "No, new per fire" of 2026-10-16 | 01 |
| The private session is a `bot-chat` session that the bot plugin owns, one for each bot | Softov, 2026-12-04, chose "A bot-chat session, plugin-owned" | 01 |
| A Back nobody watches starts in its agent's default and asks. Its approvals go to the bot's owner like any session that needs them: the private session shows as needing them in the owner's session list and through the push plugin, and the bot waits for the answer. A bot whose mode is `auto` runs alone. This replaces "Only where nobody watches" of 2026-12-04 for the private session | Softov, 2026-12-05, "then when a bot need something like a tool call. it can ask for permission?", and chose "Ask the bot's owner" | 08 |
| Each bot names the tools its Backs may use in a list on its record, off by default: `bot_create`, `bot_update`, `group_create` and `post_message` | Softov, 2026-12-05, "onto the bot I think we should be able to to some of those things be configurable. like if it can read or cannot the others groups and so on.", and chose all four settings | 09 |
| `post_message` is not off: every Back is offered it, whatever the bot's `tools` says, so a new bot can reply | Softov, 2026-12-05, "post_message not off." | 09 |
| The record's field is `tools`, set when the bot is made or edited, as every field is | `(defaulted: one word for one thing, as ChatRequest names a chat's opt-in tools)` | 09 |
| A person's write sets `tools`, and `bot_update` does not take it | `(defaulted: a bot that widened its own tools would give itself what its owner did not)` | 09 |
| A running Back keeps the tools it started with, and `bot_create` and `bot_update` check the record at each call | `(defaulted: a plugin cannot change a running chat's opt-in tools, and a tool taken away must stop at once)` | 09 |
| Each wake instruction is a template in `<configDir>/templates/bots/`, shipped as a default like `AGENTS.md` | Softov, 2026-10-18, "we need examples of those instructions on /home/softov/.config/ahpd/templates" | 02 |
| The default text of each wake template is in the code, and the plugin writes the file at load or when needed, if it does not exist | Softov, 2026-10-18, "Those templates need to be installed with the ahpd if not existed." | 02 |
| A session that a bot's Back started wakes that Back when it finishes: the Back of the talk, or of the private session, that started it. This replaces "A session that a bot started wakes the bot's private session when it finishes" | Softov, 2026-12-04, chose "That talk's Back" | 03, 04 |
| An automation whose session template names the `bot-chat` agent and a bot sends its message to that bot's private session | Softov, 2026-12-04, chose "Template names bot-chat + a bot" | 05 |
| Such an automation sends into the bot's private session and makes no session for each run | Softov, 2026-12-05, chose "Send into the bot's session" | 05 |
| The host asks the template's agent for a session it already has, and runs there as a `chat` target runs | `(defaulted: beginInChat already sends a run into a chat that exists, and only the agent knows its bot's private session)` | 05 |
| The run's own text is the template's `{{instructions}}`, and the agent's answer may word the message the run sends | `(defaulted: only the bot knows its template, and the host sends what the agent words as a chat target sends the run's text)` | 05 |
| A Back in the private session acts within the bot owner's grants, resolved as `host.ownerGrants` of [A bot changes bots with a tool](../20261028-0545-a-bot-changes-bots-with-a-tool/plan.md) resolves them | Softov, 2026-12-05, chose "The bot owner's" | 01, 07 |
| A plugin's `createSession` that names an owner asks that owner's `session:create` and use of the agent, and not the plugin's own grants | `(defaulted: a plugin's startSession asks the owner's session:create and none of the plugin's grants, and the bot plugin's entry stays with no grants)` | 01, 07 |
| A bot whose owner the host cannot resolve, a team or project owner among them, gets no private session, and the wake is a problem line | `(defaulted: plan A refuses such an owner the same way, and acting as the host is what the answer rules out)` | 01, 07 |
| The private session of each bot is kept in a row of the bot's, as a talk is kept in `fronts` | `(defaulted: a plugin cannot list the host's sessions, as talks.ts says)` | 01 |
| The private session is made with its first wake, and made again where the host no longer holds it | `(defaulted: a session no message reaches is removed after 90 s, and the webhook makes its session again the same way)` | 01 |
| A plugin hears a child's finish as a new host event, `child_finished`, with the parent session and the child | `(defaulted: a plugin hears the host through host.on, and no event carries childFinished today)` | 03 |
| A wake follows each `child_finished` the host says, which is each time the child goes quiet | `(defaulted: the host's own meaning of childFinished)` | 04 |
| The Back woken is the one whose chat started the child, read from the child's delegation source chat; else the Back of the session's default Front | `(defaulted: create_session names the source chat, and a talk has one Front)` | 04 |
| The templates are `wake-automation.md` and `wake-finished.md`; the group plan adds `wake-mention.md` | `(defaulted: the names of the example files, and one more for the finished-session wake)` | 02 |

## Proposed architecture

- **Data flow** - The plugin makes the private session on its own connection, as the webhook does, and keeps it in a row. A wake fills a template and sends it as a queued message to the session's Front, which wakes its Back.
- **Event flow** - The host fires `child_finished` on the parent session. The bot plugin finds the Back and sends the filled `wake-finished.md`. An automation's run asks the template's agent first. The bot plugin answers the private session's Front, and the run goes there as a `chat` target's run goes.
- **State flow** - One row for each bot names its private session. The templates are files under `<configDir>/templates/bots/`.
- **Layer responsibilities** - `packages/sdk`: the `child_finished` event, the owner a plugin's session acts for, and a run sent into an agent's own session. `packages/bot`: the private session, the templates, the two wakes. `docs/plugins/BOTS.md`: all of it.
- **Source-of-truth files** - [`code://packages/bot/src/wake.ts`](../../../../packages/bot/src/wake.ts), [`code://packages/bot/src/chat.ts`](../../../../packages/bot/src/chat.ts)

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - Each bot has one private session](task-01-each-bot-has-one-private-session.md) | done | 07 |
| [02 - The wake templates ship as defaults](task-02-wake-templates-ship-as-defaults.md) | done | - |
| [03 - A plugin hears a child's finish](task-03-a-plugin-hears-a-child-finish.md) | done | - |
| [04 - A finished session wakes its Back](task-04-a-finished-session-wakes-its-back.md) | done | 02, 03 |
| [05 - An automation's run wakes the bot](task-05-an-automation-run-wakes-the-bot.md) | done | 01, 02 |
| [06 - The docs name the private session](task-06-the-docs-name-the-private-session.md) | done | 04, 05, 08, 09 |
| [07 - A plugin's session acts for an owner it names](task-07-a-plugin-session-acts-for-an-owner.md) | done | - |
| [08 - The private session asks the bot's owner](task-08-the-private-session-asks-the-owner.md) | done | 01, 07 |
| [09 - A bot names the tools it may use](task-09-a-bot-names-the-tools-it-may-use.md) | done | - |

## Risks and tradeoffs

- A bot waits until its owner answers an approval - the owner sees it in the session list and on their push devices.
- Two sessions that finish together give two wakes, not one lost wake.
- A child that goes quiet often wakes its Back often - the template tells the Back to post only when there is news.

## Resume state

- **Done so far:** split from [the session plan](../20261028-0545-a-bot-session-has-a-front-and-backs/plan.md) on 2026-12-04, with Softov's answers of that day. The tasks were written then.
- **Answered on 2026-12-05:** Softov chose "The bot owner's" for the private session's grants. Task 07 was added for the host, and task 01 depends on it.
- **Answered on 2026-12-05:** Softov chose "Send into the bot's session" for an automation's run. Task 05 is unblocked, with the host work it needs.
- **Answered on 2026-12-05:** Softov chose "Ask the bot's owner" for an approval nobody watches, and made the bot's tools a setting. Tasks 08 and 09 were added.
- **Built on 2026-12-05:** task 07. A plugin's `createSession` names an owner under `ahpd.actsFor`, and the session's turns are checked as that owner.
- **Built on 2026-12-05:** task 01, with step 1 of task 08. Each bot has one private session, made at its first wake.
- **Built on 2026-12-05:** task 02. The two wake templates ship as defaults under `<configDir>/templates/bots/`.
- **Built on 2026-12-05:** task 03. A plugin hears `child_finished` on the parent session.
- **Built on 2026-12-05:** task 04. A session that a Back started wakes that Back when it goes quiet or ends.
- **Built on 2026-12-05:** task 08. The bot's owner lists the private session, answers its approvals, and hears it on their push devices.
- **Built on 2026-12-05:** task 05. An automation on `bot-chat` with a bot sends each run into that bot's private session.
- **Built on 2026-12-05:** task 09. A bot names its opt-in tools in `tools`, and names none by default.
- **Built on 2026-12-05:** task 06. The docs, the spec and the domain reference say all of it.
- **Built:** `implemented.md` was written when Softov accepted the plan as built on 2026-12-11.
- **Next action:** none; the plan is `built`.
- **Open questions:** none. `post_message` stays on for every Back (Softov, 2026-12-05).
- **Watch out for:** read how an `independent` session records its creator before task 04. On a host with no users every talk is kept for `root`, so the private session's row is apart from the `fronts` rows. A post from the private session reaches a person only once the group plan gives `post_message` its `chat`.

## Final verification checklist

- [ ] Ello's first wake makes one private session, and the second wake uses it.
- [ ] A session that Ello's Back started wakes that Back when it goes quiet, and Ello posts into the Front that started it.
- [ ] An automation on `bot-chat` with Ello sends its message to Ello's private session.
- [ ] A person edits `wake-finished.md`, and the next wake uses the edit.
- [ ] `node tools/test-run.mjs packages/bot` and `packages/sdk` pass, and `specs/bots.md` and `docs/plugins/BOTS.md` say all of it.
