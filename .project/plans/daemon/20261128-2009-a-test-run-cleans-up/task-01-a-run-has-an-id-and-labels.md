---
title: A run has an id and labels
status: done
depends: []
layer: "tools, computer"
refs:
  - "[code://tools/test-tmpdir.ts](../../../../tools/test-tmpdir.ts) - the setup"
---

## Objective

Every process a run starts carries its id, and every Docker object a test makes carries its label.

## Files

- `UPDATE: tools/test-tmpdir.ts` - sets `AHPD_TEST_RUN` to a new id.
- `UPDATE: packages/computer/src/environments.ts:255-260` - adds the run label when `AHPD_TEST_RUN` is set.
- `UPDATE: packages/computer/test/computer-git-fetch.test.ts` - its containers carry the label.

## Steps

1. Set `AHPD_TEST_RUN` in `globalSetup` before any worker starts.
2. Add `--label ahpd.test-run=<id>` to each container and volume while the variable exists.
3. Write a test that a machine made in a run carries the label.

## Validation

- A computer test reads the label on its container.
- The computer suite passes.

## Resume

Done 2026-11-28.
`tools/test-tmpdir.ts` sets `AHPD_TEST_RUN` to a new UUID before any worker starts.
`packages/computer/src/testrun.ts` holds the label `ahpd.test-run` and reads the variable.
While the variable is set, every container and volume the computer provider makes carries the label.
That covers machines, the part fill and probe helpers, and state volumes and their seed helpers.
A part volume carries no run label, because it is a cache that every run on the same Docker shares by name.
It also covers environment volumes and containers, dev container `runArgs` and Compose labels, and the template helper.
A machine's git volume is made by Docker from its `-v`, so it carries no label; task 02 removes it with its labelled container.
`computer-git-fetch.test.ts` reads the label on a real machine; six scripted-Docker tests now expect the label beside the labels they already checked.

