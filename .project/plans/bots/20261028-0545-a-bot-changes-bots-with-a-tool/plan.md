---
title: A bot changes bots with a tool
domain: bots
status: built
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
  - "[code://packages/sdk/src/types/host.ts#L1959-L1987](../../../../packages/sdk/src/types/host.ts#L1959-L1987) - `ToolCall.person` and `ToolCall.may`: the sender of the turn, which in a Back is the plugin"
  - "[code://packages/sdk/src/host/tooling.ts#L2193-L2219](../../../../packages/sdk/src/host/tooling.ts#L2193-L2219) - `personOf` and `mayDo`: a call answers for the sender of its turn"
  - "[code://packages/sdk/src/host/lifecycle.ts#L2919-L2926](../../../../packages/sdk/src/host/lifecycle.ts#L2919-L2926) - only the policy check of a plugin's turn is the session owner's"
  - "[code://packages/sdk/src/host/owners.ts#L112-L116](../../../../packages/sdk/src/host/owners.ts#L112-L116) - `actingFor`, the host's answer for an owner: a person it met or the users file names, or the host itself for `root:` and `plugin:`"
  - "[code://packages/sdk/src/types/plugin.ts#L1160-L1211](../../../../packages/sdk/src/types/plugin.ts#L1160-L1211) - the optional `PluginHost` readers that the owner's reader joins"
  - "[code://packages/sdk/src/plugins/plugins.ts#L1795-L1810](../../../../packages/sdk/src/plugins/plugins.ts#L1795-L1810) - where the plugin host serves those readers"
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
- A talk is the session of the person who talks to the bot, not of the bot's owner.
- The plugin's own connection sends a Back's turn, so `ToolCall.may`, `person` and `teams` answer for `plugin:bot`. Only the policy check of that turn is the session owner's.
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
- The plugin cannot read the grants of a bot's owner, nor of the person talking.
- A bot owned by `root:<host>`, and every bot on a host with no users, passes `mayWrite` for any bot.

## Answers

