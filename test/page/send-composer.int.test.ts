/**
 * Always allow for the Send click (#547), [DEV REVIEW]: describe() ties a Send control to its chat box only when the
 * tie is plain, and reads the box's ref without minting one. Runs over CDP (Chrome) and WebDriver BiDi (Zen's path).
 */
import type { Page } from 'puppeteer-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pageEngine as pe } from '../../src/page/index.js';
import { compileLists } from '../../src/safety/policy.js';
import { canRemember } from '../../src/safety/remembered.js';
import type { ElementInfo } from '../../src/types.js';
import { PROTOCOLS } from '../helpers/chromium.js';
import { req, safetyCfg } from '../safety/fixtures.js';
import { closeEnv, refIn, setupEnv, type Env } from './helpers.js';

const TAB = 'z1';
const lists = compileLists(safetyCfg());

/** The never check for this click, had the page been `site`, right after a type into the composer's box. */
function rememberable(info: ElementInfo, site: string): boolean {
  const c = info.composer;
  if (!c) return false;
  const frameUrl = site;
  const action = info.inForm ? `${site}x` : null;
  const box = { ...c.element, frameUrl, formAction: c.element.inForm ? action : null, formSendButtons: c.element.formSendButtons?.map((b) => ({ ...b, formAction: null })) ?? null };
  const element = { ...info, frameUrl, formAction: action, composer: { ...c, element: box } };
  const typed = { tab: TAB, ref: box.ref, pageUrl: site };
  return canRemember(req({ kind: 'click', tab: TAB, pageUrl: site, element }), 'high-risk-click', lists, [], typed);
}

describe.each(PROTOCOLS)('describe() ties a Send control to its chat box over %s', (protocol) => {
  let env: Env;
  let page: Page;
  let snap = '';
  const ref = (name: string): string => refIn(snap, new RegExp(`"${name}"`));
  const button = (name: string): Promise<ElementInfo> => pe.describe(page, ref(name));
  beforeAll(async () => {
    env = await setupEnv(protocol);
    page = await env.open('send-composer.html');
    snap = (await pe.snapshot(page, TAB, { filter: 'interactive', maxChars: 40000 })).text;
  });
  afterAll(async () => {
    await closeEnv(env);
  });

  it('the ChatGPT shape: a submit control of the form with one box gives a form tie', async () => {
    const info = await button('Form send');
    expect(info.composer).toMatchObject({ tie: 'form', element: { ref: ref('Form box'), tag: 'textarea', inForm: true, isEditable: true } });
    expect(rememberable(info, 'https://chatgpt.com/')).toBe(true);
  });

  it('the Gemini shape: no form, the box up the tree, the hidden clipboard not counted, gives a near tie', async () => {
    const info = await button('Near send');
    expect(info.composer).toMatchObject({ tie: 'near', element: { ref: ref('Near box'), role: 'textbox', inForm: false, isEditable: true } });
    expect(rememberable(info, 'https://gemini.google.com/app')).toBe(true);
  });

  it('a message longer than 200 characters, with a never word in it, keeps the tie: the typed text is not a label', async () => {
    const text = `Please delete my old notes. ${'a'.repeat(300)}`;
    await pe.type(page, ref('Typed box'), text, {});
    const info = await button('Typed send');
    expect(info.composer).toMatchObject({ tie: 'near', element: { ref: ref('Typed box'), text: null } });
    expect(rememberable(info, 'https://gemini.google.com/app')).toBe(true);
  });

  it('a button that does not say send gets no box', async () => {
    const info = await pe.describe(page, refIn(snap, /button "Save"/));
    expect(info.composer ?? null).toBeNull();
  });

  it.each([
    ['two visible editors', 'Two editors send'],
    ['two send controls', 'Two sends send'],
    ['a box further up than the limit', 'Far send'],
    ['a button in a shadow root and the box in the page', 'Shadow send'],
    ['a <dialog>', 'Dialog send'],
    ['role="dialog"', 'Role dialog send'],
    ['role="alertdialog"', 'Alert dialog send'],
    ['aria-modal="true"', 'Modal send'],
    ['only the button in a dialog', 'Inside dialog send'],
    ['only the box in a dialog', 'Outside dialog send'],
  ])('%s: no tie', async (_why, name) => {
    const info = await button(name);
    expect(info.composer ?? null).toBeNull();
    expect(rememberable(info, 'https://gemini.google.com/app')).toBe(false);
  });

  it('a label too long to read whole: no tie', async () => {
    const id = await page.evaluate(() => document.getElementById('long-send')!.getAttribute('aria-label')!.length);
    expect(id).toBeGreaterThan(200);
    const r = refIn(snap, /button "Send x+/);
    expect((await pe.describe(page, r)).composer ?? null).toBeNull();
  });

  it('a visible text too long to read whole, with no aria-label: no tie', async () => {
    const r = refIn(snap, /button "Send y+/);
    const info = await pe.describe(page, r);
    expect(info.ariaLabel).toBeNull();
    expect(info.composer ?? null).toBeNull();
  });

  it('a box renamed after it got its number keeps that number, and describing the button mints none', async () => {
    const boxRef = ref('Renamed box');
    await page.evaluate(() => document.querySelector('[aria-label="Renamed box"]')!.setAttribute('aria-label', 'Prompt'));
    const first = await button('Renamed send');
    const again = await button('Renamed send');
    expect(first.composer?.element.ref).toBe(boxRef);
    expect(again.composer?.element.ref).toBe(boxRef);
    // refFor would have dropped the old number for the new name: the box's own ref still resolves.
    expect((await pe.describe(page, boxRef)).name).toBe('Prompt');
  });

  it('a box with no number yet: no tie', async () => {
    await page.evaluate(() => {
      document.getElementById('late')!.innerHTML = '<div><textarea aria-label="Late box"></textarea><button aria-label="Zebra send">Send</button></div>';
    });
    const found = await pe.find(page, TAB, 'Zebra', 5);
    expect(found.map((m) => m.name)).toEqual(['Zebra send']);
    const late = found[0];
    expect(late).toBeDefined();
    expect((await pe.describe(page, late!.ref)).composer ?? null).toBeNull();
  });
});
