---
title: The docs name the profile
status: done
depends: [task-02-the-profile-lays-over-the-root-sandbox.md]
layer: "docs"
refs:
  - "[code://docs/plugins/COMPUTERS.md](../../../../docs/plugins/COMPUTERS.md) - where the root `sandbox` key is documented"
---

## Objective

The docs say what `sandboxProfile` holds, how it merges, when it applies and who may write it.

## Files

- `UPDATE: docs/plugins/COMPUTERS.md` - the `sandboxProfile` key beside `sandbox`.

## Steps

1. Find where the docs describe the root `sandbox` key, and add `sandboxProfile` there.
2. Say that the profile's keys replace the root's, and `{}` clears it.
3. Say that a change applies to every running chat at once, and needs `config:change`.

## Validation

- Every link in the changed file resolves.

## Resume

Done on 2026-12-02. `docs/plugins/COMPUTERS.md` names `sandboxProfile` in the settings table. It says the profile's keys replace the root's, and `{}` clears it. It says a change applies to every running chat at once and needs `config:change`.
