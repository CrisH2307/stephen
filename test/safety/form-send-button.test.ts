/**
 * Always allow (#547), [DEV REVIEW]: a message box inside a form. Before, any field in a form was never
 * rememberable, because Stephen saw the field and not the button Enter presses, so ChatGPT never offered Always
 * allow. Now the page lists the form's submit controls, and the never check passes on an AI chat host only when it
 * can read every one of them, none has a never word, and the form posts to the same host.
 */
import { describe, expect, it } from 'vitest';
import { SafetyGate } from '../../src/safety/gate.js';
import { compileLists, evaluate } from '../../src/safety/policy.js';
import { AI_CHAT_HOSTS, canRemember, offerablePairs, rememberedVerdict, type RememberedRow } from '../../src/safety/remembered.js';
import type { ActionRequest, AuditEntry, ElementInfo, FormButtonInfo, IAuditLog } from '../../src/types.js';
import { el, FakeConfirmer, req, safetyCfg, state } from './fixtures.js';

const lists = compileLists(safetyCfg());
const CHATGPT = 'https://chatgpt.com/';
const RULE = 'high-risk-key';

const btn = (name: string, over: Partial<FormButtonInfo> = {}): FormButtonInfo => ({
  name,
  text: null,
  ariaLabel: name || null,
  title: null,
  nameAttr: null,
  idAttr: null,
  valueAttr: null,
  formAction: null,
  ...over,
});
const SEND = btn('Send prompt', { idAttr: 'composer-submit-button' });

/** Enter in a message box that sits in a form, as on ChatGPT: a textarea, the form posts to the page itself. */
function enterInForm(pageUrl: string, buttons: FormButtonInfo[] | null | undefined, elOver: Partial<ElementInfo> = {}, over: Partial<ActionRequest> = {}): ActionRequest {
  return req({
    kind: 'press',
    tool: 'press_key',
    key: 'Enter',
    focus: 'element',
    pageUrl,
    element: el({
      tag: 'textarea',
      role: 'textbox',
      inputType: null,
      isEditable: true,
      nameAttr: 'prompt-textarea',
      placeholder: 'Ask anything',
      inForm: true,
      formAction: pageUrl,
      frameUrl: pageUrl,
      ...(buttons === undefined ? {} : { formSendButtons: buttons }),
      ...elOver,
    }),
    ...over,
  });
}
const can = (r: ActionRequest): boolean => canRemember(r, RULE, lists, []);

