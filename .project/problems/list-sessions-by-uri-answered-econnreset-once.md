---
title: list_sessions by URI answered ECONNRESET once
status: open
date: 2026-11-29
severity: minor
blocks: []
refs:
  - git://07a525a4f - main when the problem was seen
---

## Symptom

On 2026-11-29 at about 09:58 UTC, a Claude Code session called the host's MCP tool `list_sessions` with `session` set to a build session's URI.
The call failed with `ECONNRESET: The socket connection was closed unexpectedly`.
The call before it, `create_session`, had answered, and the session it made ran.
The next call, `list_sessions` with `agent` and `limit`, answered.
Softov had reconnected the MCP server in that Claude Code session a few minutes before.

## Cause

Not known.
The daemon ran in Softov's terminal, and `~/.config/ahpd/daemon.log` holds nothing after 2026-11-21, so no host log of the call was read.

## Impact

One tool call failed, and a retry by another form worked.
A client that does not retry reads the session as unreachable.

## Next

- If it happens again, read the daemon's own output at that time, and note the call before it and the connection's age.
