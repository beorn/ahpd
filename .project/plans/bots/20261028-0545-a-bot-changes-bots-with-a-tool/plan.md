---
title: A bot changes bots with a tool
domain: bots
status: draft
priority: medium
created: 2026-10-18
revalidated: 2026-12-04
requires:
  - plans/plugin/52-p8-agents-md-is-the-bots-one-copy/plan.md
  - plans/bots/20261113-0817-a-bot-talk-is-one-session-with-back-chats/plan.md
changes:
  - specs/bots.md
creates: []
refs:
  - git://ebcee5390 - the commit of ahpd this plan was checked at
  - "[code://packages/bot/src/provider.ts#L749-L909](../../../../packages/bot/src/provider.ts#L749-L909) - `write`, the `bot://<slug>` make and edit, with the checks a tool reuses"
  - "[code://packages/bot/src/provider.ts#L326-L381](../../../../packages/bot/src/provider.ts#L326-L381) - `mayRead`, `mayChat` and `mayWrite`: a `root:` writer, and a host with no users, may change any bot"
  - "[code://packages/bot/src/wake.ts#L488-L532](../../../../packages/bot/src/wake.ts#L488-L532) - `backOf`: the Back chat is started with `tools: ['post_message', 'send_message']`, where a new opt-in tool is named"
  - "[code://packages/bot/src/post.ts#L44-L97](../../../../packages/bot/src/post.ts#L44-L97) - `post_message`, the opt-in host tool to copy"
  - "[code://packages/bot/src/plugin.ts#L830](../../../../packages/bot/src/plugin.ts#L830) - the plugin registers `post_message`; a new tool is registered the same way"
  - "[code://packages/sdk/src/types/host.ts#L1959-L1987](../../../../packages/sdk/src/types/host.ts#L1959-L1987) - `ToolCall.person` and `ToolCall.may`: the person who sent the turn, else the session's owner"
  - "[code://packages/bot/src/plugin.ts#L652-L653](../../../../packages/bot/src/plugin.ts#L652-L653) - `mayUse`, the one question the plugin asks about an owner who is not the caller"
  - "[code://packages/sdk/src/host/accesslines.ts#L154-L218](../../../../packages/sdk/src/host/accesslines.ts#L154-L218) - `ActorKind` and `actorOf`: the host log names an `agent-instance` as an actor"
  - "[code://packages/bot/src/agentswatch.ts#L7-L20](../../../../packages/bot/src/agentswatch.ts#L7-L20) - an edit a bot makes to its own `AGENTS.md` reaches the catalogue as an edit of the bot"
  - "[code://packages/bot/src/template.ts#L37-L51](../../../../packages/bot/src/template.ts#L37-L51) - the shipped `AGENTS.md` tells a bot that the frontmatter and the Instructions section are its owner's"
  - "[code://.project/plans/plugin/52-p10-a-bot-changes-bots-with-a-tool/plan.md](../../../../.project/plans/plugin/52-p10-a-bot-changes-bots-with-a-tool/plan.md) - the draft this plan replaces"
---

## Goal

A bot can make a bot and change a bot's record with a tool.
It can change the name, colour, description, instructions and `AGENTS.md`, of itself or of another bot.
A bot can do no more than its owner: the tool writes with the owner's grants and the same checks as a person's write.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The refs were checked again at `ebcee5390` on 2026-12-04.

### What moved since 2026-10-28

- `sessionFor` is gone from `wake.ts`. A Back is a chat of the person's talk, started by `backOf` with `startChat`, as [bots/20261113-0817](../20261113-0817-a-bot-talk-is-one-session-with-back-chats/plan.md) built it.
- A talk is the session of the person who talks to the bot, not of the bot's owner. A plugin's turn in it is checked as the session owner's, so `ToolCall.may` answers for the person talking.
- The `write` checks grew: the agent the record names, the template, the machine and `computer:write`, and the release of a bot's own machine. They moved from L760-L800 to L749-L909.
- `post_message` moved to L44-L97. It still finds the Front from the calling chat, never from an input.
- `ahp_resource` lets a Back read `bot://<slug>` with the caller's grants. No host tool writes a resource.

### Searches performed

- `git grep -n "sessionFor\|sessionNamed" -- packages/bot/src` - nothing; both are gone.
- `git grep -n "registerTool" -- packages/bot/src` - `post_message` is the plugin's one host tool.
- `git grep -n "Principal\|mayUseAgentFor" -- packages/sdk/src/types/plugin.ts packages/bot/src/plugin.ts` - a plugin reads no grants of an owner who is not the caller; it asks only whether an owner may use an agent.
- `git grep -n "updatedBy\|actor" -- packages/bot/src` - nothing; a bot's record names no writer.

### Runtime path

```
person -> Front -> wake -> Back chat (bot_create | bot_update offered) -> tool run(input, at) -> grants check -> provider.write(bot://<slug>) -> record + AGENTS.md -> catalogue
```

### Gaps

- A Back has no tool to write a bot record, so a bot edits `AGENTS.md` with the harness's edit tool and nothing checks the text.
- A change a bot makes is not told apart from a change its owner makes.
- The plugin cannot read the grants of a bot's owner. It reads only the caller's, through `ToolCall.may`, and the caller in a talk is the person talking.
- A bot owned by `root:<host>`, and every bot on a host with no users, passes `mayWrite` for any bot.

## Answers

| What | Source | Task |
| --- | --- | --- |
| A bot gets tools to change bot records, of itself and of other bots | Softov, 2026-10-18, chose "Bot profile tools" | - |
| A bot can do no more than its owner | Softov, 2026-10-18, "Basically the bot can't do more than its owner. If a owner can create bots, the bot can also create bots." | - |
| The tools are opt-in, named in the Back's `tools` as `post_message` is, so no other session is offered them | `(defaulted: a session that is no Back has no bot to act as)` | - |
| A call in a wake with no person behind it changes no bot | `(defaulted: a mention must not let others change bots, and such a wake cannot tell who asked)` | - |

## Resume state

- **Done so far:** moved from plugin/52 p10 on 2026-10-28, when Softov made the `bots` domain. The draft was written 2026-10-18. The refs were checked again at `ebcee5390` on 2026-12-04. No tasks yet.
- **Next action:** ask the open questions, then write the tasks.
- **Open questions:**
  1. Whose grants the tool writes with, since a talk is the person's session - proposed: both the owner's and the person's.
  2. One tool or two - proposed: `bot_create` and `bot_update`.
  3. A grant to narrow a bot below its owner - proposed: not now; a grant later can only narrow.
  4. How a change by a bot is recorded - proposed: a host log line that names the bot and its owner.
  5. Whether a Back still edits its own `AGENTS.md` parts with the harness's edit tool - proposed: yes, as today; the tool is a second way.
- **Watch out for:** a group message can come from people the owner does not trust. A mention must not let them change bots. A bot owned by `root:` passes `mayWrite` for every bot.
