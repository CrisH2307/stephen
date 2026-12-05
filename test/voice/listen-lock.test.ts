/** R5: one listener per home (docs/NFR-STEPHEN.md section 4: no command runs twice). */
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { runListen } from '../../src/voice/index.js';
import { ALREADY_LISTENING, claimListenLock, listenLockPath, releaseListenLock } from '../../src/voice/listen-lock.js';

const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'stephen-listen-lock-')));
const children: ChildProcess[] = [];
afterAll(() => {
  for (const c of children) c.kill('SIGKILL');
  rmSync(tmp, { recursive: true, force: true });
});

let n = 0;
const newHome = () => join(tmp, `home-${n++}`);

function writeLock(home: string, pid: number): void {
  mkdirSync(join(home, 'run'), { recursive: true, mode: 0o700 });
  writeFileSync(listenLockPath(home), `${pid}\n`, { mode: 0o600 });
}

/** A live process whose command line ends in `listen`, like `node cli.js listen`. */
async function otherListener(): Promise<number> {
  const c = spawn(process.execPath, ['-e', 'console.log("up"); setTimeout(() => {}, 60000)', 'listen'], { stdio: ['ignore', 'pipe', 'ignore'] });
  children.push(c);
  await new Promise((r) => c.stdout!.once('data', r));
  return c.pid!;
}

async function deadPid(): Promise<number> {
  const c = spawn(process.execPath, ['-e', '']);
  await new Promise((r) => c.once('exit', r));
  return c.pid!;
}

describe('listen lock', () => {
  it('the first claim writes our pid, 0600; a second listener is refused while the first lives', async () => {
    const home = newHome();
    const other = await otherListener();
    expect(claimListenLock(home, other)).toBe(true);
    expect(readFileSync(listenLockPath(home), 'utf8')).toBe(`${other}\n`);
    expect(statSync(listenLockPath(home)).mode & 0o777).toBe(0o600);
    expect(claimListenLock(home)).toBe(false);
    expect(readFileSync(listenLockPath(home), 'utf8')).toBe(`${other}\n`);
  });

  it('a lock left by a dead listener is replaced', async () => {
    const home = newHome();
    writeLock(home, await deadPid());
    expect(claimListenLock(home)).toBe(true);
    expect(readFileSync(listenLockPath(home), 'utf8')).toBe(`${process.pid}\n`);
  });

  it('a live pid that is not a listener (reused after a reboot) does not block the start', () => {
    const home = newHome();
    writeLock(home, process.ppid);
    expect(claimListenLock(home, process.pid, () => false)).toBe(true);
  });

  it('an unreadable lock is replaced, and release removes only our own lock', async () => {
    const home = newHome();
    mkdirSync(join(home, 'run'), { recursive: true });
    writeFileSync(listenLockPath(home), 'not a pid', { mode: 0o600 });
    expect(claimListenLock(home)).toBe(true);
    releaseListenLock(home, await otherListener());
    expect(existsSync(listenLockPath(home))).toBe(true);
    releaseListenLock(home);
    expect(existsSync(listenLockPath(home))).toBe(false);
  });

  it('two starters over a stale lock: only the first wins, and the run folder holds only the lock (R5b)', async () => {
    const home = newHome();
    const stale = await deadPid();
    writeLock(home, stale);
    const first = stale + 1;
    let firstWon: boolean | undefined;
    // The second starter judges the lock stale, then the first one takes it before the second removes it.
    const alive = (p: number): boolean => {
      if (p === stale && firstWon === undefined) firstWon = claimListenLock(home, first, () => false);
      return p === first;
    };
    expect(claimListenLock(home, process.pid, alive)).toBe(false);
    expect(firstWon).toBe(true);
    expect(readFileSync(listenLockPath(home), 'utf8')).toBe(`${first}\n`);
    expect(readdirSync(join(home, 'run'))).toEqual(['listen.lock']);
  });
});

describe('stephen listen and the lock', () => {
  const env = (home: string) => {
    const err: string[] = [];
    return { err, e: { loadConfig: () => ({ home, voice: { claudePath: '/usr/local/bin/claude' } }), out: () => {}, err: (l: string) => err.push(l), signals: false, cliPath: '/opt/stephen/dist/cli.js' } };
  };

  it('a second listener exits 1 with the plain line and starts nothing', async () => {
    const home = newHome();
    writeLock(home, await otherListener());
    const t = env(home);
    expect(await runListen([], t.e)).toBe(1);
    expect(t.err).toEqual([ALREADY_LISTENING]);
    expect(existsSync(join(home, 'voice'))).toBe(false);
  });

  it('--text runs next to a listener and does not take the lock', async () => {
    const home = newHome();
    const other = await otherListener();
    writeLock(home, other);
    expect(await runListen(['--text', 'open youtube', '--dry-run'], env(home).e)).toBe(0);
    expect(readFileSync(listenLockPath(home), 'utf8')).toBe(`${other}\n`);
    const free = newHome();
    expect(await runListen(['--text', 'open youtube', '--dry-run'], env(free).e)).toBe(0);
    expect(existsSync(listenLockPath(free))).toBe(false);
  });
});
