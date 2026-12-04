---
title: A skill completion is a link to its file - deferred
date: 2026-12-02
---

The host side is built, and ahpw has not been changed in this repository.

| What | Why it waits | Where it goes |
| --- | --- | --- |
| ahpw's `host-commands.ts` reads the resource shape | ahpw reads the command shape only, so its `/` menu loses the skills until it changes. The two must merge together. | A companion plan in ahpw's `composer` domain |