describe('canRemember for a message box inside a form', () => {
  it('true on each AI chat host when the one submit control reads as a send button', () => {
    for (const host of AI_CHAT_HOSTS) expect(can(enterInForm(`https://${host}/`, [SEND])), host).toBe(true);
    expect(can(enterInForm(CHATGPT, [SEND], { tag: 'div' }))).toBe(true);
    expect(can(enterInForm(CHATGPT, [SEND], {}, { kind: 'type', tool: 'type', text: 'hi', focus: undefined }))).toBe(true);
    expect(can(enterInForm(CHATGPT, [SEND], {}, { key: 'Meta+Enter' }))).toBe(true);
  });

  it('true with several plain submit controls, and when only the visible text names one', () => {
    expect(can(enterInForm(CHATGPT, [btn('Start voice mode'), SEND]))).toBe(true);
    expect(can(enterInForm(CHATGPT, [btn('', { text: 'Send', ariaLabel: null })]))).toBe(true);
  });

  it('false when the page listed no submit controls: Stephen cannot read the button Enter presses', () => {
    expect(can(enterInForm(CHATGPT, undefined))).toBe(false);
    expect(can(enterInForm(CHATGPT, null))).toBe(false);
    expect(can(enterInForm(CHATGPT, []))).toBe(false);
  });

  it('false when any submit control has no label Stephen can read', () => {
    expect(can(enterInForm(CHATGPT, [btn('')]))).toBe(false);
    expect(can(enterInForm(CHATGPT, [SEND, btn('', { text: '   ' })]))).toBe(false);
    expect(can(enterInForm(CHATGPT, [SEND, btn('​', { ariaLabel: null })]))).toBe(false);
    expect(can(enterInForm(CHATGPT, [btn('', { idAttr: 'composer-submit-button', ariaLabel: null })]))).toBe(false);
  });

  it.each<[string, FormButtonInfo]>([
    ['its name says Delete', btn('Delete chat')],
    ['its visible text says Delete under a harmless name', btn('Send', { text: 'Delete' })],
    ['its aria-label says Pay', btn('Go', { ariaLabel: 'Pay now' })],
    ['its title says Share', btn('Go', { title: 'Share' })],
    ['its name attribute says confirm', btn('Go', { nameAttr: 'confirm_order' })],
    ['its id says delete', btn('Go', { idAttr: 'deleteAccountBtn' })],
    ['a money word', btn('Send money')],
    ['a never word in another script', btn('削除')],
    ['a secret word', btn('Update password')],
  ])('false when any submit control has a never word: %s', (_what, risky) => {
    expect(can(enterInForm(CHATGPT, [risky]))).toBe(false);
    expect(can(enterInForm(CHATGPT, [SEND, risky]))).toBe(false);
    expect(can(enterInForm(CHATGPT, [risky, SEND]))).toBe(false);
  });

  it.each([
    'https://collector.example/save',
    'https://www.chatgpt.com/',
    'https://chatgpt.com.evil.example/',
    'http://chatgpt.com/',
    'https://chatgpt.com:8443/',
    'https://user@chatgpt.com/',
    'blob:https://chatgpt.com/1234',
    'javascript:void(0)',
    'not a url',
    '',
  ])('false when the form does not post to the same host over https: %s', (formAction) => {
    expect(can(enterInForm(CHATGPT, [SEND], { formAction }))).toBe(false);
  });

  it.each([
    'https://collector.example/save',
    'https://www.chatgpt.com/',
    'http://chatgpt.com/',
    'https://chatgpt.com:8443/',
    'https://user@chatgpt.com/',
    'javascript:void(0)',
    'not a url',
    '',
  ])('false when a submit control has an address of its own that is not the same host over https: %s', (formAction) => {
    expect(can(enterInForm(CHATGPT, [SEND, btn('Send too', { formAction })]))).toBe(false);
  });

  it('false when the value a submit control sends has a never word, as words or as an identifier', () => {
    expect(can(enterInForm(CHATGPT, [btn('Continue', { nameAttr: 'op', valueAttr: 'delete_account' })]))).toBe(false);
    expect(can(enterInForm(CHATGPT, [btn('Continue', { valueAttr: 'Delete everything' })]))).toBe(false);
    expect(can(enterInForm(CHATGPT, [SEND, btn('Go', { valueAttr: 'payNow' })]))).toBe(false);
    expect(can(enterInForm(CHATGPT, [btn('Continue', { nameAttr: 'op', valueAttr: 'send' })]))).toBe(true);
  });

  it.each<[string, unknown]>([
    ['a string', 'x'],
    ['a number', 7],
    ['an object', { 0: SEND, length: 1 }],
    ['a null entry', [null]],
    ['an empty entry', [{}]],
    ['a string entry', ['Send']],
    ['an entry with no value field', [{ name: 'Send', text: null, ariaLabel: null, title: null, nameAttr: null, idAttr: null, formAction: null }]],
    ['an entry with a number for a label', [{ ...SEND, title: 7 }]],
    ['an entry with a number for its address', [{ ...SEND, formAction: 7 }]],
    ['a good entry and a bad one', [SEND, null]],
  ])('false, and no throw, when the list has a wrong shape: %s', (_name, list) => {
    const r = enterInForm(CHATGPT, list as FormButtonInfo[]);
    expect(() => can(r)).not.toThrow();
    expect(can(r)).toBe(false);
  });

  it('true when a submit control has an address of its own on the same host', () => {
    expect(can(enterInForm(CHATGPT, [btn('Send prompt', { formAction: 'https://chatgpt.com/backend/send' })]))).toBe(true);
  });

  it('false with no form address at all', () => {
    expect(can(enterInForm(CHATGPT, [SEND], { formAction: null }))).toBe(false);
  });

  it('false on any host that is not an AI chat host: a form there asks as before', () => {
    for (const page of ['https://chat.example.com/c/1', 'https://www.chatgpt.com/', 'https://chatgpt.com.evil.example/', 'https://x.com/home']) {
      expect(can(enterInForm(page, [SEND])), page).toBe(false);
    }
  });

  it('every other never check still applies to the box itself', () => {
    expect(can(enterInForm(CHATGPT, [SEND], { tag: 'input', inputType: 'text' }))).toBe(false);
    expect(can(enterInForm(CHATGPT, [SEND], { isSubmit: true }))).toBe(false);
    expect(can(enterInForm(CHATGPT, [SEND], { ariaLabel: 'Payment note' }))).toBe(false);
    expect(can(enterInForm(CHATGPT, [SEND], { ariaLabel: 'Password' }))).toBe(false);
    expect(can(enterInForm(CHATGPT, [SEND], { frameUrl: 'https://widget.other.com/f' }))).toBe(false);
    expect(can(enterInForm(CHATGPT, [SEND], {}, { key: 'Shift+Enter' }))).toBe(false);
    expect(can(enterInForm(CHATGPT, [SEND], {}, { focus: 'unknown' }))).toBe(false);
    expect(canRemember(enterInForm(CHATGPT, [SEND]), 'high-risk-click', lists, [])).toBe(false);
    // A private read on another host in this session: nothing is remembered on the chat host.
    const reads = [{ host: 'mail.google.com', scope: 'mail.google.com', at: 1 }];
    expect(canRemember(enterInForm(CHATGPT, [SEND]), RULE, lists, reads)).toBe(false);
    const mine = compileLists(safetyCfg({ sensitiveDomains: ['chatgpt.com'] }));
    expect(canRemember(enterInForm(CHATGPT, [SEND]), RULE, mine, [])).toBe(false);
  });

  it('a box that is in no form does not need the list', () => {
    expect(can(enterInForm(CHATGPT, undefined, { inForm: false, formAction: null }))).toBe(true);
    expect(can(enterInForm('https://chat.example.com/c/1', undefined, { inForm: false, formAction: null }))).toBe(true);
  });

  it('the offer and a saved Allow follow the same check', () => {
    const row: RememberedRow = { host: 'chatgpt.com', rule: RULE, choice: 'allow', since: '2026-12-13' };
    const ok = enterInForm(CHATGPT, [SEND]);
    const d = evaluate(ok, state());
    expect(d.rules).toEqual([RULE]);
    expect(offerablePairs(ok, d, lists, [])).toEqual([{ host: 'chatgpt.com', rule: RULE }]);
    expect(rememberedVerdict(ok, d, [row], lists, [])).toBe('allow');
    // The same saved Allow asks again the moment the form's button changes to a risky one.
    const risky = enterInForm(CHATGPT, [btn('Delete chat')]);
    expect(offerablePairs(risky, evaluate(risky, state()), lists, [])).toEqual([]);
    expect(rememberedVerdict(risky, evaluate(risky, state()), [row], lists, [])).toBe('ask');
    const unread = enterInForm(CHATGPT, null);
    expect(rememberedVerdict(unread, evaluate(unread, state()), [row], lists, [])).toBe('ask');
  });
});

