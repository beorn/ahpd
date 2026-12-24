---
title: An agent shows what initialize says - deferred
date: 2026-12-08
---

ahpw needs no change: it draws the record's `main` view as the host sends it, with kinds it already draws. These wait on a later plan.

| What | Why it waits | Where it goes |
| --- | --- | --- |
| A `models` value that says a row's agent names no models at all | no shipped row needs it, and every ACP server may name models on `session/new`, so absent means "from a session" | unplanned, the first row whose agent names none |
| The facts kept across a restart | they are in memory, as the sign-in state is, and the probe at a start reads them again | unplanned, with the sign-in state the [#713 deferred rows](../20261208-0321-an-agent-says-its-sign-in-state/deferred.md) name |
| What an `acp-login` connector's own profile says on `initialize`, its account and its usage on the agent's view | a connector's profile is deferred by [the login plan](../20261207-1713-an-agent-signs-in-with-a-link/deferred.md); a connector's own view already shows its plan and windows | unplanned, an acp plan after this one |
| A session's own handshake refreshing the kept answer | the probe is the one read, and a session in a machine or on a connector runs another program or profile | unplanned |
| ahpw drawing the view's `program` data as a richer page, such as icons for the capabilities | the drawn lines already show every fact, and `program` is there for a client that wants the data | ahpw, `src/resources/agents/`, if Softov asks |
