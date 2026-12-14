---
title: An owner resumes a reserved start
status: done
depends: [task-02-a-plugin-start-is-reserved-first.md]
layer: "sdk"
refs:
  - git://a3f55b398 - beorn's branch: a reservation resumes on the session lifecycle
  - git://674a2e99a - beorn's branch: a resume by a person the reservation is not for is refused
  - "[code://packages/sdk/src/host/automations.ts#L1238](../../../../packages/sdk/src/host/automations.ts#L1238) - `startForPlugin`"
---

## Objective

`startSession({ owner, resume: uri })` finishes a session whose creation a crash cut, under its own URI, for its owner alone.

## Files

- `UPDATE: packages/sdk/src/types/plugin.ts:1280-1306` - the `resume` form of the request.
- `UPDATE: packages/sdk/src/plugins/validate.ts` - a resume takes only `owner` and `resume`.
- `UPDATE: packages/sdk/src/host/automations.ts:1238` - the resume path.
- `UPDATE: packages/sdk/src/host/lifecycle.ts` - a reserved session is rebuilt from its row.
- `UPDATE: packages/sdk/test/plugin-start-session.test.ts` - the resume cases.
- `UPDATE: docs/plugins/PLUGINS.md` - the resume, in the `startSession` section.
- `UPDATE: docs/sdk/AHP.md` - a reserved session, as beorn's branch says it.

## Steps

1. Read `git show a3f55b398 674a2e99a` in `/github/ahpd`.
2. Accept `{ owner, resume }` with no other field, and refuse anything else in it.
3. Refuse a resume whose owner is not the row's owner.
4. Rebuild the request and the default chat from the row.
5. Run a resume after a start of the same session that still runs.
6. Never make a new URI, and never send a first prompt that is `admitted` or unknown.
7. Copy beorn's resume cases onto main's fixtures.

## Validation

- `plugin-start-session.test.ts`: a crash after `named`, then a resume, gives one session and one first prompt.
- `plugin-start-session.test.ts`: the owner check refuses a resume by another person.
- `plugin-start-session.test.ts`: a resume of a `complete` session answers its URI and starts nothing.
- The sdk suite passes through the test queue.

## Resume

The host stores the provider before the URI because the store discards a name alone.
An older, silent plugin start can lack its URI after admission.
The file reader derives the name from the saved id only when the original unspoken default chat confirms that id.
The owner and exact URI must still match on resume.

`startSession({ owner, resume })` runs `resumeReserved` after the original start.
It refuses a stranger and an unknown URI alike.
It never mints a URI and sends the first prompt only when it is `pending`.
Tests in `plugin-start-session.test.ts` cover these cases.
