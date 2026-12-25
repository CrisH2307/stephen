/**
 * Always allow (#547), [DEV REVIEW]: `type` with submit on an AI chat host types first and asks before Enter, so the
 * ask is decided on the box as it is after typing. The boxes copy the real pages' structure (2026-12-14 reads):
 * ChatGPT's box sits in a form that has no submit control until text is typed; Gemini's box is in no form.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Page } from 'puppeteer-core';
import { SafetyGate } from '../../src/safety/gate.js';
import { writePermissions } from '../../src/safety/remembered.js';
import type { ConfirmOutcome, ElementInfo, FormButtonInfo } from '../../src/types.js';
import { el, FakeConfirmer, safetyCfg } from '../safety/fixtures.js';
import { FakePage, setup, textOf } from './fakes.js';

const CHATGPT = 'https://chatgpt.com/';
const GEMINI = 'https://gemini.google.com/app';
const OFFER = (host: string) => [{ host, rule: 'high-risk-key' }];

const sendButton = (name: string, over: Partial<FormButtonInfo> = {}): FormButtonInfo => ({
  name, text: null, ariaLabel: name, title: null, nameAttr: null, idAttr: null, valueAttr: null, formAction: null, ...over,
});

/** ChatGPT's composer: a contenteditable textbox in a form with no action. */
const chatgptBox = (buttons: FormButtonInfo[]): Partial<ElementInfo> => ({
  tag: 'div', role: 'textbox', inputType: null, name: 'Ask ChatGPT', ariaLabel: 'Ask ChatGPT', isEditable: true,
  inForm: true, formAction: CHATGPT, formSendButtons: buttons, frameUrl: CHATGPT,
});
/** Gemini's composer: a contenteditable textbox in no form. */
const geminiBox: Partial<ElementInfo> = {
  tag: 'div', role: 'textbox', inputType: null, name: 'Enter a prompt for Gemini', ariaLabel: 'Enter a prompt for Gemini',
  isEditable: true, inForm: false, frameUrl: GEMINI,
};
const SEND = sendButton('Send prompt', { idAttr: 'composer-submit-button' });

interface Run {
  url: string;
  before: Partial<ElementInfo>;
  after?: Partial<ElementInfo>;
  answer?: ConfirmOutcome;
  text?: string;
  privateReadOn?: string;
  permissionsPath?: string;
  clear?: boolean;
  /** The page moves to this URL while the text is typed. */
  movesTo?: string;
  describeFailsAfterTyping?: boolean;
  tries?: number;
}

async function run(r: Run) {
  const confirmer = new FakeConfirmer(r.answer ?? 'approved');
  const audit = { append: async () => {}, recent: async () => [] };
  const gate = new SafetyGate({ safety: safetyCfg(), confirmer, audit, now: () => 1_000_000, permissionsPath: r.permissionsPath ?? '/nonexistent/stephen-test/permissions.json', commandId: () => 'h_00000000000000aa' });
  if (r.privateReadOn) gate.noteRead(r.privateReadOn);
  const h = await setup({ extraDeps: { safetyFactory: () => ({ gate, audit }) } });
  const page = h.manager.addPage('z2', new FakePage(r.url, 'Chat'));
  const typed: [string, unknown][] = [];
  h.engine.type.mockImplementation(async (_p: Page, _ref: string, text: string, opts: unknown) => {
    typed.push([text, opts]);
    if (r.movesTo && typed.length === 1) page.currentUrl = r.movesTo;
  });
  h.engine.describe.mockImplementation(async (_p: Page, ref: string) => {
    if (r.describeFailsAfterTyping && typed.length > 0) throw new Error('detached');
    return el({ ref, ...(typed.length > 0 ? (r.after ?? r.before) : r.before) });
  });
  const go = () => h.call('type', { target: 'z2:e1', text: r.text ?? 'hello', intent: 'send hello', submit: true, ...(r.clear ? { clear: true } : {}) });
  let res = await go();
  for (let i = 1; i < (r.tries ?? 1); i++) res = await go();
  return { res, text: textOf(res), prompts: confirmer.prompts, typed };
}

describe('type with submit on an AI chat host: type first, ask before Enter', () => {
  it('ChatGPT: the send button that appears after typing is read, so the card offers Always allow', async () => {
    const r = await run({ url: CHATGPT, before: chatgptBox([]), after: chatgptBox([SEND]) });
    expect(r.res.isError).toBeFalsy();
    expect(r.typed).toEqual([['hello', {}], ['', { submit: true }]]);
    expect(r.prompts).toHaveLength(1);
    expect(r.prompts[0]!.rememberable).toEqual(OFFER('chatgpt.com'));
    expect(r.text).toContain('pressed Enter');
  });

  it('after a Deny on Enter, a second try in the same command types nothing and shows no card (#769)', async () => {
    const r = await run({ url: GEMINI, before: geminiBox, answer: 'declined', tries: 2 });
    expect(r.typed).toEqual([['hello', {}]]);
    expect(r.prompts).toHaveLength(1);
    expect(r.text).toContain('did not ask again');
  });

  it('Gemini: the box in no form gets the offer', async () => {
    const r = await run({ url: GEMINI, before: geminiBox });
    expect(r.typed).toEqual([['hello', {}], ['', { submit: true }]]);
    expect(r.prompts).toHaveLength(1);
    expect(r.prompts[0]!.rememberable).toEqual(OFFER('gemini.google.com'));
  });

  it('a send button with a never word after typing: still one ask, no offer', async () => {
    for (const b of [sendButton('Delete chat'), sendButton('Send money'), sendButton('')]) {
      const r = await run({ url: CHATGPT, before: chatgptBox([]), after: chatgptBox([b]) });
      expect(r.prompts, b.name).toHaveLength(1);
      expect(r.prompts[0]!.rememberable, b.name).toBeUndefined();
    }
  });

  it('a form that still lists no submit control after typing: one ask, no offer (the owner rule stands)', async () => {
    const r = await run({ url: CHATGPT, before: chatgptBox([]) });
    expect(r.prompts).toHaveLength(1);
    expect(r.prompts[0]!.rememberable).toBeUndefined();
  });

  it('Deny: Enter is not pressed and the result says the text is in the box, unsent', async () => {
    const r = await run({ url: CHATGPT, before: chatgptBox([]), after: chatgptBox([SEND]), answer: 'declined' });
    expect(r.res.isError).toBe(true);
    expect(r.typed).toEqual([['hello', {}]]);
    expect(r.text).toContain('did not press Enter: the text is in the box, unsent.');
  });

  it('the box changed while typing (other frame, not editable): no ask, no Enter', async () => {
    for (const after of [{ ...chatgptBox([SEND]), frameUrl: 'https://other.example/' }, { ...chatgptBox([SEND]), isEditable: false }]) {
      const r = await run({ url: CHATGPT, before: chatgptBox([]), after });
      expect(r.prompts).toHaveLength(0);
      expect(r.typed).toEqual([['hello', {}]]);
      expect(r.text).toContain('unsent');
    }
  });
});

