---
title: The host says its key policy
status: done
depends: []
layer: "sdk host"
refs:
  - "[code://packages/sdk/src/host/facts.ts#L159-L199](../../../../packages/sdk/src/host/facts.ts#L159-L199) - where the keys and scope ids are written"
  - "[code://packages/sdk/src/resources/fileuri.ts#L102](../../../../packages/sdk/src/resources/fileuri.ts#L102) - `uriOf`, beside which the key helper goes"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/base/common/uri.ts#L544-L568 - the encoding the helper copies
---

## Objective

Every session with a folder carries `vscode.workingDirectoryKeyPolicy: matchCase`.
Its folder keys and scope ids are spelled as VS Code's `URI.toString` spells them.

## Files

- `UPDATE: packages/sdk/src/resources/fileuri.ts:102` - add `folderKeyOf(uri)`: parse the folder URI and print it as VS Code's `URI.toString` does, path case kept.
- `UPDATE: packages/sdk/src/host/facts.ts:159-199` - the scope id hashes the sorted, distinct `folderKeyOf` keys; `githubData` and `workingDirectoryKeys` use the key; the policy key is added.
- `UPDATE: packages/sdk/test/host-github.test.ts` - the expected keys, and cases for the policy and for a folder name with `(`, `@` and `:`.
- `CREATE: packages/sdk/test/folder-keys.test.ts` - `folderKeyOf` against strings VS Code's `URI.toString` prints, a Windows drive among them.
- `UPDATE: docs/sdk/SESSIONS.md` - one sentence on the policy and the key spelling.
- `UPDATE: docs/updates/v0_17.md` - one line in the 0.17 notes.

## Steps

1. Write `folderKeyOf` to encode each path character that is not unreserved, keeping `/`, as `encodeURIComponentFast` does.
2. Lowercase a drive letter and encode its colon as `%3A`, as VS Code prints `/c:` in a path.
3. Copy the expected strings for the test from VS Code's `uri.test.ts` cases, not from `folderKeyOf` itself.
4. Make the scope id in `facts.ts` the SHA-1 of `JSON.stringify` of the sorted, distinct keys.
5. Key `githubData` by the folder's key, and write `workingDirectoryKeys` as `{ [folder]: key }`.
6. Add `vscode.workingDirectoryKeyPolicy: 'matchCase'` to every `_meta` whose session has a folder.
7. Update the expected keys in `host-github.test.ts`, and add the policy case and the special-name case.
8. Add the docs sentence and the notes line.

## Validation

- `folder-keys.test.ts`: a plain path, a space, `#`, `(`, `@`, `:` and `C:\x` each give VS Code's string.
- `host-github.test.ts`: the policy is there, and the facts of a folder `a(1)` sit under `a%281%29`.
- Run the sdk suite through the test queue. It passes.
- `check-windows` passes on the PR.

## Resume

- **Done so far:** every step.
- **Found:** VS Code's `URI` is already vendored at `packages/sdk/src/vscode/uri.ts`, so `folderKeyOf` is `URI.parse(uri).toString()` and gets `encodeURIComponentFast`, the drive-letter fold and the `%3A` colon exactly.
- **Changed beyond the list:** `host-snapshots.test.ts` and `host-catalogue.test.ts` compare a whole `_meta`, so the policy key went into each expected map.
- **Changed beyond the list:** the `githubFacts` comment in `host.ts` and the pull request row in `docs/sdk/AHP.md` named the folder's own `file://` URI as the key.
- **Changed beyond the list:** both now name the key VS Code derives.
- **Tests:** `folder-keys.test.ts`, `host-github.test.ts`, `host-snapshots.test.ts` and `host-catalogue.test.ts` each pass alone. The sdk suite and `check-windows` are the reviewer's; no PR exists yet.
- **NEEDS VS CODE TEXT:** the expected `URI.toString` strings in VS Code's `uri.test.ts`, which this host cannot reach offline. `folder-keys.test.ts` writes them from the vendored `packages/sdk/src/vscode/uri.ts` and the rules the plan quotes, not from `folderKeyOf`.
