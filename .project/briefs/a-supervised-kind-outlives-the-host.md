---
title: A supervised kind outlives the host
created: 2026-12-23
refs:
  - git://1a5486bab - ahpd main when the facts were checked
  - "[code://packages/sdk/src/types/lists.ts#L176-L221](../../packages/sdk/src/types/lists.ts#L176-L221) - `class: 'data' | 'runtime'`, and a runtime kind's `start` and `stop`"
  - "[code://packages/sdk/src/plugins/validate.ts#L1313-L1329](../../packages/sdk/src/plugins/validate.ts#L1313-L1329) - the host refuses a `class` other than `data` or `runtime`"
  - "[code://packages/sdk/src/lists/channel.ts#L200-L201](../../packages/sdk/src/lists/channel.ts#L200-L201) - the current process of each running row, kept in memory"
  - "[code://packages/sdk/src/lists/channel.ts#L617-L628](../../packages/sdk/src/lists/channel.ts#L617-L628) - `close` stops each running row of a runtime kind"
  - "[decisions/a-runtime-kind-starts-only-when-asked.md](../decisions/a-runtime-kind-starts-only-when-asked.md) - the host starts no row by itself, and stops every running row when it closes"
  - "[plans/plugin/20261126-0538-a-list-holds-runtime-kinds/implemented.md](../plans/plugin/20261126-0538-a-list-holds-runtime-kinds/implemented.md) - after a restart every row reads as stopped"
  - file:///github/ahp-review/ahpd-forks/beorn-ahpd/services-and-deploy/INTENT.md - section 7, services outlive the daemon
---

# A supervised kind outlives the host

A program that a supervisor runs, such as systemd or process-compose, keeps running when ahpd stops.
Its row must say so: ahpd reads the state from the supervisor and never stops the program at close.
The services plugins need this for every kind they add.

## What others do

- **systemd, launchd and process-compose** run a program with no ahpd present. ahpd's own `ahpd service install` relies on that for the daemon.

## What ahpd has today

- **A kind is `data` or `runtime`.** The host refuses any other `class` at registration.
- **A runtime row's state is its process**, which the host keeps in memory while it runs.
- **`close` stops every running row** of a runtime kind, and after a restart every row reads as stopped. [The decision](../decisions/a-runtime-kind-starts-only-when-asked.md) says why.
- **Released surface:** `class` shipped in `v0.16.0`.

## Who writes

- **No plugin in ahpd** registers a runtime kind.
- **`ahpio/ahpd` has no open PR**, at `1a5486bab`.

## The change

- A third class, `supervised`, beside `data` and `runtime`.
- A supervised row's live state is read from the supervisor, at each subscribe and when the kind says it changed.
- `close` stops watching and stops no program.
- At start the host starts nothing, and the kind reports what runs.
- A host that predates the class refuses such a kind, so a plugin with one needs a host that has it.

## Open points

1. **A new class, or a runtime kind that reports rows it did not start.** The second changes what `runtime` means, which the decision records.
2. **What the kind gives.** A read of live state per row, and a way to say it changed. Whether `start` and `stop` keep their names and ids.
3. **A supervisor that is down.** Whether the host marks every row unreachable, or the kind does.
4. **A decision file.** Whether the second class needs one beside the runtime decision.
