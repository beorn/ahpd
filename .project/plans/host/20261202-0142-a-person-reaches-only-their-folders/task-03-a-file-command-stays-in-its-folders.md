---
title: A file command stays in its folders
status: todo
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

## Validation

- `file-access.test.ts`: a person with `/srv/app` reads `/srv/app/a` and gets `-32009` for `/etc/hostname`.
- The host refuses a link inside `/srv/app` that points to `/etc`, and reads a `..` path that lands in `/srv/app`.
- `resourceList` of `/` answers only `srv`, and of `/srv` only `app`.
- The host refuses a write through a link at the final entry.
- Root, a plugin, `full` and a host with no users file read `/etc/hostname`.
- The recorded dialog URIs replay with success against `/srv/app`.
- `node tools/test-run.mjs packages/sdk/test/file-access.test.ts packages/sdk/test/resource-write.test.ts` passes.

## Resume
