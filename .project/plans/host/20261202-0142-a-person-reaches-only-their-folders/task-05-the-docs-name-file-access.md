---
title: The docs name file access
status: done
depends: [task-04-a-named-path-stays-in-its-folders.md]
layer: "docs"
refs:
  - "[code://docs/sdk/RESOURCES.md#L21](../../../../docs/sdk/RESOURCES.md#L21) - the whole filesystem, as the docs say today"
  - "[code://packages/sdk/src/resources/resources.ts#L9-L22](../../../../packages/sdk/src/resources/resources.ts#L9-L22) - the store's header comment"
---

## Objective

The docs and the store's comment say what `full` and `controlled` reach, and what they do not bound.

## Files

- `UPDATE: docs/sdk/RESOURCES.md:21` - the two values and the default.
- `UPDATE: docs/server/USERS.md` - `folders` on each record and `paths` for everyone.
- `UPDATE: packages/sdk/src/resources/resources.ts:9-22` - the comment names the host's check.

## Steps

1. Say that `controlled` is the default on a host with a users file.
2. List what a person reaches: `paths` and the `folders` of their records.
3. List the commands the rule holds, and the way-down listing of a parent.
4. Say that root, plugins and a host with no users file reach the whole disk.
5. Say that a shell or an agent reads what the daemon's user can.

## Validation

- Every relative link in the two docs resolves.

## Resume

Steps 1 to 5 were written on 2026-12-02. `docs/sdk/RESOURCES.md`'s "What `file:` serves" now names `fileAccess`, `controlled` as the default on a host with a users file, the folders a person reaches, each `file:` command the rule holds, the named paths outside them, the way-down listing and resolution of a parent, the exemptions, and what a shell or agent can still read. Its configuration table's `paths` row says each entry is one of the person's folders rather than that a client reads anywhere. `docs/server/USERS.md` has a "What a person reaches" section with the record shape and the same rule. The header of `resources.ts` says the store serves all of it and the host is what bounds a connection. Every relative link in both docs resolves.
