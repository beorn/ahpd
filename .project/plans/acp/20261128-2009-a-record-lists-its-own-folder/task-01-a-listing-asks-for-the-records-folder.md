---
title: A listing asks for the record's folder
status: done
depends: []
layer: "agent-acp"
refs:
  - "[code://packages/agent-acp/src/catalog.ts#L760-L790](../../../../packages/agent-acp/src/catalog.ts#L760-L790) - the listing"
---

## Objective

A record's listing names its folder, and `find` lists a session's recorded folder when it is another one.

## Files

- `UPDATE: packages/agent-acp/src/catalog.ts:760-790` - `session/list` carries the record's absolute `cwd`.
- `UPDATE: packages/agent-acp/src/agent.ts` - `find` passes the session's recorded folder.
- `UPDATE: packages/agent-acp/test/agent-acp-catalog.test.ts` - two records on one store, each with its own folder.
- `UPDATE: docs/updates/v0_16.md` - one line in the rc.2 section, under the heading of its area.

## Steps

1. Pass `cwd` to `session/list` when the record's folder is absolute and the server runs on this host.
2. Take the session's recorded folder in `find`.
3. List that folder on the same server when the row is not in the record's listing.
4. Write the test: two records share one store, and each thread goes to the record of its folder.
5. Check that a session recorded in a third folder is still found.
6. Add the release note.

## Validation

- `agent-acp-catalog.test.ts`: each thread lists under its own record, and `find` returns a worktree session.
- The agent-acp suite passes.

## Resume

- `catalogueOf` asks this host's server for the record's folder when the folder is absolute, and a machine's server for every session.
- `find` takes the folder the host recorded, and lists it on the same server when the record's own listing does not hold the session.
- The listings of one recorded folder are shared the same way as the record's own find listing.
- The fixture takes its sessions from `ACP_LISTED`, so a case puts them in folders of its own.
- The release note was not written: the coordinator said to skip it.