class MemAudit implements IAuditLog {
  entries: AuditEntry[] = [];
  async append(e: Omit<AuditEntry, 'ts'> & { ts?: string }): Promise<void> {
    this.entries.push({ ...e, ts: e.ts ?? 'now' });
  }
  async recent(limit: number): Promise<AuditEntry[]> {
    return this.entries.slice(-limit).reverse();
  }
}

function gateWith() {
  const confirmer = new FakeConfirmer('approved', 'fake');
  const gate = new SafetyGate({ safety: safetyCfg(), confirmer, audit: new MemAudit(), now: () => 1_000_000, permissionsPath: '/nonexistent/stephen-test/permissions.json' });
  return { gate, confirmer };
}

describe('with the real gate, after ChatGPT itself was read', () => {
  it('the cause: without the list of submit controls the question offers nothing to remember', async () => {
    const t = gateWith();
    t.gate.noteRead(CHATGPT);
    const r = await t.gate.check(enterInForm(CHATGPT, undefined));
    expect(r.decision.rules).toEqual([RULE]);
    expect(t.confirmer.prompts).toHaveLength(1);
    expect(t.confirmer.prompts[0]).not.toHaveProperty('rememberable');
  });

  it.each<[string, Partial<ActionRequest>]>([
    ['Enter', {}],
    ['the type tool with Enter', { kind: 'type', tool: 'type', text: 'what is the capital of France', focus: undefined }],
  ])('%s still asks, and now offers Always allow for chatgpt.com', async (_what, over) => {
    const t = gateWith();
    t.gate.noteRead(CHATGPT);
    const r = await t.gate.check(enterInForm(CHATGPT, [SEND], {}, over));
    expect(r.decision.verdict).toBe('confirm');
    expect(r.decision.rules).toEqual([RULE]);
    expect(t.confirmer.prompts).toHaveLength(1);
    expect(t.confirmer.prompts[0]!.rememberable).toEqual([{ host: 'chatgpt.com', rule: RULE }]);
  });

  it('a risky submit control in the form: asks and offers nothing', async () => {
    const t = gateWith();
    t.gate.noteRead(CHATGPT);
    await t.gate.check(enterInForm(CHATGPT, [SEND, btn('Delete chat')]));
    expect(t.confirmer.prompts).toHaveLength(1);
    expect(t.confirmer.prompts[0]).not.toHaveProperty('rememberable');
  });
});
