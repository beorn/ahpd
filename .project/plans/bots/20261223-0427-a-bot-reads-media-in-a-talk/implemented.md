---
title: A bot reads media in a talk as the talk's owner - implemented
date: 2026-12-23
refs:
  - git://95bb0e663
  - "[code://packages/sdk/src/host/tooling.ts](../../../../packages/sdk/src/host/tooling.ts)"
---

A bot in a person's talk opens `messaging-media://` and every other plugin scheme the talk's owner may read.

## What was built

- [`code://packages/sdk/src/host/tooling.ts`](../../../../packages/sdk/src/host/tooling.ts) - `readerOf`, asked by the scheme read of a tool call.
- [`code://packages/sdk/test/plugin-turn-reads-as-owner.test.ts`](../../../../packages/sdk/test/plugin-turn-reads-as-owner.test.ts) - three cases.

## Verified

- The new test file passes 4 of 4; the two read cases fail without the change, and the binary case checks the decoded bytes.

## Departures from the plan

- `ahp_resource` returns a binary resource as base64. - It decoded the bytes as UTF-8 and broke every voice note.

## Left for later

- Whether the whole turn acts as the owner - see [deferred.md](deferred.md).
