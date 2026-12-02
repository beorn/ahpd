---
title: The image installs its own sdk - implemented
date: 2026-11-29
refs:
  - git://4383724fe
  - "[code://packages/server/src/install.ts](../../../../packages/server/src/install.ts)"
  - "[code://Dockerfile](../../../../Dockerfile)"
  - "[code://docker/entrypoint.sh](../../../../docker/entrypoint.sh)"
---

The image installs each plugin with the sdk it was built with, from its own packed file, and never asks npm for the sdk.
An image built after a version bump and before its tag starts healthy, and a new container is healthy only once its own daemon runs.

## What was built

- [`code://packages/server/src/install.ts`](../../../../packages/server/src/install.ts) - `sdkFile` and `daemonsSdk`: with `AHPD_SDK_FOLDER` set, npm gets `@ahpd/sdk@file:<folder>/ahpd-sdk-<sdk>.tgz`, and a missing file stops the call with its path.
- [`code://packages/server/test/plugin-install.test.ts`](../../../../packages/server/test/plugin-install.test.ts) - cases for the folder spec, the missing file, the empty variable, and an update with its put-back.
- [`code://Dockerfile`](../../../../Dockerfile) - the install stage keeps the packed sdk in `/opt/ahpd/sdk`, and the runtime stage sets `AHPD_SDK_FOLDER`.
- [`code://docker/entrypoint.sh`](../../../../docker/entrypoint.sh) - a start removes the `daemon.json` an earlier container left.
- [`code://docs/server/DOCKER.md`](../../../../docs/server/DOCKER.md) - one sentence in *Plugins*.

## Verified

- `plugin-install.test.ts` passes through the test queue, 111 cases.
- `pnpm typecheck` passes.
- `bash docker/test/smoke.sh ahpd:sdk-fix` passes on this host, all 10 cases, while npm does not serve `@ahpd/sdk@0.16.0-rc.3`.
- In the upgrade case by hand, webhook moved from 0.15.0 to 0.16.0-rc.2 and loaded as `ready`. The volume's `package.json` names the sdk as `file:../../../../opt/ahpd/sdk/ahpd-sdk-0.16.0-rc.3.tgz`.

## Departures from the plan

- The rc.3 notes also have a line for task 03, which the task did not list.
- npm writes the `file:` spec as a path relative to the plugin root, not as the absolute path it was given.

## Left for later

- A volume that moves from one image with this fix to the next one is checked by `check_upgrade` on the first release after this one.
