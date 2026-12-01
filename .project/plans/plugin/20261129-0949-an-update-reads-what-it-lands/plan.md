---
title: An update reads what it lands
domain: plugin
status: planned
priority: medium
created: 2026-11-29
revalidated: 2026-11-29
requires:
  - plans/host/20261129-0131-a-manifest-declares-its-grants/plan.md
refs:
  - git://db7da5e35 - the last commit that holds the brief `a-plugin-update-reads-the-version-it-lands.md`
  - git://86b6953a3 - beorn's fork: `ahpd plugin update` reads the manifest it landed, and restores the old version when it cannot load
  - "[code://packages/server/src/install.ts#L978-L1084](../../../../packages/server/src/install.ts#L978-L1084) - `updatePlugins`, which runs npm and reads no manifest"
  - "[code://packages/server/src/install.ts#L820](../../../../packages/server/src/install.ts#L820) - the install's `manifestGrants` read, which the update reuses"
  - "[code://packages/server/src/install.ts#L875-L905](../../../../packages/server/src/install.ts#L875-L905) - the install's consent, `asksOf` and `addPluginGrants`, which the update reuses"
  - "[code://packages/server/src/commands/plugin.ts#L335-L380](../../../../packages/server/src/commands/plugin.ts#L335-L380) - `ahpd plugin update`"
  - "[code://packages/server/src/pluginschannel.ts#L880-L905](../../../../packages/server/src/pluginschannel.ts#L880-L905) - the served update, `x-ahpd-plugins/update`"
---

## Goal

`ahpd plugin update` reads each version it lands before it keeps it.
A version the loader would refuse goes back to the version it moved from, with the reason.
The update says what the new version's grants ask, and at a terminal it asks to grant them, as an install does.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The facts were checked at ahpd `db7da5e35` and beorn's fork `e26825d9d`.

### Gaps

- `updatePlugins` runs npm and reads nothing it landed. A version whose `grants` or `callerGrants` the loader refuses is kept, and fails at the next start with the old version gone.
- A version that asks for more grants is installed with no word.
- The install's reader and consent, built in #522, are not used by the update.

## Answers

| What | Source | Task |
| --- | --- | --- |
| An update reads each landed manifest through the loader's reader, and a version the loader would refuse goes back to the old one with the reason | Softov, 2026-11-29, chose beorn's update; git://86b6953a3 | 01 |
| An update names each grant the new version asks that the entry lacks, and each the entry holds that it no longer asks | git://86b6953a3 | 02 |
| At a terminal, an update asks to grant what the new version asks and the entry lacks, and writes it only on `--grant` or a yes | Softov, 2026-11-29: "Also ask for new grants" | 02 |
| An update never removes a grant; one no longer asked is only said | git://86b6953a3 | 02 |
| An update asks nothing on a pipe, with `--json`, or served, as an install | (defaulted: the install's rule since #522) | 02 |
| A call that moved nothing reads no manifest | git://86b6953a3 | 01 |

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - a-landed-version-that-cannot-load-goes-back](task-01-a-landed-version-that-cannot-load-goes-back.md) | implemented | - |
| [02 - an-update-asks-for-the-new-grants](task-02-an-update-asks-for-the-new-grants.md) | implemented | 01 |

## Risks and tradeoffs

- A rollback runs npm a second time. - It uses the path a marketplace list already uses to go back, and names its reason.
- The update's consent goes beyond beorn's commit. - Softov chose it; beorn's update never grants, so his fork keeps its own behaviour there.

## Resume state

- **Done so far:** both tasks implemented on 2026-11-29: [task-01-a-landed-version-that-cannot-load-goes-back.md](task-01-a-landed-version-that-cannot-load-goes-back.md) and [task-02-an-update-asks-for-the-new-grants.md](task-02-an-update-asks-for-the-new-grants.md). [implemented.md](implemented.md) is written.
- **Next action:** review the branch; the plan stays `planned` until it is accepted.
- **Open questions:** none.
- **Watch out for:** the served update (`x-ahpd-plugins/update`) and `ahpd plugin update` both call `updatePlugins`; change it once, and test both doors.

## Final verification checklist

- [ ] An update that lands a manifest with a wildcard grant goes back, and names why.
- [ ] An update names the new grants and the unused ones.
- [ ] A yes at a terminal writes the new grants; a pipe, `--json` and a served update write none.
- [ ] The server suite passes, and `check-windows` passes.
