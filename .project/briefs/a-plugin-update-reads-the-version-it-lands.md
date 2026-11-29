---
title: A plugin update reads the version it lands
created: 2026-11-29
refs:
  - git://bae7f6087 - the ahpd main the facts were checked at
  - git://86b6953a3 - beorn's fork: `ahpd plugin update` reads the manifest it landed, and restores the old version when it cannot load
  - "[code://packages/server/src/commands/plugin.ts#L317](../../packages/server/src/commands/plugin.ts#L317) - `ahpd plugin update`"
  - "[code://.project/plans/host/20261129-0131-a-manifest-declares-its-grants/plan.md](../../.project/plans/host/20261129-0131-a-manifest-declares-its-grants/plan.md) - the plan that gives a manifest its two grant lists"
---

# A plugin update reads the version it lands

`ahpd plugin update` moves a package and reads nothing of the version it landed.
A version whose manifest the loader would refuse is kept, and the refusal comes at the next start, with the version that worked gone.
An update reads the manifest it landed, and says what its grant lists ask that the entry does not hold.

## What others do

- beorn's fork, `86b6953a3`: the update reads the landed manifest through the same reader as install and load. A package the loader would refuse goes back to the version it moved from, with the reason.
  That is a package with no `ahpd` field, an unreadable `package.json`, or a list the loader refuses.
- The same commit names each grant the new manifest asks that the entry lacks.
  It also names each grant the entry holds that the manifest no longer asks, and never adds or removes one.

## What ahpd has today

- `ahpd plugin update` runs npm and reads no manifest.
- A manifest has no grant lists to compare until `host/20261129-0131-a-manifest-declares-its-grants` is built.

## Who writes

- `packages/server/src/install.ts` and `packages/server/src/commands/plugin.ts`: the manifest plan changes both.

## The change

- An update reads each landed manifest through the loader's reader.
- An update that lands a manifest the loader would refuse goes back to the old version, and names the reason.
- An update names what the landed `grants` and `callerGrants` ask that the entry lacks.
- It names what the entry holds that they no longer ask.
- Built after the manifest plan.
