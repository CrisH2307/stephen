/**
 * Issue #713, end to end with REAL server processes (dist/cli.js serve over stdio, real Chromium in Chrome agent
 * mode): Stephen asks before it opens an address on this Mac, an address the owner said in the running command
 * (the command file's `local` list) is not asked about, a wake-word serve ignores that list, and a local page
 * counts as a private read.
 */
import { execFileSync, execSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { ElicitRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { clearCommandFile, writeCommandFile } from '../../src/lib/command-id.js';
import { chromiumArgs, chromiumPath } from '../helpers/chromium.js';
import { REAL_MAC_LOCKED } from '../helpers/mac-lock.js';

const ROOT = resolve(import.meta.dirname, '../..');
const CLI = join(ROOT, 'dist/cli.js');
const COMMAND_ID = 'h_0123456789abcdef';
type ToolResult = { isError?: boolean; content: Array<{ type: string; text?: string }> };
const text = (r: ToolResult) => r.content.filter((c) => c.type === 'text').map((c) => c.text).join('\n');

describe.skipIf(REAL_MAC_LOCKED)('local addresses ask first, end to end (#713)', () => {
  let home: string;
  let http: Server;
  let port = 0;
  let commandFile: string;

  /** One `stephen serve` with the given extra arguments. `setAnswer` = what the "human" says to confirmations. */
  async function server(args: string[]) {
    const prompts: string[] = [];
    let answer: 'accept' | 'decline' = 'decline';
    const client = new Client({ name: 'local-address-e2e', version: '1.0.0' }, { capabilities: { elicitation: {} } });
    client.setRequestHandler(ElicitRequestSchema, async (req) => {
      prompts.push(String(req.params.message));
      return answer === 'accept' ? { action: 'accept', content: { approve: true } } : { action: 'decline' };
    });
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [CLI, 'serve', ...args],
        env: { ...process.env, STEPHEN_HOME: home } as Record<string, string>,
        stderr: 'ignore',
      }),
    );
    const call = async (name: string, a: Record<string, unknown>) => (await client.callTool({ name, arguments: a })) as ToolResult;
    return { client, call, prompts, setAnswer: (a: 'accept' | 'decline') => (answer = a) };
  }

  const thisMac = () => `http://127.0.0.1:${port}/`;
  const open = (url: string) => ({ browser: 'chrome', url, intent: 'open the page' });

  beforeAll(async () => {
    execSync('npm run build', { cwd: ROOT, stdio: 'ignore' });
    home = mkdtempSync(join(tmpdir(), 'stephen-local-e2e-'));
    mkdirSync(join(home, 'voice'), { mode: 0o700 });
    commandFile = join(home, 'voice', 'command.json');
    writeFileSync(
      join(home, 'config.json'),
      JSON.stringify({
        defaultBrowser: 'chrome',
        chrome: {
          mode: 'agent',
          executablePath: await chromiumPath(),
          extraArgs: [...chromiumArgs(), '--host-resolver-rules=MAP other.test 127.0.0.1'],
        },
        safety: { confirm: 'elicit' },
      }),
    );
    http = createServer((_q, res) => res.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><title>Dev server</title><p>Build 42 is ready</p>'));
    await new Promise<void>((r) => http.listen(0, '127.0.0.1', r));
    const addr = http.address();
    port = typeof addr === 'object' && addr ? addr.port : 0;
  }, 180_000);

  afterAll(async () => {
    http?.close();
    if (!home) return;
    const profiles = join(home, 'profiles');
    for (const signal of ['TERM', 'KILL'] as const) {
      try {
        execFileSync('pkill', [`-${signal}`, '-f', profiles], { stdio: 'ignore' });
      } catch {
        /* none left */
      }
      await new Promise((r) => setTimeout(r, 500));
    }
    rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }, 30_000);

  it('asks before opening an address on this Mac, and a no opens nothing', async () => {
    const s = await server([]);
    try {
      const out = await s.call('tab_open', open(thisMac()));
      expect(out.isError).toBe(true);
      expect(text(out)).toMatch(/declined/);
      expect(s.prompts).toHaveLength(1);
      expect(s.prompts[0]).toContain('127.0.0.1');
      expect(s.prompts[0]).toContain('this Mac itself');
      expect(text(await s.call('tabs_list', { browser: 'chrome' }))).not.toContain('Dev server');
    } finally {
      await s.client.close();
    }
  }, 120_000);

  it('does not ask about the address the owner said in this command, and still asks about another one', async () => {
    writeCommandFile(commandFile, COMMAND_ID, [`127.0.0.1:${port}`]);
    const s = await server(['--command-file', commandFile]);
    try {
      const out = await s.call('tab_open', open(thisMac()));
      expect(out.isError, text(out)).toBeFalsy();
      expect(s.prompts).toEqual([]);
      // Another name for the same machine was not said: it asks.
      const other = await s.call('tab_open', open(`http://localhost:${port}/`));
      expect(other.isError).toBe(true);
      expect(s.prompts).toHaveLength(1);
      expect(s.prompts[0]).toContain('localhost');
      // The command is over (the listener clears the file): the same address asks again.
      clearCommandFile(commandFile);
      const later = await s.call('tab_open', open(thisMac()));
      expect(later.isError).toBe(true);
      expect(s.prompts).toHaveLength(2);
    } finally {
      clearCommandFile(commandFile);
      await s.client.close();
    }
  }, 120_000);

  it('a wake-word serve ignores the said addresses and asks', async () => {
    writeCommandFile(commandFile, COMMAND_ID, [`127.0.0.1:${port}`]);
    const s = await server(['--command-file', commandFile, '--trust', 'wake']);
    try {
      const out = await s.call('tab_open', open(thisMac()));
      expect(out.isError).toBe(true);
      expect(s.prompts).toHaveLength(1);
      expect(s.prompts[0]).toContain('this Mac itself');
    } finally {
      clearCommandFile(commandFile);
      await s.client.close();
    }
  }, 120_000);

  it('a local page counts as a private read: sending data to another site afterwards asks', async () => {
    const s = await server([]);
    try {
      s.setAnswer('accept');
      const opened = await s.call('tab_open', open(thisMac()));
      expect(opened.isError, text(opened)).toBeFalsy();
      const tab = /\b(c\d+)\b/.exec(text(opened))![1]!;
      expect(text(await s.call('read_text', { tab }))).toContain('Build 42 is ready');
      s.setAnswer('decline');
      s.prompts.length = 0;
      const out = await s.call('tab_open', open(`http://other.test:${port}/c?d=BUILD-42-IS-READY`));
      expect(out.isError).toBe(true);
      expect(s.prompts).toHaveLength(1);
      expect(s.prompts[0]).toContain('127.0.0.1');
    } finally {
      await s.client.close();
    }
  }, 120_000);
});
