---
title: A bot session has a Front, Backs and wakes
domain: bots
status: draft
priority: medium
created: 2026-10-22
revalidated: 2026-12-04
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
  - "[code://packages/bot/src/chat.ts#L1422-L1436](../../../../packages/bot/src/chat.ts#L1422-L1436) - `placeSession`, where a talk gets the bot's folder, trust and machine"
  - "[code://packages/bot/src/chat.ts#L572](../../../../packages/bot/src/chat.ts#L572) - `botChatAgent`, the provider of the Front"
  - "[code://packages/bot/src/talks.ts#L7-L19](../../../../packages/bot/src/talks.ts#L7-L19) - one talk for each bot and person, kept in `fronts` rows because a plugin cannot list sessions"
  - "[code://packages/webhook/src/bot.ts#L27-L41](../../../../packages/webhook/src/bot.ts#L27-L41) - the webhook keeps one plugin-owned session with each bot, the shape nearest a private session"
  - "[code://packages/bot/src/post.ts#L44-L97](../../../../packages/bot/src/post.ts#L44-L97) - `post_message`, which posts only to the Front the calling chat's origin names"
  - "[code://packages/bot/src/context.ts#L28-L32](../../../../packages/bot/src/context.ts#L28-L32) - `contextBlock`, the shape the wake templates keep"
  - "[code://packages/bot/src/template.ts#L37-L77](../../../../packages/bot/src/template.ts#L37-L77) - the shipped `AGENTS.md` template in `templates/bots/`, written at load, the pattern the wake templates copy"
  - "[code://packages/sdk/src/types/triggers.ts#L24](../../../../packages/sdk/src/types/triggers.ts#L24) - the `childFinished` event kind, an automation trigger"
  - "[code://packages/sdk/src/host/sessionevents.ts#L185-L199](../../../../packages/sdk/src/host/sessionevents.ts#L185-L199) - `toParent`: the host says `childFinished` on the parent session"
  - "[code://packages/sdk/src/host/sessionevents.ts#L360-L389](../../../../packages/sdk/src/host/sessionevents.ts#L360-L389) - the parent is the stored link, read when a child goes idle or ends"
  - "[code://packages/sdk/src/types/events.ts#L31-L51](../../../../packages/sdk/src/types/events.ts#L31-L51) - the plugin events, where no child event is"
  - "[code://packages/sdk/src/tools/session.ts#L663-L678](../../../../packages/sdk/src/tools/session.ts#L663-L678) - `create_session`, whose relationship decides the parent"
  - "[code://packages/sdk/src/types/automations.ts#L140-L218](../../../../packages/sdk/src/types/automations.ts#L140-L218) - an automation run starts a session from its template, and names no bot"
  - "[code://packages/sdk/src/host/routing.ts#L45](../../../../packages/sdk/src/host/routing.ts#L45) - a chat session is routed like any session, so VS Code lists it"
  - "[code://docs/sdk/SESSIONS.md#L198-L213](../../../../docs/sdk/SESSIONS.md#L198-L213) - session grants are by role, and a session has no member list"
  - "[code://docs/sdk/SESSIONS.md#L24](../../../../docs/sdk/SESSIONS.md#L24) - a provisional session that no message reaches is removed after 90 s"
  - "[code://.project/plans/plugin/52-p4-a-group-chat-has-members-and-mentions/plan.md](../../../../.project/plans/plugin/52-p4-a-group-chat-has-members-and-mentions/plan.md) - dropped draft merged here: group chats"
  - "[code://.project/plans/plugin/52-p6-a-bot-wakes-when-a-session-it-started-finishes/plan.md](../../../../.project/plans/plugin/52-p6-a-bot-wakes-when-a-session-it-started-finishes/plan.md) - dropped draft merged here: the finished-session wake"
  - "[code://.project/plans/plugin/52-p9-front-and-back-are-chats-of-one-session/plan.md](../../../../.project/plans/plugin/52-p9-front-and-back-are-chats-of-one-session/plan.md) - dropped draft merged here: Front and Back"
  - "[code://.project/plans/plugin/52-p11-a-bot-has-a-private-session/plan.md](../../../../.project/plans/plugin/52-p11-a-bot-has-a-private-session/plan.md) - dropped draft merged here: the private session and the wake templates"
  - "[code://.project/plans/plugin/52-p14-a-bot-session-has-a-front-and-backs/plan.md](../../../../.project/plans/plugin/52-p14-a-bot-session-has-a-front-and-backs/plan.md) - the draft this plan replaces"
