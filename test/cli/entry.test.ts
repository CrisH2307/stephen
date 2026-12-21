/**
 * #109: cli-main.js runs `main` only when cli.js calls it. Importing it (tests do) used to start `serve`, a real MCP
 * server in the test process, whose late `console.log = console.error` made the doctor test in test/compat.test.ts read nothing.
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';

const tmp = mkdtempSync(join(tmpdir(), 'stephen-entry-'));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

describe('cli entry (#109, #580)', () => {
  it('importing cli-main.js starts nothing and leaves console.log alone', async () => {
    const log = console.log;
    const monitors = process.listenerCount('uncaughtExceptionMonitor');
    const keep = { HOME: process.env.HOME, STEPHEN_HOME: process.env.STEPHEN_HOME, STEPHEN_CONFIG: process.env.STEPHEN_CONFIG };
    // In case it does start: never against the real home.
    process.env.HOME = tmp;
    process.env.STEPHEN_HOME = join(tmp, '.stephen');
    process.env.STEPHEN_CONFIG = join(tmp, 'none.json');
    try {
      await import('../../src/cli-main.js');
      await new Promise((r) => setTimeout(r, 200)); // serve swapped console.log again after async imports
      expect(console.log).toBe(log);
      expect(process.listenerCount('uncaughtExceptionMonitor')).toBe(monitors);
    } finally {
      for (const [k, v] of Object.entries(keep)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
    }
  });

  const dist = resolve('dist/cli.js');
  it.skipIf(!existsSync(dist))('the built cli still runs as the program, directly and through a bin link', () => {
    const bin = join(tmp, 'stephen-bin');
    symlinkSync(dist, bin);
    for (const p of [dist, bin]) {
      const r = spawnSync(process.execPath, [p, 'help'], { encoding: 'utf8', timeout: 30_000, env: { ...process.env, HOME: tmp, STEPHEN_HOME: join(tmp, '.stephen') } });
      expect(r.status).toBe(0);
      expect(r.stdout).toContain('Usage:');
    }
  });

  it.skipIf(!existsSync(dist))('the built cli still starts on a Node without the compile cache call (Node 20)', () => {
    const noCache = 'data:text/javascript,import m from "node:module"; delete m.enableCompileCache;';
    const r = spawnSync(process.execPath, ['--import', noCache, dist, '--version'], { encoding: 'utf8', timeout: 30_000, env: { ...process.env, HOME: tmp, STEPHEN_HOME: join(tmp, '.stephen') } });
    expect(r.status).toBe(0);
    expect(r.stdout.trim()).toMatch(/^\d+\.\d+\.\d+/);
  });

  it('bare `stephen` typed in a terminal prints the help and exits 0 instead of waiting as a server', async () => {
    const { main } = await import('../../src/cli-main.js');
    const tty = Object.getOwnPropertyDescriptor(process.stdin, 'isTTY');
    Object.defineProperty(process.stdin, 'isTTY', { value: true, configurable: true });
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    try {
      expect(await main([])).toBe(0);
      expect(String(log.mock.calls[0]?.[0])).toContain('Usage:');
    } finally {
      log.mockRestore();
      if (tty) Object.defineProperty(process.stdin, 'isTTY', tty);
      else delete (process.stdin as { isTTY?: boolean }).isTTY;
    }
  });

  it.skipIf(!existsSync(dist))('bare `stephen` over a pipe (how Claude Code starts it) still serves MCP', async () => {
    const p = spawn(process.execPath, [dist], { stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, HOME: tmp, STEPHEN_HOME: join(tmp, '.stephen'), STEPHEN_CONFIG: join(tmp, 'none.json') } });
    try {
      const err = await new Promise<string>((done, fail) => {
        let text = '';
        const t = setTimeout(() => fail(new Error(`no ready line: ${text}`)), 30_000);
        p.stderr.on('data', (d: Buffer) => {
          text += d.toString();
          if (/\] ready/.test(text)) { clearTimeout(t); done(text); }
        });
        p.on('exit', (code) => { clearTimeout(t); fail(new Error(`exited ${code}: ${text}`)); });
      });
      expect(err).toMatch(/\] ready/);
    } finally {
      p.kill();
    }
  }, 40_000);
});
