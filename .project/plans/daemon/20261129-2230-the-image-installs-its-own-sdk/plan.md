---
title: The image installs its own sdk
domain: daemon
status: planned
priority: high
created: 2026-11-29
revalidated: 2026-11-29
refs:
  - git://fa2f9b40b - the commit the facts were checked at, whose `image` job failed
  - "[code://packages/server/src/install.ts#L137-L149](../../../../packages/server/src/install.ts#L137-L149) - `pinned`: `@ahpd/sdk` at the daemon's version, from the registry"
  - "[code://packages/server/src/install.ts#L504-L515](../../../../packages/server/src/install.ts#L504-L515) - `daemonsSdk`: the npm arguments every install and update passes"
  - "[code://packages/server/src/install.ts#L440-L455](../../../../packages/server/src/install.ts#L440-L455) - `pluginRoot`: the pattern of a variable the image sets and the daemon reads"
  - "[code://packages/server/src/install.ts#L1076-L1084](../../../../packages/server/src/install.ts#L1076-L1084) - the update's two npm calls, which pass `daemonsSdk` too"
  - "[code://packages/server/test/plugin-install.test.ts#L370-L400](../../../../packages/server/test/plugin-install.test.ts#L370-L400) - the cases that check the npm arguments of an install"
  - "[code://Dockerfile#L44-L61](../../../../Dockerfile#L44-L61) - the install stage, which installs the packed sdk into `/opt/ahpd`"
  - "[code://Dockerfile#L95-L104](../../../../Dockerfile#L95-L104) - the runtime stage's copy of `/opt/ahpd` and its `ENV`"
  - "[code://docker/entrypoint.sh#L77-L94](../../../../docker/entrypoint.sh#L77-L94) - the plugin install and `plugin update all` of each start"
  - "[code://docker/test/smoke.sh#L190-L235](../../../../docker/test/smoke.sh#L190-L235) - `check_upgrade`: a volume from the released image moves to the image under test"
  - "[code://.github/workflows/ci.yml#L310-L341](../../../../.github/workflows/ci.yml#L310-L341) - the `image` job, which runs the smoke check"
  - git://4060f31dd - the last commit that holds the problem `a-new-container-is-healthy-before-its-daemon-starts.md`, which task 03 fixes
  - "[code://docs/server/DOCKER.md#L79-L97](../../../../docs/server/DOCKER.md#L79-L97) - *Plugins*, which says how the image installs them"
---

## Goal

The image installs a plugin with the sdk it was built with, and never asks npm for it.
An image built after a version bump and before its tag then starts healthy, and `main` is green after a bump.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The facts were checked at `fa2f9b40b`.

### Gaps

- `ahpd plugin install @ahpd/web` runs `npm install --legacy-peer-deps @ahpd/sdk@<daemon version>` in the plugin root.
- After the bump to `0.16.0-rc.3`, npm answered `ETARGET: No matching version found for @ahpd/sdk@0.16.0-rc.3`, and the container reported unhealthy.
- The same `image` failure was on `1e7de111f` after the rc.2 bump, and on the rc.3 and rc.4 bump PRs of 0.15.
- The `pack` stage already packs `ahpd-sdk-<version>.tgz`, and the install stage installs it into `/opt/ahpd`. The runtime stage keeps no copy of the file.
- `npm uninstall` in the plugin root resolves the root's `package.json` again, so it reads the sdk spec that the install wrote.

## Answers

| What | Source | Task |
| --- | --- | --- |
| The image keeps the sdk file it packs, and a plugin install takes the sdk from that file | Softov, 2026-11-29: "Image ships its sdk" | 01, 02 |
| The fix merges before the `v0.16.0-rc.3` tag, and the tag goes on a commit that holds it | Softov, 2026-11-29: "Plan the fix, tag after" | 02 |
| A source install on a bumped, untagged version still asks npm for the sdk | Softov, 2026-11-29: "Image ships its sdk", over "Any daemon uses its own sdk" | - |
| The variable is `AHPD_SDK_FOLDER`, a folder that holds `ahpd-sdk-<version>.tgz` | (defaulted: the form of `AHPD_PLUGIN_ROOT`, and the version in the file name keeps two images' files apart) | 01, 02 |
| A missing file is an error that names its path, with no fallback to npm | (defaulted: one behaviour, and a fallback would hide a broken image) | 01 |
| An empty `AHPD_SDK_FOLDER`, or a daemon whose sdk is `unknown`, keeps today's pin | (defaulted: the form of `pluginRoot` and `pinned`) | 01 |
| A start removes the `daemon.json` an earlier container left, so the container is healthy only once its daemon runs | Softov, 2026-11-29: "Fix it in this plan" | 03 |

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - an-install-takes-the-sdk-from-a-folder](task-01-an-install-takes-the-sdk-from-a-folder.md) | implemented | - |
| [02 - the-image-keeps-its-sdk-file](task-02-the-image-keeps-its-sdk-file.md) | implemented | task-01-an-install-takes-the-sdk-from-a-folder.md |
| [03 - a-start-clears-the-old-daemon-record](task-03-a-start-clears-the-old-daemon-record.md) | implemented | - |

## Risks and tradeoffs

- The plugin root names the sdk as a `file:` spec. - `check_upgrade` proves an image swap once a released image holds this fix.
- The image grows by the size of one sdk file. - The file is the same package that `/opt/ahpd` already holds.

## Resume state

- **Done so far:** tasks 01 to 03 are built; see [implemented.md](implemented.md).
- **Next action:** the `image` job on the PR, then Softov's review.
- **Open questions:** none.
- **Watch out for:** every npm call that passes `daemonsSdk` must take the new spec, the install and both update calls.

## Final verification checklist

- [ ] The `image` job passes on the fix's PR, while npm does not serve `@ahpd/sdk@0.16.0-rc.3`.
- [ ] `check` and `check-windows` pass on `main` after the merge.
- [ ] `check_upgrade` passes on the next release's PR, from an image that holds this fix.
