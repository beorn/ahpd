---
title: The image keeps its sdk file
status: implemented
depends:
  - task-01-an-install-takes-the-sdk-from-a-folder.md
layer: "image"
refs:
  - "[code://Dockerfile#L44-L61](../../../../Dockerfile#L44-L61) - the install stage"
  - "[code://Dockerfile#L95-L104](../../../../Dockerfile#L95-L104) - the runtime stage's `ENV`"
  - "[code://docs/server/DOCKER.md#L79-L97](../../../../docs/server/DOCKER.md#L79-L97) - *Plugins*"
  - "[code://.github/workflows/ci.yml#L310-L341](../../../../.github/workflows/ci.yml#L310-L341) - the `image` job, which proves the fix"
---

## Objective

The image holds `/opt/ahpd/sdk/ahpd-sdk-<version>.tgz` and sets `AHPD_SDK_FOLDER=/opt/ahpd/sdk`, so its plugin installs never ask npm for the sdk.

## Files

- `UPDATE: Dockerfile:44-61` - the install stage copies the packed sdk file to `/opt/ahpd/sdk`.
- `UPDATE: Dockerfile:95-104` - the runtime stage sets `AHPD_SDK_FOLDER`.
- `UPDATE: docs/server/DOCKER.md:79-97` - one sentence: the image installs each plugin with its own sdk, not from npm.
- `UPDATE: docs/updates/v0_16.md` - one line in the rc.3 section: an image built before its tag installs plugins.

## Steps

1. Copy `/tmp/pack/ahpd-sdk-*.tgz` to `/opt/ahpd/sdk/` in the install stage, with its file name.
2. Set `AHPD_SDK_FOLDER=/opt/ahpd/sdk` in the runtime stage's `ENV`.
3. Build the image with `docker build -t ahpd:sdk .` on this host.
4. Run `bash docker/test/smoke.sh ahpd:sdk` on this host.
5. Add the sentence to *Plugins* in `DOCKER.md`.
6. Add the line to the rc.3 section of `v0_16.md`.

## Validation

- The smoke check passes on this host, while npm does not serve `@ahpd/sdk@0.16.0-rc.3`.
- The plugin root's `package.json` in the smoke volume names the sdk as a `file:` spec.
- The `image` job passes on the PR.

## Resume

- Built on 2026-11-29: the image holds `/opt/ahpd/sdk/ahpd-sdk-<version>.tgz` and sets `AHPD_SDK_FOLDER`.
- The fresh volume case of the smoke check passes on this host while npm does not serve `@ahpd/sdk@0.16.0-rc.3`.
