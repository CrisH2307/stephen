/** One listener per home: `<home>/run/listen.lock` holds the pid of the running `stephen listen`. */
import { closeSync, constants as fsConstants, linkSync, mkdirSync, openSync, renameSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import { commandOf } from '../lib/process.js';
import { readServeLock, removeServeLock, serveRunDir } from '../server/instance.js';

export const LISTEN_LOCK_FILE = 'listen.lock';
export const ALREADY_LISTENING = 'Stephen is already listening on this Mac. Stop the other one first.';
export const LISTEN_LOCK_FAILED = 'Stephen could not use its run folder, so it did not start. Run `stephen doctor`.';

export function listenLockPath(home: string): string {
  return join(serveRunDir(home), LISTEN_LOCK_FILE);
}

// A pid can be reused by another program after a reboot, so a live pid counts only if it still runs `listen`.
const isListener = (pid: number): boolean => /(^|\s)listen(\s|$)/.test(commandOf(pid));

let exitHook = false;

/**
 * Take the lock for `pid`. False when another live listener holds it. A lock left by a dead listener is replaced.
 * Throws when the lock cannot be written.
 */
export function claimListenLock(home: string, pid: number = process.pid, alive: (pid: number) => boolean = isListener): boolean {
  const path = listenLockPath(home);
  mkdirSync(serveRunDir(home), { recursive: true, mode: 0o700 });
  // The pid is written before the lock appears (link), so a starter never reads an empty lock and takes it for stale.
  const mine = `${path}.${pid}`;
  removeServeLock(mine);
  try {
    const fd = openSync(mine, fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL | fsConstants.O_NOFOLLOW, 0o600);
    try {
      writeSync(fd, `${pid}\n`);
    } finally {
      closeSync(fd);
    }
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        linkSync(mine, path);
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
        const holder = readServeLock(path);
        if (holder === pid) return true;
        if (holder !== null && alive(holder)) return false;
        removeStale(path, holder, `${mine}.stale`);
        continue;
      }
      if (pid === process.pid && !exitHook) {
        exitHook = true;
        process.on('exit', () => releaseListenLock(home));
      }
      return true;
    }
    return false;
  } finally {
    removeServeLock(mine);
  }
}

/**
 * Remove the lock only if it still holds the stale `holder`. A plain unlink could delete the lock another starter
 * just took, and then both would run. Rename is atomic, so we look at what we took and put back a live one.
 * ponytail: a third starter in the same instant can still slip in while the lock is away; flock if that ever matters.
 */
function removeStale(path: string, holder: number | null, aside: string): void {
  try {
    renameSync(path, aside);
  } catch {
    return;
  }
  if (readServeLock(aside) !== holder) {
    try {
      linkSync(aside, path);
    } catch {
      /* someone took the lock meanwhile */
    }
  }
  removeServeLock(aside);
}

/** Remove the lock if `pid` holds it. Never throws. */
export function releaseListenLock(home: string, pid: number = process.pid): void {
  const path = listenLockPath(home);
  if (readServeLock(path) === pid) removeServeLock(path);
}
