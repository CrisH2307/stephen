/**
 * Issue #697 (from #650, "stephen only work when unlock"): a serve with no command id (`stephen voice --text`, the
 * listener with history off) still stops the rest of a command the lock stopped. It latches on its `--instance` id:
 * the listener starts one serve instance per Claude process.
 * Issue #739: a plain MCP client serve has neither and cannot tell where one request ends, so its first locked refusal
 * stops the whole serve until the chat app restarts Stephen.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { LOCK_UNKNOWN_LINE, LOCKED_LINE } from '../../src/desktop/system.js';
import { writeCommandFile } from '../../src/lib/command-id.js';
import { LOCK_RESTART_LINE, LOCK_STOPPED_LINE } from '../../src/server/hub.js';
import { standardMac } from '../desktop/fakes.js';
import { setup, textOf } from './fakes.js';

const intent = 'reply to the message';
const INSTANCE_A = 'a'.repeat(32);
const INSTANCE_B = 'b'.repeat(32);
const tmp = mkdtempSync(join(tmpdir(), 'stephen-locked-instance-'));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

async function serveSetup(deps: { instance?: string; commandFile?: string; latchWholeServe?: true } = {}) {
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

});

describe('a plain MCP client serve stops for good after a locked refusal (issue #739)', () => {
  const plain = () => serveSetup({ latchWholeServe: true });
  const restart = (line: string) => `${line} ${LOCK_RESTART_LINE}`;

  it('the restart line tells the person how to get Stephen back', () => {
    expect(LOCK_RESTART_LINE).toBe('Stephen stays stopped until you restart it in your chat app (in Claude Code: run /mcp and reconnect stephen).');
  });

  it('typed "one", the Mac locked, then unlocked: the rest is refused and nothing more is typed', async () => {
    const { mac, h } = await plain();
    expect((await h.call('type', { target: 'z1:e1', text: 'one', intent })).isError).toBeFalsy();
    mac.status.locked = true;
    expect(textOf(await h.call('type', { target: 'z1:e1', text: ' two', intent }))).toBe(restart(LOCK_STOPPED_LINE));
    mac.status.locked = false;
    expect(textOf(await h.call('type', { target: 'z1:e1', text: ' two', intent }))).toBe(restart(LOCK_STOPPED_LINE));
    expect(textOf(await h.call('type', { target: 'z1:e1', text: 'three', intent }))).toBe(restart(LOCK_STOPPED_LINE));
    expect(h.audit.entries.at(-1)).toMatchObject({ tool: 'type', outcome: 'denied', error: 'stopped: screen was locked' });
    expect(h.engine.type).toHaveBeenCalledTimes(1);
  });

  it('a first refusal that did nothing keeps the locked line, and the serve stays stopped after the unlock', async () => {
    const { mac, h } = await plain();
    mac.status.locked = true;
    expect(textOf(await h.call('click', { target: 'z1:e1', intent }))).toBe(restart(LOCKED_LINE));
    mac.status.locked = false;
    expect(textOf(await h.call('click', { target: 'z1:e1', intent }))).toBe(restart(LOCK_STOPPED_LINE));
    expect(textOf(await h.call('tab_open', { url: 'https://example.com', intent }))).toBe(restart(LOCK_STOPPED_LINE));
    expect(textOf(await h.call('browser_connect', { browser: 'chrome', intent }))).toBe(restart(LOCK_STOPPED_LINE));
    expect(h.engine.click).not.toHaveBeenCalled();
    expect(h.gate.checks).toEqual([]);
  });

  it('an unknown lock state stops the serve the same way (fails closed)', async () => {
    const { mac, h } = await plain();
    const ioreg = mac.ioreg;
    mac.osascriptFails = true;
    mac.ioreg = null;
    expect(textOf(await h.call('click', { target: 'z1:e1', intent }))).toBe(restart(LOCK_UNKNOWN_LINE));
    mac.osascriptFails = false;
    mac.ioreg = ioreg;
    expect(textOf(await h.call('click', { target: 'z1:e1', intent }))).toBe(restart(LOCK_STOPPED_LINE));
  });

  it('desktop tools are refused after the unlock too', async () => {
    const { mac, h } = await plain();
    mac.status.locked = true;
    await h.call('click', { target: 'z1:e1', intent });
    mac.status.locked = false;
    expect(textOf(await h.call('volume', { action: 'up', intent }))).toBe(restart(LOCK_STOPPED_LINE));
    expect(textOf(await h.call('open_app', { app: 'Music', intent }))).toBe(restart(LOCK_STOPPED_LINE));
    expect(mac.opens()).toEqual([]);
  });

  it('reads still work after the stop', async () => {
    const { mac, h } = await plain();
    mac.status.locked = true;
    await h.call('click', { target: 'z1:e1', intent });
    mac.status.locked = false;
    expect((await h.call('snapshot', { tab: 'z1' })).isError).toBeFalsy();
  });

  it('unlocked, a plain serve works as before', async () => {
    const { h } = await plain();
    expect((await h.call('click', { target: 'z1:e1', intent })).isError).toBeFalsy();
    expect((await h.call('type', { target: 'z1:e1', text: 'hi', intent })).isError).toBeFalsy();
    expect(h.engine.type).toHaveBeenCalledTimes(1);
  });

  it('a restarted Stephen (a new serve) acts normally', async () => {
    const first = await plain();
    first.mac.status.locked = true;
    await first.h.call('click', { target: 'z1:e1', intent });
    const { h } = await plain();
    expect((await h.call('click', { target: 'z1:e1', intent })).isError).toBeFalsy();
  });

  it('a voice serve with an instance only stops its own instance, with no restart line', async () => {
    const { mac, h } = await serveSetup({ instance: INSTANCE_A });
    mac.status.locked = true;
    await h.call('click', { target: 'z1:e1', intent });
    mac.status.locked = false;
    expect(textOf(await h.call('click', { target: 'z1:e1', intent }))).toBe(LOCK_STOPPED_LINE);
    const next = await serveSetup({ instance: INSTANCE_B });
    expect((await next.h.call('click', { target: 'z1:e1', intent })).isError).toBeFalsy();
  });

  it('a voice serve with a command id keeps its per-command latch, with no restart line', async () => {
    const cmd = join(tmp, 'command-739.json');
    writeCommandFile(cmd, 'h_00000000000000cc');
    const { mac, h } = await serveSetup({ commandFile: cmd });
    mac.status.locked = true;
    await h.call('click', { target: 'z1:e1', intent });
    mac.status.locked = false;
    expect(textOf(await h.call('click', { target: 'z1:e1', intent }))).toBe(LOCK_STOPPED_LINE);
    writeCommandFile(cmd, 'h_00000000000000dd');
    expect((await h.call('click', { target: 'z1:e1', intent })).isError).toBeFalsy();
  });
});
