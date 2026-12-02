---
title: A start clears the old daemon record
status: implemented
depends: []
layer: "image"
refs:
  - git://4060f31dd - the last commit that holds the problem `a-new-container-is-healthy-before-its-daemon-starts.md`, with its symptom and cause
  - "[code://docker/entrypoint.sh#L13-L33](../../../../docker/entrypoint.sh#L13-L33) - `CONFIG_DIR` and the first steps of a start"
  - "[code://packages/server/src/config.ts#L781-L794](../../../../packages/server/src/config.ts#L781-L794) - `daemon.json` is in `configDir()`, which is the entrypoint's `CONFIG_DIR`"
  - "[code://Dockerfile#L114-L115](../../../../Dockerfile#L114-L115) - the health check, `ahpd status --json`"
  - "[code://docker/test/smoke.sh#L190-L235](../../../../docker/test/smoke.sh#L190-L235) - `check_upgrade`, the case that shows the race"
---

## Objective

A container is healthy only once its own daemon runs: the entrypoint removes the `daemon.json` that an earlier container left in the volume.

## Files

- `UPDATE: docker/entrypoint.sh:13-33` - a step that removes `$CONFIG_DIR/daemon.json` before the first `ahpd` call of a start.

## Steps

1. Add a step that removes `$CONFIG_DIR/daemon.json` after the check for a command other than `run`.
2. Say in its comment that no daemon of this container runs yet, and why a stale pid looks alive.
3. Build the image with `docker build -t ahpd:sdk-fix .` on this host.
4. Run `bash docker/test/smoke.sh ahpd:sdk-fix` on this host.

## Validation

- The smoke check passes on this host, the upgrade case included.
- `docker run <image> --version` does not touch the volume.
- The `image` job passes on the PR.

## Resume

- Built on 2026-11-29: the entrypoint removes `daemon.json` after the check for a command other than `run`.
- The smoke check passes on this host, all 10 cases.
