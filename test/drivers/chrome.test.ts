import type { SpawnOptions } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { chmodSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ConnectOptions } from 'puppeteer-core';
import { afterEach, describe, expect, it } from 'vitest';
import { CHROME_FAST_FAIL_MS, ChromeDriver, type ChromeDriverDeps, buildChromeAgentArgs } from '../../src/drivers/chrome.js';
import type { SpawnedProcess } from '../../src/drivers/util.js';
import { HubError } from '../../src/errors.js';
import { FakeBrowser, type TestConfig, makeTestConfig } from './helpers.js';

let tc: TestConfig;
afterEach(() => tc?.cleanup());

class FakeChild extends EventEmitter {
  readonly stderr = null;
  constructor(readonly pid: number) {
    super();
  }
  unref(): void {}
  kill(): boolean {
    return true;
  }
}

interface Harness {
  driver: ChromeDriver;
  spawns: { cmd: string; args: readonly string[]; opts: SpawnOptions }[];
  connects: ConnectOptions[];
  kills: number[];
  browsers: FakeBrowser[];
}

type HarnessOpts = Partial<ChromeDriverDeps> & {
  /** Fake Chrome writes DevToolsActivePort into its --user-data-dir (default true). */
  writesPort?: boolean;
  exitCode?: number;
  connectImpl?: (o: ConnectOptions) => Promise<FakeBrowser>;
};

function harness(opts: HarnessOpts = {}): Harness {
  const { writesPort = true, exitCode, connectImpl, ...deps } = opts;
  const h: Harness = { driver: undefined as unknown as ChromeDriver, spawns: [], connects: [], kills: [], browsers: [] };
  h.driver = new ChromeDriver(tc.cfg, {
    isExecutable: async () => true,
    launchTimeoutMs: 300,
    pollIntervalMs: 10,
    realRetryDelayMs: 0,
    kill: (pid) => h.kills.push(pid),
    spawn: (cmd, args, spawnOpts) => {
      h.spawns.push({ cmd, args, opts: spawnOpts });
      const child = new FakeChild(6000 + h.spawns.length);
      const dirArg = args.find((a) => a.startsWith('--user-data-dir='))!;
      const dir = dirArg.slice('--user-data-dir='.length);
      if (writesPort) setTimeout(() => writeFileSync(join(dir, 'DevToolsActivePort'), `5555\n/devtools/browser/fresh\n`), 20);
      if (exitCode !== undefined) setTimeout(() => child.emit('exit', exitCode, null), 5);
      return child as unknown as SpawnedProcess;
    },
    connect: async (o) => {
      h.connects.push(o);
      const b = connectImpl ? await connectImpl(o) : new FakeBrowser();
      h.browsers.push(b);
      return b.asBrowser();
    },
    ...deps,
  });
  return h;
}

async function expectHubError(p: Promise<unknown>, code: string, re: RegExp): Promise<HubError> {
  const e = await p.then(
    () => null,
    (err: unknown) => err,
  );
  expect(e).toBeInstanceOf(HubError);
  expect((e as HubError).code).toBe(code);
  expect((e as HubError).message).toMatch(re);
  return e as HubError;
}

function writePortFile(dir: string, port: number, path = '/devtools/browser/old'): void {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'DevToolsActivePort'), `${port}\n${path}\n`);
}

describe('buildChromeAgentArgs', () => {
  it('passes extra args verbatim (incl. quoted headless) but never --remote-allow-origins', () => {
    const args = buildChromeAgentArgs('/p/chrome', ["--headless='shell'", '--single-process', '--remote-allow-origins=*']);
    expect(args).toEqual([
      '--user-data-dir=/p/chrome',
      '--remote-debugging-port=0',
      '--remote-debugging-address=127.0.0.1',
      '--no-first-run',
      '--no-default-browser-check',
      "--headless='shell'",
      '--single-process',
      'about:blank',
    ]);
  });
});

