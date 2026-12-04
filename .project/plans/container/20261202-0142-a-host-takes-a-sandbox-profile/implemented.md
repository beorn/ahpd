---
title: A host takes a sandbox profile - implemented
date: 2026-12-02
refs:
  - git://dbb420d6064ae10e5aabe656606d93b6da236f68
  - "[code://packages/sdk/src/sandbox.ts](../../../../packages/sdk/src/sandbox.ts)"
  - "[code://packages/computer/src/sandbox.ts](../../../../packages/computer/src/sandbox.ts)"
---

ahpd now declares the root key `sandboxProfile` and lays it over the root `sandbox`.
A VS Code window shows its sandbox profile picker for an ahpd host.
A profile the window assigns becomes the sandbox every chat on the host starts from.

## What was built

- [`code://packages/sdk/src/types/sandbox.ts`](../../../../packages/sdk/src/types/sandbox.ts) - `SANDBOX_PROFILE_KEY` and the `SandboxProfile` type.
- [`code://packages/computer/src/sandbox.ts`](../../../../packages/computer/src/sandbox.ts) - the `sandboxProfile` setting, declared beside `sandbox`, with no property required.
- [`code://packages/sdk/src/sandbox.ts`](../../../../packages/sdk/src/sandbox.ts) - `rootSandboxConfig`, which lays the profile's keys over the root `sandbox`. A value with no `id`, `name` or `sandbox` is no profile.
- [`code://packages/sdk/src/host/sandbox.ts`](../../../../packages/sdk/src/host/sandbox.ts) and [`code://packages/sdk/src/host/machines.ts`](../../../../packages/sdk/src/host/machines.ts) - both readers of the root `sandbox` read the merged value.
- [`code://packages/sdk/src/host/actions.ts`](../../../../packages/sdk/src/host/actions.ts) - a push that names `sandboxProfile` applies every running chat's sandbox again.
- [`code://docs/plugins/COMPUTERS.md`](../../../../docs/plugins/COMPUTERS.md) - the key, its merge rule, and the `config:change` grant.

## Verified

- The tests are in `packages/computer/test/computer-sandbox.test.ts`, `packages/sdk/test/sandbox.test.ts` and `packages/sdk/test/host-sandbox.test.ts`.
- They cover the declared schema, the merge and an invalid profile.
- They also cover `{}` clearing the profile, a push applying to running chats, and the refusal of a member without `config:change`.
- The PR body states no counts.

## Departures from the plan

- None.

## Left for later

- None.
