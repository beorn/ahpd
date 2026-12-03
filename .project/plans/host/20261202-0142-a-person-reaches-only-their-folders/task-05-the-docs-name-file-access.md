---
title: The docs name file access
status: todo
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
