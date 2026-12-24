---
title: A bot reads media in a talk as the talk's owner
domain: bots
status: built
priority: high
created: 2026-12-23
revalidated: 2026-12-23
problems:
  - problems/a-plugin-turn-in-a-persons-session-acts-as-the-plugin.md
refs:
  - "[code://packages/sdk/src/host/tooling.ts#L2237-L2259](../../../../packages/sdk/src/host/tooling.ts#L2237-L2259) - `personOf`, which answers the plugin for a turn the plugin sent into a person's session"
  - "[code://packages/sdk/src/host/tooling.ts#L2261-L2283](../../../../packages/sdk/src/host/tooling.ts#L2261-L2283) - `readerOf`, the new check for a read"
  - "[code://packages/sdk/src/host/tooling.ts#L3196-L3223](../../../../packages/sdk/src/host/tooling.ts#L3196-L3223) - the read of a plugin's scheme from a tool call, which `ahp_resource` reaches"
  - "[code://packages/sdk/src/host/lifecycle.ts#L2931-L2932](../../../../packages/sdk/src/host/lifecycle.ts#L2931-L2932) - `forOwner`, the rule the turn's policy check already follows"
  - "[code://packages/messaging/src/media.ts#L149-L181](../../../../packages/messaging/src/media.ts#L149-L181) - the `messaging-media` provider, which has no `authorize`"
---

## Goal

A bot in a person's talk opens a WhatsApp audio or image that its owner may open.
Before this change, the read was refused as `plugin:bot`, which holds no `messaging-media:get`.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The facts were checked at `95bb0e663`.

### Runtime path

```
person's talk (owner user:<id> or root:<host>) -> bot plugin sends the Back turn as plugin:bot -> model calls ahp_resource -> tooling read -> personOf -> plugin:bot -> refused
```

### Gaps

- `personOf` answers the turn's sender when the session acts for nobody.
- A bot's Back turn in a person's talk is sent by `plugin:bot`.
- The policy check of the same turn uses the session's owner (`forOwner`), and the tool checks do not.
- The plan [a-blind-bot-sees-no-other-bot](../20261222-0336-a-blind-bot-sees-no-other-bot/plan.md) assumes the Back in a person's talk acts as the person.

## Answers

| What | Source | Task |
| --- | --- | --- |
| Only a read of a plugin's scheme is checked as the session's owner; every other check of the turn stays the plugin's | Softov, 2026-12-23: "I think I got for B with a spec or decision for latter conference?" | 01 |
| Whether the whole turn acts as the owner, with or without a seat limit, waits | Softov, 2026-12-23, same message; see [the problem](../../../problems/a-plugin-turn-in-a-persons-session-acts-as-the-plugin.md) | - |
| A plugin's read in a session it owns stays the plugin's | (defaulted: as `forOwner` reads it) | 01 |
| A root owner reads with no check, as a root turn does | (defaulted: as `personOf` answers a root sender) | 01 |
| An owner this process has not met reads nothing | (defaulted: as `personOf` answers an unknown person) | 01 |

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - a-plugin-turn-reads-as-owner](task-01-a-plugin-turn-reads-as-owner.md) | done | - |

## Risks and tradeoffs

- The bot reads every plugin scheme its owner may read. - Option D in the problem file reads only the media of a visible conversation.
- Every plugin that sends into a person's session reads as that person. - The turn's policy check already uses that rule.

## Resume state

- **Done so far:** task 01, 2026-12-23; see [implemented.md](implemented.md).
- **Next action:** Softov's review, then the problem file.
- **Open questions:** whether the whole turn acts as the owner; see the problem file.
- **Watch out for:** `mayDo`, `mayOpen` and `agents` still ask `personOf`, on purpose.

## Final verification checklist

- [ ] On a live daemon, a bot in a root talk opens a `messaging-media://` audio.
