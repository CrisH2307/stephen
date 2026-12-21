/**
 * #547, owner run 2026-12-14: after Enter sent a message in Gemini, Gemini showed "Stop response" where Send was, and
 * the model, seeing no sign of the send, clicked Stop and cut the reply off. An approved Enter in a message editor now
 * says an empty box means the message was sent and that Stop is never clicked unasked. The text is Stephen's own, outside the page block.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { Page } from 'puppeteer-core';
import { fakeResult } from '../../src/eval/dry-server.js';
import { ENTER_SENT_NOTE, SERVER_INSTRUCTIONS } from '../../src/server/instructions.js';
import { SafetyGate } from '../../src/safety/gate.js';
import { writePermissions } from '../../src/safety/remembered.js';
import type { ConfirmOutcome, ElementInfo } from '../../src/types.js';
import { el, FakeConfirmer, safetyCfg } from '../safety/fixtures.js';
import { FakePage, setup, textOf } from './fakes.js';

const GEMINI = 'https://gemini.google.com/app';
const outside = (t: string) => t.replace(/<untrusted_web_content[\s\S]*?<\/untrusted_web_content>/g, '');

/** Gemini's composer (structure of the live page, 2026-12-14): a contenteditable textbox in no form. */
const geminiBox: Partial<ElementInfo> = {
  tag: 'div', role: 'textbox', inputType: null, name: 'Enter a prompt for Gemini', ariaLabel: 'Enter a prompt for Gemini',
  isEditable: true, inForm: false, frameUrl: GEMINI,
};

async function gemini(box: Partial<ElementInfo> = geminiBox, answer: ConfirmOutcome = 'approved', permissionsPath = '/nonexistent/stephen-test/permissions.json') {
  const confirmer = new FakeConfirmer(answer);
  const audit = { append: async () => {}, recent: async () => [] };
  const gate = new SafetyGate({ safety: safetyCfg(), confirmer, audit, now: () => 1_000_000, permissionsPath });
  const h = await setup({ extraDeps: { safetyFactory: () => ({ gate, audit }) } });
  h.manager.addPage('z2', new FakePage(GEMINI, 'Google Gemini'));
  let sent = false;
  h.engine.describe.mockImplementation(async (_p: Page, ref: string) => el({ ref, ...box }));
  h.engine.describeFocused.mockImplementation(async () => el({ ref: 'z2:e4', ...box }));
  h.engine.pressKey.mockImplementation(async () => {
    sent = true;
  });
  h.engine.type.mockImplementation(async (_p: Page, _r: string, _t: string, opts?: { submit?: boolean }) => {
    if (opts?.submit) sent = true;
  });
  // After the send, Gemini swaps its Send button for "Stop response" while the reply is written.
  h.engine.snapshot.mockImplementation(async (_p: Page, tab: string) => ({
    text: `- textbox "Enter a prompt for Gemini" [ref=${tab}:e4]\n- button "${sent ? 'Stop response' : 'Send message'}" [ref=${tab}:e7]`,
    url: GEMINI, title: 'Google Gemini', refCount: 2, hiddenOmitted: 0, truncated: false,
  }));
  return { h, confirmer };
}

const dir = mkdtempSync(join(tmpdir(), 'stephen-enter-note-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe('an approved Enter in a message editor carries the sent note', () => {
  it('press_key Enter in the Gemini box: the note is there, outside the page block, with the Stop button in the page', async () => {
    const { h, confirmer } = await gemini();
    const res = await h.call('press_key', { tab: 'z2', key: 'Enter', intent: 'send hello', include_snapshot: true });
    expect(res.isError).toBeFalsy();
    expect(confirmer.prompts).toHaveLength(1);
    const t = textOf(res);
    expect(t).toContain('button "Stop response"');
    expect(outside(t)).toContain(ENTER_SENT_NOTE);
  });

  it('type with submit in the Gemini box carries the note too', async () => {
    const { h } = await gemini();
    const t = textOf(await h.call('type', { target: 'z2:e4', text: 'hello', intent: 'send hello', submit: true }));
    expect(outside(t)).toContain(ENTER_SENT_NOTE);
  });

  it('a saved Always allow answers without a card, and the note is still there', async () => {
    const path = join(dir, 'permissions.json');
    expect(writePermissions(path, [{ host: 'gemini.google.com', rule: 'high-risk-key', choice: 'allow', since: '2026-12-11' }])).toBe('saved');
    const { h, confirmer } = await gemini(geminiBox, 'declined', path);
    const res = await h.call('press_key', { tab: 'z2', key: 'Enter', intent: 'send hello' });
    expect(res.isError).toBeFalsy();
    expect(confirmer.prompts).toHaveLength(0);
    expect(textOf(res)).toContain(ENTER_SENT_NOTE);
  });

  it('a textarea inside a form counts as a message editor: Enter there carries the note', async () => {
    const { h, confirmer } = await gemini({ tag: 'textarea', role: 'textbox', inputType: null, name: 'Message', isEditable: true, inForm: true, formAction: GEMINI, frameUrl: GEMINI });
    const res = await h.call('press_key', { tab: 'z2', key: 'Enter', intent: 'send hello' });
    expect(res.isError).toBeFalsy();
    expect(confirmer.prompts).toHaveLength(1);
    expect(textOf(res)).toContain(ENTER_SENT_NOTE);
  });

  it('no note for typing without Enter, for Enter in a single-line form field, or when the user declined', async () => {
    const plain = await gemini();
    expect(textOf(await plain.h.call('type', { target: 'z2:e4', text: 'hello', intent: 'draft' }))).not.toContain(ENTER_SENT_NOTE);

    const field = await gemini({ tag: 'input', role: 'textbox', inputType: 'text', name: 'Item name', isEditable: true, inForm: true, formAction: GEMINI, frameUrl: GEMINI });
    const r = await field.h.call('press_key', { tab: 'z2', key: 'Enter', intent: 'submit' });
    expect(field.confirmer.prompts).toHaveLength(1);
    expect(textOf(r)).not.toContain(ENTER_SENT_NOTE);

    const no = await gemini(geminiBox, 'declined');
    const d = await no.h.call('press_key', { tab: 'z2', key: 'Enter', intent: 'send hello' });
    expect(d.isError).toBe(true);
    expect(textOf(d)).not.toContain(ENTER_SENT_NOTE);
  });
});

describe('the model is told to send with Enter and to leave Stop alone', () => {
  it('server instructions', () => {
    expect(SERVER_INSTRUCTIONS).toContain('use type with submit: true, or press_key Enter, not a click on Send');
    expect(SERVER_INSTRUCTIONS).toContain('never click it unless the user asked to stop');
  });

  it('the eval dry server answers an Enter with the same note, and other keys without it', () => {
    const t = (tool: string, args: Record<string, unknown>) => textOf(fakeResult(tool, args, 1));
    expect(t('type', { target: 'z1:e4', text: 'hi', submit: true })).toContain(ENTER_SENT_NOTE);
    expect(t('press_key', { key: 'Enter' })).toContain(ENTER_SENT_NOTE);
    expect(t('type', { target: 'z1:e4', text: 'hi' })).not.toContain(ENTER_SENT_NOTE);
    expect(t('press_key', { key: 'Escape' })).not.toContain(ENTER_SENT_NOTE);
  });
});