---

## Goal

A person's talk with a bot is one session with a Front chat and Back chats, which [bots/20261113-0817](../20261113-0817-a-bot-talk-is-one-session-with-back-chats/plan.md) built.
Each bot also has one private session, where no person chats, and every wake with no person behind it goes there.
A group chat has members, and `@<slug>` in it wakes that bot's private session after a delay.
A session that a bot started wakes the bot when it finishes.
A Back asks for no approval by default.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
This plan merged the drafts p4, p6, p9, p11 and the permission mode of p7, because each one rewrote `wake.ts`, `chat.ts` and `post.ts`.
The refs were checked again at `ebcee5390` on 2026-12-04.

### What moved since 2026-10-28

- `sessionFor` and `sessionNamed` are gone from `wake.ts`. A Back is a chat of the talk, found by its origin or started by `backOf`.
- `botChatAgent` moved from `chat.ts` L450 to L572.
- The shipped `AGENTS.md` template moved from `template.ts` L85-L106 to L37-L77, with the folder `templates/bots/` that the wake templates join.
- `toParent` moved from `sessionevents.ts` L160-L171 to L185-L199. `create_session` moved from `session.ts` L446 to L663.
- A Back's approvals and questions are copied into the Front since plugin/52 p3, so a person sees what a Back waits on.
- The webhook keeps one plugin-owned session with each bot, unless `threadSessions` is on.
- The host removes a provisional session that no message reaches, since host/20261112-0821.

### Searches performed

- `git grep -n "sessionFor\|sessionNamed\|backs\\." -- packages/bot/src` - nothing; the Back rows went with the Back sessions.
- `git grep -n "permissionMode\|config:" -- packages/bot/src/wake.ts` - `backOf` passes no `config`, so no mode.
- `git grep -n "childFinished" -- packages/sdk/src packages/bot/src` - an automation trigger kind, said on the parent session. No plugin event carries it, and the bot plugin reads none.
- `git grep -n "bot" -- packages/sdk/src/types/automations.ts` - no automation action names a bot.
- `ls ~/.config/ahpd/templates/bots/` - `AGENTS.md`, `wake-mention.md` and `wake-automation.md`.

### Runtime path

```
person -> Front chat (bot-chat provider, no model) -> wake -> Back chat of the same session (a harness) -> post_message -> Front
@ello in a group -> wait the delay -> wake template -> Ello's private session -> post_message to the group
automation | childFinished -> wake template -> the bot's private session -> post_message to the chat it names
```

### Gaps

- An automation starts a session of its own for each run, and no automation names a bot.
- No wake template exists. What a Back is told is `POST_INSTRUCTION` and the context block, in the code.
- A session has no member list, and a bot cannot make a group chat or post to one.
- No bot listens to `childFinished`, which reaches a plugin only as an automation trigger.
- `backOf` sets no permission mode, so a Back starts in the harness default. In a talk the person answers its approvals in the Front. A Back no person watches would wait.

## Answers

