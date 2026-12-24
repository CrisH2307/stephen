/**
 * Issue #779: a tab_open or browser_connect that cannot reach the browser is audited as an error, and its step says
 * it failed. Real server, real gate and real audit log; the fake browser refuses the connection.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { afterAll, describe, expect, it } from 'vitest';
import { commandSteps } from '../../src/app/steps.js';
import { loadConfig, type UserConfig } from '../../src/config.js';
import { AuditLog } from '../../src/safety/audit.js';
import { createSafety } from '../../src/safety/index.js';
import { buildServer, type ServerDeps } from '../../src/server/index.js';
import { readToolLog } from '../../src/server/tool-log.js';
import type { ConfirmOutcome, ConfirmPrompt } from '../../src/types.js';
import { standardMac } from '../desktop/fakes.js';
import { FakeConfirmer, FakeManager, FakePage, makeEngine } from './fakes.js';

const tmp = mkdtempSync(join(tmpdir(), 'stephen-779-'));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));
let n = 0;

async function realServer(overrides: UserConfig = {}, confirmer = new FakeConfirmer()) {
  const home = join(tmp, `home-${++n}`);
  const cfg = loadConfig(overrides, { HOME: tmp, STEPHEN_HOME: home });
  const manager = new FakeManager();
  manager.addPage('z1', new FakePage('https://example.com/page', 'Example'));
  const mac = standardMac();
  const log = join(home, 'tools.jsonl');
  const deps = {
    cfg,
    manager,
    engine: makeEngine(),
    safetyFactory: (c, d) => createSafety(c, { ...d, confirmer }),
    confirmerFactory: () => confirmer,
    orphanWaitMs: 200,
    toolLog: log,
    desktop: mac.deps(),
  } as ServerDeps;
  const client = new Client({ name: 't', version: '1' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([buildServer(deps).connect(b), client.connect(a)]);
  const call = async (name: string, args: Record<string, unknown> = {}) => (await client.callTool({ name, arguments: args })) as CallToolResult;
  const audit = async () => (await new AuditLog({ path: cfg.auditLogPath }).recent(100)).reverse();
  const steps = async () => commandSteps(await audit(), readToolLog(log), 0, Date.now() + 10_000);
  return { manager, mac, call, audit, steps };
}

const intent = 'open the page';

describe('a browser that cannot be reached is audited as an error (#779)', () => {
  it('tab_open with a url: the driver refuses the connection, the audit line is "error" and the step is failed', async () => {
    const s = await realServer();
    s.manager.unreachable.add('chrome');
    const res = await s.call('tab_open', { browser: 'chrome', url: 'example.com', intent });
    expect(res.isError).toBe(true);
    const errors = (await s.audit()).filter((e) => e.tool === 'tab_open' && e.outcome === 'error');
    expect(errors).toHaveLength(1);
    expect(errors[0]?.error).toMatch(/chrome is not open for Stephen/);
    expect(await s.steps()).toEqual([{ text: 'Tried to open a tab, it failed', status: 'failed' }]);
  });

  it('browser_connect: the driver refuses the connection, the audit line is "error" and the step is failed', async () => {
    const s = await realServer();
    s.manager.unreachable.add('chrome');
    const res = await s.call('browser_connect', { browser: 'chrome', intent });
    expect(res.isError).toBe(true);
    expect((await s.audit()).filter((e) => e.tool === 'browser_connect' && e.outcome === 'error')).toHaveLength(1);
    expect(await s.steps()).toEqual([{ text: 'Tried to connect a browser, it failed', status: 'failed' }]);
  });

  it('tab_open without a url: opening the tab fails, one error line', async () => {
    const s = await realServer();
    s.manager.openTab = async () => {
      throw new Error('no window to open a tab in');
    };
    const res = await s.call('tab_open', { browser: 'zen', intent });
    expect(res.isError).toBe(true);
    expect((await s.audit()).filter((e) => e.tool === 'tab_open' && e.outcome === 'error')).toHaveLength(1);
    expect(await s.steps()).toEqual([{ text: 'Tried to open a tab, it failed', status: 'failed' }]);
  });

  it('tabs_list with a browser: connecting fails, one error line', async () => {
    const s = await realServer();
    s.manager.unreachable.add('chrome');
    const res = await s.call('tabs_list', { browser: 'chrome' });
    expect(res.isError).toBe(true);
    expect((await s.audit()).filter((e) => e.tool === 'tabs_list' && e.outcome === 'error')).toHaveLength(1);
  });

  it('a blocked site: one denied line, no error line', async () => {
    const s = await realServer({ safety: { blockedDomains: ['blocked.example'] } });
    const res = await s.call('tab_open', { browser: 'zen', url: 'https://blocked.example', intent });
    expect(res.isError).toBe(true);
    expect((await s.audit()).map((e) => e.outcome)).toEqual(['denied']);
  });

  it('the Mac locks while the user approves: one denied line after the approval, no error line', async () => {
    let lock = () => {};
    class LockingConfirmer extends FakeConfirmer {
      override async confirm(prompt: ConfirmPrompt): Promise<ConfirmOutcome> {
        lock();
        return super.confirm(prompt);
      }
    }
    const s = await realServer({ safety: { sensitiveDomains: ['bank.example'] } }, new LockingConfirmer());
    lock = () => {
      s.mac.status.locked = true;
    };
    const res = await s.call('tab_open', { browser: 'zen', url: 'https://bank.example', intent });
    expect(res.isError).toBe(true);
    expect((await s.audit()).map((e) => e.outcome)).toEqual(['ok', 'denied']);
  });

  it('a page load that fails inside the action: still exactly one error line', async () => {
    const s = await realServer();
    s.manager.openTab = async () => {
      const page = new FakePage();
      page.goto = async () => {
        throw new Error('net::ERR_NAME_NOT_RESOLVED');
      };
      s.manager.pages.set('z9', page);
      return { id: 'z9', page: page.asPage() };
    };
    await s.call('tab_open', { browser: 'zen', url: 'https://nowhere.example', new_tab: true, intent });
    expect((await s.audit()).filter((e) => e.outcome === 'error')).toHaveLength(1);
    expect(await s.steps()).toEqual([{ text: 'Tried to open a tab, it failed', status: 'failed' }]);
  });

  it('a tab_open that works shows one step, not two', async () => {
    const s = await realServer();
    const res = await s.call('tab_open', { browser: 'zen', url: 'https://example.org', new_tab: true, intent });
    expect(res.isError).toBeFalsy();
    expect(await s.steps()).toEqual([{ text: 'Opened a tab', status: 'ok' }]);
  });

  it('a browser_connect that works keeps its one step; a second one that fails shows after it', async () => {
    const s = await realServer();
    expect((await s.call('browser_connect', { browser: 'chrome', intent })).isError).toBeFalsy();
    s.manager.connected.chrome = false;
    s.manager.unreachable.add('chrome');
    expect((await s.call('browser_connect', { browser: 'chrome', intent })).isError).toBe(true);
    expect(await s.steps()).toEqual([
      { text: 'Connected a browser', status: 'ok' },
      { text: 'Tried to connect a browser, it failed', status: 'failed' },
    ]);
  });
});
