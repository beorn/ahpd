---
title: A web page cannot open a socket - deferred
date: 2026-12-02
---

Two items wait on the apps themselves, which this repository does not hold.

| What | Why it waits | Where it goes |
| --- | --- | --- |
| Check by hand what VS Code desktop and ahp-desk send as `Origin` | The defaults come from each app's source, and Softov chose to ship them first | [web-page-socket-origins.md](../../../pending/web-page-socket-origins.md) |
| ahpw's dev proxy drops `Origin` on `/ahp` | The change is in ahpw, not here | unplanned, a proposal in ahpw |
