---
title: The opening answer's _meta is kept
status: todo
depends: []
layer: "agent-acp"
refs:
  - "[code://packages/agent-acp/src/session/opening.ts#L827-L886](../../../../packages/agent-acp/src/session/opening.ts#L827-L886) - the four opening answers"
  - "[code://packages/agent-acp/src/session.ts#L266-L299](../../../../packages/agent-acp/src/session.ts#L266-L299) - `sessionState`"
  - "[code://packages/agent-acp/src/session/opening.ts#L130](../../../../packages/agent-acp/src/session/opening.ts#L130) - a session action emitted from the opening"
---

## Objective

agent-acp keeps the `_meta` of the `session/new`, `session/load`, `session/resume` or `session/fork` answer that opened the conversation.
`sessionState()._meta` carries that map unchanged, and a newer opening answer replaces it.

## Files

- `UPDATE: packages/agent-acp/src/session/context.ts:65` - `openedMeta` on `SessionContext`, the opening answer's `_meta` or nothing.
- `UPDATE: packages/agent-acp/src/session/opening.ts:827-886` - read `_meta` from each of the four answers into `openedMeta`.
- `UPDATE: packages/agent-acp/src/session.ts:266-299` - `sessionState()` returns `_meta` built from `openedMeta`, set only when it has a key.
- `UPDATE: packages/agent-acp/test/fixtures/acp-server.mjs` - an option that puts a `_meta` map on the opening answers.
- `CREATE: packages/agent-acp/test/agent-acp-session-meta.test.ts` - the cases of this plan.
- `UPDATE: docs/plugins/PLUGINS.md:2586` - say that an ACP session's `_meta` carries the server's opening `_meta`.

## Steps

1. Add `openedMeta: Record<string, unknown> | undefined` to the context, `undefined` at the start.
2. After each of the four answers, set `openedMeta` to the answer's `_meta` object, or to `undefined`.
3. Emit `session/metaChanged` when `openedMeta` changes on a session that a client already reads.
4. Build `_meta` in `sessionState()` from `openedMeta`, and leave the key out when the map is empty.
5. Give the fixture an option that answers each opening call with a `_meta` map it names.
6. Add the docs sentence to the agent-acp section.

## Validation

- A server that answers `session/new` with `_meta: { 'example/resumed': true }` gives a session state with that key.
- A server that reopens the conversation with another `_meta` replaces the map, and a client gets `session/metaChanged`.
- A host key, such as `ahpd.pullRequests`, wins over the same key from the server.
- `node tools/test-run.mjs packages/agent-acp/test/agent-acp-session-meta.test.ts` passes.

## Resume
