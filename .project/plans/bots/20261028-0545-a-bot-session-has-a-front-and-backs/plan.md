---
title: A Back's permission mode comes from the bot
domain: bots
status: built
priority: medium
created: 2026-10-22
revalidated: 2026-12-05
requires:
  - plans/plugin/52-p3-a-message-wakes-the-bot-and-it-replies/plan.md
  - plans/host/107-a-chat-is-served-by-a-backend-of-its-own/plan.md
  - plans/bots/20261113-0817-a-bot-talk-is-one-session-with-back-chats/plan.md
changes:
  - specs/bots.md
creates: []
refs:
  - git://ebcee5390 - the commit of ahpd this plan was checked at
  - "[code://packages/bot/src/wake.ts#L488-L532](../../../../packages/bot/src/wake.ts#L488-L532) - `backOf`: the Back chat is started with `startChat`, with no `config`, so no permission mode"
  - "[code://packages/sdk/src/types/plugin.ts#L187-L233](../../../../packages/sdk/src/types/plugin.ts#L187-L233) - `ChatRequest`: `config` is checked against the backend's schema, and `tools` names opt-in host tools"
  - "[code://packages/agent-claude/src/claude.ts#L360](../../../../packages/agent-claude/src/claude.ts#L360) - Claude's `permissionMode` values, `auto` among them"
  - "[code://packages/agent-pi/src/types.ts#L52](../../../../packages/agent-pi/src/types.ts#L52) - pi's `permissionMode` values, `auto` among them"
  - "[code://packages/agent-acp/src/session/config.ts#L120-L141](../../../../packages/agent-acp/src/session/config.ts#L120-L141) - an ACP agent's `permissionMode` is the server's own `mode` option, whatever its values"
  - "[code://packages/bot/src/ask.ts#L5-L30](../../../../packages/bot/src/ask.ts#L5-L30) - a Back's approval or question is copied into the Front, where the person answers it"
  - "[code://packages/sdk/src/host/chatactions.ts#L573-L582](../../../../packages/sdk/src/host/chatactions.ts#L573-L582) - a chat with a `tool` origin refuses `chat/configChanged`, so neither the person nor the plugin changes a running Back's config"
  - "[code://packages/sdk/src/host/chatactions.ts#L770-L799](../../../../packages/sdk/src/host/chatactions.ts#L770-L799) - a chat's own config change, checked against the schema of the agent that serves the chat and handed to it"
  - "[code://packages/sdk/src/host/catalogue.ts#L589](../../../../packages/sdk/src/host/catalogue.ts#L589) - a session's chat summary leaves out every `tool`-origin chat, so a client that lists chats does not list a Back"
  - "[code://packages/sdk/src/host/sandbox.ts#L292-L296](../../../../packages/sdk/src/host/sandbox.ts#L292-L296) - the sandbox floor skips a `tool`-origin chat, which held no config of its own until now"
  - "[code://packages/sdk/src/host/tooling.ts#L2405-L2416](../../../../packages/sdk/src/host/tooling.ts#L2405-L2416) - `startChat` for a plugin, which knows the plugin that asked"
  - "[code://packages/bot/src/record.ts#L66-L119](../../../../packages/bot/src/record.ts#L66-L119) - `BotKept`, where the bot's `permissionMode` goes"
  - "[code://packages/bot/src/plugin.ts#L72-L81](../../../../packages/bot/src/plugin.ts#L72-L81) - the plugin's option defaults, where `permissionMode` goes"
  - "[code://packages/bot/src/wake.ts#L465-L478](../../../../packages/bot/src/wake.ts#L465-L478) - `currentBack`, which starts a new Back when the record names another agent"
  - "[code://.project/plans/plugin/52-p14-a-bot-session-has-a-front-and-backs/plan.md](../../../../.project/plans/plugin/52-p14-a-bot-session-has-a-front-and-backs/plan.md) - the draft this plan replaces"
---

## Goal

A Back starts in the permission mode its bot names, else the one the bot plugin's option names.
Where neither names one, a Back keeps its agent's default, and in a bot's private session the bot's owner answers its approvals.
A Back in a person's talk then keeps the harness default, which asks.
The person and the bot plugin can change a running Back's config, and the person talks to the Back directly, as before.
This plan was the merged session plan. On 2026-12-04 Softov split it into three, and this folder keeps the permission mode.
The private session and its wakes are [bots/20261205-0226-a-bots-private-session-takes-its-wakes](../20261205-0226-a-bots-private-session-takes-its-wakes/plan.md), and group chats are [bots/20261205-0226-a-group-chat-wakes-a-mentioned-bot](../20261205-0226-a-group-chat-wakes-a-mentioned-bot/plan.md).

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The refs were checked again at `ebcee5390` on 2026-12-04, and at `f737613e2` for this plan's tasks.

### Searches performed

