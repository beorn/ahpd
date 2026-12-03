---
title: A record names its folders
status: done
depends: []
layer: "sdk access"
refs:
  - "[code://packages/sdk/src/types/users.ts#L42-L120](../../../../packages/sdk/src/types/users.ts#L42-L120) - `Principal`"
  - "[code://packages/sdk/src/usage/scopes.ts#L62](../../../../packages/sdk/src/usage/scopes.ts#L62) - `covers`, which resolves teams and projects"
---

## Objective

A `Principal` answers `folders`: the daemon's `paths` and the `folders` of its roles, teams, projects and own record, each resolved by realpath.

## Files

- `UPDATE: packages/sdk/src/types/users.ts:42-120` - `Principal.folders`.
- `UPDATE: packages/sdk/src/access/users.ts` - `fileUsers` takes the host's `paths` and joins them with each record's `folders`.
- `UPDATE: packages/server/src/commands/run.ts` - the daemon hands `options.paths` to `fileUsers`.
- `UPDATE: packages/sdk/test/users.test.ts` - the cases in *Validation*.

## Steps

1. Take `paths` as an option of `fileUsers`.
2. Join `paths` with the `folders` of the person's roles, teams, projects and record.
3. Resolve each folder by realpath, and keep a folder that does not resolve as written.
4. Log a folder that does not resolve once, with the record that names it.
5. Answer `folders` on each question, so a change of the file applies at the next command.
6. Give a team-key principal and a plugin principal no `folders`.

## Validation

- A person in a role, a team and a project gets the four lists and `paths`, with no duplicate.
- A folder behind a link resolves to its target.
- A missing folder logs once and stays in the list as written.
- `node tools/test-run.mjs packages/sdk/test/users.test.ts` passes.

## Resume

Built: `Principal.folders` answers `paths` and the `folders` of the roles, teams, projects and own record. Each is resolved by realpath, deduplicated, and a missing one is kept and logged once. `fileUsers` takes `paths`, and the daemon hands `options.paths`. A team-key and a plugin principal carry none.
