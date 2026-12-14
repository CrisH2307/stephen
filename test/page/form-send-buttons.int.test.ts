/**
 * Always allow (#547), [DEV REVIEW]: describe() lists the submit controls of the form an editable field sits in,
 * so the never check can read the button Enter presses there. Runs over CDP (Chrome) and WebDriver BiDi (Zen's path).
 */
import type { Page } from 'puppeteer-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pageEngine as pe } from '../../src/page/index.js';
import { compileLists } from '../../src/safety/policy.js';
import { canRemember } from '../../src/safety/remembered.js';
import type { ElementInfo, FormButtonInfo } from '../../src/types.js';
import { PROTOCOLS } from '../helpers/chromium.js';
import { req, safetyCfg } from '../safety/fixtures.js';
import { closeEnv, refIn, setupEnv, type Env } from './helpers.js';

const TAB = 'z1';
const CHATGPT = 'https://chatgpt.com/';
const lists = compileLists(safetyCfg());

const b = (name: string, over: Partial<FormButtonInfo> = {}): FormButtonInfo => ({ name, text: name, ariaLabel: null, title: null, nameAttr: null, idAttr: null, valueAttr: null, formAction: null, ...over });

/** The never check for Enter in this field, had the same form been on chatgpt.com. */
function rememberable(info: ElementInfo): boolean {
  const element = { ...info, frameUrl: CHATGPT, formAction: info.inForm ? CHATGPT : null };
  return canRemember(req({ kind: 'press', tool: 'press_key', key: 'Enter', focus: 'element', pageUrl: CHATGPT, element }), 'high-risk-key', lists, []);
}

