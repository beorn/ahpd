---
title: The docs name ask rules
status: done
depends: [task-03-claude-is-handed-the-ask-rules.md]
layer: "docs"
refs:
  - "[code://docs/server/USERS.md](../../../../docs/server/USERS.md) - the users file"
  - "[code://docs/sdk/USERS.md](../../../../docs/sdk/USERS.md) - the directory as the sdk serves it"
---

## Objective

The users docs show the role list, the `folders` and `ask` keys, and what an ask rule does and does not cover.

## Files

- `UPDATE: docs/server/USERS.md` - the role list, `ask` on each record, and an example.
- `UPDATE: docs/sdk/USERS.md` - `Principal.askRules` and the record shape.

## Steps

1. Show the role list form with `id`, `grants`, `folders` and `ask`.
2. Say that `folder:` and `file:` rules make a tool call there ask a person, with Allow Once and Skip.
3. Say that Allow All and `autoApprove` do not answer such a question, and that a deny still wins.
4. Say that rules for everyone stay in `managedSettingsPermissions.ask`.
5. Say that an ACP, pi or cofold agent asks only when it asks the host.
6. Say that the host reads a map-form file, and that the next `ahpd` write turns it into a list.

## Validation

- Every relative link in the two files resolves.
- The example file in the docs reads in `users.test.ts` with no warning.

## Resume
