---
title: An agent says its sign-in state - deferred
date: 2026-12-08
---

These wait on ahpw, which draws what the host sends, or on a later acp plan.

| What | Why it waits | Where it goes |
| --- | --- | --- |
| ahpw reads `signIn` on an `x-ahpd-agents://` row: `'required' \| 'verify' \| 'ready'`, or no `signIn` key while nothing is known. Only a row whose shipped row names a sign-in carries it. No other key of the row changes shape | ahpw is another repository, built beside this change against this shape | ahpw, `src/resources/agents/` |
| ahpw draws `login` as the agent's main action, "Log in", only while `signIn` is `required` or absent, and only while the row's `operations` holds `login` | Softov, 2026-12-08: "One by state, re-login in menu" | ahpw, `src/resources/agents/` |
| ahpw draws `login` as "Sign in again" in the row's menu while `signIn` is `verify` or `ready`, and only while `operations` holds `login`; it runs the same operation, with its `confirmation` | the same | ahpw, `src/resources/agents/` |
| ahpw draws "Open verification page", the `verify` alert's action, as the main action while `signIn` is `verify`; the row's `operations` holds `verify` only then, so the alert's button follows `operations` as the [verification plan's deferred rows](../20261208-0015-a-login-refreshes-and-verification-links/deferred.md) say | the same | ahpw, `src/resources/agents/` |
| ahpw draws no sign-in action as the main one while `signIn` is `ready`, and redraws from each row it is sent, since a turn, a read or a sign-in moves `signIn` with no request of the client's | the same | ahpw, `src/resources/agents/` |
| A sign-in state for an `acp-login` connector's own profile | a connector's profile is deferred by [the login plan](../20261207-1713-an-agent-signs-in-with-a-link/deferred.md) | unplanned, an acp plan after this one |
| A sign-in state kept across a restart | the state is in memory, and the probe at a start reads it again for a row that names a verification read | unplanned |
