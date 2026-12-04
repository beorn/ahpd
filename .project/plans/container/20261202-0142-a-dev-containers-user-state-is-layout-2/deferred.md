---
title: A dev container's user state is layout 2 - deferred
date: 2026-12-02
---

The notice type has the container flags, but nothing reads a container's `HostConfig` yet.

| What | Why it waits | Where it goes |
| --- | --- | --- |
| Fill `capDropChown`, `privileged`, `usernsMode`, `readonlyRootfs` and `runtime` on the `userState` notice | No code reads a container's `HostConfig` | unplanned |
