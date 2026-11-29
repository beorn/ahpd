---
title: A service and a deploy are list kinds
created: 2026-11-29
refs:
  - git://bae7f6087 - the ahpd main the facts were checked at
  - git://e26825d9d - beorn's fork main, whose `packages/services` and `packages/deploy` were read
  - "[code://docs/plugins/PLUGINS.md#L956](../../docs/plugins/PLUGINS.md#L956) - a process is what a list's record runs: \"a service, a deploy, a CI job\""
  - "[code://packages/sdk/src/types/plugin.ts#L1724-L1733](../../packages/sdk/src/types/plugin.ts#L1724-L1733) - `registerList` and `registerKind`"
---

# A service and a deploy are list kinds

Softov asked to mine beorn's fork for features ahpd could wire too.
beorn's `services` and `deploy` packages are the two uses that ahpd's lists name: a service and a deploy.
This brief says what they are, so Softov can decide if ahpd builds a plugin for either.

## What others do

- beorn's `@hallohuman/hightea-services`: a machine's programs under process-compose, served as the channel `x-hh-services://`. A person watches them, starts, stops and restarts one, and edits the machine's own process-compose file.
  A person also reads each program's output, the listing and a change log, with alerts when the file and the running set differ.
- beorn's `@ahpd/deploy`: one call places a service on a machine at a version. It resolves the version to a commit, fetches it into a release folder, builds, and switches a `current` symlink.
  It then checks, and logs each step to a journal at `hh-deploys://<deployId>/log`. A second deploy of the same service is refused, and an unfinished one is reported as unknown, never resumed.
- Both are channels of his own, not ahpd lists, and both carry his deployment's rules in their code.

## What ahpd has today

- A plugin registers a list with `registerList`, and a kind with operations with `registerKind`.
- A kind's operation with `long: true` answers with a process that a client follows at `x-ahpd-processes://`, and a person stops it.
- No plugin in ahpd serves services or deploys.

## Who writes

- Nothing in ahpd. A plugin for either is a new package.

## The change

- A services plugin serves a machine's process-compose programs as a list kind.
- Its operations are start, stop and restart, and each program's output is a process.
- A deploy plugin serves a deploy as a long operation on a service record, with its journal as the process's lines.

## Open points

- Whether ahpd wants either plugin. Neither is a fix, and both are new packages.
- Which process manager a services plugin drives: process-compose as beorn's, or also systemd.
