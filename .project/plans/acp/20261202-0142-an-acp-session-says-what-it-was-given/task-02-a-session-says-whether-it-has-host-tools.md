---
title: A session says whether it has host tools
status: todo
depends: [task-01-the-opening-answers-meta-is-kept.md]
layer: "agent-acp"
refs:
  - "[code://packages/agent-acp/src/session/opening.ts#L310-L403](../../../../packages/agent-acp/src/session/opening.ts#L310-L403) - `serversFor`"
  - "[code://packages/agent-acp/src/session/opening.ts#L770-L781](../../../../packages/agent-acp/src/session/opening.ts#L770-L781) - its call"
  - git://8d79ff977 - beorn's reasons
  - "git://923c7472e - beorn's log line for a session that declared tools"
---

## Objective

The session's `_meta` carries `ahpd.hostTools`: `{ available: true }`, or `{ available: false, reason }` with the reason `serversFor` decided on.
A host with no tools server sets no key.
The host log says each reason once for a session whose client declared tools.

## Files

- `UPDATE: packages/agent-acp/src/session/opening.ts:310-403` - `serversFor` reports its host tools answer through a callback, at each return.
- `UPDATE: packages/agent-acp/src/session/opening.ts:770-781` - keep the answer on the context.
- `UPDATE: packages/agent-acp/src/session/context.ts:65` - `hostTools` on `SessionContext`.
- `UPDATE: packages/agent-acp/src/session.ts:266-299` - `sessionState()._meta` carries `ahpd.hostTools` over the opening map.
- `UPDATE: packages/agent-acp/test/agent-acp-session-meta.test.ts` - the host tools cases.
- `UPDATE: docs/plugins/PLUGINS.md:2586` - name `ahpd.hostTools` and its reasons.

## Steps

1. Add a callback to `serversFor` that takes `{ available: true }` or `{ available: false, reason }`.
2. Give it no answer when the host has no `start.toolsServer`, so the session sets no key.
3. For `hostTools: false`, give it `Host tools are turned off for this agent.`
4. For a server that takes no HTTP server, give it "This ACP server takes no MCP server over HTTP."
5. For an `own()` that answers nothing, give it "The host opened no tools endpoint for this session."
6. For a machine that cannot reach the daemon, give it `computer://${machine} cannot reach the host's tools.`
7. Give it `{ available: true }` where `serversFor` adds the host's tools.
8. Log each `available: false` reason once for a session with `start.tools`, and name the number of tools.
9. Put the answer on `sessionState()._meta` as `ahpd.hostTools`, over the opening map.

## Validation

- A session with `hostTools: false` carries `{ available: false, reason: "Host tools are turned off for this agent." }`.
- A session whose server takes no HTTP server carries that reason.
- A session that gets the host's tools carries `{ available: true }`.
- A host with no tools server sets no `ahpd.hostTools`.
- A session whose client declared two tools with `hostTools: false` logs one line naming 2 tools.
- `node tools/test-run.mjs packages/agent-acp/test/agent-acp-session-meta.test.ts packages/agent-acp/test/agent-acp-catalog.test.ts` passes.

## Resume
