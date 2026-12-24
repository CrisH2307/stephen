/**
 * #774: "When Stephen itself just sent a message in this same command and then tries to click Stop, refuse without a
 * card: my words are older than the reply, so I cannot have asked to stop it." Only where a command has an id. The
 * same command, tab and site must match; everything else asks as before (#768).
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { Page } from 'puppeteer-core';
import { HubError } from '../../src/errors.js';
import { clearCommandFile, writeCommandFile } from '../../src/lib/command-id.js';
import { SafetyGate, STOP_NOT_CLICKED } from '../../src/safety/gate.js';
import type { AuditEntry, ConfirmOutcome, ElementInfo } from '../../src/types.js';
import { button, el, FakeConfirmer, safetyCfg } from '../safety/fixtures.js';
import { FakePage, setup, textOf } from './fakes.js';

const GEMINI = 'https://gemini.google.com/app';
const CLAUDE = 'https://claude.ai/new';
const ID_A = 'h_00000000000000aa';
const ID_B = 'h_00000000000000bb';
const dir = mkdtempSync(join(tmpdir(), 'stephen-own-send-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
let n = 0;

/** Tabs z2 and z3 are Gemini. e4 is the box, e6 always reads Send, e7 always reads Stop. */
async function chat(o: { id?: string | null; instance?: string } = {}) {
  const cmd = join(dir, `command-${++n}.json`);
  if (o.id !== null) writeCommandFile(cmd, o.id ?? ID_A);
  const answers: ConfirmOutcome[] = [];
  const confirmer = new FakeConfirmer(async () => answers.shift() ?? 'approved');
  const entries: Omit<AuditEntry, 'ts'>[] = [];
  const audit = { append: async (e: Omit<AuditEntry, 'ts'>) => void entries.push(e), recent: async () => [] };
  const gate = new SafetyGate({ safety: safetyCfg(), confirmer, audit, now: () => 1_000_000 });
  const h = await setup({
    extraDeps: { safetyFactory: () => ({ gate, audit }), ...(o.id === null ? {} : { commandFile: cmd }), ...(o.instance ? { instance: o.instance } : {}) },
  });
  const page = new FakePage(GEMINI, 'Chat');
  h.manager.addPage('z2', page);
  h.manager.addPage('z3', new FakePage(GEMINI, 'Other chat'));
  let focused = 'z2:e4';
  const describeRef = (p: Page, ref: string): ElementInfo => {
    const frameUrl = p.url();
    if (ref.endsWith(':e4')) return el({ ref, tag: 'div', role: 'textbox', inputType: null, name: 'Prompt', isEditable: true, frameUrl });
    return button(ref.endsWith(':e6') ? 'Send message' : 'Stop response', { ref, frameUrl });
  };
  h.engine.describe.mockImplementation(async (p: Page, ref: string) => describeRef(p, ref));
  h.engine.describeFocused.mockImplementation(async (p: Page) => describeRef(p, focused));
  const send = () => h.call('type', { target: 'z2:e4', text: 'hello', intent: 'send hello', submit: true });
  const stop = (tab = 'z2') => h.call('click', { target: `${tab}:e7`, intent: 'press the button' });
  const press = (ref: string, key: string) => {
    focused = ref;
    return h.call('press_key', { tab: 'z2', key, intent: 'press' });
  };
  return { h, cmd, page, answers, confirmer, entries, send, stop, press };
}
type Chat = Awaited<ReturnType<typeof chat>>;

async function expectRefused(t: Chat, act: () => ReturnType<Chat['stop']>) {
  const cards = t.confirmer.prompts.length;
  const clicks = t.h.engine.click.mock.calls.length;
  const keys = t.h.engine.pressKey.mock.calls.length;
  const res = await act();
  expect(res.isError).toBe(true);
  expect(textOf(res)).toContain(STOP_NOT_CLICKED);
  expect(t.confirmer.prompts).toHaveLength(cards);
  expect(t.h.engine.click).toHaveBeenCalledTimes(clicks);
  expect(t.h.engine.pressKey).toHaveBeenCalledTimes(keys);
  expect(t.entries.at(-1)).toMatchObject({ verdict: 'deny', outcome: 'denied', args: { rules: expect.arrayContaining(['stop-own-send']) } });
}

