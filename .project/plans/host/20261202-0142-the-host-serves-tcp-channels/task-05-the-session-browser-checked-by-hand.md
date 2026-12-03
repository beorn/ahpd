---
title: The session browser is checked by hand
status: done
depends: [task-02-tcp-data-flows-both-ways.md, task-03-tcp-connect-is-a-grant.md, task-04-tcp-connections-are-capped.md]
layer: "docs"
refs:
  - "[code://docs/sdk/AHP.md#L18-L19](../../../../docs/sdk/AHP.md#L18-L19) - says the TCP channel is not served"
  - "[code://UPSTREAM.md#L126](../../../../UPSTREAM.md#L126) - Pass 7"
  - "[code://.project/plans/container/02-vscode-offers-our-dev-container/task-01-the-tunnel-route-tried-by-hand.md](../../container/02-vscode-offers-our-dev-container/task-01-the-tunnel-route-tried-by-hand.md) - the route a relayed dev container needs"
---

## Objective

The docs say ahpd serves the TCP channel, and a pending file holds the hand check with a 1.148 session browser.

## Files

- `UPDATE: docs/sdk/AHP.md:18-19` - the TCP channel is served, with its grant, its limits and where a destination resolves.
- `UPDATE: UPSTREAM.md:126` - the line that says it is not served.
- `CREATE: .project/pending/tcp-channel-checks.md` - the hand check.

## Steps

1. Write the docs line: a destination resolves on the serving host's network, in the container for a relayed dev container.
2. Write the pending file's first step: the session browser opens `localhost:<port>` of a dev server on the host.
3. Write a second step: the same in a relayed dev container, with the dev server inside it.
4. Say in each step to stop and ask Softov when the window does not use the host's network.
5. Update the line in `UPSTREAM.md`.

## Validation

- The pending file exists, and each step has a pass and a fail.
- Every link in the changed docs resolves.

## Resume

`docs/sdk/AHP.md` no longer says the TCP channel is not served. The sentence now says `createTcpConnection` opens a socket on the serving host's network under `tcp:connect`, that the bytes go both ways on a windowed `ahp-tcp:` channel, that a destination resolves where the host serves it - in the container, for a relayed dev container - and that the three root limits bound a host, with a link to the root config section of `HOST.md`. `UPSTREAM.md`'s windowed-delivery bullet under Pass 7 says the TCP channel is served too, with the same grant, window and limits. The only link added is `HOST.md#root-config`, whose heading is in that file; the pending file's frontmatter names this plan.

`.project/pending/tcp-channel-checks.md` is the hand check. It sets up a 1.148 window against this daemon, has a server on the ahpd host answer `localhost:8765` in the session browser, then has a server inside a relayed dev container answer the same address through the nested host. Each section states its pass and its fail, and each fail says to stop and ask Softov rather than serve on another interface, use the window's machine or change the destination. It closes with the log lines to copy and what to reply. The run itself is Softov's, and is still pending; nothing here was run.