describe('type first, ask before Enter: sibling cases', () => {
  const unsent = (r: Awaited<ReturnType<typeof run>>, first: unknown = {}) => {
    expect(r.prompts).toHaveLength(0);
    expect(r.typed).toEqual([['hello', first]]);
    expect(r.text).toContain('unsent');
  };

  it('clear=true applies to the typing only, never to the Enter step', async () => {
    const r = await run({ url: CHATGPT, before: chatgptBox([]), after: chatgptBox([SEND]), clear: true });
    expect(r.typed).toEqual([['hello', { clear: true }], ['', { submit: true }]]);
  });

  it('the page URL changes while typing: no ask, no Enter', async () => {
    unsent(await run({ url: CHATGPT, before: chatgptBox([]), after: chatgptBox([SEND]), movesTo: 'https://chatgpt.com/c/other' }));
  });

  it('the box cannot be read after typing: no ask, no Enter', async () => {
    const r = await run({ url: CHATGPT, before: chatgptBox([]), describeFailsAfterTyping: true });
    unsent(r);
    expect(r.text).toContain('could not be read again');
  });

  it('the box has another tag or role after typing: no ask, no Enter', async () => {
    for (const change of [{ tag: 'textarea' }, { role: 'combobox' }]) {
      unsent(await run({ url: CHATGPT, before: chatgptBox([]), after: { ...chatgptBox([SEND]), ...change } }));
    }
  });
});

describe('a saved Allow row for Enter on an AI chat host', () => {
  let dir: string;
  let permissionsPath: string;
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'stephen-type-enter-'));
    permissionsPath = join(dir, 'permissions.json');
    expect(writePermissions(permissionsPath, [{ host: 'chatgpt.com', rule: 'high-risk-key', choice: 'allow', since: '2026-12-14' }])).toBe('saved');
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('a plain send button after typing: Enter is pressed with no card', async () => {
    const r = await run({ url: CHATGPT, before: chatgptBox([]), after: chatgptBox([SEND]), permissionsPath });
    expect(r.res.isError).toBeFalsy();
    expect(r.prompts).toHaveLength(0);
    expect(r.typed).toEqual([['hello', {}], ['', { submit: true }]]);
  });

  it('a never word on the send button after typing: the card still shows, with no offer', async () => {
    const r = await run({ url: CHATGPT, before: chatgptBox([]), after: chatgptBox([sendButton('Delete chat')]), permissionsPath });
    expect(r.prompts).toHaveLength(1);
    expect(r.prompts[0]!.rememberable).toBeUndefined();
  });
});

describe('only the Send click row is on Block (#769)', () => {
  it('the text is typed and stays, and Enter is refused with no card', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'stephen-type-block-'));
    try {
      const permissionsPath = join(dir, 'permissions.json');
      expect(writePermissions(permissionsPath, [{ host: 'gemini.google.com', rule: 'high-risk-click', choice: 'block', since: '2026-12-25' }])).toBe('saved');
      const r = await run({ url: GEMINI, before: geminiBox, permissionsPath });
      expect(r.prompts).toHaveLength(0);
      expect(r.typed).toEqual([['hello', {}]]);
      expect(r.text).toContain('did not press Enter: the text is in the box, unsent.');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('type with submit keeps the single ask before typing', () => {
  it('on a site that is not an AI chat host', async () => {
    const url = 'https://chat.example.com/';
    const r = await run({ url, before: { ...geminiBox, frameUrl: url } });
    expect(r.prompts).toHaveLength(1);
    expect(r.typed).toEqual([['hello', { submit: true }]]);
  });

  it('when the text has a line break', async () => {
    const r = await run({ url: GEMINI, before: geminiBox, text: 'line one\nline two' });
    expect(r.prompts).toHaveLength(1);
    expect(r.typed).toEqual([['line one\nline two', { submit: true }]]);
  });

  it('when another confirm rule fires too (a private read on another site): nothing is typed before the ask', async () => {
    const r = await run({ url: GEMINI, before: geminiBox, privateReadOn: 'https://mail.google.com/mail/u/0/', answer: 'declined' });
    expect(r.prompts).toHaveLength(1);
    expect(r.prompts[0]!.rememberable).toBeUndefined();
    expect(r.typed).toEqual([]);
  });
});