async function expectAsked(t: Chat, act: () => ReturnType<Chat['stop']>) {
  const cards = t.confirmer.prompts.length;
  expect((await act()).isError).toBeFalsy();
  expect(t.confirmer.prompts).toHaveLength(cards + 1);
  expect(t.confirmer.prompts.at(-1)!.title).toContain('press the Stop button');
}

describe('Stop after a send in the same command is refused with no card', () => {
  const sends: [string, (t: Chat) => ReturnType<Chat['send']>][] = [
    ['type with submit', (t) => t.send()],
    ['press_key Enter in the box', (t) => t.press('z2:e4', 'Enter')],
    ['press_key Meta+Enter in the box', (t) => t.press('z2:e4', 'Meta+Enter')],
    ['a click on Send', (t) => t.h.call('click', { target: 'z2:e6', intent: 'send' })],
    ['Enter on the focused Send button', (t) => t.press('z2:e6', 'Enter')],
  ];
  it.each(sends)('sent by %s', async (_how, doSend) => {
    const t = await chat();
    expect((await doSend(t)).isError).toBeFalsy();
    await expectRefused(t, () => t.stop());
  });

  it.each(['Enter', 'Space'])('%s on the focused Stop control is refused too', async (key) => {
    const t = await chat();
    await t.send();
    await expectRefused(t, () => t.press('z2:e7', key));
  });

  it('stays refused for the whole command, also after the page address changed on the same site', async () => {
    const t = await chat();
    await t.send();
    await expectRefused(t, () => t.stop());
    t.page.currentUrl = `${GEMINI}/c1`;
    await expectRefused(t, () => t.stop());
  });
});

describe('Stop still asks', () => {
  it('in a new command, whose words can ask to stop', async () => {
    const t = await chat();
    await t.send();
    writeCommandFile(t.cmd, ID_B);
    await expectAsked(t, () => t.stop());
  });

  it.each([
    ['a plain chat client', {}],
    ['a listener serve with an instance id only', { instance: 'a'.repeat(32) }],
  ])('with no command id: %s', async (_who, o) => {
    const t = await chat({ id: null, ...o });
    await t.send();
    await expectAsked(t, () => t.stop());
  });

  it('when the command file is gone', async () => {
    const t = await chat();
    await t.send();
    clearCommandFile(t.cmd);
    await expectAsked(t, () => t.stop());
  });

  it('when nothing was sent, or the text was only typed', async () => {
    const t = await chat();
    await t.h.call('type', { target: 'z2:e4', text: 'hello', intent: 'draft' });
    await expectAsked(t, () => t.stop());
  });

  it('when the send was denied', async () => {
    const t = await chat();
    t.answers.push('declined');
    expect((await t.press('z2:e4', 'Enter')).isError).toBe(true);
    await expectAsked(t, () => t.stop());
  });

  it('when the send failed', async () => {
    const t = await chat();
    t.h.engine.pressKey.mockRejectedValueOnce(new HubError('STALE_REF', 'gone'));
    expect((await t.press('z2:e4', 'Enter')).isError).toBe(true);
    await expectAsked(t, () => t.stop());
  });

  it('in another tab: the reply there is not to this message', async () => {
    const t = await chat();
    await t.send();
    await expectAsked(t, () => t.stop('z3'));
  });

  it('on another AI chat site in the same tab', async () => {
    const t = await chat();
    await t.send();
    t.page.currentUrl = CLAUDE;
    await expectAsked(t, () => t.stop());
  });
});
