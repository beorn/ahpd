---
title: The ahpd part runs dependencies that CI did not test
status: open
date: 2026-12-12
severity: minor
refs:
  - "[code://scripts/parts-bump.mjs#L63](../../scripts/parts-bump.mjs#L63) - `LOCK_FLAGS`: `--release` writes the part's locks with `npm install --package-lock-only`, from npm's newest versions"
  - "[code://pnpm-workspace.yaml](../../pnpm-workspace.yaml) - the overrides, which reach the workspace lock only"
  - git://974b34edd - the branch the facts were checked on
---

## Symptom

A release's ahpd part takes each dependency at the newest version npm serves on the day of the release run, not at the version in `pnpm-lock.yaml`.
A simulated `0.17.0-rc.1` run on 2026-12-12 locked `@earendil-works/pi-coding-agent` and `pi-ai` at 1.10.0, published the day before, while CI ran 1.9.1.
It also locked `minimatch` 11.0.9, which pi pins exactly and which has a low advisory: the workspace override to `^11.0.12` does not reach the part.

## Cause

`scripts/parts-bump.mjs --release` writes the part's two locks from the packed packages with a fresh npm resolution. Nothing reads the workspace lock or the overrides there.

## Impact

A session in a machine or on a box runs the ahpd part with a pi, a cofold or a transitive package that no CI run tested, and that a `minimumReleaseAge` would have held back.

## Workaround

None. The release candidate's working day runs the part, so a break shows there.
Softov, 2026-12-12: keep it for 0.17 and see the impact on the next release.

## Fix

- **A.** `--release` seeds each part lock from the versions in `pnpm-lock.yaml`, so the part runs what CI ran.
- **B.** `--release` passes npm a `--before` date, the release age the workspace uses, so nothing newer than a day goes in.
- **C.** The overrides of `pnpm-workspace.yaml` are written into each part's `package.json` as npm `overrides`.