- `git grep -n "permissionMode\|config:" -- packages/bot/src/wake.ts` - `backOf` passes no `config`, so no mode.
- `git grep -n "permissionMode" -- packages/agent-claude/src packages/agent-pi/src packages/agent-acp/src packages/agent-cofold/src` - each harness has its own values; Claude and pi offer `auto`, and an ACP agent offers its server's modes.
- `git grep -n "chat/configChanged" -- packages/sdk/src/host` - a `tool`-origin chat refuses a config change; a chat of another agent is checked against that agent's schema.
- `git grep -n "kind === 'tool'\|kind !== 'tool'" -- packages/sdk/src/host` - the refusal, the chat summary, the sandbox floor, the archive refusal and the start values treat a `tool`-origin chat apart.
- `git grep -n "workerOf" -- packages/sdk/src/host/chatactions.ts` - only a worker chat refuses a person's turn, so a person already talks in a Back.

### Runtime path

```
message in the Front -> wake -> backOf -> mode: the bot's, else the plugin option, else auto in the private session or nothing in a talk -> startChat config.permissionMode, where the harness offers it -> Back turn
```

### Gaps

- `backOf` sets no permission mode, so a Back starts in the harness default.
- A bot record has no mode, and the plugin has no option for one.
- The host refuses `chat/configChanged` on a `tool`-origin chat, so neither the person nor the plugin changes a running Back's model, mode or effort.
- A session's chat summary leaves a Back out, so a client that draws a session's chats from it does not list the Back.

## Answers

