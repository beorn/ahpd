---
title: A bot's private session takes its wakes - implemented
date: 2026-12-11
refs:
  - git://06fc7c923 - the merge of #694
  - "[code://packages/bot/src/private.ts](../../../../packages/bot/src/private.ts) - one private session for each bot, made at its first wake"
  - "[code://packages/sdk/src/host/owners.ts](../../../../packages/sdk/src/host/owners.ts) - `actingOwner` and `ownsOrActsFor`, the owner a plugin's session acts for"
---

Each bot now has one private session of its own. The bot plugin makes it at the first wake that has no person's talk to go to. The session acts for the bot's owner, and its turns are checked as that owner. The owner lists it, answers its approvals and hears it on their push devices. A session that a Back started wakes that Back when it goes quiet or ends. An automation on `bot-chat` sends each run into the bot's private session. The wake texts are templates a person can edit, and a bot names the opt-in tools its Backs may use.

## What was built

- [`code://packages/bot/src/private.ts#L63-L140`](../../../../packages/bot/src/private.ts#L63-L140) - `privateSessions`: the row `bots/<slug>/private`, the session made with `ahpd.actsFor`, and a wake sent as a queued message.
- [`code://packages/sdk/src/sessions/actsfor.ts#L10`](../../../../packages/sdk/src/sessions/actsfor.ts#L10) - `ACTS_FOR_META`, read in `createSession` at [`sessionmethods.ts#L1515-L1539`](../../../../packages/sdk/src/host/sessionmethods.ts#L1515-L1539) from a plugin's own connection only.
- [`code://packages/sdk/src/host/owners.ts#L135-L172`](../../../../packages/sdk/src/host/owners.ts#L135-L172) - `actingOwner`, `ownerOrActsFor` and `ownsOrActsFor`, which the session list, the gates, approvals and push read.
- [`code://packages/sdk/src/types/plugin.ts#L1407`](../../../../packages/sdk/src/types/plugin.ts#L1407) - `PluginHost.sessionActsFor`, which push reads at [`push/src/plugin.ts#L261`](../../../../packages/push/src/plugin.ts#L261).
- [`code://packages/sdk/src/types/events.ts#L421-L433`](../../../../packages/sdk/src/types/events.ts#L421-L433) - `ChildFinishedEvent`, fired on the parent at [`sessionevents.ts#L187-L214`](../../../../packages/sdk/src/host/sessionevents.ts#L187-L214).
- [`code://packages/sdk/src/types/agent.ts#L1231`](../../../../packages/sdk/src/types/agent.ts#L1231) - `Agent.runsIn`, which `beginAutomation` asks at [`automations.ts#L1169-L1170`](../../../../packages/sdk/src/host/automations.ts#L1169-L1170).
- [`code://packages/bot/src/template.ts#L128-L219`](../../../../packages/bot/src/template.ts#L128-L219) - the shipped wake templates, `wakeTemplate` and `wakeFilled`.
- [`code://packages/bot/src/record.ts#L62-L68`](../../../../packages/bot/src/record.ts#L62-L68) - `BOT_TOOLS`, the four opt-in tools a bot may name in `tools`.
- `docs/plugins/BOTS.md`, `docs/plugins/PLUGINS.md`, `docs/sdk/AGENT.md`, `.project/specs/bots.md`, `00-bots.md` and `docs/updates/v0_17.md` - the private session, the templates, `tools`, `ahpd.actsFor`, `runsIn` and the release notes.

## Verified

- Accepted as built by Softov on 2026-12-11.
- PR #694, merged 2026-12-06; all 18 CI checks passed.
- `packages/bot/test/bot-private.test.ts`, 11 cases: one session for each bot, its owner, its title, and a second wake into it.
- `packages/bot/test/bot-wake.test.ts`, 46 cases, among them the wake of a Back by a finished session, and no `auto` for a Back nobody watches.
- `packages/bot/test/bot-folder.test.ts`, 11 cases, among them the wake templates written beside `AGENTS.md`.
- `packages/sdk/test/plugin-session-acts-for.test.ts`, 8 cases, and `packages/sdk/test/plugin-session-owner-sees.test.ts`, 2 cases: a session that acts for an owner, and what that owner sees and answers.
- `packages/sdk/test/plugin-events-child.test.ts`, 5 cases: `child_finished` on a live and a woken parent.
- `packages/sdk/test/automation-runs-in.test.ts`, 4 cases: a run sent into the session `runsIn` names, and another person's refused.
- `packages/push/test/plugin.test.ts`: push tells the owner the session acts for.

## Departures from the plan

- `child_finished` names the chat that started the child, the child's title and whether it ended. A plugin cannot read a child that is not its own.
- `Start.owner` stays the session's own owner, because `talkFor` tells a plugin's session from a person's talk by it.
- Step 1 of task 08 was built with task 01, because task 01's validation needed it.
- The bot fills `wake-automation.md` in its `runsIn`, so `wake.ts` needed no change for task 05.

## Left for later

- none
