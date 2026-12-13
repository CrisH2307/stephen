/**
 * Issue #650: on a locked Mac no click happens at all. A click can bring a background tab to the front or open a
 * popup, so every click kind is refused before the gate asks anyone, and an unknown lock state refuses too.
 */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { describe, expect, it, vi } from 'vitest';
import { loadConfig } from '../../src/config.js';
import { LOCK_UNKNOWN_LINE, LOCKED_LINE } from '../../src/desktop/system.js';
import { Hub } from '../../src/server/hub.js';
import type { ServerDeps } from '../../src/server/index.js';
import { NoticeError } from '../../src/server/util.js';
import { standardMac } from '../desktop/fakes.js';
import { FakeAudit, FakeGate, FakeManager, FakePage, allow, element, makeEngine, setup, textOf } from './fakes.js';

const intent = 'open the message';
const KINDS: Array<Record<string, unknown>> = [{}, { double: true }, { button: 'right' }, { button: 'middle' }, { double: true, button: 'right' }];

async function lockedSetup() {
  const mac = standardMac();
  const h = await setup({ extraDeps: { desktop: mac.deps() } });
  h.engine.settle = vi.fn(async () => {});
  return { mac, h };
}

describe('click on a locked Mac (issue #650)', () => {
  it('every click kind is refused with the locked line, audited as denied, and nothing settles, asks or clicks', async () => {
    const { mac, h } = await lockedSetup();
    mac.status.locked = true;
    for (const opts of KINDS) {
      const r = await h.call('click', { target: 'z1:e1', intent, ...opts });
      expect(r.isError).toBe(true);
      expect(textOf(r)).toBe(LOCKED_LINE);
      expect(h.audit.entries.at(-1)).toMatchObject({ tool: 'click', tab: 'z1', kind: 'click', outcome: 'denied', error: 'screen locked', intent });
    }
    expect(h.engine.click).not.toHaveBeenCalled();
    expect(h.engine.settle).not.toHaveBeenCalled();
    expect(h.gate.checks).toEqual([]);
    expect(h.confirmer.prompts).toEqual([]);
  });

  it('an unknown lock state refuses too (fails closed)', async () => {
    const { mac, h } = await lockedSetup();
    mac.osascriptFails = true;
    mac.ioreg = null;
    for (const opts of KINDS) {
      const r = await h.call('click', { target: 'z1:e1', intent, ...opts });
      expect(textOf(r)).toBe(LOCK_UNKNOWN_LINE);
      expect(h.audit.entries.at(-1)).toMatchObject({ tool: 'click', outcome: 'denied', error: 'screen lock state unknown' });
    }
    expect(h.engine.click).not.toHaveBeenCalled();
    expect(h.gate.checks).toEqual([]);
  });

  it('unlocked, every click kind works as before (settle, gate, click)', async () => {
    const { mac, h } = await lockedSetup();
    mac.status.locked = false;
    for (const opts of KINDS) {
      const r = await h.call('click', { target: 'z1:e1', intent, ...opts });
      expect(r.isError, textOf(r)).toBeFalsy();
    }
    expect(h.engine.click).toHaveBeenCalledTimes(KINDS.length);
    expect(h.engine.settle).toHaveBeenCalledTimes(KINDS.length);
    expect(h.gate.checks.map((c) => c.kind)).toEqual(KINDS.map(() => 'click'));
    expect(h.audit.entries.filter((e) => e.outcome === 'denied')).toEqual([]);
  });

  it('the lock is read again on every click: locking after a click refuses the next one', async () => {
    const { mac, h } = await lockedSetup();
    mac.status.locked = false;
    expect((await h.call('click', { target: 'z1:e1', intent })).isError).toBeFalsy();
    mac.status.locked = true;
    expect(textOf(await h.call('click', { target: 'z1:e1', intent }))).toBe(LOCKED_LINE);
    expect(h.engine.click).toHaveBeenCalledTimes(1);
  });

  it('a Mac that locks while a person approves (the MCP client can answer away from the Mac) is read again: refused', async () => {
    const { mac, h } = await lockedSetup();
    mac.status.locked = false;
    h.gate.decide = () => {
      mac.status.locked = true;
      return { ...allow(), confirmation: 'approved' };
    };
    const r = await h.call('click', { target: 'z1:e1', intent });
    expect(textOf(r)).toBe(LOCKED_LINE);
    expect(h.engine.click).not.toHaveBeenCalled();
    expect(h.engine.settle).not.toHaveBeenCalled();
    expect(h.audit.entries.at(-1)).toMatchObject({ tool: 'click', kind: 'click', outcome: 'denied', error: 'screen locked', confirmation: 'approved' });

    mac.status.locked = false;
    h.gate.decide = () => ({ ...allow(), confirmation: 'approved' });
    expect((await h.call('click', { target: 'z1:e1', intent })).isError).toBeFalsy();
    expect(h.engine.click).toHaveBeenCalledTimes(1);
  });

  it('a click nobody had to approve reads the lock once, not twice', async () => {
    const { mac, h } = await lockedSetup();
    mac.status.locked = false;
    const reads = () => mac.calls.filter((c) => c.file === '/usr/bin/osascript').length;
    await h.call('click', { target: 'z1:e1', intent });
    const once = reads();
    expect(once).toBeGreaterThan(0);
    h.gate.decide = () => ({ ...allow(), confirmation: 'approved' });
    await h.call('click', { target: 'z1:e1', intent });
    expect(reads()).toBe(once * 3);
  });

  it('the check sits in hub.action, so a click another tool sends through it (media_control here) is refused too', async () => {
    const mac = standardMac();
    mac.status.locked = true;
    const cfg = loadConfig({}, { HOME: '/tmp/stephen-unused', STEPHEN_HOME: '/tmp/stephen-unused/hub' });
    const manager = new FakeManager();
    const page = manager.addPage('z1', new FakePage('https://music.youtube.com/watch?v=x', 'Music'));
    const engine = makeEngine();
    const gate = new FakeGate();
    const audit = new FakeAudit();
    const deps = { cfg, manager, engine, safetyFactory: () => ({ gate, audit }), desktop: mac.deps() } as unknown as ServerDeps;
    const hub = new Hub(deps, new McpServer({ name: 't', version: '0' }));
    const run = vi.fn(async () => undefined);
    const act = hub.action({ tool: 'media_control', kind: 'click', tab: 'z1', page: page as never, intent, ref: 'z1:e7', element: element('z1:e7', { name: 'Pause' }), run, done: 'Clicked Pause' });
    await expect(act).rejects.toThrow(NoticeError);
    await expect(act).rejects.toThrow(LOCKED_LINE);
    expect(run).not.toHaveBeenCalled();
    expect(gate.checks).toEqual([]);
    expect(audit.entries.at(-1)).toMatchObject({ tool: 'media_control', kind: 'click', outcome: 'denied', error: 'screen locked' });

    // A key press goes through the same check (test/server/locked-action.test.ts covers every kind).
    await expect(hub.action({ tool: 'press_key', kind: 'press', tab: 'z1', page: page as never, intent, key: 'k', run, done: 'Pressed k' })).rejects.toThrow(LOCKED_LINE);
    expect(gate.checks).toEqual([]);
  });
});
