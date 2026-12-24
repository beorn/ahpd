---
title: A spent key falls through - implemented
date: 2026-12-14
refs:
  - git://746d60ef2 - the merge of #741
---

A connector whose key has spent its credit does not end a call that another connector can serve.
The model gateway sends the call to the next candidate and rests the spent connector.
The Claude logins pool moves a turn that failed with `billing_error` to the next login, and rests the spent one.

## What was built

- [01 - The gateway falls through on a spent key](task-01-the-gateway-falls-through-on-a-spent-key.md).
- [02 - A spent Claude login is left for the next](task-02-a-spent-claude-login-is-left-for-the-next.md).
- [03 - The docs say a spent key falls through](task-03-the-docs-say-a-spent-key-falls-through.md).

## Verified

- CI on #741 passed its 18 checks, Windows included, and it merged as `746d60ef2`.
- Each task file says what its cases check.

## Departures from the plan

- none

## Left for later

- The Responses relay for `openai-responses` serves one connector and keeps its 502 for a spent key.
