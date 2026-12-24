---
title: An absolute path after @ is matched against paths under the working directory
status: open
date: 2026-12-19
severity: minor
blocks: []
refs:
  - "[code://packages/sdk/src/host/filecompletions.ts#L195-L219](../../packages/sdk/src/host/filecompletions.ts#L195-L219) - `fileCompletions` scores the typed token against each file's path relative to its working directory"
  - "[code://packages/sdk/src/host/sessionmethods.ts#L1069](../../packages/sdk/src/host/sessionmethods.ts#L1069) - the call that answers `@` and `#`"
  - "[code://packages/sdk/src/resources/resources.ts#L322](../../packages/sdk/src/resources/resources.ts#L322) - `complete` still does `join(base, inside)`, but the host does not call it for `@`"
  - git://02465e19d - `@` stopped listing one directory at a time and lists the files under every working directory
  - git://feb72387 - main when the problem was first read, on 2026-11-03
---

## Symptom

Softov saw it on 2026-11-03, when `@` listed one directory at a time.
The session folder was `/github/ahpd`.

- `@/` listed the entries of `/github/ahpd`, each as `@/<name>`.
- `@/github/ahpd/.project/review/` listed nothing, because the typed path was joined onto the folder.

Since 02465e19d (2026-11-06) `@` answers from `fileCompletions`, and that path no longer joins anything.
That change was read, not run: no one has typed an absolute path after `@` since it, so the symptom is not known to be gone.

## Cause

`fileCompletions` ranks each file by its path from its working directory, `.project/review/x.md`, against the token as typed.
A token that begins with a working directory, `/github/ahpd/.project/review/`, is not a piece of any of those paths, so it likely scores nothing and the list is empty. This is a reading of the code, not a run.
`ResourceStore.complete` in the sdk still has the old fault, `join(base, inside)` turning `/x/` into `base/x/`, but the host does not call it for `@`.

## Impact

A person may not be able to cite a file by its absolute path with `@` or `#` in a session.

## Workaround

Type the path relative to the session folder.

## Fix

Not chosen. First run `@/github/ahpd/.project/` in a session on a current ahpd to see whether anything is listed.

- If it lists nothing, take a leading working directory off the token before scoring it, so an absolute path ranks as its relative one.
- Whether a path outside every working directory should list anything is a decision: `resourceList` reaches whatever the host serves, and `@` has not.
- `complete`'s own `join` is worth fixing for the plugin callers that use it, with a test, whichever way `@` goes.
