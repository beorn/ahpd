---
title: Changesets list every repository's changes - deferred
date: 2026-12-02
---

The build left one gap, which task 01's steps did not cover.

| What | Why it waits | Where it goes |
| --- | --- | --- |
| The session catalogue reads its scopes from every folder | It reads the first folder only, so a session whose first folder is a plain folder with nested repositories does not advertise Uncommitted, though a subscription still merges | unplanned |
