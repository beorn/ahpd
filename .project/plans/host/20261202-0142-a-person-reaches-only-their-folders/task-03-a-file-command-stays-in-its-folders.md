---
title: A file command stays in its folders
status: done
depends: [task-02-file-access-is-a-setting.md]
layer: "sdk host"
refs:
  - "[code://packages/sdk/src/host/resourcemethods.ts#L65-L82](../../../../packages/sdk/src/host/resourcemethods.ts#L65-L82) - `storeFor` and the methods"
  - "[code://packages/sdk/src/resources/resources.ts#L102-L111](../../../../packages/sdk/src/resources/resources.ts#L102-L111) - `allowed`"
  - "[code://packages/sdk/src/host/gate.ts#L325-L338](../../../../packages/sdk/src/host/gate.ts#L325-L338) - a `file:` channel is a watch"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/sessions/contrib/chat/browser/newSessionFolderQuickPickAction.ts#L116-L120 - the dialog VS Code opens
---

## Objective

Under `controlled`, every `resource*` command and every `file:` watch of a person stays inside their folders.
A parent of an allowed folder lists only the entries on the way down to it.

## Files

- `CREATE: packages/sdk/src/host/reach.ts` - `reaches(principal, path)` and `wayDown(principal, folder)`.
- `UPDATE: packages/sdk/src/host/resourcemethods.ts:65-82` - each `file:` method asks `reaches`; `resourceList` filters a parent.
- `UPDATE: packages/sdk/src/host/admission.ts` - a subscribe to a `file:` channel asks `reaches`.
- `UPDATE: packages/sdk/src/resources/resources.ts:102-111` - a read opens with `O_NOFOLLOW` when the host asks it to.
- `CREATE: packages/sdk/test/file-access.test.ts` - the cases in *Validation*.

## Steps

1. Run a VS Code window against a host with `--wire`, and open its folder dialog.
2. Record the URIs it lists and resolves first.
3. Stop and ask Softov if the dialog starts anywhere that the way-down rule cannot serve.
4. Answer `reaches` true for root, a plugin, a host with no users file, and `fileAccess: full`.
5. Otherwise answer true when the path's realpath is a folder of the person or under one.
6. Check the final entry of a write, a delete, a move and a copy, without following it.
7. Answer a parent of an allowed folder in `resourceList` with only the children on the way down.
8. Answer `resourceResolve` for such a parent and its way-down children.
9. Refuse anything else with `-32009`, naming the path and saying it is outside the person's folders.
10. Check a subscribe to a `file:` channel the same way.
11. Answer `initialize`'s `defaultDirectory` with the first folder the person reaches, and with the daemon's first `paths` entry when they reach none or are exempt.

## Validation

- `file-access.test.ts`: a person with `/srv/app` reads `/srv/app/a` and gets `-32009` for `/etc/hostname`.
- The host refuses a link inside `/srv/app` that points to `/etc`, and reads a `..` path that lands in `/srv/app`.
- `resourceList` of `/` answers only `srv`, and of `/srv` only `app`.
- The host refuses a write through a link at the final entry.
- Root, a plugin, `full` and a host with no users file read `/etc/hostname`.
- `file-access.test.ts`: a member with a folder gets it as `defaultDirectory`; one with none, and root, get the daemon's `paths` entry.
- The recorded dialog URIs replay with success against `/srv/app`.
- `node tools/test-run.mjs packages/sdk/test/file-access.test.ts packages/sdk/test/resource-write.test.ts` passes.

## Resume

Steps 1 to 3 were run on 2026-12-02. Softov opened the new-session folder dialog of a VS Code 1.148 window (`vscode-agents-window`) against this branch's host started with `--wire`. The window held the root token: the host's answer named it `root:soft-sandbox`. The host's `paths` was its working folder, and the dialog opened there, because `initialize` answers the first `paths` entry as `defaultDirectory` to every connection. The dialog sent, in order:

1. `resourceResolve` of the host's first `paths` entry, twice.
2. `resourceList` of that folder.
3. `resourceResolve` of its parent folder.
4. `resourceList` of `/`, after browsing up.

Every request names the `ahp-root://` channel. The requests depend on `defaultDirectory` and the person's clicks, not on who connected, so a member's dialog sends the same ones. The dialog starts at a folder the person reaches and walks up to `/`. The way-down rule serves that path, so step 3 needs no question. The replay case in *Validation* sends these five requests for a person whose folder is the host's `paths` entry. The parent and `/` then answer only the way down.

Steps 4 to 10 were built on 2026-12-02. `reach.ts` holds `bounded`, `reaches`, `wayDown` and the refusal, so one command and the next compare a path the same way: normalised, with case folded where the filesystem folds it, and with real paths, since each caller resolves with `allowed` or `writable` first. A principal with no `folders` array is unbounded - it was built by hand, is a plugin, or is a team key - and a `fileUsers` person always has one, possibly empty. `resource*` asks before it serves; `resourceList` of a parent filters its entries through `reaches || wayDown`; `resourceResolve` answers the parents a folder dialog walks up through. A `file:` read is opened with `O_NOFOLLOW` through the store's optional `readNoFollow`, and a ranged read through `readRange`'s `noFollow`. A subscribe to a `file:` watch asks in `admission.ts`, before the watcher is attached.

Step 11 was added by Softov on 2026-12-02: "a member default folder can be their own first folder". `initialize` answers `defaultDirectory` with the first folder the person reaches under `controlled`, which is the daemon's first `paths` entry when they reach none; root, a plugin, `full` and a host with no users file keep the daemon's answer. `file-access.test.ts` covers a member with a folder, a member with none and root.

`file-access.test.ts` passes, all 11 cases. `resource-write.test.ts` passes, 21 cases; `users-gate-commands.test.ts` 22, `users-gate-dispatch.test.ts` 21, `host-files.test.ts` 60 with 1 skipped. Typecheck and `pnpm boundary` pass.
