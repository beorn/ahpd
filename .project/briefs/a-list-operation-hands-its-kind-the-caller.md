---
title: A list operation hands its kind the caller
created: 2026-12-23
refs:
  - git://1a5486bab - ahpd main when the facts were checked
  - "[code://packages/sdk/src/lists/channel.ts#L547-L589](../../packages/sdk/src/lists/channel.ts#L547-L589) - `run` gets the reader, and calls `invoke` without it"
  - "[code://packages/sdk/src/types/lists.ts#L201-L206](../../packages/sdk/src/types/lists.ts#L201-L206) - `ListKind.invoke(operation, row, input, process)`"
  - "[code://packages/sdk/src/types/lists.ts#L305](../../packages/sdk/src/types/lists.ts#L305) - `ListOperation.invoke(row, input, process)`"
  - "[code://packages/sdk/src/types/lists.ts#L151-L152](../../packages/sdk/src/types/lists.ts#L151-L152) - `ListRows.list` and `read` already take the reader"
  - "[code://packages/sdk/src/types/plugin.ts#L622-L633](../../packages/sdk/src/types/plugin.ts#L622-L633) - a served method's `handle` gets the reader and the `owner`"
  - "[briefs/a-plugin-relays-the-person-it-acts-for.md](a-plugin-relays-the-person-it-acts-for.md) - the person a relaying plugin acts for, which this brief does not prove"
  - "[briefs/the-host-keeps-a-machines-services.md](the-host-keeps-a-machines-services.md) - the services change log, which names who ran an operation"
---

# A list operation hands its kind the caller

A kind that runs an operation should know who asked for it.
The services change log needs it, and so does any kind that checks or records its caller.
The host already knows the caller when it runs the operation, so nothing has to be proven.

## What others do

Not researched for this brief.

## What ahpd has today

- **`run` gets the reader** that sent `x-ahpd/invokeOperation`, and checks the operation's grant against it.
- **`invoke` does not get it.** `ListKind.invoke` takes the operation, the row, the input and the process. `ListOperation.invoke` takes the row, the input and the process.
- **`ListRows.list` and `read` take the reader**, so a kind already sees who reads.
- **A served method's `handle`** gets the reader and the `owner` from the host.
- **Released surface:** `ListKind.invoke` shipped in `v0.16.0`.

## Who writes

- **messaging and flow** implement `invoke` and ignore a parameter they do not name.
- **`ahpio/ahpd` has no open PR**, at `1a5486bab`.

## The change

- `invoke` gets the caller as a last, optional argument: the reader the host checked, and its `owner`.
- A kind that names no such argument runs as before.
- A relayed person is not in it yet. [a-plugin-relays-the-person-it-acts-for.md](a-plugin-relays-the-person-it-acts-for.md) adds it once a relayed person can be proven.

## Open points

1. **The argument's shape.** The `Principal`, as `ListRows` gets it, or only the `owner` string, as a change log writes it. A `Principal` tells the kind the caller's grants too.
2. **A long operation.** Whether the process keeps the caller, so a client reading the process sees who started it.
