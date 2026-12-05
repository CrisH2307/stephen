/** No command runs twice after a crash (docs/design/LISTENER-RESTART.md): end what a killed listener left running. */
import { execFileSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { groupAlive, isPidAlive, killGroup, sleep } from '../lib/process.js';
import { readServeLock, removeServeLock, serveRunDir } from '../server/instance.js';

const LOCK_RE = /^serve-([0-9a-f]{32})\.lock$/;

// -ww: `--instance <id>` sits at the end of a long line, and ps can cut it to COLUMNS. Timeout: start must not hang.
function ps(pid: number, field: 'pgid' | 'ppid' | 'command'): string {
  try {
    return execFileSync('ps', ['-ww', '-o', `${field}=`, '-p', String(pid)], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 2000 }).trim();
  } catch {
    return '';
  }
}

function psNumber(pid: number, field: 'pgid' | 'ppid'): number | null {
  const n = Number(ps(pid, field));
  return Number.isInteger(n) && n > 0 ? n : null;
}

/**
 * Call only while holding the listen lock, before app.sock opens. Every `serve-<id>.lock` whose pid still runs
 * `serve --instance <id>` belongs to a Claude whose listener died by SIGKILL or a crash: SIGTERM its process group,
 * SIGKILL after `graceMs`, delete the lock. A pid reused by another program is never signalled. A group whose leader's
 * parent is a live `listen` (a `listen --text` one-shot in a terminal) is left alone. Returns how many groups it ended.
 */
export async function endLeftoverServes(home: string, graceMs = 2000): Promise<number> {
  const dir = serveRunDir(home);
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return 0;
  }
  const own = psNumber(process.pid, 'pgid');
  const groups: number[] = [];
  const locks: string[] = [];
  for (const name of names) {
    const id = LOCK_RE.exec(name)?.[1];
    if (!id) continue;
    const path = join(dir, name);
    const pid = readServeLock(path);
    if (pid === null) continue;
    if (!isPidAlive(pid) || !new RegExp(`(^|\\s)serve\\s(.*\\s)?--instance ${id}(\\s|$)`).test(ps(pid, 'command'))) {
      removeServeLock(path);
      continue;
    }
    const pgid = psNumber(pid, 'pgid');
    if (pgid === null || pgid <= 1 || pgid === own) continue;
    const parent = psNumber(pgid, 'ppid');
    if (parent !== null && parent !== process.pid && /(^|\s)listen(\s|$)/.test(ps(parent, 'command'))) continue;
    if (killGroup(pgid, 'SIGTERM')) groups.push(pgid);
    locks.push(path);
  }
  for (let waited = 0; waited < graceMs && groups.some(groupAlive); waited += 100) await sleep(100);
  for (const g of groups) if (groupAlive(g)) killGroup(g, 'SIGKILL');
  for (const path of locks) removeServeLock(path);
  return groups.length;
}