describe('ChromeDriver real mode', () => {
  it('explains the chrome://inspect steps when DevToolsActivePort is missing', async () => {
    tc = makeTestConfig();
    const h = harness();
    const e = await expectHubError(h.driver.connect('real'), 'NEEDS_USER', /chrome:\/\/inspect\/#remote-debugging/);
    expect(e.message).toMatch(/144/);
    expect(e.message).not.toMatch(/Full Disk Access/);
    expect(e.message).toMatch(/Allow remote debugging for this browser instance/);
    expect(e.message).toMatch(/click "Allow"/);
    // #778: the person decides about Stephen's own profile.
    expect(e.message).toMatch(/ask whether Stephen may use its own Chrome profile instead, where they are not signed in/);
    expect(e.message).not.toMatch(/Alternatively use mode "agent"/);
    expect(h.connects).toHaveLength(0);
  });

  it('connects to the endpoint from DevToolsActivePort with defaultViewport null', async () => {
    tc = makeTestConfig();
    writePortFile(tc.cfg.chrome.userDataDir, 9333, '/devtools/browser/real-1');
    const h = harness();
    await h.driver.connect('real');
    expect(h.connects[0]).toEqual({ browserWSEndpoint: 'ws://127.0.0.1:9333/devtools/browser/real-1', defaultViewport: null });
    expect(h.driver.status()).toMatchObject({ connected: true, mode: 'real', protocol: 'cdp' });
    // one long-lived connection
    await h.driver.connect('real');
    expect(h.connects).toHaveLength(1);
    expect(h.spawns).toHaveLength(0);
  });

  it('maps a refused (stale) endpoint to NEEDS_USER', async () => {
    tc = makeTestConfig();
    writePortFile(tc.cfg.chrome.userDataDir, 9333);
    const h = harness({
      connectImpl: async () => {
        throw new Error('connect ECONNREFUSED 127.0.0.1:9333');
      },
    });
    await expectHubError(h.driver.connect('real'), 'NEEDS_USER', /not running or remote debugging was turned off.*chrome:\/\/inspect/);
  });

  it('times out waiting for Allow, and detaches a connection that completes late', async () => {
    tc = makeTestConfig();
    writePortFile(tc.cfg.chrome.userDataDir, 9333);
    const late = new FakeBrowser();
    let release!: () => void;
    const h = harness({
      realConnectTimeoutMs: 50,
      connectImpl: () =>
        new Promise<FakeBrowser>((resolve) => {
          release = () => resolve(late);
        }),
    });
    await expectHubError(h.driver.connect('real'), 'NEEDS_USER', /did not allow the connection.*click "Allow"/);
    release();
    await new Promise((r) => setTimeout(r, 10));
    expect(late.disconnectCalls).toBe(1);
    expect(late.closeCalls).toBe(0);
    expect(h.driver.current()).toBeNull();
  });

  it('maps a slow rejection (the person clicked Deny) to NEEDS_USER and does not retry', async () => {
    tc = makeTestConfig();
    writePortFile(tc.cfg.chrome.userDataDir, 9333);
    const clock = fakeClock();
    const h = harness({
      clock,
      realRetryDelayMs: 1000,
      connectImpl: async () => {
        clock.t += CHROME_FAST_FAIL_MS;
        throw new Error('Unexpected server response: 403');
      },
    });
    await expectHubError(h.driver.connect('real'), 'NEEDS_USER', /rejected the debugging connection.*Deny/);
    expect(h.connects).toHaveLength(1);
    expect(clock.sleeps).toEqual([]);
  });
});

function fakeClock() {
  const c = {
    t: 0,
    sleeps: [] as number[],
    onSleep: () => {},
    now: () => c.t,
    sleep: async (ms: number) => {
      c.sleeps.push(ms);
      c.t += ms;
      c.onSleep();
    },
  };
  return c;
}

describe('ChromeDriver real mode, one retry after a fast failure (#770)', () => {
  it('replays 2026-12-18: a fast reject, then the retry connects', async () => {
    tc = makeTestConfig();
    writePortFile(tc.cfg.chrome.userDataDir, 9333, '/devtools/browser/real-1');
    const clock = fakeClock();
    let calls = 0;
    const h = harness({
      clock,
      realRetryDelayMs: 1000,
      connectImpl: async () => {
        clock.t += 140;
        if (++calls === 1) throw new Error('Unexpected server response: 403');
        return new FakeBrowser();
      },
    });
    await h.driver.connect('real');
    expect(h.connects).toHaveLength(2);
    expect(clock.sleeps).toEqual([1000]);
    expect(h.driver.status()).toMatchObject({ connected: true, mode: 'real' });
  });

  it('retries a reject just under the fast line', async () => {
    tc = makeTestConfig();
    writePortFile(tc.cfg.chrome.userDataDir, 9333);
    const clock = fakeClock();
    let calls = 0;
    const h = harness({
      clock,
      connectImpl: async () => {
        clock.t += CHROME_FAST_FAIL_MS - 1;
        if (++calls === 1) throw new Error('Unexpected server response: 403');
        return new FakeBrowser();
      },
    });
    await h.driver.connect('real');
    expect(h.connects).toHaveLength(2);
  });

  it('reads a refused WebSocket that puppeteer rejects as an ErrorEvent, not an Error', async () => {
    tc = makeTestConfig();
    writePortFile(tc.cfg.chrome.userDataDir, 9333);
    const refused = Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:9333'), { code: 'ECONNREFUSED' });
    const h = harness({
      connectImpl: () => Promise.reject({ type: 'error', message: refused.message, error: refused }),
    });
    const e = await expectHubError(h.driver.connect('real'), 'NEEDS_USER', /not running or remote debugging was turned off/);
    expect(e.message).toMatch(/port 9333 refused the connection: ECONNREFUSED connect ECONNREFUSED/);
    expect(e.message).not.toMatch(/object Object/);
  });

  it('retries only once, then names the one click with the port and the raw cause', async () => {
    tc = makeTestConfig();
    writePortFile(tc.cfg.chrome.userDataDir, 9333);
    const clock = fakeClock();
    const h = harness({
      clock,
      realRetryDelayMs: 1000,
      connectImpl: async () => {
        throw new Error('Unexpected server response: 403');
      },
    });
    const e = await expectHubError(h.driver.connect('real'), 'NEEDS_USER', /turned down the connection twice/);
    expect(e.message).toMatch(/port 9333: Unexpected server response: 403/);
    expect(e.message).toMatch(/"Allow remote debugging\?" dialog that is already open.*click "Allow", then ask again/);
    expect(h.connects).toHaveLength(2);
    expect(clock.sleeps).toEqual([1000]);
  });

  it('never retries when Allow is never clicked', async () => {
    tc = makeTestConfig();
    writePortFile(tc.cfg.chrome.userDataDir, 9333);
    const clock = fakeClock();
    const h = harness({ clock, realConnectTimeoutMs: 20, connectImpl: () => new Promise<FakeBrowser>(() => {}) });
    await expectHubError(h.driver.connect('real'), 'NEEDS_USER', /did not allow the connection.*click "Allow"/);
    expect(h.connects).toHaveLength(1);
    expect(clock.sleeps).toEqual([]);
  });

  it('reads the port file again before the retry (a stale port that Chrome rewrote)', async () => {
    tc = makeTestConfig();
    const dir = tc.cfg.chrome.userDataDir;
    writePortFile(dir, 9333, '/devtools/browser/old');
    const clock = fakeClock();
    clock.onSleep = () => writePortFile(dir, 9444, '/devtools/browser/new');
    const h = harness({
      clock,
      connectImpl: async (o) => {
        if (o.browserWSEndpoint?.includes(':9333/')) throw new Error('connect ECONNREFUSED 127.0.0.1:9333');
        return new FakeBrowser();
      },
    });
    await h.driver.connect('real');
    expect(h.connects.map((c) => c.browserWSEndpoint)).toEqual([
      'ws://127.0.0.1:9333/devtools/browser/old',
      'ws://127.0.0.1:9444/devtools/browser/new',
    ]);
  });

  it('Chrome not running: refused twice gives the start-Chrome steps with the port and the code', async () => {
    tc = makeTestConfig();
    writePortFile(tc.cfg.chrome.userDataDir, 9333);
    const clock = fakeClock();
    const h = harness({
      clock,
      connectImpl: async () => {
        throw new Error('connect ECONNREFUSED 127.0.0.1:9333');
      },
    });
    const e = await expectHubError(h.driver.connect('real'), 'NEEDS_USER', /not running or remote debugging was turned off/);
    expect(e.message).toMatch(/port 9333 refused the connection: connect ECONNREFUSED/);
    expect(h.connects).toHaveLength(2);
    expect(clock.sleeps).toHaveLength(1);
  });

  it('remote debugging turned off during the wait: the retry gives the turn-it-on steps and does not connect', async () => {
    tc = makeTestConfig();
    const dir = tc.cfg.chrome.userDataDir;
    writePortFile(dir, 9333);
    const clock = fakeClock();
    clock.onSleep = () => rmSync(join(dir, 'DevToolsActivePort'));
    const h = harness({
      clock,
      connectImpl: async () => {
        throw new Error('connect ECONNREFUSED 127.0.0.1:9333');
      },
    });
    await expectHubError(h.driver.connect('real'), 'NEEDS_USER', /not accepting remote control yet.*chrome:\/\/inspect/);
    expect(h.connects).toHaveLength(1);
  });
});

describe('ChromeDriver real mode, DevToolsActivePort there but unreadable (#778)', () => {
  const asRoot = process.getuid?.() === 0;

  it.skipIf(asRoot)('says macOS refused the read, not that remote debugging is off', async () => {
    tc = makeTestConfig();
    const dir = tc.cfg.chrome.userDataDir;
    writePortFile(dir, 9222);
    chmodSync(join(dir, 'DevToolsActivePort'), 0o000);
    const h = harness();
    const e = await expectHubError(h.driver.connect('real'), 'NEEDS_USER', /macOS refused the read \(EACCES\)/);
    expect(e.message).toMatch(/Remote debugging may already be on/);
    expect(e.message).toMatch(/Privacy & Security, Full Disk Access, and switch on Stephen Helper/);
    // #778: the person decides about Stephen's own profile.
    expect(e.message).toMatch(/ask whether Stephen may use its own Chrome profile instead, where they are not signed in/);
    expect(e.message).not.toMatch(/Alternatively use mode "agent"/);
    expect(e.message).not.toMatch(/not accepting remote control yet|chrome:\/\/inspect/);
    expect(h.driver.status().detail).toMatch(/Could not read DevToolsActivePort .*EACCES/);
    expect(h.driver.status().detail).not.toMatch(/not enabled/);
    expect(h.connects).toHaveLength(0);
  });

  it('names other read errors without blaming macOS', async () => {
    tc = makeTestConfig();
    mkdirSync(join(tc.cfg.chrome.userDataDir, 'DevToolsActivePort'), { recursive: true });
    const h = harness();
    const e = await expectHubError(h.driver.connect('real'), 'NEEDS_USER', /The read failed \(EISDIR\)/);
    expect(e.message).not.toMatch(/macOS refused|System Settings|chrome:\/\/inspect/);
    expect(h.driver.status().detail).not.toMatch(/not enabled/);
  });

  it('keeps the "not enabled" steps for a malformed file', async () => {
    tc = makeTestConfig();
    mkdirSync(tc.cfg.chrome.userDataDir, { recursive: true });
    writeFileSync(join(tc.cfg.chrome.userDataDir, 'DevToolsActivePort'), 'garbage\n');
    const h = harness();
    await expectHubError(h.driver.connect('real'), 'NEEDS_USER', /chrome:\/\/inspect\/#remote-debugging/);
    expect(h.driver.status().detail).toMatch(/remote debugging is not enabled/);
  });
});

describe('ChromeDriver agent mode', () => {
  it.skipIf(process.getuid?.() === 0)('treats an unreadable DevToolsActivePort as stale and relaunches', async () => {
    tc = makeTestConfig();
    writePortFile(tc.cfg.chrome.agentProfileDir, 7001, '/devtools/browser/locked');
    chmodSync(join(tc.cfg.chrome.agentProfileDir, 'DevToolsActivePort'), 0o000);
    const h = harness();
    await h.driver.connect('agent');
    expect(h.spawns).toHaveLength(1);
    expect(h.connects.map((c) => c.browserWSEndpoint)).toEqual(['ws://127.0.0.1:5555/devtools/browser/fresh']);
  });

  it('spawns detached with the agent profile and connects via the fresh DevToolsActivePort', async () => {
    tc = makeTestConfig({ chrome: { extraArgs: ['--headless=new'] } });
    const h = harness();
    await h.driver.connect('agent');
    expect(existsSync(tc.cfg.chrome.agentProfileDir)).toBe(true);
    expect(h.spawns).toHaveLength(1);
    expect(h.spawns[0]!.cmd).toBe(tc.cfg.chrome.executablePath);
    expect(h.spawns[0]!.args).toEqual(buildChromeAgentArgs(tc.cfg.chrome.agentProfileDir, ['--headless=new']));
    expect(h.spawns[0]!.opts).toMatchObject({ detached: true, stdio: 'ignore' });
    expect(h.connects.map((c) => c.browserWSEndpoint)).toEqual(['ws://127.0.0.1:5555/devtools/browser/fresh']);
  });

  it('reattaches to a live agent Chrome without spawning', async () => {
    tc = makeTestConfig();
    writePortFile(tc.cfg.chrome.agentProfileDir, 7001, '/devtools/browser/live');
    const h = harness();
    await h.driver.connect('agent');
    expect(h.spawns).toHaveLength(0);
    expect(h.connects.map((c) => c.browserWSEndpoint)).toEqual(['ws://127.0.0.1:7001/devtools/browser/live']);
    expect(h.driver.status().detail).toMatch(/Reattached/);
  });

  it('deletes a stale DevToolsActivePort and relaunches', async () => {
    tc = makeTestConfig();
    writePortFile(tc.cfg.chrome.agentProfileDir, 7001, '/devtools/browser/stale');
    const h = harness({
      connectImpl: async (o) => {
        if (o.browserWSEndpoint?.includes('stale')) throw new Error('connect ECONNREFUSED');
        return new FakeBrowser();
      },
    });
    await h.driver.connect('agent');
    expect(h.spawns).toHaveLength(1);
    expect(h.connects.map((c) => c.browserWSEndpoint)).toEqual([
      'ws://127.0.0.1:7001/devtools/browser/stale',
      'ws://127.0.0.1:5555/devtools/browser/fresh',
    ]);
  });

  it('reports a missing Chrome binary with the config key', async () => {
    tc = makeTestConfig();
    const h = harness({ isExecutable: async () => false });
    await expectHubError(h.driver.connect('agent'), 'NOT_CONNECTED', /Chrome was not found at .*chrome\.executablePath/);
  });

  it('kills a Chrome it spawned that never opens its port', async () => {
    tc = makeTestConfig();
    const h = harness({ writesPort: false });
    await expectHubError(h.driver.connect('agent'), 'NOT_CONNECTED', /did not open its debugging port/);
    expect(h.kills).toEqual([6001]);
  });

  it('reports an immediate exit (profile in use) without waiting for the timeout', async () => {
    tc = makeTestConfig();
    const h = harness({ writesPort: false, exitCode: 0, launchTimeoutMs: 10_000 });
    const t0 = Date.now();
    await expectHubError(h.driver.connect('agent'), 'NOT_CONNECTED', /exited right after launch.*already using the profile/);
    expect(Date.now() - t0).toBeLessThan(2000);
  });

  it('disconnect() never closes, and switching modes disconnects first', async () => {
    tc = makeTestConfig();
    writePortFile(tc.cfg.chrome.userDataDir, 9333);
    const h = harness();
    await h.driver.connect('agent');
    await h.driver.connect('real');
    expect(h.browsers[0]!.disconnectCalls).toBe(1);
    expect(h.driver.status().mode).toBe('real');
    await h.driver.disconnect();
    await h.driver.disconnect();
    expect(h.browsers.map((b) => b.closeCalls)).toEqual([0, 0]);
    expect(h.driver.status().connected).toBe(false);
  });

  it('status reflects a dropped connection', async () => {
    tc = makeTestConfig();
    const h = harness();
    await h.driver.connect('agent');
    h.browsers[0]!.drop();
    expect(h.driver.status()).toMatchObject({ connected: false, mode: null });
    expect(h.driver.status().detail).toMatch(/connection lost/);
  });
});
