---
title: The docs name session:others
status: done
depends: [task-03-a-listing-hides-what-you-cannot-read.md]
layer: "docs"
refs:
  - "[code://docs/server/USERS.md](../../../../docs/server/USERS.md) - the roles and their grants"
---

## Objective

The users docs say who owns a session, what `session:others` allows, and that a listing shows only what a person may open.

## Files

- `UPDATE: docs/server/USERS.md` - the grant, the owners, the listing.
- `UPDATE: docs/sdk/USERS.md` - `ownsSession` and the refusal.

## Steps

1. Name `session:others` in the table of grants, outside both groups.
2. List the owners of a session: the person, the team's members, the project's members, and the host.
3. Say that every command and action on another person's session needs it.
4. Say that a listing hides the sessions a person may not open.
5. Show the refusal text with `@gate/session-others`.

## Validation

- Every relative link in the two files resolves.

## Resume

- `docs/sdk/USERS.md`: the exceptions sentence and the `session` row name `session:others` outside both groups, and a new "Whose session it is" section names `ownsSession` and shows the `@gate/session-others` refusal.
- `docs/server/USERS.md`: a new "Whose session it is" section lists the owners, says what `session:others` allows, and says the listing hides what a person may not open.
