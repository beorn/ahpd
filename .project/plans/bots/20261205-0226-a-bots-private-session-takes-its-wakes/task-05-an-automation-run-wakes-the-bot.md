---
title: An automation's run wakes the bot
status: done
depends:
  - task-01-each-bot-has-one-private-session.md
  - task-02-wake-templates-ship-as-defaults.md
layer: "packages/sdk, packages/bot"
refs:
  - "[code://packages/sdk/src/host/automations.ts#L1146-L1157](../../../../packages/sdk/src/host/automations.ts#L1146-L1157) - `beginAutomation`, where a `chat` target goes to `beginInChat`"
  - "[code://packages/sdk/src/host/automations.ts#L1109](../../../../packages/sdk/src/host/automations.ts#L1109) - `beginInChat`, a run sent into a chat that exists"
  - "[code://packages/sdk/src/types/agent.ts#L1130-L1144](../../../../packages/sdk/src/types/agent.ts#L1130-L1144) - `placeSession`, the shape the new agent question copies"
  - "[code://packages/sdk/src/types/automations.ts#L139-L218](../../../../packages/sdk/src/types/automations.ts#L139-L218) - `StartSession`, what a run is started with"
  - "[code://packages/bot/src/chat.ts#L572](../../../../packages/bot/src/chat.ts#L572) - `botChatAgent`, which answers the question for a bot"
---

## Objective

An automation whose session template names the `bot-chat` agent and a bot sends each run into that bot's private session, and makes no session. The run's message reaches the Back filled into `wake-automation.md`.

## Files

- `UPDATE: packages/sdk/src/types/agent.ts:1130-1144` - an optional `Agent.runsIn(settings)`, which answers a session and a chat the agent already has.
- `UPDATE: packages/sdk/src/host/automations.ts:1146-1157` - ask the template's agent before a run makes a session, and send the run with `beginInChat` where it answers.
- `UPDATE: packages/bot/src/chat.ts:572` - `runsIn` on `bot-chat`: the private session's Front for the bot the settings name.
- `UPDATE: packages/bot/src/wake.ts` - fill `wake-automation.md` for a message whose origin is an automation's run.
- `CREATE: packages/sdk/test/automation-runs-in.test.ts` - the cases of a run an agent sends into its own session.
- `UPDATE: packages/bot/test/bot-private.test.ts` - the cases of an automation's run on a bot.

## Steps

1. Add `runsIn` to `Agent`, optional, with a TSDoc comment, asked only for an automation's run.
2. In `beginAutomation`, ask it where the run's target is `newSession` and its template names that agent.
3. Send the run with `beginInChat` where the agent answers, so the run makes no session.
4. Keep the checks a run makes today: the owner's grant on the agent, and the run's own record.
5. Answer `runsIn` in the bot plugin with the bot's private session, made where it is not there yet.
6. Fill `wake-automation.md` with the automation, its event, the time and the run's text.

## Validation

- `packages/sdk/test/automation-runs-in.test.ts`: a run whose agent answers goes into that chat and makes no session.
- Cases: an agent with no `runsIn` makes a session as today; a `chat` target still wins.
- `packages/bot/test/bot-private.test.ts`: two runs on `bot-chat` with Ello both reach Ello's private session.
- `node tools/test-run.mjs packages/sdk` and `packages/bot` pass.

## Resume

- `Agent.runsIn(settings, run)` is told the automation, the run's text and its event, and answers a session, a chat and the text to send there.
- `beginAutomation` asks it for a `newSession` target whose template names the agent. It checks the owner's use of the agent, and sends the run with `beginInChat`.
- `beginInChat` lets the owner a session acts for count as its owner. Another person's automation is refused, as a `chat` target into their session is.
- `StartSession.event` carries the event's title from an event wake, so `{{event}}` has a value. A clock or a person fills it with "its schedule or a person".
- The bot fills `wake-automation.md` in its `runsIn`, so `wake.ts` needs no change for this task.
- The run's message is the filled template, and the wake puts its usual context block in front of it in the Back.

