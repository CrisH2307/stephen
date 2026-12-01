/** One listener per home: `<home>/run/listen.lock` holds the pid of the running `stephen listen`. */
import { closeSync, constants as fsConstants, mkdirSync, openSync, writeSync } from 'node:fs';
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
  for (let attempt = 0; attempt < 2; attempt++) {
    let fd: number;
    try {
      fd = openSync(path, fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL | fsConstants.O_NOFOLLOW, 0o600);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
      const holder = readServeLock(path);
      if (holder === pid) return true;
      if (holder !== null && alive(holder)) return false;
      removeServeLock(path);
      continue;
    }
    try {
      writeSync(fd, `${pid}\n`);
    } finally {
      closeSync(fd);
    }
    if (pid === process.pid && !exitHook) {
      exitHook = true;
      process.on('exit', () => releaseListenLock(home));
    }
    return true;
  }
  return false;
}

/** Remove the lock if `pid` holds it. Never throws. */
export function releaseListenLock(home: string, pid: number = process.pid): void {
  const path = listenLockPath(home);
  if (readServeLock(path) === pid) removeServeLock(path);
}
