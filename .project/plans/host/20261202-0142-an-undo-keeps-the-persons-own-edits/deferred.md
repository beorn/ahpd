---
title: An undo keeps the person's own edits - deferred
date: 2026-12-02
---

The old operation stays until its clients move.

| What | Why it waits | Where it goes |
| --- | --- | --- |
| Remove `revert` from Session and This Turn | ahpapp still calls it, and it keeps its whole-file behaviour until then | unplanned |
