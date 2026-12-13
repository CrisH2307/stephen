/**
 * The fake zen (test/helpers/fake-zen.ts) runs its Chrome headless even when a caller forgets the flag. A visible
 * test window on a Mac took a real click and failed the selftest checkbox check once (#410, same cause as #456).
 * On a Mac the first case fails without the guard: Chrome reports a normal "Chrome/..." user agent. On Linux the
 * caller's CI flags are kept (minus their headless flag here), so the case checks the guard there too.
 */
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import puppeteer from 'puppeteer-core';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { chromiumArgs, chromiumPath } from './chromium.js';
import { writeFakeZen } from './fake-zen.js';

let home: string;
let fakeZen: string;

beforeAll(async () => {
  home = mkdtempSync(join(tmpdir(), 'bh-fake-zen-'));
  fakeZen = await writeFakeZen(home, await chromiumPath());
}, 60_000);

afterAll(() => {
  if (!home) return;
  try {
    execFileSync('pkill', ['-KILL', '-f', home], { stdio: 'ignore' });
  } catch {
    /* none left */
  }
  rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

/** The main Chrome process on `profile` in the process list, if it is there (child processes carry --type=). */
function chromeLine(profile: string): string | undefined {
  return execFileSync('ps', ['-eo', 'args='])
    .toString()
    .split('\n')
    .find((l) => l.includes(`--user-data-dir=${profile}`) && !l.includes('--type='));
}

/** The port file as the fake zen reads it: it waits for both lines, the port and the path. */
function portFile(profile: string): 'written' | 'incomplete' | 'missing' {
  try {
    const [port, path] = readFileSync(join(profile, 'DevToolsActivePort'), 'utf8').split(/\r?\n/);
    return port && path ? 'written' : 'incomplete';
  } catch {
    return 'missing';
  }
}

/** How far Chrome got on `profile`, for a start that printed no url: the next such failure names its cause (#109). */
function startTrace(profile: string): string {
  return `Chrome process: ${chromeLine(profile) ? 'alive' : 'not found'}. DevToolsActivePort: ${portFile(profile)}.`;
}

/** Starts a fake zen on a fresh profile and resolves with its BiDi url. */
function start(
  profile: string,
  extras: string[],
  zen = fakeZen,
  waitMs = 45_000,
): Promise<{ proc: ChildProcess; url: string }> {
  mkdirSync(profile);
  const proc = spawn(zen, ['--profile', profile, ...extras], { stdio: ['ignore', 'ignore', 'pipe'] });
  return new Promise((done, fail) => {
    let err = '';
    const wait = setTimeout(() => {
      const said = `${startTrace(profile)} Chrome said:\n${err.slice(-4000)}`;
      fail(new Error(`fake zen: no BiDi url after ${waitMs / 1000} s. ${said}`));
      proc.kill('SIGTERM');
    }, waitMs).unref();
    proc.stderr!.on('data', (c: Buffer) => {
      err += c.toString();
      const m = /WebDriver BiDi listening on (ws:\/\/\S+)/.exec(err);
      if (!m?.[1]) return;
      clearTimeout(wait);
      done({ proc, url: m[1] });
    });
    proc.on('exit', (code) => {
      clearTimeout(wait);
      fail(new Error(`fake zen exited ${code}: ${err}`));
    });
  });
}

async function userAgent(url: string): Promise<string> {
  const browser = await puppeteer.connect({ browserWSEndpoint: url + '/session', protocol: 'webDriverBiDi' });
  try {
    const page = await browser.newPage();
    return await page.evaluate(() => navigator.userAgent);
  } finally {
    await browser.disconnect();
  }
}

/** The --headless flags on the main Chrome process for `profile`. */
function headlessFlags(profile: string): string[] {
  return (chromeLine(profile) ?? '').split(/\s+/).filter((a) => a.startsWith('--headless'));
}

/** A fake zen whose "Chrome" is a node script that stays alive and opens no debug port; `port` is its port file, if any. */
async function stalledZen(name: string, port?: string): Promise<string> {
  const dir = join(home, name);
  mkdirSync(dir);
  const chrome = join(dir, 'chrome');
  const write =
    port === undefined
      ? ''
      : `const dir = process.argv.find((a) => a.startsWith('--user-data-dir=')).slice(16);
require('node:fs').writeFileSync(dir + '/DevToolsActivePort', ${JSON.stringify(port)});`;
  writeFileSync(chrome, `#!${process.execPath}\n${write}\nsetInterval(() => {}, 1000);\n`);
  chmodSync(chrome, 0o755);
  return writeFakeZen(dir, chrome);
}

describe('fake zen: Chrome always headless', () => {
  it('a caller with no headless flag still gets a headless Chrome', async () => {
    const extras = chromiumArgs().filter((a) => !a.startsWith('--headless'));
    const profile = join(home, 'no-flag');
    const { proc, url } = await start(profile, extras);
    try {
      expect(await userAgent(url)).toContain('HeadlessChrome');
      expect(headlessFlags(profile)).toEqual(['--headless']);
    } finally {
      proc.kill('SIGTERM');
    }
  }, 60_000);

  it("a caller's own headless flag is kept, not doubled", async () => {
    const profile = join(home, 'own-flag');
    const { proc, url } = await start(profile, chromiumArgs());
    try {
      expect(await userAgent(url)).toContain('HeadlessChrome');
      expect(headlessFlags(profile)).toHaveLength(1);
    } finally {
      proc.kill('SIGTERM');
    }
  }, 60_000);
});

describe('fake zen: a start that prints no url says how far Chrome got (#109)', () => {
  /** Runs `zen` on a fresh profile until the trace reads `want`; a slow machine only makes this take longer. */
  async function traceBecomes(zen: string, profile: string, want: string): Promise<void> {
    mkdirSync(profile);
    const proc = spawn(zen, ['--profile', profile], { stdio: 'ignore' });
    try {
      await expect.poll(() => startTrace(profile), { timeout: 30_000, interval: 50 }).toBe(want);
    } finally {
      proc.kill('SIGTERM');
    }
  }

  it('Chrome is alive and wrote no port file', async () => {
    const zen = await stalledZen('stalled');
    await traceBecomes(zen, join(home, 'stalled-profile'), 'Chrome process: alive. DevToolsActivePort: missing.');
  });

  it('Chrome is alive and its port file has the port but not the path yet', async () => {
    const zen = await stalledZen('half', '9222\n');
    await traceBecomes(zen, join(home, 'half-profile'), 'Chrome process: alive. DevToolsActivePort: incomplete.');
  });

  it('Chrome is alive and its port file is whole', async () => {
    const zen = await stalledZen('whole', '9222\n/devtools/browser/x\n');
    await traceBecomes(zen, join(home, 'whole-profile'), 'Chrome process: alive. DevToolsActivePort: written.');
  });

  it('Chrome never started', () => {
    expect(startTrace(join(home, 'never-started'))).toBe('Chrome process: not found. DevToolsActivePort: missing.');
  });

  it('the failure carries the trace, before what Chrome said', async () => {
    // Either trace is right here: the wait can end before or after the stand-in Chrome shows in the process list.
    await expect(start(join(home, 'no-url-profile'), [], await stalledZen('no-url'), 300)).rejects.toThrow(
      /^fake zen: no BiDi url after 0\.3 s\. Chrome process: (alive|not found)\. DevToolsActivePort: missing\. Chrome said:\n/,
    );
  });
});

describe('fake zen: the wait stops only a start that printed no url', () => {
  it('a start that printed its url is still running after the wait', async () => {
    const zen = await stalledZen('late', '9222\n/devtools/browser/x\n');
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const { proc } = await start(join(home, 'late-profile'), [], zen);
      vi.advanceTimersByTime(45_000);
      expect(proc.killed).toBe(false);
      proc.kill('SIGTERM');
    } finally {
      vi.useRealTimers();
    }
  });
});
