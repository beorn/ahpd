---
title: The vault starts a program with its secrets
created: 2026-12-23
refs:
  - git://1a5486bab - ahpd main when the facts were checked
  - "[code://packages/server/src/commands/vault.ts#L156-L218](../../packages/server/src/commands/vault.ts#L156-L218) - `ahpd vault set`, `delete` and `list`"
  - "[code://packages/server/src/vault.ts#L1-L26](../../packages/server/src/vault.ts#L1-L26) - the vault is one plain JSON file, not encrypted, mode 0600"
  - file:///github/ahp-review/ahpd-forks/beorn-ahpd/services-and-deploy/INTENT.md - section 2, secrets: argv, native delivery first, the wrapper second
  - file:///github/ahp-review/ahpd-forks/beorn-ahpd/services-and-deploy/README.md - beorn's `ahpd secrets exec`, which runs one shell word
---

# The vault starts a program with its secrets

A supervisor starts a program while ahpd may be down, and the program needs its secrets.
A command that reads the vault, puts the values in the child's environment and runs the program gives it them.
No value is written to the supervisor's file.

## What others do

- **beorn's `ahpd secrets exec`**, in their fork, does this. It also mints a hab identity, and runs the program as one shell word with `/bin/sh -c`, as the services review records.
- **systemd's `LoadCredential=`** hands a unit its secrets by itself. Not fetched for this brief.

## What ahpd has today

- **`ahpd vault`** has `set`, `delete` and `list`. It has no command that starts a program.
- **The vault is one plain JSON file**, not encrypted, mode 0600, owned by ahpd's user.

## Who writes

- **beorn's fork** has its own command for this. The services review proposes this one in its place.
- **`ahpio/ahpd` has no open PR**, at `1a5486bab`.

## The change

- `ahpd vault exec <name> --env K=<ref> [--set K=V] -- <argv>` reads the vault with no daemon running.
- It puts each value in the child's environment only, never in argv or a file.
- It runs the program after `--` as separate arguments, never through a shell.
- It refuses a reference that the name's binding does not allow.

## Open points

1. **A program run as another OS user.** That user cannot read the vault file. The review proposes a file per program, owned by that user.
2. **Who resolves a reference.** Whether a reference is checked against a binding at start, and where the binding is written.
3. **The command's name**, `vault exec`, and its place among the vault commands.
