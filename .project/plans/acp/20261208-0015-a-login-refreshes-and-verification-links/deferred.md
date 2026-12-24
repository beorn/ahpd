---
title: A login reads the agent again, and a verification shows on its row - deferred
date: 2026-12-08
---

These wait on ahpw, which draws what the host sends, or on the next plan.

| What | Why it waits | Where it goes |
| --- | --- | --- |
| ahpw keeps the sign-in box inline in the agent's page, with no floating dialog: the "Open sign-in page" button, the code field and the progress of the [login plan's deferred rows](../20261207-1713-an-agent-signs-in-with-a-link/deferred.md) | Softov, 2026-12-08: "Keep it inline" | ahpw, `src/resources/agents/` |
| ahpw draws an alert's action from `alert.operation`: a button labelled with that operation's `label` from the channel's `operations`, shown only while the row's `operations` holds that id; for the `verify` alert the label is "Open verification page" | ahpw is another repository, built after the host side | ahpw, `src/resources/agents/` |
| ahpw runs the button with `x-ahpd/invokeOperation` `{ channel: "x-ahpd-agents://", operationId: "verify", target: { id } }`; the answer is `{ verified: false, link, row }`, `{ verified: true, row }`, or `{ verified: false, row }` with no link; it opens `link` in the person's own browser, never in the host, only when its scheme is `https:`, and never keeps it | the same | ahpw, `src/resources/agents/` |
| ahpw shows a refusal of `verify` (no `config:change`) as the alert with no button, which is what a reader without the grant sees before asking | the same | ahpw, `src/resources/agents/` |
| ahpw draws a turn's `chat/error` whose `error._meta["x-ahpd.link"]` is an `https:` string as the error's message plus an "Open verification page" link that opens it in the person's browser; `errorType` is `authRequired` | the same | ahpw, the chat's error part |
| ahpw redraws the agent's page from `root/agentsChanged` (the models and the account) and from the `x-ahpd-agents://` row (its state, its alerts and its operations), so a login that ends well shows the models and the state with no reload | the same | ahpw, `src/resources/agents/` |
| The next acp plan: the check that finds an agent's program also runs ACP `initialize` once and keeps the agent's info (its version, capabilities, `authMethods`), shown with its usage and account as an agent view like Claude's; and the row says which of usage and models each agent supports, and how | Softov, 2026-12-08: "Finish this, then the view", and "a session with /usage can retrieve the first models also? also something to flag the support for /usage and to retrieve models or not and how, in the row ... initialize already tell about a lot of things, like version, capabilities/clientCapabilities, info/clientInfo, authMethods. This information about the initialization, is good to retrieve at the same time we see if command is executable. we do initialize, retrieve some info to show onto the agent. as view, and data, like we do for claude. put usage, and other info about the acp agent." | unplanned, the next acp plan after this one |
