/** #593: a restarted listener ends the Claude a crashed one left running, and nothing else. */
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { groupAlive, isPidAlive } from '../../src/lib/process.js';
import { newServeInstance, serveLockPath } from '../../src/server/instance.js';
import { endLeftoverServes } from '../../src/voice/leftover-serves.js';

const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'stephen-leftover-')));
const children: ChildProcess[] = [];
const groups: number[] = [];
afterAll(() => {
  for (const c of children) c.kill('SIGKILL');
  for (const g of groups) {
    try {
      process.kill(-g, 'SIGKILL');
    } catch {
      /* gone */
    }
  }
  rmSync(tmp, { recursive: true, force: true });
});

let n = 0;
const newHome = () => {
  const home = join(tmp, `home-${n++}`);
  mkdirSync(join(home, 'run'), { recursive: true, mode: 0o700 });
  return home;
};
const writeLock = (home: string, id: string, pid: number) => writeFileSync(serveLockPath(home, id), `${pid}\n`, { mode: 0o600 });

const SLEEP = 'setInterval(() => {}, 1000)';

/**
 * argv after `-e <script>` shows in `ps`, so `node -e … serve --instance <id>` looks like a real serve. Its own group,
 * so only the command check, not the "never our own group" guard, keeps it alive.
 */
function sleeper(...argv: string[]): Promise<number> {
  const c = spawn(process.execPath, ['-e', `console.log("up"); ${SLEEP}`, ...argv], { detached: true, stdio: ['ignore', 'pipe', 'ignore'] });
  children.push(c);
  groups.push(c.pid!);
  return new Promise((r) => c.stdout!.once('data', () => r(c.pid!)));
}

/**
 * A Claude in its own group (detached, ignores SIGTERM so only SIGKILL ends it) whose child runs
 * `serve --instance <id>`. `launcherArgv`: run it under a parent with these args (a live `listen --text`).
 */
async function leftoverGroup(id: string, launcherArgv: string[] | null = null): Promise<{ leader: number; serve: number; exit: Promise<NodeJS.Signals | null> }> {
  const claude = `const c = require("child_process").spawn(process.execPath, ["-e", ${JSON.stringify(SLEEP)}, "serve", "--confirm", "app", "--instance", "${id}"], { stdio: "ignore" });
    process.on("SIGTERM", () => {}); console.log(process.pid + " " + c.pid); ${SLEEP}`;
  const script = launcherArgv
    ? `const c = require("child_process").spawn(process.execPath, ["-e", ${JSON.stringify(claude)}], { detached: true, stdio: ["ignore", "pipe", "ignore"] }); c.stdout.pipe(process.stdout); ${SLEEP}`
    : claude;
  const c = spawn(process.execPath, ['-e', script, ...(launcherArgv ?? [])], { detached: launcherArgv === null, stdio: ['ignore', 'pipe', 'ignore'] });
  children.push(c);
  const exit = new Promise<NodeJS.Signals | null>((r) => c.once('exit', (_code, signal) => r(signal)));
  const line = await new Promise<string>((r) => c.stdout!.once('data', (d) => r(String(d))));
  const [leader, serve] = line.trim().split(' ').map(Number) as [number, number];
  groups.push(leader);
  return { leader, serve, exit };
}

async function deadPid(): Promise<number> {
  const c = spawn(process.execPath, ['-e', '']);
  await new Promise((r) => c.once('exit', r));
  return c.pid!;
}

describe('endLeftoverServes', () => {
  it('a live leftover group is ended (SIGKILL after the grace) and its lock deleted', async () => {
    const home = newHome();
    const id = newServeInstance();
    const { leader, serve, exit } = await leftoverGroup(id);
    writeLock(home, id, serve);
    expect(await endLeftoverServes(home, 300)).toBe(1);
    // We are the leader's parent: it stays a zombie (still in the group) until reaped. In real use init reaps it.
    expect(await exit).toBe('SIGKILL');
    expect(groupAlive(leader)).toBe(false);
    expect(existsSync(serveLockPath(home, id))).toBe(false);
  });

  it('a reused pid (not a serve) is left alone; its stale lock goes', async () => {
    const home = newHome();
    const id = newServeInstance();
    const pid = await sleeper('listen');
    writeLock(home, id, pid);
    expect(await endLeftoverServes(home, 300)).toBe(0);
    expect(isPidAlive(pid)).toBe(true);
    expect(existsSync(serveLockPath(home, id))).toBe(false);
  });

  it('a serve of another instance id is left alone', async () => {
    const home = newHome();
    const id = newServeInstance();
    const pid = await sleeper('serve', '--instance', newServeInstance());
    writeLock(home, id, pid);
    expect(await endLeftoverServes(home, 300)).toBe(0);
    expect(isPidAlive(pid)).toBe(true);
  });

  it("a dead pid's lock is just removed", async () => {
    const home = newHome();
    const id = newServeInstance();
    writeLock(home, id, await deadPid());
    expect(await endLeftoverServes(home, 300)).toBe(0);
    expect(existsSync(serveLockPath(home, id))).toBe(false);
  });

  it('a group still owned by a live `listen --text` is left alone', async () => {
    const home = newHome();
    const id = newServeInstance();
    const { leader, serve } = await leftoverGroup(id, ['listen', '--text', 'hi']);
    writeLock(home, id, serve);
    expect(await endLeftoverServes(home, 300)).toBe(0);
    expect(groupAlive(leader)).toBe(true);
    expect(existsSync(serveLockPath(home, id))).toBe(true);
  });

  it('no run folder: nothing to do', async () => {
    expect(await endLeftoverServes(join(tmp, 'no-such-home'), 300)).toBe(0);
  });
});