| What | Source | Task |
| --- | --- | --- |
| A bot gets tools to change bot records, of itself and of other bots | Softov, 2026-10-18, chose "Bot profile tools" | 02 |
| A bot can do no more than its owner | Softov, 2026-10-18, "Basically the bot can't do more than its owner. If a owner can create bots, the bot can also create bots." | 01, 02 |
| A tool call needs the grants of the bot's owner and of the person talking, both; the host gets a new optional `PluginHost` reader for the owner's grants | Softov, 2026-12-04, chose "Both owner and talker" | 01, 02 |
| Two tools, `bot_create` and `bot_update` | Softov, 2026-12-04, chose "bot_create + bot_update" | 02 |
| The person talking is the owner of the talk's session, and the plugin reads their grants with `ownerGrants`; `ToolCall.may` is not asked | Softov, 2026-12-05, chose "Talk's owner, in the plugin" | 02 |
| A make and an edit each need `bot:put` from the owner and the talker, an edit also `mayWrite` for both, and the manifest's `contracts.tools` names both tools | `(defaulted: x-ahpd/bots/put asks bot:put of a person's make and edit)` | 02 |
| Nothing in this plan restricts a person who talks to or uses a Back directly | Softov, 2026-12-05, "overthinking and locking too much things" | 02 |
| No grant narrows a bot below its owner for now | Softov, 2026-12-04, chose "Not now" | - |
| A change by a bot is a host log line, written with `accessLine` and `actorOf`, that names the bot and its owner | Softov, 2026-12-04, chose "A host log line" | 03 |
| A Back still edits its own `AGENTS.md` parts with the harness's edit tool, as today; the tools are a second way | Softov, 2026-12-04, chose "Yes, as today" | - |
| The tools are opt-in, named in the Back's `tools` as `post_message` is, so no other session is offered them | `(defaulted: a session that is no Back has no bot to act as)` | 02 |
| A call in a talk whose owner is no person, none or a plugin's such as a webhook's, changes no bot | `(defaulted: a mention must not let others change bots, and such a talk cannot tell who asked)` | 02 |
| The tools take a bot's persona and agent fields, and leave out `owner`, `workspace` and `connectors` | `(defaulted: a made bot is its owner's, in its own folder, and the goal names no connector)` | 02 |
| `bot_update` with no slug edits the calling bot | `(defaulted: the goal says itself or another bot)` | 02 |
| The owner's reader answers the owner's id, roles, memberships and grants, and never a token | `(defaulted: a Principal can carry a token, and a plugin needs only what the write checks read)` | 01 |
| The owner's reader answers the host for every owner on a host with no users directory | `(defaulted: ToolCall.may answers true there, and nobody is checked)` | 01 |
| A person this process met whom the users file no longer holds is answered nothing | `(defaulted: a removed person acts for nobody)` | 01 |
| A bot whose owner the host cannot resolve, a team or project owner among them, is refused by the tools with a sentence | `(defaulted: actingFor answers nothing for such an owner, and a refusal is the safe answer)` | 02 |
| The tool writes through the provider's `write`, as the owner, so every check of a person's write holds | `(defaulted: the goal says the same checks as a person's write)` | 02 |

## Proposed architecture

- **Data flow** - A Back calls `bot_create` or `bot_update`. The tool finds the calling session's bot. It reads the grants of the bot's owner and of the talk's owner through the new host reader, and checks both. Then it calls the provider's `write` as the owner.
- **Event flow** - The write is what a person's write is: the record, the `AGENTS.md` parts and the catalogue change. One log line names the bot, its owner and the talker.
- **State flow** - Nothing new is kept. The host reader resolves the owner on each call.
- **Layer responsibilities** - `packages/sdk`: the optional reader and its wiring. `packages/server`: hands the host's answer to each plugin. `packages/bot`: the two tools, their checks and the log line. `docs/plugins/BOTS.md`: the tools.
- **Source-of-truth files** - [`code://packages/bot/src/provider.ts`](../../../../packages/bot/src/provider.ts), [`code://packages/sdk/src/types/plugin.ts`](../../../../packages/sdk/src/types/plugin.ts)

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - The host reads an owner's grants for a plugin](task-01-the-host-reads-an-owners-grants.md) | done | - |
| [02 - A Back makes and edits bots with two tools](task-02-a-back-makes-and-edits-bots.md) | done | 01 |
| [03 - A change by a bot is logged](task-03-a-bots-change-is-logged.md) | done | 02 |
| [04 - The docs name the bot tools](task-04-the-docs-name-the-bot-tools.md) | done | 03 |

## Risks and tradeoffs

- A bot owned by `root:` holds every grant through its owner - the talker's grants still bound each call.
- A team bot cannot use the tools until a team's grants can be read - the refusal says so.
- The reader hands a plugin another person's grants - it answers only what the write checks read, and only the bot plugin calls it.

## Resume state

- **Done so far:** moved from plugin/52 p10 on 2026-10-28, when Softov made the `bots` domain. The draft was written 2026-10-18, and the refs were checked again at `ebcee5390` on 2026-12-04. Softov answered every question on 2026-12-04, and the tasks were written then.
- **Built:** task 01 on 2026-12-04: `PluginHost.ownerGrants`, served from the host's `actingFor`, which the daemon hands each plugin.
- **Built:** task 02 on 2026-12-05: `bot_create` and `bot_update` in `packages/bot/src/bottools.ts`, named in each new Back's `tools`.
- **Built:** task 03 on 2026-12-05: each call of either tool writes one `access` line to the host log.
- **Built:** task 04 on 2026-12-05: `docs/plugins/BOTS.md`, `docs/plugins/PLUGINS.md`, the spec's scenario and two release lines.
- **Built:** `implemented.md` was written when Softov accepted the plan as built on 2026-12-11.
- **Next action:** none; the plan is `built`.
- **Open questions:** none.
- **Watch out for:** a group message can come from people the owner does not trust. A mention must not let them change bots. The owner's reader answers the host for every owner on a host with no users.

## Final verification checklist

- [ ] Ello, owned by Luiz, makes a bot when Luiz talks to it, and is refused when Maria, who holds only `bot:chat`, asks the same.
- [ ] A Back's `bot_update` of a bot its owner may not write is refused with the provider's sentence.
- [ ] Each change by a bot is one host log line that names the bot and its owner.
- [ ] `node tools/test-run.mjs packages/bot` and `packages/sdk` pass, and `pnpm exec tsc -p tsconfig.json --noEmit` passes.
- [ ] `specs/bots.md` and `docs/plugins/BOTS.md` name the tools.
