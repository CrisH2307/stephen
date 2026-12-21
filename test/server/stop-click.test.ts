/**
 * #768, owner run 2026-12-18 on Gemini: right after Enter sent the message, Stephen clicked "Stop response" with the
 * intent "Click Send", with no card, and then said it had not touched Stop. A click on the Stop control now asks, a
 * declined one says nothing was clicked, and an approved one says plainly that Stop was pressed.
 */
import { describe, expect, it } from 'vitest';
import type { Page } from 'puppeteer-core';
import { SafetyGate, STOP_NOT_CLICKED } from '../../src/safety/gate.js';
import { ENTER_SENT_NOTE, STOP_CLICKED_NOTE } from '../../src/server/instructions.js';
import type { ConfirmOutcome, ElementInfo } from '../../src/types.js';
import { el, FakeConfirmer, safetyCfg } from '../safety/fixtures.js';
import { FakePage, setup, textOf } from './fakes.js';

const GEMINI = 'https://gemini.google.com/app';
const EXAMPLE = 'https://example.com/player';
const outside = (t: string) => t.replace(/<untrusted_web_content[\s\S]*?<\/untrusted_web_content>/g, '');

const box: Partial<ElementInfo> = {
  tag: 'div', role: 'textbox', inputType: null, name: 'Enter a prompt for Gemini', isEditable: true, inForm: false,
};
const btn = (name: string, frameUrl: string): Partial<ElementInfo> => ({
  tag: 'button', role: 'button', inputType: null, name, ariaLabel: name, isEditable: false, frameUrl,
});

/**
 * One chat page: e4 is the box, e7 the button that reads Send until a message goes, then Stop. `swapAt` says when the
 * swap shows: 'send' as soon as the message goes (the snapshot after Enter already shows Stop), 'later' after the
 * model's snapshot, so a ref read as Send points at Stop by the time of the click.
 */
async function chat(answers: ConfirmOutcome[], url = GEMINI, swapAt: 'send' | 'later' = 'send') {
  const confirmer = new FakeConfirmer(async () => answers.shift() ?? 'declined');
  const audit = { append: async () => {}, recent: async () => [] };
  const gate = new SafetyGate({ safety: safetyCfg(), confirmer, audit, now: () => 1_000_000, permissionsPath: '/nonexistent/stephen-test/permissions.json' });
  const h = await setup({ extraDeps: { safetyFactory: () => ({ gate, audit }) } });
  h.manager.addPage('z2', new FakePage(url, 'Chat'));
  let sent = false;
  let swapped = false;
  const label = () => (swapped ? 'Stop response' : 'Send message');
  h.engine.describe.mockImplementation(async (_p: Page, ref: string) =>
    el({ ref, frameUrl: url, ...(ref.endsWith(':e4') ? box : btn(label(), url)) }),
  );
  h.engine.type.mockImplementation(async (_p: Page, _r: string, _t: string, opts?: { submit?: boolean }) => {
    if (opts?.submit) sent = true;
    if (sent && swapAt === 'send') swapped = true;
  });
  h.engine.snapshot.mockImplementation(async (_p: Page, tab: string) => {
    const text = `- textbox "Enter a prompt for Gemini" [ref=${tab}:e4]\n- button "${label()}" [ref=${tab}:e7]`;
    if (sent) swapped = true;
    return { text, url, title: 'Chat', refCount: 2, hiddenOmitted: 0, truncated: false };
  });
  return { h, confirmer };
}

describe('a click on the Stop control of an AI chat', () => {
  it('case a: the snapshot after Enter shows Stop, the model clicks it to "send": a card asks, Deny clicks nothing', async () => {
    const { h, confirmer } = await chat(['approved', 'declined']);
    const sent = textOf(await h.call('type', { target: 'z2:e4', text: 'hello', intent: 'send hello', submit: true, include_snapshot: true }));
    expect(sent).toContain('button "Stop response"');
    expect(outside(sent)).toContain(ENTER_SENT_NOTE);

    const res = await h.call('click', { target: 'z2:e7', intent: 'Click Send to send hello to Gemini, as the user asked' });
    expect(confirmer.prompts).toHaveLength(2);
    expect(confirmer.prompts[1]!.title).toBe("gemini.google.com: Stephen wants to press the Stop button, which cuts the AI's answer off");
    expect(res.isError).toBe(true);
    expect(h.engine.click).not.toHaveBeenCalled();
    expect(textOf(res)).toContain(STOP_NOT_CLICKED);
  });

  it('case b: a ref the model read as Send now points at Stop: the live label decides, a card asks', async () => {
    const { h, confirmer } = await chat(['approved', 'declined'], GEMINI, 'later');
    const sent = textOf(await h.call('type', { target: 'z2:e4', text: 'hello', intent: 'send hello', submit: true, include_snapshot: true }));
    expect(sent).toContain('button "Send message"');

    const res = await h.call('click', { target: 'z2:e7', intent: 'Click Send to send hello' });
    expect(confirmer.prompts).toHaveLength(2);
    expect(confirmer.prompts[1]!.title).toContain('press the Stop button');
    expect(res.isError).toBe(true);
    expect(h.engine.click).not.toHaveBeenCalled();
  });

  it('the person asked to stop and clicks Allow: Stop is pressed, and the result says so outside the page block', async () => {
    const { h, confirmer } = await chat(['approved', 'approved']);
    await h.call('type', { target: 'z2:e4', text: 'hello', intent: 'send hello', submit: true, include_snapshot: true });
    const res = await h.call('click', { target: 'z2:e7', intent: 'Stop the answer, as the user asked' });
    expect(confirmer.prompts).toHaveLength(2);
    expect(res.isError).toBeFalsy();
    expect(h.engine.click).toHaveBeenCalledTimes(1);
    expect(outside(textOf(res))).toContain(STOP_CLICKED_NOTE);
  });

  it('a Send click before anything was sent still asks as a Send click, with no Stop words', async () => {
    const { h, confirmer } = await chat(['approved']);
    const res = await h.call('click', { target: 'z2:e7', intent: 'send' });
    expect(confirmer.prompts).toHaveLength(1);
    expect(confirmer.prompts[0]!.title).not.toContain('Stop');
    expect(textOf(res)).not.toContain(STOP_CLICKED_NOTE);
  });

  it('a Stop button on a site that is not an AI chat is clicked as today, with no card and no note', async () => {
    const { h, confirmer } = await chat(['approved'], EXAMPLE);
    await h.call('type', { target: 'z2:e4', text: 'hello', intent: 'x', submit: true });
    const res = await h.call('click', { target: 'z2:e7', intent: 'stop the video' });
    expect(res.isError).toBeFalsy();
    expect(confirmer.prompts).toHaveLength(1);
    expect(h.engine.click).toHaveBeenCalledTimes(1);
    expect(textOf(res)).not.toContain(STOP_CLICKED_NOTE);
  });
});
