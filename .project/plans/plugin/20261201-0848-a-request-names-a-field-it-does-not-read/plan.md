---
title: A request names a field it does not read
domain: plugin
status: planned
priority: high
created: 2026-12-01
revalidated: 2026-12-01
refs:
  - https://github.com/ahpio/ahpd/issues/287#issuecomment-7305805161 - the reply to beorn that says `startSession` will refuse an unknown field
  - "[code://packages/sdk/src/plugins/validate.ts#L598-L676](../../../../packages/sdk/src/plugins/validate.ts#L598-L676) - `checkSessionRequest` reads its known fields and drops the rest"
  - "[code://packages/sdk/src/plugins/validate.ts#L691-L741](../../../../packages/sdk/src/plugins/validate.ts#L691-L741) - `checkChatRequest` drops the rest the same way"
  - "[code://packages/sdk/src/plugins/validate.ts#L37-L38](../../../../packages/sdk/src/plugins/validate.ts#L37-L38) - `miss`, the form of every refusal there"
  - "[code://packages/sdk/src/types/plugin.ts#L97-L176](../../../../packages/sdk/src/types/plugin.ts#L97-L176) - `SessionRequest`, the fields a session request has"
  - "[code://packages/sdk/src/types/plugin.ts#L178-L224](../../../../packages/sdk/src/types/plugin.ts#L178-L224) - `ChatRequest`, the fields a chat request has"
  - "[code://packages/bot/src/wake.ts#L508-L514](../../../../packages/bot/src/wake.ts#L508-L514) - the one first-party `startChat` call"
---

## Goal

A plugin that passes `startSession` or `startChat` a field the request does not have is refused, and the refusal names the field.
Before, the field was dropped with no word: beorn passed `resume` and got a second session.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The facts were checked at `3f3f4f80a`.

### Gaps

- `checkSessionRequest` reads `owner`, `provider`, `workingDirectory`, `trusted`, `userSettings`, `config`, `model`, `title`, `instructions`, `tools` and `prompt`. It drops any other key.
- `checkChatRequest` reads `provider`, `model`, `config`, `title`, `prompt`, `origin`, `interactivity` and `tools`. It drops any other key.
- No first-party plugin calls `startSession`. The bot's one `startChat` call sends only fields `ChatRequest` has.

## Answers

| What | Source | Task |
| --- | --- | --- |
| Refuse an unknown field of `startSession`, and name it, for 0.16.0 | Softov, 2026-12-01: "Plan it for 0.16.0" | 01 |
| `startChat` gets the same check | (defaulted: the same boundary drops fields the same way) | 01 |
| The refusal lists the fields the request has | (defaulted: `miss` says what a member must be) | 01 |

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - an-unknown-field-is-refused](task-01-an-unknown-field-is-refused.md) | implemented | - |

## Risks and tradeoffs

- A third-party plugin that sends an extra field today is refused after the update. The 0.16.0 notes say this under Upgrading.

## Resume state

- **Done so far:** task 01. `checkSessionRequest` and `checkChatRequest` refuse a key their request type does not have, and the message names the key and the fields the request has. Tests, `PLUGINS.md` and the 0.16.0 notes are updated.
- **Next action:** none; the plan is implemented, ready for review.
- **Open questions:** none.
- **Watch out for:** the 0.16.0 notes change lands on top of #559, which is already merged at `eb3d1b00b`.

## Final verification checklist

- [x] `startSession` with `resume` is refused, and the message names `resume`.
- [x] `startChat` with an unknown field is refused the same way.
- [x] Every field each request has still passes.
- [x] The 0.16.0 notes and `PLUGINS.md` say it.
