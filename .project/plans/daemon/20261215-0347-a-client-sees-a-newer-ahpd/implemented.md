---
title: A client sees a newer ahpd - implemented
date: 2026-12-15
refs:
  - git://98f969658 - the merge of #745
---

A client shows that a newer ahpd is out, and how to take it.
Any connection may ask `x-ahpd/version`, and only the host's own connection is offered the update.
ahpw shows it on the host page in its own plan, `hosts/20261215-0350-a-host-says-a-newer-ahpd-is-out` in the ahpw repository.

## What was built

- [01 - x-ahpd/version answers every caller](task-01-x-ahpd-version-answers-every-caller.md).

## Verified

- CI on #745 passed its 18 checks, Windows included, and it merged as `98f969658`.
- A daemon run from the branch, with an `update.json` that named 0.17.0, offered `x-ahpd/version` and `x-ahpd/update` at `initialize`. Its answer over the socket was `newer: true, mayUpdate: true`.

## Departures from the plan

- none

## Left for later

- none
