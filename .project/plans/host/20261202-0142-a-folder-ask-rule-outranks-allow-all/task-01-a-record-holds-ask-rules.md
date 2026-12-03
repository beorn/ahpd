---
title: A record holds ask rules
status: todo
depends: []
layer: "sdk access"
refs:
  - "[code://packages/sdk/src/types/users.ts#L448-L475](../../../../packages/sdk/src/types/users.ts#L448-L475) - `UserFile` and `Role`"
  - "[code://packages/sdk/src/access/users.ts#L733-L764](../../../../packages/sdk/src/access/users.ts#L733-L764) - the read of the `roles` map"
  - "[code://packages/sdk/src/access/users.ts#L1627-L1665](../../../../packages/sdk/src/access/users.ts#L1627-L1665) - roles listed, written and removed"
  - "[code://packages/sdk/src/access/people.ts#L1-L33](../../../../packages/sdk/src/access/people.ts#L1-L33) - the four record schemes"
---

## Objective

The users file holds `roles` as a list of `{ id, grants, folders, ask }`, and teams, projects and users take `folders` and `ask`.
A `Principal` answers the ask rules its roles, teams, projects and own record hold.

## Files

- `UPDATE: packages/sdk/src/types/users.ts:448-475` - `UserFile.roles` becomes `Role[]`; `Role`, `Named` and `UserRecord` take `folders` and `ask`.
- `UPDATE: packages/sdk/src/types/users.ts:42-120` - `Principal` gets `askRules`, the rules its records hold.
- `UPDATE: packages/sdk/src/access/users.ts:733-764` - the read takes the list form and reads `folders` and `ask` on each record.
- `UPDATE: packages/sdk/src/access/users.ts:1627-1665` - roles are listed, written and removed in the list form.
- `UPDATE: packages/sdk/src/access/people.ts` - the four schemes carry `folders` and `ask` as they carry the other fields.
- `UPDATE: packages/sdk/test/users.test.ts` - the cases in *Validation*.

## Steps

1. Read `roles` in both forms: today's map of grant lists, and the list of records.
2. Read a map entry as a role record with its `id` and `grants`, and no `folders` or `ask`.
3. Type an ask entry as `folder:<absolute path>` or `file:<absolute path>`.
4. Log and drop an entry with another prefix or a relative path, once per record, as for a bad grant.
5. Read `roles` as a list of records, each with `id`, `grants`, `folders` and `ask`.
6. Read `folders` and `ask` on each team, project and user record.
7. Write roles as a list whenever an `ahpd` command writes the users file, a map file included.
8. Add `askRules` to the `Principal`: the entries of its roles, its teams, its projects and its own record.
9. Resolve a team and a project through the memberships, as the charge scopes read them.
10. Write roles in the list form from the role commands.
11. Carry `folders` and `ask` through the `role:`, `team:`, `project:` and `user:` schemes.

## Validation

- `users.test.ts` reads a role list with `folders` and `ask`, and a team, a project and a user with both.
- A case drops `ask: ["dir:/x"]` and `ask: ["folder:x"]`, and logs each once.
- A case reads today's map form, and a role write turns the file's `roles` into a list.
- A case checks `askRules` of a person in a team and a project: the four sources joined.
- `node tools/test-run.mjs packages/sdk/test/users.test.ts` passes.

## Resume
