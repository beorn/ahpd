---
title: A grant can be taken back - deferred
date: 2026-12-11
---

ahpd serves what a client needs, and ahpw draws the screens.

| What | Why it waits | Where it goes |
| --- | --- | --- |
| *Change version* for a plugin no list has | `available` lists only what a list has | unplanned |
| *Change version* for a `github:` source | `<source>@<version>` names an npm version only; a `github:` install takes the newest fitting commit | unplanned |
| `ahpd plugin revoke` at the terminal | Not asked; the answers name a client | unplanned |

## Built since

ahpw #183 draws the screens this plan left to it. They are the notice with *Allow*, the list's *Waiting for a grant* mark, *Remove* on each grant, *Update* and *Change version*.

## What ahpw reads and sends

The row is the `x-ahpd-plugins://` record of one plugin, by its `id`.

| Row field | What ahpw does with it |
| --- | --- |
| `ungranted` | Absent, or the grants the manifest asks for and the entry does not give. Present means the notice on the page and the mark in the list. |
| `manifest.grants` | What the plugin asks for. A grant in this list is one the plugin needs, so the *Remove* confirm says it stops what the plugin does with it. |
| `spec.grants` | What the entry gives, as written. Each one is a *Remove* button. |
| `alerts` | The load's line is one alert; it names the page, so ahpw may hide it while the notice shows. |

*Allow* sends `x-ahpd/plugins/grant` with `{ id }`.
The answer is `{ id, granted, restart }`.

*Remove* sends `x-ahpd/plugins/revoke` with `{ id, grants: [grant] }`, after the person confirms.
The answer is `{ id, revoked, restart }`, with `ungranted` when the manifest asks for a revoked grant.

| Answer or error | What ahpw shows |
| --- | --- |
| `restart: true` | The grant still works until the daemon restarts: the plugin holds a port. Offer the restart. |
| `ungranted` | The notice comes back, as the next row says too. |
| -32602 | The message as it is. It names a grant that covers the one asked, such as `session:*`. |
| -32009 | The caller lacks `plugin:install`. Hide both buttons for a reader whose `x-ahpd/me` grants do not hold it. |

## Update and Change version

Both need `plugin:install`, and both answer -32009 without it.

*Update* sends `x-ahpd/plugins/update` with `{ id }`.
The answer is `{ id, from, to, restart }`, or `{ id, restart }` when nothing moved.

*Change version* reads `x-ahpd/plugins/available`, with `{}`.
The entry to draw is the one whose `installed.id` is the row's `id`.

| Field | What ahpw does with it |
| --- | --- |
| `versions` | The list to draw, newest first, as the list has it. |
| `versions[].version` | The version to show and to send. |
| `versions[].fits` | `true` loads on this daemon. `false` is marked, and its install is refused. Absent when the daemon's sdk version is unknown. |
| `versions[].sdk` | The range, for the mark's text. |
| `versions[].deprecated` | The list's message; the version still installs. |
| `installed.version` | The version that runs now. |
| `source` | The package to send, with `@<version>` added. Only an npm name takes it. |

The pick sends `x-ahpd/plugins/install` with `{ source: "<source>@<version>" }`.
The answer is `{ id, restart }`, with `ungranted` when the new version asks for a grant the entry lacks.
A -32602 answer is a version that does not fit, and its message names the range.
A -32603 answer is npm's own failure, such as a version it could not find.
The entry keeps its options, grants and `enabled`, and the plugin runs the new version with no restart.
A later *Update* moves it to the newest version that fits.
