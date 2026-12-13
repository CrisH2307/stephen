/**
 * Issue #697 (from #650, "stephen only work when unlock"): a serve with no command id (`stephen voice --text`, the
 * listener with history off) still stops the rest of a command the lock stopped. It latches on its `--instance` id:
 * the listener starts one serve instance per Claude process. A plain MCP client has neither, so it keeps the lock
 * check on every action but no latch.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { LOCKED_LINE } from '../../src/desktop/system.js';
import { writeCommandFile } from '../../src/lib/command-id.js';
import { LOCK_STOPPED_LINE } from '../../src/server/hub.js';
import { standardMac } from '../desktop/fakes.js';
import { setup, textOf } from './fakes.js';

const intent = 'reply to the message';
const INSTANCE_A = 'a'.repeat(32);
const INSTANCE_B = 'b'.repeat(32);
const tmp = mkdtempSync(join(tmpdir(), 'stephen-locked-instance-'));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

async function serveSetup(deps: { instance?: string; commandFile?: string } = {}) {
  const mac = standardMac();
  const h = await setup({ extraDeps: { desktop: mac.deps(), ...deps } });
  h.engine.settle = vi.fn(async () => {});
  return { mac, h };
}

describe('a serve without a command id latches on its instance (issue #697)', () => {
  it('lock after action 1, then unlock: the next action of the same command is refused with the stopped line', async () => {
    const { mac, h } = await serveSetup({ instance: INSTANCE_A });
    expect((await h.call('click', { target: 'z1:e1', intent })).isError).toBeFalsy();
    mac.status.locked = true;
    expect(textOf(await h.call('type', { target: 'z1:e1', text: 'hi', intent }))).toBe(LOCK_STOPPED_LINE);
    mac.status.locked = false;
    expect(textOf(await h.call('type', { target: 'z1:e1', text: 'hi', intent }))).toBe(LOCK_STOPPED_LINE);
    expect(h.audit.entries.at(-1)).toMatchObject({ tool: 'type', outcome: 'denied', error: 'stopped: screen was locked' });
    expect(h.engine.type).not.toHaveBeenCalled();
    expect(h.engine.click).toHaveBeenCalledTimes(1);
  });

  it('voice --text and history off: the first action refused while locked keeps the locked line, the rest stays stopped', async () => {
    const { mac, h } = await serveSetup({ instance: INSTANCE_A });
    mac.status.locked = true;
    expect(textOf(await h.call('click', { target: 'z1:e1', intent }))).toBe(LOCKED_LINE);
    mac.status.locked = false;
    expect(textOf(await h.call('click', { target: 'z1:e1', intent }))).toBe(LOCK_STOPPED_LINE);
    expect(textOf(await h.call('tab_open', { url: 'https://example.com', intent }))).toBe(LOCK_STOPPED_LINE);
    expect(h.engine.click).not.toHaveBeenCalled();
    expect(h.gate.checks).toEqual([]);
  });

  it('desktop tools of that command are refused after the unlock too', async () => {
    const { mac, h } = await serveSetup({ instance: INSTANCE_A });
    mac.status.locked = true;
    expect(textOf(await h.call('click', { target: 'z1:e1', intent }))).toBe(LOCKED_LINE);
    mac.status.locked = false;
    expect(textOf(await h.call('volume', { action: 'up', intent }))).toBe(LOCK_STOPPED_LINE);
  });

  it('history off, a long-lived conversation: a follow-up command on the same serve stays stopped (fails closed)', async () => {
    const { mac, h } = await serveSetup({ instance: INSTANCE_A });
    mac.status.locked = true;
    await h.call('click', { target: 'z1:e1', intent });
    mac.status.locked = false;
    expect(textOf(await h.call('navigate', { tab: 'z1', url: 'https://example.com', intent }))).toBe(LOCK_STOPPED_LINE);
  });

  it('a new Claude process starts a new serve: its first command acts normally after the unlock', async () => {
    const first = await serveSetup({ instance: INSTANCE_A });
    first.mac.status.locked = true;
    await first.h.call('click', { target: 'z1:e1', intent });
    const { h } = await serveSetup({ instance: INSTANCE_B });
    expect((await h.call('click', { target: 'z1:e1', intent })).isError).toBeFalsy();
    expect(h.engine.click).toHaveBeenCalledTimes(1);
  });

  it('unlocked, a serve with an instance works as before', async () => {
    const { h } = await serveSetup({ instance: INSTANCE_A });
    expect((await h.call('click', { target: 'z1:e1', intent })).isError).toBeFalsy();
    expect((await h.call('type', { target: 'z1:e1', text: 'hi', intent })).isError).toBeFalsy();
    expect(h.engine.type).toHaveBeenCalledTimes(1);
  });

  it('with a command id the latch stays per command: a new command in the same serve acts after the unlock', async () => {
    const cmd = join(tmp, 'command.json');
    writeCommandFile(cmd, 'h_00000000000000aa');
    const { mac, h } = await serveSetup({ instance: INSTANCE_A, commandFile: cmd });
    mac.status.locked = true;
    await h.call('click', { target: 'z1:e1', intent });
    mac.status.locked = false;
    expect(textOf(await h.call('click', { target: 'z1:e1', intent }))).toBe(LOCK_STOPPED_LINE);
    writeCommandFile(cmd, 'h_00000000000000bb');
    expect((await h.call('click', { target: 'z1:e1', intent })).isError).toBeFalsy();
  });

  it('a command file with no readable id falls back to the instance (fails closed)', async () => {
    const cmd = join(tmp, 'missing.json');
    const { mac, h } = await serveSetup({ instance: INSTANCE_A, commandFile: cmd });
    mac.status.locked = true;
    await h.call('click', { target: 'z1:e1', intent });
    mac.status.locked = false;
    expect(textOf(await h.call('click', { target: 'z1:e1', intent }))).toBe(LOCK_STOPPED_LINE);
  });

  it('a plain MCP client (no command id, no instance) still gets the lock check on every action', async () => {
    const { mac, h } = await serveSetup();
    mac.status.locked = true;
    expect(textOf(await h.call('click', { target: 'z1:e1', intent }))).toBe(LOCKED_LINE);
    expect(h.engine.click).not.toHaveBeenCalled();
  });
});