| What | Source | Task |
| --- | --- | --- |
| The session plan splits into three: a Back's permission mode, the private session with its wakes and templates, and group chats; this folder keeps the permission mode. This replaces "One plan for the session model and its wakes" of 2026-10-22 | Softov, 2026-12-04, chose "Split into three" | - |
| A Back's permission mode comes from the bot, then a host option. Where neither names one, a Back keeps its agent's default, which asks; in the private session the bot's owner answers, as the private session plan's row of 2026-12-05 says, which replaces `auto` there. This replaces the `auto` default for talks of "A Back's permission mode comes from the bot, then a host option, then `auto`" of 2026-10-18 | Softov, 2026-12-04, chose "Only where nobody watches"; Softov, 2026-10-18, chose "Bot permission mode" | 01, 02 |
| A person's Front and Back are one session with two chats, and the bot provider owns the session | Softov, 2026-10-18, chose "Bot provider owns it" | built by bots/20261113-0817 |
| The chat where the person talks to the bot is the Front, and the harness chat is the Back | Softov, 2026-10-18, "Lets call the part where we send message to the bot Front. and with harness the Back." | built by bots/20261113-0817 |
| A Back chat can use another harness than another Back chat | Softov, 2026-10-18, "even another harness on another chat, right?" | built by bots/20261113-0817 |
| A mode the Back's harness does not offer is not passed, and the Back starts on the harness default | `(defaulted: ChatRequest.config is checked against the backend's schema, so an unknown value would refuse the Back's start)` | 02 |
| The record's field and the plugin option are both `permissionMode`, the key every harness names its mode with | `(defaulted: one word for one thing)` | 01, 02 |
| The plugin option has no default value | `(defaulted: the answer gives auto only to the private session, and the harness default elsewhere)` | 02 |
| A blank `permissionMode` in an edit clears the field, as every other field clears | `(defaulted: the spec's "An edit clears a field")` | 01 |
| The host lets the bot plugin set a running Back's config, its model, permission mode, effort and the rest, and the person changes a Back's config and talks to the Back directly, as before. Only the gate's check of who may do it stays: the session's owner, whom the gate already allows, and the plugin. This replaces the options for a mode edit on a running Back | Softov, 2026-12-05, "lets a plugin set a back config. like If I wanted to just change model, auto mode to ask, effort, those things. I need to be able. I think you are overthinking and locking to much things, mainly how back session is referenced. so user also need to be able to interact direct with the back session as we were before. that way it can do things on it if possible." | 02, 04 |
| The config change opens for a chat a plugin started; a worker chat and a harness's own subagent chat keep VS Code's refusal | `(defaulted: VS Code refuses it for its own subagent chats, and the answer is about a Back)` | 04 |
| A session's chat summary lists a chat a plugin started, so a client that lists chats shows the Back | `(defaulted: the answer asks that the person reach the Back directly)` | 04 |
| The sandbox floor reaches a Back that holds a config of its own, as it reaches any chat | `(defaulted: a chat that can turn the sandbox off must be one the floor turns on again)` | 04 |
| Claude's `permissionMode` is `chatMutable`, so each chat holds its own mode and the session's picker sets it for each chat that holds none. ahpd's session-only key was a gap against VS Code | [VS Code's Claude agent at `9f04a0193e28`](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/claude/claudeAgent.ts#L2306-L2308) marks it `sessionMutable` and `chatMutable` | 02 |
| The plugin reads no list of an agent's modes. It passes the mode, and the host's own start check refuses one the agent does not offer. On that refusal the Back starts with no mode, and the plugin logs it. A running Back's change gets the same check | `(defaulted: the reviewer, 2026-12-05, no new grant and no gate change; the host already checks the value against the agent's schema)` | 02 |
| The plugin sets a Back's mode only when the record's mode changed since it last set it, so a person's own change to the Back stays | `(defaulted: the answer keeps both the plugin and the person able to set it)` | 02 |

## Proposed architecture

- **Data flow** - The record keeps `permissionMode`. `backOf` resolves the mode: the record's, else the plugin option, else `auto` for a Back no person watches. It passes the value in `startChat`'s `config` where the harness offers it.
- **State flow** - A Back keeps its own config, which the person and the plugin change with `chat/configChanged`. The plugin's row for each Front names the mode it last set.
- **Layer responsibilities** - `packages/sdk`: a Back's config change, its place in the chat summary and the sandbox floor. `packages/bot`: the field, the option, the resolution, the start and the change. `docs/plugins/BOTS.md` and `docs/sdk/SESSIONS.md`: all of it.
- **Source-of-truth files** - [`code://packages/bot/src/wake.ts`](../../../../packages/bot/src/wake.ts), [`code://packages/bot/src/record.ts`](../../../../packages/bot/src/record.ts)

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - A bot names its Backs' permission mode](task-01-a-bot-names-its-backs-mode.md) | done | - |
| [02 - A Back starts in the bot's mode](task-02-a-back-starts-in-the-bots-mode.md) | done | 01, 04 |
| [03 - The docs name the Back's mode](task-03-the-docs-name-the-backs-mode.md) | done | 02 |
| [04 - A Back takes a config change](task-04-a-back-takes-a-config-change.md) | done | - |

## Risks and tradeoffs

- An owner may name `bypassPermissions` for a bot that others talk to - the docs say what the mode gives away. The host's `eligibleForAutoApproval` rule still asks in every mode.
- A harness with no `auto` starts a private session's Back in its default, where nobody answers. The docs say to name the harness's own value.
- Some agents know their modes only once a session runs, such as an ACP agent before its server names them. The host cannot check a mode for such an agent at the start, and hands the mode to it as it is.

## Resume state

- **Done so far:** moved from plugin/52 p14 on 2026-10-28, when Softov made the `bots` domain. Merged 2026-10-22 from the plugin/52 drafts p4, p6, p9, p11 and the permission mode of p7. The talk moved to [bots/20261113-0817](../20261113-0817-a-bot-talk-is-one-session-with-back-chats/plan.md) on 2026-11-13 and is built. Softov answered every question on 2026-12-04 and split this plan in three; the tasks were written then.
- **Answered on 2026-12-05:** Softov answered the open question on a mode edit: a plugin and the person set a running Back's config. Task 04 was added for the host, and task 02 sets the mode on a running Back.
- **Built on 2026-12-05:** task 01, the record's `permissionMode`, and task 04, a config change on a chat a plugin started.
- **Built on 2026-12-05 for task 02:** Claude's `permissionMode` is `chatMutable`, as VS Code's is.
- **Built on 2026-12-05:** task 02, a Back starts in the bot's mode, and a mode edit reaches a running Back.
- **Built on 2026-12-05:** task 03, the docs, the spec and the release notes.
- **Changed on 2026-12-05:** Softov replaced the `auto` default for a Back nobody watches; it asks the bot's owner. [The private session plan](../20261205-0226-a-bots-private-session-takes-its-wakes/plan.md) changes the code in its task 08.
- **Built:** `implemented.md` was written when Softov accepted the plan as built on 2026-12-11.
- **Next action:** none; the plan is `built`.
- **Open questions:** none.
- **Watch out for:** never refuse, restart or hide a Back to keep a setting; the person keeps control of it. A Back of the private session is told apart from a talk's Back by the session, not by the chat. The private session comes with the next plan, so task 02 takes the answer "watched or not" as an input.

## Final verification checklist

- [ ] A bot that names `acceptEdits` starts its Back in `acceptEdits` on Claude.
- [ ] A bot that names no mode, on a plugin with no option, starts a talk's Back in the harness default.
- [ ] A Back started as unwatched, with no mode named, starts in `auto` on Claude and pi.
- [ ] A mode an ACP agent does not offer is not passed, and the Back starts.
- [ ] `node tools/test-run.mjs packages/bot` passes, and `specs/bots.md` and `docs/plugins/BOTS.md` name the mode.
- [ ] A person changes a running Back's model and mode in a client, and the next Back turn uses them.
- [ ] A mode edit on the bot reaches a running Back at the next message.
- [ ] A person's own change to a Back's mode stays until the record's mode changes again.
