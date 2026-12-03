---
title: ACP opens a new conversation when the host's id names none
status: done
depends: [task-02-the-native-id-is-kept-when-named.md]
layer: "agent-acp"
refs:
  - "[code://packages/agent-acp/src/session/opening.ts#L799-L886](../../../../packages/agent-acp/src/session/opening.ts#L799-L886) - the load, resume and `session/new` branches"
  - "[code://packages/agent-acp/src/catalog.ts#L616-L619](../../../../packages/agent-acp/src/catalog.ts#L616-L619) - the -32002 check to reuse"
  - "[code://packages/agent-acp/test/fixtures/acp-server.mjs#L2124-L2160](../../../../packages/agent-acp/test/fixtures/acp-server.mjs#L2124-L2160) - `--load-missing`; `session/resume` needs the same flag"
  - "[code://docs/sdk/SESSIONS.md#L26](../../../../docs/sdk/SESSIONS.md#L26) - the paragraph on a server that assigns its own conversation id"
---

## Objective

An ACP session whose `start.resume` equals the host session id, and which the server answers with -32002, opens a new conversation with `session/new`.
The host's turns stay on screen, and task 02 writes the new id to the row.
A -32002 for any other id fails as it does today.

## Files

- `UPDATE: packages/agent-acp/src/session/opening.ts:839-886` - on -32002 from the load or the resume of the host session id, run the `session/new` branch.
- `UPDATE: packages/agent-acp/test/fixtures/acp-server.mjs:2153-2160` - add `--resume-missing`, which answers -32002 to `session/resume`.
- `UPDATE: packages/agent-acp/test/agent-acp.test.ts` - add the cases in *Validation*.
- `UPDATE: docs/sdk/SESSIONS.md:26` - add one sentence on the new conversation for a record that holds the host session id.

## Steps

1. Move the `session/new` branch of `opening.ts` into a local function, so that two places can call it.
2. Catch the error of the load or the resume, and read its code as `catalog.ts` does.
3. When the code is -32002, `died` is false, and `reopen` equals `idOf(start.uri)`, log one warning and call the `session/new` function.
4. Rethrow every other error as it is.
5. Add `--resume-missing` to the fake server.
6. Write the tests in *Validation*.
7. Add the sentence to `docs/sdk/SESSIONS.md` on the line that holds the paragraph.

## Validation

- `packages/agent-acp/test/agent-acp.test.ts`: on a `--load-missing` server, a resume of the host session id runs the turn on a new conversation. `agentId()` answers the new id.
- `packages/agent-acp/test/agent-acp.test.ts`: the same with a seed on a `--resume-missing` server.
- `packages/agent-acp/test/agent-acp.test.ts`: a resume of another id on a `--load-missing` server still fails with the server's error.
- `pnpm test packages/agent-acp/test` passes.

## Resume

The `session/new` branch of `opening.ts` is now `startConversation()`, which answers the id the server started.
The load or the resume is wrapped, and its failure read with `NOT_FOUND`, which is `RequestError.resourceNotFound().code` read off the SDK as `AUTH_REQUIRED` is.
A -32002 with `died` false and `reopen` equal to `idOf(start.uri)` logs one warning and opens a new conversation; every other failure is rethrown as it was.
`ctx.acpSessionId` takes the new id from the function's answer, so the record `watchSession` makes and `agentId()` both name the new conversation.

The fake server has `--resume-missing`, answering -32002 to `session/resume` as `--load-missing` does to `session/load`.
Three cases are in `agent-acp.test.ts`, as the task named: a `--load-missing` load of the host id, a `--resume-missing` resume with a seed, and another id on a `--load-missing` server that still ends in `chat/error` with the server's words.
The file passes 11/11 and the catalogue file, which covers the same opening path, passes 133/133.
`pnpm exec tsc -p tsconfig.json --noEmit` and `pnpm boundary` are clean.

The paragraph in `docs/sdk/SESSIONS.md` gained one sentence about a record that still holds the host's session id, and `docs/updates/v0_17.md` has the release note for the fix under Sessions and chats.

