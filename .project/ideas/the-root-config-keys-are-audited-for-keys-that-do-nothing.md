---
title: Every root config key is audited, for keys that are missing and keys that do nothing
created: 2026-12-20
refs:
  - "[code://packages/server/src/rootconfig.ts#L32](../../packages/server/src/rootconfig.ts#L32) - `DAEMON_KEYS`, the daemon's own root keys"
  - "[code://packages/server/src/commands/options.ts#L426-L670](../../packages/server/src/commands/options.ts#L426-L670) - the schemas of the daemon keys"
  - "[code://packages/sdk/src/vscoderootconfig.ts](../../packages/sdk/src/vscoderootconfig.ts) - the VS Code keys the host declares"
  - "[code://packages/sdk/src/host/root.ts#L266-L302](../../packages/sdk/src/host/root.ts#L266-L302) - the root schema and the host keys"
  - "[code://.project/research/vscode-root-config-keys-against-ahpd.md](../research/vscode-root-config-keys-against-ahpd.md) - the comparison with VS Code's keys, read on 2026-10-18 at VS Code a959ba62444"
---

Softov, 2026-12-20: some root config keys are missing from our system root, and some exist and do nothing. Go through every key the root declares and settle each one: read by code, kept as an alias, dropped, or added.

Two directions, one pass:

- A declared key that no code reads, or that is read but changes nothing a person can see. It is listed in the schema and the docs, so a person sets it and nothing happens.
- A key that VS Code's agent host or ahpd's own docs name, and that the root does not have.

The research note above is the VS Code half as of 2026-10-18, and VS Code has moved since, so it is a start and not the answer. `advancedTools` is a key already on its way out (dropped in 0.19) and is not what this is about.

Not researched and not designed: which keys are in each group is not known. The first step is a table of every key against the code that reads it, as the research note does for VS Code's.