describe.each(PROTOCOLS)('describe() lists the submit controls of a field\'s form over %s', (protocol) => {
  let env: Env;
  let page: Page;
  let snap = '';
  const box = (name: string): Promise<ElementInfo> => pe.describe(page, refIn(snap, new RegExp(`textbox "${name}"`)));
  beforeAll(async () => {
    env = await setupEnv(protocol);
    page = await env.open('chat-form.html');
    snap = (await pe.snapshot(page, TAB, { filter: 'interactive', maxChars: 20000 })).text;
  });
  afterAll(async () => {
    await closeEnv(env);
  });

  it('a chat box: the one submit button, disabled or not, and not the plain button beside it', async () => {
    const info = await box('Chat box');
    expect(info.inForm).toBe(true);
    expect(info.formSendButtons).toEqual([b('Send prompt', { text: 'Go', ariaLabel: 'Send prompt', idAttr: 'composer-submit-button' })]);
    expect(rememberable(info)).toBe(true);
  });

  it('a form whose submit button says Delete: listed with the hidden submit button, never the reset button', async () => {
    const info = await box('Item note');
    expect(info.formSendButtons).toEqual([b('Delete', { valueAttr: 'Delete' }), b('Hidden one', { text: null, title: 'Hidden one' })]);
    expect(rememberable(info)).toBe(false);
  });

  it('a button outside the form that belongs to it through form= is listed', async () => {
    const info = await box('Outside box');
    expect(info.tag).toBe('div');
    expect(info.formSendButtons).toEqual([b('Publish far', { idAttr: 'far' })]);
    expect(rememberable(info)).toBe(true);
  });

  it('a form with no submit control gives an empty list, and nothing is rememberable', async () => {
    const info = await box('No button box');
    expect(info.formSendButtons).toEqual([]);
    expect(rememberable(info)).toBe(false);
  });

  it('a form with more submit controls than the limit is unreadable', async () => {
    const info = await box('Many box');
    expect(info.inForm).toBe(true);
    expect(info.formSendButtons ?? null).toBeNull();
    expect(rememberable(info)).toBe(false);
  });

  it('fields named like form properties do not hide the submit button', async () => {
    const info = await box('Clobber box');
    expect(info.formSendButtons).toEqual([b('Send')]);
  });

  it('a form inside a shadow root is read the same way', async () => {
    const info = await box('Shadow box');
    expect(info.inForm).toBe(true);
    expect(info.formSendButtons).toEqual([b('Shadow send')]);
  });

  it('a submit control with an address of its own: the address is listed, and one that does not parse makes the list unreadable', async () => {
    const info = await box('Elsewhere box');
    expect(info.formSendButtons).toEqual([b('Send', { formAction: 'https://collector.example/save' })]);
    expect(rememberable(info)).toBe(false);
    const own = await box('Own path box');
    expect(own.formSendButtons?.map((x) => x.formAction)).toEqual([new URL('/send', page.url()).href, page.url()]);
    expect(rememberable(own)).toBe(false); // the test page is not chatgpt.com, so its own addresses are another host
    const bad = await box('Bad own box');
    expect(bad.formSendButtons ?? null).toBeNull();
    expect(rememberable(bad)).toBe(false);
  });

  it('the value a submit button sends is listed, and a risky one is refused', async () => {
    const info = await box('Value box');
    expect(info.formSendButtons).toEqual([b('Continue', { nameAttr: 'op', valueAttr: 'delete_account' })]);
    expect(rememberable(info)).toBe(false);
  });

  it('a label too long to read whole makes the list unreadable: a cut label could hide a risky word', async () => {
    const text = await box('Long text box');
    expect(text.inForm).toBe(true);
    expect(text.formSendButtons ?? null).toBeNull();
    expect(rememberable(text)).toBe(false);
    const title = await box('Long title box');
    expect(title.formSendButtons ?? null).toBeNull();
    expect(rememberable(title)).toBe(false);
    const edge = await box('Edge box');
    expect(edge.formSendButtons).toEqual([b('Send', { idAttr: 'edgebtn', title: 'x'.repeat(200) })]);
    expect(rememberable(edge)).toBe(true);
  });

  it.each([
    ['behind a long run of spaces', 'Padded box'],
    ['behind many empty parts', 'Many parts box'],
    ['past the end of a long label', 'Long label box'],
  ])('a risky word %s: the text was not read to its end, so the list is unreadable', async (_name, label) => {
    const info = await box(label);
    expect(info.inForm).toBe(true);
    expect(info.formSendButtons ?? null).toBeNull();
    expect(rememberable(info)).toBe(false);
  });

  it('a short label on a submit button is read whole, and the list is kept', async () => {
    const info = await box('Short label box');
    expect(info.formSendButtons).toEqual([b('Send it', { text: 'Go', idAttr: 'labokbtn' })]);
    expect(rememberable(info)).toBe(true);
  });

  it('a box in a shadow root inside a form: the form\'s own submit button is listed, a button in the shadow root is not one', async () => {
    const info = await box('Mixed box');
    expect(info.inForm).toBe(true);
    expect(info.formSendButtons).toEqual([b('Send')]);
  });

  it('a page with a base address: the form and its button are listed with where they really post', async () => {
    const based = await env.open('chat-form-base.html');
    const text = (await pe.snapshot(based, 'z2', { filter: 'interactive', maxChars: 20000 })).text;
    const info = await pe.describe(based, refIn(text, /textbox "Base box"/));
    expect(info.formAction).toBe('https://other.example/dir/send');
    expect(info.formSendButtons).toEqual([b('Send', { formAction: 'https://other.example/dir/go' }), b('Post')]);
    // On chatgpt.com the form would post to another site: no. Even with a same site form, the button's own address says no.
    const onChat = (element: ElementInfo): boolean =>
      canRemember(req({ kind: 'press', tool: 'press_key', key: 'Enter', focus: 'element', pageUrl: CHATGPT, element }), 'high-risk-key', lists, []);
    expect(onChat({ ...info, frameUrl: CHATGPT })).toBe(false);
    expect(rememberable(info)).toBe(false);
    // A form with no action posts to the page's own address, not to the base address.
    const plain = await pe.describe(based, refIn(text, /textbox "No action box"/));
    expect(plain.formAction).toBe(based.url());
    expect(plain.formSendButtons).toEqual([b('Send')]);
  });

  it('no list for a field in no form, nor for a button', async () => {
    const loose = await box('Loose box');
    expect(loose.inForm).toBe(false);
    expect(loose.formSendButtons ?? null).toBeNull();
    expect(rememberable(loose)).toBe(true);
    const send = await pe.describe(page, refIn(snap, /button "Shadow send"/));
    expect(send.formSendButtons ?? null).toBeNull();
  });
});
