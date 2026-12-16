/**
 * Always allow for the Send click (#547), [DEV REVIEW]: the hub tells the gate about a type only after it finished
 * ok with text and no key, and the click re-check holds the chat box the gate let through.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { Page } from 'puppeteer-core';
import { HubError } from '../../src/errors.js';
import { SafetyGate } from '../../src/safety/gate.js';
import { writePermissions } from '../../src/safety/remembered.js';
import type { ConfirmOutcome, ElementInfo } from '../../src/types.js';
import { button, el, FakeConfirmer, safetyCfg } from '../safety/fixtures.js';
import { FakePage, setup, textOf } from './fakes.js';

const GEMINI = 'https://gemini.google.com/app';
const BOX = 'z2:e1';
const SEND = 'z2:e2';
const dir = mkdtempSync(join(tmpdir(), 'stephen-send-click-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
let n = 0;

const box = (ref = BOX): ElementInfo => el({ ref, tag: 'div', role: 'textbox', inputType: null, name: 'Enter a prompt for Gemini', ariaLabel: 'Enter a prompt for Gemini', isEditable: true, frameUrl: GEMINI });
const sendButton = (boxRef = BOX): ElementInfo =>
  button('Send message', { ref: SEND, text: null, ariaLabel: 'Send message', frameUrl: GEMINI, composer: { tie: 'near', element: box(boxRef) } });

async function harness(o: { answer?: ConfirmOutcome; typeFails?: boolean; boxAtClick?: string } = {}) {
  const path = join(dir, `permissions-${++n}.json`);
  expect(writePermissions(path, [
    { host: 'gemini.google.com', rule: 'high-risk-click', choice: 'allow', since: '2026-12-16' },
  ])).toBe('saved');
  const confirmer = new FakeConfirmer(o.answer ?? 'approved');
  const audit = { append: async () => {}, recent: async () => [] };
  const gate = new SafetyGate({ safety: safetyCfg(), confirmer, audit, now: () => 1_000_000, permissionsPath: path });
  const h = await setup({ extraDeps: { safetyFactory: () => ({ gate, audit }) } });
  h.manager.addPage('z2', new FakePage(GEMINI, 'Gemini'));
  let sendDescribes = 0;
  h.engine.describe.mockImplementation(async (_p: Page, ref: string) => {
    if (ref !== SEND) return box(ref);
    sendDescribes += 1;
    // The first describe is what the gate checks; later ones are the re-check right before the click.
    return sendButton(sendDescribes > 1 && o.boxAtClick ? o.boxAtClick : BOX);
  });
  if (o.typeFails) h.engine.type.mockImplementation(async () => { throw new HubError('STALE_REF', 'gone'); });
  const click = () => h.call('click', { target: SEND, intent: 'send it' });
  return { h, confirmer, click };
}

describe('the Send click after a type (#547)', () => {
  it('a finished type of text covers the next Send click, once', async () => {
    const t = await harness();
    expect((await t.h.call('type', { target: BOX, text: 'hello', intent: 'write hello' })).isError).toBeFalsy();
    const r = await t.click();
    expect(r.isError).toBeFalsy();
    expect(t.confirmer.prompts).toHaveLength(0);
    expect(t.h.engine.click).toHaveBeenCalledTimes(1);
    await t.click();
    expect(t.confirmer.prompts).toHaveLength(1);
  });

  it.each([
    ['an empty type', { text: '' }],
    ['a type that also pressed Enter', { text: 'hello', submit: true }],
  ])('%s does not cover the click', async (_why, args) => {
    const t = await harness();
    await t.h.call('type', { target: BOX, intent: 'x', ...args });
    const before = t.confirmer.prompts.length;
    await t.click();
    expect(t.confirmer.prompts.length).toBe(before + 1);
  });

  it('a type that failed after its check does not cover the click', async () => {
    const t = await harness({ typeFails: true });
    expect((await t.h.call('type', { target: BOX, text: 'hello', intent: 'x' })).isError).toBe(true);
    await t.click();
    expect(t.confirmer.prompts).toHaveLength(1);
  });

  it('type with submit, the Enter declined, then the click: it asks (the #753 Deny case)', async () => {
    const t = await harness({ answer: 'declined' });
    const typed = await t.h.call('type', { target: BOX, text: 'hello', intent: 'x', submit: true });
    expect(textOf(typed)).toContain('unsent');
    await t.click();
    expect(t.confirmer.prompts).toHaveLength(2);
    expect(t.h.engine.click).not.toHaveBeenCalled();
  });

  it('a chat box that changed between the check and the click: nothing is clicked', async () => {
    const t = await harness({ boxAtClick: 'z2:e9' });
    await t.h.call('type', { target: BOX, text: 'hello', intent: 'x' });
    const r = await t.click();
    expect(t.confirmer.prompts).toHaveLength(0);
    expect(r.isError).toBe(true);
    expect(textOf(r)).toContain('chat box');
    expect(t.h.engine.click).not.toHaveBeenCalled();
  });
});
