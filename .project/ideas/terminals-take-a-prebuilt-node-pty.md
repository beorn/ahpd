---
title: Terminals take a prebuilt node-pty on Linux
created: 2026-12-13
refs:
  - "[code://packages/server/src/pty.ts#L369](../../packages/server/src/pty.ts#L369) - `pty`, which loads `node-pty` and falls back to `script` on Linux"
  - "[code://packages/server/src/pty.ts#L244](../../packages/server/src/pty.ts#L244) - `scriptTerminal`, the fallback this would make rare"
  - npm://@lydell/node-pty@1.2.0-beta.18 - `node-pty` with a prebuilt binary for Linux, macOS and Windows on x64 and arm64, one optional package per platform
  - npm://node-pty@1.1.0 - ships prebuilt binaries for macOS and Windows only, so Linux builds it from source
---

`@ahpd/server` depends on `@lydell/node-pty` in place of `node-pty`, so a Linux install gets a real pseudoterminal with no compiler.
`node-pty` 1.1.0 builds from source on Linux, and npm leaves it out without a word on a machine with no `make` and `g++`.
Softov hit that on 2026-12-13: the web terminal showed no prompt, and a backspace reached `ls` as `$'\177'`.
The `script` fallback covers it now, but a resize there goes through `stty` and `/proc`, and the probe costs a child process at each start.
The package has the same API as `node-pty`, so `pty` would try it first and keep `node-pty` and `script` behind it.
It is one maintainer's repackaging of a beta, so the choice waits for a brief.
