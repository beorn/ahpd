/**
 * A folder taken as a lock, for the fakes.
 *
 * `docker.mjs` and `devcontainer.mjs` each write one state file a call at a
 * time, and both hold it by making the same kind of folder. This module keeps
 * that lock, the wait for a folder being let go, and the rename that puts a
 * written state in place, in one place.
 */

import { mkdirSync, renameSync, rmdirSync, statSync } from 'node:fs';

/*
 * How long a `mkdir` refused with EPERM or EACCES is tried again. Windows
 * answers so while another call's `rmdir` of the lock is still pending, which
 * is the lock being let go rather than a folder this call may not write.
 */
const REFUSED_FOR = 5_000;
const pause = new Int32Array(new SharedArrayBuffer(4));

/**
 * Make a folder, answered by whether this call made it.
 *
 * True when it was made, false when another call made it first. A refusal
 * Windows gives while a folder is still being let go is tried every 2 ms for
 * `REFUSED_FOR`, then thrown.
 */
export const makeFolder = (path) => {
  const refusedUntil = Date.now() + REFUSED_FOR;
  for (;;) {
    try {
      mkdirSync(path);
      return true;
    }
    catch (error) {
      if (error.code === 'EEXIST') return false;
      if (error.code !== 'EPERM' && error.code !== 'EACCES') throw error;
      if (Date.now() > refusedUntil) throw error;
      Atomics.wait(pause, 0, 0, 2);
    }
  }
};

/**
 * Rename over a file, again on a refusal: Windows will not rename over a file
 * another process has open, and a test reading the state between calls is one.
 * Linux never refuses, so this loop runs once there.
 *
 * Here rather than in each fake: the copy in `docker.mjs` lost its `pause` when
 * the lock moved into this module, and every refusal threw a ReferenceError
 * that failed the call - the Windows-only attachments hang.
 */
export const replaceFile = (from, to) => {
  for (let tries = 0; ; tries++) {
    try {
      renameSync(from, to);
      return;
    }
    catch (error) {
      if ((error.code !== 'EPERM' && error.code !== 'EBUSY' && error.code !== 'EACCES') || tries >= 100) throw error;
      Atomics.wait(pause, 0, 0, 10);
    }
  }
};

/**
 * Take a lock folder, removing one older than `stale` that a dead call left.
 *
 * Returns once the folder is this call's; the caller lets it go.
 */
export const takeLock = (lock, stale) => {
  while (!makeFolder(lock)) {
    try {
      if (Date.now() - statSync(lock).mtimeMs > stale) rmdirSync(lock);
    }
    catch {}
    Atomics.wait(pause, 0, 0, 2);
  }
};