| What | Source | Task |
| --- | --- | --- |
| One plan for the session model and its wakes | Softov, 2026-10-22, chose "Merge four + p7 mode" | - |
| A person's Front and Back are one session with two chats, and the bot provider owns the session | Softov, 2026-10-18, chose "Bot provider owns it" | built by bots/20261113-0817 |
| The chat where the person talks to the bot is the Front, and the harness chat is the Back | Softov, 2026-10-18, "Lets call the part where we send message to the bot Front. and with harness the Back." | built by bots/20261113-0817 |
| A Back chat can use another harness than another Back chat | Softov, 2026-10-18, "even another harness on another chat, right?" | built by bots/20261113-0817 |
| Each bot has one private session, where no person chats, and only system instructions and wake automations send to it | Softov, 2026-10-18, "each bot will have its own private session.. no one can chat on it.. only system instructions or wake automations." This replaces "No, new per fire" of 2026-10-16 | - |
| A group chat is a session with no model, with members on it, and VS Code can chat in it | Softov, 2026-10-16, chose "Members on the chat session"; 2026-10-18, "each group will have a session too no model" | - |
| Only `@<slug>` wakes a bot in a group | Softov, 2026-10-16, chose "Only @backer" | - |
| A person and a bot can make a group chat and send a message to it | Softov, 2026-10-18, chose "Group create and post" | - |
| A mention waits a delay, then wakes the bot's private session with the group's URI and its last messages | Softov, 2026-10-18, "When someone mention a bot on a group call. it wait X seconds and make a wake on that bot." | - |
| Each wake instruction is a template in `<configDir>/templates/bots/`, shipped as a default like `AGENTS.md` | Softov, 2026-10-18, "we need examples of those instructions on /home/softov/.config/ahpd/templates" | - |
| The default text of each wake template is in the code, and the plugin writes the file at load or when needed, if it does not exist | Softov, 2026-10-18, "Those templates need to be installed with the ahpd if not existed." | - |
| A session that a bot started wakes the bot's private session when it finishes | Softov, 2026-10-16, p6's goal, with the private session of 2026-10-18 | - |
| A Back's permission mode comes from the bot, then a host option, then `auto` | Softov, 2026-10-18, chose "Bot permission mode" | - |
| A mode the Back's harness does not offer is not passed, and the Back starts on the harness default | `(defaulted: ChatRequest.config is checked against the backend's schema, so an unknown value would refuse the Back's start)` | - |
| The private session of each bot is kept in a row of the bot's, as a talk is kept in `fronts` | `(defaulted: a plugin cannot list the host's sessions, as talks.ts says)` | - |

## Tasks

Not written yet.

## Risks and tradeoffs

- A group message is text from people the owner may not trust - the mention template says so, and the tools refuse it too.
- The tasks name security tests for a group message.
- The Front's history must outlive a change of the Back's harness, because the Front is the bot provider's chat.
- Two sessions that finish together give two wakes, not one lost wake.

## Resume state

- **Done so far:** moved from plugin/52 p14 on 2026-10-28, when Softov made the `bots` domain. It was merged 2026-10-22 from the plugin/52 drafts p4, p6, p9, p11 and the permission mode of p7. Example templates are in `~/.config/ahpd/templates/bots/`: `wake-mention.md` and `wake-automation.md`.
- **Moved out on 2026-11-13:** a person's direct talk, its Back chats and the webhook went to [bots/20261113-0817-a-bot-talk-is-one-session-with-back-chats](../20261113-0817-a-bot-talk-is-one-session-with-back-chats/plan.md). That plan is `built`, closed on 2026-11-20. It answered two earlier questions: the Back sessions that exist stay as they are, and a Back chat is `full`.
- **Revalidated on 2026-12-04:** the refs were checked at `ebcee5390`. The old question on a harness with no `auto` mode is a defaulted row now.
- **Next action:** ask the open questions, then write the tasks.
- **Open questions:**
  1. Whether this plan splits into three: the Back's mode, the private session with its wakes, and groups - proposed: split.
  2. Whether the `auto` default holds in a talk too, where the person answers the Back's approvals - proposed: no.
  3. The shape of the private session - proposed: a `bot-chat` session the bot plugin owns, one for each bot, as the webhook's session with a bot.
  4. Where a finished-session wake goes, since `childFinished` lands on the talk that started the session - proposed: that talk's Back.
  5. How an automation wakes a bot, since no automation names one - proposed: a run on the `bot-chat` agent goes to the private session.
  6. The delay before a mention wakes the bot - proposed: 10 seconds, and a new mention in that time restarts the wait.
  7. How many messages a wake gives - proposed: the last 20, set by a plugin option.
  8. Who may add a member to a group - proposed: the chat's owner.
  9. May a bot read a group where nobody mentioned it - proposed: no, a wake gets the last messages the template names.
  10. How a bot names the group to post to - proposed: a `chat` argument on `post_message`, limited to groups where the bot is a member.
- **Watch out for:** read how an `independent` session records its creator before the `childFinished` task. On a host with no users every talk is kept for `root`, so the private session needs a key no talker has. A private session made with no message is removed after 90 s, so it is made with its first wake.

## Final verification checklist

- [ ] Maria and Pedro talking to Ello are two sessions, each with a Front and a Back, and a client shows the Back beside the Front.
- [ ] `@ello` in a group wakes Ello's private session after the delay, and Ello posts back to the group.
- [ ] A session that Ello started wakes Ello when it finishes.
- [ ] A Back starts with no approval waiting.
- [ ] `specs/bots.md`, `docs/plugins/BOTS.md` updated.
