---
title: A token reaches a server that did not ask - implemented
date: 2026-12-01
refs:
  - git://f5781cd73 - the commit the plan was built from
  - "[code://packages/agent-claude/src/session/servers.ts](../../../../packages/agent-claude/src/session/servers.ts)"
  - "[code://packages/agent-claude/src/session/clienttools.ts](../../../../packages/agent-claude/src/session/clienttools.ts)"
---

A client's token aimed at one MCP server of a Claude session now reaches that server whether or not it asked for a sign-in. That includes a server that answered its connect with 200 and one never signed in before. A token that arrives before the CLI starts is kept, so the CLI starts with the header.

## What was built

- [`code://packages/agent-claude/src/session/servers.ts#L821-L885`](../../../../packages/agent-claude/src/session/servers.ts#L821-L885) - `authenticated` finds a named server by `serverNamed` alone and takes its token whatever the server's state or the token's resource.
- [`code://packages/agent-claude/src/session/servers.ts#L821-L885`](../../../../packages/agent-claude/src/session/servers.ts#L821-L885) - A named server is kept in `signedIn` under the token's resource, and with no `ctx.query` the header goes into `ctx.mcpServers`.
- [`code://packages/agent-claude/src/session/servers.ts#L551-L597`](../../../../packages/agent-claude/src/session/servers.ts#L551-L597) - `provisionalCustomizations` lists the servers of `ctx.mcpServers` the disk scan does not name, each as `stopped` under the id the CLI later reports.
- [`code://packages/agent-claude/src/session/clienttools.ts#L591-L606`](../../../../packages/agent-claude/src/session/clienttools.ts#L591-L606) - `declaring` copies `ctx.mcpServers` at the call, so a token's header survives a re-declare.

## Verified

- Sign-in suite: 7 passed. New cases cover a server connected without asking, its renewal and expiry, and a token sent before the CLI starts.
- First-send suite: 10 passed. A record-declared server is listed `stopped` before the CLI starts and keeps the same id after.
- Full `packages/agent-claude` suite: 76 files and 759 tests passed.
- `packages/sdk/test/authenticate-target.test.ts`: 13 passed, including a target for a record-declared server before its CLI starts.
- Six more SDK suites passed through the queue: authenticate-watching 6, automation-mcp-sign-in 5, machine-needs 15, nested-proxy 75, and toolauth 5.
- Typecheck is clean under its lock.

## Departures from the plan

- Task 03 step 3 asked for a client-tools change so a re-declare keeps a token's header. `declaring` already copies `ctx.mcpServers` on every call, so no behavior change was needed. The new sign-in test announces a client tool before the first send and finds the header on the CLI's options. A comment now states the invariant.
- Task 03 steps 1 and 2 were built with task 01's rewrite of `authenticated`, because the no-query case lives in the same function. The task order still held for the tests and the record.
- Two cases in `packages/sdk/test/authenticate-target.test.ts` asserted the old resource-mismatch refusal the plan removes. One now expects the named server to take a token of another resource and the servers beside it not to. The other forces the backend's `expired` to answer false, so the host's own expiry fallback is still what it tests.

## Left for later

- None.
