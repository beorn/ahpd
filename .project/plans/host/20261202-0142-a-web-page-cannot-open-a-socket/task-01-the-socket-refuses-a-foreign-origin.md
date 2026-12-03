---
title: The socket refuses a foreign origin
status: done
depends: []
layer: "sdk listen"
refs:
  - "[code://packages/sdk/src/listen.ts#L301-L311](../../../../packages/sdk/src/listen.ts#L301-L311) - Bun"
  - "[code://packages/sdk/src/listen.ts#L401-L408](../../../../packages/sdk/src/listen.ts#L401-L408) - Deno"
  - "[code://packages/sdk/src/listen.ts#L487-L501](../../../../packages/sdk/src/listen.ts#L487-L501) - Node"
  - "[code://packages/server/src/http.ts#L92-L101](../../../../packages/server/src/http.ts#L92-L101) - the API's origin check"
---

## Objective

Each branch of `listen` answers 403 to an upgrade whose `Origin` is present and not on the allow list, before the token is read.

## Files

- `UPDATE: packages/sdk/src/types/listen.ts:217` - `ListenOptions.origins`, a list or a function of the bound port.
- `UPDATE: packages/sdk/src/listen.ts:301-311` - the Bun branch checks `Origin`.
- `UPDATE: packages/sdk/src/listen.ts:401-408` - the Deno branch checks it.
- `UPDATE: packages/sdk/src/listen.ts:487-501` - the Node branch checks it in `verifyClient`.
- `UPDATE: packages/sdk/test/listen.test.ts` - the cases in *Validation*.

## Steps

1. Add `origins` to `ListenOptions`, read once per request.
2. Use the loopback names at the bound port, over `http` and `https`, when the caller passes no `origins`.
3. Pass an upgrade with no `Origin` on to the door.
4. Refuse `Origin: null` and any origin not on the list with 403.
5. Write `@gate/ws-foreign-origin: this host does not answer a web page at <origin>` as the body.
6. Run the check in each branch before the door reads the token.

## Validation

- `listen.test.ts`, on Node: an upgrade from `http://evil.example` gets 403 with the text, with and without a token.
- `Origin: null` gets 403, and an upgrade with no `Origin` reaches the token check.
- A loopback origin at the bound port connects.
- The same three cases pass on Bun and Deno where the suite runs them.
- `node tools/test-run.mjs packages/sdk/test/listen.test.ts` passes.

## Resume

Done. `ListenOptions.origins` is a list or a function of the bound port. `listen` refuses a foreign `Origin` with 403 in all three branches, before the token. The tests cover the 403 text, `Origin: null`, no `Origin` reaching the door, the loopback default, and both forms.
