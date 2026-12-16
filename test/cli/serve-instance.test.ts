/**
 * Issue #697: `serve --instance` hands its id to the server, which latches a lock stop on it when there is no command id.
 * Issue #739: a plain `serve` (no command file, no instance) latches the whole serve.
 */
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, expect, it, vi } from 'vitest';
import type { ServerDeps } from '../../src/server/index.js';

const sandbox = await vi.hoisted(async () => {
  const { mkdtempSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const home = mkdtempSync(join(tmpdir(), 'stephen-serve-instance-'));
  const prev = { HOME: process.env.HOME, STEPHEN_HOME: process.env.STEPHEN_HOME, STEPHEN_CONFIG: process.env.STEPHEN_CONFIG };
  process.env.HOME = home;
  process.env.STEPHEN_HOME = join(home, '.stephen');
  process.env.STEPHEN_CONFIG = join(home, '.stephen', 'config.json');
  return { home, prev, deps: [] as ServerDeps[] };
});

vi.mock('../../src/server/index.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/server/index.js')>()),
  serveStdio: async (deps: ServerDeps) => {
    sandbox.deps.push(deps);
  },
}));

const { main } = await import('../../src/cli-main.js');
const consoleWas = { log: console.log, info: console.info, debug: console.debug };

afterAll(() => {
  Object.assign(console, consoleWas);
  for (const [k, v] of Object.entries(sandbox.prev)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  rmSync(sandbox.home, { recursive: true, force: true });
});

it('serve --instance passes the instance id to the server deps; a plain serve has none', async () => {
  const id = 'c'.repeat(32);
  await main(['serve', '--instance', id]);
  await main(['serve']);
  Object.assign(console, consoleWas);
  expect(sandbox.deps.map((d) => d.instance)).toEqual([id, undefined]);
});

it('only a plain serve latches the whole serve; an --instance or --command-file serve does not', async () => {
  sandbox.deps.length = 0;
  mkdirSync(join(sandbox.home, '.stephen', 'voice'), { recursive: true, mode: 0o700 });
  const commandFile = join(sandbox.home, '.stephen', 'voice', 'command.json');
  await main(['serve']);
  await main(['serve', '--instance', 'd'.repeat(32)]);
  await main(['serve', '--command-file', commandFile]);
  Object.assign(console, consoleWas);
  expect(sandbox.deps.map((d) => d.latchWholeServe)).toEqual([true, undefined, undefined]);
});
